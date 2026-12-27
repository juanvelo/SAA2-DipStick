/**
  * @file     protocol_v2.c
  * @brief    Non-blocking NanoVNA V2 binary protocol state machine over USB CDC VCP.
  *           - 100% static memory (zero malloc/free)
  *           - Streams coherent raw IQ samples (32 B LE) directly via rf_rx_measure_raw_v2()
  *           - Arbitrates USB_ACTIVE vs local LCD with 5 s inactivity timeout & button abort
  */

#include "protocol_v2.h"
#include "usb_vcp.h"
#include "rf_rx.h"
#include "cal_osl.h"
#include "cal_s21.h"
#include "flash_store.h"
#include "si5351.h"
#include "adf4350.h"
#include "ili9341.h"
#include "themes.h"
#include "ui_menu.h"

/* ==================== Parser & Protocol State (100% Static) ==================== */

typedef enum
{
  V2_PS_IDLE = 0,
  V2_PS_ADDR,
  V2_PS_COUNT,
  V2_PS_PAYLOAD
} v2_parse_state_t;

/* Standard V2 registers + 256-byte shadow store for extra RW registers (0x40..0x4F, etc.) */
static uint64_t g_sweep_start_hz   = 50000ULL;
static uint64_t g_sweep_step_hz    = 1000000ULL;
static uint16_t g_sweep_points     = 101U;
static uint16_t g_vals_per_freq    = 1U;
static uint8_t  g_raw_samples_mode = 0U;
static uint8_t  g_reg_shadow[256];

/* Parser state machine */
static v2_parse_state_t g_pstate   = V2_PS_IDLE;
static uint8_t  g_cmd_op           = 0U;
static uint8_t  g_cmd_addr         = 0U;
static uint8_t  g_cmd_expect       = 0U;
static uint8_t  g_cmd_pos          = 0U;
static uint8_t  g_cmd_buf[8];

/* Streaming FIFO state (shared between raw 0x30 and calibrated 0x88) */
static uint16_t g_freq_idx         = 0U;
static uint16_t g_val_sub_idx      = 0U;
static uint16_t g_fifo_rem         = 0U;
static uint8_t  g_fifo_reg         = V2_REG_VALUES_FIFO;
static uint32_t g_last_tuned_hz    = 0UL;
static uint8_t  g_last_tuned_valid = 0U;

/* USB_ACTIVE arbitration, DipStick mode & 5 s inactivity tracking */
static uint8_t  g_usb_active       = 0U;
static uint8_t  g_dips_mode        = DIPS_MODE_LOCAL;
static uint32_t g_last_activity_ms = 0UL;

/* ==================== Register Read / Write Helpers ==================== */

static uint32_t v2_dips_caps(void)
{
  uint32_t caps = DIPS_CAP_S11
                | DIPS_CAP_S21
                | DIPS_CAP_OSL_FLASH
                | DIPS_CAP_S21_FLASH
                | DIPS_CAP_CAL_STREAM;
#ifdef TARGET_SAA2N
  caps |= DIPS_CAP_TARGET_SAA2N;
#endif
  return caps;
}

static uint8_t v2_reg_read_byte(uint8_t addr)
{
  if (addr < 0x08U)
  {
    return (uint8_t)((g_sweep_start_hz >> (8U * (uint32_t)addr)) & 0xFFULL);
  }
  if (addr >= 0x10U && addr < 0x18U)
  {
    uint32_t shift = 8U * (uint32_t)(addr - 0x10U);
    return (uint8_t)((g_sweep_step_hz >> shift) & 0xFFULL);
  }
  if (addr == 0x20U) { return (uint8_t)(g_sweep_points & 0xFFU); }
  if (addr == 0x21U) { return (uint8_t)((g_sweep_points >> 8) & 0xFFU); }
  if (addr == 0x22U) { return (uint8_t)(g_vals_per_freq & 0xFFU); }
  if (addr == 0x23U) { return (uint8_t)((g_vals_per_freq >> 8) & 0xFFU); }
  if (addr == V2_REG_RAW_SAMPLES_MODE) { return g_raw_samples_mode; }

  /* DipStick extension registers (0x80 - 0xDF) */
  if (addr >= REG_DIPS_MAGIC && addr < (REG_DIPS_MAGIC + 4U))
  {
    uint32_t shift = 8U * (uint32_t)(addr - REG_DIPS_MAGIC);
    return (uint8_t)((DIPS_MAGIC_VALUE >> shift) & 0xFFUL);
  }
  if (addr == REG_DIPS_MODE)
  {
    return g_dips_mode;
  }
  if (addr >= REG_DIPS_CAPS && addr < (REG_DIPS_CAPS + 4U))
  {
    uint32_t shift = 8U * (uint32_t)(addr - REG_DIPS_CAPS);
    return (uint8_t)((v2_dips_caps() >> shift) & 0xFFUL);
  }
  if (addr >= DIPS_REG_RANGE_BASE && addr <= DIPS_REG_RANGE_END)
  {
    return 0x00U;
  }

  switch (addr)
  {
    case V2_REG_DEVICE_VARIANT:   return V2_DEVICE_VARIANT_VAL;
    case V2_REG_PROTOCOL_VERSION: return V2_PROTOCOL_VERSION_VAL;
    case V2_REG_HARDWARE_REV:     return V2_HARDWARE_REV_VAL;
    case V2_REG_FIRMWARE_MAJOR:   return V2_FIRMWARE_MAJOR_VAL;
    case V2_REG_FIRMWARE_MINOR:   return V2_FIRMWARE_MINOR_VAL;
    default:                      return g_reg_shadow[addr];
  }
}

