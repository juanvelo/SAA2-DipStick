/**
  * @file     smith_view.c
  * @brief    Renderizador ligero y sin parpadeo de Carta de Smith para ILI9341 (320x240).
  *
  *           Geometria en coordenadas enteras relativas al centro (SMITH_CX, SMITH_CY):
  *             u = x - SMITH_CX   (+u derecha = +gr)
  *             v = SMITH_CY - y   (+v arriba  = +gi = +jX inductivo)
  *           Circulos recortados estrictamente dentro de u^2 + v^2 <= R^2 (R = 82 px):
  *             - Circulo unitario |Gamma|=1 : u^2 + v^2 = R^2
  *             - Eje real X=0               : v = 0
  *             - Resistencia r = 1.0 (50R)  : (u - R/2)^2 + v^2 = (R/2)^2
  *             - Resistencia r = 0.5 (25R)  : (3u - R)^2 + (3v)^2 = (2R)^2
  *             - Resistencia r = 2.0 (100R) : (3u - 2R)^2 + (3v)^2 = R^2
  *             - Reactancia  x = +1 (+j50R) : (u - R)^2 + (v - R)^2 = R^2
  *             - Reactancia  x = -1 (-j50R) : (u - R)^2 + (v + R)^2 = R^2
  */

#include "smith_view.h"
#include "themes.h"
#include "ili9341.h"
#include <math.h>

#define SMITH_R2        (SMITH_R * SMITH_R)
#define SMITH_HALF_R    (SMITH_R / 2)
#define SMITH_HALF_R2   (SMITH_HALF_R * SMITH_HALF_R)
#define SMITH_2R        (2 * SMITH_R)
#define SMITH_2R2       (SMITH_2R * SMITH_2R)
#define SMITH_INNER_R   (SMITH_R - 1)
#define SMITH_INNER_R2  (SMITH_INNER_R * SMITH_INNER_R)

static inline int32_t abs_i32(int32_t v)
{
  return (v < 0) ? -v : v;
}

/* Devuelve el color exacto de fondo o rejilla de la Carta de Smith para el pixel (x, y) */
static uint16_t smith_bg_color(int16_t x, int16_t y)
{
  const dt_theme_t *T = theme_current();
  int32_t u  = (int32_t)x - SMITH_CX;
  int32_t v  = SMITH_CY - (int32_t)y;
  int32_t r2 = u * u + v * v;

  /* Borde del circulo unitario |Gamma| = 1 */
  if (abs_i32(r2 - SMITH_R2) <= SMITH_R)
  {
    return T->border;
  }

  /* Todo fuera del circulo unitario es fondo (recorte limpio de arcos) */
  if (r2 > SMITH_R2)
  {
    return T->bg;
  }

  /* Pequena mira central en 50 ohmios (Gamma = 0) */
  if ((v == 0 && abs_i32(u) <= 3) || (u == 0 && abs_i32(v) <= 3))
  {
    return T->good;
  }

  /* Circulo de resistencia constante r = 1.0 (50 ohmios, pasa por el centro) */
  int32_t du1 = u - SMITH_HALF_R;
  int32_t d1  = du1 * du1 + v * v;
  if (abs_i32(d1 - SMITH_HALF_R2) <= SMITH_HALF_R)
  {
    return T->two_line;
  }

  /* Eje real horizontal (X = 0) */
  if (v == 0)
  {
    return T->rule;
  }

  /* Circulo de resistencia constante r = 0.5 (25 ohmios) */
  int32_t u3   = 3 * u;
  int32_t v3   = 3 * v;
  int32_t du05 = u3 - SMITH_R;
  int32_t d05  = du05 * du05 + v3 * v3;
  if (abs_i32(d05 - SMITH_2R2) <= (3 * SMITH_2R))
  {
    return T->rule;
  }

  /* Circulo de resistencia constante r = 2.0 (100 ohmios) */
  int32_t du2 = u3 - SMITH_2R;
  int32_t d2  = du2 * du2 + v3 * v3;
  if (abs_i32(d2 - SMITH_R2) <= (3 * SMITH_R))
  {
    return T->rule;
  }

  /* Arcos de reactancia constante x = +1 (+j50R) y x = -1 (-j50R) */
  int32_t dux = u - SMITH_R;
  if (v > 0)
  {
    int32_t dvp = v - SMITH_R;
    int32_t dxp = dux * dux + dvp * dvp;
    if (abs_i32(dxp - SMITH_R2) <= SMITH_R)
    {
      return T->rule;
    }
  }
  else
  {
    int32_t dvn = v + SMITH_R;
    int32_t dxn = dux * dux + dvn * dvn;
    if (abs_i32(dxn - SMITH_R2) <= SMITH_R)
    {
      return T->rule;
    }
  }

  return T->bg;
}

static inline uint8_t smith_is_inside_trace_area(int16_t x, int16_t y)
{
  int32_t u = (int32_t)x - SMITH_CX;
  int32_t v = SMITH_CY - (int32_t)y;
  return ((u * u + v * v) < SMITH_INNER_R2) ? 1U : 0U;
}

