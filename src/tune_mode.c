/**
  * @file     tune_mode.c
  * @brief    Implementacion de 05 Sintonia (medicion continua en una sola frecuencia,
  *           2 columnas + medidor analogico de ROE 1.0..3.0+ + 5 soft keys) y
  *           teclado numerico "INGRESAR FREC" operable por tactil y botones fisicos.
  */

#include "tune_mode.h"
#include "lang.h"
#include "themes.h"
#include "ui_menu.h"
#include "ili9341.h"
#include "rf_rx.h"
#include "si5351.h"
#include "adf4350.h"
#include "cal_osl.h"
#include "flash_store.h"
#include <math.h>
#include <string.h>

#define TUNE_FREQ_MIN_HZ    SI5351_FREQ_MIN_HZ    /* 50 kHz */
#define TUNE_FREQ_MAX_HZ    ADF4350_FREQ_MAX_HZ   /* 3000 MHz */
#define TUNE_STEP_COUNT     5U
#define TUNE_KP_MAX_LEN     10U

static const uint32_t g_tune_steps[TUNE_STEP_COUNT] = {
  100UL, 1000UL, 10000UL, 100000UL, 1000000UL
};

static const char *const g_tune_step_names[TUNE_STEP_COUNT] = {
  "100 Hz", "1 kHz", "10 kHz", "100 kHz", "1 MHz"
};

/* Estado de 05 Sintonia */
static uint32_t       g_tune_freq     = 14200000UL;
static uint8_t        g_tune_step_idx = 2U; /* 10 kHz por defecto */
static int8_t         g_tune_cal_slot = -1;
static cal_osl_term_t g_tune_term;
static uint8_t        g_tune_freq_dirty = 1U;
static uint32_t       g_tune_last_ms  = 0UL;
static float          g_tune_best_swr = 0.0f;
static uint8_t        g_tune_has_meas = 0U;

/* Estado diferencial del medidor analogico SWR (cero parpadeo en SAA2 y SAA2N) */
static uint8_t        g_mtr_init      = 0U;
static uint16_t       g_mtr_prev_w    = 0U;
static uint16_t       g_mtr_prev_col  = 0U;
static uint16_t       g_mtr_prev_bx   = 0U;
static uint8_t        g_prev_stars    = 0xFFU;

/* Estado del teclado numerico INGRESAR FREC */
static uint8_t        g_in_keypad     = 0U;
static char           g_kp_buf[TUNE_KP_MAX_LEN + 1U];
static const char    *g_kp_err        = 0;
static uint8_t        g_kp_sel        = 0U; /* 0..11 = rejilla, 12=ATRAS, 13=kHz, 14=MHz */

/* ==================== Helpers de formato ASCII puro ==================== */

static uint32_t t_app_str(char *dst, uint32_t pos, uint32_t cap, const char *s)
{
  while (*s != '\0' && pos + 1U < cap)
  {
    dst[pos++] = *s++;
  }
  dst[pos] = '\0';
  return pos;
}

static uint32_t t_app_uint(char *dst, uint32_t pos, uint32_t cap, uint32_t v)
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