static void v2_reg_write_byte(uint8_t addr, uint8_t val)
{
  /* Preserve read-only identity registers (0xF0..0xF4) */
  if (addr >= V2_REG_DEVICE_VARIANT && addr <= V2_REG_FIRMWARE_MINOR)
  {
    return;
  }

  /* DipStick extension range (0x80..0xDF): only 0x84 (mode) and 0x88 (cal FIFO) are writable */
  if (addr >= DIPS_REG_RANGE_BASE && addr <= DIPS_REG_RANGE_END)
  {
    if (addr == REG_DIPS_CAL_FIFO)
    {
      g_freq_idx         = 0U;
      g_val_sub_idx      = 0U;
      g_fifo_rem         = 0U;
      g_fifo_reg         = REG_DIPS_CAL_FIFO;
      g_last_tuned_valid = 0U;
    }
    return;
  }

  g_reg_shadow[addr] = val;

  if (addr < 0x08U)
  {
    uint32_t shift = 8U * (uint32_t)addr;
    g_sweep_start_hz   = (g_sweep_start_hz & ~(0xFFULL << shift)) | ((uint64_t)val << shift);
    g_freq_idx         = 0U;
    g_val_sub_idx      = 0U;
    g_last_tuned_valid = 0U;
    return;
  }
  if (addr >= 0x10U && addr < 0x18U)
  {
    uint32_t shift = 8U * (uint32_t)(addr - 0x10U);
    g_sweep_step_hz    = (g_sweep_step_hz & ~(0xFFULL << shift)) | ((uint64_t)val << shift);
    g_freq_idx         = 0U;
    g_val_sub_idx      = 0U;
    g_last_tuned_valid = 0U;
    return;
  }
  if (addr == 0x20U)
  {
    g_sweep_points     = (uint16_t)((g_sweep_points & 0xFF00U) | (uint16_t)val);
    g_freq_idx         = 0U;
    g_val_sub_idx      = 0U;
    g_last_tuned_valid = 0U;
    return;
  }
  if (addr == 0x21U)
  {
    g_sweep_points     = (uint16_t)((g_sweep_points & 0x00FFU) | ((uint16_t)val << 8));
    g_freq_idx         = 0U;
    g_val_sub_idx      = 0U;
    g_last_tuned_valid = 0U;
    return;
  }
  if (addr == 0x22U)
  {
    g_vals_per_freq = (uint16_t)((g_vals_per_freq & 0xFF00U) | (uint16_t)val);
    g_freq_idx      = 0U;
    g_val_sub_idx   = 0U;
    return;
  }
  if (addr == 0x23U)
  {
    g_vals_per_freq = (uint16_t)((g_vals_per_freq & 0x00FFU) | ((uint16_t)val << 8));
    g_freq_idx      = 0U;
    g_val_sub_idx   = 0U;
    return;
  }
  if (addr == V2_REG_RAW_SAMPLES_MODE)
  {
    g_raw_samples_mode = val;
    return;
  }
  if (addr == V2_REG_VALUES_FIFO)
  {
    /* Writing register 0x30 clears FIFO and resets USB sweep index to 0 */
    g_freq_idx         = 0U;
    g_val_sub_idx      = 0U;
    g_fifo_rem         = 0U;
    g_fifo_reg         = V2_REG_VALUES_FIFO;
    g_last_tuned_valid = 0U;
  }
}