void smith_draw_grid(void)
{
  const dt_theme_t *T = theme_current();
  for (int16_t y = (int16_t)(SMITH_CY - SMITH_R - 1); y <= (int16_t)(SMITH_CY + SMITH_R + 1); y++)
  {
    for (int16_t x = (int16_t)(SMITH_CX - SMITH_R - 1); x <= (int16_t)(SMITH_CX + SMITH_R + 1); x++)
    {
      uint16_t col = smith_bg_color(x, y);
      if (col != T->bg)
      {
        ili9341_draw_pixel((uint16_t)x, (uint16_t)y, col);
      }
    }
  }

  /* Etiquetas compactas fuera del circulo unitario */
#ifdef TARGET_SAA2N
  ili9341_draw_string(76U,  (uint16_t)(SMITH_CY - 4), "SHORT", T->muted,       T->bg, 1U);
  ili9341_draw_string(358U, (uint16_t)(SMITH_CY - 4), "OPEN",  T->muted,       T->bg, 1U);
  ili9341_draw_string(344U, 74U,                      "+jX",   T->accent_text, T->bg, 1U);
  ili9341_draw_string(344U, 260U,                     "-jX",   T->accent_text, T->bg, 1U);
  ili9341_draw_string(16U,  74U, (cal_get_ref_z0() == 75U) ? "r=1:75R" : "r=1:50R",
                      T->two_line, T->bg, 1U);
#else
  ili9341_draw_string(24U,  126U, "SHORT",   T->muted,    T->bg, 1U);
  ili9341_draw_string(248U, 126U, "OPEN",    T->muted,    T->bg, 1U);
  ili9341_draw_string(230U,  54U, "+jX",     T->accent_text, T->bg, 1U);
  ili9341_draw_string(230U, 198U, "-jX",     T->accent_text, T->bg, 1U);
  ili9341_draw_string(12U,   54U, (cal_get_ref_z0() == 75U) ? "r=1:75R" : "r=1:50R",
                      T->two_line, T->bg, 1U);
#endif
}

void smith_gamma_to_xy(cal_cpx_t gamma, uint16_t *x_out, uint16_t *y_out)
{
  cal_cpx_t g_ref = cal_gamma_to_ref(gamma);
  float gr  = g_ref.re;
  float gi  = g_ref.im;
  float mag = sqrtf(gr * gr + gi * gi);

  /* Acota |Gamma| <= 0.985 preservando el angulo exacto */
  if (mag > 0.985f)
  {
    float k = 0.985f / mag;
    gr *= k;
    gi *= k;
  }

  float fx = (float)SMITH_CX + gr * (float)(SMITH_R - 2);
  float fy = (float)SMITH_CY - gi * (float)(SMITH_R - 2);

  int16_t px = (int16_t)(fx + ((fx >= 0.0f) ? 0.5f : -0.5f));
  int16_t py = (int16_t)(fy + ((fy >= 0.0f) ? 0.5f : -0.5f));

  if (x_out != 0) { *x_out = (uint16_t)px; }
  if (y_out != 0) { *y_out = (uint16_t)py; }
}

static void smith_plot_segment_internal(int16_t x0, int16_t y0, int16_t x1, int16_t y1,
                                        uint8_t erase, uint16_t color)
{
  int16_t dx  = (x1 > x0) ? (int16_t)(x1 - x0) : (int16_t)(x0 - x1);
  int16_t dy  = (y1 > y0) ? (int16_t)(y1 - y0) : (int16_t)(y0 - y1);
  int16_t sx  = (x0 < x1) ? 1 : -1;
  int16_t sy  = (y0 < y1) ? 1 : -1;
  int16_t err = (int16_t)(dx - dy);

  while (1)
  {
    if (smith_is_inside_trace_area(x0, y0))
    {
      uint16_t col = erase ? smith_bg_color(x0, y0) : color;
      ili9341_draw_pixel((uint16_t)x0, (uint16_t)y0, col);
    }
    int16_t y_up = (int16_t)(y0 - 1);
    if (smith_is_inside_trace_area(x0, y_up))
    {
      uint16_t col = erase ? smith_bg_color(x0, y_up) : color;
      ili9341_draw_pixel((uint16_t)x0, (uint16_t)y_up, col);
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

void smith_erase_segment(int16_t x0, int16_t y0, int16_t x1, int16_t y1)
{
  smith_plot_segment_internal(x0, y0, x1, y1, 1U, RGB565_BLACK);
}

void smith_draw_segment(int16_t x0, int16_t y0, int16_t x1, int16_t y1, uint16_t color)
{
  smith_plot_segment_internal(x0, y0, x1, y1, 0U, color);
}

void smith_draw_marker(uint16_t cx, uint16_t cy, uint8_t draw, uint16_t color)
{
  for (int16_t dy = -2; dy <= 2; dy++)
  {
    for (int16_t dx = -2; dx <= 2; dx++)
    {
      int16_t px = (int16_t)cx + dx;
      int16_t py = (int16_t)cy + dy;
      if (smith_is_inside_trace_area(px, py))
      {
        uint16_t col = draw ? color : smith_bg_color(px, py);
        ili9341_draw_pixel((uint16_t)px, (uint16_t)py, col);
      }
    }
  }
}

uint8_t smith_point_in_circle(uint16_t x, uint16_t y)
{
  int32_t u = (int32_t)x - SMITH_CX;
  int32_t v = SMITH_CY - (int32_t)y;
  int32_t r_tol = SMITH_R + 6;
  return ((u * u + v * v) <= (r_tol * r_tol)) ? 1U : 0U;
}
