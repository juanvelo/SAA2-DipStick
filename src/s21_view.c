/**
  * @file     s21_view.c
  * @brief    Implementacion de 09 S21 / Filter (4 modos ciclicos sin parpadeo):
  *           - LOGMAG  : 0 a -80 dB (divisiones 20 dB + linea -3 dB relativa al pico)
  *           - PHASE   : -180 a +180 deg (divisiones 90 deg, salto limpio sin barras)
  *           - Z-SER   : Impedancia serie S21 |Z| (escala log 1..10k Ohm) + R y +/-jX
  *           - S21+SWR : Dual simultaneo S21 (amarillo, izq) + SWR 1..5 (cian, der)
  *           - Selector de rango: Custom Start/Stop (kHz/MHz), Banda activa, o R0..R5.
  */

#include "s21_view.h"
#include "lang.h"
#include "themes.h"
#include "bands.h"
#include "ui_menu.h"
#include "ili9341.h"
#include "rf_rx.h"
#include "si5351.h"
#include "adf4350.h"
#include "cal_osl.h"
#include "cal_s21.h"
#include "flash_store.h"
#include <math.h>
#include <string.h>

#define S21_POINTS          CAL_S21_MAX_POINTS   /* 101 puntos */
#define S21_AVG_COUNT       2U                   /* ~1.2s LF / ~1.4s HF, mejor piso de ruido */
#define S21_FREQ_MIN_HZ     SI5351_FREQ_MIN_HZ   /* 50 kHz */
#define S21_FREQ_MAX_HZ     ADF4350_FREQ_MAX_HZ  /* 3000 MHz */
#define S21_MIN_SPAN_HZ     1000UL               /* 1 kHz span minimo (paso >= 10 Hz) */
#define S21_KP_MAX_LEN      10U

/* Geometria de grafica 2D y encabezado (320x240 / 480x320) */
#ifdef TARGET_SAA2N
#define S21_STATUS_TY       8U
#define S21_HDR_BOTTOM      68U
#define S21_HDR_DIV_X       286U
#define S21_HDR_BADGE_X     8U
#define S21_HDR_FREQ_X      64U
#define S21_HDR_R1_Y        28U
#define S21_HDR_BIG_X       8U
#define S21_HDR_BIG_Y       44U
#define S21_HDR_ZRX_X       128U
#define S21_HDR_SEC_X       148U
#define S21_HDR_SUB1_Y      42U
#define S21_HDR_SUB2_Y      55U
#define S21_HDR_PH_Y        48U
#define S21_HDR_RIGHT_X     296U
#define S21_HDR_RR1_Y       28U
#define S21_HDR_RR2_Y       41U
#define S21_HDR_RR3_Y       54U
#define S21_PLOT_LEFT       40U
#define S21_PLOT_WIDTH      416U                 /* x = 40..456 (4 cols x 104 px) */
#define S21_PLOT_COL_STEP   104U
#define S21_PLOT_TOP        74U                  /* 0 dB / +180 deg / 10k / SWR 5 */
#define S21_PLOT_BOTTOM     266U                 /* -80 dB / -180 deg / 1 / SWR 1 */
#define S21_PLOT_HEIGHT     (S21_PLOT_BOTTOM - S21_PLOT_TOP) /* 192 px = 48 px/div */
#define S21_PLOT_ROW_STEP   48U
#define S21_XAXIS_Y         273U
#define S21_YLBL_PH_X       4U
#define S21_YLBL_X          8U
#define S21_SWR_LBL_X       464U
#else
#define S21_STATUS_TY       6U
#define S21_HDR_BOTTOM      56U
#define S21_HDR_DIV_X       186U
#define S21_HDR_BADGE_X     4U
#define S21_HDR_FREQ_X      56U
#define S21_HDR_R1_Y        22U
#define S21_HDR_BIG_X       6U
#define S21_HDR_BIG_Y       35U
#define S21_HDR_ZRX_X       106U
#define S21_HDR_SEC_X       124U
#define S21_HDR_SUB1_Y      33U
#define S21_HDR_SUB2_Y      44U
#define S21_HDR_PH_Y        40U
#define S21_HDR_RIGHT_X     192U
#define S21_HDR_RR1_Y       22U
#define S21_HDR_RR2_Y       33U
#define S21_HDR_RR3_Y       44U
#define S21_PLOT_LEFT       32U
#define S21_PLOT_WIDTH      276U                 /* x = 32..308 (4 cols x 69 px) */
#define S21_PLOT_COL_STEP   69U
#define S21_PLOT_TOP        58U                  /* 0 dB / +180 deg / 10k / SWR 5 */
#define S21_PLOT_BOTTOM     198U                 /* -80 dB / -180 deg / 1 / SWR 1 */
#define S21_PLOT_HEIGHT     (S21_PLOT_BOTTOM - S21_PLOT_TOP) /* 140 px = 35 px/div */
#define S21_PLOT_ROW_STEP   35U
#define S21_XAXIS_Y         202U
#define S21_YLBL_PH_X       0U
#define S21_YLBL_X          4U
#define S21_SWR_LBL_X       311U
#endif
#define S21_PHASE_JUMP_PX   ((int16_t)(S21_PLOT_HEIGHT / 2U))

typedef enum
{
  S21_SUB_PLOT = 0,
  S21_SUB_RANGE,
  S21_SUB_KP_START,
  S21_SUB_KP_STOP
} s21_sub_t;

typedef enum
{
  S21_MODE_LOGMAG = 0,
  S21_MODE_PHASE  = 1,
  S21_MODE_ZSER   = 2,
  S21_MODE_DUAL   = 3,
  S21_MODE_COUNT  = 4
} s21_mode_t;

/* Buffers compactos (~3.5 KB RAM estatica total en este modulo) */
static float     g_s21_db[S21_POINTS];
static float     g_s21_ph[S21_POINTS];
static float     g_s21_r[S21_POINTS];
static float     g_s21_x_im[S21_POINTS];
static float     g_s21_zmag[S21_POINTS];
static uint8_t   g_s21_zsat[S21_POINTS];
static float     g_s11_swr[S21_POINTS];
static uint16_t  g_s21_x[S21_POINTS];
static uint16_t  g_s21_prev_y[S21_POINTS];
static uint16_t  g_s21_curr_y[S21_POINTS];
static uint16_t  g_swr_prev_y[S21_POINTS];
static uint16_t  g_swr_curr_y[S21_POINTS];
static uint8_t   g_s21_pt_cal[S21_POINTS];
static uint8_t   g_s11_pt_cal[S21_POINTS];

/* Estado de la vista */
static s21_sub_t  g_sub           = S21_SUB_PLOT;
static s21_mode_t g_mode          = S21_MODE_LOGMAG;
static uint8_t    g_inited        = 0U;
static uint8_t    g_hold          = 0U;
static uint8_t    g_cal_ok        = 0U;
static uint8_t    g_osl_ok        = 0U;
static uint8_t    g_has_dual_data = 0U;
static uint8_t    g_range_src     = 1U;  /* 0=Custom, 1=Active band, 2..7=R0..R5 */
static uint8_t    g_range_sel     = 1U;
static uint32_t   g_f_start       = 140000000UL;
static uint32_t   g_f_stop        = 300000000UL;
static uint32_t   g_cust_start    = 4431000UL;   /* Ejemplo util: filtro cristal 4.431-4.434 MHz */
static uint32_t   g_cust_stop     = 4434000UL;
static uint32_t   g_kp_tmp_start  = 4431000UL;
static char       g_range_tag[10] = "2m";

static uint32_t   g_sweep_idx     = 0U;
static uint8_t    g_has_trace     = 0U;
static uint8_t    g_mkr_manual    = 0U;
static uint32_t   g_mkr_idx       = 0U;
static uint8_t    g_has_mkr       = 0U;
static uint32_t   g_prev_mkr_idx  = 0U;
static uint16_t   g_prev_mkr_x    = 0U;
static uint16_t   g_prev_mkr_y    = 0U;
static uint16_t   g_ref3db_y      = 0U;          /* 0 = sin linea -3 dB dibujada */

/* Metricas calculadas al final de cada barrido */
static uint32_t   g_peak_idx      = 0U;
static float      g_peak_db       = -120.0f;
static uint32_t   g_zmax_idx      = 0U;
static float      g_zmax_ohm      = 0.0f;
static uint8_t    g_zmax_sat      = 0U;
static uint8_t    g_has_bw        = 0U;
static uint32_t   g_bw_hz         = 0UL;

/* Estado del teclado numerico Start/Stop */
static char        g_kp_buf[S21_KP_MAX_LEN + 1U];
static const char *g_kp_err       = 0;
static uint8_t     g_kp_sel       = 0U;

/* ==================== Helpers de formato ASCII puro ==================== */

static uint32_t s_str(char *dst, uint32_t pos, uint32_t cap, const char *s)
{
  while (*s != '\0' && pos + 1U < cap)
  {
    dst[pos++] = *s++;
  }
  dst[pos] = '\0';
  return pos;
}

static uint32_t s_uint(char *dst, uint32_t pos, uint32_t cap, uint32_t v)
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