static void v2_exec_write(uint8_t addr, const uint8_t *buf, uint8_t len, uint32_t now_ms)
{
  for (uint8_t i = 0U; i < len; i++)
  {
    v2_reg_write_byte((uint8_t)(addr + i), buf[i]);
  }

  /* DipStick mode control register (0x84): 0x00=LOCAL (exit USB), 0x01=USB_V2, 0x02=USB_CAL */
  if (addr == REG_DIPS_MODE && len >= 1U)
  {
    if (buf[0] == DIPS_MODE_LOCAL)
    {
      protocol_v2_exit_usb_mode();
    }
    else if (buf[0] == DIPS_MODE_USB_V2 || buf[0] == DIPS_MODE_USB_CAL)
    {
      g_usb_active       = 1U;
      g_dips_mode        = buf[0];
      g_last_activity_ms = now_ms;
    }
    return;
  }

  /* DipStick calibrated FIFO clear (0x88) enters USB_CAL mode */
  if (addr == REG_DIPS_CAL_FIFO)
  {
    g_usb_active       = 1U;
    g_dips_mode        = DIPS_MODE_USB_CAL;
    g_last_activity_ms = now_ms;
    return;
  }

  /* Register 0x26 = 0x02 explicitly requests leaving USB mode (SAA2 / NanoVNA-App) */
  if (addr == V2_REG_RAW_SAMPLES_MODE && len >= 1U && buf[0] == 0x02U)
  {
    protocol_v2_exit_usb_mode();
    return;
  }

  /* Enter USB_ACTIVE on sweep register or FIFO control writes */
  if (addr <= 0x26U || addr == V2_REG_VALUES_FIFO)
  {
    g_usb_active       = 1U;
    if (g_dips_mode == DIPS_MODE_LOCAL || addr == V2_REG_VALUES_FIFO)
    {
      g_dips_mode = DIPS_MODE_USB_V2;
    }
    g_last_activity_ms = now_ms;
  }
  else if (g_usb_active != 0U)
  {
    g_last_activity_ms = now_ms;
  }
}

static void v2_exec_read(uint8_t addr, uint8_t len, uint32_t now_ms)
{
  uint8_t resp[8];
  for (uint8_t i = 0U; i < len; i++)
  {
    resp[i] = v2_reg_read_byte((uint8_t)(addr + i));
  }
  (void)usb_vcp_write(resp, len);

  if (g_usb_active != 0U)
  {
    g_last_activity_ms = now_ms;
  }
}

