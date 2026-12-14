/**
  * @file     si5351.c
  * @brief    Driver Si5351A por Soft-I2C en PB0 (SDA) y PB1 (SCL) para Zeenko SAA-2.
  *
  *           Detalles verificados en SAA2_original.bin / SAA2_decompiled.c:
  *           - Bus I2C por software: PB0 = SDA, PB1 = SCL, direccion 7-bit 0x60 (write 0xC0).
  *           - Cristal/TCXO de referencia: 24 MHz (REG 0xB7 = 0x00).
  *           - Puerto TX hacia Puerto 1 (SMA): CLK2 (MultiSynth2, REG 0x3A..0x41, CTRL 0x12).
  *           - Puerto LO hacia mezclador RX  : CLK0 (MultiSynth0, REG 0x2A..0x31, CTRL 0x10).
  *           - 4 sub-bandas 100% dentro de especificacion AN619 (VCO 600..900 MHz, MS 8..900):
  *             1)  50 kHz .. 400 kHz : PLLA = 816 MHz (24x34), R_DIV = /32 (0x50)
  *             2) 400 kHz ..   1 MHz : PLLA = 816 MHz (24x34), R_DIV = /4  (0x20)
  *             3)   1 MHz .. 100 MHz : PLLA = 816 MHz (24x34), R_DIV = /1  (0x00)
  *             4) >100 MHz .. <140 MHz: MS0=MS2=6 entero (R=/1), PLLA=6*LO, PLLB=6*TX (600..840 MHz)
  */

#include "si5351.h"
#include "at32f403a_407.h"

#define SI5351_I2C_PORT        GPIOB
#define SI5351_SDA_PIN         GPIO_PINS_0
#define SI5351_SCL_PIN         GPIO_PINS_1
#define SI5351_ADDR_WRITE      ((uint8_t)(SI5351_I2C_ADDR_7BIT << 1))

/* Registros principales del Si5351A */
#define SI5351_REG_OUT_EN      0x03U
#define SI5351_REG_CLK0_CTRL   0x10U
#define SI5351_REG_CLK2_CTRL   0x12U
#define SI5351_REG_PLLA_BASE   0x1AU
#define SI5351_REG_PLLB_BASE   0x22U
#define SI5351_REG_MS0_BASE    0x2AU
#define SI5351_REG_MS2_BASE    0x3AU
#define SI5351_REG_PLL_RESET   0xB1U
#define SI5351_REG_XTAL_LOAD   0xB7U

/* PLLA = 24 MHz * 34 = 816 MHz (VCO dentro de 600..900 MHz; MS >= 8.0 hasta 102 MHz) */
#define SI5351_PLLA_MULT       34UL
#define SI5351_PLLA_FREQ_HZ    (SI5351_XTAL_FREQ_HZ * SI5351_PLLA_MULT)
#define SI5351_HIGH_SPLIT_HZ   100000000UL
#define SI5351_HIGH_MS_DIV     6UL

/* Bits de CLKx_CTRL: MS_INT (bit 6), MS_SRC=PLLB (bit 5), CLKx_SRC=MSx (0x0C), 8mA (0x03) */
#define SI5351_CLK_PLLA_FRAC   0x0FU
#define SI5351_CLK_PLLA_INT    0x4FU
#define SI5351_CLK_PLLB_INT    0x6FU

static uint8_t g_clk0_ctrl_on = SI5351_CLK_PLLA_FRAC; /* CLK0 (LO) */
static uint8_t g_clk2_ctrl_on = SI5351_CLK_PLLA_FRAC; /* CLK2 (TX) */
static uint8_t g_tx_enabled   = 0U;
static uint8_t g_rx_enabled   = 0U;
static uint8_t g_high_mode    = 0U; /* 0 = <=100 MHz (PLLA 816M), 1 = >100 MHz (MS=6 PLLA/PLLB) */

/* Retardo ~4-5 us a 120 MHz -> reloj I2C ~100 kHz */
static void i2c_delay(void)
{
  for (volatile uint32_t i = 0; i < 80U; i++)
  {
    __NOP();
  }
}

static inline void sda_high(void)
{
  gpio_bits_set(SI5351_I2C_PORT, SI5351_SDA_PIN);
}

static inline void sda_low(void)
{
  gpio_bits_reset(SI5351_I2C_PORT, SI5351_SDA_PIN);
}

