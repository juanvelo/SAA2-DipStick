/**
  * @file     adf4350.c
  * @brief    Driver ADF4350 TX/RX por Soft-SPI de 32 bits para Zeenko SAA-2.
  *
  *           Pinout verificado en PINOUT.md / FUN_08008c22:
  *           - PA1 : ADF4350_TX_LE (reposo ALTO, BAJO durante envio de 32 bits)
  *           - PA4 : ADF4350_RX_LE (reposo ALTO, BAJO durante envio de 32 bits)
  *           - PA2 : ADF4350_CLK   (reposo BAJO, flanco de subida captura dato)
  *           - PA3 : ADF4350_MOSI  (MSB primero, bit 31 -> bit 0)
  *
  *           Registros R5..R0 verificados bit a bit contra FUN_08008e9c:
  *           - Referencia 24 MHz; DBR=1 (PFD=48 MHz) si f_VCO >= 2.36 GHz, else 24 MHz.
  *           - MOD = 4000 fijo (resolucion submultiplo exacto de IF = 12 kHz).
  *           - R5 = 0x00400005
  *           - R4 = 0x00878024 | (rf_div_sel << 20) | (rf_power << 3)
  *           - R3 = 0x00008033
  *           - R2 = 0x08005EC2 | (dbr << 25) | (pd << 5)
  *           - R1 = ((int_val > 74 ? 1 : 0) << 27) | 0x0000FD01
  *           - R0 = (int_val << 15) | (frac_val << 3)
  */

#include "adf4350.h"
#include "at32f403a_407.h"

#define ADF_PORT       GPIOA
#define ADF_TX_LE_PIN  GPIO_PINS_1
#define ADF_CLK_PIN    GPIO_PINS_2
#define ADF_MOSI_PIN   GPIO_PINS_3
#define ADF_RX_LE_PIN  GPIO_PINS_4

#define ADF_MOD_VAL    4000UL

/* Cache de los 6 registros (R0..R5) por dispositivo para evitar escrituras redundantes */
static uint32_t g_reg_cache[2][6];
static uint8_t  g_is_powered_down[2];

static inline void spi_delay(void)
{
  for (volatile uint32_t i = 0; i < 8U; i++)
  {
    __NOP();
  }
}

/* ~4-5 ms a 120 MHz para estabilizacion de LDO/VCO interno al salir de Power-Down */
static void adf4350_delay_powerup(void)
{
  for (volatile uint32_t i = 0U; i < 100000U; i++)
  {
    __NOP();
  }
}

static void adf4350_write_word(uint8_t dev, uint32_t word)
{
  uint16_t le_pin = (dev == ADF4350_DEV_TX) ? ADF_TX_LE_PIN : ADF_RX_LE_PIN;

  /* Inicia transferencia: LE en BAJO */
  gpio_bits_reset(ADF_PORT, le_pin);
  spi_delay();

  for (uint32_t mask = 0x80000000UL; mask != 0U; mask >>= 1)
  {
    if ((word & mask) != 0U)
    {
      gpio_bits_set(ADF_PORT, ADF_MOSI_PIN);
    }
    else
    {
      gpio_bits_reset(ADF_PORT, ADF_MOSI_PIN);
    }
    spi_delay();
    gpio_bits_set(ADF_PORT, ADF_CLK_PIN);
    spi_delay();
    gpio_bits_reset(ADF_PORT, ADF_CLK_PIN);
  }

  /* Latch en flanco de subida de LE */
  gpio_bits_reset(ADF_PORT, ADF_MOSI_PIN);
  spi_delay();
  gpio_bits_set(ADF_PORT, le_pin);
  spi_delay();
}

static void adf4350_flush_regs(uint8_t dev, const uint32_t regs[6], uint8_t force_r0)
{
  /* Escritura obligatoria en orden descendente: R5 -> R4 -> R3 -> R2 -> R1 -> R0.
     Si cambia cualquier registro R5..R1, siempre reescribe R0 para aplicar el double-buffer. */
  uint8_t any_upper_changed = force_r0;
  for (int r = 5; r >= 0; r--)
  {
    if (regs[r] != g_reg_cache[dev][r] || (r == 0 && any_upper_changed))
    {
      adf4350_write_word(dev, regs[r]);
      g_reg_cache[dev][r] = regs[r];
      if (r > 0)
      {
        any_upper_changed = 1U;
      }
    }
  }
}