static void v2_feed_byte(uint8_t b, uint32_t now_ms)
{
  switch (g_pstate)
  {
    case V2_PS_IDLE:
      switch (b)
      {
        case V2_OP_NOP:
          break;

        case V2_OP_INDICATE:
        {
          uint8_t reply = V2_INDICATE_REPLY;
          (void)usb_vcp_write(&reply, 1U);
          if (g_usb_active != 0U)
          {
            g_last_activity_ms = now_ms;
          }
          break;
        }

        case V2_OP_READ1:
        case V2_OP_READ2:
        case V2_OP_READ4:
        case V2_OP_READ8:
        case V2_OP_READFIFO:
          g_cmd_op = b;
          g_pstate = V2_PS_ADDR;
          break;

        case V2_OP_WRITE1:
          g_cmd_op     = b;
          g_cmd_expect = 1U;
          g_pstate     = V2_PS_ADDR;
          break;

        case V2_OP_WRITE2:
          g_cmd_op     = b;
          g_cmd_expect = 2U;
          g_pstate     = V2_PS_ADDR;
          break;

        case V2_OP_WRITE4:
          g_cmd_op     = b;
          g_cmd_expect = 4U;
          g_pstate     = V2_PS_ADDR;
          break;

        case V2_OP_WRITE8:
          g_cmd_op     = b;
          g_cmd_expect = 8U;
          g_pstate     = V2_PS_ADDR;
          break;

        default:
          /* Ignore unknown byte and stay in IDLE */
          break;
      }
      break;

    case V2_PS_ADDR:
      g_cmd_addr = b;
      if (g_cmd_op == V2_OP_READ1)
      {
        v2_exec_read(g_cmd_addr, 1U, now_ms);
        g_pstate = V2_PS_IDLE;
      }
      else if (g_cmd_op == V2_OP_READ2)
      {
        v2_exec_read(g_cmd_addr, 2U, now_ms);
        g_pstate = V2_PS_IDLE;
      }
      else if (g_cmd_op == V2_OP_READ4)
      {
        v2_exec_read(g_cmd_addr, 4U, now_ms);
        g_pstate = V2_PS_IDLE;
      }
      else if (g_cmd_op == V2_OP_READ8)
      {
        v2_exec_read(g_cmd_addr, 8U, now_ms);
        g_pstate = V2_PS_IDLE;
      }
      else if (g_cmd_op == V2_OP_READFIFO)
      {
        g_pstate = V2_PS_COUNT;
      }
      else
      {
        g_cmd_pos = 0U;
        g_pstate  = V2_PS_PAYLOAD;
      }
      break;

    case V2_PS_COUNT:
      if (g_cmd_addr == V2_REG_VALUES_FIFO || g_cmd_addr == REG_DIPS_CAL_FIFO)
      {
        g_usb_active       = 1U;
        g_dips_mode        = (g_cmd_addr == REG_DIPS_CAL_FIFO) ? DIPS_MODE_USB_CAL : DIPS_MODE_USB_V2;
        g_fifo_reg         = g_cmd_addr;
        g_last_activity_ms = now_ms;
        /* In SAA2 / NanoVNA-App / DipStick protocol, count == 0 means read all sweepPoints */
        uint16_t req = (b != 0U) ? (uint16_t)b : g_sweep_points;
        if (req > 0U)
        {
          uint32_t tot = (uint32_t)g_fifo_rem + (uint32_t)req;
          g_fifo_rem = (tot > 0xFFFFUL) ? 0xFFFFU : (uint16_t)tot;
        }
      }
      g_pstate = V2_PS_IDLE;
      break;

    case V2_PS_PAYLOAD:
      g_cmd_buf[g_cmd_pos++] = b;
      if (g_cmd_pos >= g_cmd_expect)
      {
        v2_exec_write(g_cmd_addr, g_cmd_buf, g_cmd_expect, now_ms);
        g_pstate = V2_PS_IDLE;
      }
      break;
  }
}

/* ==================== FIFO 0x30 / 0x88 Single-Point Measurement & Stream ==================== */