static inline void scl_high(void)
{
  gpio_bits_set(SI5351_I2C_PORT, SI5351_SCL_PIN);
}

static inline void scl_low(void)
{
  gpio_bits_reset(SI5351_I2C_PORT, SI5351_SCL_PIN);
}

/* Cambia PB0 (SDA) entre salida Push-Pull (0x3) y entrada flotante (0x4) para leer ACK */
static inline void sda_mode_input(void)
{
  GPIOB->cfglr = (GPIOB->cfglr & ~0x0000000FU) | 0x00000004U;
}

static inline void sda_mode_output(void)
{
  GPIOB->cfglr = (GPIOB->cfglr & ~0x0000000FU) | 0x00000003U;
}

static void i2c_hw_init(void)
{
  gpio_init_type gpio_init_struct;

  crm_periph_clock_enable(CRM_GPIOB_PERIPH_CLOCK, TRUE);

  sda_high();
  scl_high();

  gpio_default_para_init(&gpio_init_struct);
  gpio_init_struct.gpio_pins           = SI5351_SDA_PIN | SI5351_SCL_PIN;
  gpio_init_struct.gpio_mode           = GPIO_MODE_OUTPUT;
  gpio_init_struct.gpio_out_type       = GPIO_OUTPUT_PUSH_PULL;
  gpio_init_struct.gpio_pull           = GPIO_PULL_NONE;
  gpio_init_struct.gpio_drive_strength = GPIO_DRIVE_STRENGTH_STRONGER;
  gpio_init(SI5351_I2C_PORT, &gpio_init_struct);

  i2c_delay();
}

static void i2c_start(void)
{
  sda_mode_output();
  sda_high();
  scl_high();
  i2c_delay();
  sda_low();
  i2c_delay();
  scl_low();
  i2c_delay();
}

static void i2c_stop(void)
{
  sda_mode_output();
  sda_low();
  i2c_delay();
  scl_high();
  i2c_delay();
  sda_high();
  i2c_delay();
}

/* Envia 1 byte (MSB primero) y devuelve 1 si hubo ACK (SDA=0), 0 si hubo NACK */
static uint8_t i2c_write_byte(uint8_t data)
{
  for (uint8_t mask = 0x80U; mask != 0U; mask >>= 1)
  {
    if ((data & mask) != 0U)
    {
      sda_high();
    }
    else
    {
      sda_low();
    }
    i2c_delay();
    scl_high();
    i2c_delay();
    scl_low();
    i2c_delay();
  }

  sda_mode_input();
  i2c_delay();
  scl_high();
  i2c_delay();
  uint8_t ack = (gpio_input_data_bit_read(SI5351_I2C_PORT, SI5351_SDA_PIN) == RESET) ? 1U : 0U;
  scl_low();
  i2c_delay();
  sda_low();
  sda_mode_output();

  return ack;
}

static uint8_t si5351_write_burst(uint8_t reg, const uint8_t *data, uint8_t len)
{
  i2c_start();

  if (!i2c_write_byte(SI5351_ADDR_WRITE))
  {
    i2c_stop();
    return 0U;
  }

  if (!i2c_write_byte(reg))
  {
    i2c_stop();
    return 0U;
  }

  for (uint8_t i = 0; i < len; i++)
  {
    if (!i2c_write_byte(data[i]))
    {
      i2c_stop();
      return 0U;
    }
  }

  i2c_stop();
  return 1U;
}

static uint8_t si5351_write_reg(uint8_t reg, uint8_t val)
{
  return si5351_write_burst(reg, &val, 1U);
}

static uint32_t gcd_u32(uint32_t a, uint32_t b)
{
  while (b != 0U)
  {
    uint32_t t = a % b;
    a = b;
    b = t;
  }
  return (a == 0U) ? 1U : a;
}

/**
  * @brief  Programa un bloque de 8 bytes (PLLA/PLLB o MultiSynth) segun AN619:
  *         divisor/multiplicador = a + b / c, con divisor de salida R_DIV = 2^r_div_code.
  *         Para PLLA/PLLB pasar r_div_code = 0.
  */