static uint32_t s_fixed(char *dst, uint32_t pos, uint32_t cap, float v, uint8_t dec)
{
  if (v < 0.0f)
  {
    if (pos + 1U < cap) { dst[pos++] = '-'; }
    v = -v;
  }
  uint32_t scale = 1UL;
  for (uint8_t i = 0U; i < dec; i++) { scale *= 10UL; }
  uint32_t scaled = (uint32_t)(v * (float)scale + 0.5f);
  pos = s_uint(dst, pos, cap, scaled / scale);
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

static void s_pad(char *buf, uint32_t pos, uint32_t width)
{
  while (pos < width) { buf[pos++] = ' '; }
  buf[width] = '\0';
}

static uint16_t s_len(const char *s)
{
  uint16_t n = 0U;
  if (s == 0) { return 0U; }
  while (s[n] != '\0') { n++; }
  return n;
}

static uint32_t s21_point_freq(uint32_t idx)
{
  if (idx >= S21_POINTS) { idx = S21_POINTS - 1U; }
  return g_f_start + (uint32_t)(((uint64_t)(g_f_stop - g_f_start) * (uint64_t)idx) /
                                (uint64_t)(S21_POINTS - 1U));
}

static void s21_fmt_freq_marker(char *buf, uint32_t cap, uint32_t hz)
{
  uint32_t p;
  if (hz < 1000000UL)
  {
    uint32_t khz10 = (hz + 50UL) / 100UL;
    p = s_uint(buf, 0U, cap, khz10 / 10UL);
    if (p + 2U < cap)
    {
      buf[p++] = '.';
      buf[p++] = (char)('0' + (khz10 % 10UL));
      buf[p]   = '\0';
    }
    p = s_str(buf, p, cap, " kHz");
    s_pad(buf, p, 14U);
    return;
  }

  /* 4 decimales (100 Hz) para filtros estrechos (span < 2 MHz), 3 decimales en el resto */
  uint8_t  dec   = ((g_f_stop - g_f_start) < 2000000UL) ? 4U : 3U;
  uint32_t div   = (dec == 4U) ? 100UL : 1000UL;
  uint32_t scale = (dec == 4U) ? 10000UL : 1000UL;
  uint32_t units = (hz + (div / 2UL)) / div;
  uint32_t mhz   = units / scale;
  uint32_t frac  = units % scale;

  p = s_uint(buf, 0U, cap, mhz);
  if (p + 1U < cap) { buf[p++] = '.'; }
  for (uint32_t d = scale / 10UL; d > 0UL && p + 1U < cap; d /= 10UL)
  {
    buf[p++] = (char)('0' + ((frac / d) % 10UL));
  }
  buf[p] = '\0';
  p = s_str(buf, p, cap, " MHz");
  s_pad(buf, p, 14U);
}

static void s21_fmt_freq_axis(char *buf, uint32_t cap, uint32_t hz)
{
  uint32_t p;
  if (hz < 1000000UL)
  {
    p = s_uint(buf, 0U, cap, (hz + 500UL) / 1000UL);
    (void)s_str(buf, p, cap, "k");
    return;
  }
  if (hz >= 1000000000UL && (hz % 100000000UL) == 0UL)
  {
    uint32_t g10 = hz / 100000000UL;
    p = s_uint(buf, 0U, cap, g10 / 10UL);
    if (p + 3U < cap)
    {
      buf[p++] = '.';
      buf[p++] = (char)('0' + (g10 % 10UL));
      buf[p++] = 'G';
      buf[p]   = '\0';
    }
    return;
  }

  uint8_t  dec   = ((g_f_stop - g_f_start) < 2000000UL) ? 4U : 2U;
  uint32_t div   = (dec == 4U) ? 100UL : 10000UL;
  uint32_t scale = (dec == 4U) ? 10000UL : 100UL;
  uint32_t units = (hz + (div / 2UL)) / div;
  p = s_uint(buf, 0U, cap, units / scale);
  if (p + 1U < cap) { buf[p++] = '.'; }
  uint32_t frac = units % scale;
  for (uint32_t d = scale / 10UL; d > 0UL && p + 1U < cap; d /= 10UL)
  {
    buf[p++] = (char)('0' + ((frac / d) % 10UL));
  }
  buf[p] = '\0';
  (void)s_str(buf, p, cap, "M");
}

static void s21_fmt_bw(char *buf, uint32_t cap, uint32_t bw_hz)
{
  uint32_t p = s_str(buf, 0U, cap, "BW:");
  if (bw_hz < 1000000UL)
  {
    p = s_fixed(buf, p, cap, (float)bw_hz * 1e-3f, (bw_hz < 100000UL) ? 1U : 0U);
    p = s_str(buf, p, cap, "kHz");
  }
  else
  {
    p = s_fixed(buf, p, cap, (float)bw_hz * 1e-6f, (bw_hz < 100000000UL) ? 2U : 1U);
    p = s_str(buf, p, cap, "MHz");
  }
  s_pad(buf, p, 15U);
}

/* Formatea |Z| grande en 6 caracteres exactos (2x = 96 px, x=6..102) */
static void s21_fmt_z_big(char *buf, uint32_t cap, float z, uint8_t sat)
{
  uint32_t p;
  if (sat != 0U || !(z < 99950.0f))
  {
    p = s_str(buf, 0U, cap, ">99k");
  }
  else if (z >= 9995.0f)
  {
    p = s_fixed(buf, 0U, cap, z * 1e-3f, 1U);
    p = s_str(buf, p, cap, "k");
  }
  else if (z >= 999.5f)
  {
    p = s_fixed(buf, 0U, cap, z * 1e-3f, 2U);
    p = s_str(buf, p, cap, "k");
  }
  else if (z >= 99.95f)
  {
    p = s_fixed(buf, 0U, cap, z, 0U);
    p = s_str(buf, p, cap, " R");
  }
  else
  {
    p = s_fixed(buf, 0U, cap, z, 1U);
    p = s_str(buf, p, cap, " R");
  }
  s_pad(buf, p, 6U);
}

/* Formatea valor compacto de impedancia (R o X) con sufijo k si >= 1000 */
static uint32_t s21_fmt_ohm_compact(char *buf, uint32_t pos, uint32_t cap, float v, uint8_t show_sign)
{
  if (v < 0.0f)
  {
    if (pos + 1U < cap) { buf[pos++] = '-'; buf[pos] = '\0'; }
    v = -v;
  }
  else if (show_sign != 0U)
  {
    if (pos + 1U < cap) { buf[pos++] = '+'; buf[pos] = '\0'; }
  }

  if (v >= 99950.0f)
  {
    pos = s_str(buf, pos, cap, ">99k");
  }
  else if (v >= 9995.0f)
  {
    pos = s_fixed(buf, pos, cap, v * 1e-3f, 1U);
    pos = s_str(buf, pos, cap, "k");
  }
  else if (v >= 999.5f)
  {
    pos = s_fixed(buf, pos, cap, v * 1e-3f, 2U);
    pos = s_str(buf, pos, cap, "k");
  }
  else if (v >= 99.95f)
  {
    pos = s_fixed(buf, pos, cap, v, 0U);
  }
  else
  {
    pos = s_fixed(buf, pos, cap, v, 1U);
  }
  return pos;
}

/* ==================== Preparacion de rango y calibracion S21 + OSL ==================== */

static void s21_prepare_cal_for_range(void)
{
  /* 1. Prepara calibracion S21 por punto (barrera estricta 140 MHz) */
  cal_s21_clear();
  uint32_t cal_pts  = 0U;
  uint32_t any_isol = 0UL;

  for (uint32_t i = 0U; i < S21_POINTS; i++)
  {
    uint32_t f = s21_point_freq(i);
    cal_s21_term_t term;
    if (flash_store_get_s21_term_at_freq(f, &term) >= 0)
    {
      cal_s21_set_point(i, term.e_t, term.e_x);
      g_s21_pt_cal[i] = 1U;
      cal_pts++;
      if ((term.flags & CAL_S21_FLAG_ISOLN) != 0UL)
      {
        any_isol = CAL_S21_FLAG_ISOLN;
      }
    }
    else
    {
      cal_cpx_t one  = { 1.0f, 0.0f };
      cal_cpx_t zero = { 0.0f, 0.0f };
      cal_s21_set_point(i, one, zero);
      g_s21_pt_cal[i] = 0U;
    }
  }

  if (cal_pts > 0U)
  {
    cal_s21_activate_loaded(0U, S21_POINTS, CAL_S21_FLAG_THRU | any_isol);
  }
  g_cal_ok = (cal_pts == S21_POINTS) ? 1U : 0U;

  /* 2. Prepara calibracion OSL (para modo dual S21+SWR) */
  if (flash_store_load_best_for_range(0xFEU, g_f_start, g_f_stop, g_f_start, g_f_stop) >= 0)
  {
    for (uint32_t i = 0U; i < S21_POINTS; i++)
    {
      g_s11_pt_cal[i] = 1U;
    }
    g_osl_ok = 1U;
  }
  else
  {
    /* Rango que cruza ranuras (ej. 140 MHz): intenta punto por punto */
    cal_osl_clear();
    uint32_t osl_pts = 0U;
    for (uint32_t i = 0U; i < S21_POINTS; i++)
    {
      uint32_t f = s21_point_freq(i);
      cal_osl_term_t ot;
      if (flash_store_get_term_at_freq(f, &ot) >= 0)
      {
        cal_osl_set_term(i, ot);
        g_s11_pt_cal[i] = 1U;
        osl_pts++;
      }
      else
      {
        g_s11_pt_cal[i] = 0U;
      }
    }
    if (osl_pts > 0U)
    {
      cal_osl_activate_loaded(0xFEU, S21_POINTS);
    }
    g_osl_ok = (osl_pts == S21_POINTS) ? 1U : 0U;
  }
}

static void s21_apply_range_source(uint8_t active_band_idx)
{
  if (g_range_src == 0U)
  {
    g_f_start = g_cust_start;
    g_f_stop  = g_cust_stop;
    (void)s_str(g_range_tag, 0U, sizeof(g_range_tag), "CUST");
  }
  else if (g_range_src == 1U)
  {
    g_f_start = bands_sweep_lo(active_band_idx);
    g_f_stop  = bands_sweep_hi(active_band_idx);
    (void)s_str(g_range_tag, 0U, sizeof(g_range_tag), bands_name(active_band_idx));
  }
  else
  {
    uint8_t p_idx = (uint8_t)(g_range_src - 2U);
    if (p_idx >= BAND_CAL_PRESETS) { p_idx = 0U; }
    const cal_preset_t *cp = bands_cal_preset(p_idx);
    g_f_start = cp->f_start;
    g_f_stop  = cp->f_stop;
    g_range_tag[0] = 'R';
    g_range_tag[1] = (char)('0' + cp->slot);
    g_range_tag[2] = '\0';
  }

  if (g_f_start < S21_FREQ_MIN_HZ) { g_f_start = S21_FREQ_MIN_HZ; }
  if (g_f_stop  > S21_FREQ_MAX_HZ) { g_f_stop  = S21_FREQ_MAX_HZ; }
  if (g_f_stop <= g_f_start + S21_MIN_SPAN_HZ)
  {
    g_f_stop = g_f_start + S21_MIN_SPAN_HZ;
    if (g_f_stop > S21_FREQ_MAX_HZ)
    {
      g_f_stop  = S21_FREQ_MAX_HZ;
      g_f_start = g_f_stop - S21_MIN_SPAN_HZ;
    }
  }

  s21_prepare_cal_for_range();
  g_sweep_idx     = 0U;
  g_has_trace     = 0U;
  g_has_dual_data = 0U;
  g_has_mkr       = 0U;
  g_mkr_manual    = 0U;
  g_peak_idx      = 0U;
  g_peak_db       = -120.0f;
  g_zmax_idx      = 0U;
  g_zmax_ohm      = 0.0f;
  g_zmax_sat      = 0U;
  g_has_bw        = 0U;
  g_bw_hz         = 0UL;
  g_ref3db_y      = 0U;
}

/* ==================== Dibujo de barra superior y grafica sin parpadeo ==================== */

static void s21_draw_status_bar(const char *title)
{
  const dt_theme_t *T = theme_current();

  ili9341_fill_rect(0U, 0U, LCD_WIDTH, (uint16_t)(DT_STATUS_H - 1U), T->bg);
  ili9341_fill_rect(0U, (uint16_t)(DT_STATUS_H - 1U), LCD_WIDTH, 1U, T->border);

  ili9341_fill_rect(0U, 0U, 24U, (uint16_t)(DT_STATUS_H - 1U), T->accent);
  ili9341_draw_string(4U, S21_STATUS_TY, "DT", T->on_accent, T->accent, 1U);

  uint16_t title_end = 28U;
  if (title != 0)
  {
    ili9341_draw_string(28U, S21_STATUS_TY, title, T->accent_text, T->bg, 1U);
    title_end = (uint16_t)(28U + s_len(title) * 8U + 4U);
  }

  uint16_t right = (uint16_t)(LCD_WIDTH - 13U);
  ili9341_fill_rect(right, 0U, 1U, (uint16_t)(DT_STATUS_H - 1U), T->border);

  /* Indicador S21: OK (verde) / RAW (naranja) */
  const char *cal_str = (g_cal_ok != 0U) ? "S21:OK" : "RAW";
  uint16_t cal_w = (uint16_t)(s_len(cal_str) * 8U + 8U);
  right = (uint16_t)(right - cal_w);
  ili9341_draw_string((uint16_t)(right + 4U), S21_STATUS_TY, cal_str,
                      g_cal_ok ? T->good : T->warn, T->bg, 1U);
  ili9341_fill_rect(right, 0U, 1U, (uint16_t)(DT_STATUS_H - 1U), T->border);

  if (g_hold != 0U)
  {
    const char *hstr = TR(STR_HOLD_BAR);
    uint16_t hw = (uint16_t)(s_len(hstr) * 8U + 6U);
    if (right > (uint16_t)(title_end + hw))
    {
      right = (uint16_t)(right - hw);
      ili9341_draw_string((uint16_t)(right + 3U), S21_STATUS_TY, hstr, T->warn, T->bg, 1U);
      ili9341_fill_rect(right, 0U, 1U, (uint16_t)(DT_STATUS_H - 1U), T->border);
    }
  }

  uint16_t rw = (uint16_t)(s_len(g_range_tag) * 8U + 8U);
  if (right > (uint16_t)(title_end + rw))
  {
    right = (uint16_t)(right - rw);
    ili9341_draw_string((uint16_t)(right + 4U), S21_STATUS_TY, g_range_tag, T->strong, T->bg, 1U);
    ili9341_fill_rect(right, 0U, 1U, (uint16_t)(DT_STATUS_H - 1U), T->border);
  }

  ui_dt_heartbeat(1U);
}

static uint16_t s21_db_to_y(float db)
{
  if (db > 0.0f)   { db = 0.0f; }
  if (db < -80.0f) { db = -80.0f; }
  float frac = (-db) / 80.0f;
  uint16_t y = (uint16_t)(S21_PLOT_TOP + (uint16_t)(frac * (float)S21_PLOT_HEIGHT + 0.5f));
  if (y < S21_PLOT_TOP)    { y = S21_PLOT_TOP; }
  if (y > S21_PLOT_BOTTOM) { y = S21_PLOT_BOTTOM; }
  return y;
}

static uint16_t s21_phase_to_y(float deg)
{
  if (deg > 180.0f)  { deg = 180.0f; }
  if (deg < -180.0f) { deg = -180.0f; }
  float frac = (180.0f - deg) / 360.0f;
  uint16_t y = (uint16_t)(S21_PLOT_TOP + (uint16_t)(frac * (float)S21_PLOT_HEIGHT + 0.5f));
  if (y < S21_PLOT_TOP)    { y = S21_PLOT_TOP; }
  if (y > S21_PLOT_BOTTOM) { y = S21_PLOT_BOTTOM; }
  return y;
}

static uint16_t s21_zmag_to_y(float zmag, uint8_t sat)
{
  /* Escala logaritmica por decadas: 1 Ohm (y=198), 10 (163), 100 (128), 1k (93), 10k (58) */
  if (sat != 0U || zmag >= 10000.0f) { return S21_PLOT_TOP; }
  if (!(zmag > 1.0f))                { return S21_PLOT_BOTTOM; }
  float dec  = log10f(zmag); /* 0.0 .. 4.0 */
  float frac = (4.0f - dec) * 0.25f;
  uint16_t y = (uint16_t)(S21_PLOT_TOP + (uint16_t)(frac * (float)S21_PLOT_HEIGHT + 0.5f));
  if (y < S21_PLOT_TOP)    { y = S21_PLOT_TOP; }
  if (y > S21_PLOT_BOTTOM) { y = S21_PLOT_BOTTOM; }
  return y;
}

static uint16_t s21_swr_to_y(float swr)
{
  /* Eje derecho SWR: 1.0 (y=198), 2.0 (163), 3.0 (128), 4.0 (93), 5.0 (58) */
  if (swr < 1.0f) { swr = 1.0f; }
  if (swr > 5.0f) { swr = 5.0f; }
  float frac = (5.0f - swr) * 0.25f;
  uint16_t y = (uint16_t)(S21_PLOT_TOP + (uint16_t)(frac * (float)S21_PLOT_HEIGHT + 0.5f));
  if (y < S21_PLOT_TOP)    { y = S21_PLOT_TOP; }
  if (y > S21_PLOT_BOTTOM) { y = S21_PLOT_BOTTOM; }
  return y;
}

static uint16_t s21_val_to_y(uint32_t idx)
{
  if (g_mode == S21_MODE_PHASE)
  {
    return s21_phase_to_y(g_s21_ph[idx]);
  }
  if (g_mode == S21_MODE_ZSER)
  {
    return s21_zmag_to_y(g_s21_zmag[idx], g_s21_zsat[idx]);
  }
  return s21_db_to_y(g_s21_db[idx]);
}

static uint32_t s21_auto_marker_idx(void)
{
  return (g_mode == S21_MODE_ZSER) ? g_zmax_idx : g_peak_idx;
}

static uint16_t s21_grid_bg_color(uint16_t x, uint16_t y)
{
  const dt_theme_t *T = theme_current();
  if (x == S21_PLOT_LEFT || x == (S21_PLOT_LEFT + S21_PLOT_WIDTH) ||
      y == S21_PLOT_TOP  || y == S21_PLOT_BOTTOM)
  {
    return T->border;
  }

  /* Linea punteada -3 dB relativa al pico en LOGMAG y S21+SWR */
  if ((g_mode == S21_MODE_LOGMAG || g_mode == S21_MODE_DUAL) &&
      g_ref3db_y != 0U && y == g_ref3db_y)
  {
    return (((x - S21_PLOT_LEFT) & 7U) < 4U) ? T->accent : T->bg;
  }

  /* Lineas horizontales cada S21_PLOT_ROW_STEP px (20 dB / 90 deg / 1 decada / 1.0 SWR) */
  uint16_t dy = (uint16_t)(y - S21_PLOT_TOP);
  if (dy == S21_PLOT_ROW_STEP ||
      dy == (uint16_t)(2U * S21_PLOT_ROW_STEP) ||
      dy == (uint16_t)(3U * S21_PLOT_ROW_STEP))
  {
    if (g_mode == S21_MODE_PHASE && dy == (uint16_t)(2U * S21_PLOT_ROW_STEP))
    {
      return (((x - S21_PLOT_LEFT) & 5U) < 3U) ? T->muted : T->bg;
    }
    return T->rule;
  }

  /* Lineas verticales cada S21_PLOT_COL_STEP px (4 columnas exactas) */
  uint16_t dx = (uint16_t)(x - S21_PLOT_LEFT);
  if (dx == S21_PLOT_COL_STEP ||
      dx == (uint16_t)(2U * S21_PLOT_COL_STEP) ||
      dx == (uint16_t)(3U * S21_PLOT_COL_STEP))
  {
    return T->rule;
  }

  return T->bg;
}

static void s21_draw_line_clip(int16_t x0, int16_t y0, int16_t x1, int16_t y1,
                               uint8_t restore_bg, uint16_t color)
{
  int16_t dx  = (x1 >= x0) ? (x1 - x0) : (x0 - x1);
  int16_t sx  = (x0 < x1) ? 1 : -1;
  int16_t dy  = (y1 >= y0) ? (y0 - y1) : (y1 - y0);
  int16_t sy  = (y0 < y1) ? 1 : -1;
  int16_t err = dx + dy;

  while (1)
  {
    if (x0 >= (int16_t)S21_PLOT_LEFT && x0 <= (int16_t)(S21_PLOT_LEFT + S21_PLOT_WIDTH) &&
        y0 >= (int16_t)S21_PLOT_TOP  && y0 <= (int16_t)S21_PLOT_BOTTOM)
    {
      uint16_t c = restore_bg ? s21_grid_bg_color((uint16_t)x0, (uint16_t)y0) : color;
      ili9341_draw_pixel((uint16_t)x0, (uint16_t)y0, c);
    }
    if (x0 == x1 && y0 == y1) { break; }
    int16_t e2 = (int16_t)(2 * err);
    if (e2 >= dy) { err = (int16_t)(err + dy); x0 = (int16_t)(x0 + sx); }
    if (e2 <= dx) { err = (int16_t)(err + dx); y0 = (int16_t)(y0 + sy); }
  }
}

static void s21_draw_marker_box(uint16_t mx, uint16_t my, uint8_t draw, uint16_t color)
{
  for (int16_t dy = -2; dy <= 2; dy++)
  {
    for (int16_t dx = -2; dx <= 2; dx++)
    {
      int16_t px = (int16_t)mx + dx;
      int16_t py = (int16_t)my + dy;
      if (px >= (int16_t)S21_PLOT_LEFT && px <= (int16_t)(S21_PLOT_LEFT + S21_PLOT_WIDTH) &&
          py >= (int16_t)S21_PLOT_TOP  && py <= (int16_t)S21_PLOT_BOTTOM)
      {
        uint16_t c = draw ? color : s21_grid_bg_color((uint16_t)px, (uint16_t)py);
        ili9341_draw_pixel((uint16_t)px, (uint16_t)py, c);
      }
    }
  }
}

static void s21_erase_marker(void)
{
  if (g_has_mkr == 0U) { return; }
  const dt_theme_t *T = theme_current();
  s21_draw_marker_box(g_prev_mkr_x, g_prev_mkr_y, 0U, T->bg);
  if (g_has_trace != 0U)
  {
    /* En modo S21+SWR restaura primero la traza SWR (cian) y luego S21 (amarillo encima) */
    if (g_mode == S21_MODE_DUAL && g_has_dual_data != 0U)
    {
      if (g_prev_mkr_idx > 0U)
      {
        s21_draw_line_clip((int16_t)g_s21_x[g_prev_mkr_idx - 1U], (int16_t)g_swr_curr_y[g_prev_mkr_idx - 1U],
                           (int16_t)g_s21_x[g_prev_mkr_idx],      (int16_t)g_swr_curr_y[g_prev_mkr_idx],
                           0U, RGB565_CYAN);
      }
      if (g_prev_mkr_idx + 1U < S21_POINTS)
      {
        s21_draw_line_clip((int16_t)g_s21_x[g_prev_mkr_idx],      (int16_t)g_swr_curr_y[g_prev_mkr_idx],
                           (int16_t)g_s21_x[g_prev_mkr_idx + 1U], (int16_t)g_swr_curr_y[g_prev_mkr_idx + 1U],
                           0U, RGB565_CYAN);
      }
    }

    if (g_prev_mkr_idx > 0U)
    {
      uint16_t ya = g_s21_curr_y[g_prev_mkr_idx - 1U];
      uint16_t yb = g_s21_curr_y[g_prev_mkr_idx];
      int16_t  d  = (int16_t)yb - (int16_t)ya;
      if (g_mode != S21_MODE_PHASE || (d > -S21_PHASE_JUMP_PX && d < S21_PHASE_JUMP_PX))
      {
        s21_draw_line_clip((int16_t)g_s21_x[g_prev_mkr_idx - 1U], (int16_t)ya,
                           (int16_t)g_s21_x[g_prev_mkr_idx],      (int16_t)yb, 0U, T->trace_color);
      }
    }
    if (g_prev_mkr_idx + 1U < S21_POINTS)
    {
      uint16_t ya = g_s21_curr_y[g_prev_mkr_idx];
      uint16_t yb = g_s21_curr_y[g_prev_mkr_idx + 1U];
      int16_t  d  = (int16_t)yb - (int16_t)ya;
      if (g_mode != S21_MODE_PHASE || (d > -S21_PHASE_JUMP_PX && d < S21_PHASE_JUMP_PX))
      {
        s21_draw_line_clip((int16_t)g_s21_x[g_prev_mkr_idx],      (int16_t)ya,
                           (int16_t)g_s21_x[g_prev_mkr_idx + 1U], (int16_t)yb, 0U, T->trace_color);
      }
    }
  }
  g_has_mkr = 0U;
}

static void s21_draw_header_readout(uint32_t idx)
{
  const dt_theme_t *T = theme_current();
  char buf[24];
  uint32_t p;

  /* Izquierda fila 1: [PEAK]/[MAN ] + frecuencia del marcador */
  const char *badge = g_mkr_manual ? TR(STR_S21_BADGE_MAN) : TR(STR_S21_BADGE_PEAK);
  uint16_t    bcol  = g_mkr_manual ? RGB565_MAGENTA : RGB565_CYAN;
  ili9341_draw_string(S21_HDR_BADGE_X, S21_HDR_R1_Y, badge, bcol, T->panel, 1U);

  s21_fmt_freq_marker(buf, sizeof(buf), s21_point_freq(idx));
  ili9341_draw_string(S21_HDR_FREQ_X, S21_HDR_R1_Y, buf, T->strong, T->panel, 1U);

  if (g_mode == S21_MODE_ZSER)
  {
    /* ---- MODO Z-SER: |Z| grande (2x) + R / X apilados ---- */
    float   zm  = g_s21_zmag[idx];
    uint8_t sat = g_s21_zsat[idx];
    s21_fmt_z_big(buf, sizeof(buf), zm, sat);
    uint16_t zcol = sat ? T->warn : ((zm >= 1000.0f) ? T->good : T->strong);
    ili9341_draw_string(S21_HDR_BIG_X, S21_HDR_BIG_Y, buf, zcol, T->panel, 2U);

    if (sat != 0U)
    {
      ili9341_draw_string(S21_HDR_ZRX_X, S21_HDR_SUB1_Y, "R: >99k  ", T->warn,  T->panel, 1U);
      ili9341_draw_string(S21_HDR_ZRX_X, S21_HDR_SUB2_Y, "X: OPEN  ", T->muted, T->panel, 1U);
    }
    else
    {
      p = s_str(buf, 0U, sizeof(buf), "R:");
      p = s21_fmt_ohm_compact(buf, p, sizeof(buf), g_s21_r[idx], 0U);
      s_pad(buf, p, 9U);
      ili9341_draw_string(S21_HDR_ZRX_X, S21_HDR_SUB1_Y, buf, T->text, T->panel, 1U);

      p = s_str(buf, 0U, sizeof(buf), "X:");
      p = s21_fmt_ohm_compact(buf, p, sizeof(buf), g_s21_x_im[idx], 1U);
      s_pad(buf, p, 9U);
      ili9341_draw_string(S21_HDR_ZRX_X, S21_HDR_SUB2_Y, buf, T->accent_text, T->panel, 1U);
    }

    /* Derecha Z-SER: Zmax, S21 dB en marcador y estado */
    if (g_has_trace != 0U)
    {
      p = s_str(buf, 0U, sizeof(buf), "Zmax:");
      if (g_zmax_sat != 0U)
      {
        p = s_str(buf, p, sizeof(buf), ">99k");
      }
      else
      {
        p = s21_fmt_ohm_compact(buf, p, sizeof(buf), g_zmax_ohm, 0U);
        if (g_zmax_ohm < 1000.0f) { p = s_str(buf, p, sizeof(buf), "R"); }
      }
      s_pad(buf, p, 15U);
      ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR1_Y, buf, T->good, T->panel, 1U);

      p = s_str(buf, 0U, sizeof(buf), "S21:");
      p = s_fixed(buf, p, sizeof(buf), g_s21_db[idx], 1U);
      p = s_str(buf, p, sizeof(buf), "dB");
      s_pad(buf, p, 15U);
      ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR2_Y, buf, T->text, T->panel, 1U);
    }
    else
    {
      ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR1_Y, TR(STR_SWEEPING),    T->accent_text, T->panel, 1U);
      ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR2_Y, "S21: --- dB    ",   T->muted,       T->panel, 1U);
    }

    p = s_str(buf, 0U, sizeof(buf), "Z-SER  ");
    p = s_str(buf, p, sizeof(buf), g_hold ? TR(STR_BADGE_HOLD) : TR(STR_BADGE_RUN));
    s_pad(buf, p, 15U);
    ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR3_Y, buf, g_hold ? T->warn : T->muted, T->panel, 1U);
    return;
  }

  /* ---- MODOS LOGMAG, PHASE Y S21+SWR: S21 grande (2x) ---- */
  float db = g_s21_db[idx];
  p = s_fixed(buf, 0U, sizeof(buf), db, (db > -99.95f) ? 1U : 0U);
  p = s_str(buf, p, sizeof(buf), "dB");
  s_pad(buf, p, 7U);
  uint16_t db_col = (db > -6.0f) ? T->good : ((db > -30.0f) ? T->strong : T->accent_text);
  ili9341_draw_string(S21_HDR_BIG_X, S21_HDR_BIG_Y, buf, db_col, T->panel, 2U);

  if (g_mode == S21_MODE_DUAL)
  {
    /* Izquierda secundaria: SWR en cian */
    float swr = g_s11_swr[idx];
    if (swr > 9.99f) { swr = 9.99f; }
    if (swr < 1.0f)  { swr = 1.0f; }

    ili9341_draw_string(S21_HDR_SEC_X, S21_HDR_SUB1_Y, g_osl_ok ? "SWR    " : "SWR*   ",
                        g_osl_ok ? RGB565_CYAN : T->warn, T->panel, 1U);
    p = s_fixed(buf, 0U, sizeof(buf), swr, 2U);
    s_pad(buf, p, 7U);
    ili9341_draw_string(S21_HDR_SEC_X, S21_HDR_SUB2_Y, buf, RGB565_CYAN, T->panel, 1U);

    /* Derecha DUAL: IL, estado OSL y estado RUN/HOLD */
    if (g_has_trace != 0U)
    {
      p = s_str(buf, 0U, sizeof(buf), "IL:");
      p = s_fixed(buf, p, sizeof(buf), g_peak_db, 1U);
      p = s_str(buf, p, sizeof(buf), "dB");
      s_pad(buf, p, 15U);
      ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR1_Y, buf, T->good, T->panel, 1U);
    }
    else
    {
      ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR1_Y, TR(STR_SWEEPING), T->accent_text, T->panel, 1U);
    }

    if (g_osl_ok != 0U)
    {
      if (g_has_trace != 0U && g_has_bw != 0U)
      {
        s21_fmt_bw(buf, sizeof(buf), g_bw_hz);
        ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR2_Y, buf, T->accent_text, T->panel, 1U);
      }
      else
      {
        ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR2_Y, "OSL:OK  SWR 1-5", RGB565_CYAN, T->panel, 1U);
      }
    }
    else
    {
      ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR2_Y, "OSL:RAW (noCal)", T->warn, T->panel, 1U);
    }

    p = s_str(buf, 0U, sizeof(buf), "S21+SW ");
    p = s_str(buf, p, sizeof(buf), g_hold ? TR(STR_BADGE_HOLD) : TR(STR_BADGE_RUN));
    s_pad(buf, p, 15U);
    ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR3_Y, buf, g_hold ? T->warn : T->muted, T->panel, 1U);
    return;
  }

  /* ---- MODOS LOGMAG y PHASE: Fase + IL / BW ---- */
  float ph = g_s21_ph[idx];
  p = 0U;
  if (ph >= 0.0f) { buf[p++] = '+'; buf[p] = '\0'; }
  p = s_fixed(buf, p, sizeof(buf), ph, 0U);
  p = s_str(buf, p, sizeof(buf), "deg");
  s_pad(buf, p, 7U);
  ili9341_draw_string(S21_HDR_SEC_X, S21_HDR_PH_Y, buf, T->text, T->panel, 1U);

  if (g_has_trace != 0U)
  {
    p = s_str(buf, 0U, sizeof(buf), "IL:");
    p = s_fixed(buf, p, sizeof(buf), g_peak_db, 1U);
    p = s_str(buf, p, sizeof(buf), "dB");
    s_pad(buf, p, 15U);
    ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR1_Y, buf, T->good, T->panel, 1U);

    if (g_has_bw != 0U)
    {
      s21_fmt_bw(buf, sizeof(buf), g_bw_hz);
      ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR2_Y, buf, T->accent_text, T->panel, 1U);
    }
    else
    {
      ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR2_Y, "BW: ---        ", T->muted, T->panel, 1U);
    }
  }
  else
  {
    ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR1_Y, TR(STR_SWEEPING),    T->accent_text, T->panel, 1U);
    ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR2_Y, "BW: ---        ",   T->muted,       T->panel, 1U);
  }

  const char *st_txt = g_hold ? TR(STR_BADGE_HOLD) : TR(STR_BADGE_RUN);
  const char *md_txt = (g_mode == S21_MODE_PHASE) ? "PHASE " : "LOGMAG";
  p = s_str(buf, 0U, sizeof(buf), md_txt);
  p = s_str(buf, p, sizeof(buf), " ");
  p = s_str(buf, p, sizeof(buf), st_txt);
  s_pad(buf, p, 15U);
  ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR3_Y, buf, g_hold ? T->warn : T->muted, T->panel, 1U);
}