static void v2_stream_one_sample(uint32_t now_ms, void (*delay_fn)(uint32_t ms))
{
  if (g_fifo_rem == 0U)
  {
    return;
  }

  /* Guarantee atomic FIFO frame write into TX ring (32 B raw 0x30 or 20 B cal 0x88) */
  uint16_t frame_sz = (g_fifo_reg == REG_DIPS_CAL_FIFO)
                        ? (uint16_t)sizeof(dips_cal_sample_t)
                        : (uint16_t)sizeof(v2_fifo_sample_t);
  if (usb_vcp_tx_free() < frame_sz)
  {
    return;
  }

  uint16_t pts = (g_sweep_points > 0U) ? g_sweep_points : 1U;
  uint16_t vpf = (g_vals_per_freq > 0U) ? g_vals_per_freq : 1U;

  if (g_freq_idx >= pts)
  {
    g_freq_idx    = 0U;
    g_val_sub_idx = 0U;
  }

  uint64_t f64 = g_sweep_start_hz + (uint64_t)g_freq_idx * g_sweep_step_hz;
  uint32_t f32;
  if (f64 < (uint64_t)SI5351_FREQ_MIN_HZ)
  {
    f32 = SI5351_FREQ_MIN_HZ;
  }
  else if (f64 > (uint64_t)ADF4350_FREQ_MAX_HZ)
  {
    f32 = ADF4350_FREQ_MAX_HZ;
  }
  else
  {
    f32 = (uint32_t)f64;
  }

  if (g_last_tuned_valid == 0U || f32 != g_last_tuned_hz)
  {
    uint8_t first_pt = (g_last_tuned_valid == 0U || g_freq_idx == 0U) ? 1U : 0U;
    (void)rf_rx_set_freq(f32);
    if (delay_fn != 0)
    {
      delay_fn(rf_rx_recommended_settle_ms(first_pt));
    }
    g_last_tuned_hz    = f32;
    g_last_tuned_valid = 1U;
  }

  if (g_fifo_reg == REG_DIPS_CAL_FIFO)
  {
    /* DipStick Phase 2 calibrated FIFO (0x88): 20 B LE float32 S11/S21 + flags */
    rf_rx_s11_t s11_raw;
    rf_rx_s21_t s21_raw;
    rf_rx_measure_s11_s21(&s11_raw, &s21_raw, 1U);

    cal_cpx_t s11 = { s11_raw.re, s11_raw.im };
    cal_cpx_t s21 = { s21_raw.re, s21_raw.im };
    uint8_t flags = 0U;

    cal_osl_term_t osl_term;
    if (flash_store_get_term_at_freq(f32, &osl_term) >= 0)
    {
      s11    = cal_osl_apply_term(&osl_term, s11);
      flags |= DIPS_CAL_FLAG_OSL_VALID;
    }

    cal_s21_term_t s21_term;
    if (flash_store_get_s21_term_at_freq(f32, &s21_term) >= 0)
    {
      s21    = cal_s21_apply_term(s21_term.e_t, s21_term.e_x, s21_term.flags, s21);
      flags |= DIPS_CAL_FLAG_S21_VALID;
      if ((s21_term.flags & CAL_S21_FLAG_ISOLN) != 0UL)
      {
        flags |= DIPS_CAL_FLAG_S21_ISOLN;
      }
    }

    dips_cal_sample_t cpkt;
    cpkt.s11_re     = s11.re;
    cpkt.s11_im     = s11.im;
    cpkt.s21_re     = s21.re;
    cpkt.s21_im     = s21.im;
    cpkt.freq_index = g_freq_idx;
    cpkt.flags      = flags;
    cpkt.reserved   = 0U;

    (void)usb_vcp_write((const uint8_t *)&cpkt, (uint16_t)sizeof(cpkt));
  }
  else
  {
    /* Standard NanoVNA V2 raw FIFO (0x30): 32 B LE int32 IQ + 0x46 rolling checksum */
    rf_rx_raw_v2_t raw;
    rf_rx_measure_raw_v2(&raw);

    v2_fifo_sample_t pkt;
    pkt.fwd0_re     = raw.fwd0_re;
    pkt.fwd0_im     = raw.fwd0_im;
    pkt.rev0_re     = raw.rev0_re;
    pkt.rev0_im     = raw.rev0_im;
    pkt.rev1_re     = raw.rev1_re;
    pkt.rev1_im     = raw.rev1_im;
    pkt.freq_index  = g_freq_idx;
    pkt.reserved[0] = 0U;
    pkt.reserved[1] = 0U;
    pkt.reserved[2] = 0U;
    pkt.reserved[3] = 0U;
    pkt.reserved[4] = 0U;
    pkt.reserved[5] = 0U;

    /* SAA2 / NanoVNA-App rolling checksum (seed 0x46 over bytes 0..30 -> byte 31) */
    uint8_t csum = 0x46U;
    const uint8_t *raw_bytes = (const uint8_t *)&pkt;
    for (uint8_t i = 0U; i < 31U; i++)
    {
      csum = (uint8_t)((csum ^ (uint8_t)((csum << 1) | 1U)) ^ raw_bytes[i]);
    }
    pkt.reserved[5] = csum;

    (void)usb_vcp_write((const uint8_t *)&pkt, (uint16_t)sizeof(pkt));
  }

  g_val_sub_idx++;
  if (g_val_sub_idx >= vpf)
  {
    g_val_sub_idx = 0U;
    g_freq_idx++;
    if (g_freq_idx >= pts)
    {
      g_freq_idx = 0U;
    }
  }

  g_fifo_rem--;
  g_last_activity_ms = now_ms;
}

/* ==================== Public Runtime API ==================== */

void protocol_v2_init(void)
{
  g_sweep_start_hz   = 50000ULL;
  g_sweep_step_hz    = 1000000ULL;
  g_sweep_points     = 101U;
  g_vals_per_freq    = 1U;
  g_raw_samples_mode = 0U;
  for (uint16_t i = 0U; i < 256U; i++)
  {
    g_reg_shadow[i] = 0U;
  }

  g_pstate           = V2_PS_IDLE;
  g_cmd_op           = 0U;
  g_cmd_addr         = 0U;
  g_cmd_expect       = 0U;
  g_cmd_pos          = 0U;

  g_freq_idx         = 0U;
  g_val_sub_idx      = 0U;
  g_fifo_rem         = 0U;
  g_fifo_reg         = V2_REG_VALUES_FIFO;
  g_last_tuned_hz    = 0UL;
  g_last_tuned_valid = 0U;

  g_usb_active       = 0U;
  g_dips_mode        = DIPS_MODE_LOCAL;
  g_last_activity_ms = 0UL;
}

