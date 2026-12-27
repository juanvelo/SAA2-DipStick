/**
  * @file     main.c
  * @brief    Hito 15: Firmware DipStick completo (8/8 pantallas) en espanol sobre Zeenko SAA-2:
  *           - Capa de entrada unificada (src/input.c): 3 botones + tactil XPT2046 + invertir L/R.
  *           - 5 temas de color (src/themes.c) y Ajustes persistentes en Flash 0x0803F000 (src/settings.c).
  *           - Catalogo de 24 bandas + Regiones UIT + Modos (src/bands.c) + referencia 50/75 Ohm.
  *           - Menu Principal 2x4 completo: 01 Antena, 02 Grafica SWR, 03 Carta Smith,
  *             04 Calibrar, 05 Sintonia, 06 Cable, 07 Prueba Coax y 08 Ajustes.
  */

#include "at32f403a_407.h"
#include "ili9341.h"
#include "rf_rx.h"
#include "cal_osl.h"
#include "cal_s21.h"
#include "flash_store.h"
#include "smith_view.h"
#include "touch.h"
#include "lang.h"
#include "themes.h"
#include "input.h"
#include "bands.h"
#include "ui_menu.h"
#include "antenna_check.h"
#include "settings.h"
#include "tune_mode.h"
#include "cable_check.h"
#include "coax_test.h"
#include "s21_view.h"
#include "usb_vcp.h"
#include "protocol_v2.h"

#define APP_VECT_TAB_OFFSET  0x00004000U
#define LED_PORT             GPIOA
#define LED_PIN              GPIO_PINS_6

#define SWEEP_POINTS         CAL_OSL_MAX_POINTS  /* 101 puntos */
#define SCREEN_LOCKOUT_MS    230U

/* Geometria de SWR Chart dentro del marco DipStick (320x240 / 480x320) */
#ifdef TARGET_SAA2N
#define CHART_BAR_BOTTOM     56U
#define CHART_R1_Y           28U
#define CHART_R2_Y           42U
#define PLOT_LEFT            40U
#define PLOT_WIDTH           420U    /* x = 40..460 (4 cols de 105 px) */
#define PLOT_COL_STEP        105U
#define PLOT_TOP             64U     /* ROE 5.0 */
#define PLOT_BOTTOM          264U    /* ROE 1.0 */
#define PLOT_HEIGHT          (PLOT_BOTTOM - PLOT_TOP) /* 200 px -> 50 px por unidad ROE */
#define PLOT_Y_SWR4          114U    /* ROE 4.0 */
#define PLOT_Y_SWR3          164U    /* ROE 3.0 */
#define PLOT_Y_SWR2          214U    /* ROE 2.0 (linea guia) */
#define PLOT_XAXIS_Y         271U
#define CAL_HDR_H            38U
#define CAL_TXT_Y1           74U
#define CAL_TXT_Y2           96U
#define CAL_TXT_Y3           114U
#define CAL_TXT_Y4           142U
#define CAL_BAR_X            24U
#define CAL_BAR_Y            174U
#define CAL_BAR_W            432U
#define CAL_BAR_H            24U
#define CAL_WARN_X           16U
#define CAL_WARN_Y           172U
#define CAL_WARN_W           448U
#define CAL_WARN_H           84U
#define CAL_SAVE_Y           216U
#else
#define CHART_BAR_BOTTOM     44U
#define CHART_R1_Y           22U
#define CHART_R2_Y           33U
#define PLOT_LEFT            32U
#define PLOT_WIDTH           280U    /* x = 32..312 (4 cols de 70 px) */
#define PLOT_COL_STEP        70U
#define PLOT_TOP             50U     /* ROE 5.0 */
#define PLOT_BOTTOM          194U    /* ROE 1.0 */
#define PLOT_HEIGHT          (PLOT_BOTTOM - PLOT_TOP) /* 144 px -> 36 px por unidad ROE */
#define PLOT_Y_SWR4          86U     /* ROE 4.0 */
#define PLOT_Y_SWR3          122U    /* ROE 3.0 */
#define PLOT_Y_SWR2          158U    /* ROE 2.0 (linea guia) */
#define PLOT_XAXIS_Y         200U
#define CAL_HDR_H            32U
#define CAL_TXT_Y1           64U
#define CAL_TXT_Y2           82U
#define CAL_TXT_Y3           98U
#define CAL_TXT_Y4           120U
#define CAL_BAR_X            20U
#define CAL_BAR_Y            146U
#define CAL_BAR_W            280U
#define CAL_BAR_H            22U
#define CAL_WARN_X           12U
#define CAL_WARN_Y           136U
#define CAL_WARN_W           296U
#define CAL_WARN_H           72U
#define CAL_SAVE_Y           180U
#endif

typedef enum
{
  SCR_MENU = 0,
  SCR_BANDS,
  SCR_ANT_CHECK,
  SCR_SWR,
  SCR_SMITH,
  SCR_CAL_SETUP,
  SCR_TUNE,
  SCR_CABLE,
  SCR_COAX,
  SCR_SETTINGS,
  SCR_S21
} app_screen_t;

static cal_cpx_t g_gamma[SWEEP_POINTS];
static float     g_vswr[SWEEP_POINTS];
static uint16_t  g_plot_x[SWEEP_POINTS];
static uint16_t  g_prev_y[SWEEP_POINTS];
static uint16_t  g_curr_y[SWEEP_POINTS];
static uint16_t  g_prev_sx[SWEEP_POINTS];
static uint16_t  g_prev_sy[SWEEP_POINTS];
static uint16_t  g_curr_sx[SWEEP_POINTS];
static uint16_t  g_curr_sy[SWEEP_POINTS];

static volatile uint32_t g_ms_ticks = 0U;

void SysTick_Handler(void)
{
  g_ms_ticks++;
}

static uint32_t millis(void)
{
  return g_ms_ticks;
}

static void delay_ms(uint32_t ms)
{
  uint32_t start = millis();
  while ((uint32_t)(millis() - start) < ms)
  {
  }
}

static void system_clock_config(void)
{
  crm_clock_source_enable(CRM_CLOCK_SOURCE_HICK, TRUE);
  while (crm_flag_get(CRM_HICK_STABLE_FLAG) != SET)
  {
  }

  crm_sysclk_switch(CRM_SCLK_HICK);
  while (crm_sysclk_switch_status_get() != CRM_SCLK_HICK)
  {
  }

  crm_clock_source_enable(CRM_CLOCK_SOURCE_PLL, FALSE);
  while (crm_flag_get(CRM_PLL_STABLE_FLAG) != RESET)
  {
  }

  crm_reset();

  crm_clock_source_enable(CRM_CLOCK_SOURCE_HEXT, TRUE);
  while (crm_flag_get(CRM_HEXT_STABLE_FLAG) != SET)
  {
  }

  crm_ahb_div_set(CRM_AHB_DIV_1);
  crm_apb2_div_set(CRM_APB2_DIV_1);
  crm_apb1_div_set(CRM_APB1_DIV_2);
  crm_usb_clock_div_set(CRM_USB_DIV_2_5);

  /* Bit 31 = 0 (CRM_PLL_OUTPUT_RANGE_LE72MHZ), identico a SAA2_original.bin */
  crm_pll_config(CRM_PLL_SOURCE_HEXT, CRM_PLL_MULT_5, CRM_PLL_OUTPUT_RANGE_LE72MHZ);

  crm_clock_source_enable(CRM_CLOCK_SOURCE_PLL, TRUE);
  while (crm_flag_get(CRM_PLL_STABLE_FLAG) != SET)
  {
  }

  crm_auto_step_mode_enable(TRUE);
  crm_sysclk_switch(CRM_SCLK_PLL);
  while (crm_sysclk_switch_status_get() != CRM_SCLK_PLL)
  {
  }
  crm_auto_step_mode_enable(FALSE);

  system_core_clock_update();
}

static void led_init(void)
{
  gpio_init_type gpio_init_struct;

  crm_periph_clock_enable(CRM_GPIOA_PERIPH_CLOCK, TRUE);
  gpio_bits_reset(LED_PORT, LED_PIN);

  gpio_default_para_init(&gpio_init_struct);
  gpio_init_struct.gpio_pins           = LED_PIN;
  gpio_init_struct.gpio_mode           = GPIO_MODE_OUTPUT;
  gpio_init_struct.gpio_out_type       = GPIO_OUTPUT_PUSH_PULL;
  gpio_init_struct.gpio_pull           = GPIO_PULL_NONE;
  gpio_init_struct.gpio_drive_strength = GPIO_DRIVE_STRENGTH_MODERATE;
  gpio_init(LED_PORT, &gpio_init_struct);
}

/* ==================== Helpers de formato compacto (sin printf) ==================== */

static uint32_t str_append(char *dst, uint32_t pos, uint32_t cap, const char *s)
{
  while (*s != '\0' && pos + 1U < cap)
  {
    dst[pos++] = *s++;
  }
  dst[pos] = '\0';
  return pos;
}

static uint32_t fmt_uint(char *dst, uint32_t pos, uint32_t cap, uint32_t v)
{
  char tmp[12];
  uint32_t n = 0U;
  do
  {
    tmp[n++] = (char)('0' + (v % 10UL));
    v /= 10UL;
  } while (v != 0UL && n < 12U);

  while (n > 0U && pos + 1U < cap)
  {
    dst[pos++] = tmp[--n];
  }
  dst[pos] = '\0';
  return pos;
}

static uint32_t fmt_fixed(char *dst, uint32_t pos, uint32_t cap, float v, uint8_t dec)
{
  if (v < 0.0f)
  {
    if (pos + 1U < cap) { dst[pos++] = '-'; }
    v = -v;
  }
  uint32_t scale = 1UL;
  for (uint8_t i = 0U; i < dec; i++) { scale *= 10UL; }
  uint32_t scaled = (uint32_t)(v * (float)scale + 0.5f);
  pos = fmt_uint(dst, pos, cap, scaled / scale);
  if (dec > 0U && pos + 1U < cap)
  {
    dst[pos++] = '.';
    uint32_t frac = scaled % scale;
    for (uint32_t d = scale / 10UL; d > 0UL && pos + 1U < cap; d /= 10UL)
    {
      dst[pos++] = (char)('0' + ((frac / d) % 10UL));
    }
  }
  dst[pos] = '\0';
  return pos;
}

/* Formatea frecuencia en MHz con aritmetica entera exacta a 3 decimales (ej. "146.730 MHz") */
static uint32_t fmt_freq_mhz_ex(char *dst, uint32_t pos, uint32_t cap, uint32_t hz, const char *suffix)
{
  uint32_t khz  = (hz + 500UL) / 1000UL;
  uint32_t mhz  = khz / 1000UL;
  uint32_t frac = khz % 1000UL;

  pos = fmt_uint(dst, pos, cap, mhz);
  if (pos + 1U < cap) { dst[pos++] = '.'; }
  if (pos + 1U < cap) { dst[pos++] = (char)('0' + ((frac / 100UL) % 10UL)); }
  if (pos + 1U < cap) { dst[pos++] = (char)('0' + ((frac / 10UL)  % 10UL)); }
  if (pos + 1U < cap) { dst[pos++] = (char)('0' + (frac % 10UL)); }
  dst[pos] = '\0';
  return str_append(dst, pos, cap, suffix);
}

