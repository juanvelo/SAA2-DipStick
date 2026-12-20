/**
  * @file     ili9341.c
  * @brief    Driver ILI9341 (320x240 RGB565) por SPI1 remapeado para Zeenko SAA-2.
  *
  *           Pinout segun PINOUT.md:
  *           - IOMUX->remap = 0x02000001 (JTAG OFF / SWD ON + SPI1 en PB3/PB4/PB5)
  *           - PA15: LCD_CS (activo bajo)
  *           - PB6 : LCD_DC (0 = comando, 1 = datos)
  *           - PB3 : SPI1_SCK  (AF PP)
  *           - PB4 : SPI1_MISO (Input Pull-Up)
  *           - PB5 : SPI1_MOSI (AF PP)
  *           - PB7 : XPT2046_CS (mantenido en ALTO / inactivo)
  *           - PB9 : SD_CS      (mantenido en ALTO / inactivo)
  *           - Sin pin RESET (reset por software CMD 0x01) ni pin Backlight.
  */

#include "ili9341.h"
#include "font8x8.h"
#include "at32f403a_407.h"

#define LCD_CS_PORT      GPIOA
#define LCD_CS_PIN       GPIO_PINS_15

#define LCD_DC_PORT      GPIOB
#define LCD_DC_PIN       GPIO_PINS_6

#define TOUCH_CS_PORT    GPIOB
#define TOUCH_CS_PIN     GPIO_PINS_7

#define SD_CS_PORT       GPIOB
#define SD_CS_PIN        GPIO_PINS_9

static inline void lcd_cs_low(void)
{
  gpio_bits_reset(LCD_CS_PORT, LCD_CS_PIN);
}

static inline void lcd_cs_high(void)
{
  gpio_bits_set(LCD_CS_PORT, LCD_CS_PIN);
}

static inline void lcd_dc_cmd(void)
{
  gpio_bits_reset(LCD_DC_PORT, LCD_DC_PIN);
}

static inline void lcd_dc_data(void)
{
  gpio_bits_set(LCD_DC_PORT, LCD_DC_PIN);
}

static inline void spi1_wait_tx_done(void)
{
  while (spi_i2s_flag_get(SPI1, SPI_I2S_TDBE_FLAG) == RESET)
  {
  }
  while (spi_i2s_flag_get(SPI1, SPI_I2S_BF_FLAG) == SET)
  {
  }
  /* Limpia posible dato pendiente en RX */
  if (spi_i2s_flag_get(SPI1, SPI_I2S_RDBF_FLAG) == SET)
  {
    (void)spi_i2s_data_receive(SPI1);
  }
}

static inline void spi1_write_byte(uint8_t data)
{
  while (spi_i2s_flag_get(SPI1, SPI_I2S_TDBE_FLAG) == RESET)
  {
  }
  spi_i2s_data_transmit(SPI1, data);
}

static void lcd_write_cmd(uint8_t cmd, const uint8_t *params, uint16_t len)
{
  lcd_cs_low();
  lcd_dc_cmd();
  spi1_write_byte(cmd);
  spi1_wait_tx_done();

  if (len > 0U && params != 0)
  {
    lcd_dc_data();
    for (uint16_t i = 0; i < len; i++)
    {
      spi1_write_byte(params[i]);
    }
    spi1_wait_tx_done();
  }

  lcd_cs_high();
}

static void lcd_set_window(uint16_t x0, uint16_t y0, uint16_t x1, uint16_t y1)
{
  uint8_t col_data[4] = {
    (uint8_t)(x0 >> 8), (uint8_t)(x0 & 0xFFU),
    (uint8_t)(x1 >> 8), (uint8_t)(x1 & 0xFFU)
  };
  uint8_t row_data[4] = {
    (uint8_t)(y0 >> 8), (uint8_t)(y0 & 0xFFU),
    (uint8_t)(y1 >> 8), (uint8_t)(y1 & 0xFFU)
  };

  lcd_write_cmd(0x2AU, col_data, 4U); /* CASET */
  lcd_write_cmd(0x2BU, row_data, 4U); /* PASET */
}

