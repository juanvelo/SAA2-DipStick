/**
  * @file     usb_vcp.c
  * @brief    Bare-metal USB CDC Virtual COM Port transport over Artery USBD core
  *           (usbd_core.c, usbd_int.c, usbd_sdr.c, at32f403a_407_usb.c).
  *           - VID 0x0483 / PID 0x5740 ("SAA2-DipStick" / "NanoVNA-SAA2 DipStick")
  *           - 100% static memory (zero malloc/calloc/free)
  *           - 512-byte RX ring buffer fed from OUT ISR with HW NAK backpressure
  *           - Non-blocking 512-byte TX ring buffer with automatic ZLP on 64B multiples
  *           - SET_CONTROL_LINE_STATE (0x22) DTR/RTS tracking
  */

#include "usb_vcp.h"
#include "usbd_core.h"
#include "usbd_int.h"
#include "usbd_sdr.h"
#include "usb_std.h"

/* ==================== CDC Endpoints & Protocol Constants ==================== */

#define USB_VCP_INT_EPT             0x82U
#define USB_VCP_IN_EPT              0x81U
#define USB_VCP_OUT_EPT             0x01U

#define USB_VCP_MAX_PKT             64U
#define USB_VCP_CMD_PKT             8U

#define USB_VCP_VID                 0x0483U
#define USB_VCP_PID                 0x5740U
#define USB_VCP_BCD_CDC             0x0110U
#define USB_VCP_CFG_DESC_SIZE       67U
#define USB_VCP_LANGID_STR_SIZE     4U
#define USB_VCP_SERIAL_STR_SIZE     0x1AU

#define USB_VCP_REQ_SET_CTRL_STATE  0x22U

#define USB_VCP_STR_MFC             "SAA2-DipStick"
#define USB_VCP_STR_PRODUCT         "NanoVNA-SAA2 DipStick"
#define USB_VCP_STR_CONFIG          "SAA2-DipStick CDC Config"
#define USB_VCP_STR_INTERFACE       "SAA2-DipStick CDC Interface"

#define USB_MCU_UID1_ADDR           0x1FFFF7E8UL
#define USB_MCU_UID2_ADDR           0x1FFFF7ECUL
#define USB_MCU_UID3_ADDR           0x1FFFF7F0UL

#define USB_VCP_RX_MASK             (USB_VCP_RX_RING_SIZE - 1U)
#define USB_VCP_TX_MASK             (USB_VCP_TX_RING_SIZE - 1U)

/* ==================== Static USB State & Ring Buffers ==================== */

static usbd_core_type g_usb_dev;

/* Static CDC state */
static uint32_t        g_alt_setting = 0UL;
static uint8_t         g_ep0_cmd_buf[USB_VCP_CMD_PKT];
static uint8_t         g_ep0_req     = 0U;
static linecoding_type g_linecoding  = { 115200UL, 0U, 0U, 8U };

static volatile uint8_t g_ctrl_line_state = 0U; /* bit 0: DTR, bit 1: RTS */

/* RX: 64-byte EP1 OUT staging buffer + 512-byte ring buffer */
static uint8_t          g_rx_pkt[USB_VCP_MAX_PKT];
static uint8_t          g_rx_ring[USB_VCP_RX_RING_SIZE];
static volatile uint16_t g_rx_head   = 0U;
static volatile uint16_t g_rx_tail   = 0U;
static volatile uint8_t  g_rx_stalled = 0U;

/* TX: 512-byte ring buffer + 64-byte EP1 IN staging buffer + ZLP flag */
static uint8_t          g_tx_ring[USB_VCP_TX_RING_SIZE];
static uint8_t          g_tx_pkt[USB_VCP_MAX_PKT];
static volatile uint16_t g_tx_head    = 0U;
static volatile uint16_t g_tx_tail    = 0U;
static volatile uint8_t  g_tx_busy    = 0U;
static volatile uint8_t  g_tx_need_zlp = 0U;

/* Descriptor string scratch buffer (static, 4-byte aligned) */
static uint8_t g_desc_str_buf[128] __attribute__((aligned(4)));
static usbd_desc_t g_vp_desc;

/* ==================== USB Descriptors (VID 0x0483 / PID 0x5740) ==================== */