static uint32_t fmt_freq_mhz(char *dst, uint32_t pos, uint32_t cap, uint32_t hz)
{
  return fmt_freq_mhz_ex(dst, pos, cap, hz, " MHz");
}

static void str_pad(char *buf, uint32_t pos, uint32_t width)
{
  while (pos < width) { buf[pos++] = ' '; }
  buf[width] = '\0';
}

/* ==================== Utilidades SWR Chart y marcadores ==================== */

static uint16_t plot_bg_color(uint16_t x, uint16_t y)
{
  const dt_theme_t *T = theme_current();
  if (y == PLOT_Y_SWR2) { return T->two_line; }
  if (y == PLOT_Y_SWR3 || y == PLOT_Y_SWR4) { return T->rule; }
  if (x == (PLOT_LEFT + PLOT_COL_STEP) ||
      x == (PLOT_LEFT + 2U * PLOT_COL_STEP) ||
      x == (PLOT_LEFT + 3U * PLOT_COL_STEP))
  {
    return T->rule;
  }
  return T->bg;
}

static void plot_segment_internal(int16_t x0, int16_t y0, int16_t x1, int16_t y1,
                                  uint8_t erase, uint16_t color)
{
  int16_t dx  = (x1 > x0) ? (int16_t)(x1 - x0) : (int16_t)(x0 - x1);
  int16_t dy  = (y1 > y0) ? (int16_t)(y1 - y0) : (int16_t)(y0 - y1);
  int16_t sx  = (x0 < x1) ? 1 : -1;
  int16_t sy  = (y0 < y1) ? 1 : -1;
  int16_t err = (int16_t)(dx - dy);

  while (1)
  {
    if (x0 > (int16_t)PLOT_LEFT && x0 < (int16_t)(PLOT_LEFT + PLOT_WIDTH))
    {
      if (y0 > (int16_t)PLOT_TOP && y0 < (int16_t)PLOT_BOTTOM)
      {
        uint16_t c = erase ? plot_bg_color((uint16_t)x0, (uint16_t)y0) : color;
        ili9341_draw_pixel((uint16_t)x0, (uint16_t)y0, c);
      }
      int16_t y_up = (int16_t)(y0 - 1);
      if (y_up > (int16_t)PLOT_TOP && y_up < (int16_t)PLOT_BOTTOM)
      {
        uint16_t c = erase ? plot_bg_color((uint16_t)x0, (uint16_t)y_up) : color;
        ili9341_draw_pixel((uint16_t)x0, (uint16_t)y_up, c);
      }
    }
    if (x0 == x1 && y0 == y1) { break; }
    int16_t e2 = (int16_t)(err * 2);
    if (e2 > -dy) { err = (int16_t)(err - dy); x0 = (int16_t)(x0 + sx); }
    if (e2 < dx)  { err = (int16_t)(err + dx); y0 = (int16_t)(y0 + sy); }
  }
}

static void plot_erase_segment(int16_t x0, int16_t y0, int16_t x1, int16_t y1)
{
  plot_segment_internal(x0, y0, x1, y1, 1U, RGB565_BLACK);
}

static void plot_draw_segment(int16_t x0, int16_t y0, int16_t x1, int16_t y1, uint16_t color)
{
  plot_segment_internal(x0, y0, x1, y1, 0U, color);
}

static void plot_draw_marker(uint16_t cx, uint16_t cy, uint8_t draw, uint16_t color)
{
  for (int16_t dy = -2; dy <= 2; dy++)
  {
    for (int16_t dx = -2; dx <= 2; dx++)
    {
      int16_t px = (int16_t)cx + dx;
      int16_t py = (int16_t)cy + dy;
      if (px > (int16_t)PLOT_LEFT && px < (int16_t)(PLOT_LEFT + PLOT_WIDTH) &&
          py > (int16_t)PLOT_TOP  && py < (int16_t)PLOT_BOTTOM)
      {
        uint16_t col = draw ? color : plot_bg_color((uint16_t)px, (uint16_t)py);
        ili9341_draw_pixel((uint16_t)px, (uint16_t)py, col);
      }
    }
  }
}

static uint16_t vswr_to_y(float vswr)
{
  if (vswr < 1.0f) { vswr = 1.0f; }
  if (vswr > 5.0f) { vswr = 5.0f; }
  uint16_t off = (uint16_t)(((vswr - 1.0f) * (float)PLOT_HEIGHT) / 4.0f + 0.5f);
  uint16_t y   = (uint16_t)(PLOT_BOTTOM - off);
  if (y <= PLOT_TOP)    { y = (uint16_t)(PLOT_TOP + 2U); }
  if (y >= PLOT_BOTTOM) { y = (uint16_t)(PLOT_BOTTOM - 1U); }
  return y;
}

static uint32_t find_min_vswr_index(void)
{
  uint32_t min_idx  = 0U;
  float    min_vswr = g_vswr[0];
  for (uint32_t k = 1U; k < SWEEP_POINTS; k++)
  {
    if (g_vswr[k] < min_vswr)
    {
      min_vswr = g_vswr[k];
      min_idx  = k;
    }
  }
  return min_idx;
}

static uint32_t sweep_point_freq(uint8_t band_idx, uint32_t idx)
{
  uint32_t lo = bands_sweep_lo(band_idx);
  uint32_t hi = bands_sweep_hi(band_idx);
  return lo + (uint32_t)(((uint64_t)(hi - lo) * idx) / (SWEEP_POINTS - 1U));
}

static void chart_draw_state_badge(uint8_t hold)
{
  const dt_theme_t *T = theme_current();
  ili9341_draw_string((uint16_t)(LCD_WIDTH - 64U), CHART_R2_Y,
                      hold ? TR(STR_BADGE_HOLD) : TR(STR_BADGE_RUN),
                      hold ? T->warn : T->good, T->panel, 1U);
}

static void chart_draw_readout(uint32_t freq_hz, float vswr_pt, cal_cpx_t gamma_pt,
                               uint8_t is_manual, uint8_t hold)
{
  const dt_theme_t *T = theme_current();
  char line[40];

  /* Fila superior de lectura: frecuencia + SWR + [MIN]/[MAN] */
  uint32_t p = fmt_freq_mhz(line, 0U, sizeof(line), freq_hz);
  p = str_append(line, p, sizeof(line), "  SWR ");
  p = fmt_fixed(line, p, sizeof(line), vswr_pt, (vswr_pt >= 9.95f) ? 1U : 2U);
  str_pad(line, p, 31U);

  uint16_t sc = (vswr_pt <= 1.5f) ? T->good : ((vswr_pt <= 2.0f) ? T->strong : T->warn);
  ili9341_draw_string(6U, CHART_R1_Y, line, sc, T->panel, 1U);

  ili9341_draw_string((uint16_t)(LCD_WIDTH - 48U), CHART_R1_Y, is_manual ? "[MAN]" : "[MIN]",
                      is_manual ? RGB565_MAGENTA : RGB565_CYAN, T->panel, 1U);

  /* Fila inferior de lectura: impedancia Z + [VIVO]/[PAUSA] */
  cal_imp_t z = cal_gamma_to_impedance(gamma_pt);
  p = str_append(line, 0U, sizeof(line), "Z: ");
  if (z.is_open)
  {
    p = str_append(line, p, sizeof(line), TR(STR_OPEN_WORD));
  }
  else
  {
    p = fmt_fixed(line, p, sizeof(line), z.r, (z.r < 99.95f) ? 1U : 0U);
    p = str_append(line, p, sizeof(line), (z.x >= 0.0f) ? " +j" : " -j");
    float ax = (z.x >= 0.0f) ? z.x : -z.x;
    p = fmt_fixed(line, p, sizeof(line), ax, (ax < 99.95f) ? 1U : 0U);
    p = str_append(line, p, sizeof(line), " Ohm");
  }
  str_pad(line, p, 30U);
  ili9341_draw_string(6U, CHART_R2_Y, line, z.is_open ? T->warn : T->accent_text, T->panel, 1U);
  chart_draw_state_badge(hold);
}