static void s21_draw_marker(uint32_t idx)
{
  uint16_t mcol = g_mkr_manual ? RGB565_MAGENTA : RGB565_CYAN;
  uint16_t mx   = g_s21_x[idx];
  uint16_t my   = g_s21_curr_y[idx];
  s21_draw_marker_box(mx, my, 1U, mcol);
  g_prev_mkr_idx = idx;
  g_prev_mkr_x   = mx;
  g_prev_mkr_y   = my;
  g_has_mkr      = 1U;
  s21_draw_header_readout(idx);
}

static void s21_draw_plot_static(void)
{
  const dt_theme_t *T = theme_current();
  char buf[16];

  ili9341_fill_screen(T->bg);
  s21_draw_status_bar(TR(STR_HDR_S21));

  /* Encabezado compacto */
  ili9341_fill_rect(0U, DT_STATUS_H, LCD_WIDTH, (uint16_t)(S21_HDR_BOTTOM - DT_STATUS_H - 1U), T->panel);
  ili9341_fill_rect(0U, (uint16_t)(S21_HDR_BOTTOM - 1U), LCD_WIDTH, 1U, T->border);
  ili9341_fill_rect(S21_HDR_DIV_X, (uint16_t)(DT_STATUS_H + 2U), 1U,
                    (uint16_t)(S21_HDR_BOTTOM - DT_STATUS_H - 5U), T->rule);

  /* Etiquetas eje Y izquierdo (y eje derecho SWR en modo S21+SWR) */
  static const char *const db_lbl[5]  = { "  0", "-20", "-40", "-60", "-80" };
  static const char *const ph_lbl[5]  = { "+180", " +90", "   0", " -90", "-180" };
  static const char *const z_lbl[5]   = { "10k", " 1k", "100", " 10", "  1" };
  static const char *const swr_lbl[5] = { "5", "4", "3", "2", "1" };

  for (uint8_t d = 0U; d < 5U; d++)
  {
    uint16_t gy = (uint16_t)(S21_PLOT_TOP + d * S21_PLOT_ROW_STEP);
    if (d > 0U && d < 4U)
    {
      if (g_mode == S21_MODE_PHASE && d == 2U)
      {
        for (uint16_t x = S21_PLOT_LEFT + 1U; x < (S21_PLOT_LEFT + S21_PLOT_WIDTH); x++)
        {
          if (((x - S21_PLOT_LEFT) & 5U) < 3U)
          {
            ili9341_draw_pixel(x, gy, T->muted);
          }
        }
      }
      else
      {
        ili9341_fill_rect((uint16_t)(S21_PLOT_LEFT + 1U), gy, (uint16_t)(S21_PLOT_WIDTH - 1U), 1U, T->rule);
      }
    }
    uint16_t ly = (gy > 4U) ? (uint16_t)(gy - 4U) : 0U;
    if (g_mode == S21_MODE_PHASE)
    {
      ili9341_draw_string(S21_YLBL_PH_X, ly, ph_lbl[d], T->muted, T->bg, 1U);
    }
    else if (g_mode == S21_MODE_ZSER)
    {
      ili9341_draw_string(S21_YLBL_X, ly, z_lbl[d], T->muted, T->bg, 1U);
    }
    else
    {
      ili9341_draw_string(S21_YLBL_X, ly, db_lbl[d], T->muted, T->bg, 1U);
    }

    if (g_mode == S21_MODE_DUAL)
    {
      ili9341_draw_string(S21_SWR_LBL_X, ly, swr_lbl[d], RGB565_CYAN, T->bg, 1U);
    }
  }

  /* Divisiones verticales (4 columnas exactas) */
  for (uint8_t v = 1U; v <= 3U; v++)
  {
    uint16_t gx = (uint16_t)(S21_PLOT_LEFT + v * S21_PLOT_COL_STEP);
    ili9341_fill_rect(gx, (uint16_t)(S21_PLOT_TOP + 1U), 1U, (uint16_t)(S21_PLOT_HEIGHT - 1U), T->rule);
  }

  /* Marco de la grafica */
  ili9341_draw_rect(S21_PLOT_LEFT, S21_PLOT_TOP, (uint16_t)(S21_PLOT_WIDTH + 1U),
                    (uint16_t)(S21_PLOT_HEIGHT + 1U), T->border);

  /* Etiquetas eje X: f_start, span, f_stop */
  s21_fmt_freq_axis(buf, sizeof(buf), g_f_start);
  ili9341_draw_string(S21_PLOT_LEFT, S21_XAXIS_Y, buf, T->muted, T->bg, 1U);

  uint32_t span_hz = g_f_stop - g_f_start;
  char sbuf[16];
  uint32_t sp = s_str(sbuf, 0U, sizeof(sbuf), "S:");
  if (span_hz < 1000000UL)
  {
    sp = s_uint(sbuf, sp, sizeof(sbuf), (span_hz + 500UL) / 1000UL);
    (void)s_str(sbuf, sp, sizeof(sbuf), "k");
  }
  else
  {
    sp = s_fixed(sbuf, sp, sizeof(sbuf), (float)span_hz * 1e-6f, (span_hz < 10000000UL) ? 1U : 0U);
    (void)s_str(sbuf, sp, sizeof(sbuf), "M");
  }
  uint16_t sw = (uint16_t)(s_len(sbuf) * 8U);
  ili9341_draw_string((uint16_t)(S21_PLOT_LEFT + (S21_PLOT_WIDTH - sw) / 2U), S21_XAXIS_Y, sbuf, T->muted, T->bg, 1U);

  s21_fmt_freq_axis(buf, sizeof(buf), g_f_stop);
  uint16_t ew = (uint16_t)(s_len(buf) * 8U);
  ili9341_draw_string((uint16_t)(S21_PLOT_LEFT + S21_PLOT_WIDTH - ew), S21_XAXIS_Y, buf, T->muted, T->bg, 1U);

  /* 5 soft keys: RANGE, siguiente modo (PHASE->Z-SER->+SWR->LOGM.), <, >, MENU */
  static const StrId next_mode_lbl[S21_MODE_COUNT] = {
    STR_SK_PHASE, STR_SK_ZSER, STR_SK_DUAL, STR_SK_LOGM
  };
  input_set_softkey_count(5U);
  ui_dt_soft_keys5(TR(STR_SK_RANGE), TR(next_mode_lbl[g_mode]), "  <  ", "  >  ", TR(STR_SK_MENU), 4U);

  if (g_has_trace != 0U)
  {
    s21_draw_header_readout(g_mkr_manual ? g_mkr_idx : s21_auto_marker_idx());
  }
  else
  {
    ili9341_draw_string(S21_HDR_BADGE_X, S21_HDR_R1_Y, TR(STR_S21_BADGE_PEAK), RGB565_CYAN, T->panel, 1U);
    if (g_mode == S21_MODE_ZSER)
    {
      ili9341_draw_string(S21_HDR_BIG_X,   S21_HDR_BIG_Y,  "--- R ",          T->muted,       T->panel, 2U);
      ili9341_draw_string(S21_HDR_ZRX_X,   S21_HDR_SUB1_Y, "R: ---   ",       T->muted,       T->panel, 1U);
      ili9341_draw_string(S21_HDR_ZRX_X,   S21_HDR_SUB2_Y, "X: ---   ",       T->muted,       T->panel, 1U);
      ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR1_Y,  TR(STR_SWEEPING),  T->accent_text, T->panel, 1U);
      ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR2_Y,  "S21: --- dB    ", T->muted,       T->panel, 1U);
    }
    else if (g_mode == S21_MODE_DUAL)
    {
      ili9341_draw_string(S21_HDR_BIG_X,   S21_HDR_BIG_Y,  "---.-dB",         T->muted,       T->panel, 2U);
      ili9341_draw_string(S21_HDR_SEC_X,   S21_HDR_SUB1_Y, g_osl_ok ? "SWR    " : "SWR*   ",
                          g_osl_ok ? RGB565_CYAN : T->warn, T->panel, 1U);
      ili9341_draw_string(S21_HDR_SEC_X,   S21_HDR_SUB2_Y, "-.--   ",         T->muted,       T->panel, 1U);
      ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR1_Y,  TR(STR_SWEEPING),  T->accent_text, T->panel, 1U);
      ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR2_Y,  g_osl_ok ? "OSL:OK  SWR 1-5" : "OSL:RAW (noCal)",
                          g_osl_ok ? RGB565_CYAN : T->warn, T->panel, 1U);
    }
    else
    {
      ili9341_draw_string(S21_HDR_BIG_X,   S21_HDR_BIG_Y,  "---.-dB",         T->muted,       T->panel, 2U);
      ili9341_draw_string(S21_HDR_SEC_X,   S21_HDR_PH_Y,   "---deg ",         T->muted,       T->panel, 1U);
      ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR1_Y,  TR(STR_SWEEPING),  T->accent_text, T->panel, 1U);
      ili9341_draw_string(S21_HDR_RIGHT_X, S21_HDR_RR2_Y,  "BW: ---        ", T->muted,       T->panel, 1U);
    }
  }
}

