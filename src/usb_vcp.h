/**
  * @file     usb_vcp.h
  * @brief    Bare-metal USB CDC Virtual COM Port transport layer for AT32F403A
  *           (Zeenko SAA-2 / SAA-2N) built on Artery USBD middleware.
  *           100% static allocation, 512-byte RX/TX ring buffers, automatic ZLP.
  */

#ifndef __USB_VCP_H
#define __USB_VCP_H

#include <stdint.h>

#define USB_VCP_RX_RING_SIZE    512U
#define USB_VCP_TX_RING_SIZE    512U

/**
  * @brief  Quiesce any active USB peripheral/IRQ left over by the DFU bootloader.
  *         Call at startup BEFORE __enable_irq() so no stray USB IRQ can fire
  *         while g_usb_dev is uninitialized.
  */
void usb_vcp_quiesce(void);

/**
  * @brief  Initialize USB FS peripheral (48 MHz from 120 MHz PLL / 2.5),
  *         force clean D+ re-enumeration, configure NVIC and connect CDC VCP.
  */
void usb_vcp_init(void);

/**
  * @brief  Returns 1 if the USB device is enumerated and configured by host.
  */
uint8_t usb_vcp_is_configured(void);

/**
  * @brief  Returns 1 if USB is configured AND host has asserted DTR.
  */
uint8_t usb_vcp_is_ready(void);

/**
  * @brief  Returns number of unread bytes waiting in the RX ring buffer.
  */
uint16_t usb_vcp_rx_available(void);

/**
  * @brief  Pop up to max_len bytes from the RX ring buffer (non-blocking).
  *         Automatically releases OUT NAK backpressure when space opens up.
  * @retval Actual number of bytes copied into dst.
  */
uint16_t usb_vcp_read(uint8_t *dst, uint16_t max_len);

/**
  * @brief  Returns free space (in bytes) currently available in the TX ring buffer.
  */
uint16_t usb_vcp_tx_free(void);

/**
  * @brief  Queue up to len bytes into the static TX ring buffer (non-blocking)
  *         and start Bulk IN transfer. Automatically appends a ZLP when a
  *         transfer finishes on an exact 64-byte packet boundary.
  * @retval Actual number of bytes accepted into the TX ring buffer.
  */
uint16_t usb_vcp_write(const uint8_t *src, uint16_t len);

/**
  * @brief  Main-loop non-blocking smoke test / transport poller.
  *         Handles NanoVNA V2 INDICATE (0x0D -> '2') and ignores NOP (0x00).
  */
void usb_vcp_poll(void);

#endif /* __USB_VCP_H */