static uint8_t g_dev_desc[USB_DEVICE_DESC_LEN] __attribute__((aligned(4))) =
{
  USB_DEVICE_DESC_LEN,
  USB_DESCIPTOR_TYPE_DEVICE,
  0x00U, 0x02U,                         /* bcdUSB = 2.00 */
  0x02U,                                /* bDeviceClass = CDC */
  0x00U,                                /* bDeviceSubClass */
  0x00U,                                /* bDeviceProtocol */
  USB_MAX_EP0_SIZE,                     /* bMaxPacketSize0 = 64 */
  LBYTE(USB_VCP_VID), HBYTE(USB_VCP_VID),
  LBYTE(USB_VCP_PID), HBYTE(USB_VCP_PID),
  0x00U, 0x02U,                         /* bcdDevice = 2.00 */
  USB_MFC_STRING,
  USB_PRODUCT_STRING,
  USB_SERIAL_STRING,
  0x01U                                 /* bNumConfigurations = 1 */
};

static uint8_t g_cfg_desc[USB_VCP_CFG_DESC_SIZE] __attribute__((aligned(4))) =
{
  /* Configuration Descriptor */
  USB_DEVICE_CFG_DESC_LEN,
  USB_DESCIPTOR_TYPE_CONFIGURATION,
  LBYTE(USB_VCP_CFG_DESC_SIZE), HBYTE(USB_VCP_CFG_DESC_SIZE),
  0x02U,                                /* bNumInterfaces = 2 */
  0x01U,                                /* bConfigurationValue = 1 */
  0x00U,                                /* iConfiguration */
  0xC0U,                                /* bmAttributes: self-powered */
  0x32U,                                /* MaxPower = 100 mA */

  /* Interface 0: CDC Control (ACM) */
  USB_DEVICE_IF_DESC_LEN,
  USB_DESCIPTOR_TYPE_INTERFACE,
  0x00U,                                /* bInterfaceNumber = 0 */
  0x00U,                                /* bAlternateSetting = 0 */
  0x01U,                                /* bNumEndpoints = 1 */
  USB_CLASS_CODE_CDC,
  0x02U,                                /* Abstract Control Model */
  0x01U,                                /* AT Commands */
  0x00U,

  /* Header Functional Descriptor */
  0x05U, USBD_CDC_CS_INTERFACE, USBD_CDC_SUBTYPE_HEADER,
  LBYTE(USB_VCP_BCD_CDC), HBYTE(USB_VCP_BCD_CDC),

  /* Call Management Functional Descriptor */
  0x05U, USBD_CDC_CS_INTERFACE, USBD_CDC_SUBTYPE_CMF,
  0x00U, 0x01U,

  /* ACM Functional Descriptor (Line Coding + Control Line State) */
  0x04U, USBD_CDC_CS_INTERFACE, USBD_CDC_SUBTYPE_ACM,
  0x02U,

  /* Union Functional Descriptor */
  0x05U, USBD_CDC_CS_INTERFACE, USBD_CDC_SUBTYPE_UFD,
  0x00U, 0x01U,

  /* Endpoint 2 IN (Interrupt notification) */
  USB_DEVICE_EPT_LEN,
  USB_DESCIPTOR_TYPE_ENDPOINT,
  USB_VCP_INT_EPT,
  USB_EPT_DESC_INTERRUPT,
  LBYTE(USB_VCP_CMD_PKT), HBYTE(USB_VCP_CMD_PKT),
  0xFFU,

  /* Interface 1: CDC Data */
  USB_DEVICE_IF_DESC_LEN,
  USB_DESCIPTOR_TYPE_INTERFACE,
  0x01U,                                /* bInterfaceNumber = 1 */
  0x00U,                                /* bAlternateSetting = 0 */
  0x02U,                                /* bNumEndpoints = 2 */
  USB_CLASS_CODE_CDCDATA,
  0x00U,
  0x00U,
  0x00U,

  /* Endpoint 1 IN (Bulk Data) */
  USB_DEVICE_EPT_LEN,
  USB_DESCIPTOR_TYPE_ENDPOINT,
  USB_VCP_IN_EPT,
  USB_EPT_DESC_BULK,
  LBYTE(USB_VCP_MAX_PKT), HBYTE(USB_VCP_MAX_PKT),
  0x00U,

  /* Endpoint 1 OUT (Bulk Data) */
  USB_DEVICE_EPT_LEN,
  USB_DESCIPTOR_TYPE_ENDPOINT,
  USB_VCP_OUT_EPT,
  USB_EPT_DESC_BULK,
  LBYTE(USB_VCP_MAX_PKT), HBYTE(USB_VCP_MAX_PKT),
  0x00U
};

