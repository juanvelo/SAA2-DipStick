/**
  * @file     touch.c
  * @brief    Driver XPT2046 sobre SPI1 compartido (937.5 kHz) con filtro de mediana
  *           de 5 muestras, verificacion de presion Z1/Z2 y mapeo a pantalla (180 deg).
  */

#include "touch.h"
#include "ili9341.h"
#include "at32f403a_407.h"

#define TOUCH_CS_PORT         GPIOB
#define TOUCH_CS_PIN          GPIO_PINS_7
#define TOUCH_IRQ_PORT        GPIOB
#define TOUCH_IRQ_PIN         GPIO_PINS_8

#define LCD_CS_PORT           GPIOA
#define LCD_CS_PIN            GPIO_PINS_15
#define SD_CS_PORT            GPIOB
#define SD_CS_PIN             GPIO_PINS_9

/* Comandos XPT2046 (12-bit diferencial, PD1:PD0=01 durante rafaga, 0xD4 reactiva PENIRQ) */
#define XPT_CMD_X             0x91U
#define XPT_CMD_Y             0xD1U
#define XPT_CMD_Z1            0xB1U
#define XPT_CMD_Z2            0xC1U
#define XPT_CMD_POWERDOWN     0xD4U

#define TOUCH_MEDIAN_SAMPLES  5U

static inline void touch_cs_low(void)
{
  gpio_bits_reset(TOUCH_CS_PORT, TOUCH_CS_PIN);
}

static inline void touch_cs_high(void)
{
  gpio_bits_set(TOUCH_CS_PORT, TOUCH_CS_PIN);
}

static void spi1_wait_idle(void)
{
  while (spi_i2s_flag_get(SPI1, SPI_I2S_TDBE_FLAG) == RESET)
  {
  }
  while (spi_i2s_flag_get(SPI1, SPI_I2S_BF_FLAG) == SET)
  {
  }
}

static void spi1_flush_rx(void)
{
  while (spi_i2s_flag_get(SPI1, SPI_I2S_RDBF_FLAG) == SET)
  {
    (void)SPI1->dt;
  }
}

static uint8_t spi1_xfer(uint8_t tx)
{
  while (spi_i2s_flag_get(SPI1, SPI_I2S_TDBE_FLAG) == RESET)
  {
  }
  SPI1->dt = tx;
  while (spi_i2s_flag_get(SPI1, SPI_I2S_RDBF_FLAG) == RESET)
  {
  }
  return (uint8_t)SPI1->dt;
}

/* Guarda el prescaler de SPI1 (ILI9341), fija DIV_128 (937.5 kHz <= 2 MHz) y asegura CS */
static void touch_spi_begin(uint8_t *saved_mdiv_l, uint8_t *saved_mdiv_h)
{
  spi1_wait_idle();

  /* Garantiza LCD_CS y SD_CS en ALTO antes de seleccionar el XPT2046 */
  gpio_bits_set(LCD_CS_PORT, LCD_CS_PIN);
  gpio_bits_set(SD_CS_PORT, SD_CS_PIN);

  *saved_mdiv_l = (uint8_t)SPI1->ctrl1_bit.mdiv_l;
  *saved_mdiv_h = (uint8_t)SPI1->ctrl2_bit.mdiv_h;

  spi_enable(SPI1, FALSE);
  SPI1->ctrl2_bit.mdiv_h = 0U;
  SPI1->ctrl1_bit.mdiv_l = SPI_MCLK_DIV_128; /* 120 MHz / 128 = 937.5 kHz */
  spi_enable(SPI1, TRUE);
  spi1_flush_rx();

  touch_cs_low();
}

/* Libera XPT2046 (PENIRQ activo) y restaura el prescaler rapido del ILI9341 */
static void touch_spi_end(uint8_t saved_mdiv_l, uint8_t saved_mdiv_h)
{
  /* Reactiva PENIRQ (PD1:PD0 = 00) igual que FUN_08008a98 / FUN_0800b40c */
  (void)spi1_xfer(XPT_CMD_POWERDOWN);
  (void)spi1_xfer(0x00U);
  (void)spi1_xfer(0x00U);

  spi1_wait_idle();
  touch_cs_high();

  spi_enable(SPI1, FALSE);
  SPI1->ctrl2_bit.mdiv_h = saved_mdiv_h;
  SPI1->ctrl1_bit.mdiv_l = saved_mdiv_l;
  spi_enable(SPI1, TRUE);
  spi1_flush_rx();
}

/* Lee 1 canal del XPT2046: descarta 1 muestra de estabilizacion + mediana de 5 muestras */
static uint16_t xpt_read_channel_median5(uint8_t cmd)
{
  uint16_t buf[TOUCH_MEDIAN_SAMPLES];

  /* Primera conversion descartada para estabilizar el multiplexor analogico */
  (void)spi1_xfer(cmd);
  (void)spi1_xfer(0x00U);
  (void)spi1_xfer(cmd);

  for (uint8_t i = 0U; i < TOUCH_MEDIAN_SAMPLES; i++)
  {
    uint8_t hi = spi1_xfer(0x00U);
    uint8_t lo = spi1_xfer((i + 1U < TOUCH_MEDIAN_SAMPLES) ? cmd : 0x00U);
    /* Alineacion verificada en FUN_08010004 (SPI Modo 3: 1 bit BUSY + 12 bits datos) */
    buf[i] = (uint16_t)(((uint16_t)(hi & 0x7FU) << 5) | ((uint16_t)lo >> 3));
  }

  /* Ordenacion por insercion (5 elementos) -> mediana en buf[2] */
  for (uint8_t i = 1U; i < TOUCH_MEDIAN_SAMPLES; i++)
  {
    uint16_t key = buf[i];
    int8_t   j   = (int8_t)(i - 1U);
    while (j >= 0 && buf[j] > key)
    {
      buf[j + 1] = buf[j];
      j--;
    }
    buf[j + 1] = key;
  }

  return buf[TOUCH_MEDIAN_SAMPLES / 2U];
}