static uint8_t si5351_write_synth_params(uint8_t base_reg, uint32_t a, uint32_t b, uint32_t c,
                                         uint8_t r_div_code)
{
  uint32_t p1, p2, p3;

  if (b == 0U)
  {
    p1 = 128U * a - 512U;
    p2 = 0U;
    p3 = 1U;
  }
  else
  {
    uint32_t g = gcd_u32(b, c);
    b /= g;
    c /= g;
    while (c > 0xFFFFFU)
    {
      b >>= 1;
      c >>= 1;
    }
    if (c == 0U)
    {
      c = 1U;
    }

    uint32_t floor_term = (uint32_t)(((uint64_t)128U * (uint64_t)b) / (uint64_t)c);
    p1 = 128U * a + floor_term - 512U;
    p2 = (uint32_t)((uint64_t)128U * (uint64_t)b - (uint64_t)c * (uint64_t)floor_term);
    p3 = c;
  }

  uint8_t buf[8];
  buf[0] = (uint8_t)((p3 >> 8) & 0xFFU);
  buf[1] = (uint8_t)(p3 & 0xFFU);
  buf[2] = (uint8_t)((((uint32_t)(r_div_code & 0x07U)) << 4) | ((p1 >> 16) & 0x03U));
  buf[3] = (uint8_t)((p1 >> 8) & 0xFFU);
  buf[4] = (uint8_t)(p1 & 0xFFU);
  buf[5] = (uint8_t)(((p3 >> 12) & 0xF0U) | ((p2 >> 16) & 0x0FU));
  buf[6] = (uint8_t)((p2 >> 8) & 0xFFU);
  buf[7] = (uint8_t)(p2 & 0xFFU);

  return si5351_write_burst(base_reg, buf, 8U);
}

static uint8_t si5351_program_pll_freq(uint8_t pll_base, uint32_t vco_hz)
{
  uint32_t a = vco_hz / SI5351_XTAL_FREQ_HZ;
  uint32_t b = vco_hz % SI5351_XTAL_FREQ_HZ;
  return si5351_write_synth_params(pll_base, a, b, SI5351_XTAL_FREQ_HZ, 0U);
}

static uint32_t si5351_clamp_freq(uint32_t freq_hz)
{
  if (freq_hz < SI5351_FREQ_MIN_HZ)
  {
    return SI5351_FREQ_MIN_HZ;
  }
  if (freq_hz > (SI5351_FREQ_MAX_HZ + 100000UL))
  {
    return SI5351_FREQ_MAX_HZ + 100000UL;
  }
  return freq_hz;
}

/* Programa canal en modo <= 100 MHz (PLLA fijo a 816 MHz + R_DIV /32, /4 o /1).
   Limpia siempre bit 5 (PLLB->PLLA) y limpia MS_INT (bit 6) salvo entero par exacto. */
static uint8_t si5351_program_channel_low(uint8_t ms_base, uint8_t ctrl_reg, uint8_t *ctrl_on_cache,
                                          uint8_t is_enabled, uint32_t freq_hz)
{
  freq_hz = si5351_clamp_freq(freq_hz);

  uint8_t  r_div_code = 0U; /* /1 */
  uint32_t r_mult     = 1UL;
  if (freq_hz < 400000UL)
  {
    r_div_code = 5U;  /* R_DIV = /32 (50k..400k -> MS = 510..63.75) */
    r_mult     = 32UL;
  }
  else if (freq_hz < 1000000UL)
  {
    r_div_code = 2U;  /* R_DIV = /4  (400k..1M  -> MS = 510..204)   */
    r_mult     = 4UL;
  }

  uint32_t eff_hz = freq_hz * r_mult;
  uint32_t a = SI5351_PLLA_FREQ_HZ / eff_hz;
  uint32_t b = SI5351_PLLA_FREQ_HZ % eff_hz;
  uint32_t c = eff_hz;

  if (!si5351_write_synth_params(ms_base, a, b, c, r_div_code))
  {
    return 0U;
  }

  /* Selecciona PLLA (bit 5 = 0) y limpia MS_INT (bit 6 = 0) si es fraccional o impar */
  *ctrl_on_cache = (b == 0U && (a % 2U) == 0U) ? SI5351_CLK_PLLA_INT : SI5351_CLK_PLLA_FRAC;

  if (is_enabled)
  {
    if (!si5351_write_reg(ctrl_reg, *ctrl_on_cache))
    {
      return 0U;
    }
  }

  return 1U;
}