static uint8_t g_langid_str[USB_VCP_LANGID_STR_SIZE] __attribute__((aligned(4))) =
{
  USB_VCP_LANGID_STR_SIZE,
  USB_DESCIPTOR_TYPE_STRING,
  0x09U, 0x04U
};

static uint8_t g_serial_str[USB_VCP_SERIAL_STR_SIZE] __attribute__((aligned(4))) =
{
  USB_VCP_SERIAL_STR_SIZE,
  USB_DESCIPTOR_TYPE_STRING
};

static usbd_desc_t g_desc_device = { USB_DEVICE_DESC_LEN,     g_dev_desc   };
static usbd_desc_t g_desc_config = { USB_VCP_CFG_DESC_SIZE,   g_cfg_desc   };
static usbd_desc_t g_desc_langid = { USB_VCP_LANGID_STR_SIZE, g_langid_str };
static usbd_desc_t g_desc_serial = { USB_VCP_SERIAL_STR_SIZE, g_serial_str };

static uint16_t vcp_ascii_to_utf16_desc(const char *str, uint8_t *out, uint16_t max_bytes)
{
  uint16_t pos = 2U;
  while (*str != '\0' && (uint16_t)(pos + 2U) <= max_bytes)
  {
    out[pos++] = (uint8_t)(*str++);
    out[pos++] = 0x00U;
  }
  out[0] = (uint8_t)pos;
  out[1] = USB_DESCIPTOR_TYPE_STRING;
  return pos;
}

static void vcp_u32_to_utf16_hex(uint32_t val, uint8_t *dst, uint8_t nibbles)
{
  for (uint8_t i = 0U; i < nibbles; i++)
  {
    uint8_t nib = (uint8_t)(val >> 28);
    dst[2U * i]      = (nib < 10U) ? (uint8_t)('0' + nib) : (uint8_t)('A' + nib - 10U);
    dst[2U * i + 1U] = 0x00U;
    val <<= 4;
  }
}

static usbd_desc_t *desc_get_device(void)        { return &g_desc_device; }
static usbd_desc_t *desc_get_qualifier(void)     { return NULL;           }
static usbd_desc_t *desc_get_configuration(void) { return &g_desc_config; }
static usbd_desc_t *desc_get_other_speed(void)   { return NULL;           }
static usbd_desc_t *desc_get_lang_id(void)       { return &g_desc_langid; }

static usbd_desc_t *desc_get_mfc(void)
{
  g_vp_desc.length     = vcp_ascii_to_utf16_desc(USB_VCP_STR_MFC, g_desc_str_buf, sizeof(g_desc_str_buf));
  g_vp_desc.descriptor = g_desc_str_buf;
  return &g_vp_desc;
}

static usbd_desc_t *desc_get_product(void)
{
  g_vp_desc.length     = vcp_ascii_to_utf16_desc(USB_VCP_STR_PRODUCT, g_desc_str_buf, sizeof(g_desc_str_buf));
  g_vp_desc.descriptor = g_desc_str_buf;
  return &g_vp_desc;
}

static usbd_desc_t *desc_get_serial(void)
{
  uint32_t s0 = *(const volatile uint32_t *)USB_MCU_UID1_ADDR;
  uint32_t s1 = *(const volatile uint32_t *)USB_MCU_UID2_ADDR;
  uint32_t s2 = *(const volatile uint32_t *)USB_MCU_UID3_ADDR;
  s0 += s2;
  vcp_u32_to_utf16_hex(s0, &g_serial_str[2],  8U);
  vcp_u32_to_utf16_hex(s1, &g_serial_str[18], 4U);
  return &g_desc_serial;
}

static usbd_desc_t *desc_get_interface(void)
{
  g_vp_desc.length     = vcp_ascii_to_utf16_desc(USB_VCP_STR_INTERFACE, g_desc_str_buf, sizeof(g_desc_str_buf));
  g_vp_desc.descriptor = g_desc_str_buf;
  return &g_vp_desc;
}