static void spi1_hw_init(void)
{
  gpio_init_type gpio_init_struct;
  spi_init_type spi_init_struct;

  /* Habilita relojes de IOMUX, GPIOA, GPIOB y SPI1 */
  crm_periph_clock_enable(CRM_IOMUX_PERIPH_CLOCK, TRUE);
  crm_periph_clock_enable(CRM_GPIOA_PERIPH_CLOCK, TRUE);
  crm_periph_clock_enable(CRM_GPIOB_PERIPH_CLOCK, TRUE);
  crm_periph_clock_enable(CRM_SPI1_PERIPH_CLOCK, TRUE);

  /* Remap exacto segun PINOUT.md: JTAG OFF / SWD ON + SPI1 en PB3/PB4/PB5 */
  IOMUX->remap = 0x02000001U;

  /* Estados iniciales seguros (todos los CS en ALTO / inactivos) */
  gpio_bits_set(LCD_CS_PORT, LCD_CS_PIN);
  gpio_bits_set(LCD_DC_PORT, LCD_DC_PIN);
  gpio_bits_set(TOUCH_CS_PORT, TOUCH_CS_PIN);
  gpio_bits_set(SD_CS_PORT, SD_CS_PIN);

  /* PA15: LCD_CS (Salida Push-Pull 50 MHz) */
  gpio_default_para_init(&gpio_init_struct);
  gpio_init_struct.gpio_pins           = LCD_CS_PIN;
  gpio_init_struct.gpio_mode           = GPIO_MODE_OUTPUT;
  gpio_init_struct.gpio_out_type       = GPIO_OUTPUT_PUSH_PULL;
  gpio_init_struct.gpio_pull           = GPIO_PULL_NONE;
  gpio_init_struct.gpio_drive_strength = GPIO_DRIVE_STRENGTH_STRONGER;
  gpio_init(LCD_CS_PORT, &gpio_init_struct);

  /* PB6 (LCD_DC), PB7 (XPT2046_CS), PB9 (SD_CS): Salidas Push-Pull 50 MHz */
  gpio_init_struct.gpio_pins = LCD_DC_PIN | TOUCH_CS_PIN | SD_CS_PIN;
  gpio_init(GPIOB, &gpio_init_struct);

  /* PB3 (SPI1_SCK), PB5 (SPI1_MOSI): Funcion Alterna Push-Pull 50 MHz */
  gpio_init_struct.gpio_pins           = GPIO_PINS_3 | GPIO_PINS_5;
  gpio_init_struct.gpio_mode           = GPIO_MODE_MUX;
  gpio_init_struct.gpio_out_type       = GPIO_OUTPUT_PUSH_PULL;
  gpio_init_struct.gpio_pull           = GPIO_PULL_NONE;
  gpio_init_struct.gpio_drive_strength = GPIO_DRIVE_STRENGTH_STRONGER;
  gpio_init(GPIOB, &gpio_init_struct);

  /* PB4 (SPI1_MISO): Entrada Pull-Up */
  gpio_init_struct.gpio_pins           = GPIO_PINS_4;
  gpio_init_struct.gpio_mode           = GPIO_MODE_INPUT;
  gpio_init_struct.gpio_pull           = GPIO_PULL_UP;
  gpio_init(GPIOB, &gpio_init_struct);

  /* Configura SPI1 en Modo 3 (CPOL=1, CPHA=2EDGE), Master, 8 bits, CS por SW.
     SAA2N: APB2 / 4 = 30 MHz (SAA2N_original.bin off 0x0F050).
     SAA2 : APB2 / 8 = 15 MHz (estable en ILI9341). */
  spi_i2s_reset(SPI1);
  spi_default_para_init(&spi_init_struct);
  spi_init_struct.transmission_mode      = SPI_TRANSMIT_FULL_DUPLEX;
  spi_init_struct.master_slave_mode      = SPI_MODE_MASTER;
#ifdef TARGET_SAA2N
  spi_init_struct.mclk_freq_division     = SPI_MCLK_DIV_4;
#else
  spi_init_struct.mclk_freq_division     = SPI_MCLK_DIV_8;
#endif
  spi_init_struct.first_bit_transmission = SPI_FIRST_BIT_MSB;
  spi_init_struct.frame_bit_num          = SPI_FRAME_8BIT;
  spi_init_struct.clock_polarity         = SPI_CLOCK_POLARITY_HIGH;
  spi_init_struct.clock_phase            = SPI_CLOCK_PHASE_2EDGE;
  spi_init_struct.cs_mode_selection      = SPI_CS_SOFTWARE_MODE;
  spi_init(SPI1, &spi_init_struct);

  spi_enable(SPI1, TRUE);
}

