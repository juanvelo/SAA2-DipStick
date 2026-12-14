/**
  * @file     antenna_check.c
  * @brief    Matematica exacta de dt_analyzer.c y renderizador horizontal 320x240
  *           para Antenna Check usando los 5 temas de color DipStick.
  */

#include "antenna_check.h"
#include "lang.h"
#include "bands.h"
#include "themes.h"
#include "ui_menu.h"
#include "ili9341.h"

static uint32_t append_str(char *dst, uint32_t pos, uint32_t cap, const char *s)
{
  while (*s != '\0' && pos + 1U < cap)
  {
    dst[pos++] = *s++;
  }
  dst[pos] = '\0';
  return pos;
}

static uint32_t append_uint(char *dst, uint32_t pos, uint32_t cap, uint32_t v)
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

static uint32_t append_fixed(char *dst, uint32_t pos, uint32_t cap, float v, uint8_t dec)
{
  if (v < 0.0f)
  {
    if (pos + 1U < cap) { dst[pos++] = '-'; }
    v = -v;
  }
  uint32_t scale = 1UL;
  for (uint8_t i = 0U; i < dec; i++) { scale *= 10UL; }
  uint32_t scaled = (uint32_t)(v * (float)scale + 0.5f);
  pos = append_uint(dst, pos, cap, scaled / scale);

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

/* Formatea frecuencia en MHz con aritmetica entera exacta a 3 decimales (resolucion 1 kHz) */
static uint32_t append_mhz3(char *dst, uint32_t pos, uint32_t cap, uint32_t hz)
{
  uint32_t khz  = (hz + 500UL) / 1000UL;
  uint32_t mhz  = khz / 1000UL;
  uint32_t frac = khz % 1000UL;

  pos = append_uint(dst, pos, cap, mhz);
  if (pos + 1U < cap) { dst[pos++] = '.'; }
  if (pos + 1U < cap) { dst[pos++] = (char)('0' + ((frac / 100UL) % 10UL)); }
  if (pos + 1U < cap) { dst[pos++] = (char)('0' + ((frac / 10UL)  % 10UL)); }
  if (pos + 1U < cap) { dst[pos++] = (char)('0' + (frac % 10UL)); }
  dst[pos] = '\0';
  return pos;
}

static uint32_t append_freq_short(char *dst, uint32_t pos, uint32_t cap, uint32_t hz)
{
  if (hz >= 1000000UL)
  {
    pos = append_mhz3(dst, pos, cap, hz);
    return append_str(dst, pos, cap, "M");
  }
  if (hz >= 1000UL)
  {
    uint8_t dec = (hz >= 100000UL) ? 0U : 1U;
    pos = append_fixed(dst, pos, cap, (float)hz * 1e-3f, dec);
    return append_str(dst, pos, cap, "k");
  }
  pos = append_uint(dst, pos, cap, hz);
  return append_str(dst, pos, cap, "Hz");
}

static void pad_fixed(char *buf, uint32_t pos, uint32_t width)
{
  while (pos < width) { buf[pos++] = ' '; }
  buf[width] = '\0';
}

/* Estrellas DipStick exactas (dt_stars en dt_screens.c / manual pag. 18) */
static uint8_t ac_stars(float swr)
{
  if (!(swr < 3.005f)) { return 0U; }
  if (swr < 1.205f)    { return 5U; }
  if (swr < 1.505f)    { return 4U; }
  if (swr < 2.005f)    { return 3U; }
  if (swr < 2.505f)    { return 2U; }
  return 1U;
}

static uint32_t freq_to_idx(uint32_t f_lo, uint32_t f_hi, uint32_t f, uint32_t n)
{
  if (n < 2U || f_hi <= f_lo || f <= f_lo) { return 0U; }
  if (f >= f_hi) { return n - 1U; }
  uint32_t span = f_hi - f_lo;
  return (uint32_t)(((uint64_t)(f - f_lo) * (n - 1U) + (span / 2U)) / span);
}

static uint32_t idx_to_freq(uint32_t f_lo, uint32_t f_hi, uint32_t idx, uint32_t n)
{
  if (n < 2U) { return f_lo; }
  return f_lo + (uint32_t)(((uint64_t)(f_hi - f_lo) * idx) / (n - 1U));
}

static uint32_t cross_2_to_1(uint32_t f_lo, uint32_t f_hi, const float *vswr,
                             uint32_t i_in, uint32_t i_out, uint32_t n)
{
  float s_in  = vswr[i_in];
  float s_out = vswr[i_out];
  float t     = 0.0f;
  if (s_out > s_in + 1e-4f)
  {
    t = (2.0f - s_in) / (s_out - s_in);
    if (t < 0.0f) { t = 0.0f; }
    if (t > 1.0f) { t = 1.0f; }
  }
  int32_t fi = (int32_t)idx_to_freq(f_lo, f_hi, i_in, n);
  int32_t fo = (int32_t)idx_to_freq(f_lo, f_hi, i_out, n);
  return (uint32_t)(fi + (int32_t)(t * (float)(fo - fi)));
}

static void ac_analyze(uint8_t band_idx, uint32_t target_hz,
                       const float *vswr, const cal_cpx_t *gamma, uint32_t n,
                       ac_analysis_t *out)
{
  uint32_t sw_lo = bands_sweep_lo(band_idx);
  uint32_t sw_hi = bands_sweep_hi(band_idx);
  uint32_t bd_lo = bands_lo(band_idx);
  uint32_t bd_hi = bands_hi(band_idx);

  uint32_t imin = 0U;
  float    smin = vswr[0];
  float    smax = vswr[0];
  for (uint32_t i = 1U; i < n; i++)
  {
    if (vswr[i] < smin) { smin = vswr[i]; imin = i; }
    if (vswr[i] > smax) { smax = vswr[i]; }
  }

  out->swr_min   = smin;
  out->is_open   = (smin >= 9.95f) ? 1U : 0U;
  out->is_flat   = ((smax - smin) < 0.05f) ? 1U : 0U;
  out->dip_below = (imin == 0U) ? 1U : 0U;
  out->dip_above = (imin == n - 1U) ? 1U : 0U;
  out->f_dip     = idx_to_freq(sw_lo, sw_hi, imin, n);

  /* Ajuste parabolico de 3 puntos (dt_analyzer.c) */
  if (!out->is_open && imin > 0U && imin + 1U < n)
  {
    float y0  = vswr[imin - 1U];
    float y1  = smin;
    float y2  = vswr[imin + 1U];
    float den = y0 - 2.0f * y1 + y2;
    if (den > 1e-4f)
    {
      float d = 0.5f * (y0 - y2) / den;
      if (d > -0.5f && d < 0.5f)
      {
        float step_hz = (float)(sw_hi - sw_lo) / (float)(n - 1U);
        out->f_dip = (uint32_t)((int32_t)out->f_dip + (int32_t)(d * step_hz));
      }
    }
  }

  uint32_t t_idx   = freq_to_idx(sw_lo, sw_hi, target_hz, n);
  out->swr_target  = vswr[t_idx];
  out->z_target    = cal_gamma_to_impedance(gamma[t_idx]);
  out->stars       = (out->is_open || out->is_flat) ? 0U : ac_stars(out->swr_target);

  out->swr_edge_lo = vswr[freq_to_idx(sw_lo, sw_hi, bd_lo, n)];
  out->swr_edge_hi = vswr[freq_to_idx(sw_lo, sw_hi, bd_hi, n)];

  /* Ancho de banda 2:1 interpolado */
  out->bw_valid   = 0U;
  out->bw_clipped = 0U;
  out->bw_hz      = 0UL;
  if (!out->is_open && smin <= 2.0f)
  {
    uint32_t l = imin, r = imin;
    while (l > 0U     && vswr[l - 1U] <= 2.0f) { l--; }
    while (r + 1U < n && vswr[r + 1U] <= 2.0f) { r++; }

    uint32_t f_lo, f_hi;
    if (l == 0U)     { f_lo = sw_lo; out->bw_clipped = 1U; }
    else             { f_lo = cross_2_to_1(sw_lo, sw_hi, vswr, l, l - 1U, n); }
    if (r + 1U >= n) { f_hi = sw_hi; out->bw_clipped = 1U; }
    else             { f_hi = cross_2_to_1(sw_lo, sw_hi, vswr, r, r + 1U, n); }

    out->bw_valid = 1U;
    out->bw_hz    = (f_hi > f_lo) ? (f_hi - f_lo) : 0UL;
  }
}

/* ==================== Mini-grafica SWR inferior ==================== */

static uint16_t ac_freq_to_gx(uint32_t sw_lo, uint32_t sw_hi, uint32_t f)
{
  if (sw_hi <= sw_lo || f <= sw_lo) { return AC_GRAPH_X; }
  if (f >= sw_hi) { return (uint16_t)(AC_GRAPH_X + AC_GRAPH_W - 1U); }
  uint32_t dx = (uint32_t)(((uint64_t)(f - sw_lo) * (AC_GRAPH_W - 1U)) / (sw_hi - sw_lo));
  return (uint16_t)(AC_GRAPH_X + dx);
}

static uint16_t ac_swr_to_gy(float swr)
{
  if (swr < 1.0f) { swr = 1.0f; }
  if (swr > 4.0f) { swr = 4.0f; }
  uint16_t dy = (uint16_t)(((swr - 1.0f) * (float)(AC_GRAPH_H - 2U)) / 3.0f + 0.5f);
  return (uint16_t)((AC_GRAPH_Y + AC_GRAPH_H - 1U) - dy);
}

static void ac_draw_mini_graph(uint8_t band_idx, uint32_t target_hz,
                               const float *vswr, uint32_t n, const ac_analysis_t *an)
{
  const dt_theme_t *T = theme_current();
  uint32_t sw_lo = bands_sweep_lo(band_idx);
  uint32_t sw_hi = bands_sweep_hi(band_idx);
  uint16_t bx0   = ac_freq_to_gx(sw_lo, sw_hi, bands_lo(band_idx));
  uint16_t bx1   = ac_freq_to_gx(sw_lo, sw_hi, bands_hi(band_idx));

  ili9341_fill_rect((uint16_t)(AC_GRAPH_X + 1U), (uint16_t)(AC_GRAPH_Y + 1U),
                    (uint16_t)(AC_GRAPH_W - 2U), (uint16_t)(AC_GRAPH_H - 2U), T->bg);
  if (bx1 > bx0)
  {
    ili9341_fill_rect(bx0, (uint16_t)(AC_GRAPH_Y + 1U),
                      (uint16_t)(bx1 - bx0), (uint16_t)(AC_GRAPH_H - 2U), T->band_fill);
  }

  /* Linea punteada 2:1 */
  uint16_t y2 = ac_swr_to_gy(2.0f);
  for (uint16_t x = (uint16_t)(AC_GRAPH_X + 2U); x < (uint16_t)(AC_GRAPH_X + AC_GRAPH_W - 2U); x = (uint16_t)(x + 6U))
  {
    uint16_t seg = (uint16_t)((x + 3U < AC_GRAPH_X + AC_GRAPH_W - 1U) ? 3U : 1U);
    ili9341_fill_rect(x, y2, seg, 1U, T->two_line);
  }
  ili9341_draw_string((uint16_t)(AC_GRAPH_X + 3U), (uint16_t)(y2 - 9U), "2:1", T->two_line, T->bg, 1U);

  /* Bordes verticales de la banda */
  ili9341_fill_rect(bx0, (uint16_t)(AC_GRAPH_Y + 1U), 1U, (uint16_t)(AC_GRAPH_H - 2U), T->accent);
  ili9341_fill_rect(bx1, (uint16_t)(AC_GRAPH_Y + 1U), 1U, (uint16_t)(AC_GRAPH_H - 2U), T->accent);

  /* Linea vertical punteada en TARGET */
  uint16_t tx = ac_freq_to_gx(sw_lo, sw_hi, target_hz);
  for (uint16_t y = (uint16_t)(AC_GRAPH_Y + 2U); y < (uint16_t)(AC_GRAPH_Y + AC_GRAPH_H - 2U); y = (uint16_t)(y + 4U))
  {
    ili9341_fill_rect(tx, y, 1U, 2U, RGB565_CYAN);
  }

  /* Curva SWR */
  if (vswr != 0 && n >= 2U)
  {
    uint16_t px = (uint16_t)(AC_GRAPH_X + 1U);
    uint16_t py = ac_swr_to_gy(vswr[0]);
    for (uint32_t i = 1U; i < n; i++)
    {
      uint16_t cx = (uint16_t)(AC_GRAPH_X + 1U + (i * (AC_GRAPH_W - 3U)) / (n - 1U));
      uint16_t cy = ac_swr_to_gy(vswr[i]);
      ili9341_draw_line((int16_t)px, (int16_t)py, (int16_t)cx, (int16_t)cy, T->trace_color);
      px = cx;
      py = cy;
    }
  }

  /* Linea vertical en f_dip (minimo) */
  if (an != 0 && !an->is_open)
  {
    uint16_t dx = ac_freq_to_gx(sw_lo, sw_hi, an->f_dip);
    ili9341_fill_rect(dx, (uint16_t)(AC_GRAPH_Y + 1U), 2U, (uint16_t)(AC_GRAPH_H - 2U), T->strong);
  }

  ili9341_draw_rect(AC_GRAPH_X, AC_GRAPH_Y, AC_GRAPH_W, AC_GRAPH_H, T->border);
}

static void ac_draw_target_row(uint8_t mode, uint32_t target_hz)
{
  const dt_theme_t *T = theme_current();
  char buf[22];

  /* Etiqueta TARGET / OBJETIVO + [MODO] arriba */
  const char *mn = bands_mode_name(mode);
  uint32_t p = append_str(buf, 0U, sizeof(buf), TR(STR_AC_TARGET_PFX));
  p = append_str(buf, p, sizeof(buf), mn);
  p = append_str(buf, p, sizeof(buf), "]");
  pad_fixed(buf, p, 19U);
  ili9341_draw_string(153U, 118U, buf, T->muted, T->bg, 1U);

  /* Valor de frecuencia objetivo (3 decimales fijos en MHz) */
  p = append_mhz3(buf, 0U, sizeof(buf), target_hz);
  p = append_str(buf, p, sizeof(buf), " MHz");
  pad_fixed(buf, p, 19U);
  ili9341_draw_string(153U, 129U, buf, T->accent_text, T->bg, 1U);
}

void antenna_check_draw_static(uint8_t band_idx, uint8_t mode, uint32_t target_hz,
                               uint8_t cal_ok, uint8_t hold)
{
  const dt_theme_t *T = theme_current();
  char buf[20];
  uint32_t p;

  ili9341_fill_screen(T->bg);
  ui_dt_status_bar(TR(STR_HDR_ANTENNA), bands_name(band_idx), cal_ok, hold);

  /* Mitad izquierda (x = 0..146, y = 20..141) */
  ili9341_fill_rect(0U, 20U, 146U, 122U, T->panel);
  ili9341_fill_rect(0U, 20U, 4U, 122U, T->accent);
  ili9341_fill_rect(146U, 20U, 1U, 122U, T->border);
  ili9341_draw_string(10U, 24U, TR(STR_AC_SWR_TARGET), T->muted, T->panel, 1U);
  ili9341_draw_string(10U, 40U, "----", T->muted, T->panel, 3U);
  ili9341_fill_rect(8U, 106U, 132U, 1U, T->rule);
  ili9341_draw_string(10U, 112U, TR(STR_SWEEPING), T->muted, T->panel, 1U);

  /* Mitad derecha: 4 filas + caja OBJETIVO/MODO */
  static const StrId label_ids[4] = {
    STR_AC_BEST_SWR, STR_AC_Z_TARGET, STR_AC_WIDTH_21, STR_AC_BAND_EDGES
  };
  for (uint8_t r = 0U; r < 4U; r++)
  {
    uint16_t ry = (uint16_t)(20U + r * 24U);
    ili9341_draw_string(153U, (uint16_t)(ry + 2U), TR(label_ids[r]), T->muted, T->bg, 1U);
    ili9341_fill_rect(148U, (uint16_t)(ry + 23U), 172U, 1U, T->rule);
  }
  ili9341_draw_rect(149U, 116U, 169U, 25U, T->accent);
  ac_draw_target_row(mode, target_hz);

  /* Separador y mini-grafica */
  ili9341_fill_rect(0U, 142U, LCD_WIDTH, 1U, T->border);
  ac_draw_mini_graph(band_idx, target_hz, 0, 0U, 0);

  uint32_t sw_lo = bands_sweep_lo(band_idx);
  uint32_t sw_hi = bands_sweep_hi(band_idx);
  p = append_mhz3(buf, 0U, sizeof(buf), sw_lo);
  ili9341_draw_string(AC_GRAPH_X, 203U, buf, T->muted, T->bg, 1U);
  ili9341_draw_string(148U, 203U, "MHz", T->muted, T->bg, 1U);

  p = append_mhz3(buf, 0U, sizeof(buf), sw_hi);
  uint16_t rw = (uint16_t)(p * 8U);
  ili9341_draw_string((uint16_t)(AC_GRAPH_X + AC_GRAPH_W - rw), 203U, buf, T->muted, T->bg, 1U);

  ui_dt_soft_keys("  <  ", TR(STR_SK_BAND), "  >  ", TR(STR_SK_MENU), 3U);
}

void antenna_check_update(uint8_t band_idx, uint8_t mode, uint32_t target_hz,
                          const float *vswr_arr, const cal_cpx_t *gamma_arr,
                          uint32_t num_points, uint8_t cal_ok)
{
  const dt_theme_t *T = theme_current();
  ac_analysis_t an;
  char buf[24];
  uint32_t p;

  ac_analyze(band_idx, target_hz, vswr_arr, gamma_arr, num_points, &an);

  /* 1. Mitad izquierda: numero grande SWR EN OBJETIVO y veredicto */
  if (an.is_open)
  {
    ili9341_draw_string(10U, 37U, "----",               T->warn, T->panel, 3U);
    ili9341_draw_string(10U, 66U, TR(STR_AC_VERD_OPEN), T->warn, T->panel, 2U);
  }
  else
  {
    if (an.swr_target < 9.95f)
    {
      p = append_fixed(buf, 0U, sizeof(buf), an.swr_target, 2U);
      pad_fixed(buf, p, 4U);
    }
    else
    {
      p = append_str(buf, 0U, sizeof(buf), TR(STR_AC_HIGH_BIG));
      pad_fixed(buf, p, 4U);
    }
    ili9341_draw_string(10U, 37U, buf, T->strong, T->panel, 3U);

    const char *tag;
    uint16_t    tc;
    if (an.is_flat)                 { tag = TR(STR_AC_VERD_FLAT); tc = T->warn; }
    else if (an.swr_target <= 1.5f) { tag = TR(STR_AC_VERD_GOOD); tc = T->good; }
    else if (an.swr_target <= 2.0f) { tag = TR(STR_AC_VERD_OK);   tc = T->text; }
    else                            { tag = TR(STR_AC_VERD_HIGH); tc = T->warn; }
    ili9341_draw_string(10U, 66U, tag, tc, T->panel, 2U);
  }

  /* 5 cuadrados/estrellas */
  for (uint8_t s = 0U; s < 5U; s++)
  {
    uint16_t sx = (uint16_t)(10U + s * 16U);
    uint16_t sc = (s < an.stars) ? T->accent : T->border;
    ili9341_fill_rect(sx, 88U, 12U, 12U, sc);
  }

  /* Guia de recorte */
  if (an.is_open)
  {
    ili9341_draw_string(10U, 111U, TR(STR_AC_CHECK_COAX), T->warn,  T->panel, 1U);
    ili9341_draw_string(10U, 125U, TR(STR_AC_P1_OPEN),    T->muted, T->panel, 1U);
  }
  else if (an.is_flat)
  {
    ili9341_draw_string(10U, 111U, TR(STR_AC_NO_DIP),   T->muted, T->panel, 1U);
    ili9341_draw_string(10U, 125U, TR(STR_AC_WIDEBAND), T->muted, T->panel, 1U);
  }
  else
  {
    float ratio = (float)an.f_dip / (float)target_hz;
    float pct   = ((ratio < 1.0f) ? (1.0f - ratio) : (ratio - 1.0f)) * 100.0f;
    if (pct > 99.9f) { pct = 99.9f; }

    uint16_t gcol = T->accent_text;
    if (an.dip_below)
    {
      p = append_str(buf, 0U, sizeof(buf), TR(STR_AC_SHORTEN_LOW));
      pad_fixed(buf, p, 16U);
    }
    else if (an.dip_above)
    {
      p = append_str(buf, 0U, sizeof(buf), TR(STR_AC_LENGTHEN_HI));
      pad_fixed(buf, p, 16U);
    }
    else if (pct < 0.3f)
    {
      p = append_str(buf, 0U, sizeof(buf), TR(STR_AC_ON_TARGET));
      pad_fixed(buf, p, 16U);
      gcol = T->good;
    }
    else
    {
      p = append_str(buf, 0U, sizeof(buf), (ratio < 1.0f) ? TR(STR_AC_SHORTEN_PFX) : TR(STR_AC_LENGTHEN_PFX));
      p = append_fixed(buf, p, sizeof(buf), pct, 1U);
      p = append_str(buf, p, sizeof(buf), "%");
      pad_fixed(buf, p, 16U);
    }
    ili9341_draw_string(10U, 111U, buf, gcol, T->panel, 1U);

    if (!cal_ok)
    {
      ili9341_draw_string(10U, 125U, TR(STR_AC_NO_CAL_APPROX), T->warn, T->panel, 1U);
    }
    else if (an.dip_below || an.dip_above)
    {
      ili9341_draw_string(10U, 125U, TR(STR_AC_DIP_OUT), T->muted, T->panel, 1U);
    }
    else if (pct < 0.3f)
    {
      ili9341_draw_string(10U, 125U, TR(STR_AC_RES_OK), T->good, T->panel, 1U);
    }
    else
    {
      uint32_t diff = (an.f_dip > target_hz) ? (an.f_dip - target_hz) : (target_hz - an.f_dip);
      p = append_str(buf, 0U, sizeof(buf), (an.f_dip < target_hz) ? TR(STR_AC_DIP_MINUS) : TR(STR_AC_DIP_PLUS));
      p = append_freq_short(buf, p, sizeof(buf), diff);
      pad_fixed(buf, p, 16U);
      ili9341_draw_string(10U, 125U, buf, T->muted, T->panel, 1U);
    }
  }

  /* 2. Mitad derecha: filas compactas */
  if (an.is_open)
  {
    ili9341_draw_string(153U, 32U, "-                   ", T->muted, T->bg, 1U);
  }
  else
  {
    p = append_fixed(buf, 0U, sizeof(buf), an.swr_min, 2U);
    if (an.dip_below)      { p = append_str(buf, p, sizeof(buf), TR(STR_AC_AT_LOW_EDGE)); }
    else if (an.dip_above) { p = append_str(buf, p, sizeof(buf), TR(STR_AC_AT_HIGH_EDGE)); }
    else
    {
      p = append_str(buf, p, sizeof(buf), " @ ");
      p = append_freq_short(buf, p, sizeof(buf), an.f_dip);
    }
    pad_fixed(buf, p, 20U);
    ili9341_draw_string(153U, 32U, buf, (an.dip_below || an.dip_above) ? T->warn : T->text, T->bg, 1U);
  }

  if (an.z_target.is_open)
  {
    ili9341_draw_string(153U, 56U, TR(STR_OPEN_WORD_PAD), T->warn, T->bg, 1U);
  }
  else
  {
    p = append_fixed(buf, 0U, sizeof(buf), an.z_target.r, (an.z_target.r < 99.95f) ? 1U : 0U);
    p = append_str(buf, p, sizeof(buf), (an.z_target.x >= 0.0f) ? " +j" : " -j");
    float ax = (an.z_target.x >= 0.0f) ? an.z_target.x : -an.z_target.x;
    p = append_fixed(buf, p, sizeof(buf), ax, (ax < 99.95f) ? 1U : 0U);
    p = append_str(buf, p, sizeof(buf), " Ohm");
    pad_fixed(buf, p, 20U);
    ili9341_draw_string(153U, 56U, buf, T->text, T->bg, 1U);
  }

  if (an.bw_valid)
  {
    p = 0U;
    if (an.bw_clipped) { p = append_str(buf, p, sizeof(buf), ">"); }
    p = append_freq_short(buf, p, sizeof(buf), an.bw_hz);
    if (an.bw_hz >= 1000UL) { p = append_str(buf, p, sizeof(buf), "Hz"); }
    pad_fixed(buf, p, 20U);
    ili9341_draw_string(153U, 80U, buf, T->text, T->bg, 1U);
  }
  else
  {
    ili9341_draw_string(153U, 80U, TR(STR_NONE_PAD), T->muted, T->bg, 1U);
  }

  if (an.is_open)
  {
    ili9341_draw_string(153U, 104U, "-                   ", T->muted, T->bg, 1U);
  }
  else
  {
    p = append_fixed(buf, 0U, sizeof(buf), an.swr_edge_lo, 2U);
    p = append_str(buf, p, sizeof(buf), "  -  ");
    p = append_fixed(buf, p, sizeof(buf), an.swr_edge_hi, 2U);
    pad_fixed(buf, p, 20U);
    ili9341_draw_string(153U, 104U, buf, T->text, T->bg, 1U);
  }

  ac_draw_target_row(mode, target_hz);

  /* 3. Mini-grafica SWR */
  ac_draw_mini_graph(band_idx, target_hz, vswr_arr, num_points, &an);
}

uint8_t antenna_check_hit_mode_row(uint16_t x, uint16_t y)
{
  return (x >= 149U && x <= 318U && y >= 116U && y <= 141U) ? 1U : 0U;
}

uint8_t antenna_check_hit_graph(uint8_t band_idx, uint16_t x, uint16_t y, uint32_t *freq_out)
{
  if (x < AC_GRAPH_X || x >= (uint16_t)(AC_GRAPH_X + AC_GRAPH_W) ||
      y < AC_GRAPH_Y || y >= (uint16_t)(AC_GRAPH_Y + AC_GRAPH_H))
  {
    return 0U;
  }

  uint32_t sw_lo = bands_sweep_lo(band_idx);
  uint32_t sw_hi = bands_sweep_hi(band_idx);
  uint32_t bd_lo = bands_lo(band_idx);
  uint32_t bd_hi = bands_hi(band_idx);

  uint32_t f = sw_lo + (uint32_t)(((uint64_t)(sw_hi - sw_lo) * (uint32_t)(x - AC_GRAPH_X)) /
                                  (AC_GRAPH_W - 1U));
  if (f < bd_lo) { f = bd_lo; }
  if (f > bd_hi) { f = bd_hi; }
  if (freq_out != 0) { *freq_out = f; }
  return 1U;
}