static usbd_desc_t *desc_get_config_str(void)
{
  g_vp_desc.length     = vcp_ascii_to_utf16_desc(USB_VCP_STR_CONFIG, g_desc_str_buf, sizeof(g_desc_str_buf));
  g_vp_desc.descriptor = g_desc_str_buf;
  return &g_vp_desc;
}

static usbd_desc_handler g_vcp_desc_handler =
{
  desc_get_device,
  desc_get_qualifier,
  desc_get_configuration,
  desc_get_other_speed,
  desc_get_lang_id,
  desc_get_mfc,
  desc_get_product,
  desc_get_serial,
  desc_get_interface,
  desc_get_config_str
};

/* ==================== Ring Buffer & TX Kick Helpers ==================== */

static uint32_t vcp_irq_save(void)
{
  uint32_t primask = __get_PRIMASK();
  __disable_irq();
  return primask;
}

static void vcp_irq_restore(uint32_t primask)
{
  __set_PRIMASK(primask);
}

static uint16_t rx_ring_count(void)
{
  return (uint16_t)((g_rx_head - g_rx_tail) & USB_VCP_RX_MASK);
}

static uint16_t rx_ring_free(void)
{
  return (uint16_t)((USB_VCP_RX_RING_SIZE - 1U) - rx_ring_count());
}

static uint16_t tx_ring_count(void)
{
  return (uint16_t)((g_tx_head - g_tx_tail) & USB_VCP_TX_MASK);
}

static void vcp_reset_streams(void)
{
  g_ctrl_line_state = 0U;
  g_rx_head         = 0U;
  g_rx_tail         = 0U;
  g_rx_stalled      = 0U;
  g_tx_head         = 0U;
  g_tx_tail         = 0U;
  g_tx_busy         = 0U;
  g_tx_need_zlp     = 0U;
}

/* Must be called with USB IRQ disabled or from inside USB ISR */
static void vcp_tx_kick_locked(usbd_core_type *pudev)
{
  uint16_t avail = tx_ring_count();
  if (avail > 0U)
  {
    uint16_t chunk = (avail > USB_VCP_MAX_PKT) ? USB_VCP_MAX_PKT : avail;
    uint16_t tail  = g_tx_tail;
    for (uint16_t i = 0U; i < chunk; i++)
    {
      g_tx_pkt[i] = g_tx_ring[tail];
      tail = (uint16_t)((tail + 1U) & USB_VCP_TX_MASK);
    }
    g_tx_tail     = tail;
    g_tx_busy     = 1U;
    g_tx_need_zlp = (chunk == USB_VCP_MAX_PKT) ? 1U : 0U;
    usbd_ept_send(pudev, USB_VCP_IN_EPT, g_tx_pkt, chunk);
    return;
  }

  if (g_tx_need_zlp != 0U)
  {
    g_tx_need_zlp = 0U;
    g_tx_busy     = 1U;
    usbd_ept_send(pudev, USB_VCP_IN_EPT, g_tx_pkt, 0U);
    return;
  }

  g_tx_busy = 0U;
}

/* ==================== CDC Class Callbacks ==================== */

static usb_sts_type vcp_init_handler(void *udev)
{
  usbd_core_type *pudev = (usbd_core_type *)udev;

  usbd_ept_buf_custom_define(pudev, USB_VCP_INT_EPT, EPT2_TX_ADDR);
  usbd_ept_buf_custom_define(pudev, USB_VCP_IN_EPT,  EPT1_TX_ADDR);
  usbd_ept_buf_custom_define(pudev, USB_VCP_OUT_EPT, EPT1_RX_ADDR);

  usbd_ept_open(pudev, USB_VCP_INT_EPT, EPT_INT_TYPE,  USB_VCP_CMD_PKT);
  usbd_ept_open(pudev, USB_VCP_IN_EPT,  EPT_BULK_TYPE, USB_VCP_MAX_PKT);
  usbd_ept_open(pudev, USB_VCP_OUT_EPT, EPT_BULK_TYPE, USB_VCP_MAX_PKT);

  vcp_reset_streams();
  g_alt_setting = 0UL;

  /* Arm Bulk OUT immediately to receive host packets */
  usbd_ept_recv(pudev, USB_VCP_OUT_EPT, g_rx_pkt, USB_VCP_MAX_PKT);
  return USB_OK;
}