static void s21_update_ref3db_line(uint16_t new_y)
{
  const dt_theme_t *T = theme_current();
  if (g_ref3db_y == new_y) { return; }

  /* Borra linea anterior restaurando rejilla */
  if (g_ref3db_y != 0U)
  {
    uint16_t old_y = g_ref3db_y;
    g_ref3db_y = 0U;
    for (uint16_t x = S21_PLOT_LEFT + 1U; x < (S21_PLOT_LEFT + S21_PLOT_WIDTH); x++)
    {
      ili9341_draw_pixel(x, old_y, s21_grid_bg_color(x, old_y));
    }
  }

  g_ref3db_y = new_y;
  if ((g_mode == S21_MODE_LOGMAG || g_mode == S21_MODE_DUAL) &&
      g_ref3db_y > S21_PLOT_TOP && g_ref3db_y < S21_PLOT_BOTTOM)
  {
    for (uint16_t x = S21_PLOT_LEFT + 1U; x < (S21_PLOT_LEFT + S21_PLOT_WIDTH); x++)
    {
      if (((x - S21_PLOT_LEFT) & 7U) < 4U)
      {
        ili9341_draw_pixel(x, g_ref3db_y, T->accent);
      }
    }
  }
}

static void s21_redraw_cached_trace(void)
{
  const dt_theme_t *T = theme_current();
  if (g_has_trace == 0U) { return; }

  if ((g_mode == S21_MODE_LOGMAG || g_mode == S21_MODE_DUAL) && g_peak_db > -60.0f)
  {
    s21_update_ref3db_line(s21_db_to_y(g_peak_db - 3.0f));
  }
  else
  {
    s21_update_ref3db_line(0U);
  }

  /* En modo DUAL dibuja primero toda la traza SWR (cian) y encima S21 (amarillo) */
  if (g_mode == S21_MODE_DUAL && g_has_dual_data != 0U)
  {
    for (uint32_t i = 0U; i < S21_POINTS; i++)
    {
      g_swr_curr_y[i] = s21_swr_to_y(g_s11_swr[i]);
      g_swr_prev_y[i] = g_swr_curr_y[i];
      if (i > 0U)
      {
        s21_draw_line_clip((int16_t)g_s21_x[i - 1U], (int16_t)g_swr_curr_y[i - 1U],
                           (int16_t)g_s21_x[i],      (int16_t)g_swr_curr_y[i], 0U, RGB565_CYAN);
      }
    }
  }

  for (uint32_t i = 0U; i < S21_POINTS; i++)
  {
    g_s21_curr_y[i] = s21_val_to_y(i);
    g_s21_prev_y[i] = g_s21_curr_y[i];
    if (i > 0U)
    {
      int16_t dy = (int16_t)g_s21_curr_y[i] - (int16_t)g_s21_curr_y[i - 1U];
      if (g_mode != S21_MODE_PHASE || (dy > -S21_PHASE_JUMP_PX && dy < S21_PHASE_JUMP_PX))
      {
        s21_draw_line_clip((int16_t)g_s21_x[i - 1U], (int16_t)g_s21_curr_y[i - 1U],
                           (int16_t)g_s21_x[i],      (int16_t)g_s21_curr_y[i], 0U, T->trace_color);
      }
    }
  }

  s21_draw_marker(g_mkr_manual ? g_mkr_idx : s21_auto_marker_idx());
}