void protocol_v2_step(uint32_t now_ms, void (*delay_fn)(uint32_t ms))
{
  if (usb_vcp_is_configured() == 0U)
  {
    if (g_usb_active != 0U || g_fifo_rem != 0U)
    {
      protocol_v2_exit_usb_mode();
    }
    return;
  }

  /* Strict response ordering & zero dropped bytes: check lock-free RX availability
     first so idle main-loop polling never masks global IRQs */
  if (g_fifo_rem == 0U && usb_vcp_rx_available() > 0U)
  {
    uint8_t b = 0U;
    uint16_t budget = 64U;
    while (g_fifo_rem == 0U && budget > 0U && usb_vcp_tx_free() >= 8U &&
           usb_vcp_read(&b, 1U) == 1U)
    {
      v2_feed_byte(b, now_ms);
      budget--;
    }
  }

  /* Stream at most one 32-byte FIFO point per main-loop iteration */
  if (g_fifo_rem != 0U)
  {
    v2_stream_one_sample(now_ms, delay_fn);
  }

  /* 5-second inactivity timeout exits USB_ACTIVE cleanly */
  if (g_usb_active != 0U &&
      (uint32_t)(now_ms - g_last_activity_ms) >= V2_USB_INACTIVITY_MS)
  {
    protocol_v2_exit_usb_mode();
  }
}

uint8_t protocol_v2_is_usb_active(void)
{
  return g_usb_active;
}

void protocol_v2_exit_usb_mode(void)
{
  g_usb_active       = 0U;
  g_dips_mode        = DIPS_MODE_LOCAL;
  g_fifo_rem         = 0U;
  g_fifo_reg         = V2_REG_VALUES_FIFO;
  g_last_tuned_valid = 0U;
  g_pstate           = V2_PS_IDLE;
}

/* ==================== One-Shot "USB MODE (V2)" Screen (2.8" / 4.0") ==================== */

#ifdef TARGET_SAA2N
#define U2_CARD_X      36U
#define U2_CARD_Y      64U
#define U2_CARD_W      408U
#define U2_CARD_H      188U
#define U2_TTL_X       136U   /* 13 chars * 16 px = 208 px -> centered in 480 */
#define U2_TTL_Y       96U
#define U2_SUB1_X      136U   /* 26 chars * 8 px  = 208 px */
#define U2_SUB1_Y      136U
#define U2_SUB2_X      128U   /* 28 chars * 8 px  = 224 px */
#define U2_SUB2_Y      164U
#define U2_HINT_X      144U   /* 24 chars * 8 px  = 192 px */
#define U2_HINT_Y      214U
#else
#define U2_CARD_X      16U
#define U2_CARD_Y      44U
#define U2_CARD_W      288U
#define U2_CARD_H      152U
#define U2_TTL_X       56U    /* 13 chars * 16 px = 208 px -> centered in 320 */
#define U2_TTL_Y       66U
#define U2_SUB1_X      56U    /* 26 chars * 8 px  = 208 px */
#define U2_SUB1_Y      102U
#define U2_SUB2_X      48U    /* 28 chars * 8 px  = 224 px */
#define U2_SUB2_Y      124U
#define U2_HINT_X      64U    /* 24 chars * 8 px  = 192 px */
#define U2_HINT_Y      164U
#endif

void protocol_v2_draw_usb_screen(void)
{
  const dt_theme_t *T = theme_current();

  ili9341_fill_screen(T->bg);
  ui_dt_status_bar("USB MODE (V2)", "V2", 1U, 0U);

  ili9341_fill_rect(U2_CARD_X, U2_CARD_Y, U2_CARD_W, U2_CARD_H, T->panel);
  ili9341_draw_rect(U2_CARD_X, U2_CARD_Y, U2_CARD_W, U2_CARD_H, T->accent);
  ili9341_fill_rect(U2_CARD_X, U2_CARD_Y, 5U, U2_CARD_H, T->accent);

  ili9341_draw_string(U2_TTL_X,  U2_TTL_Y,  "USB MODE (V2)",                T->accent_text, T->panel, 2U);
  ili9341_draw_string(U2_SUB1_X, U2_SUB1_Y, "NanoVNA V2 Binary Protocol",   T->strong,      T->panel, 1U);
  ili9341_draw_string(U2_SUB2_X, U2_SUB2_Y, "Host PC controlling RF sweep", T->text,        T->panel, 1U);
  ili9341_draw_string(U2_HINT_X, U2_HINT_Y, "Press any button to exit",     T->muted,       T->panel, 1U);
}