void ili9341_init(void (*delay_ms_fn)(uint32_t ms))
{
#ifdef TARGET_SAA2N
  /* Secuencia ST7796S 480x320 extraida de SAA2N_original.bin (0x08014500 / off 0x10500) */
  static const uint8_t p_b0[] = { 0x00U };
  static const uint8_t p_b1[] = { 0x50U, 0x10U };
  static const uint8_t p_b4[] = { 0x02U };
  static const uint8_t p_b6[] = { 0x02U, 0x02U, 0x3BU };
  static const uint8_t p_b7[] = { 0xC6U };
  static const uint8_t p_c0[] = { 0x17U, 0x15U };
  static const uint8_t p_c1[] = { 0x41U };
  static const uint8_t p_c5[] = { 0x00U, 0x12U, 0x80U };
  static const uint8_t p_36[] = { 0xE8U }; /* Paisaje 480x320 rotado 180 deg (off 0x0F83A) */
  static const uint8_t p_3a[] = { 0x55U }; /* 16-bit RGB565 */
  static const uint8_t p_e0[] = {
    0x00U, 0x03U, 0x09U, 0x08U, 0x16U, 0x0AU, 0x3FU, 0x78U,
    0x4CU, 0x09U, 0x0AU, 0x08U, 0x16U, 0x1AU, 0x0FU
  };
  static const uint8_t p_e1[] = {
    0x00U, 0x16U, 0x19U, 0x03U, 0x0FU, 0x05U, 0x32U, 0x45U,
    0x46U, 0x04U, 0x0EU, 0x0DU, 0x35U, 0x37U, 0x0FU
  };

  spi1_hw_init();

  /* Reset por software (no existe pin fisico LCD_RESET en la SAA-2N) */
  lcd_write_cmd(0x01U, 0, 0U);
  delay_ms_fn(120U);

  lcd_write_cmd(0x28U, 0, 0U); /* DISPOFF */
  lcd_write_cmd(0xB0U, p_b0, sizeof(p_b0));
  lcd_write_cmd(0xB1U, p_b1, sizeof(p_b1));
  lcd_write_cmd(0xB4U, p_b4, sizeof(p_b4));
  lcd_write_cmd(0xB6U, p_b6, sizeof(p_b6));
  lcd_write_cmd(0xB7U, p_b7, sizeof(p_b7));
  lcd_write_cmd(0xC0U, p_c0, sizeof(p_c0));
  lcd_write_cmd(0xC1U, p_c1, sizeof(p_c1));
  lcd_write_cmd(0xC5U, p_c5, sizeof(p_c5));
  lcd_write_cmd(0x36U, p_36, sizeof(p_36));
  lcd_write_cmd(0x3AU, p_3a, sizeof(p_3a));
  lcd_write_cmd(0xE0U, p_e0, sizeof(p_e0));
  lcd_write_cmd(0xE1U, p_e1, sizeof(p_e1));

  lcd_write_cmd(0x11U, 0, 0U); /* SLPOUT */
  delay_ms_fn(120U);

  /* Limpia toda la GRAM nativa 480x320 antes de encender la pantalla */
  ili9341_fill_screen(RGB565_BLACK);

  lcd_write_cmd(0x29U, 0, 0U); /* DISPON */
  delay_ms_fn(20U);
#else
  /* Secuencia exacta de inicializacion extraida de 0x080148D0 (PINOUT.md) */
  static const uint8_t p_c0[] = { 0x23U };
  static const uint8_t p_c1[] = { 0x10U };
  static const uint8_t p_c5[] = { 0x3EU, 0x28U };
  static const uint8_t p_c7[] = { 0xBEU };
  static const uint8_t p_36[] = { 0xE8U }; /* Paisaje 320x240 rotado 180 deg (MY=1, MX=1, MV=1, BGR=1) */
  static const uint8_t p_3a[] = { 0x55U }; /* 16-bit RGB565 */
  static const uint8_t p_b1[] = { 0x00U, 0x18U };
  static const uint8_t p_26[] = { 0x01U };
  static const uint8_t p_e0[] = {
    0x0FU, 0x31U, 0x2BU, 0x0CU, 0x0EU, 0x08U, 0x4EU, 0xF1U,
    0x37U, 0x07U, 0x10U, 0x03U, 0x0EU, 0x09U, 0x00U
  };
  static const uint8_t p_e1[] = {
    0x00U, 0x0EU, 0x14U, 0x03U, 0x11U, 0x07U, 0x31U, 0xC1U,
    0x48U, 0x08U, 0x0FU, 0x0CU, 0x31U, 0x36U, 0x0FU
  };
  static const uint8_t p_b7[] = { 0x06U };
  static const uint8_t p_b6[] = { 0x08U, 0x82U, 0x27U };
  static const uint8_t p_f6[] = { 0x00U, 0x00U, 0x00U };

  spi1_hw_init();

  /* Reset por software (no existe pin fisico LCD_RESET en la SAA-2) */
  lcd_write_cmd(0x01U, 0, 0U);
  delay_ms_fn(120U);

  lcd_write_cmd(0x28U, 0, 0U); /* DISPOFF */
  lcd_write_cmd(0xC0U, p_c0, sizeof(p_c0));
  lcd_write_cmd(0xC1U, p_c1, sizeof(p_c1));
  lcd_write_cmd(0xC5U, p_c5, sizeof(p_c5));
  lcd_write_cmd(0xC7U, p_c7, sizeof(p_c7));
  lcd_write_cmd(0x36U, p_36, sizeof(p_36));
  lcd_write_cmd(0x3AU, p_3a, sizeof(p_3a));
  lcd_write_cmd(0xB1U, p_b1, sizeof(p_b1));
  lcd_write_cmd(0x26U, p_26, sizeof(p_26));
  lcd_write_cmd(0xE0U, p_e0, sizeof(p_e0));
  lcd_write_cmd(0xE1U, p_e1, sizeof(p_e1));
  lcd_write_cmd(0xB7U, p_b7, sizeof(p_b7));
  lcd_write_cmd(0xB6U, p_b6, sizeof(p_b6));
  lcd_write_cmd(0xF6U, p_f6, sizeof(p_f6));

  lcd_write_cmd(0x11U, 0, 0U); /* SLPOUT */
  delay_ms_fn(120U);

  lcd_write_cmd(0x29U, 0, 0U); /* DISPON */
  delay_ms_fn(20U);
#endif
}