static usb_sts_type vcp_clear_handler(void *udev)
{
  usbd_core_type *pudev = (usbd_core_type *)udev;
  usbd_ept_close(pudev, USB_VCP_INT_EPT);
  usbd_ept_close(pudev, USB_VCP_IN_EPT);
  usbd_ept_close(pudev, USB_VCP_OUT_EPT);
  vcp_reset_streams();
  return USB_OK;
}

static void vcp_process_linecoding_cmd(uint8_t cmd, uint8_t *buf)
{
  if (cmd == SET_LINE_CODING)
  {
    g_linecoding.bitrate = (uint32_t)buf[0]
                         | ((uint32_t)buf[1] << 8)
                         | ((uint32_t)buf[2] << 16)
                         | ((uint32_t)buf[3] << 24);
    g_linecoding.format  = buf[4];
    g_linecoding.parity  = buf[5];
    g_linecoding.data    = buf[6];
  }
  else if (cmd == GET_LINE_CODING)
  {
    buf[0] = (uint8_t)(g_linecoding.bitrate);
    buf[1] = (uint8_t)(g_linecoding.bitrate >> 8);
    buf[2] = (uint8_t)(g_linecoding.bitrate >> 16);
    buf[3] = (uint8_t)(g_linecoding.bitrate >> 24);
    buf[4] = g_linecoding.format;
    buf[5] = g_linecoding.parity;
    buf[6] = g_linecoding.data;
  }
}

static usb_sts_type vcp_setup_handler(void *udev, usb_setup_type *setup)
{
  usbd_core_type *pudev = (usbd_core_type *)udev;

  switch (setup->bmRequestType & USB_REQ_TYPE_RESERVED)
  {
    case USB_REQ_TYPE_CLASS:
      if (setup->wLength != 0U)
      {
        uint16_t clen = (setup->wLength > USB_VCP_CMD_PKT) ? USB_VCP_CMD_PKT : setup->wLength;
        if ((setup->bmRequestType & USB_REQ_DIR_DTH) != 0U)
        {
          vcp_process_linecoding_cmd(setup->bRequest, g_ep0_cmd_buf);
          usbd_ctrl_send(pudev, g_ep0_cmd_buf, clen);
        }
        else
        {
          g_ep0_req = setup->bRequest;
          usbd_ctrl_recv(pudev, g_ep0_cmd_buf, clen);
        }
      }
      else
      {
        /* Zero-length class request: usbd_interface_request() sends EP0 status ZLP */
        if (setup->bRequest == USB_VCP_REQ_SET_CTRL_STATE)
        {
          g_ctrl_line_state = (uint8_t)(setup->wValue & 0x03U);
        }
      }
      break;

    case USB_REQ_TYPE_STANDARD:
      switch (setup->bRequest)
      {
        case USB_STD_REQ_GET_INTERFACE:
          usbd_ctrl_send(pudev, (uint8_t *)&g_alt_setting, 1U);
          break;
        case USB_STD_REQ_SET_INTERFACE:
          g_alt_setting = setup->wValue;
          break;
        case USB_STD_REQ_CLEAR_FEATURE:
        case USB_STD_REQ_SET_FEATURE:
          break;
        default:
          usbd_ctrl_unsupport(pudev);
          return USB_NOT_SUPPORT;
      }
      break;

    default:
      usbd_ctrl_unsupport(pudev);
      return USB_NOT_SUPPORT;
  }
  return USB_OK;
}

static usb_sts_type vcp_ept0_tx_handler(void *udev)
{
  (void)udev;
  return USB_OK;
}

static usb_sts_type vcp_ept0_rx_handler(void *udev)
{
  usbd_core_type *pudev = (usbd_core_type *)udev;
  uint32_t rlen = usbd_get_recv_len(pudev, 0U);
  if (g_ep0_req == SET_LINE_CODING && rlen >= 7UL)
  {
    vcp_process_linecoding_cmd(g_ep0_req, g_ep0_cmd_buf);
  }
  g_ep0_req = 0U;
  return USB_OK;
}