void adf4350_init(void)
{
  gpio_init_type gpio_init_struct;

  crm_periph_clock_enable(CRM_GPIOA_PERIPH_CLOCK, TRUE);

  /* Estados de reposo: LE en ALTO, CLK y MOSI en BAJO */
  gpio_bits_set(ADF_PORT, ADF_TX_LE_PIN | ADF_RX_LE_PIN);
  gpio_bits_reset(ADF_PORT, ADF_CLK_PIN | ADF_MOSI_PIN);

  gpio_default_para_init(&gpio_init_struct);
  gpio_init_struct.gpio_pins           = ADF_TX_LE_PIN | ADF_CLK_PIN | ADF_MOSI_PIN | ADF_RX_LE_PIN;
  gpio_init_struct.gpio_mode           = GPIO_MODE_OUTPUT;
  gpio_init_struct.gpio_out_type       = GPIO_OUTPUT_PUSH_PULL;
  gpio_init_struct.gpio_pull           = GPIO_PULL_NONE;
  gpio_init_struct.gpio_drive_strength = GPIO_DRIVE_STRENGTH_STRONGER;
  gpio_init(ADF_PORT, &gpio_init_struct);

  for (uint8_t d = 0; d < 2U; d++)
  {
    for (uint8_t r = 0; r < 6U; r++)
    {
      g_reg_cache[d][r] = 0xFFFFFFFFUL;
    }
    g_is_powered_down[d] = 0U;
  }

  adf4350_powerdown_all();
}

static void adf4350_program_with_cfg(uint8_t dev, uint32_t freq_hz, uint8_t rf_power,
                                     uint32_t rf_div_sel, uint32_t dbr)
{
  uint64_t f_vco    = ((uint64_t)freq_hz) << rf_div_sel;
  uint64_t f_pfd    = ((uint64_t)ADF4350_REF_HZ) << dbr;

  /* Calculo exacto de INT y FRAC con MOD = 4000 */
  uint64_t total    = (f_vco * (uint64_t)ADF_MOD_VAL + (f_pfd / 2ULL)) / f_pfd;
  uint32_t int_val  = (uint32_t)(total / (uint64_t)ADF_MOD_VAL);
  uint32_t frac_val = (uint32_t)(total % (uint64_t)ADF_MOD_VAL);
  uint32_t presc    = (int_val > 74U) ? 1U : 0U; /* 8/9 si INT > 74, 4/5 si INT <= 74 */

  /* BAND_SELECT_CLK_DIV <= 125 kHz segun datasheet ADF4350:
     dbr=0 (PFD 24 MHz) -> 200 (0xC8 = 120 kHz); dbr=1 (PFD 48 MHz) -> 255 (0xFF). */
  uint32_t bs_div = (dbr != 0U) ? 255UL : 200UL;

  uint32_t regs[6];
  regs[5] = 0x00400005UL;
  regs[4] = 0x00800024UL | (rf_div_sel << 20) | (bs_div << 12) | (((uint32_t)(rf_power & 3U)) << 3);
  regs[3] = 0x00008033UL;
  regs[2] = 0x08005EC2UL | (dbr << 25); /* PD = 0 (encendido) */
  regs[1] = (presc << 27) | 0x0000FD01UL;
  regs[0] = ((int_val & 0xFFFFUL) << 15) | ((frac_val & 0x0FFFUL) << 3);

  uint8_t was_pd = g_is_powered_down[dev];
  g_is_powered_down[dev] = 0U;
  adf4350_flush_regs(dev, regs, was_pd);
}

