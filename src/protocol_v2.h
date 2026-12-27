/**
  * @file     protocol_v2.h
  * @brief    Shared binary protocol contract for SAA2-DipStick over USB CDC:
  *           - Standard NanoVNA V2 binary protocol (NanoVNA-Saver / NanoVNA-App / NanoVNA-QT)
  *           - Reserved DipStick extension register range (0x80 - 0xDF) for Phase 2 / Web UI
  *
  *           Wire format: strictly Little-Endian, packed (zero hidden padding).
  *           Target MCU : Artery AT32F403A (Zeenko SAA-2 2.8" and SAA-2N 4.0").
  */

#ifndef __PROTOCOL_V2_H
#define __PROTOCOL_V2_H

#include <stdint.h>

/* ==================== 1. Standard NanoVNA V2 Opcodes ==================== */

typedef enum
{
  V2_OP_NOP       = 0x00U, /* 1 B total: no-op / resync (8x 0x00 resets parser)  */
  V2_OP_INDICATE  = 0x0DU, /* 1 B total: responds with 0x32 ('2')                */
  V2_OP_READ1     = 0x10U, /* 2 B (op, addr): responds 1 B                       */
  V2_OP_READ2     = 0x11U, /* 2 B (op, addr): responds 2 B LE                    */
  V2_OP_READ4     = 0x12U, /* 2 B (op, addr): responds 4 B LE                    */
  V2_OP_READ8     = 0x13U, /* 2 B (op, addr): responds 8 B LE                    */
  V2_OP_READFIFO  = 0x18U, /* 3 B (op, addr, count): count=0 -> sweepPoints      */
  V2_OP_WRITE1    = 0x20U, /* 3 B (op, addr, val8)                               */
  V2_OP_WRITE2    = 0x21U, /* 4 B (op, addr, val16 LE)                           */
  V2_OP_WRITE4    = 0x22U, /* 6 B (op, addr, val32 LE)                           */
  V2_OP_WRITE8    = 0x23U  /* 10 B (op, addr, val64 LE)                          */
} v2_opcode_t;

#define V2_INDICATE_REPLY           0x32U /* ASCII '2' */

/* ==================== 2. Standard NanoVNA V2 Register Map ==================== */

#define V2_REG_SWEEP_START          0x00U /* uint64_t LE: sweepStartHz (Hz)      */
#define V2_REG_SWEEP_STEP           0x10U /* uint64_t LE: sweepStepHz  (Hz)      */
#define V2_REG_SWEEP_POINTS         0x20U /* uint16_t LE: sweepPoints            */
#define V2_REG_VALUES_PER_FREQ      0x22U /* uint16_t LE: valuesPerFrequency     */
#define V2_REG_RAW_SAMPLES_MODE     0x26U /* uint8_t    : rawSamplesMode (0)     */
#define V2_REG_VALUES_FIFO          0x30U /* FIFO: 32 B/sample; WRITE1 clears it */

#define V2_REG_DEVICE_VARIANT       0xF0U /* uint8_t R/O: 0x02 (NanoVNA V2)      */
#define V2_REG_PROTOCOL_VERSION     0xF1U /* uint8_t R/O: 0x01                   */
#define V2_REG_HARDWARE_REV         0xF2U /* uint8_t R/O: 0x02 (SAA2) / 0x04 (2N)*/
#define V2_REG_FIRMWARE_MAJOR       0xF3U /* uint8_t R/O: 1                      */
#define V2_REG_FIRMWARE_MINOR       0xF4U /* uint8_t R/O: 2                      */

/* Identity constants */
#define V2_DEVICE_VARIANT_VAL       0x02U
#define V2_PROTOCOL_VERSION_VAL     0x01U
#define V2_HW_REV_SAA2              0x02U
#define V2_HW_REV_SAA2N             0x04U
#ifdef TARGET_SAA2N
#define V2_HARDWARE_REV_VAL         V2_HW_REV_SAA2N
#else
#define V2_HARDWARE_REV_VAL         V2_HW_REV_SAA2
#endif
#define V2_FIRMWARE_MAJOR_VAL       1U
#define V2_FIRMWARE_MINOR_VAL       2U

/* ==================== 3. Packed Wire Structures (Little-Endian) ==================== */

/**
  * @brief  Standard NanoVNA V2 FIFO sample (register 0x30), exactly 32 bytes LE.
  *         Host computes raw S11 = rev0 / fwd0 and raw S21 = rev1 / fwd0.
  */
typedef struct __attribute__((packed))
{
  int32_t  fwd0_re;       /* Offset 0x00: Forward/reference channel I            */
  int32_t  fwd0_im;       /* Offset 0x04: Forward/reference channel Q            */
  int32_t  rev0_re;       /* Offset 0x08: Port 1 reflection (S11) I              */
  int32_t  rev0_im;       /* Offset 0x0C: Port 1 reflection (S11) Q              */
  int32_t  rev1_re;       /* Offset 0x10: Port 2 transmission (S21) I            */
  int32_t  rev1_im;       /* Offset 0x14: Port 2 transmission (S21) Q            */
  uint16_t freq_index;    /* Offset 0x18: Sweep frequency index (0..points-1)    */
  uint8_t  reserved[6];   /* Offset 0x1A: [0..4]=0x00, [5]=0x46 rolling checksum */
} v2_fifo_sample_t;