static usb_sts_type vcp_in_handler(void *udev, uint8_t ept_num)
{
  usbd_core_type *pudev = (usbd_core_type *)udev;
  if ((ept_num & 0x7FU) == (USB_VCP_IN_EPT & 0x7FU))
  {
    vcp_tx_kick_locked(pudev);
  }
  return USB_OK;
}

static usb_sts_type vcp_out_handler(void *udev, uint8_t ept_num)
{
  usbd_core_type *pudev = (usbd_core_type *)udev;
  if ((ept_num & 0x7FU) != (USB_VCP_OUT_EPT & 0x7FU))
  {
    return USB_OK;
  }

  /* Copy received packet into 512-byte static RX ring buffer (no protocol logic in ISR) */
  uint16_t len  = (uint16_t)usbd_get_recv_len(pudev, ept_num);
  uint16_t head = g_rx_head;
  for (uint16_t i = 0U; i < len; i++)
  {
    uint16_t next = (uint16_t)((head + 1U) & USB_VCP_RX_MASK);
    if (next == g_rx_tail)
    {
      break;
    }
    g_rx_ring[head] = g_rx_pkt[i];
    head = next;
  }
  g_rx_head = head;

  /* Re-arm Bulk OUT immediately if >= 64 B free, else hold HW NAK until main loop drains */
  if (rx_ring_free() >= USB_VCP_MAX_PKT)
  {
    g_rx_stalled = 0U;
    usbd_ept_recv(pudev, USB_VCP_OUT_EPT, g_rx_pkt, USB_VCP_MAX_PKT);
  }
  else
  {
    g_rx_stalled = 1U;
  }
  return USB_OK;
}

static usb_sts_type vcp_sof_handler(void *udev)
{
  (void)udev;
  return USB_OK;
}

static usb_sts_type vcp_event_handler(void *udev, usbd_event_type event)
{
  (void)udev;
  if (event == USBD_RESET_EVENT || event == USBD_SUSPEND_EVENT)
  {
    vcp_reset_streams();
  }
  return USB_OK;
}

static usbd_class_handler g_vcp_class_handler =
{
  vcp_init_handler,
  vcp_clear_handler,
  vcp_setup_handler,
  vcp_ept0_tx_handler,
  vcp_ept0_rx_handler,
  vcp_in_handler,
  vcp_out_handler,
  vcp_sof_handler,
  vcp_event_handler,
  NULL
};

/* ==================== USB Delay & IRQ Handlers ==================== */

void usb_delay_us(uint32_t us)
{
  /* Calibrated for 120 MHz HCLK (~24 loop iterations per microsecond) */
  for (uint32_t i = 0U; i < us; i++)
  {
    for (volatile uint32_t j = 0U; j < 24U; j++)
    {
      __NOP();
    }
  }
}

void usb_delay_ms(uint32_t ms)
{
  for (uint32_t i = 0U; i < ms; i++)
  {
    usb_delay_us(1000U);
  }
}

void USBFS_L_CAN1_RX0_IRQHandler(void)
{
  if (g_usb_dev.usb_reg != NULL)
  {
    usbd_irq_handler(&g_usb_dev);
  }
}

void USBFS_H_CAN1_TX_IRQHandler(void)
{
  if (g_usb_dev.usb_reg != NULL)
  {
    usbd_irq_handler(&g_usb_dev);
  }
}

/* ==================== Public Transport API ==================== */

void usb_vcp_quiesce(void)
{
  /* Mask and clear any USB NVIC IRQs left enabled/pending by the DFU bootloader */
  nvic_irq_disable(USBFS_L_CAN1_RX0_IRQn);
  nvic_irq_disable(USBFS_H_CAN1_TX_IRQn);
  NVIC_ClearPendingIRQ(USBFS_L_CAN1_RX0_IRQn);
  NVIC_ClearPendingIRQ(USBFS_H_CAN1_TX_IRQn);

  g_usb_dev.usb_reg    = NULL;
  g_usb_dev.conn_state = USB_CONN_STATE_DEFAULT;

  /* Reset USB peripheral FIRST, then force PHY power-down & D+ pull-up OFF so
     reset defaults (puo=0) never leave the 1.5k pull-up asserted during boot */
  crm_periph_clock_enable(CRM_USB_PERIPH_CLOCK, TRUE);
  crm_periph_reset(CRM_USB_PERIPH_RESET, TRUE);
  crm_periph_reset(CRM_USB_PERIPH_RESET, FALSE);
  usb_disconnect(USB);
  USB->ctrl   = 0x0003U; /* csrst=1, disusb=1, all USB IRQ enables=0 */
  USB->intsts = 0U;
  crm_periph_clock_enable(CRM_USB_PERIPH_CLOCK, FALSE);
}