static uint32_t t_app_fixed(char *dst, uint32_t pos, uint32_t cap, float v, uint8_t dec)
{
  if (v < 0.0f)
  {
    if (pos + 1U < cap) { dst[pos++] = '-'; }
    v = -v;
  }
  uint32_t scale = 1UL;
  for (uint8_t i = 0U; i < dec; i++) { scale *= 10UL; }
  uint32_t scaled = (uint32_t)(v * (float)scale + 0.5f);
  pos = t_app_uint(dst, pos, cap, scaled / scale);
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

static void t_pad(char *buf, uint32_t pos, uint32_t width)
{
  while (pos < width) { buf[pos++] = ' '; }
  buf[width] = '\0';
}

static uint8_t t_stars(float swr)
{
  if (!(swr < 3.005f)) { return 0U; }
  if (swr < 1.205f)    { return 5U; }
  if (swr < 1.505f)    { return 4U; }
  if (swr < 2.005f)    { return 3U; }
  if (swr < 2.505f)    { return 2U; }
  return 1U;
}

/* Formatea frecuencia con aritmetica entera exacta (sin perdida de precision float32):
   - < 1 MHz : en kHz con 1 decimal (resolucion 100 Hz, ej. "50.0 kHz", "455.5 kHz").
   - >= 1 MHz: en MHz con 3 decimales (1 kHz) o 4 decimales si PASO == 100 Hz o hay centenas de Hz. */
static void t_fmt_freq_full(char *buf, uint32_t cap, uint32_t hz)
{
  uint32_t p;

  if (hz < 1000000UL)
  {
    uint32_t khz10 = (hz + 50UL) / 100UL;
    p = t_app_uint(buf, 0U, cap, khz10 / 10UL);
    if (p + 2U < cap)
    {
      buf[p++] = '.';
      buf[p++] = (char)('0' + (khz10 % 10UL));
      buf[p]   = '\0';
    }
    p = t_app_str(buf, p, cap, " kHz");
    t_pad(buf, p, 22U);
    return;
  }

  uint8_t dec = (g_tune_step_idx == 0U || (hz % 1000UL) != 0UL) ? 4U : 3U;
  uint32_t div = (dec == 4U) ? 100UL : 1000UL;
  uint32_t units = (hz + (div / 2UL)) / div;
  uint32_t scale = (dec == 4U) ? 10000UL : 1000UL;
  uint32_t mhz   = units / scale;
  uint32_t frac  = units % scale;

  p = t_app_uint(buf, 0U, cap, mhz);
  if (p + 1U < cap) { buf[p++] = '.'; }
  for (uint32_t d = scale / 10UL; d > 0UL && p + 1U < cap; d /= 10UL)
  {
    buf[p++] = (char)('0' + ((frac / d) % 10UL));
  }
  buf[p] = '\0';
  p = t_app_str(buf, p, cap, " MHz");
  t_pad(buf, p, 22U);
}

/* ==================== Geometria de Sintonia (320x240 / 480x320) ==================== */

#ifdef TARGET_SAA2N
#define TN_BODY_Y       DT_STATUS_H
#define TN_BODY_H       192U
#define TN_LEFT_W       200U
#define TN_RIGHT_X      210U
#define TN_ROW_H        32U
#define TN_ROW_LBL_OFF  4U
#define TN_ROW_VAL_OFF  17U
#define TN_SWR_X        14U
#define TN_SWR_LBL_Y    30U
#define TN_SWR_VAL_Y    48U
#define TN_VERD_Y       86U
#define TN_STAR_Y       116U
#define TN_STAR_W       24U
#define TN_STAR_H       14U
#define TN_STAR_STEP    30U
#define TN_RULE_Y       146U
#define TN_BEST_Y       158U
#define TN_HINT_Y       180U
#define TN_SEP_Y        216U
#define TN_MTTL_Y       222U
#define TN_MHINT_X      250U
#define TN_METER_X      12U
#define TN_METER_Y      238U
#define TN_METER_W      456U
#define TN_METER_H      24U
#define TN_MTICK_Y      269U
#else
#define TN_BODY_Y       20U
#define TN_BODY_H       144U
#define TN_LEFT_W       132U
#define TN_RIGHT_X      138U
#define TN_ROW_H        24U
#define TN_ROW_LBL_OFF  2U
#define TN_ROW_VAL_OFF  12U
#define TN_SWR_X        10U
#define TN_SWR_LBL_Y    24U
#define TN_SWR_VAL_Y    38U
#define TN_VERD_Y       68U
#define TN_STAR_Y       92U
#define TN_STAR_W       14U
#define TN_STAR_H       12U
#define TN_STAR_STEP    20U
#define TN_RULE_Y       112U
#define TN_BEST_Y       120U
#define TN_HINT_Y       136U
#define TN_SEP_Y        164U
#define TN_MTTL_Y       167U
#define TN_MHINT_X      160U
#define TN_METER_X      8U
#define TN_METER_Y      178U
#define TN_METER_W      304U
#define TN_METER_H      18U
#define TN_MTICK_Y      202U
#endif

static uint16_t tune_meter_x(float swr)
{
  float v;
  if (swr <= 1.0f)      { v = 0.0f; }
  else if (swr >= 3.0f) { v = 1.0f; }
  else                  { v = ((swr - 1.0f) / (swr + 1.0f)) * 2.0f; } /* 3:1 -> 1.0 */
  return (uint16_t)(TN_METER_X + (uint16_t)(v * (float)(TN_METER_W - 1U) + 0.5f));
}

static void tune_meter_reset_cache(void)
{
  g_mtr_init     = 0U;
  g_mtr_prev_w   = 0U;
  g_mtr_prev_col = 0U;
  g_mtr_prev_bx  = 0U;
  g_prev_stars   = 0xFFU;
}

static void tune_refresh_cal_slot(void)
{
  g_tune_cal_slot   = flash_store_get_term_at_freq(g_tune_freq, &g_tune_term);
  g_tune_freq_dirty = 1U;
  g_tune_best_swr   = 0.0f;
  g_tune_has_meas   = 0U;
}

static void tune_draw_freq_and_step(void)
{
  const dt_theme_t *T = theme_current();
  char buf[26];

  t_fmt_freq_full(buf, sizeof(buf), g_tune_freq);
  ili9341_draw_string(TN_RIGHT_X, (uint16_t)(TN_BODY_Y + TN_ROW_VAL_OFF), buf, T->accent_text, T->bg, 1U);

  uint32_t p = t_app_str(buf, 0U, sizeof(buf), g_tune_step_names[g_tune_step_idx]);
  t_pad(buf, p, 22U);
  ili9341_draw_string(TN_RIGHT_X, (uint16_t)(TN_BODY_Y + TN_ROW_H + TN_ROW_VAL_OFF), buf, T->strong, T->bg, 1U);
}

static void tune_draw_static(void)
{
  const dt_theme_t *T = theme_current();
  uint8_t cal_ok = (g_tune_cal_slot >= 0) ? 1U : 0U;
  char slot_lbl[8] = "R0";
  const char *hdr_right = (cal_ok != 0U) ? slot_lbl : "CW";
  if (cal_ok != 0U)
  {
    slot_lbl[1] = (char)('0' + (uint8_t)g_tune_cal_slot);
  }

  tune_meter_reset_cache();
  ili9341_fill_screen(T->bg);
  ui_dt_status_bar(TR(STR_HDR_TUNE), hdr_right, cal_ok, 0U);

  /* Mitad izquierda */
  ili9341_fill_rect(0U, TN_BODY_Y, TN_LEFT_W, TN_BODY_H, T->panel);
  ili9341_fill_rect(0U, TN_BODY_Y, 4U, TN_BODY_H, T->accent);
  ili9341_fill_rect(TN_LEFT_W, TN_BODY_Y, 1U, TN_BODY_H, T->border);

  ili9341_draw_string(TN_SWR_X, TN_SWR_LBL_Y, "SWR",    T->muted, T->panel, 1U);
  ili9341_draw_string(TN_SWR_X, TN_SWR_VAL_Y, "----",   T->muted, T->panel, 3U);
  ili9341_draw_string(TN_SWR_X, TN_VERD_Y,    "      ", T->muted, T->panel, 2U);
  for (uint8_t s = 0U; s < 5U; s++)
  {
    ili9341_fill_rect((uint16_t)(TN_SWR_X + s * TN_STAR_STEP), TN_STAR_Y,
                      TN_STAR_W, TN_STAR_H, T->border);
  }
  ili9341_fill_rect(8U, TN_RULE_Y, (uint16_t)(TN_LEFT_W - 16U), 1U, T->rule);
  ili9341_draw_string(TN_SWR_X, TN_BEST_Y, TR(STR_TUNE_BEST_EMPTY), T->muted, T->panel, 1U);
  ili9341_draw_string(TN_SWR_X, TN_HINT_Y, cal_ok ? TR(STR_TUNE_TAP_RESET) : TR(STR_TUNE_NO_CAL_HERE),
                      cal_ok ? T->muted : T->warn, T->panel, 1U);

  /* Mitad derecha: 6 filas */
  const char *labels[6] = {
    TR(STR_TUNE_LBL_FREQ),
    TR(STR_TUNE_LBL_STEP),
    "Z (R +/- jX)",
    TR(STR_TUNE_LBL_LC),
    TR(STR_TUNE_LBL_RL),
    TR(STR_TUNE_LBL_ZPQ)
  };

  for (uint8_t r = 0U; r < 6U; r++)
  {
    uint16_t ry = (uint16_t)(TN_BODY_Y + r * TN_ROW_H);
    ili9341_draw_string(TN_RIGHT_X, (uint16_t)(ry + TN_ROW_LBL_OFF), labels[r], T->muted, T->bg, 1U);
    ili9341_fill_rect((uint16_t)(TN_LEFT_W + 1U), (uint16_t)(ry + TN_ROW_H - 1U),
                      (uint16_t)(LCD_WIDTH - TN_LEFT_W - 1U), 1U, T->rule);
  }
  /* Resalta sutilmente la fila FREC para indicar que es tocable */
  ili9341_draw_rect((uint16_t)(TN_LEFT_W + 2U), (uint16_t)(TN_BODY_Y + 1U),
                    (uint16_t)(LCD_WIDTH - TN_LEFT_W - 4U), (uint16_t)(TN_ROW_H - 2U), T->accent);
  tune_draw_freq_and_step();

  for (uint8_t r = 2U; r < 6U; r++)
  {
    uint16_t vy = (uint16_t)(TN_BODY_Y + r * TN_ROW_H + TN_ROW_VAL_OFF);
    ili9341_draw_string(TN_RIGHT_X, vy, "-                     ", T->muted, T->bg, 1U);
  }

  /* Franja inferior: Medidor analogico de ROE (marco y marcas dibujados una sola vez) */
  ili9341_fill_rect(0U, TN_SEP_Y, LCD_WIDTH, 1U, T->border);
  ili9341_draw_string(TN_METER_X, TN_MTTL_Y, TR(STR_TUNE_METER_TTL),  T->muted, T->bg, 1U);
  ili9341_draw_string(TN_MHINT_X, TN_MTTL_Y, TR(STR_TUNE_METER_HINT), T->muted, T->bg, 1U);
  ili9341_fill_rect(TN_METER_X, TN_METER_Y, TN_METER_W, TN_METER_H, T->panel);
  ili9341_draw_rect(TN_METER_X, TN_METER_Y, TN_METER_W, TN_METER_H, T->border);

  static const float ticks[4] = { 1.0f, 1.5f, 2.0f, 3.0f };
  static const char *const tlbl[4] = { "1.0", "1.5", "2.0", "3+" };
  for (uint8_t i = 0U; i < 4U; i++)
  {
    uint16_t tx = tune_meter_x(ticks[i]);
    ili9341_fill_rect(tx, (uint16_t)(TN_METER_Y + TN_METER_H), 1U, 4U, T->muted);
    uint16_t lx = (i == 0U) ? tx : ((i == 3U) ? (uint16_t)(tx - 16U) : (uint16_t)(tx - 12U));
    ili9341_draw_string(lx, TN_MTICK_Y, tlbl[i], T->muted, T->bg, 1U);
  }

  /* 5 soft keys */
  input_set_softkey_count(5U);
  ui_dt_soft_keys5(TR(STR_SK_STEP), "  -  ", "  +  ", TR(STR_SK_FREQ), TR(STR_SK_MENU), 4U);
}

/* Actualizacion diferencial (delta) del medidor SWR: cero borrado completo y cero parpadeo */
static void tune_update_meter_delta(uint8_t is_open, float swr)
{
  const dt_theme_t *T = theme_current();
  const uint16_t ix = (uint16_t)(TN_METER_X + 1U);
  const uint16_t iy = (uint16_t)(TN_METER_Y + 1U);
  const uint16_t iw = (uint16_t)(TN_METER_W - 2U);
  const uint16_t ih = (uint16_t)(TN_METER_H - 2U);

  uint16_t new_w   = 0U;
  uint16_t new_col = T->panel;
  uint16_t new_bx  = 0U;

  if (!is_open)
  {
    uint16_t xe = tune_meter_x(swr);
    if (xe > ix)
    {
      new_w = (uint16_t)(xe - TN_METER_X);
      if (new_w > iw) { new_w = iw; }
      new_col = (swr <= 1.5f) ? T->good : ((swr <= 2.0f) ? T->strong : T->warn);
    }

    if (g_tune_best_swr > 0.0f && g_tune_best_swr < 9.95f)
    {
      uint16_t bx = tune_meter_x(g_tune_best_swr);
      if (bx < ix)                       { bx = ix; }
      if (bx > (uint16_t)(ix + iw - 2U)) { bx = (uint16_t)(ix + iw - 2U); }
      new_bx = bx;
    }
  }

  /* 1. Borra la marca anterior de mejor SWR solo si cambio de posicion o desaparecio */
  if (g_mtr_init != 0U && g_mtr_prev_bx != 0U && g_mtr_prev_bx != new_bx)
  {
    ili9341_fill_rect(g_mtr_prev_bx, (uint16_t)(TN_METER_Y - 3U), 2U, 2U, T->bg);
    for (uint16_t k = 0U; k < 2U; k++)
    {
      uint16_t px = (uint16_t)(g_mtr_prev_bx + k);
      uint16_t c  = (px < (uint16_t)(ix + new_w)) ? new_col : T->panel;
      ili9341_fill_rect(px, iy, 1U, ih, c);
    }
  }

  /* 2. Actualizacion delta de la barra rellena sin borrar primero a negro */
  uint16_t dirty_lo = 0xFFFFU;
  uint16_t dirty_hi = 0U;

  if (g_mtr_init == 0U || (new_w > 0U && g_mtr_prev_w > 0U && new_col != g_mtr_prev_col))
  {
    if (new_w > 0U)
    {
      ili9341_fill_rect(ix, iy, new_w, ih, new_col);
    }
    if (new_w < g_mtr_prev_w)
    {
      ili9341_fill_rect((uint16_t)(ix + new_w), iy, (uint16_t)(g_mtr_prev_w - new_w), ih, T->panel);
    }
    uint16_t max_w = (new_w > g_mtr_prev_w) ? new_w : g_mtr_prev_w;
    if (max_w > 0U)
    {
      dirty_lo = ix;
      dirty_hi = (uint16_t)(ix + max_w);
    }
  }
  else if (new_w > g_mtr_prev_w)
  {
    ili9341_fill_rect((uint16_t)(ix + g_mtr_prev_w), iy, (uint16_t)(new_w - g_mtr_prev_w), ih, new_col);
    dirty_lo = (uint16_t)(ix + g_mtr_prev_w);
    dirty_hi = (uint16_t)(ix + new_w);
  }
  else if (new_w < g_mtr_prev_w)
  {
    ili9341_fill_rect((uint16_t)(ix + new_w), iy, (uint16_t)(g_mtr_prev_w - new_w), ih, T->panel);
    dirty_lo = (uint16_t)(ix + new_w);
    dirty_hi = (uint16_t)(ix + g_mtr_prev_w);
  }

  /* 3. Dibuja o restaura la marca blanca de mejor SWR solo si se movio o fue pisada */
  if (new_bx != 0U)
  {
    uint8_t moved = (g_mtr_init == 0U || new_bx != g_mtr_prev_bx) ? 1U : 0U;
    uint8_t hit   = (dirty_hi > dirty_lo &&
                     (uint16_t)(new_bx + 2U) > dirty_lo && new_bx < dirty_hi) ? 1U : 0U;
    if (moved || hit)
    {
      ili9341_fill_rect(new_bx, iy, 2U, ih, T->strong);
    }
    if (moved)
    {
      ili9341_fill_rect(new_bx, (uint16_t)(TN_METER_Y - 3U), 2U, 2U, T->strong);
    }
  }

  g_mtr_prev_w   = new_w;
  g_mtr_prev_col = new_col;
  g_mtr_prev_bx  = new_bx;
  g_mtr_init     = 1U;
}

static void tune_draw_live_values(float swr, cal_imp_t z)
{
  const dt_theme_t *T = theme_current();
  char buf[26];
  uint32_t p;

  uint8_t is_open = (z.is_open != 0U || swr >= 9.95f) ? 1U : 0U;
  uint8_t st      = is_open ? 0U : t_stars(swr);

  /* 1. Mitad izquierda: SWR grande, veredicto, 5 estrellas, mejor SWR */
  if (is_open)
  {
    ili9341_draw_string(TN_SWR_X, TN_SWR_VAL_Y, "----",               T->warn, T->panel, 3U);
    ili9341_draw_string(TN_SWR_X, TN_VERD_Y,    TR(STR_TUNE_OPEN_2X), T->warn, T->panel, 2U);
  }
  else
  {
    p = t_app_fixed(buf, 0U, sizeof(buf), swr, 2U);
    t_pad(buf, p, 4U);
    ili9341_draw_string(TN_SWR_X, TN_SWR_VAL_Y, buf, T->strong, T->panel, 3U);

    const char *tag;
    uint16_t    tc;
    if (swr <= 1.5f)      { tag = TR(STR_TUNE_GOOD_2X); tc = T->good; }
    else if (swr <= 2.0f) { tag = TR(STR_TUNE_OK_2X);   tc = T->text; }
    else                  { tag = TR(STR_TUNE_HIGH_2X); tc = T->warn; }
    ili9341_draw_string(TN_SWR_X, TN_VERD_Y, tag, tc, T->panel, 2U);
  }

  if (st != g_prev_stars)
  {
    for (uint8_t s = 0U; s < 5U; s++)
    {
      ili9341_fill_rect((uint16_t)(TN_SWR_X + s * TN_STAR_STEP), TN_STAR_Y,
                        TN_STAR_W, TN_STAR_H, (s < st) ? T->accent : T->border);
    }
    g_prev_stars = st;
  }

  if (g_tune_best_swr > 0.0f && g_tune_best_swr < 9.95f)
  {
    p = t_app_str(buf, 0U, sizeof(buf), TR(STR_TUNE_BEST_PFX));
    p = t_app_fixed(buf, p, sizeof(buf), g_tune_best_swr, 2U);
    t_pad(buf, p, 14U);
    ili9341_draw_string(TN_SWR_X, TN_BEST_Y, buf, T->good, T->panel, 1U);
  }
  else
  {
    ili9341_draw_string(TN_SWR_X, TN_BEST_Y, TR(STR_TUNE_BEST_EMPTY), T->muted, T->panel, 1U);
  }

  /* 2. Mitad derecha: Z, L/C SERIE, PERD. RET., |Z| FASE Q */
  const uint16_t y_z   = (uint16_t)(TN_BODY_Y + 2U * TN_ROW_H + TN_ROW_VAL_OFF);
  const uint16_t y_lc  = (uint16_t)(TN_BODY_Y + 3U * TN_ROW_H + TN_ROW_VAL_OFF);
  const uint16_t y_rl  = (uint16_t)(TN_BODY_Y + 4U * TN_ROW_H + TN_ROW_VAL_OFF);
  const uint16_t y_zpq = (uint16_t)(TN_BODY_Y + 5U * TN_ROW_H + TN_ROW_VAL_OFF);

  if (is_open)
  {
    ili9341_draw_string(TN_RIGHT_X, y_z,   TR(STR_TUNE_OPEN_NOLOAD), T->warn,  T->bg, 1U);
    ili9341_draw_string(TN_RIGHT_X, y_lc,  "-                     ", T->muted, T->bg, 1U);
    ili9341_draw_string(TN_RIGHT_X, y_rl,  "0.0 dB                ", T->warn,  T->bg, 1U);
    ili9341_draw_string(TN_RIGHT_X, y_zpq, "-                     ", T->muted, T->bg, 1U);
  }
  else
  {
    /* Z = R +/- jX Ohm */
    p = t_app_fixed(buf, 0U, sizeof(buf), z.r, (z.r < 99.95f) ? 1U : 0U);
    p = t_app_str(buf, p, sizeof(buf), (z.x >= 0.0f) ? " +j" : " -j");
    float ax = (z.x >= 0.0f) ? z.x : -z.x;
    p = t_app_fixed(buf, p, sizeof(buf), ax, (ax < 99.95f) ? 1U : 0U);
    p = t_app_str(buf, p, sizeof(buf), " Ohm");
    t_pad(buf, p, 22U);
    ili9341_draw_string(TN_RIGHT_X, y_z, buf, T->text, T->bg, 1U);

    /* L/C SERIE (exacto de dt_screens.c) */
    float w = 6.2831853f * (float)g_tune_freq;
    if (ax < 0.5f)
    {
      p = t_app_str(buf, 0U, sizeof(buf), TR(STR_TUNE_RESONANT));
    }
    else if (z.x > 0.0f)
    {
      float l_nh = (z.x / w) * 1e9f;
      p = t_app_str(buf, 0U, sizeof(buf), "L ");
      if (l_nh >= 1000.0f)
      {
        p = t_app_fixed(buf, p, sizeof(buf), l_nh * 1e-3f, 2U);
        p = t_app_str(buf, p, sizeof(buf), " uH");
      }
      else
      {
        p = t_app_fixed(buf, p, sizeof(buf), l_nh, (l_nh < 10.0f) ? 1U : 0U);
        p = t_app_str(buf, p, sizeof(buf), " nH");
      }
    }
    else
    {
      float c_pf = 1e12f / (w * ax);
      p = t_app_str(buf, 0U, sizeof(buf), "C ");
      if (c_pf >= 1000.0f)
      {
        p = t_app_fixed(buf, p, sizeof(buf), c_pf * 1e-3f, 2U);
        p = t_app_str(buf, p, sizeof(buf), " nF");
      }
      else
      {
        p = t_app_fixed(buf, p, sizeof(buf), c_pf, (c_pf < 10.0f) ? 1U : 0U);
        p = t_app_str(buf, p, sizeof(buf), " pF");
      }
    }
    t_pad(buf, p, 22U);
    ili9341_draw_string(TN_RIGHT_X, y_lc, buf, T->text, T->bg, 1U);

    /* PERD. RET. (RL dB = -20*log10(|Gamma_ref|)) */
    float g_mag = (swr - 1.0f) / (swr + 1.0f);
    if (g_mag > 0.0001f)
    {
      float rl = -20.0f * log10f(g_mag);
      p = t_app_fixed(buf, 0U, sizeof(buf), rl, 1U);
      p = t_app_str(buf, p, sizeof(buf), " dB");
    }
    else
    {
      p = t_app_str(buf, 0U, sizeof(buf), "> 80 dB");
    }
    t_pad(buf, p, 22U);
    ili9341_draw_string(TN_RIGHT_X, y_rl, buf, T->text, T->bg, 1U);

    /* |Z| FASE Q */
    float zmag  = sqrtf(z.r * z.r + z.x * z.x);
    float phase = atan2f(z.x, z.r) * 57.29578f;
    float qval  = (z.r > 0.01f) ? (ax / z.r) : 999.0f;
    if (qval > 999.0f) { qval = 999.0f; }

    p = t_app_fixed(buf, 0U, sizeof(buf), zmag, (zmag < 100.0f) ? 1U : 0U);
    p = t_app_str(buf, p, sizeof(buf), "R ");
    if (phase >= 0.0f) { p = t_app_str(buf, p, sizeof(buf), "+"); }
    p = t_app_fixed(buf, p, sizeof(buf), phase, 0U);
    p = t_app_str(buf, p, sizeof(buf), "deg Q");
    p = t_app_fixed(buf, p, sizeof(buf), qval, (qval < 10.0f) ? 2U : 1U);
    t_pad(buf, p, 22U);
    ili9341_draw_string(TN_RIGHT_X, y_zpq, buf, T->text, T->bg, 1U);
  }

  /* 3. Medidor analogico diferencial de ROE (sin parpadeo) */
  tune_update_meter_delta(is_open, swr);
}

/* ==================== Teclado numerico INGRESAR FREC ==================== */

#ifdef TARGET_SAA2N
#define KP_BOX_X      12U
#define KP_BOX_Y      28U
#define KP_BOX_W      456U
#define KP_BOX_H      48U
#define KP_TXT_X      24U
#define KP_TXT_Y      34U
#define KP_HINT_Y     60U
#define KP_GRID_X     10U
#define KP_GRID_Y     82U
#define KP_KEY_W      110U
#define KP_KEY_H      62U
#define KP_GAP_X      6U
#define KP_GAP_Y      6U
#else
#define KP_BOX_X      8U
#define KP_BOX_Y      23U
#define KP_BOX_W      304U
#define KP_BOX_H      38U
#define KP_TXT_X      16U
#define KP_TXT_Y      28U
#define KP_HINT_Y     49U
#define KP_GRID_X     4U
#define KP_GRID_Y     65U
#define KP_KEY_W      76U
#define KP_KEY_H      44U
#define KP_GAP_X      2U
#define KP_GAP_Y      4U
#endif

static const char g_kp_chars[12] = {
  '1', '2', '3', '<',
  '4', '5', '6', '.',
  '7', '8', '9', '0'
};

static const char *const g_kp_labels[12] = {
  "1", "2", "3", "<-",
  "4", "5", "6", ".",
  "7", "8", "9", "0"
};

static void kp_draw(void)
{
  const dt_theme_t *T = theme_current();
  uint8_t cal_ok = (g_tune_cal_slot >= 0) ? 1U : 0U;

  tune_meter_reset_cache();
  ili9341_fill_screen(T->bg);
  ui_dt_status_bar(TR(STR_HDR_ENTER_FREQ), TR(STR_TUNE_SHORT_TAG), cal_ok, 0U);

  /* Caja de texto */
  ili9341_fill_rect(KP_BOX_X, KP_BOX_Y, KP_BOX_W, KP_BOX_H, T->panel);
  ili9341_draw_rect(KP_BOX_X, KP_BOX_Y, KP_BOX_W, KP_BOX_H,
                    (g_kp_err != 0) ? T->warn : T->accent);

  char disp[TUNE_KP_MAX_LEN + 3U];
  uint32_t p = t_app_str(disp, 0U, sizeof(disp), g_kp_buf);
  p = t_app_str(disp, p, sizeof(disp), "_");
  ili9341_draw_string(KP_TXT_X, KP_TXT_Y, disp, T->strong, T->panel, 2U);

  if (g_kp_err != 0)
  {
    ili9341_draw_string(KP_TXT_X, KP_HINT_Y, g_kp_err, T->warn, T->panel, 1U);
  }
  else
  {
    ili9341_draw_string(KP_TXT_X, KP_HINT_Y, TR(STR_KP_RANGE_HINT), T->muted, T->panel, 1U);
  }

  /* Cuadricula 4x3 de teclas grandes */
  for (uint8_t i = 0U; i < 12U; i++)
  {
    uint8_t  col    = (uint8_t)(i % 4U);
    uint8_t  row    = (uint8_t)(i / 4U);
    uint16_t kx     = (uint16_t)(KP_GRID_X + col * (KP_KEY_W + KP_GAP_X));
    uint16_t ky     = (uint16_t)(KP_GRID_Y + row * (KP_KEY_H + KP_GAP_Y));
    uint8_t  is_sel = (g_kp_sel == i) ? 1U : 0U;
    uint16_t bg     = is_sel ? T->accent    : T->panel;
    uint16_t fg     = is_sel ? T->on_accent : ((g_kp_chars[i] == '<') ? T->warn : T->strong);

    ili9341_fill_rect(kx, ky, KP_KEY_W, KP_KEY_H, bg);
    if (!is_sel)
    {
      ili9341_draw_rect(kx, ky, KP_KEY_W, KP_KEY_H, T->border);
    }

    uint16_t len = (uint16_t)strlen(g_kp_labels[i]);
    uint16_t tw  = (uint16_t)(len * 16U);
    uint16_t tx  = (uint16_t)(kx + (KP_KEY_W - tw) / 2U);
    uint16_t ty  = (uint16_t)(ky + (KP_KEY_H - 16U) / 2U);
    ili9341_draw_string(tx, ty, g_kp_labels[i], fg, bg, 2U);
  }

  /* 4 soft keys: ATRAS, BORR., kHz, MHz (resaltando si cursor esta en 12..14) */
  uint8_t acc = 3U;
  if (g_kp_sel == 12U)      { acc = 0U; }
  else if (g_kp_sel == 13U) { acc = 2U; }
  else if (g_kp_sel == 14U) { acc = 3U; }

  input_set_softkey_count(4U);
  ui_dt_soft_keys(TR(STR_SK_BACK), TR(STR_SK_CLR), " kHz ", " MHz ", acc);
}

static uint32_t kp_parse_hz(uint32_t unit_hz)
{
  uint64_t whole = 0ULL;
  uint64_t frac  = 0ULL;
  uint64_t div   = 1ULL;
  uint8_t  point = 0U;
  uint8_t  digs  = 0U;

  for (const char *s = g_kp_buf; *s != '\0'; s++)
  {
    if (*s == '.')
    {
      point = 1U;
      continue;
    }
    digs = 1U;
    if (point == 0U)
    {
      whole = whole * 10ULL + (uint64_t)(*s - '0');
    }
    else if (div < 1000000ULL)
    {
      frac = frac * 10ULL + (uint64_t)(*s - '0');
      div *= 10ULL;
    }
    if (whole > 100000000ULL)
    {
      return 0UL;
    }
  }

  if (digs == 0U)
  {
    return 0UL;
  }
  uint64_t hz = whole * (uint64_t)unit_hz + (frac * (uint64_t)unit_hz) / div;
  if (hz > 0xFFFFFFFFULL)
  {
    return 0UL;
  }
  return (uint32_t)hz;
}

static void kp_press_char(char c)
{
  size_t n = strlen(g_kp_buf);
  g_kp_err = 0;

  if (c == '<')
  {
    if (n > 0U)
    {
      g_kp_buf[n - 1U] = '\0';
    }
  }
  else if (c == '.')
  {
    if (strchr(g_kp_buf, '.') == 0 && n < TUNE_KP_MAX_LEN)
    {
      g_kp_buf[n]      = '.';
      g_kp_buf[n + 1U] = '\0';
    }
  }
  else if (n < TUNE_KP_MAX_LEN)
  {
    g_kp_buf[n]      = c;
    g_kp_buf[n + 1U] = '\0';
  }
}

static void kp_commit(uint32_t unit_hz, uint32_t now_ms)
{
  if (g_kp_buf[0] == '\0')
  {
    g_in_keypad = 0U;
    input_screen_lockout(now_ms, 220U);
    tune_draw_static();
    return;
  }

  uint32_t f = kp_parse_hz(unit_hz);
  if (f < TUNE_FREQ_MIN_HZ)
  {
    g_kp_err = TR(STR_KP_ERR_LOW);
    kp_draw();
    return;
  }
  if (f > TUNE_FREQ_MAX_HZ)
  {
    g_kp_err = TR(STR_KP_ERR_HIGH);
    kp_draw();
    return;
  }

  g_tune_freq = f;
  while (g_tune_step_idx > 0U && g_tune_steps[g_tune_step_idx] > (f / 10UL))
  {
    g_tune_step_idx--;
  }
  tune_refresh_cal_slot();
  g_in_keypad = 0U;
  input_screen_lockout(now_ms, 220U);
  tune_draw_static();
}

static void kp_open(uint32_t now_ms)
{
  g_kp_buf[0] = '\0';
  g_kp_err    = 0;
  g_kp_sel    = 0U;
  g_in_keypad = 1U;
  input_screen_lockout(now_ms, 220U);
  kp_draw();
}

/* ==================== API publica ==================== */

void tune_mode_enter(uint32_t init_freq_hz, uint32_t now_ms)
{
  if (init_freq_hz < TUNE_FREQ_MIN_HZ) { init_freq_hz = TUNE_FREQ_MIN_HZ; }
  if (init_freq_hz > TUNE_FREQ_MAX_HZ) { init_freq_hz = TUNE_FREQ_MAX_HZ; }

  g_tune_step_idx = (init_freq_hz >= 100000000UL) ? 3U : ((init_freq_hz < 1000000UL) ? 1U : 2U);
  uint32_t st     = g_tune_steps[g_tune_step_idx];
  g_tune_freq     = ((init_freq_hz + st / 2UL) / st) * st;
  if (g_tune_freq < TUNE_FREQ_MIN_HZ) { g_tune_freq = TUNE_FREQ_MIN_HZ; }
  if (g_tune_freq > TUNE_FREQ_MAX_HZ) { g_tune_freq = TUNE_FREQ_MAX_HZ; }

  g_in_keypad    = 0U;
  g_tune_last_ms = 0UL;
  tune_refresh_cal_slot();
  input_set_drag_mode(0U);
  input_screen_lockout(now_ms, 220U);
  tune_draw_static();
}

uint8_t tune_mode_in_keypad(void)
{
  return g_in_keypad;
}

static void tune_move_freq(int8_t dir, uint8_t repeat)
{
  uint64_t delta = (uint64_t)g_tune_steps[g_tune_step_idx] * (uint64_t)((repeat > 0U) ? repeat : 1U);
  uint32_t nf    = g_tune_freq;

  if (dir > 0)
  {
    uint64_t sum = (uint64_t)nf + delta;
    nf = (sum > (uint64_t)TUNE_FREQ_MAX_HZ) ? TUNE_FREQ_MAX_HZ : (uint32_t)sum;
  }
  else
  {
    nf = ((uint64_t)nf > (uint64_t)TUNE_FREQ_MIN_HZ + delta)
           ? (uint32_t)((uint64_t)nf - delta)
           : TUNE_FREQ_MIN_HZ;
  }

  if (nf != g_tune_freq)
  {
    int8_t prev_slot = g_tune_cal_slot;
    g_tune_freq = nf;
    tune_refresh_cal_slot();
    if (g_tune_cal_slot != prev_slot)
    {
      tune_draw_static();
    }
    else
    {
      tune_draw_freq_and_step();
    }
  }
}

tune_act_t tune_mode_handle(input_event_t ev, uint32_t now_ms)
{
  /* ---------- 1. Eventos dentro del teclado numerico INGRESAR FREC ---------- */
  if (g_in_keypad != 0U)
  {
    if (ev.type == IN_BACK || (ev.type == IN_SOFTKEY && ev.key_idx == 0U))
    {
      g_in_keypad = 0U;
      input_screen_lockout(now_ms, 220U);
      tune_draw_static();
      return TUNE_ACT_NONE;
    }
    if (ev.type == IN_SOFTKEY && ev.key_idx == 1U)
    {
      g_kp_buf[0] = '\0';
      g_kp_err    = 0;
      kp_draw();
      return TUNE_ACT_NONE;
    }
    if (ev.type == IN_SOFTKEY && ev.key_idx == 2U)
    {
      kp_commit(1000UL, now_ms);
      return TUNE_ACT_NONE;
    }
    if (ev.type == IN_SOFTKEY && ev.key_idx == 3U)
    {
      kp_commit(1000000UL, now_ms);
      return TUNE_ACT_NONE;
    }
    if (ev.type == IN_PREV)
    {
      g_kp_sel = (g_kp_sel == 0U) ? 14U : (uint8_t)(g_kp_sel - 1U);
      kp_draw();
      return TUNE_ACT_NONE;
    }
    if (ev.type == IN_NEXT)
    {
      g_kp_sel = (uint8_t)((g_kp_sel + 1U) % 15U);
      kp_draw();
      return TUNE_ACT_NONE;
    }
    if (ev.type == IN_CLICK)
    {
      if (g_kp_sel < 12U)
      {
        kp_press_char(g_kp_chars[g_kp_sel]);
        kp_draw();
      }
      else if (g_kp_sel == 12U)
      {
        g_in_keypad = 0U;
        input_screen_lockout(now_ms, 220U);
        tune_draw_static();
      }
      else if (g_kp_sel == 13U)
      {
        kp_commit(1000UL, now_ms);
      }
      else
      {
        kp_commit(1000000UL, now_ms);
      }
      return TUNE_ACT_NONE;
    }
    if (ev.type == IN_TAP)
    {
      if (ev.y >= KP_GRID_Y && ev.y < (uint16_t)(KP_GRID_Y + 3U * (KP_KEY_H + KP_GAP_Y)) &&
          ev.x >= KP_GRID_X)
      {
        uint8_t col = (uint8_t)((ev.x - KP_GRID_X) / (KP_KEY_W + KP_GAP_X));
        uint8_t row = (uint8_t)((ev.y - KP_GRID_Y) / (KP_KEY_H + KP_GAP_Y));
        if (col < 4U && row < 3U)
        {
          uint8_t idx = (uint8_t)(row * 4U + col);
          g_kp_sel    = idx;
          kp_press_char(g_kp_chars[idx]);
          kp_draw();
        }
      }
    }
    return TUNE_ACT_NONE;
  }

  /* ---------- 2. Eventos en pantalla principal 05 Sintonia ---------- */
  if (ev.type == IN_BACK || (ev.type == IN_SOFTKEY && ev.key_idx == 4U))
  {
    input_set_softkey_count(4U);
    return TUNE_ACT_EXIT_MENU;
  }

  if (ev.type == IN_CLICK || (ev.type == IN_SOFTKEY && ev.key_idx == 0U))
  {
    g_tune_step_idx = (uint8_t)((g_tune_step_idx + 1U) % TUNE_STEP_COUNT);
    tune_draw_freq_and_step();
    return TUNE_ACT_NONE;
  }

  if (ev.type == IN_PREV || (ev.type == IN_SOFTKEY && ev.key_idx == 1U))
  {
    tune_move_freq(-1, (ev.type == IN_PREV) ? ev.repeat : 1U);
    return TUNE_ACT_NONE;
  }

  if (ev.type == IN_NEXT || (ev.type == IN_SOFTKEY && ev.key_idx == 2U))
  {
    tune_move_freq(1, (ev.type == IN_NEXT) ? ev.repeat : 1U);
    return TUNE_ACT_NONE;
  }

  if (ev.type == IN_SOFTKEY && ev.key_idx == 3U)
  {
    kp_open(now_ms);
    return TUNE_ACT_NONE;
  }

  if (ev.type == IN_TAP)
  {
    /* Tocar fila FREC -> abrir teclado numerico */
    if (ev.x > TN_LEFT_W && ev.y >= TN_BODY_Y && ev.y < (uint16_t)(TN_BODY_Y + TN_ROW_H))
    {
      kp_open(now_ms);
      return TUNE_ACT_NONE;
    }
    /* Tocar fila PASO -> cambiar paso */
    if (ev.x > TN_LEFT_W && ev.y >= (uint16_t)(TN_BODY_Y + TN_ROW_H) &&
        ev.y < (uint16_t)(TN_BODY_Y + 2U * TN_ROW_H))
    {
      g_tune_step_idx = (uint8_t)((g_tune_step_idx + 1U) % TUNE_STEP_COUNT);
      tune_draw_freq_and_step();
      return TUNE_ACT_NONE;
    }
    /* Tocar mitad izquierda -> reiniciar marca de mejor SWR */
    if (ev.x <= TN_LEFT_W && ev.y >= TN_BODY_Y && ev.y < (uint16_t)(TN_BODY_Y + TN_BODY_H))
    {
      g_tune_best_swr = 0.0f;
      return TUNE_ACT_NONE;
    }
  }

  return TUNE_ACT_NONE;
}

void tune_mode_measure_step(uint32_t now_ms, void (*delay_fn)(uint32_t))
{
  if (g_in_keypad != 0U)
  {
    return;
  }

  if (g_tune_freq_dirty == 0U && (uint32_t)(now_ms - g_tune_last_ms) < 100U)
  {
    return;
  }
  g_tune_last_ms = now_ms;

  if (g_tune_freq_dirty != 0U)
  {
    (void)rf_rx_set_freq(g_tune_freq);
    delay_fn(rf_rx_is_adf_active() ? 15U : 5U);
    g_tune_freq_dirty = 0U;

    /* Descarta 1 captura inicial tras cambiar de pantalla o frecuencia */
    rf_rx_s11_t dummy;
    rf_rx_measure_s11(&dummy, 1U);
  }

  rf_rx_s11_t s11;
  rf_rx_measure_s11(&s11, 4U);

  cal_cpx_t m_raw = { s11.re, s11.im };
  cal_cpx_t gamma = (g_tune_cal_slot >= 0) ? cal_osl_apply_term(&g_tune_term, m_raw) : m_raw;

  float     swr = cal_gamma_to_vswr(gamma);
  cal_imp_t z   = cal_gamma_to_impedance(gamma);

  if (!z.is_open && swr < 9.95f)
  {
    if (g_tune_has_meas == 0U || g_tune_best_swr <= 0.0f || swr < g_tune_best_swr)
    {
      g_tune_best_swr = swr;
    }
  }
  g_tune_has_meas = 1U;
  tune_draw_live_values(swr, z);
}