_Static_assert(sizeof(v2_fifo_sample_t) == 32U, "v2_fifo_sample_t must be exactly 32 bytes");

/* ==================== 4. Reserved DipStick Extensions (0x80 - 0xDF, Phase 2) ==================== */

#define DIPS_REG_RANGE_BASE         0x80U
#define DIPS_REG_RANGE_END          0xDFU

#define REG_DIPS_MAGIC              0x80U /* uint32_t R/O: "DIPS" (0x53504944 LE)*/
#define REG_DIPS_MODE               0x84U /* uint8_t  R/W: local vs USB mode     */
#define REG_DIPS_CAL_FIFO           0x88U /* FIFO R/O    : MCU-calibrated stream */
#define REG_DIPS_CAPS               0x8CU /* uint32_t R/O: capability bitmask    */

#define DIPS_MAGIC_VALUE            0x53504944UL /* 'D','I','P','S' Little-Endian */

typedef enum
{
  DIPS_MODE_LOCAL   = 0x00U, /* Standalone local LCD / button / touch operation  */
  DIPS_MODE_USB_V2  = 0x01U, /* Host controls sweep via raw V2 FIFO (0x30)       */
  DIPS_MODE_USB_CAL = 0x02U  /* Phase 2: Host reads MCU-calibrated FIFO (0x88)   */
} dips_mode_t;

/* Capability bitmask for REG_DIPS_CAPS (0x8C) */
#define DIPS_CAP_S11                (1UL << 0) /* 1-port S11 reflection          */
#define DIPS_CAP_S21                (1UL << 1) /* 2-port S21 transmission        */
#define DIPS_CAP_TARGET_SAA2N       (1UL << 2) /* 1 = 4.0" 480x320, 0 = 2.8"     */
#define DIPS_CAP_OSL_FLASH          (1UL << 3) /* 6 OSL Flash slots (0x08039000) */
#define DIPS_CAP_S21_FLASH          (1UL << 4) /* 6 S21 Flash slots (0x08036000) */
#define DIPS_CAP_CAL_STREAM         (1UL << 5) /* Phase 2 calibrated FIFO 0x88   */

/* Phase 2 calibrated FIFO sample flags (dips_cal_sample_t.flags) */
#define DIPS_CAL_FLAG_OSL_VALID     (1U << 0)  /* S11 corrected with Flash OSL   */
#define DIPS_CAL_FLAG_S21_VALID     (1U << 1)  /* S21 corrected with Flash S21   */
#define DIPS_CAL_FLAG_S21_ISOLN     (1U << 2)  /* S21 includes Isolation term    */

/**
  * @brief  Phase 2 MCU-calibrated sample (register 0x88), exactly 20 bytes LE.
  */
typedef struct __attribute__((packed))
{
  float    s11_re;        /* Offset 0x00: Calibrated S11 real (IEEE-754 float32) */
  float    s11_im;        /* Offset 0x04: Calibrated S11 imag                    */
  float    s21_re;        /* Offset 0x08: Calibrated S21 real                    */
  float    s21_im;        /* Offset 0x0C: Calibrated S21 imag                    */
  uint16_t freq_index;    /* Offset 0x10: Sweep frequency index                  */
  uint8_t  flags;         /* Offset 0x12: DIPS_CAL_FLAG_* bitmask                */
  uint8_t  reserved;      /* Offset 0x13: Reserved, always 0x00                  */
} dips_cal_sample_t;

_Static_assert(sizeof(dips_cal_sample_t) == 20U, "dips_cal_sample_t must be exactly 20 bytes");

/* ==================== 5. Firmware Runtime Interface ==================== */

#define V2_USB_INACTIVITY_MS        5000UL

/**
  * @brief  Initialize NanoVNA V2 binary protocol state machine and default registers.
  */
void protocol_v2_init(void);

/**
  * @brief  Non-blocking main-loop step: parses incoming USB RX bytes, executes
  *         register reads/writes, streams at most one 32-byte FIFO point per call
  *         when READFIFO 0x30 is active, and enforces the 5 s inactivity timeout.
  */
void protocol_v2_step(uint32_t now_ms, void (*delay_fn)(uint32_t ms));

/**
  * @brief  Returns 1 while the host PC owns the RF engine (USB_ACTIVE), 0 in local mode.
  */
uint8_t protocol_v2_is_usb_active(void);

/**
  * @brief  Immediately exit USB_ACTIVE mode (e.g. on physical button press) and
  *         cancel any pending FIFO stream so local UI can redraw cleanly.
  */
void protocol_v2_exit_usb_mode(void);

/**
  * @brief  Draw the one-shot "USB MODE (V2)" overlay screen (scaled for 2.8" and 4.0").
  */
void protocol_v2_draw_usb_screen(void);

#endif /* __PROTOCOL_V2_H */