static uint32_t adf4350_select_div(uint32_t freq_hz)
{
  if (freq_hz < 275000000UL)       { return 4U; } /* /16 */
  else if (freq_hz < 550000000UL)  { return 3U; } /* /8  */
  else if (freq_hz < 1100000000UL) { return 2U; } /* /4  */
  else if (freq_hz < 2200000000UL) { return 1U; } /* /2  */
  else                             { return 0U; } /* /1  */
}

void adf4350_set_freq(uint8_t dev, uint32_t freq_hz, uint8_t rf_power)
{
  if (dev > 1U)
  {
    return;
  }
  if (freq_hz < ADF4350_FREQ_MIN_HZ) { freq_hz = ADF4350_FREQ_MIN_HZ; }
  if (freq_hz > ADF4350_FREQ_MAX_HZ) { freq_hz = ADF4350_FREQ_MAX_HZ; }

  uint32_t rf_div_sel = adf4350_select_div(freq_hz);
  uint64_t f_vco      = ((uint64_t)freq_hz) << rf_div_sel;
  uint32_t dbr        = (f_vco >= 2360000001ULL) ? 1U : 0U;

  uint8_t waking_up = g_is_powered_down[dev];
  adf4350_program_with_cfg(dev, freq_hz, rf_power, rf_div_sel, dbr);
  if (waking_up != 0U)
  {
    adf4350_delay_powerup();
    adf4350_write_word(dev, g_reg_cache[dev][0]);
  }
}

void adf4350_set_freq_pair(uint32_t freq_hz, uint32_t if_hz, uint8_t tx_power, uint8_t rx_power)
{
  if (freq_hz < ADF4350_FREQ_MIN_HZ) { freq_hz = ADF4350_FREQ_MIN_HZ; }
  if (freq_hz > ADF4350_FREQ_MAX_HZ) { freq_hz = ADF4350_FREQ_MAX_HZ; }

  /* TX y RX comparten exactamente el mismo divisor RF y DBR calculado sobre TX
     (identico a SAA2_original.bin / FUN_08008e9c), evitando saltos de PFD en 147.5 MHz */
  uint32_t rf_div_sel = adf4350_select_div(freq_hz);
  uint64_t f_vco_tx   = ((uint64_t)freq_hz) << rf_div_sel;
  uint32_t dbr        = (f_vco_tx >= 2360000001ULL) ? 1U : 0U;

  uint8_t waking_up = (g_is_powered_down[ADF4350_DEV_TX] != 0U ||
                       g_is_powered_down[ADF4350_DEV_RX] != 0U) ? 1U : 0U;

  adf4350_program_with_cfg(ADF4350_DEV_TX, freq_hz,         tx_power, rf_div_sel, dbr);
  adf4350_program_with_cfg(ADF4350_DEV_RX, freq_hz + if_hz, rx_power, rf_div_sel, dbr);

  if (waking_up != 0U)
  {
    /* Despertar limpio en 2 pasos: espera ~4 ms tras PD=1->0 y re-escribe R0
       para ejecutar la autocalibracion de sub-banda VCO con reguladores estables. */
    adf4350_delay_powerup();
    adf4350_write_word(ADF4350_DEV_TX, g_reg_cache[ADF4350_DEV_TX][0]);
    adf4350_write_word(ADF4350_DEV_RX, g_reg_cache[ADF4350_DEV_RX][0]);
  }
}

void adf4350_powerdown_all(void)
{
  for (uint8_t d = 0; d < 2U; d++)
  {
    if (!g_is_powered_down[d])
    {
      /* Envia configuracion segura con R2 bit 5 (PD) = 1 y RF_OUT deshabilitado */
      uint32_t regs[6];
      regs[5] = 0x00400005UL;
      regs[4] = 0x008C8004UL; /* RF_OUT_ENABLE = 0, BS_DIV = 200 */
      regs[3] = 0x00008033UL;
      regs[2] = 0x08005EE2UL; /* bit 5 = 1 (Power Down) */
      regs[1] = 0x0000FD01UL;
      regs[0] = (100UL << 15);
      adf4350_flush_regs(d, regs, 0U);
      g_is_powered_down[d] = 1U;
    }
  }
}
