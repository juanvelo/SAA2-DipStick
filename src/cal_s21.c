/**
  * @file     cal_s21.c
  * @brief    Motor matematico de calibracion 2-puertos S21 (Thru + Isoln opcional)
  *           para 101 puntos en punto flotante (Cortex-M4F con FPU).
  *
  *           Uso de RAM estatica (sin malloc):
  *           - Tablas activas (E_T, E_X x 101):        1,616 bytes
  *           - Buffers temporales (Thru, Isoln x 101): 1,616 bytes
  *           Total = 3,232 bytes (~3.16 KB).
  */

#include "cal_s21.h"
#include <math.h>

#define CAL_S21_PI_F      3.14159265359f
#define CAL_S21_TWO_PI_F  6.28318530718f
#define CAL_S21_RAD2DEG_F 57.2957795131f

static cal_cpx_t g_s21_et[CAL_S21_MAX_POINTS];
static cal_cpx_t g_s21_ex[CAL_S21_MAX_POINTS];
static cal_cpx_t g_stage_thru[CAL_S21_MAX_POINTS];
static cal_cpx_t g_stage_isoln[CAL_S21_MAX_POINTS];

static uint8_t   g_s21_active  = 0U;
static uint8_t   g_s21_slot_id = 0xFFU;
static uint32_t  g_s21_points  = 0U;
static uint32_t  g_s21_flags   = 0UL;

static inline cal_cpx_t s21_cpx_sub(cal_cpx_t a, cal_cpx_t b)
{
  cal_cpx_t r = { a.re - b.re, a.im - b.im };
  return r;
}

static inline float s21_cpx_mag2(cal_cpx_t a)
{
  return a.re * a.re + a.im * a.im;
}

static inline cal_cpx_t s21_cpx_div(cal_cpx_t a, cal_cpx_t b)
{
  float d = s21_cpx_mag2(b);
  if (!(d >= 1e-12f))
  {
    cal_cpx_t z = { 0.0f, 0.0f };
    return z;
  }
  float inv = 1.0f / d;
  cal_cpx_t r = {
    (a.re * b.re + a.im * b.im) * inv,
    (a.im * b.re - a.re * b.im) * inv
  };
  return r;
}

static inline cal_cpx_t s21_cpx_lerp(cal_cpx_t a, cal_cpx_t b, float t)
{
  float u = 1.0f - t;
  cal_cpx_t r = { a.re * u + b.re * t, a.im * u + b.im * t };
  return r;
}

/* Interpolacion polar (magnitud lineal + fase desenvuelta por arco mas corto [-pi, +pi])
   para E_T: preserva |E_T| sin acortamiento de cuerda en ranuras anchas. */
static cal_cpx_t s21_cpx_lerp_polar(cal_cpx_t a, cal_cpx_t b, float t)
{
  if (t <= 0.0f) { return a; }
  if (t >= 1.0f) { return b; }

  float ma = sqrtf(s21_cpx_mag2(a));
  float mb = sqrtf(s21_cpx_mag2(b));
  if (ma < 1e-5f || mb < 1e-5f)
  {
    return s21_cpx_lerp(a, b, t);
  }

  float pa = atan2f(a.im, a.re);
  float pb = atan2f(b.im, b.re);
  float dp = pb - pa;
  if (dp > CAL_S21_PI_F)       { dp -= CAL_S21_TWO_PI_F; }
  else if (dp < -CAL_S21_PI_F) { dp += CAL_S21_TWO_PI_F; }

  float mag = ma + (mb - ma) * t;
  float ang = pa + dp * t;
  cal_cpx_t r = { mag * cosf(ang), mag * sinf(ang) };
  return r;
}

void cal_s21_init(void)
{
  g_s21_active  = 0U;
  g_s21_slot_id = 0xFFU;
  g_s21_points  = 0U;
  g_s21_flags   = 0UL;

  for (uint32_t i = 0U; i < CAL_S21_MAX_POINTS; i++)
  {
    g_s21_et[i].re = 1.0f;
    g_s21_et[i].im = 0.0f;
    g_s21_ex[i].re = 0.0f;
    g_s21_ex[i].im = 0.0f;
  }
}

