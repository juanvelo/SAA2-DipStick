/**
  * @file     cal_osl.c
  * @brief    Implementacion de calibracion vectorial 1-puerto OSL (Open-Short-Load)
  *           de 3 terminos para 101 puntos en float complejo (Cortex-M4F con FPU).
  *
  *           Uso de RAM estatica:
  *           - Coeficientes activos (e00, e11, e_track x 101): 2,424 bytes
  *           - Buffers temporales del asistente (O, S, L x 101): 2,424 bytes
  *           Total = 4,848 bytes (~4.7 KB de los 48 KB disponibles).
  */

#include "cal_osl.h"
#include <math.h>

static cal_osl_term_t g_terms[CAL_OSL_MAX_POINTS];
static cal_cpx_t      g_stage_open[CAL_OSL_MAX_POINTS];
static cal_cpx_t      g_stage_short[CAL_OSL_MAX_POINTS];
static cal_cpx_t      g_stage_load[CAL_OSL_MAX_POINTS];

static uint8_t        g_cal_active  = 0U;
static uint8_t        g_cal_band_id = 0xFFU;
static uint32_t       g_cal_points  = 0U;
static uint8_t        g_ref_z0      = 50U;

static inline cal_cpx_t cpx_add(cal_cpx_t a, cal_cpx_t b)
{
  cal_cpx_t r = { a.re + b.re, a.im + b.im };
  return r;
}

static inline cal_cpx_t cpx_sub(cal_cpx_t a, cal_cpx_t b)
{
  cal_cpx_t r = { a.re - b.re, a.im - b.im };
  return r;
}

static inline cal_cpx_t cpx_mul(cal_cpx_t a, cal_cpx_t b)
{
  cal_cpx_t r = {
    a.re * b.re - a.im * b.im,
    a.re * b.im + a.im * b.re
  };
  return r;
}

static inline cal_cpx_t cpx_scale(cal_cpx_t a, float s)
{
  cal_cpx_t r = { a.re * s, a.im * s };
  return r;
}

static inline float cpx_mag2(cal_cpx_t a)
{
  return a.re * a.re + a.im * a.im;
}