static void s21_compute_metrics(void)
{
  uint32_t best   = 0U;
  uint32_t best_z = 0U;
  for (uint32_t i = 1U; i < S21_POINTS; i++)
  {
    if (g_s21_db[i] > g_s21_db[best])
    {
      best = i;
    }
    if (g_s21_zmag[i] > g_s21_zmag[best_z])
    {
      best_z = i;
    }
  }

  g_peak_idx = best;
  g_peak_db  = g_s21_db[best];
  g_zmax_idx = best_z;
  g_zmax_ohm = g_s21_zmag[best_z];
  g_zmax_sat = g_s21_zsat[best_z];
  g_has_bw   = 0U;
  g_bw_hz    = 0UL;

  if (g_peak_db <= -60.0f)
  {
    return;
  }

  float thresh = g_peak_db - 3.0f;
  double f_lo  = 0.0;
  double f_hi  = 0.0;
  uint8_t got_lo = 0U;
  uint8_t got_hi = 0U;

  for (int32_t i = (int32_t)best - 1; i >= 0; i--)
  {
    if (g_s21_db[i] <= thresh)
    {
      float y0 = g_s21_db[i];
      float y1 = g_s21_db[i + 1];
      float frac = (y1 > y0 + 1e-4f) ? ((thresh - y0) / (y1 - y0)) : 0.5f;
      if (frac < 0.0f) { frac = 0.0f; }
      if (frac > 1.0f) { frac = 1.0f; }
      double df = (double)(g_f_stop - g_f_start) / (double)(S21_POINTS - 1U);
      f_lo   = (double)g_f_start + ((double)i + (double)frac) * df;
      got_lo = 1U;
      break;
    }
  }

  for (uint32_t i = best + 1U; i < S21_POINTS; i++)
  {
    if (g_s21_db[i] <= thresh)
    {
      float y0 = g_s21_db[i - 1U];
      float y1 = g_s21_db[i];
      float frac = (y0 > y1 + 1e-4f) ? ((y0 - thresh) / (y0 - y1)) : 0.5f;
      if (frac < 0.0f) { frac = 0.0f; }
      if (frac > 1.0f) { frac = 1.0f; }
      double df = (double)(g_f_stop - g_f_start) / (double)(S21_POINTS - 1U);
      f_hi   = (double)g_f_start + ((double)(i - 1U) + (double)frac) * df;
      got_hi = 1U;
      break;
    }
  }

  if (got_lo != 0U && got_hi != 0U && f_hi > f_lo)
  {
    g_has_bw = 1U;
    g_bw_hz  = (uint32_t)(f_hi - f_lo + 0.5);
  }
}