void cal_s21_clear(void)
{
  g_s21_active  = 0U;
  g_s21_slot_id = 0xFFU;
  g_s21_points  = 0U;
  g_s21_flags   = 0UL;
}

uint8_t cal_s21_is_active(void)
{
  return (g_s21_active != 0U && (g_s21_flags & CAL_S21_FLAG_THRU) != 0UL) ? 1U : 0U;
}

uint32_t cal_s21_get_flags(void)
{
  return (g_s21_active != 0U) ? g_s21_flags : 0UL;
}

void cal_s21_stage_thru(uint32_t idx, cal_cpx_t m_thru)
{
  if (idx < CAL_S21_MAX_POINTS)
  {
    g_stage_thru[idx] = m_thru;
  }
}

void cal_s21_stage_isoln(uint32_t idx, cal_cpx_t m_isoln)
{
  if (idx < CAL_S21_MAX_POINTS)
  {
    g_stage_isoln[idx] = m_isoln;
  }
}

uint8_t cal_s21_compute_and_activate(uint8_t slot_id, uint32_t num_points, uint8_t with_isoln)
{
  if (num_points == 0U || num_points > CAL_S21_MAX_POINTS)
  {
    return 0U;
  }

  /* Verifica que la senal Thru (E_T - E_X) tenga magnitud util en al menos la mitad de puntos */
  uint32_t valid_pts = 0U;
  for (uint32_t i = 0U; i < num_points; i++)
  {
    cal_cpx_t ex = { 0.0f, 0.0f };
    if (with_isoln != 0U)
    {
      ex = g_stage_isoln[i];
    }
    cal_cpx_t diff = s21_cpx_sub(g_stage_thru[i], ex);
    if (s21_cpx_mag2(diff) >= 1e-6f)
    {
      valid_pts++;
    }
  }
  if (valid_pts < ((num_points + 1U) / 2U))
  {
    return 0U;
  }

  for (uint32_t i = 0U; i < num_points; i++)
  {
    g_s21_et[i] = g_stage_thru[i];
    if (with_isoln != 0U)
    {
      g_s21_ex[i] = g_stage_isoln[i];
    }
    else
    {
      g_s21_ex[i].re = 0.0f;
      g_s21_ex[i].im = 0.0f;
    }
  }

  g_s21_active  = 1U;
  g_s21_slot_id = slot_id;
  g_s21_points  = num_points;
  g_s21_flags   = CAL_S21_FLAG_THRU | ((with_isoln != 0U) ? CAL_S21_FLAG_ISOLN : 0UL);
  return 1U;
}

const cal_cpx_t *cal_s21_get_et_table(void)
{
  return g_s21_et;
}

const cal_cpx_t *cal_s21_get_ex_table(void)
{
  return g_s21_ex;
}

uint8_t cal_s21_load_tables(uint8_t slot_id, uint32_t num_points, uint32_t flags,
                            const cal_cpx_t *e_t, const cal_cpx_t *e_x)
{
  if (e_t == 0 || num_points == 0U || num_points > CAL_S21_MAX_POINTS ||
      (flags & CAL_S21_FLAG_THRU) == 0UL)
  {
    return 0U;
  }

  uint8_t use_isoln = ((flags & CAL_S21_FLAG_ISOLN) != 0UL && e_x != 0) ? 1U : 0U;
  for (uint32_t i = 0U; i < num_points; i++)
  {
    g_s21_et[i] = e_t[i];
    if (use_isoln != 0U)
    {
      g_s21_ex[i] = e_x[i];
    }
    else
    {
      g_s21_ex[i].re = 0.0f;
      g_s21_ex[i].im = 0.0f;
    }
  }

  g_s21_active  = 1U;
  g_s21_slot_id = slot_id;
  g_s21_points  = num_points;
  g_s21_flags   = CAL_S21_FLAG_THRU | (use_isoln ? CAL_S21_FLAG_ISOLN : 0UL);
  return 1U;
}