static void chart_draw_static(app_screen_t scr, uint8_t band_idx, uint8_t cal_ok,
                              uint8_t hold, uint8_t is_manual)
{
  const dt_theme_t *T = theme_current();
  uint8_t is_smith = (scr == SCR_SMITH) ? 1U : 0U;

  ili9341_fill_screen(T->bg);
  ui_dt_status_bar(is_smith ? TR(STR_HDR_SMITH_CHART) : TR(STR_HDR_SWR_CHART),
                   bands_name(band_idx), cal_ok, hold);

  /* Sub-barra de lectura */
  ili9341_fill_rect(0U, DT_STATUS_H, LCD_WIDTH, (uint16_t)(CHART_BAR_BOTTOM - DT_STATUS_H - 1U), T->panel);
  ili9341_fill_rect(0U, (uint16_t)(CHART_BAR_BOTTOM - 1U), LCD_WIDTH, 1U, T->border);
  ili9341_draw_string(6U, CHART_R1_Y, TR(STR_SWEEPING_PAD), T->muted, T->panel, 1U);
  ili9341_draw_string((uint16_t)(LCD_WIDTH - 48U), CHART_R1_Y, is_manual ? "[MAN]" : "[MIN]",
                      is_manual ? RGB565_MAGENTA : RGB565_CYAN, T->panel, 1U);
  ili9341_draw_string(6U, CHART_R2_Y, "Z: ---                        ", T->muted, T->panel, 1U);
  chart_draw_state_badge(hold);

  if (is_smith)
  {
    smith_draw_grid();
    ui_dt_soft_keys(TR(STR_SK_BAND), " SWR ", hold ? TR(STR_SK_RUN) : TR(STR_SK_HOLD), TR(STR_SK_MENU), 3U);
  }
  else
  {
    /* Rejilla SWR Chart */
    ili9341_fill_rect((uint16_t)(PLOT_LEFT + 1U), PLOT_Y_SWR4, (uint16_t)(PLOT_WIDTH - 1U), 1U, T->rule);
    ili9341_fill_rect((uint16_t)(PLOT_LEFT + 1U), PLOT_Y_SWR3, (uint16_t)(PLOT_WIDTH - 1U), 1U, T->rule);
    ili9341_fill_rect((uint16_t)(PLOT_LEFT + 1U), PLOT_Y_SWR2, (uint16_t)(PLOT_WIDTH - 1U), 1U, T->two_line);

    ili9341_fill_rect((uint16_t)(PLOT_LEFT + PLOT_COL_STEP),      (uint16_t)(PLOT_TOP + 1U), 1U, (uint16_t)(PLOT_HEIGHT - 1U), T->rule);
    ili9341_fill_rect((uint16_t)(PLOT_LEFT + 2U * PLOT_COL_STEP), (uint16_t)(PLOT_TOP + 1U), 1U, (uint16_t)(PLOT_HEIGHT - 1U), T->rule);
    ili9341_fill_rect((uint16_t)(PLOT_LEFT + 3U * PLOT_COL_STEP), (uint16_t)(PLOT_TOP + 1U), 1U, (uint16_t)(PLOT_HEIGHT - 1U), T->rule);

    ili9341_draw_rect(PLOT_LEFT, PLOT_TOP, (uint16_t)(PLOT_WIDTH + 1U), (uint16_t)(PLOT_HEIGHT + 1U), T->border);

    uint16_t ylbl_x = (PLOT_LEFT >= 38U) ? 8U : 4U;
    ili9341_draw_string(ylbl_x, (uint16_t)(PLOT_TOP - 3U),    "5.0", T->muted,    T->bg, 1U);
    ili9341_draw_string(ylbl_x, (uint16_t)(PLOT_Y_SWR4 - 3U), "4.0", T->muted,    T->bg, 1U);
    ili9341_draw_string(ylbl_x, (uint16_t)(PLOT_Y_SWR3 - 3U), "3.0", T->muted,    T->bg, 1U);
    ili9341_draw_string(ylbl_x, (uint16_t)(PLOT_Y_SWR2 - 3U), "2.0", T->two_line, T->bg, 1U);
    ili9341_draw_string(ylbl_x, (uint16_t)(PLOT_BOTTOM - 3U), "1.0", T->muted,    T->bg, 1U);

    /* Etiquetas eje X dinamicas a 3 decimales (sufijo corto "M" para holgura hasta 3000 MHz) */
    char fbuf[16];
    uint32_t sw_lo = bands_sweep_lo(band_idx);
    uint32_t sw_hi = bands_sweep_hi(band_idx);
    uint32_t sw_md = sw_lo + (sw_hi - sw_lo) / 2UL;

    (void)fmt_freq_mhz_ex(fbuf, 0U, sizeof(fbuf), sw_lo, "M");
    ili9341_draw_string(PLOT_LEFT, PLOT_XAXIS_Y, fbuf, T->accent_text, T->bg, 1U);

    uint32_t pm = fmt_freq_mhz_ex(fbuf, 0U, sizeof(fbuf), sw_md, "M");
    ili9341_draw_string((uint16_t)(PLOT_LEFT + PLOT_WIDTH / 2U - pm * 4U), PLOT_XAXIS_Y, fbuf, T->muted, T->bg, 1U);

    uint32_t pe = fmt_freq_mhz_ex(fbuf, 0U, sizeof(fbuf), sw_hi, "M");
    ili9341_draw_string((uint16_t)(PLOT_LEFT + PLOT_WIDTH - pe * 8U), PLOT_XAXIS_Y, fbuf, T->accent_text, T->bg, 1U);

    ui_dt_soft_keys(TR(STR_SK_BAND), "SMITH", hold ? TR(STR_SK_RUN) : TR(STR_SK_HOLD), TR(STR_SK_MENU), 3U);
  }
}

static void chart_erase_marker(app_screen_t scr, uint8_t has_trace,
                               uint32_t prev_idx, uint16_t prev_x, uint16_t prev_y)
{
  const dt_theme_t *T = theme_current();
  if (scr == SCR_SMITH)
  {
    smith_draw_marker(prev_x, prev_y, 0U, T->bg);
    if (has_trace)
    {
      if (prev_idx > 0U)
      {
        smith_draw_segment((int16_t)g_curr_sx[prev_idx - 1U], (int16_t)g_curr_sy[prev_idx - 1U],
                           (int16_t)g_curr_sx[prev_idx],      (int16_t)g_curr_sy[prev_idx],
                           T->trace_color);
      }
      if (prev_idx + 1U < SWEEP_POINTS)
      {
        smith_draw_segment((int16_t)g_curr_sx[prev_idx],      (int16_t)g_curr_sy[prev_idx],
                           (int16_t)g_curr_sx[prev_idx + 1U], (int16_t)g_curr_sy[prev_idx + 1U],
                           T->trace_color);
      }
    }
  }
  else
  {
    plot_draw_marker(prev_x, prev_y, 0U, T->bg);
    if (has_trace)
    {
      if (prev_idx > 0U)
      {
        plot_draw_segment((int16_t)g_plot_x[prev_idx - 1U], (int16_t)g_curr_y[prev_idx - 1U],
                          (int16_t)g_plot_x[prev_idx],      (int16_t)g_curr_y[prev_idx],
                          T->trace_color);
      }
      if (prev_idx + 1U < SWEEP_POINTS)
      {
        plot_draw_segment((int16_t)g_plot_x[prev_idx],      (int16_t)g_curr_y[prev_idx],
                          (int16_t)g_plot_x[prev_idx + 1U], (int16_t)g_curr_y[prev_idx + 1U],
                          T->trace_color);
      }
    }
  }
}

static void chart_draw_marker(app_screen_t scr, uint8_t band_idx,
                              uint8_t is_manual, uint8_t hold, uint32_t idx,
                              uint32_t *prev_idx_out, uint16_t *prev_x_out, uint16_t *prev_y_out)
{
  uint16_t mcol = is_manual ? RGB565_MAGENTA : RGB565_CYAN;
  if (scr == SCR_SMITH)
  {
    smith_draw_marker(g_curr_sx[idx], g_curr_sy[idx], 1U, mcol);
    *prev_x_out = g_curr_sx[idx];
    *prev_y_out = g_curr_sy[idx];
  }
  else
  {
    plot_draw_marker(g_plot_x[idx], g_curr_y[idx], 1U, mcol);
    *prev_x_out = g_plot_x[idx];
    *prev_y_out = g_curr_y[idx];
  }
  *prev_idx_out = idx;
  chart_draw_readout(sweep_point_freq(band_idx, idx), g_vswr[idx], g_gamma[idx], is_manual, hold);
}

static void chart_redraw_cached(app_screen_t scr, uint8_t band_idx,
                                uint8_t is_manual, uint8_t hold, uint32_t manual_idx,
                                uint32_t *prev_idx_io, uint16_t *prev_x_io, uint16_t *prev_y_io)
{
  const dt_theme_t *T = theme_current();
  for (uint32_t i = 0U; i < SWEEP_POINTS; i++)
  {
    g_prev_y[i]  = g_curr_y[i];
    g_prev_sx[i] = g_curr_sx[i];
    g_prev_sy[i] = g_curr_sy[i];
    if (i > 0U)
    {
      if (scr == SCR_SMITH)
      {
        smith_draw_segment((int16_t)g_curr_sx[i - 1U], (int16_t)g_curr_sy[i - 1U],
                           (int16_t)g_curr_sx[i],      (int16_t)g_curr_sy[i],
                           T->trace_color);
      }
      else
      {
        plot_draw_segment((int16_t)g_plot_x[i - 1U], (int16_t)g_curr_y[i - 1U],
                          (int16_t)g_plot_x[i],      (int16_t)g_curr_y[i],
                          T->trace_color);
      }
    }
  }
  uint32_t target_idx = is_manual ? manual_idx : find_min_vswr_index();
  chart_draw_marker(scr, band_idx, is_manual, hold, target_idx, prev_idx_io, prev_x_io, prev_y_io);
}

/* ==================== Asistente guiado CAL OSL (6 ranuras Flash) ==================== */

static void cal_draw_step_screen(const char *range_name, uint8_t slot, uint8_t step)
{
  static const StrId title_ids[3] = {
    STR_CAL_STEP1_TTL, STR_CAL_STEP2_TTL, STR_CAL_STEP3_TTL
  };
  static const StrId line1_ids[3] = {
    STR_CAL_STEP1_L1, STR_CAL_STEP2_L1, STR_CAL_STEP3_L1
  };
  static const StrId line2_ids[3] = {
    STR_CAL_STEP1_L2, STR_CAL_STEP2_L2, STR_CAL_STEP3_L2
  };

  const dt_theme_t *T = theme_current();

  ili9341_fill_screen(T->bg);
  ui_dt_status_bar(TR(STR_HDR_CALIBRATE), range_name, 0U, 0U);

  ili9341_fill_rect(0U, DT_STATUS_H, LCD_WIDTH, CAL_HDR_H, T->panel);
  ili9341_fill_rect(0U, DT_STATUS_H, 4U, CAL_HDR_H, T->accent);
  ili9341_draw_string(12U, (uint16_t)(DT_STATUS_H + (CAL_HDR_H - 16U) / 2U),
                      TR(title_ids[step]), T->strong, T->panel, 2U);

  char rinfo[28];
  uint32_t rp = str_append(rinfo, 0U, sizeof(rinfo), TR(STR_CAL_FLASH_SLOT));
  if (rp + 1U < sizeof(rinfo))
  {
    rinfo[rp++] = (char)('0' + (slot % 10U));
    rinfo[rp]   = '\0';
  }
  ili9341_draw_string(CAL_BAR_X, CAL_TXT_Y1, rinfo,                 T->muted,       T->bg, 1U);
  ili9341_draw_string(CAL_BAR_X, CAL_TXT_Y2, TR(line1_ids[step]),   T->accent_text, T->bg, 1U);
  ili9341_draw_string(CAL_BAR_X, CAL_TXT_Y3, TR(line2_ids[step]),   T->muted,       T->bg, 1U);
  ili9341_draw_string(CAL_BAR_X, CAL_TXT_Y4, TR(STR_CAL_PRESS_MEAS), T->strong,     T->bg, 1U);

  ili9341_draw_rect(CAL_BAR_X, CAL_BAR_Y, CAL_BAR_W, CAL_BAR_H, T->accent);
  ili9341_fill_rect((uint16_t)(CAL_BAR_X + 2U), (uint16_t)(CAL_BAR_Y + 2U),
                    (uint16_t)(CAL_BAR_W - 4U), (uint16_t)(CAL_BAR_H - 4U), T->bg);

  ui_dt_soft_keys("     ", "     ", TR(STR_SK_MEAS), TR(STR_SK_CANCEL), 2U);
}

static void cal_update_progress(uint32_t point_idx, uint32_t total_points)
{
  const dt_theme_t *T = theme_current();
  const uint16_t inner_w = (uint16_t)(CAL_BAR_W - 4U);
  uint16_t fill_w = (uint16_t)(((point_idx + 1U) * inner_w) / total_points);
  if (fill_w > inner_w) { fill_w = inner_w; }
  ili9341_fill_rect((uint16_t)(CAL_BAR_X + 2U), (uint16_t)(CAL_BAR_Y + 2U),
                    fill_w, (uint16_t)(CAL_BAR_H - 4U), T->good);
}