void ili9341_draw_pixel(uint16_t x, uint16_t y, uint16_t color)
{
  if (x >= LCD_WIDTH || y >= LCD_HEIGHT)
  {
    return;
  }

  lcd_set_window(x, y, x, y);

  lcd_cs_low();
  lcd_dc_cmd();
  spi1_write_byte(0x2CU);
  spi1_wait_tx_done();

  lcd_dc_data();
  spi1_write_byte((uint8_t)(color >> 8));
  spi1_write_byte((uint8_t)(color & 0xFFU));
  spi1_wait_tx_done();
  lcd_cs_high();
}

void ili9341_draw_line(int16_t x0, int16_t y0, int16_t x1, int16_t y1, uint16_t color)
{
  int16_t dx  = (x1 > x0) ? (int16_t)(x1 - x0) : (int16_t)(x0 - x1);
  int16_t dy  = (y1 > y0) ? (int16_t)(y1 - y0) : (int16_t)(y0 - y1);
  int16_t sx  = (x0 < x1) ? 1 : -1;
  int16_t sy  = (y0 < y1) ? 1 : -1;
  int16_t err = (int16_t)(dx - dy);

  while (1)
  {
    if (x0 >= 0 && x0 < (int16_t)LCD_WIDTH && y0 >= 0 && y0 < (int16_t)LCD_HEIGHT)
    {
      ili9341_draw_pixel((uint16_t)x0, (uint16_t)y0, color);
    }
    if (x0 == x1 && y0 == y1)
    {
      break;
    }
    int16_t e2 = (int16_t)(err * 2);
    if (e2 > -dy)
    {
      err = (int16_t)(err - dy);
      x0  = (int16_t)(x0 + sx);
    }
    if (e2 < dx)
    {
      err = (int16_t)(err + dx);
      y0  = (int16_t)(y0 + sy);
    }
  }
}