/* ==================== Subpantalla: Selector de rango S21 (8 filas) ==================== */

#ifdef TARGET_SAA2N
#define SR_LIST_Y     28U
#define SR_ROW_H      31U
#define SR_TXT_OFF    11U
#define SR_TXT_X      14U
#else
#define SR_LIST_Y     22U
#define SR_ROW_H      23U
#define SR_TXT_OFF    7U
#define SR_TXT_X      10U
#endif
#define SR_TOTAL_ROWS (2U + BAND_CAL_PRESETS) /* 0=Custom, 1=Banda activa, 2..7=R0..R5 */

static void s21_range_draw(uint8_t active_band_idx)
{
  const dt_theme_t *T = theme_current();
  ili9341_fill_screen(T->bg);
  s21_draw_status_bar(TR(STR_HDR_S21_RANGE));

  for (uint8_t r = 0U; r < SR_TOTAL_ROWS; r++)
  {
    uint16_t y      = (uint16_t)(SR_LIST_Y + r * SR_ROW_H);
    uint8_t  is_sel = (r == g_range_sel) ? 1U : 0U;
    uint16_t bg     = is_sel ? T->panel : T->bg;
    uint16_t fg     = is_sel ? T->accent_text : T->text;

    ili9341_fill_rect(0U, y, LCD_WIDTH, (uint16_t)(SR_ROW_H - 1U), bg);
    ili9341_fill_rect(0U, (uint16_t)(y + SR_ROW_H - 1U), LCD_WIDTH, 1U, T->rule);
    if (is_sel)
    {
      ili9341_fill_rect(0U, y, 5U, (uint16_t)(SR_ROW_H - 1U), T->accent);
    }

    if (r == 0U)
    {
      ili9341_draw_string(SR_TXT_X, (uint16_t)(y + SR_TXT_OFF), TR(STR_S21_CUSTOM_ROW), fg, bg, 1U);
      char cb[20];
      char a[10], b[10];
      s21_fmt_freq_axis(a, sizeof(a), g_cust_start);
      s21_fmt_freq_axis(b, sizeof(b), g_cust_stop);
      uint32_t p = s_str(cb, 0U, sizeof(cb), a);
      p = s_str(cb, p, sizeof(cb), "-");
      (void)s_str(cb, p, sizeof(cb), b);
      uint16_t cw = (uint16_t)(s_len(cb) * 8U);
      ili9341_draw_string((uint16_t)(LCD_WIDTH - 6U - cw), (uint16_t)(y + SR_TXT_OFF), cb, T->accent_text, bg, 1U);
    }
    else if (r == 1U)
    {
      char lb[28];
      uint32_t p = s_str(lb, 0U, sizeof(lb), TR(STR_CAL_ACTIVE_BAND));
      (void)s_str(lb, p, sizeof(lb), bands_name(active_band_idx));
      ili9341_draw_string(SR_TXT_X, (uint16_t)(y + SR_TXT_OFF), lb, fg, bg, 1U);
    }
    else
    {
      const cal_preset_t *cp = bands_cal_preset((uint8_t)(r - 2U));
      ili9341_draw_string(SR_TXT_X, (uint16_t)(y + SR_TXT_OFF), cp->name, fg, bg, 1U);

      uint32_t fl = flash_store_get_s21_flags(cp->slot);
      if ((fl & CAL_S21_FLAG_THRU) != 0UL)
      {
        const char *st = ((fl & CAL_S21_FLAG_ISOLN) != 0UL) ? "S21 +TI" : "S21 +T";
        uint16_t sw = (uint16_t)(s_len(st) * 8U);
        ili9341_draw_string((uint16_t)(LCD_WIDTH - 8U - sw), (uint16_t)(y + SR_TXT_OFF), st, T->good, bg, 1U);
      }
      else
      {
        const char *rw = "RAW";
        uint16_t sw = (uint16_t)(s_len(rw) * 8U);
        ili9341_draw_string((uint16_t)(LCD_WIDTH - 8U - sw), (uint16_t)(y + SR_TXT_OFF), rw, T->muted, bg, 1U);
      }
    }
  }

  input_set_softkey_count(4U);
  ui_dt_soft_keys("  ^  ", "  v  ", " OK  ", TR(STR_SK_BACK), 2U);
}

/* ==================== Subpantalla: Teclado numerico Start / Stop ==================== */

#ifdef TARGET_SAA2N
#define SKP_BOX_X     12U
#define SKP_BOX_Y     28U
#define SKP_BOX_W     456U
#define SKP_BOX_H     48U
#define SKP_TXT_X     24U
#define SKP_TXT_Y     34U
#define SKP_HINT_Y    60U
#define SKP_GRID_X    10U
#define SKP_GRID_Y    82U
#define SKP_KEY_W     110U
#define SKP_KEY_H     62U
#define SKP_GAP_X     6U
#define SKP_GAP_Y     6U
#else
#define SKP_BOX_X     8U
#define SKP_BOX_Y     23U
#define SKP_BOX_W     304U
#define SKP_BOX_H     38U
#define SKP_TXT_X     16U
#define SKP_TXT_Y     28U
#define SKP_HINT_Y    49U
#define SKP_GRID_X    4U
#define SKP_GRID_Y    65U
#define SKP_KEY_W     76U
#define SKP_KEY_H     44U
#define SKP_GAP_X     2U
#define SKP_GAP_Y     4U
#endif

static const char g_skp_chars[12] = {
  '1', '2', '3', '<',
  '4', '5', '6', '.',
  '7', '8', '9', '0'
};

static const char *const g_skp_labels[12] = {
  "1", "2", "3", "<-",
  "4", "5", "6", ".",
  "7", "8", "9", "0"
};

static void s21_kp_draw(void)
{
  const dt_theme_t *T = theme_current();
  uint8_t is_stop = (g_sub == S21_SUB_KP_STOP) ? 1U : 0U;

  ili9341_fill_screen(T->bg);
  s21_draw_status_bar(is_stop ? TR(STR_HDR_S21_STOP) : TR(STR_HDR_S21_START));

  ili9341_fill_rect(SKP_BOX_X, SKP_BOX_Y, SKP_BOX_W, SKP_BOX_H, T->panel);
  ili9341_draw_rect(SKP_BOX_X, SKP_BOX_Y, SKP_BOX_W, SKP_BOX_H,
                    (g_kp_err != 0) ? T->warn : T->accent);

  char disp[S21_KP_MAX_LEN + 3U];
  uint32_t p = s_str(disp, 0U, sizeof(disp), g_kp_buf);
  (void)s_str(disp, p, sizeof(disp), "_");
  ili9341_draw_string(SKP_TXT_X, SKP_TXT_Y, disp, T->strong, T->panel, 2U);

  if (g_kp_err != 0)
  {
    ili9341_draw_string(SKP_TXT_X, SKP_HINT_Y, g_kp_err, T->warn, T->panel, 1U);
  }
  else
  {
    ili9341_draw_string(SKP_TXT_X, SKP_HINT_Y,
                        is_stop ? TR(STR_S21_STOP_HINT) : TR(STR_S21_START_HINT),
                        T->muted, T->panel, 1U);
  }

  for (uint8_t i = 0U; i < 12U; i++)
  {
    uint8_t  col    = (uint8_t)(i % 4U);
    uint8_t  row    = (uint8_t)(i / 4U);
    uint16_t kx     = (uint16_t)(SKP_GRID_X + col * (SKP_KEY_W + SKP_GAP_X));
    uint16_t ky     = (uint16_t)(SKP_GRID_Y + row * (SKP_KEY_H + SKP_GAP_Y));
    uint8_t  is_sel = (g_kp_sel == i) ? 1U : 0U;
    uint16_t bg     = is_sel ? T->accent    : T->panel;
    uint16_t fg     = is_sel ? T->on_accent : ((g_skp_chars[i] == '<') ? T->warn : T->strong);

    ili9341_fill_rect(kx, ky, SKP_KEY_W, SKP_KEY_H, bg);
    if (!is_sel) { ili9341_draw_rect(kx, ky, SKP_KEY_W, SKP_KEY_H, T->border); }

    uint16_t tw = (uint16_t)(s_len(g_skp_labels[i]) * 16U);
    ili9341_draw_string((uint16_t)(kx + (SKP_KEY_W - tw) / 2U),
                        (uint16_t)(ky + (SKP_KEY_H - 16U) / 2U),
                        g_skp_labels[i], fg, bg, 2U);
  }

  uint8_t acc = 3U;
  if (g_kp_sel == 12U)      { acc = 0U; }
  else if (g_kp_sel == 13U) { acc = 2U; }
  else if (g_kp_sel == 14U) { acc = 3U; }

  input_set_softkey_count(4U);
  ui_dt_soft_keys(TR(STR_SK_BACK), TR(STR_SK_CLR), " kHz ", " MHz ", acc);
}