static inline cal_cpx_t cpx_div(cal_cpx_t a, cal_cpx_t b)
{
  float d = cpx_mag2(b);
  if (d < 1e-12f)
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

void cal_osl_init(void)
{
  g_cal_active  = 0U;
  g_cal_band_id = 0xFFU;
  g_cal_points  = 0U;

  for (uint32_t i = 0U; i < CAL_OSL_MAX_POINTS; i++)
  {
    g_terms[i].e00.re     = 0.0f;
    g_terms[i].e00.im     = 0.0f;
    g_terms[i].e11.re     = 0.0f;
    g_terms[i].e11.im     = 0.0f;
    g_terms[i].e_track.re = 1.0f;
    g_terms[i].e_track.im = 0.0f;
  }
}

void cal_osl_clear(void)
{
  g_cal_active  = 0U;
  g_cal_band_id = 0xFFU;
  g_cal_points  = 0U;
}

uint8_t cal_osl_is_active_for_band(uint8_t band_id)
{
  return (g_cal_active != 0U && g_cal_band_id == band_id) ? 1U : 0U;
}

void cal_osl_stage_open(uint32_t idx, cal_cpx_t m_open)
{
  if (idx < CAL_OSL_MAX_POINTS)
  {
    g_stage_open[idx] = m_open;
  }
}

void cal_osl_stage_short(uint32_t idx, cal_cpx_t m_short)
{
  if (idx < CAL_OSL_MAX_POINTS)
  {
    g_stage_short[idx] = m_short;
  }
}

void cal_osl_stage_load(uint32_t idx, cal_cpx_t m_load)
{
  if (idx < CAL_OSL_MAX_POINTS)
  {
    g_stage_load[idx] = m_load;
  }
}

uint8_t cal_osl_compute_and_activate(uint8_t band_id, uint32_t num_points)
{
  if (num_points == 0U || num_points > CAL_OSL_MAX_POINTS)
  {
    return 0U;
  }

  /* Verifica primero que OPEN y SHORT sean distinguibles en la mayoria de los puntos
     para no sobrescribir una calibracion previa valida con datos degenerados. */
  uint32_t valid_pts = 0U;
  for (uint32_t i = 0U; i < num_points; i++)
  {
    cal_cpx_t diff_os = cpx_sub(g_stage_open[i], g_stage_short[i]);
    if (cpx_mag2(diff_os) >= 1e-4f)
    {
      valid_pts++;
    }
  }
  if (valid_pts < (num_points / 2U))
  {
    return 0U;
  }

  /* Calcula los 3 terminos de error para cada punto:
     - e00     = M_L
     - e11     = (M_O + M_S - 2*M_L) / (M_O - M_S)
     - e_track = 2 * (M_O - M_L) * (M_L - M_S) / (M_O - M_S)
       (Nota: con M_L - M_S = -(M_S - M_L), al sustituir M = M_O se obtiene Gamma = +1,
        al sustituir M = M_S se obtiene Gamma = -1 y con M = M_L se obtiene Gamma = 0.) */
  for (uint32_t i = 0U; i < num_points; i++)
  {
    cal_cpx_t m_o = g_stage_open[i];
    cal_cpx_t m_s = g_stage_short[i];
    cal_cpx_t m_l = g_stage_load[i];

    cal_cpx_t diff_os = cpx_sub(m_o, m_s);
    if (cpx_mag2(diff_os) < 1e-6f)
    {
      /* Punto degenerado aislado: identidad segura */
      g_terms[i].e00.re     = 0.0f;
      g_terms[i].e00.im     = 0.0f;
      g_terms[i].e11.re     = 0.0f;
      g_terms[i].e11.im     = 0.0f;
      g_terms[i].e_track.re = 1.0f;
      g_terms[i].e_track.im = 0.0f;
      continue;
    }

    cal_cpx_t d_ol = cpx_sub(m_o, m_l);        /* M_O - M_L */
    cal_cpx_t d_ls = cpx_sub(m_l, m_s);        /* M_L - M_S */
    cal_cpx_t num_e11 = cpx_sub(cpx_add(m_o, m_s), cpx_scale(m_l, 2.0f));
    cal_cpx_t num_trk = cpx_scale(cpx_mul(d_ol, d_ls), 2.0f);

    g_terms[i].e00     = m_l;
    g_terms[i].e11     = cpx_div(num_e11, diff_os);
    g_terms[i].e_track = cpx_div(num_trk, diff_os);
  }

  g_cal_active  = 1U;
  g_cal_band_id = band_id;
  g_cal_points  = num_points;
  return 1U;
}

const cal_osl_term_t *cal_osl_get_terms(void)
{
  return g_terms;
}

uint8_t cal_osl_load_terms(uint8_t band_id, uint32_t num_points, const cal_osl_term_t *terms)
{
  if (terms == 0 || num_points == 0U || num_points > CAL_OSL_MAX_POINTS)
  {
    return 0U;
  }

  for (uint32_t i = 0U; i < num_points; i++)
  {
    g_terms[i] = terms[i];
  }

  g_cal_active  = 1U;
  g_cal_band_id = band_id;
  g_cal_points  = num_points;
  return 1U;
}

void cal_osl_set_term(uint32_t idx, cal_osl_term_t term)
{
  if (idx < CAL_OSL_MAX_POINTS)
  {
    g_terms[idx] = term;
  }
}

void cal_osl_activate_loaded(uint8_t band_id, uint32_t num_points)
{
  if (num_points == 0U || num_points > CAL_OSL_MAX_POINTS)
  {
    return;
  }
  g_cal_active  = 1U;
  g_cal_band_id = band_id;
  g_cal_points  = num_points;
}

cal_cpx_t cal_osl_apply_term(const cal_osl_term_t *term, cal_cpx_t m_raw)
{
  if (term == 0)
  {
    return m_raw;
  }

  /* Gamma = (M - e00) / (e11 * (M - e00) + e_track) */
  cal_cpx_t d   = cpx_sub(m_raw, term->e00);
  cal_cpx_t den = cpx_add(cpx_mul(term->e11, d), term->e_track);
  if (cpx_mag2(den) < 1e-10f)
  {
    cal_cpx_t sat = { 1.0f, 0.0f };
    return sat;
  }
  return cpx_div(d, den);
}

cal_cpx_t cal_osl_apply(uint32_t idx, cal_cpx_t m_raw)
{
  if (g_cal_active == 0U || idx >= g_cal_points)
  {
    return m_raw;
  }
  return cal_osl_apply_term(&g_terms[idx], m_raw);
}

/* Port exacto de dt_cal_check() (ref/NanoVNA-DipStick/vna_modules/dt_ui.c):
   Inmune a la amplitud absoluta (compara relaciones vectoriales entre OPEN, SHORT y LOAD). */
cal_warn_t cal_osl_check_step(uint8_t step, uint32_t num_points)
{
  if (step == 0U || num_points == 0U)
  {
    return CAL_WARN_NONE;
  }
  if (num_points > CAL_OSL_MAX_POINTS)
  {
    num_points = CAL_OSL_MAX_POINTS;
  }

  uint32_t votes_load      = 0U;
  uint32_t votes_open      = 0U;
  uint32_t votes_short     = 0U;
  uint32_t votes_open_load = 0U;
  uint32_t judged          = 0U;

  for (uint32_t i = 0U; i < num_points; i++)
  {
    cal_cpx_t o = g_stage_open[i];
    cal_cpx_t s = g_stage_short[i];
    cal_cpx_t l = g_stage_load[i];
    judged++;

    if (step == 1U)
    {
      float sum2 = (o.re + s.re) * (o.re + s.re) + (o.im + s.im) * (o.im + s.im);
      float dif2 = (o.re - s.re) * (o.re - s.re) + (o.im - s.im) * (o.im - s.im);
      if (sum2 <= 0.81f * dif2)
      {
        continue; /* |o + s| <= 0.9 |o - s|: no claramente erroneo */
      }
      float mo2 = o.re * o.re + o.im * o.im;
      float ms2 = s.re * s.re + s.im * s.im;
      if ((s.re * o.re + s.im * o.im) > 0.0f && mo2 < 4.0f * ms2 && ms2 < 4.0f * mo2)
      {
        votes_open++;      /* Misma pieza dos veces (OPEN) */
      }
      else if (ms2 < mo2)
      {
        votes_load++;      /* SHORT leyo mucho mas pequeno: parece un LOAD */
      }
      else
      {
        votes_open_load++; /* OPEN leyo mucho mas pequeno: OPEN parecia un LOAD */
      }
    }
    else
    {
      float span2  = (o.re - s.re) * (o.re - s.re) + (o.im - s.im) * (o.im - s.im);
      float dopen  = (l.re - o.re) * (l.re - o.re) + (l.im - o.im) * (l.im - o.im);
      float dshort = (l.re - s.re) * (l.re - s.re) + (l.im - s.im) * (l.im - s.im);
      if (dopen < dshort)
      {
        if (dopen < 0.0625f * span2)
        {
          float sum2 = (o.re + s.re) * (o.re + s.re) + (o.im + s.im) * (o.im + s.im);
          if (sum2 <= 0.16f * span2)
          {
            votes_open++;      /* OPEN y SHORT formaban un buen par: esto es OPEN */
          }
          else
          {
            votes_open_load++; /* OPEN y LOAD coinciden */
          }
        }
      }
      else if (dshort < 0.0625f * span2)
      {
        votes_short++;         /* Esto parece un SHORT */
      }
    }
  }

  uint32_t half = judged / 2U;
  if (judged == 0U)
  {
    return CAL_WARN_NONE;
  }
  if (step == 2U && (votes_open + votes_open_load) > half)
  {
    return (votes_open_load > votes_open) ? CAL_WARN_OPEN_WAS_LOAD : CAL_WARN_LOOKS_OPEN;
  }
  if (votes_open_load > half) { return CAL_WARN_OPEN_WAS_LOAD; }
  if (votes_load      > half) { return CAL_WARN_LOOKS_LOAD;    }
  if (votes_open      > half) { return CAL_WARN_LOOKS_OPEN;    }
  if (votes_short     > half) { return CAL_WARN_LOOKS_SHORT;   }
  return CAL_WARN_NONE;
}

void cal_set_ref_z0(uint8_t z0_ohm)
{
  g_ref_z0 = (z0_ohm == 75U) ? 75U : 50U;
}

uint8_t cal_get_ref_z0(void)
{
  return g_ref_z0;
}

cal_cpx_t cal_gamma_to_ref(cal_cpx_t gamma_50)
{
  if (g_ref_z0 != 75U)
  {
    return gamma_50;
  }
  /* r0 = (75 - 50) / (75 + 50) = 0.2 -> Gamma_75 = (Gamma_50 - 0.2) / (1 - 0.2 * Gamma_50) */
  const float r0 = 0.2f;
  cal_cpx_t num = { gamma_50.re - r0, gamma_50.im };
  cal_cpx_t den = { 1.0f - r0 * gamma_50.re, -r0 * gamma_50.im };
  return cpx_div(num, den);
}

float cal_cpx_abs(cal_cpx_t z)
{
  return sqrtf(z.re * z.re + z.im * z.im);
}

float cal_gamma_to_vswr(cal_cpx_t gamma_50)
{
  cal_cpx_t g_ref = cal_gamma_to_ref(gamma_50);
  float mag = cal_cpx_abs(g_ref);
  if (mag < 0.0f)
  {
    mag = 0.0f;
  }
  if (mag > 0.8181818f)
  {
    mag = 0.8181818f; /* (1 + 9/11) / (1 - 9/11) = 10.0 */
  }

  float vswr = (1.0f + mag) / (1.0f - mag);
  if (vswr < 1.0f)  { vswr = 1.0f; }
  if (vswr > 10.0f) { vswr = 10.0f; }
  return vswr;
}

cal_imp_t cal_gamma_to_impedance(cal_cpx_t gamma)
{
  cal_imp_t z;
  float gr = gamma.re;
  float gi = gamma.im;
  float one_m_gr = 1.0f - gr;
  float denom = one_m_gr * one_m_gr + gi * gi;

  if (denom < 1e-5f)
  {
    z.r       = 9999.0f;
    z.x       = 0.0f;
    z.is_open = 1U;
    return z;
  }

  float r = 50.0f * (1.0f - gr * gr - gi * gi) / denom;
  float x = 50.0f * (2.0f * gi) / denom;

  if (r < 0.0f)
  {
    r = 0.0f;
  }

  if (r > 9999.0f || x > 9999.0f || x < -9999.0f)
  {
    z.r       = 9999.0f;
    z.x       = 0.0f;
    z.is_open = 1U;
    return z;
  }

  z.r       = r;
  z.x       = x;
  z.is_open = 0U;
  return z;
}