void usb_vcp_init(void)
{
  gpio_init_type gpio_init_struct;

  /* 1. Quiesce NVIC & disconnect USB PHY BEFORE driving PA12 LOW via GPIO */
  usb_vcp_quiesce();
  vcp_reset_streams();

  /* 2. Force unmistakable 50 ms SE0 bus detach on PA12 (D+) using pure CPU delay
        (zero SysTick dependency) so Windows xHCI always re-enumerates cleanly */
  crm_periph_clock_enable(CRM_GPIOA_PERIPH_CLOCK, TRUE);
  gpio_bits_reset(GPIOA, GPIO_PINS_12);
  gpio_default_para_init(&gpio_init_struct);
  gpio_init_struct.gpio_pins           = GPIO_PINS_12;
  gpio_init_struct.gpio_mode           = GPIO_MODE_OUTPUT;
  gpio_init_struct.gpio_out_type       = GPIO_OUTPUT_PUSH_PULL;
  gpio_init_struct.gpio_pull           = GPIO_PULL_NONE;
  gpio_init_struct.gpio_drive_strength = GPIO_DRIVE_STRENGTH_MODERATE;
  gpio_init(GPIOA, &gpio_init_struct);
  usb_delay_ms(50U);

  /* 3. Release PA11 (DM) and PA12 (DP) back to floating input for USB PHY takeover */
  gpio_default_para_init(&gpio_init_struct);
  gpio_init_struct.gpio_pins = GPIO_PINS_11 | GPIO_PINS_12;
  gpio_init_struct.gpio_mode = GPIO_MODE_INPUT;
  gpio_init_struct.gpio_pull = GPIO_PULL_NONE;
  gpio_init(GPIOA, &gpio_init_struct);

  /* 4. Ensure exact 48.0 MHz USB clock from 120 MHz PLL (120 / 2.5 = 48 MHz) */
  crm_usb_clock_source_select(CRM_USB_CLOCK_SOURCE_PLL);
  crm_usb_clock_div_set(CRM_USB_DIV_2_5);

  /* 5. Clean peripheral reset and enable APB1 USB clock */
  crm_periph_clock_enable(CRM_USB_PERIPH_CLOCK, TRUE);
  crm_periph_reset(CRM_USB_PERIPH_RESET, TRUE);
  crm_periph_reset(CRM_USB_PERIPH_RESET, FALSE);

  /* 6. Silicon-safe PHY power-up (keep D+ pull-up OFF & csrst=1 during t_STARTUP) */
  USB->cfg_bit.puo = TRUE;
  USB->ctrl        = 0x0001U; /* disusb=0 (PHY on), csrst=1 (core reset), all IRQs off */
  usb_delay_us(20U);
  USB->intsts      = 0U;      /* wipe any transceiver power-up glitch flags */

  /* 7. Initialize Artery USBD core with static CDC class and descriptors */
  usbd_core_init(&g_usb_dev, USB, &g_vcp_class_handler, &g_vcp_desc_handler, 0U);

  /* Disable 1 kHz SOF/LSOF interrupts and clear any flags latched at reset release */
  usb_interrupt_enable(USB, USB_SOF_INT | USB_LSOF_INT, FALSE);
  USB->intsts = 0U;

  /* 8. Clear pending NVIC IRQs; keep SysTick (prio 4) above USB (prio 6) */
  NVIC_ClearPendingIRQ(USBFS_L_CAN1_RX0_IRQn);
  NVIC_ClearPendingIRQ(USBFS_H_CAN1_TX_IRQn);
  nvic_priority_group_config(NVIC_PRIORITY_GROUP_4);
  NVIC_SetPriority(SysTick_IRQn, 4U);
  nvic_irq_enable(USBFS_L_CAN1_RX0_IRQn, 6U, 0U);
  nvic_irq_enable(USBFS_H_CAN1_TX_IRQn,  6U, 0U);

  /* 9. Assert internal 1.5k D+ pull-up only now that PHY, NVIC and LCD are ready */
  usbd_connect(&g_usb_dev);
}