uint8_t si5351_init(void)
{
  static const uint8_t clk_pdn[3] = { 0x80U, 0x80U, 0x80U };

  i2c_hw_init();
  i2c_stop();

  g_tx_enabled = 0U;
  g_rx_enabled = 0U;
  g_high_mode  = 0U;

  /* Secuencia identica a 0x08014924 en SAA2_original.bin */
  if (!si5351_write_reg(SI5351_REG_OUT_EN, 0xFFU))
  {
    return 0U;
  }
  if (!si5351_write_burst(SI5351_REG_CLK0_CTRL, clk_pdn, 3U))
  {
    return 0U;
  }
  if (!si5351_write_reg(SI5351_REG_XTAL_LOAD, 0x00U))
  {
    return 0U;
  }

  /* Configura PLLA = 24 MHz x 34 = 816 MHz (VCO dentro de 600..900 MHz) */
  if (!si5351_write_synth_params(SI5351_REG_PLLA_BASE, SI5351_PLLA_MULT, 0U, 1U, 0U))
  {
    return 0U;
  }

  /* Reinicia PLLA y PLLB para enganche limpio */
  if (!si5351_write_reg(SI5351_REG_PLL_RESET, 0xA0U))
  {
    return 0U;
  }

  return 1U;
}

uint8_t si5351_set_freq_tx(uint32_t freq_hz)
{
  freq_hz = si5351_clamp_freq(freq_hz);

  if (freq_hz > SI5351_HIGH_SPLIT_HZ)
  {
    uint8_t entering = (g_high_mode != 1U) ? 1U : 0U;
    if (entering)
    {
      if (!si5351_write_synth_params(SI5351_REG_MS0_BASE, SI5351_HIGH_MS_DIV, 0U, 1U, 0U))
      {
        return 0U;
      }
      if (!si5351_write_synth_params(SI5351_REG_MS2_BASE, SI5351_HIGH_MS_DIV, 0U, 1U, 0U))
      {
        return 0U;
      }
      g_high_mode = 1U;
    }
    if (!si5351_program_pll_freq(SI5351_REG_PLLB_BASE, freq_hz * SI5351_HIGH_MS_DIV))
    {
      return 0U;
    }
    g_clk2_ctrl_on = SI5351_CLK_PLLB_INT;
    if (g_tx_enabled && !si5351_write_reg(SI5351_REG_CLK2_CTRL, g_clk2_ctrl_on))
    {
      return 0U;
    }
    if (entering && !si5351_write_reg(SI5351_REG_PLL_RESET, 0xA0U))
    {
      return 0U;
    }
    return 1U;
  }

  if (g_high_mode != 0U)
  {
    if (!si5351_write_synth_params(SI5351_REG_PLLA_BASE, SI5351_PLLA_MULT, 0U, 1U, 0U))
    {
      return 0U;
    }
    g_high_mode = 0U;
    if (!si5351_program_channel_low(SI5351_REG_MS2_BASE, SI5351_REG_CLK2_CTRL,
                                    &g_clk2_ctrl_on, g_tx_enabled, freq_hz))
    {
      return 0U;
    }
    return si5351_write_reg(SI5351_REG_PLL_RESET, 0xA0U);
  }

  return si5351_program_channel_low(SI5351_REG_MS2_BASE, SI5351_REG_CLK2_CTRL,
                                    &g_clk2_ctrl_on, g_tx_enabled, freq_hz);
}

uint8_t si5351_set_tx_enable(uint8_t enable)
{
  g_tx_enabled = (enable != 0U) ? 1U : 0U;
  g_rx_enabled = 0U;

  if (g_tx_enabled)
  {
    if (!si5351_write_reg(SI5351_REG_CLK2_CTRL, g_clk2_ctrl_on))
    {
      return 0U;
    }
    return si5351_write_reg(SI5351_REG_OUT_EN, 0xFBU);
  }
  else
  {
    if (!si5351_write_reg(SI5351_REG_OUT_EN, 0xFFU))
    {
      return 0U;
    }
    return si5351_write_reg(SI5351_REG_CLK2_CTRL, 0x80U);
  }
}