void touch_init(void)
{
  gpio_init_type gpio_init_struct;

  crm_periph_clock_enable(CRM_GPIOB_PERIPH_CLOCK, TRUE);

  touch_cs_high();
  gpio_bits_set(SD_CS_PORT, SD_CS_PIN);

  /* PB7 (TOUCH_CS) y PB9 (SD_CS): Salida Push-Pull 50 MHz en ALTO */
  gpio_default_para_init(&gpio_init_struct);
  gpio_init_struct.gpio_pins           = TOUCH_CS_PIN | SD_CS_PIN;
  gpio_init_struct.gpio_mode           = GPIO_MODE_OUTPUT;
  gpio_init_struct.gpio_out_type       = GPIO_OUTPUT_PUSH_PULL;
  gpio_init_struct.gpio_pull           = GPIO_PULL_NONE;
  gpio_init_struct.gpio_drive_strength = GPIO_DRIVE_STRENGTH_STRONGER;
  gpio_init(TOUCH_CS_PORT, &gpio_init_struct);

  /* PB8 (TOUCH_IRQ): Entrada con Pull-Up interno (activo en BAJO) */
  gpio_default_para_init(&gpio_init_struct);
  gpio_init_struct.gpio_pins = TOUCH_IRQ_PIN;
  gpio_init_struct.gpio_mode = GPIO_MODE_INPUT;
  gpio_init_struct.gpio_pull = GPIO_PULL_UP;
  gpio_init(TOUCH_IRQ_PORT, &gpio_init_struct);

  /* Secuencia inicial 0xD4 para asegurar PENIRQ habilitado (igual que FUN_0800b40c) */
  uint8_t saved_l = 0U;
  uint8_t saved_h = 0U;
  touch_spi_begin(&saved_l, &saved_h);
  touch_spi_end(saved_l, saved_h);
}

uint8_t touch_is_pressed(void)
{
  return (gpio_input_data_bit_read(TOUCH_IRQ_PORT, TOUCH_IRQ_PIN) == RESET) ? 1U : 0U;
}

uint8_t touch_read(touch_point_t *out)
{
  if (!touch_is_pressed())
  {
    return 0U;
  }

  uint8_t saved_l = 0U;
  uint8_t saved_h = 0U;
  touch_spi_begin(&saved_l, &saved_h);

  uint16_t raw_z1 = xpt_read_channel_median5(XPT_CMD_Z1);
  uint16_t raw_z2 = xpt_read_channel_median5(XPT_CMD_Z2);
  uint16_t raw_x  = xpt_read_channel_median5(XPT_CMD_X);
  uint16_t raw_y  = xpt_read_channel_median5(XPT_CMD_Y);

  touch_spi_end(saved_l, saved_h);

  /* Verifica que el dedo siga presionando tras finalizar la rafaga SPI */
  if (!touch_is_pressed())
  {
    return 0U;
  }

  /* Estimacion de presion Z = Z1 + (4095 - Z2) */
  int32_t z_val = (int32_t)raw_z1 + (4095 - (int32_t)raw_z2);
  if (z_val < (int32_t)TOUCH_Z_THRESHOLD)
  {
    return 0U;
  }

  /* Descarta lecturas saturadas en extremos absolutos (0 o 4095) */
  if (raw_x < 40U || raw_x > 4055U || raw_y < 40U || raw_y > 4055U)
  {
    return 0U;
  }

  int32_t rx = (int32_t)raw_x;
  int32_t ry = (int32_t)raw_y;
#if TOUCH_SWAP_XY
  int32_t tmp = rx;
  rx = ry;
  ry = tmp;
#endif

  /* Mapeo lineal identico a FUN_08008af4 (SAA2_original.bin) */
  int32_t dx_cal = (int32_t)(TOUCH_CAL_X2 - TOUCH_CAL_X1);
  int32_t dy_cal = (int32_t)(TOUCH_CAL_Y2 - TOUCH_CAL_Y1);
  if (dx_cal == 0 || dy_cal == 0)
  {
    return 0U;
  }

  int32_t sx = ((rx - (int32_t)TOUCH_CAL_X1) * ((int32_t)LCD_WIDTH - 1 - 2 * TOUCH_CAL_MARGIN)) / dx_cal
               + (int32_t)TOUCH_CAL_MARGIN;
  int32_t sy = ((ry - (int32_t)TOUCH_CAL_Y1) * ((int32_t)LCD_HEIGHT - 1 - 2 * TOUCH_CAL_MARGIN)) / dy_cal
               + (int32_t)TOUCH_CAL_MARGIN;

#if TOUCH_ROTATE_180
  sx = ((int32_t)LCD_WIDTH - 1)  - sx;
  sy = ((int32_t)LCD_HEIGHT - 1) - sy;
#endif

  /* Clamping final sobre el rango nativo de pantalla [0, LCD_WIDTH-1] x [0, LCD_HEIGHT-1] */
  if (sx < 0)                    { sx = 0; }
  if (sx >= (int32_t)LCD_WIDTH)  { sx = (int32_t)LCD_WIDTH - 1; }
  if (sy < 0)                    { sy = 0; }
  if (sy >= (int32_t)LCD_HEIGHT) { sy = (int32_t)LCD_HEIGHT - 1; }

  if (out != 0)
  {
    out->x     = (uint16_t)sx;
    out->y     = (uint16_t)sy;
    out->z     = (uint16_t)z_val;
    out->raw_x = raw_x;
    out->raw_y = raw_y;
  }

  return 1U;
}