void cal_s21_set_point(uint32_t idx, cal_cpx_t e_t, cal_cpx_t e_x)
{
  if (idx < CAL_S21_MAX_POINTS)
  {
    g_s21_et[idx] = e_t;
    g_s21_ex[idx] = e_x;
  }
}

void cal_s21_activate_loaded(uint8_t slot_id, uint32_t num_points, uint32_t flags)
{
  if (num_points == 0U || num_points > CAL_S21_MAX_POINTS ||
      (flags & CAL_S21_FLAG_THRU) == 0UL)
  {
    return;
  }
  g_s21_active  = 1U;
  g_s21_slot_id = slot_id;
  g_s21_points  = num_points;
  g_s21_flags   = flags & (CAL_S21_FLAG_THRU | CAL_S21_FLAG_ISOLN);
}

cal_cpx_t cal_s21_apply_term(cal_cpx_t e_t, cal_cpx_t e_x, uint32_t flags, cal_cpx_t m21_raw)
{
  if ((flags & CAL_S21_FLAG_THRU) == 0UL)
  {
    return m21_raw;
  }

  cal_cpx_t ex = { 0.0f, 0.0f };
  if ((flags & CAL_S21_FLAG_ISOLN) != 0UL)
  {
    ex = e_x;
  }

  /* S21 = (M21 - E_X) / (E_T - E_X), con proteccion contra denominador cercano a cero */
  cal_cpx_t num = s21_cpx_sub(m21_raw, ex);
  cal_cpx_t den = s21_cpx_sub(e_t, ex);
  if (!(s21_cpx_mag2(den) >= 1e-12f))
  {
    cal_cpx_t z = { 0.0f, 0.0f };
    return z;
  }

  return s21_cpx_div(num, den);
}

cal_cpx_t cal_s21_apply(uint32_t idx, cal_cpx_t m21_raw)
{
  if (g_s21_active == 0U || idx >= g_s21_points)
  {
    return m21_raw;
  }
  return cal_s21_apply_term(g_s21_et[idx], g_s21_ex[idx], g_s21_flags, m21_raw);
}

float cal_s21_to_db(cal_cpx_t s21)
{
  float mag2 = s21_cpx_mag2(s21);
  /* 10 * log10(1e-12) = -120 dB; la negacion tambien captura NaN */
  if (!(mag2 > 1e-12f))
  {
    return CAL_S21_MIN_DB;
  }

  float db = 10.0f * log10f(mag2);
  if (!(db >= CAL_S21_MIN_DB))
  {
    return CAL_S21_MIN_DB;
  }
  return db;
}

float cal_s21_to_phase_deg(cal_cpx_t s21)
{
  if (s21.re == 0.0f && s21.im == 0.0f)
  {
    return 0.0f;
  }

  float deg = atan2f(s21.im, s21.re) * CAL_S21_RAD2DEG_F;
  if (!(deg >= -180.0f && deg <= 180.0f))
  {
    if (deg > 180.0f)       { return 180.0f;  }
    else if (deg < -180.0f) { return -180.0f; }
    else                    { return 0.0f;    } /* NaN */
  }
  return deg;
}

uint8_t cal_s21_to_z_series(cal_cpx_t s21, float z0,
                            float *r_out, float *x_out, float *z_mag_out)
{
  if (!(z0 > 0.0f))
  {
    z0 = 50.0f;
  }

  float mag2 = s21_cpx_mag2(s21);
  /* Guarda contra |S21|^2 < 1e-8 (abierto / piso de ruido) y NaN */
  if (!(mag2 >= 1e-8f))
  {
    if (r_out     != 0) { *r_out     = CAL_S21_MAX_Z_OHM; }
    if (x_out     != 0) { *x_out     = 0.0f;              }
    if (z_mag_out != 0) { *z_mag_out = CAL_S21_MAX_Z_OHM; }
    return 0U;
  }

  /* Z_ser = 2 * z0 * (1 - S21) / S21 = 2 * z0 * ((s_re / |S21|^2 - 1) - j * s_im / |S21|^2) */
  float inv_m2 = 1.0f / mag2;
  float two_z0 = 2.0f * z0;
  float r      = two_z0 * (s21.re * inv_m2 - 1.0f);
  float x      = -two_z0 * (s21.im * inv_m2);

  /* Acota pequena resistencia negativa residual por ruido en cable directo (S21 ~ 1.0) */
  if (r < 0.0f)
  {
    r = 0.0f;
  }

  float z_mag = sqrtf(r * r + x * x);
  if (!(z_mag < CAL_S21_MAX_Z_OHM))
  {
    if (r_out     != 0) { *r_out     = CAL_S21_MAX_Z_OHM; }
    if (x_out     != 0) { *x_out     = 0.0f;              }
    if (z_mag_out != 0) { *z_mag_out = CAL_S21_MAX_Z_OHM; }
    return 0U;
  }

  if (r_out     != 0) { *r_out     = r;     }
  if (x_out     != 0) { *x_out     = x;     }
  if (z_mag_out != 0) { *z_mag_out = z_mag; }
  return 1U;
}