void ili9341_fill_rect(uint16_t x, uint16_t y, uint16_t w, uint16_t h, uint16_t color)
{
  if (x >= LCD_WIDTH || y >= LCD_HEIGHT || w == 0U || h == 0U)
  {
    return;
  }
  if ((uint32_t)x + w > LCD_WIDTH)
  {
    w = (uint16_t)(LCD_WIDTH - x);
  }
  if ((uint32_t)y + h > LCD_HEIGHT)
  {
    h = (uint16_t)(LCD_HEIGHT - y);
  }

  lcd_set_window(x, y, (uint16_t)(x + w - 1U), (uint16_t)(y + h - 1U));

  uint8_t hi = (uint8_t)(color >> 8);
  uint8_t lo = (uint8_t)(color & 0xFFU);
  uint32_t count = (uint32_t)w * (uint32_t)h;

  /* RAMWR (0x2C) seguido de todos los pixeles RGB565 (MSB primero) */
  lcd_cs_low();
  lcd_dc_cmd();
  spi1_write_byte(0x2CU);
  spi1_wait_tx_done();

  lcd_dc_data();
  for (uint32_t i = 0; i < count; i++)
  {
    spi1_write_byte(hi);
    spi1_write_byte(lo);
  }
  spi1_wait_tx_done();
  lcd_cs_high();
}

void ili9341_fill_screen(uint16_t color)
{
  ili9341_fill_rect(0U, 0U, LCD_WIDTH, LCD_HEIGHT, color);
}

void ili9341_draw_rect(uint16_t x, uint16_t y, uint16_t w, uint16_t h, uint16_t color)
{
  if (w == 0U || h == 0U)
  {
    return;
  }
  ili9341_fill_rect(x, y, w, 1U, color);
  ili9341_fill_rect(x, (uint16_t)(y + h - 1U), w, 1U, color);
  ili9341_fill_rect(x, y, 1U, h, color);
  ili9341_fill_rect((uint16_t)(x + w - 1U), y, 1U, h, color);
}

void ili9341_draw_char(uint16_t x, uint16_t y, char c, uint16_t fg, uint16_t bg, uint8_t scale)
{
  if (scale == 0U)
  {
    scale = 1U;
  }

  uint16_t cw = (uint16_t)(8U * scale);
  uint16_t ch = (uint16_t)(8U * scale);
  if ((uint32_t)x + cw > LCD_WIDTH || (uint32_t)y + ch > LCD_HEIGHT)
  {
    return;
  }

  const uint8_t *glyph = font8x8_get_glyph(c);
  uint8_t fg_hi = (uint8_t)(fg >> 8);
  uint8_t fg_lo = (uint8_t)(fg & 0xFFU);
  uint8_t bg_hi = (uint8_t)(bg >> 8);
  uint8_t bg_lo = (uint8_t)(bg & 0xFFU);

  lcd_set_window(x, y, (uint16_t)(x + cw - 1U), (uint16_t)(y + ch - 1U));

  lcd_cs_low();
  lcd_dc_cmd();
  spi1_write_byte(0x2CU); /* RAMWR */
  spi1_wait_tx_done();

  lcd_dc_data();
  for (uint8_t row = 0; row < 8U; row++)
  {
    uint8_t bits = glyph[row];
    for (uint8_t sy = 0; sy < scale; sy++)
    {
      for (uint8_t col = 0; col < 8U; col++)
      {
        uint8_t on = (bits & (0x80U >> col)) != 0U;
        uint8_t hi = on ? fg_hi : bg_hi;
        uint8_t lo = on ? fg_lo : bg_lo;
        for (uint8_t sx = 0; sx < scale; sx++)
        {
          spi1_write_byte(hi);
          spi1_write_byte(lo);
        }
      }
    }
  }
  spi1_wait_tx_done();
  lcd_cs_high();
}

void ili9341_draw_string(uint16_t x, uint16_t y, const char *str, uint16_t fg, uint16_t bg, uint8_t scale)
{
  if (str == 0)
  {
    return;
  }
  if (scale == 0U)
  {
    scale = 1U;
  }

  uint16_t cur_x = x;
  uint16_t step  = (uint16_t)(8U * scale);

  while (*str != '\0')
  {
    if ((uint32_t)cur_x + step > LCD_WIDTH)
    {
      break;
    }
    ili9341_draw_char(cur_x, y, *str, fg, bg, scale);
    cur_x = (uint16_t)(cur_x + step);
    str++;
  }
}