static uint32_t s21_kp_parse_hz(uint32_t unit_hz)
{
  uint64_t whole = 0ULL;
  uint64_t frac  = 0ULL;
  uint64_t div   = 1ULL;
  uint8_t  point = 0U;
  uint8_t  digs  = 0U;

  for (const char *s = g_kp_buf; *s != '\0'; s++)
  {
    if (*s == '.') { point = 1U; continue; }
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
    if (whole > 100000000ULL) { return 0UL; }
  }
  if (digs == 0U) { return 0UL; }
  uint64_t hz = whole * (uint64_t)unit_hz + (frac * (uint64_t)unit_hz) / div;
  if (hz > 0xFFFFFFFFULL) { return 0UL; }
  return (uint32_t)hz;
}

static void s21_kp_press(char c)
{
  size_t n = strlen(g_kp_buf);
  g_kp_err = 0;

  if (c == '<')
  {
    if (n > 0U) { g_kp_buf[n - 1U] = '\0'; }
  }
  else if (c == '.')
  {
    if (strchr(g_kp_buf, '.') == 0 && n < S21_KP_MAX_LEN)
    {
      g_kp_buf[n]      = '.';
      g_kp_buf[n + 1U] = '\0';
    }
  }
  else if (n < S21_KP_MAX_LEN)
  {
    g_kp_buf[n]      = c;
    g_kp_buf[n + 1U] = '\0';
  }
}

static void s21_kp_commit(uint32_t unit_hz, uint8_t active_band_idx, uint32_t now_ms)
{
  uint32_t f = s21_kp_parse_hz(unit_hz);
  if (f < S21_FREQ_MIN_HZ)
  {
    g_kp_err = TR(STR_KP_ERR_LOW);
    s21_kp_draw();
    return;
  }
  if (f > S21_FREQ_MAX_HZ)
  {
    g_kp_err = TR(STR_KP_ERR_HIGH);
    s21_kp_draw();
    return;
  }

  if (g_sub == S21_SUB_KP_START)
  {
    if (f > (S21_FREQ_MAX_HZ - S21_MIN_SPAN_HZ))
    {
      g_kp_err = TR(STR_KP_ERR_HIGH);
      s21_kp_draw();
      return;
    }
    g_kp_tmp_start = f;
    g_kp_buf[0]    = '\0';
    g_kp_err       = 0;
    g_kp_sel       = 0U;
    g_sub          = S21_SUB_KP_STOP;
    input_screen_lockout(now_ms, 220U);
    s21_kp_draw();
    return;
  }

  /* Validacion de Stop >= Start + 1 kHz */
  if (f < (g_kp_tmp_start + S21_MIN_SPAN_HZ))
  {
    g_kp_err = TR(STR_S21_ERR_SPAN);
    s21_kp_draw();
    return;
  }

  g_cust_start = g_kp_tmp_start;
  g_cust_stop  = f;
  g_range_src  = 0U;
  g_sub        = S21_SUB_PLOT;
  g_hold       = 0U;
  s21_apply_range_source(active_band_idx);
  input_set_drag_mode(1U);
  input_screen_lockout(now_ms, 220U);
  s21_draw_plot_static();
}

/* ==================== API Publica ==================== */

void s21_view_enter(uint8_t active_band_idx, uint32_t now_ms)
{
  if (g_inited == 0U)
  {
    for (uint32_t i = 0U; i < S21_POINTS; i++)
    {
      g_s21_x[i]      = (uint16_t)(S21_PLOT_LEFT + (i * S21_PLOT_WIDTH) / (S21_POINTS - 1U));
      g_s21_db[i]     = -80.0f;
      g_s21_ph[i]     = 0.0f;
      g_s21_r[i]      = 0.0f;
      g_s21_x_im[i]   = 0.0f;
      g_s21_zmag[i]   = 0.0f;
      g_s21_zsat[i]   = 0U;
      g_s11_swr[i]    = 1.0f;
      g_s21_prev_y[i] = S21_PLOT_BOTTOM;
      g_s21_curr_y[i] = S21_PLOT_BOTTOM;
      g_swr_prev_y[i] = S21_PLOT_BOTTOM;
      g_swr_curr_y[i] = S21_PLOT_BOTTOM;
      g_s21_pt_cal[i] = 0U;
      g_s11_pt_cal[i] = 0U;
    }
    g_inited = 1U;
  }

  g_sub  = S21_SUB_PLOT;
  g_hold = 0U;
  s21_apply_range_source(active_band_idx);
  input_set_drag_mode(1U);
  input_screen_lockout(now_ms, 220U);
  s21_draw_plot_static();
}