static void cal_draw_warn_box(uint8_t step, cal_warn_t warn)
{
  const dt_theme_t *T = theme_current();
  const char *title;
  const char *detail;

  if (warn == CAL_WARN_OPEN_WAS_LOAD)
  {
    title  = (step == 2U) ? TR(STR_CAL_W_OL_MATCH) : TR(STR_CAL_W_OPEN_LOAD);
    detail = TR(STR_CAL_W_REMEAS_OPEN);
  }
  else if (warn == CAL_WARN_LOOKS_OPEN)
  {
    title  = TR(STR_CAL_W_LOOKS_OPEN);
    detail = (step == 1U) ? TR(STR_CAL_W_EXP_SHORT) : TR(STR_CAL_W_EXP_LOAD);
  }
  else if (warn == CAL_WARN_LOOKS_SHORT)
  {
    title  = TR(STR_CAL_W_LOOKS_SHORT);
    detail = TR(STR_CAL_W_EXP_LOAD);
  }
  else
  {
    title  = TR(STR_CAL_W_LOOKS_LOAD);
    detail = TR(STR_CAL_W_EXP_SHORT);
  }

  /* Cuadro de advertencia en naranja (T->warn) */
  ili9341_fill_rect(CAL_WARN_X, CAL_WARN_Y, CAL_WARN_W, CAL_WARN_H, T->panel);
  ili9341_draw_rect(CAL_WARN_X, CAL_WARN_Y, CAL_WARN_W, CAL_WARN_H, T->warn);
  ili9341_draw_rect((uint16_t)(CAL_WARN_X + 1U), (uint16_t)(CAL_WARN_Y + 1U),
                    (uint16_t)(CAL_WARN_W - 2U), (uint16_t)(CAL_WARN_H - 2U), T->warn);

  ili9341_fill_rect((uint16_t)(CAL_WARN_X + 8U), (uint16_t)(CAL_WARN_Y + 8U), 18U, 18U, T->warn);
  ili9341_draw_string((uint16_t)(CAL_WARN_X + 13U), (uint16_t)(CAL_WARN_Y + 13U), "!", T->on_accent, T->warn, 1U);

  ili9341_draw_string((uint16_t)(CAL_WARN_X + 34U), (uint16_t)(CAL_WARN_Y + 12U), title,             T->warn,  T->panel, 1U);
  ili9341_draw_string((uint16_t)(CAL_WARN_X + 8U),  (uint16_t)(CAL_WARN_Y + 34U), detail,            T->text,  T->panel, 1U);
  ili9341_draw_string((uint16_t)(CAL_WARN_X + 8U),  (uint16_t)(CAL_WARN_Y + 52U), TR(STR_CAL_W_HINT),T->muted, T->panel, 1U);

  ui_dt_soft_keys(TR(STR_SK_BACK), TR(STR_SK_IGNORE), TR(STR_SK_RETRY), TR(STR_SK_EXIT), 2U);
}