uint8_t usb_vcp_is_configured(void)
{
  return (g_usb_dev.conn_state == USB_CONN_STATE_CONFIGURED) ? 1U : 0U;
}

uint8_t usb_vcp_is_ready(void)
{
  return (g_usb_dev.conn_state == USB_CONN_STATE_CONFIGURED &&
          (g_ctrl_line_state & 0x01U) != 0U) ? 1U : 0U;
}

uint16_t usb_vcp_rx_available(void)
{
  /* Lock-free SPSC snapshot of aligned uint16_t indices (avoids IRQ masking on idle poll) */
  uint16_t head = g_rx_head;
  uint16_t tail = g_rx_tail;
  return (uint16_t)((head - tail) & USB_VCP_RX_MASK);
}

uint16_t usb_vcp_tx_free(void)
{
  uint32_t primask = vcp_irq_save();
  uint16_t free_bytes = (uint16_t)((USB_VCP_TX_RING_SIZE - 1U) - tx_ring_count());
  vcp_irq_restore(primask);
  return free_bytes;
}

uint16_t usb_vcp_read(uint8_t *dst, uint16_t max_len)
{
  if (dst == NULL || max_len == 0U)
  {
    return 0U;
  }

  /* Fast lock-free exit when RX ring is empty and OUT endpoint is not stalled */
  if (g_rx_head == g_rx_tail && g_rx_stalled == 0U)
  {
    return 0U;
  }

  uint32_t primask  = vcp_irq_save();
  uint16_t read_cnt = 0U;
  uint16_t tail     = g_rx_tail;
  while (read_cnt < max_len && tail != g_rx_head)
  {
    dst[read_cnt++] = g_rx_ring[tail];
    tail = (uint16_t)((tail + 1U) & USB_VCP_RX_MASK);
  }
  g_rx_tail = tail;

  /* Release Bulk OUT NAK backpressure once >= 64 B are free in the RX ring */
  if (g_rx_stalled != 0U &&
      rx_ring_free() >= USB_VCP_MAX_PKT &&
      g_usb_dev.conn_state == USB_CONN_STATE_CONFIGURED)
  {
    g_rx_stalled = 0U;
    usbd_ept_recv(&g_usb_dev, USB_VCP_OUT_EPT, g_rx_pkt, USB_VCP_MAX_PKT);
  }
  vcp_irq_restore(primask);

  return read_cnt;
}

uint16_t usb_vcp_write(const uint8_t *src, uint16_t len)
{
  if (src == NULL || len == 0U)
  {
    return 0U;
  }

  uint32_t primask = vcp_irq_save();
  if (g_usb_dev.conn_state != USB_CONN_STATE_CONFIGURED)
  {
    vcp_irq_restore(primask);
    return 0U;
  }

  uint16_t queued = 0U;
  uint16_t head   = g_tx_head;

  while (queued < len)
  {
    uint16_t next = (uint16_t)((head + 1U) & USB_VCP_TX_MASK);
    if (next == g_tx_tail)
    {
      break; /* TX ring full: non-blocking return */
    }
    g_tx_ring[head] = src[queued++];
    head = next;
  }
  g_tx_head = head;

  if (queued > 0U && g_tx_busy == 0U)
  {
    vcp_tx_kick_locked(&g_usb_dev);
  }
  vcp_irq_restore(primask);

  return queued;
}

void usb_vcp_poll(void)
{
  uint8_t buf[64];
  uint16_t n = usb_vcp_read(buf, (uint16_t)sizeof(buf));
  if (n == 0U)
  {
    return;
  }

  for (uint16_t i = 0U; i < n; i++)
  {
    uint8_t cmd = buf[i];
    if (cmd == 0x00U)
    {
      /* NanoVNA V2 NOP: ignore without blocking */
      continue;
    }
    if (cmd == 0x0DU)
    {
      /* NanoVNA V2 INDICATE: respond with '2' (0x32) */
      uint8_t resp = 0x32U;
      (void)usb_vcp_write(&resp, 1U);
    }
  }
}