uint8_t si5351_set_freq_rx_tx(uint32_t tx_hz, uint32_t rx_hz)
{
  tx_hz = si5351_clamp_freq(tx_hz);
  rx_hz = si5351_clamp_freq(rx_hz);

  if (tx_hz > SI5351_HIGH_SPLIT_HZ)
  {
    /* Sub-banda 4 (>100 MHz .. <140 MHz): MS0=MS2=6 entero (R=/1),
       PLLA = 6*LO (CLK0) y PLLB = 6*TX (CLK2), ambos VCO en 600..840 MHz. */
    uint8_t entering = (g_high_mode != 1U) ? 1U : 0U;
    if (entering)
    {
      if (!si5351_write_synth_params(SI5351_REG_MS0_BASE, SI5351_HIGH_MS_DIV, 0U, 1U, 0U))
      {
        return 0U;
      }
      if (!si5351_write_synth_params(SI5351_REG_MS2_BASE, SI5351_HIGH_MS_DIV, 0U, 1U, 0U))
      {
        return 0U;
      }
      g_high_mode = 1U;
    }

    if (!si5351_program_pll_freq(SI5351_REG_PLLA_BASE, rx_hz * SI5351_HIGH_MS_DIV))
    {
      return 0U;
    }
    if (!si5351_program_pll_freq(SI5351_REG_PLLB_BASE, tx_hz * SI5351_HIGH_MS_DIV))
    {
      return 0U;
    }

    g_clk0_ctrl_on = SI5351_CLK_PLLA_INT; /* PLLA + MS0_INT=1 + 8mA */
    g_clk2_ctrl_on = SI5351_CLK_PLLB_INT; /* PLLB + MS2_INT=1 + 8mA */

    if (g_rx_enabled && !si5351_write_reg(SI5351_REG_CLK0_CTRL, g_clk0_ctrl_on))
    {
      return 0U;
    }
    if (g_tx_enabled && !si5351_write_reg(SI5351_REG_CLK2_CTRL, g_clk2_ctrl_on))
    {
      return 0U;
    }
    if (entering && !si5351_write_reg(SI5351_REG_PLL_RESET, 0xA0U))
    {
      return 0U;
    }
    return 1U;
  }

  /* Sub-bandas 1..3 (50 kHz .. 100 MHz): PLLA fijo a 816 MHz,
     CLK0 y CLK2 ambos sobre PLLA (bit 5 = 0) y MS_INT limpio si fraccional. */
  uint8_t leaving_high = (g_high_mode != 0U) ? 1U : 0U;
  if (leaving_high)
  {
    if (!si5351_write_synth_params(SI5351_REG_PLLA_BASE, SI5351_PLLA_MULT, 0U, 1U, 0U))
    {
      return 0U;
    }
    g_high_mode = 0U;
  }

  if (!si5351_program_channel_low(SI5351_REG_MS0_BASE, SI5351_REG_CLK0_CTRL,
                                  &g_clk0_ctrl_on, g_rx_enabled, rx_hz))
  {
    return 0U;
  }
  if (!si5351_program_channel_low(SI5351_REG_MS2_BASE, SI5351_REG_CLK2_CTRL,
                                  &g_clk2_ctrl_on, g_tx_enabled, tx_hz))
  {
    return 0U;
  }

  if (leaving_high)
  {
    return si5351_write_reg(SI5351_REG_PLL_RESET, 0xA0U);
  }
  return 1U;
}

uint8_t si5351_set_rx_tx_enable(uint8_t enable)
{
  uint8_t on = (enable != 0U) ? 1U : 0U;
  g_tx_enabled = on;
  g_rx_enabled = on;

  if (on)
  {
    if (!si5351_write_reg(SI5351_REG_CLK0_CTRL, g_clk0_ctrl_on))
    {
      return 0U;
    }
    if (!si5351_write_reg(SI5351_REG_CLK2_CTRL, g_clk2_ctrl_on))
    {
      return 0U;
    }
    /* 0xFA = 0b1111_1010 -> habilita CLK0 (LO) y CLK2 (TX), identico a SAA2_original.bin */
    return si5351_write_reg(SI5351_REG_OUT_EN, 0xFAU);
  }
  else
  {
    if (!si5351_write_reg(SI5351_REG_OUT_EN, 0xFFU))
    {
      return 0U;
    }
    if (!si5351_write_reg(SI5351_REG_CLK0_CTRL, 0x80U))
    {
      return 0U;
    }
    return si5351_write_reg(SI5351_REG_CLK2_CTRL, 0x80U);
  }
}