static uint8_t run_cal_osl_wizard(const char *range_name, uint8_t slot,
                                  uint32_t f_start, uint32_t f_stop)
{
  const dt_theme_t *T = theme_current();

  input_set_drag_mode(0U);
  input_set_softkey_count(4U);

  uint8_t step = 0U;
  while (step < 3U)
  {
    cal_draw_step_screen(range_name, slot, step);
    input_wait_idle(millis);

    /* Espera confirmacion (CENTER o softkey MEDIR) o cancelacion (BACK/LEFT/CANCELAR) */
    while (1)
    {
      input_event_t ev = input_poll(millis());
      if (ev.type == IN_BACK || ev.type == IN_PREV ||
          (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
      {
        input_wait_idle(millis);
        return 0U; /* Cancelado sin tocar calibracion previa */
      }
      if (ev.type == IN_CLICK || (ev.type == IN_SOFTKEY && ev.key_idx == 2U))
      {
        break;
      }
    }

    ili9341_draw_string(CAL_BAR_X, CAL_TXT_Y4, TR(STR_CAL_MEASURING), T->accent_text, T->bg, 1U);

    for (uint32_t i = 0U; i < SWEEP_POINTS; i++)
    {
      input_event_t ev = input_poll(millis());
      if (ev.type == IN_BACK || ev.type == IN_PREV ||
          (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
      {
        input_wait_idle(millis);
        return 0U;
      }

      uint32_t freq_hz = f_start + (uint32_t)(((uint64_t)(f_stop - f_start) * i) / (SWEEP_POINTS - 1U));
      (void)rf_rx_set_freq(freq_hz);
      delay_ms((i == 0U && rf_rx_is_adf_active()) ? 10U : (rf_rx_is_adf_active() ? 4U : 2U));

      rf_rx_s11_t s11;
      rf_rx_measure_s11(&s11, 4U);

      cal_cpx_t m = { s11.re, s11.im };
      if (step == 0U)      { cal_osl_stage_open(i, m);  }
      else if (step == 1U) { cal_osl_stage_short(i, m); }
      else                 { cal_osl_stage_load(i, m);  }

      cal_update_progress(i, SWEEP_POINTS);
    }

    /* Verificacion vectorial de pieza equivocada (dt_cal_check) */
    cal_warn_t warn = cal_osl_check_step(step, SWEEP_POINTS);
    if (warn == CAL_WARN_NONE)
    {
      step++;
      continue;
    }

    cal_draw_warn_box(step, warn);
    input_wait_idle(millis);

    while (1)
    {
      input_event_t ev = input_poll(millis());
      if (ev.type == IN_BACK || (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
      {
        input_wait_idle(millis);
        return 0U; /* SALIR sin tocar calibracion previa */
      }
      if (ev.type == IN_PREV || (ev.type == IN_SOFTKEY && ev.key_idx == 0U))
      {
        /* ATRAS: si OPEN parecia LOAD regresa al paso 0 (OPEN), si no paso anterior */
        step = (warn == CAL_WARN_OPEN_WAS_LOAD || step == 0U) ? 0U : (uint8_t)(step - 1U);
        break;
      }
      if (ev.type == IN_NEXT || (ev.type == IN_SOFTKEY && ev.key_idx == 1U))
      {
        /* IGNORAR: acepta esta lectura y avanza */
        step++;
        break;
      }
      if (ev.type == IN_CLICK || (ev.type == IN_SOFTKEY && ev.key_idx == 2U))
      {
        /* REMEDIR: repite el paso actual */
        break;
      }
    }
  }

  uint8_t ok = cal_osl_compute_and_activate(slot, SWEEP_POINTS);
  if (ok)
  {
    ili9341_draw_string(CAL_BAR_X, CAL_SAVE_Y, TR(STR_CAL_SAVING), T->accent_text, T->bg, 1U);
    uint8_t saved = flash_store_save_slot(slot, f_start, f_stop, SWEEP_POINTS, cal_osl_get_terms());
    if (saved)
    {
      char msg[32];
      uint32_t mp = str_append(msg, 0U, sizeof(msg), TR(STR_CAL_SAVED_PFX));
      if (mp + 2U < sizeof(msg))
      {
        msg[mp++] = (char)('0' + (slot % 10U));
        msg[mp++] = ')';
        msg[mp]   = '\0';
      }
      str_pad(msg, mp, 29U);
      ili9341_draw_string(CAL_BAR_X, CAL_SAVE_Y, msg, T->good, T->bg, 1U);
      delay_ms(900U);
    }
    else
    {
      ili9341_draw_string(CAL_BAR_X, CAL_SAVE_Y, TR(STR_CAL_FLASH_ERR), T->warn, T->bg, 1U);
      delay_ms(1200U);
    }
  }
  else
  {
    ili9341_draw_string(CAL_BAR_X, CAL_SAVE_Y, TR(STR_CAL_ERR_OS), T->warn, T->bg, 1U);
    delay_ms(1200U);
  }

  input_wait_idle(millis);
  return ok;
}

/* ==================== Asistente guiado CAL S21 (THRU + ISOLN opcional) ==================== */

static void cal_s21_draw_step_screen(const char *range_name, uint8_t slot, uint8_t step)
{
  const dt_theme_t *T = theme_current();
  StrId ttl_id = (step == 0U) ? STR_CAL_S21_STEP1_TTL : STR_CAL_S21_STEP2_TTL;
  StrId l1_id  = (step == 0U) ? STR_CAL_S21_STEP1_L1  : STR_CAL_S21_STEP2_L1;
  StrId l2_id  = (step == 0U) ? STR_CAL_S21_STEP1_L2  : STR_CAL_S21_STEP2_L2;

  ili9341_fill_screen(T->bg);
  ui_dt_status_bar(TR(STR_HDR_CALIBRATE), range_name, 0U, 0U);

  ili9341_fill_rect(0U, DT_STATUS_H, LCD_WIDTH, CAL_HDR_H, T->panel);
  ili9341_fill_rect(0U, DT_STATUS_H, 4U, CAL_HDR_H, T->accent);
  ili9341_draw_string(12U, (uint16_t)(DT_STATUS_H + (CAL_HDR_H - 16U) / 2U),
                      TR(ttl_id), T->strong, T->panel, 2U);

  char rinfo[28];
  uint32_t rp = str_append(rinfo, 0U, sizeof(rinfo), TR(STR_CAL_S21_SLOT));
  if (rp + 1U < sizeof(rinfo))
  {
    rinfo[rp++] = (char)('0' + (slot % 10U));
    rinfo[rp]   = '\0';
  }
  ili9341_draw_string(CAL_BAR_X, CAL_TXT_Y1, rinfo,     T->muted,       T->bg, 1U);
  ili9341_draw_string(CAL_BAR_X, CAL_TXT_Y2, TR(l1_id), T->accent_text, T->bg, 1U);
  ili9341_draw_string(CAL_BAR_X, CAL_TXT_Y3, TR(l2_id), T->muted,       T->bg, 1U);
  ili9341_draw_string(CAL_BAR_X, CAL_TXT_Y4,
                      (step == 0U) ? TR(STR_CAL_PRESS_MEAS) : TR(STR_CAL_S21_PRESS_SKIP),
                      T->strong, T->bg, 1U);

  ili9341_draw_rect(CAL_BAR_X, CAL_BAR_Y, CAL_BAR_W, CAL_BAR_H, T->accent);
  ili9341_fill_rect((uint16_t)(CAL_BAR_X + 2U), (uint16_t)(CAL_BAR_Y + 2U),
                    (uint16_t)(CAL_BAR_W - 4U), (uint16_t)(CAL_BAR_H - 4U), T->bg);

  if (step == 0U)
  {
    ui_dt_soft_keys("     ", "     ", TR(STR_SK_MEAS), TR(STR_SK_CANCEL), 2U);
  }
  else
  {
    ui_dt_soft_keys(TR(STR_SK_SKIP), "     ", TR(STR_SK_MEAS), TR(STR_SK_CANCEL), 2U);
  }
}

static void cal_s21_draw_weak_warn(void)
{
  const dt_theme_t *T = theme_current();

  ili9341_fill_rect(CAL_WARN_X, CAL_WARN_Y, CAL_WARN_W, CAL_WARN_H, T->panel);
  ili9341_draw_rect(CAL_WARN_X, CAL_WARN_Y, CAL_WARN_W, CAL_WARN_H, T->warn);
  ili9341_draw_rect((uint16_t)(CAL_WARN_X + 1U), (uint16_t)(CAL_WARN_Y + 1U),
                    (uint16_t)(CAL_WARN_W - 2U), (uint16_t)(CAL_WARN_H - 2U), T->warn);

  ili9341_fill_rect((uint16_t)(CAL_WARN_X + 8U), (uint16_t)(CAL_WARN_Y + 8U), 18U, 18U, T->warn);
  ili9341_draw_string((uint16_t)(CAL_WARN_X + 13U), (uint16_t)(CAL_WARN_Y + 13U), "!", T->on_accent, T->warn, 1U);

  ili9341_draw_string((uint16_t)(CAL_WARN_X + 34U), (uint16_t)(CAL_WARN_Y + 12U), TR(STR_CAL_S21_WEAK_TTL), T->warn,  T->panel, 1U);
  ili9341_draw_string((uint16_t)(CAL_WARN_X + 8U),  (uint16_t)(CAL_WARN_Y + 34U), TR(STR_CAL_S21_WEAK_DET), T->text,  T->panel, 1U);
  ili9341_draw_string((uint16_t)(CAL_WARN_X + 8U),  (uint16_t)(CAL_WARN_Y + 52U), TR(STR_CAL_W_HINT),       T->muted, T->panel, 1U);

  ui_dt_soft_keys("     ", TR(STR_SK_IGNORE), TR(STR_SK_RETRY), TR(STR_SK_EXIT), 2U);
}

static uint8_t run_cal_s21_wizard(const char *range_name, uint8_t slot,
                                  uint32_t f_start, uint32_t f_stop)
{
  const dt_theme_t *T = theme_current();
  uint8_t with_isoln = 0U;

  input_set_drag_mode(0U);
  input_set_softkey_count(4U);

  /* Paso 1 (obligatorio): THRU directo P1 -> P2 */
  while (1)
  {
    cal_s21_draw_step_screen(range_name, slot, 0U);
    input_wait_idle(millis);

    while (1)
    {
      input_event_t ev = input_poll(millis());
      if (ev.type == IN_BACK || ev.type == IN_PREV ||
          (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
      {
        input_wait_idle(millis);
        return 0U;
      }
      if (ev.type == IN_CLICK || (ev.type == IN_SOFTKEY && ev.key_idx == 2U))
      {
        break;
      }
    }

    ili9341_draw_string(CAL_BAR_X, CAL_TXT_Y4, TR(STR_CAL_MEASURING), T->accent_text, T->bg, 1U);

    float    ratio_sum = 0.0f;
    uint32_t ratio_cnt = 0U;

    for (uint32_t i = 0U; i < SWEEP_POINTS; i++)
    {
      input_event_t ev = input_poll(millis());
      if (ev.type == IN_BACK || ev.type == IN_PREV ||
          (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
      {
        input_wait_idle(millis);
        return 0U;
      }

      uint32_t freq_hz = f_start + (uint32_t)(((uint64_t)(f_stop - f_start) * i) / (SWEEP_POINTS - 1U));
      (void)rf_rx_set_freq(freq_hz);
      delay_ms(rf_rx_recommended_settle_ms((i == 0U) ? 1U : 0U));

      rf_rx_s21_t s21;
      rf_rx_measure_s21(&s21, 4U);

      cal_cpx_t m = { s21.re, s21.im };
      cal_s21_stage_thru(i, m);

      if (s21.ref_mag > 0U)
      {
        ratio_sum += (float)s21.thru_mag / (float)s21.ref_mag;
        ratio_cnt++;
      }

      cal_update_progress(i, SWEEP_POINTS);
    }

    /* Validacion de senal Thru: avisa si promedio thru_mag/ref_mag < 0.03 (~-30 dB) */
    float avg_ratio = (ratio_cnt > 0U) ? (ratio_sum / (float)ratio_cnt) : 0.0f;
    if (avg_ratio >= 0.03f)
    {
      break;
    }

    cal_s21_draw_weak_warn();
    input_wait_idle(millis);

    uint8_t retry_thru = 0U;
    while (1)
    {
      input_event_t ev = input_poll(millis());
      if (ev.type == IN_BACK || (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
      {
        input_wait_idle(millis);
        return 0U;
      }
      if (ev.type == IN_NEXT || (ev.type == IN_SOFTKEY && ev.key_idx == 1U))
      {
        break; /* IGNORAR: continuar hacia Paso 2 */
      }
      if (ev.type == IN_CLICK || ev.type == IN_PREV || (ev.type == IN_SOFTKEY && ev.key_idx == 2U))
      {
        retry_thru = 1U;
        break;
      }
    }
    if (retry_thru == 0U)
    {
      break;
    }
  }

  /* Paso 2 (opcional): ISOLN (cargas 50 ohm / puertos separados) o SKIP */
  cal_s21_draw_step_screen(range_name, slot, 1U);
  input_wait_idle(millis);

  uint8_t do_isoln = 0U;
  while (1)
  {
    input_event_t ev = input_poll(millis());
    if (ev.type == IN_BACK || (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
    {
      input_wait_idle(millis);
      return 0U;
    }
    if (ev.type == IN_PREV || (ev.type == IN_SOFTKEY && ev.key_idx == 0U))
    {
      do_isoln = 0U; /* SKIP / OMITIR */
      break;
    }
    if (ev.type == IN_CLICK || (ev.type == IN_SOFTKEY && ev.key_idx == 2U))
    {
      do_isoln = 1U;
      break;
    }
  }

  if (do_isoln != 0U)
  {
    ili9341_draw_string(CAL_BAR_X, CAL_TXT_Y4, TR(STR_CAL_MEASURING), T->accent_text, T->bg, 1U);

    for (uint32_t i = 0U; i < SWEEP_POINTS; i++)
    {
      input_event_t ev = input_poll(millis());
      if (ev.type == IN_BACK || ev.type == IN_PREV ||
          (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
      {
        input_wait_idle(millis);
        return 0U;
      }

      uint32_t freq_hz = f_start + (uint32_t)(((uint64_t)(f_stop - f_start) * i) / (SWEEP_POINTS - 1U));
      (void)rf_rx_set_freq(freq_hz);
      delay_ms(rf_rx_recommended_settle_ms((i == 0U) ? 1U : 0U));

      rf_rx_s21_t s21;
      rf_rx_measure_s21(&s21, 4U);

      cal_cpx_t m = { s21.re, s21.im };
      cal_s21_stage_isoln(i, m);
      cal_update_progress(i, SWEEP_POINTS);
    }
    with_isoln = 1U;
  }

  uint8_t ok = cal_s21_compute_and_activate(slot, SWEEP_POINTS, with_isoln);
  if (ok)
  {
    ili9341_draw_string(CAL_BAR_X, CAL_SAVE_Y, TR(STR_CAL_SAVING), T->accent_text, T->bg, 1U);
    uint8_t saved = flash_store_save_s21(slot, f_start, f_stop, SWEEP_POINTS,
                                         cal_s21_get_flags(),
                                         cal_s21_get_et_table(),
                                         with_isoln ? cal_s21_get_ex_table() : 0);
    if (saved)
    {
      char msg[32];
      uint32_t mp = str_append(msg, 0U, sizeof(msg), TR(STR_CAL_S21_SAVED_PFX));
      if (mp + 2U < sizeof(msg))
      {
        msg[mp++] = (char)('0' + (slot % 10U));
        msg[mp++] = ')';
        msg[mp]   = '\0';
      }
      str_pad(msg, mp, 29U);
      ili9341_draw_string(CAL_BAR_X, CAL_SAVE_Y, msg, T->good, T->bg, 1U);
      delay_ms(900U);
    }
    else
    {
      ili9341_draw_string(CAL_BAR_X, CAL_SAVE_Y, TR(STR_CAL_FLASH_ERR), T->warn, T->bg, 1U);
      delay_ms(1200U);
    }
  }
  else
  {
    ili9341_draw_string(CAL_BAR_X, CAL_SAVE_Y, TR(STR_CAL_S21_ERR_THRU), T->warn, T->bg, 1U);
    delay_ms(1200U);
  }

  input_wait_idle(millis);
  return ok;
}

/* ==================== Bucle principal ==================== */

int main(void)
{
  /* Restaurar tabla de vectores a 0x08004000, silenciar USB del bootloader DFU y habilitar IRQ */
  nvic_vector_table_set(NVIC_VECTTAB_FLASH, APP_VECT_TAB_OFFSET);
  __DSB();
  __ISB();
  usb_vcp_quiesce();
  __enable_irq();

  /* Reloj a 120 MHz y SysTick a 1 kHz */
  system_clock_config();
  SysTick_Config(system_core_clock / 1000U);

  /* Inicializa perifericos y subsistemas */
  led_init();
  input_init();
  cal_osl_init();
  cal_s21_init();
  settings_init(); /* Carga Tema, Region UIT, Z0 y Botones L/R desde Flash 0x0803F000 */
  ili9341_init(delay_ms);
  touch_init();
  (void)rf_rx_init();
  rf_rx_set_gain(0U);

  /* Precalcula coordenadas X de SWR Chart */
  for (uint32_t i = 0U; i < SWEEP_POINTS; i++)
  {
    g_plot_x[i]   = (uint16_t)(PLOT_LEFT + (i * PLOT_WIDTH) / (SWEEP_POINTS - 1U));
    g_prev_y[i]   = (uint16_t)(PLOT_TOP + 2U);
    g_curr_y[i]   = (uint16_t)(PLOT_TOP + 2U);
    g_prev_sx[i]  = (uint16_t)SMITH_CX;
    g_prev_sy[i]  = (uint16_t)SMITH_CY;
    g_curr_sx[i]  = (uint16_t)SMITH_CX;
    g_curr_sy[i]  = (uint16_t)SMITH_CY;
    g_vswr[i]     = 10.0f;
    g_gamma[i].re = 1.0f;
    g_gamma[i].im = 0.0f;
  }

  /* Estado de aplicacion */
  uint8_t      band_idx       = bands_find_startup_band();
  uint8_t      cal_ok         = cal_osl_is_active_for_band(band_idx);
  uint8_t      op_mode        = MODE_BAND;
  uint32_t     target_hz      = bands_mode_target(band_idx, op_mode);

  app_screen_t screen         = SCR_MENU;
  app_screen_t band_ret_scr   = SCR_MENU;
  uint8_t      menu_sel       = MENU_ANTENNA_CHECK;
  uint8_t      bp_cat         = bands_category(band_idx);
  uint8_t      bp_sel_band    = band_idx;
  uint8_t      cal_sel        = 0U;

  uint8_t      hold_mode      = 0U;
  uint8_t      marker_manual  = 0U;
  uint32_t     manual_idx     = 0U;
  uint8_t      has_prev_trace = 0U;
  uint8_t      has_marker     = 0U;
  uint32_t     prev_mkr_idx   = 0U;
  uint16_t     prev_mkr_x     = 0U;
  uint16_t     prev_mkr_y     = 0U;
  uint32_t     sweep_idx      = 0U;

  input_set_drag_mode(0U);
  ui_menu_draw(menu_sel, band_idx, cal_ok);

  /* Inicializa USB CDC y protocolo V2 solo cuando reloj, SysTick, RF y LCD estan listos */
  protocol_v2_init();
  usb_vcp_init();

  uint32_t last_heartbeat_ms = millis();
  uint8_t  heartbeat_on      = 1U;
  uint8_t  usb_ui_shown      = 0U;

  while (1)
  {
    uint32_t now = millis();

    /* Maquina de estados binaria NanoVNA V2 sobre USB CDC (no bloqueante) */
    protocol_v2_step(now, delay_ms);

    /* Arbitraje pantalla / USB: pausa barrido y refresco local mientras el host controla RF */
    uint8_t usb_act = protocol_v2_is_usb_active();
    if (usb_act != 0U)
    {
      if (usb_ui_shown == 0U)
      {
        protocol_v2_draw_usb_screen();
        usb_ui_shown = 1U;
      }

      if ((uint32_t)(now - last_heartbeat_ms) >= 500U)
      {
        last_heartbeat_ms = now;
        heartbeat_on = (uint8_t)(!heartbeat_on);
        ui_dt_heartbeat(heartbeat_on);
        gpio_bits_toggle(LED_PORT, LED_PIN);
      }

      input_event_t uev = input_poll(now);
      if (uev.type == IN_PREV || uev.type == IN_NEXT ||
          uev.type == IN_CLICK || uev.type == IN_BACK)
      {
        protocol_v2_exit_usb_mode();
        usb_act = 0U;
      }
      else
      {
        continue;
      }
    }

    if (usb_ui_shown != 0U)
    {
      /* Restaura limpiamente la pantalla local activa al salir de USB_ACTIVE */
      usb_ui_shown = 0U;
      input_screen_lockout(millis(), SCREEN_LOCKOUT_MS);
      if (screen == SCR_MENU)
      {
        input_set_drag_mode(0U);
        input_set_softkey_count(4U);
        ui_menu_draw(menu_sel, band_idx, cal_ok);
      }
      else if (screen == SCR_BANDS)
      {
        input_set_drag_mode(0U);
        input_set_softkey_count(4U);
        ui_band_picker_draw(bp_cat, bp_sel_band, band_idx, cal_ok);
      }
      else if (screen == SCR_ANT_CHECK)
      {
        cal_ok         = (bands_load_cal_for_band(band_idx) >= 0) ? 1U : 0U;
        sweep_idx      = 0U;
        has_prev_trace = 0U;
        input_set_drag_mode(1U);
        input_set_softkey_count(4U);
        antenna_check_draw_static(band_idx, op_mode, target_hz, cal_ok, hold_mode);
      }
      else if (screen == SCR_SWR || screen == SCR_SMITH)
      {
        cal_ok         = (bands_load_cal_for_band(band_idx) >= 0) ? 1U : 0U;
        sweep_idx      = 0U;
        has_prev_trace = 0U;
        has_marker     = 0U;
        input_set_drag_mode(1U);
        input_set_softkey_count(4U);
        chart_draw_static(screen, band_idx, cal_ok, hold_mode, marker_manual);
      }
      else if (screen == SCR_CAL_SETUP)
      {
        input_set_drag_mode(0U);
        input_set_softkey_count(5U);
        ui_cal_setup_draw(cal_sel, band_idx, cal_ok);
      }
      else if (screen == SCR_TUNE)
      {
        tune_mode_enter(target_hz, millis());
      }
      else if (screen == SCR_CABLE)
      {
        cable_check_enter(millis());
      }
      else if (screen == SCR_COAX)
      {
        coax_test_enter(band_idx, millis());
      }
      else if (screen == SCR_SETTINGS)
      {
        input_set_drag_mode(0U);
        input_set_softkey_count(4U);
        settings_screen_enter(band_idx, cal_ok);
      }
      else if (screen == SCR_S21)
      {
        s21_view_enter(band_idx, millis());
      }
      continue;
    }

    /* Latido visual cada 500 ms en barra superior y LED interno */
    if ((uint32_t)(now - last_heartbeat_ms) >= 500U)
    {
      last_heartbeat_ms = now;
      heartbeat_on = (uint8_t)(!heartbeat_on);
      ui_dt_heartbeat(heartbeat_on);
      gpio_bits_toggle(LED_PORT, LED_PIN);
    }

    input_event_t ev = input_poll(now);

    /* ==================== 1. MENU PRINCIPAL ==================== */
    if (screen == SCR_MENU)
    {
      uint8_t open_now = 0U;

      if (ev.type == IN_PREV || (ev.type == IN_SOFTKEY && ev.key_idx == 0U))
      {
        do
        {
          menu_sel = (menu_sel == 0U) ? (uint8_t)(MENU_TOTAL_ITEMS - 1U) : (uint8_t)(menu_sel - 1U);
        } while (ui_menu_is_enabled(menu_sel) == 0U);
        ui_menu_draw(menu_sel, band_idx, cal_ok);
      }
      else if (ev.type == IN_NEXT || (ev.type == IN_SOFTKEY && ev.key_idx == 2U))
      {
        do
        {
          menu_sel = (uint8_t)((menu_sel + 1U) % MENU_TOTAL_ITEMS);
        } while (ui_menu_is_enabled(menu_sel) == 0U);
        ui_menu_draw(menu_sel, band_idx, cal_ok);
      }
      else if (ev.type == IN_SOFTKEY && ev.key_idx == 1U)
      {
        /* Abrir Selector de 24 Bandas */
        band_ret_scr = SCR_MENU;
        bp_cat       = bands_category(band_idx);
        bp_sel_band  = band_idx;
        screen       = SCR_BANDS;
        input_set_drag_mode(0U);
        input_screen_lockout(now, SCREEN_LOCKOUT_MS);
        ui_band_picker_draw(bp_cat, bp_sel_band, band_idx, cal_ok);
      }
      else if (ev.type == IN_CLICK || (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
      {
        open_now = 1U;
      }
      else if (ev.type == IN_TAP)
      {
        int8_t tile = ui_menu_hit_tile(ev.x, ev.y);
        if (tile >= 0 && ui_menu_is_enabled((uint8_t)tile) != 0U)
        {
          menu_sel = (uint8_t)tile;
          open_now = 1U;
        }
      }

      if (open_now)
      {
        input_screen_lockout(now, SCREEN_LOCKOUT_MS);
        hold_mode      = 0U;
        marker_manual  = 0U;
        has_prev_trace = 0U;
        has_marker     = 0U;
        sweep_idx      = 0U;

        if (menu_sel == MENU_ANTENNA_CHECK)
        {
          screen = SCR_ANT_CHECK;
          input_set_drag_mode(1U);
          antenna_check_draw_static(band_idx, op_mode, target_hz, cal_ok, hold_mode);
        }
        else if (menu_sel == MENU_SWR_CHART)
        {
          screen = SCR_SWR;
          input_set_drag_mode(1U);
          chart_draw_static(SCR_SWR, band_idx, cal_ok, hold_mode, marker_manual);
        }
        else if (menu_sel == MENU_SMITH_CHART)
        {
          screen = SCR_SMITH;
          input_set_drag_mode(1U);
          chart_draw_static(SCR_SMITH, band_idx, cal_ok, hold_mode, marker_manual);
        }
        else if (menu_sel == MENU_CALIBRATE)
        {
          screen  = SCR_CAL_SETUP;
          cal_sel = 0U;
          input_set_drag_mode(0U);
          input_set_softkey_count(5U);
          ui_cal_setup_draw(cal_sel, band_idx, cal_ok);
        }
        else if (menu_sel == MENU_TUNE_MODE)
        {
          screen = SCR_TUNE;
          tune_mode_enter(target_hz, now);
        }
        else if (menu_sel == MENU_CABLE_CHECK)
        {
          screen = SCR_CABLE;
          cable_check_enter(now);
        }
        else if (menu_sel == MENU_COAX_TEST)
        {
          screen = SCR_COAX;
          coax_test_enter(band_idx, now);
        }
        else if (menu_sel == MENU_SETTINGS)
        {
          screen = SCR_SETTINGS;
          input_set_drag_mode(0U);
          input_set_softkey_count(4U);
          settings_screen_enter(band_idx, cal_ok);
        }
        else if (menu_sel == MENU_S21_FILTER)
        {
          screen = SCR_S21;
          s21_view_enter(band_idx, now);
        }
      }
      continue;
    }

    /* ==================== 1B. 05 SINTONIA (TUNE MODE) ==================== */
    if (screen == SCR_TUNE)
    {
      if (tune_mode_handle(ev, now) == TUNE_ACT_EXIT_MENU)
      {
        screen = SCR_MENU;
        input_set_drag_mode(0U);
        input_set_softkey_count(4U);
        input_screen_lockout(now, SCREEN_LOCKOUT_MS);
        ui_menu_draw(menu_sel, band_idx, cal_ok);
        continue;
      }
      tune_mode_measure_step(now, delay_ms);
      continue;
    }

    /* ==================== 1C. 06 CABLE (CABLE CHECK) ==================== */
    if (screen == SCR_CABLE)
    {
      if (cable_check_handle(ev, now, delay_ms) == CABLE_ACT_EXIT_MENU)
      {
        screen = SCR_MENU;
        input_set_drag_mode(0U);
        input_set_softkey_count(4U);
        input_screen_lockout(now, SCREEN_LOCKOUT_MS);
        ui_menu_draw(menu_sel, band_idx, cal_ok);
      }
      continue;
    }

    /* ==================== 1D. 07 PRUEBA COAX (COAX TEST) ==================== */
    if (screen == SCR_COAX)
    {
      if (coax_test_handle(ev, band_idx, now, delay_ms) == COAX_ACT_EXIT_MENU)
      {
        screen = SCR_MENU;
        input_set_drag_mode(0U);
        input_set_softkey_count(4U);
        input_screen_lockout(now, SCREEN_LOCKOUT_MS);
        ui_menu_draw(menu_sel, band_idx, cal_ok);
      }
      continue;
    }

    /* ==================== 1E. 08 AJUSTES (SETTINGS) ==================== */
    if (screen == SCR_SETTINGS)
    {
      settings_act_t act = settings_screen_handle(ev, band_idx, cal_ok);
      if (act == SETTINGS_ACT_ITU_CHANGED)
      {
        uint32_t nf = bands_mode_target(band_idx, op_mode);
        if (nf == 0UL)
        {
          op_mode = MODE_BAND;
          nf      = bands_mode_target(band_idx, MODE_BAND);
        }
        target_hz = nf;
        cal_ok    = (bands_load_cal_for_band(band_idx) >= 0) ? 1U : 0U;
      }
      else if (act == SETTINGS_ACT_EXIT_MENU)
      {
        screen = SCR_MENU;
        input_set_drag_mode(0U);
        input_set_softkey_count(4U);
        input_screen_lockout(now, SCREEN_LOCKOUT_MS);
        ui_menu_draw(menu_sel, band_idx, cal_ok);
      }
      continue;
    }

    /* ==================== 1F. 09 TRANSMISION S21 / FILTER ==================== */
    if (screen == SCR_S21)
    {
      if (s21_view_handle(ev, band_idx, now) == S21_ACT_EXIT_MENU)
      {
        /* Restaura la tabla OSL de la banda activa si S21+SWR la uso temporalmente */
        cal_ok = (bands_load_cal_for_band(band_idx) >= 0) ? 1U : 0U;
        screen = SCR_MENU;
        input_set_drag_mode(0U);
        input_set_softkey_count(4U);
        input_screen_lockout(now, SCREEN_LOCKOUT_MS);
        ui_menu_draw(menu_sel, band_idx, cal_ok);
        continue;
      }
      s21_view_sweep_step(delay_ms);
      continue;
    }

    /* ==================== 2. SELECTOR DE 24 BANDAS ==================== */
    if (screen == SCR_BANDS)
    {
      uint8_t first_idx = 0U, cat_cnt = 0U;
      bands_cat_range(bp_cat, &first_idx, &cat_cnt);

      uint8_t apply_band = 0U;
      uint8_t cancel_bp  = 0U;

      if (ev.type == IN_BACK || ev.type == IN_HEADER_TAP)
      {
        cancel_bp = 1U;
      }
      else if (ev.type == IN_SOFTKEY && ev.key_idx == 0U)
      {
        bp_cat = (uint8_t)((bp_cat + 1U) % BAND_CAT_COUNT);
        bands_cat_range(bp_cat, &first_idx, &cat_cnt);
        bp_sel_band = first_idx;
        ui_band_picker_draw(bp_cat, bp_sel_band, band_idx, cal_ok);
      }
      else if (ev.type == IN_PREV || (ev.type == IN_SOFTKEY && ev.key_idx == 1U))
      {
        if (bp_sel_band <= first_idx) { bp_sel_band = (uint8_t)(first_idx + cat_cnt - 1U); }
        else                          { bp_sel_band--; }
        ui_band_picker_draw(bp_cat, bp_sel_band, band_idx, cal_ok);
      }
      else if (ev.type == IN_NEXT || (ev.type == IN_SOFTKEY && ev.key_idx == 2U))
      {
        if (bp_sel_band + 1U >= (uint8_t)(first_idx + cat_cnt)) { bp_sel_band = first_idx; }
        else                                                    { bp_sel_band++; }
        ui_band_picker_draw(bp_cat, bp_sel_band, band_idx, cal_ok);
      }
      else if (ev.type == IN_CLICK || (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
      {
        apply_band = 1U;
      }
      else if (ev.type == IN_TAP)
      {
        int8_t hit_c = ui_band_picker_hit_cat(ev.x, ev.y);
        if (hit_c >= 0)
        {
          bp_cat = (uint8_t)hit_c;
          bands_cat_range(bp_cat, &first_idx, &cat_cnt);
          bp_sel_band = first_idx;
          ui_band_picker_draw(bp_cat, bp_sel_band, band_idx, cal_ok);
        }
        else
        {
          int8_t hit_b = ui_band_picker_hit_band(bp_cat, ev.x, ev.y);
          if (hit_b >= 0)
          {
            bp_sel_band = (uint8_t)(first_idx + (uint8_t)hit_b);
            apply_band  = 1U;
          }
        }
      }

      if (apply_band)
      {
        band_idx       = bp_sel_band;
        cal_ok         = (bands_load_cal_for_band(band_idx) >= 0) ? 1U : 0U;
        op_mode        = MODE_BAND;
        target_hz      = bands_mode_target(band_idx, op_mode);
        hold_mode      = 0U;
        marker_manual  = 0U;
        has_prev_trace = 0U;
        has_marker     = 0U;
        sweep_idx      = 0U;
      }

      if (apply_band || cancel_bp)
      {
        screen = band_ret_scr;
        input_screen_lockout(now, SCREEN_LOCKOUT_MS);
        if (screen == SCR_MENU)
        {
          input_set_drag_mode(0U);
          ui_menu_draw(menu_sel, band_idx, cal_ok);
        }
        else if (screen == SCR_ANT_CHECK)
        {
          input_set_drag_mode(1U);
          antenna_check_draw_static(band_idx, op_mode, target_hz, cal_ok, hold_mode);
        }
        else
        {
          input_set_drag_mode(1U);
          chart_draw_static(screen, band_idx, cal_ok, hold_mode, marker_manual);
        }
      }
      continue;
    }

    /* ==================== 3. SELECTOR DE RANGO CALIBRATE (OSL + S21) ==================== */
    if (screen == SCR_CAL_SETUP)
    {
      const uint8_t total_rows = (uint8_t)(1U + BAND_CAL_PRESETS);
      uint8_t start_mode = 0U; /* 1 = OSL, 2 = S21 */

      if (ev.type == IN_BACK || (ev.type == IN_SOFTKEY && ev.key_idx == 4U))
      {
        screen = SCR_MENU;
        input_set_drag_mode(0U);
        input_set_softkey_count(4U);
        input_screen_lockout(now, SCREEN_LOCKOUT_MS);
        ui_menu_draw(menu_sel, band_idx, cal_ok);
        continue;
      }
      else if (ev.type == IN_PREV || (ev.type == IN_SOFTKEY && ev.key_idx == 0U))
      {
        cal_sel = (cal_sel == 0U) ? (uint8_t)(total_rows - 1U) : (uint8_t)(cal_sel - 1U);
        ui_cal_setup_draw(cal_sel, band_idx, cal_ok);
      }
      else if (ev.type == IN_NEXT || (ev.type == IN_SOFTKEY && ev.key_idx == 1U))
      {
        cal_sel = (uint8_t)((cal_sel + 1U) % total_rows);
        ui_cal_setup_draw(cal_sel, band_idx, cal_ok);
      }
      else if (ev.type == IN_CLICK || (ev.type == IN_SOFTKEY && ev.key_idx == 2U))
      {
        start_mode = 1U; /* OSL (identico a v1.0.0) */
      }
      else if (ev.type == IN_SOFTKEY && ev.key_idx == 3U)
      {
        start_mode = 2U; /* S21 (THRU / ISOLN) */
      }
      else if (ev.type == IN_TAP)
      {
        int8_t row = ui_cal_setup_hit_row(ev.x, ev.y);
        if (row >= 0 && row < (int8_t)total_rows)
        {
          if ((uint8_t)row == cal_sel)
          {
            start_mode = 1U; /* Segundo toque sobre la fila activa inicia OSL */
          }
          else
          {
            cal_sel = (uint8_t)row;
            ui_cal_setup_draw(cal_sel, band_idx, cal_ok);
          }
        }
      }

      if (start_mode != 0U)
      {
        const char *r_name;
        uint8_t     r_slot;
        uint32_t    r_lo;
        uint32_t    r_hi;

        if (cal_sel == 0U)
        {
          r_name = bands_name(band_idx);
          r_slot = bands_cal_slot_hint(band_idx);
          r_lo   = bands_sweep_lo(band_idx);
          r_hi   = bands_sweep_hi(band_idx);
        }
        else
        {
          const cal_preset_t *cp = bands_cal_preset((uint8_t)(cal_sel - 1U));
          r_name = cp->name;
          r_slot = cp->slot;
          r_lo   = cp->f_start;
          r_hi   = cp->f_stop;
        }

        if (start_mode == 1U)
        {
          (void)run_cal_osl_wizard(r_name, r_slot, r_lo, r_hi);
          cal_ok = (bands_load_cal_for_band(band_idx) >= 0) ? 1U : 0U;
        }
        else
        {
          (void)run_cal_s21_wizard(r_name, r_slot, r_lo, r_hi);
        }

        /* Regresa a SCR_CAL_SETUP conservando la ranura resaltada (al terminar o cancelar) */
        screen = SCR_CAL_SETUP;
        input_set_drag_mode(0U);
        input_set_softkey_count(5U);
        input_screen_lockout(millis(), SCREEN_LOCKOUT_MS);
        ui_cal_setup_draw(cal_sel, band_idx, cal_ok);
      }
      continue;
    }

    /* ==================== 4. EVENTOS COMUNES EN PANTALLAS DE BARRIDO ==================== */
    if (ev.type == IN_BACK || (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
    {
      /* Volver al Menu Principal desde Antenna Check, SWR Chart o Smith Chart */
      screen = SCR_MENU;
      input_set_drag_mode(0U);
      input_screen_lockout(now, SCREEN_LOCKOUT_MS);
      ui_menu_draw(menu_sel, band_idx, cal_ok);
      continue;
    }

    /* ---- 4A. Eventos especificos de ANTENNA CHECK ---- */
    if (screen == SCR_ANT_CHECK)
    {
      uint8_t target_changed = 0U;
      uint32_t bd_lo = bands_lo(band_idx);
      uint32_t bd_hi = bands_hi(band_idx);
      uint32_t nudge = (bd_hi - bd_lo) / 20UL;
      if (nudge < 5000UL) { nudge = 5000UL; }

      if (ev.type == IN_SOFTKEY && ev.key_idx == 1U)
      {
        band_ret_scr = SCR_ANT_CHECK;
        bp_cat       = bands_category(band_idx);
        bp_sel_band  = band_idx;
        screen       = SCR_BANDS;
        input_set_drag_mode(0U);
        input_screen_lockout(now, SCREEN_LOCKOUT_MS);
        ui_band_picker_draw(bp_cat, bp_sel_band, band_idx, cal_ok);
        continue;
      }
      else if (ev.type == IN_PREV || (ev.type == IN_SOFTKEY && ev.key_idx == 0U))
      {
        uint32_t delta = nudge * (uint32_t)ev.repeat;
        target_hz = (target_hz > bd_lo + delta) ? (target_hz - delta) : bd_lo;
        target_changed = 1U;
      }
      else if (ev.type == IN_NEXT || (ev.type == IN_SOFTKEY && ev.key_idx == 2U))
      {
        uint32_t delta = nudge * (uint32_t)ev.repeat;
        target_hz = (target_hz + delta < bd_hi) ? (target_hz + delta) : bd_hi;
        target_changed = 1U;
      }
      else if (ev.type == IN_CLICK ||
               (ev.type == IN_TAP && antenna_check_hit_mode_row(ev.x, ev.y)))
      {
        op_mode        = bands_mode_cycle(band_idx, op_mode, 1);
        target_hz      = bands_mode_target(band_idx, op_mode);
        target_changed = 1U;
      }
      else if (ev.type == IN_TAP)
      {
        uint32_t f_tap = 0UL;
        if (antenna_check_hit_graph(band_idx, ev.x, ev.y, &f_tap))
        {
          target_hz      = f_tap;
          target_changed = 1U;
        }
      }

      if (target_changed && has_prev_trace)
      {
        antenna_check_update(band_idx, op_mode, target_hz, g_vswr, g_gamma, SWEEP_POINTS, cal_ok);
      }
    }
    /* ---- 4B. Eventos especificos de SWR CHART / SMITH CHART ---- */
    else if (screen == SCR_SWR || screen == SCR_SMITH)
    {
      if (ev.type == IN_SOFTKEY && ev.key_idx == 0U)
      {
        /* Softkey BAND */
        band_ret_scr = screen;
        bp_cat       = bands_category(band_idx);
        bp_sel_band  = band_idx;
        screen       = SCR_BANDS;
        input_set_drag_mode(0U);
        input_screen_lockout(now, SCREEN_LOCKOUT_MS);
        ui_band_picker_draw(bp_cat, bp_sel_band, band_idx, cal_ok);
        continue;
      }
      else if (ev.type == IN_SOFTKEY && ev.key_idx == 1U)
      {
        /* Alternar SWR <-> SMITH conservando traza y marcador (incluso en PAUSA) */
        screen = (screen == SCR_SWR) ? SCR_SMITH : SCR_SWR;
        input_screen_lockout(now, SCREEN_LOCKOUT_MS);
        chart_draw_static(screen, band_idx, cal_ok, hold_mode, marker_manual);
        if (has_prev_trace)
        {
          chart_redraw_cached(screen, band_idx, marker_manual, hold_mode, manual_idx,
                              &prev_mkr_idx, &prev_mkr_x, &prev_mkr_y);
          has_marker = 1U;
        }
        else
        {
          has_marker = 0U;
        }
        sweep_idx = 0U;
        continue;
      }
      else if (ev.type == IN_CLICK || (ev.type == IN_SOFTKEY && ev.key_idx == 2U))
      {
        /* Alternar PAUSA / VIVO */
        hold_mode = (uint8_t)(!hold_mode);
        ui_dt_status_bar((screen == SCR_SMITH) ? TR(STR_HDR_SMITH_CHART) : TR(STR_HDR_SWR_CHART),
                         bands_name(band_idx), cal_ok, hold_mode);
        chart_draw_state_badge(hold_mode);
        ui_dt_soft_keys(TR(STR_SK_BAND), (screen == SCR_SMITH) ? " SWR " : "SMITH",
                        hold_mode ? TR(STR_SK_RUN) : TR(STR_SK_HOLD), TR(STR_SK_MENU), 3U);
      }
      else if (ev.type == IN_HEADER_TAP || (ev.type == IN_TAP && ev.y < CHART_BAR_BOTTOM))
      {
        /* Tocar encabezado o barra de lectura -> regresar a AUTO [MIN] */
        if (marker_manual != 0U)
        {
          marker_manual = 0U;
          if (has_marker)
          {
            chart_erase_marker(screen, has_prev_trace, prev_mkr_idx, prev_mkr_x, prev_mkr_y);
          }
          if (has_prev_trace)
          {
            uint32_t min_idx = find_min_vswr_index();
            chart_draw_marker(screen, band_idx, 0U, hold_mode, min_idx,
                              &prev_mkr_idx, &prev_mkr_x, &prev_mkr_y);
            has_marker = 1U;
          }
          else
          {
            has_marker = 0U;
          }
        }
      }
      else if (ev.type == IN_PREV || ev.type == IN_NEXT)
      {
        /* Botones LEFT / RIGHT mueven el marcador manual [MAN] punto por punto */
        uint32_t cur = marker_manual ? manual_idx : (has_prev_trace ? find_min_vswr_index() : 0U);
        uint32_t stp = (uint32_t)ev.repeat;
        if (ev.type == IN_PREV)
        {
          cur = (cur > stp) ? (cur - stp) : 0U;
        }
        else
        {
          cur = (cur + stp < SWEEP_POINTS) ? (cur + stp) : (SWEEP_POINTS - 1U);
        }
        marker_manual = 1U;
        manual_idx    = cur;
        if (has_marker)
        {
          chart_erase_marker(screen, has_prev_trace, prev_mkr_idx, prev_mkr_x, prev_mkr_y);
        }
        if (has_prev_trace || manual_idx < sweep_idx)
        {
          chart_draw_marker(screen, band_idx, 1U, hold_mode, manual_idx,
                            &prev_mkr_idx, &prev_mkr_x, &prev_mkr_y);
          has_marker = 1U;
        }
      }
      else if (ev.type == IN_TAP)
      {
        if (screen == SCR_SWR &&
            ev.y >= PLOT_TOP && ev.y <= PLOT_BOTTOM &&
            ev.x >= PLOT_LEFT && ev.x <= (PLOT_LEFT + PLOT_WIDTH))
        {
          uint32_t idx = ((uint32_t)(ev.x - PLOT_LEFT) * (SWEEP_POINTS - 1U) + (PLOT_WIDTH / 2U)) / PLOT_WIDTH;
          if (idx >= SWEEP_POINTS) { idx = SWEEP_POINTS - 1U; }
          if (marker_manual == 0U || idx != manual_idx)
          {
            marker_manual = 1U;
            manual_idx    = idx;
            if (has_marker)
            {
              chart_erase_marker(screen, has_prev_trace, prev_mkr_idx, prev_mkr_x, prev_mkr_y);
            }
            if (has_prev_trace || idx < sweep_idx)
            {
              chart_draw_marker(screen, band_idx, 1U, hold_mode, manual_idx,
                                &prev_mkr_idx, &prev_mkr_x, &prev_mkr_y);
              has_marker = 1U;
            }
          }
        }
        else if (screen == SCR_SMITH && smith_point_in_circle(ev.x, ev.y))
        {
          uint32_t valid_pts = has_prev_trace ? SWEEP_POINTS : sweep_idx;
          if (valid_pts > 0U)
          {
            uint32_t best_idx = 0U;
            int32_t  best_d2  = 0x7FFFFFFF;
            for (uint32_t k = 0U; k < valid_pts; k++)
            {
              int32_t dx = (int32_t)ev.x - (int32_t)g_curr_sx[k];
              int32_t dy = (int32_t)ev.y - (int32_t)g_curr_sy[k];
              int32_t d2 = dx * dx + dy * dy;
              if (d2 < best_d2) { best_d2 = d2; best_idx = k; }
            }
            if (marker_manual == 0U || best_idx != manual_idx)
            {
              marker_manual = 1U;
              manual_idx    = best_idx;
              if (has_marker)
              {
                chart_erase_marker(screen, has_prev_trace, prev_mkr_idx, prev_mkr_x, prev_mkr_y);
              }
              chart_draw_marker(screen, band_idx, 1U, hold_mode, manual_idx,
                                &prev_mkr_idx, &prev_mkr_x, &prev_mkr_y);
              has_marker = 1U;
            }
          }
        }
      }
    }

    if (hold_mode)
    {
      continue;
    }

    /* ==================== 5. BARRIDO RF (1 punto por iteracion) ==================== */
    uint32_t freq_hz = sweep_point_freq(band_idx, sweep_idx);
    (void)rf_rx_set_freq(freq_hz);
    delay_ms((sweep_idx == 0U && rf_rx_is_adf_active()) ? 10U : (rf_rx_is_adf_active() ? 4U : 2U));

    rf_rx_s11_t s11;
    rf_rx_measure_s11(&s11, 1U);

    cal_cpx_t m_raw = { s11.re, s11.im };
    cal_cpx_t gamma = cal_ok ? cal_osl_apply(sweep_idx, m_raw) : m_raw;

    float vswr = cal_gamma_to_vswr(gamma);
    g_gamma[sweep_idx]  = gamma;
    g_vswr[sweep_idx]   = vswr;
    g_curr_y[sweep_idx] = vswr_to_y(vswr);
    smith_gamma_to_xy(gamma, &g_curr_sx[sweep_idx], &g_curr_sy[sweep_idx]);

    /* En SWR / SMITH dibuja segmento a segmento sin parpadeo */
    if ((screen == SCR_SWR || screen == SCR_SMITH) && sweep_idx > 0U)
    {
      const dt_theme_t *T = theme_current();
      if (screen == SCR_SMITH)
      {
        if (has_prev_trace)
        {
          smith_erase_segment((int16_t)g_prev_sx[sweep_idx - 1U], (int16_t)g_prev_sy[sweep_idx - 1U],
                              (int16_t)g_prev_sx[sweep_idx],      (int16_t)g_prev_sy[sweep_idx]);
        }
        smith_draw_segment((int16_t)g_curr_sx[sweep_idx - 1U], (int16_t)g_curr_sy[sweep_idx - 1U],
                           (int16_t)g_curr_sx[sweep_idx],      (int16_t)g_curr_sy[sweep_idx],
                           T->trace_color);
      }
      else
      {
        if (has_prev_trace)
        {
          plot_erase_segment((int16_t)g_plot_x[sweep_idx - 1U], (int16_t)g_prev_y[sweep_idx - 1U],
                             (int16_t)g_plot_x[sweep_idx],      (int16_t)g_prev_y[sweep_idx]);
        }
        plot_draw_segment((int16_t)g_plot_x[sweep_idx - 1U], (int16_t)g_curr_y[sweep_idx - 1U],
                          (int16_t)g_plot_x[sweep_idx],      (int16_t)g_curr_y[sweep_idx],
                          T->trace_color);
      }
      g_prev_y[sweep_idx - 1U]  = g_curr_y[sweep_idx - 1U];
      g_prev_sx[sweep_idx - 1U] = g_curr_sx[sweep_idx - 1U];
      g_prev_sy[sweep_idx - 1U] = g_curr_sy[sweep_idx - 1U];
    }

    sweep_idx++;
    if (sweep_idx >= SWEEP_POINTS)
    {
      g_prev_y[SWEEP_POINTS - 1U]  = g_curr_y[SWEEP_POINTS - 1U];
      g_prev_sx[SWEEP_POINTS - 1U] = g_curr_sx[SWEEP_POINTS - 1U];
      g_prev_sy[SWEEP_POINTS - 1U] = g_curr_sy[SWEEP_POINTS - 1U];
      has_prev_trace = 1U;
      sweep_idx      = 0U;

      if (screen == SCR_ANT_CHECK)
      {
        antenna_check_update(band_idx, op_mode, target_hz, g_vswr, g_gamma, SWEEP_POINTS, cal_ok);
      }
      else if (screen == SCR_SWR || screen == SCR_SMITH)
      {
        if (has_marker)
        {
          chart_erase_marker(screen, 1U, prev_mkr_idx, prev_mkr_x, prev_mkr_y);
        }
        uint32_t target_idx = marker_manual ? manual_idx : find_min_vswr_index();
        chart_draw_marker(screen, band_idx, marker_manual, hold_mode, target_idx,
                          &prev_mkr_idx, &prev_mkr_x, &prev_mkr_y);
        has_marker = 1U;
      }
    }
  }
}