s21_act_t s21_view_handle(input_event_t ev, uint8_t active_band_idx, uint32_t now_ms)
{
  /* ---------- 1. Teclado numerico Start / Stop ---------- */
  if (g_sub == S21_SUB_KP_START || g_sub == S21_SUB_KP_STOP)
  {
    if (ev.type == IN_BACK || (ev.type == IN_SOFTKEY && ev.key_idx == 0U))
    {
      if (g_sub == S21_SUB_KP_STOP)
      {
        g_sub       = S21_SUB_KP_START;
        g_kp_buf[0] = '\0';
        g_kp_err    = 0;
        g_kp_sel    = 0U;
        input_screen_lockout(now_ms, 220U);
        s21_kp_draw();
      }
      else
      {
        g_sub = S21_SUB_RANGE;
        input_screen_lockout(now_ms, 220U);
        s21_range_draw(active_band_idx);
      }
      return S21_ACT_NONE;
    }
    if (ev.type == IN_SOFTKEY && ev.key_idx == 1U)
    {
      g_kp_buf[0] = '\0';
      g_kp_err    = 0;
      s21_kp_draw();
      return S21_ACT_NONE;
    }
    if (ev.type == IN_SOFTKEY && ev.key_idx == 2U)
    {
      s21_kp_commit(1000UL, active_band_idx, now_ms);
      return S21_ACT_NONE;
    }
    if (ev.type == IN_SOFTKEY && ev.key_idx == 3U)
    {
      s21_kp_commit(1000000UL, active_band_idx, now_ms);
      return S21_ACT_NONE;
    }
    if (ev.type == IN_PREV)
    {
      g_kp_sel = (g_kp_sel == 0U) ? 14U : (uint8_t)(g_kp_sel - 1U);
      s21_kp_draw();
      return S21_ACT_NONE;
    }
    if (ev.type == IN_NEXT)
    {
      g_kp_sel = (uint8_t)((g_kp_sel + 1U) % 15U);
      s21_kp_draw();
      return S21_ACT_NONE;
    }
    if (ev.type == IN_CLICK)
    {
      if (g_kp_sel < 12U)
      {
        s21_kp_press(g_skp_chars[g_kp_sel]);
        s21_kp_draw();
      }
      else if (g_kp_sel == 12U)
      {
        g_sub = S21_SUB_RANGE;
        input_screen_lockout(now_ms, 220U);
        s21_range_draw(active_band_idx);
      }
      else if (g_kp_sel == 13U)
      {
        s21_kp_commit(1000UL, active_band_idx, now_ms);
      }
      else
      {
        s21_kp_commit(1000000UL, active_band_idx, now_ms);
      }
      return S21_ACT_NONE;
    }
    if (ev.type == IN_TAP)
    {
      if (ev.y >= SKP_GRID_Y && ev.y < (uint16_t)(SKP_GRID_Y + 3U * (SKP_KEY_H + SKP_GAP_Y)) &&
          ev.x >= SKP_GRID_X)
      {
        uint8_t col = (uint8_t)((ev.x - SKP_GRID_X) / (SKP_KEY_W + SKP_GAP_X));
        uint8_t row = (uint8_t)((ev.y - SKP_GRID_Y) / (SKP_KEY_H + SKP_GAP_Y));
        if (col < 4U && row < 3U)
        {
          uint8_t idx = (uint8_t)(row * 4U + col);
          g_kp_sel    = idx;
          s21_kp_press(g_skp_chars[idx]);
          s21_kp_draw();
        }
      }
    }
    return S21_ACT_NONE;
  }

  /* ---------- 2. Selector de rango S21 ---------- */
  if (g_sub == S21_SUB_RANGE)
  {
    uint8_t choose_now = 0U;

    if (ev.type == IN_BACK || (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
    {
      g_sub = S21_SUB_PLOT;
      input_set_drag_mode(1U);
      input_screen_lockout(now_ms, 220U);
      s21_draw_plot_static();
      s21_redraw_cached_trace();
      return S21_ACT_NONE;
    }
    if (ev.type == IN_PREV || (ev.type == IN_SOFTKEY && ev.key_idx == 0U))
    {
      g_range_sel = (g_range_sel == 0U) ? (uint8_t)(SR_TOTAL_ROWS - 1U) : (uint8_t)(g_range_sel - 1U);
      s21_range_draw(active_band_idx);
      return S21_ACT_NONE;
    }
    if (ev.type == IN_NEXT || (ev.type == IN_SOFTKEY && ev.key_idx == 1U))
    {
      g_range_sel = (uint8_t)((g_range_sel + 1U) % SR_TOTAL_ROWS);
      s21_range_draw(active_band_idx);
      return S21_ACT_NONE;
    }
    if (ev.type == IN_CLICK || (ev.type == IN_SOFTKEY && ev.key_idx == 2U))
    {
      choose_now = 1U;
    }
    else if (ev.type == IN_TAP)
    {
      if (ev.y >= SR_LIST_Y && ev.y < (uint16_t)(SR_LIST_Y + SR_TOTAL_ROWS * SR_ROW_H))
      {
        g_range_sel = (uint8_t)((ev.y - SR_LIST_Y) / SR_ROW_H);
        choose_now  = 1U;
      }
    }

    if (choose_now != 0U)
    {
      if (g_range_sel == 0U)
      {
        g_kp_buf[0] = '\0';
        g_kp_err    = 0;
        g_kp_sel    = 0U;
        g_sub       = S21_SUB_KP_START;
        input_set_drag_mode(0U);
        input_screen_lockout(now_ms, 220U);
        s21_kp_draw();
      }
      else
      {
        g_range_src = g_range_sel;
        g_sub       = S21_SUB_PLOT;
        g_hold      = 0U;
        s21_apply_range_source(active_band_idx);
        input_set_drag_mode(1U);
        input_screen_lockout(now_ms, 220U);
        s21_draw_plot_static();
      }
    }
    return S21_ACT_NONE;
  }

  /* ---------- 3. Grafica principal 09 S21 / Filter ---------- */
  if (ev.type == IN_BACK || (ev.type == IN_SOFTKEY && ev.key_idx == 4U))
  {
    input_set_softkey_count(4U);
    return S21_ACT_EXIT_MENU;
  }

  if (ev.type == IN_SOFTKEY && ev.key_idx == 0U)
  {
    /* Abrir selector de rango */
    g_range_sel = g_range_src;
    g_sub       = S21_SUB_RANGE;
    input_set_drag_mode(0U);
    input_screen_lockout(now_ms, 220U);
    s21_range_draw(active_band_idx);
    return S21_ACT_NONE;
  }

  if (ev.type == IN_SOFTKEY && ev.key_idx == 1U)
  {
    /* Cicla entre 4 modos: LOGMAG -> PHASE -> Z-SER -> S21+SWR -> LOGMAG */
    g_mode     = (s21_mode_t)((g_mode + 1U) % S21_MODE_COUNT);
    g_ref3db_y = 0U;
    g_has_mkr  = 0U;
    if (g_mode == S21_MODE_DUAL && g_has_dual_data == 0U)
    {
      g_sweep_idx = 0U;
      g_has_trace = 0U;
    }
    input_screen_lockout(now_ms, 200U);
    s21_draw_plot_static();
    s21_redraw_cached_trace();
    return S21_ACT_NONE;
  }

  if (ev.type == IN_CLICK)
  {
    /* CENTER corto alterna RUN / HOLD */
    g_hold = (uint8_t)(!g_hold);
    s21_draw_status_bar(TR(STR_HDR_S21));
    if (g_has_trace != 0U)
    {
      s21_draw_header_readout(g_mkr_manual ? g_mkr_idx : s21_auto_marker_idx());
    }
    return S21_ACT_NONE;
  }

  if (ev.type == IN_HEADER_TAP || (ev.type == IN_TAP && ev.y < S21_HDR_BOTTOM))
  {
    /* Tocar barra superior o encabezado vuelve a marcador automatico [PEAK] */
    if (g_mkr_manual != 0U)
    {
      g_mkr_manual = 0U;
      s21_erase_marker();
      if (g_has_trace != 0U)
      {
        s21_draw_marker(s21_auto_marker_idx());
      }
    }
    return S21_ACT_NONE;
  }

  if (ev.type == IN_PREV || ev.type == IN_NEXT ||
      (ev.type == IN_SOFTKEY && (ev.key_idx == 2U || ev.key_idx == 3U)))
  {
    uint8_t  go_left = (ev.type == IN_PREV || (ev.type == IN_SOFTKEY && ev.key_idx == 2U)) ? 1U : 0U;
    uint32_t cur     = g_mkr_manual ? g_mkr_idx : (g_has_trace ? s21_auto_marker_idx() : 0U);
    uint32_t stp     = (ev.type == IN_PREV || ev.type == IN_NEXT) ? (uint32_t)ev.repeat : 1U;
    if (stp == 0U) { stp = 1U; }

    if (go_left != 0U)
    {
      cur = (cur > stp) ? (cur - stp) : 0U;
    }
    else
    {
      cur = (cur + stp < S21_POINTS) ? (cur + stp) : (S21_POINTS - 1U);
    }
    g_mkr_manual = 1U;
    g_mkr_idx    = cur;
    s21_erase_marker();
    if (g_has_trace != 0U || g_mkr_idx < g_sweep_idx)
    {
      s21_draw_marker(g_mkr_idx);
    }
    return S21_ACT_NONE;
  }

  if (ev.type == IN_TAP &&
      ev.y >= S21_PLOT_TOP && ev.y <= S21_PLOT_BOTTOM &&
      ev.x >= S21_PLOT_LEFT && ev.x <= (S21_PLOT_LEFT + S21_PLOT_WIDTH))
  {
    uint32_t idx = ((uint32_t)(ev.x - S21_PLOT_LEFT) * (S21_POINTS - 1U) + (S21_PLOT_WIDTH / 2U)) / S21_PLOT_WIDTH;
    if (idx >= S21_POINTS) { idx = S21_POINTS - 1U; }
    if (g_mkr_manual == 0U || idx != g_mkr_idx)
    {
      g_mkr_manual = 1U;
      g_mkr_idx    = idx;
      s21_erase_marker();
      if (g_has_trace != 0U || idx < g_sweep_idx)
      {
        s21_draw_marker(g_mkr_idx);
      }
    }
  }

  return S21_ACT_NONE;
}

void s21_view_sweep_step(void (*delay_fn)(uint32_t ms))
{
  if (g_sub != S21_SUB_PLOT || g_hold != 0U)
  {
    return;
  }

  uint32_t freq_hz = s21_point_freq(g_sweep_idx);
  (void)rf_rx_set_freq(freq_hz);
  if (delay_fn != 0)
  {
    delay_fn(rf_rx_recommended_settle_ms((g_sweep_idx == 0U) ? 1U : 0U));
  }

  rf_rx_s21_t m21;
  if (g_mode == S21_MODE_DUAL)
  {
    rf_rx_s11_t m11;
    rf_rx_measure_s11_s21(&m11, &m21, S21_AVG_COUNT);
    cal_cpx_t raw11 = { m11.re, m11.im };
    cal_cpx_t gamma = (g_s11_pt_cal[g_sweep_idx] != 0U) ? cal_osl_apply(g_sweep_idx, raw11) : raw11;
    g_s11_swr[g_sweep_idx]    = cal_gamma_to_vswr(gamma);
    g_swr_curr_y[g_sweep_idx] = s21_swr_to_y(g_s11_swr[g_sweep_idx]);
  }
  else
  {
    rf_rx_measure_s21(&m21, S21_AVG_COUNT);
  }

  cal_cpx_t raw = { m21.re, m21.im };
  cal_cpx_t s21 = (g_s21_pt_cal[g_sweep_idx] != 0U) ? cal_s21_apply(g_sweep_idx, raw) : raw;

  g_s21_db[g_sweep_idx] = cal_s21_to_db(s21);
  g_s21_ph[g_sweep_idx] = cal_s21_to_phase_deg(s21);

  float zr = 0.0f, zx = 0.0f, zm = 0.0f;
  uint8_t z_ok = cal_s21_to_z_series(s21, (float)cal_get_ref_z0(), &zr, &zx, &zm);
  g_s21_r[g_sweep_idx]    = zr;
  g_s21_x_im[g_sweep_idx] = zx;
  g_s21_zmag[g_sweep_idx] = zm;
  g_s21_zsat[g_sweep_idx] = (z_ok != 0U) ? 0U : 1U;

  g_s21_curr_y[g_sweep_idx] = s21_val_to_y(g_sweep_idx);

  /* Refresco segmento a segmento sin parpadeo (borrando primero ambas trazas en DUAL) */
  if (g_sweep_idx > 0U)
  {
    const dt_theme_t *T = theme_current();
    if (g_has_trace != 0U)
    {
      int16_t pd = (int16_t)g_s21_prev_y[g_sweep_idx] - (int16_t)g_s21_prev_y[g_sweep_idx - 1U];
      if (g_mode != S21_MODE_PHASE || (pd > -S21_PHASE_JUMP_PX && pd < S21_PHASE_JUMP_PX))
      {
        s21_draw_line_clip((int16_t)g_s21_x[g_sweep_idx - 1U], (int16_t)g_s21_prev_y[g_sweep_idx - 1U],
                           (int16_t)g_s21_x[g_sweep_idx],      (int16_t)g_s21_prev_y[g_sweep_idx],
                           1U, T->bg);
      }
      if (g_mode == S21_MODE_DUAL && g_has_dual_data != 0U)
      {
        s21_draw_line_clip((int16_t)g_s21_x[g_sweep_idx - 1U], (int16_t)g_swr_prev_y[g_sweep_idx - 1U],
                           (int16_t)g_s21_x[g_sweep_idx],      (int16_t)g_swr_prev_y[g_sweep_idx],
                           1U, T->bg);
      }
    }

    if (g_mode == S21_MODE_DUAL)
    {
      s21_draw_line_clip((int16_t)g_s21_x[g_sweep_idx - 1U], (int16_t)g_swr_curr_y[g_sweep_idx - 1U],
                         (int16_t)g_s21_x[g_sweep_idx],      (int16_t)g_swr_curr_y[g_sweep_idx],
                         0U, RGB565_CYAN);
      g_swr_prev_y[g_sweep_idx - 1U] = g_swr_curr_y[g_sweep_idx - 1U];
    }

    int16_t cd = (int16_t)g_s21_curr_y[g_sweep_idx] - (int16_t)g_s21_curr_y[g_sweep_idx - 1U];
    if (g_mode != S21_MODE_PHASE || (cd > -S21_PHASE_JUMP_PX && cd < S21_PHASE_JUMP_PX))
    {
      s21_draw_line_clip((int16_t)g_s21_x[g_sweep_idx - 1U], (int16_t)g_s21_curr_y[g_sweep_idx - 1U],
                         (int16_t)g_s21_x[g_sweep_idx],      (int16_t)g_s21_curr_y[g_sweep_idx],
                         0U, T->trace_color);
    }

    g_s21_prev_y[g_sweep_idx - 1U] = g_s21_curr_y[g_sweep_idx - 1U];
  }

  g_sweep_idx++;
  if (g_sweep_idx >= S21_POINTS)
  {
    g_s21_prev_y[S21_POINTS - 1U] = g_s21_curr_y[S21_POINTS - 1U];
    if (g_mode == S21_MODE_DUAL)
    {
      g_swr_prev_y[S21_POINTS - 1U] = g_swr_curr_y[S21_POINTS - 1U];
      g_has_dual_data = 1U;
    }
    g_has_trace = 1U;
    g_sweep_idx = 0U;

    s21_compute_metrics();
    if ((g_mode == S21_MODE_LOGMAG || g_mode == S21_MODE_DUAL) && g_peak_db > -60.0f)
    {
      s21_update_ref3db_line(s21_db_to_y(g_peak_db - 3.0f));
    }
    else
    {
      s21_update_ref3db_line(0U);
    }

    s21_erase_marker();
    s21_draw_marker(g_mkr_manual ? g_mkr_idx : s21_auto_marker_idx());
  }
}