uint8_t cal_s21_interp_terms(uint32_t f_start, uint32_t f_stop, uint32_t num_points,
                             uint32_t flags, const cal_cpx_t *e_t_src, const cal_cpx_t *e_x_src,
                             uint32_t freq_hz, cal_s21_term_t *term_out)
{
  if (e_t_src == 0 || term_out == 0 ||
      num_points < 2U || num_points > CAL_S21_MAX_POINTS ||
      f_stop <= f_start ||
      freq_hz < f_start || freq_hz > f_stop ||
      (flags & CAL_S21_FLAG_THRU) == 0UL)
  {
    return 0U;
  }

  /* Calculo en double para evitar perdida de precision en rangos hasta 3 GHz */
  double pos = ((double)(freq_hz - f_start) * (double)(num_points - 1U)) /
               (double)(f_stop - f_start);
  if (pos < 0.0) { pos = 0.0; }

  uint32_t a = (uint32_t)pos;
  if (a >= num_points) { a = num_points - 1U; }
  uint32_t b = (a + 1U < num_points) ? (a + 1U) : a;
  float t = (float)(pos - (double)a);
  if (t < 0.0f) { t = 0.0f; }
  if (t > 1.0f) { t = 1.0f; }

  /* Barrera estricta en 140 MHz: jamas interpolar entre un punto < 140 MHz (Si5351A)
     y un punto >= 140 MHz (ADF4350). Si el intervalo cruza 140 MHz, fija el vecino del mismo lado. */
  uint32_t f_a = f_start + (uint32_t)(((uint64_t)(f_stop - f_start) * (uint64_t)a) / (uint64_t)(num_points - 1U));
  uint32_t f_b = f_start + (uint32_t)(((uint64_t)(f_stop - f_start) * (uint64_t)b) / (uint64_t)(num_points - 1U));

  uint8_t side_q = (freq_hz >= CAL_S21_CROSSOVER_HZ) ? 1U : 0U;
  uint8_t side_a = (f_a     >= CAL_S21_CROSSOVER_HZ) ? 1U : 0U;
  uint8_t side_b = (f_b     >= CAL_S21_CROSSOVER_HZ) ? 1U : 0U;

  if (side_a != side_b)
  {
    if (side_q == side_a)
    {
      b = a;
      t = 0.0f;
    }
    else
    {
      a = b;
      t = 0.0f;
    }
  }
  else if (side_a != side_q)
  {
    return 0U;
  }

  uint8_t use_isoln = ((flags & CAL_S21_FLAG_ISOLN) != 0UL && e_x_src != 0) ? 1U : 0U;
  term_out->e_t   = s21_cpx_lerp_polar(e_t_src[a], e_t_src[b], t);
  if (use_isoln != 0U)
  {
    term_out->e_x = s21_cpx_lerp(e_x_src[a], e_x_src[b], t);
  }
  else
  {
    term_out->e_x.re = 0.0f;
    term_out->e_x.im = 0.0f;
  }
  term_out->flags = CAL_S21_FLAG_THRU | (use_isoln ? CAL_S21_FLAG_ISOLN : 0UL);
  return 1U;
}
