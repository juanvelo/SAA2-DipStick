/**
  * @file     cal_osl.h
  * @brief    Calibracion vectorial 1-puerto SOLT/OSL (Open-Short-Load) de 3 terminos
  *           para 101 puntos en punto flotante (float complejo).
  *
  *           Modelo estandar de caja de errores de 1 puerto:
  *             M = e00 + (e_track * Gamma) / (1 - e11 * Gamma)
  *
  *           A partir de las 3 mediciones brutas M_O (Gamma=+1), M_S (Gamma=-1), M_L (Gamma=0):
  *             e00     = M_L
  *             e11     = (M_O + M_S - 2*M_L) / (M_O - M_S)
  *             e_track = 2 * (M_O - M_L) * (M_L - M_S) / (M_O - M_S)
  *
  *           Correccion en vivo:
  *             Gamma   = (M - e00) / (e11 * (M - e00) + e_track)
  */

#ifndef __CAL_OSL_H
#define __CAL_OSL_H

#include <stdint.h>

#define CAL_OSL_MAX_POINTS  101U

typedef struct
{
  float re;
  float im;
} cal_cpx_t;

typedef struct
{
  cal_cpx_t e00;      /* Directividad */
  cal_cpx_t e11;      /* Desajuste de fuente */
  cal_cpx_t e_track;  /* Seguimiento de reflexion (e10 * e01) */
} cal_osl_term_t;

/**
  * @brief  Inicializa el modulo de calibracion en estado RAW (inactivo).
  */
void cal_osl_init(void);

/**
  * @brief  Desactiva la calibracion OSL activa volviendo a modo RAW.
  */
void cal_osl_clear(void);

/**
  * @brief  Devuelve 1 si existe calibracion OSL activa para el rango band_id.
  */
uint8_t cal_osl_is_active_for_band(uint8_t band_id);

/**
  * @brief  Guarda un punto en los buffers temporales del asistente (sin alterar la cal activa).
  */
void cal_osl_stage_open(uint32_t idx, cal_cpx_t m_open);
void cal_osl_stage_short(uint32_t idx, cal_cpx_t m_short);
void cal_osl_stage_load(uint32_t idx, cal_cpx_t m_load);

/**
  * @brief  Calcula los 3 terminos de error (e00, e11, e_track) a partir de los buffers
  *         temporales y activa la calibracion para band_id.
  * @retval 1 si la calibracion es valida y quedo activa; 0 si los datos son degenerados
  *         (en cuyo caso se preserva intacta la calibracion previa).
  */
uint8_t cal_osl_compute_and_activate(uint8_t band_id, uint32_t num_points);

/**
  * @brief  Devuelve puntero de solo lectura a la tabla activa de 101 coeficientes OSL.
  */
const cal_osl_term_t *cal_osl_get_terms(void);

/**
  * @brief  Carga una tabla de coeficientes OSL (ej. desde Flash) y activa la calibracion
  *         para band_id.
  * @retval 1 si los parametros son validos, 0 en caso contrario.
  */
uint8_t cal_osl_load_terms(uint8_t band_id, uint32_t num_points, const cal_osl_term_t *terms);

/**
  * @brief  Escribe un termino individual (usado al interpolar desde una ranura Flash)
  *         y activa la tabla cargada para band_id.
  */
void cal_osl_set_term(uint32_t idx, cal_osl_term_t term);
void cal_osl_activate_loaded(uint8_t band_id, uint32_t num_points);

/**
  * @brief  Aplica la correccion vectorial 1-puerto al punto idx.
  */
cal_cpx_t cal_osl_apply(uint32_t idx, cal_cpx_t m_raw);

/**
  * @brief  Aplica un termino OSL puntual (usado en Modo Sintonia en una sola frecuencia).
  */
cal_cpx_t cal_osl_apply_term(const cal_osl_term_t *term, cal_cpx_t m_raw);

typedef enum
{
  CAL_WARN_NONE          = 0, /* La pieza medida parece correcta */
  CAL_WARN_LOOKS_OPEN    = 1, /* Lectura igual a OPEN */
  CAL_WARN_LOOKS_SHORT   = 2, /* Lectura igual a SHORT */
  CAL_WARN_LOOKS_LOAD    = 3, /* Lectura igual a LOAD */
  CAL_WARN_OPEN_WAS_LOAD = 4  /* En SHORT: OPEN parecia LOAD; en LOAD: OPEN y LOAD iguales */
} cal_warn_t;

/**
  * @brief  Verificacion vectorial inmune a amplitud absoluta (port de dt_cal_check).
  *         step = 0 (OPEN, siempre NONE), 1 (SHORT vs OPEN), 2 (LOAD vs OPEN/SHORT).
  */
cal_warn_t cal_osl_check_step(uint8_t step, uint32_t num_points);

/**
  * @brief  Configura la impedancia de referencia para SWR y Carta de Smith (50 o 75 Ohm).
  *         La calibracion OSL y el calculo de Z = R + jX siempre usan 50 Ohm.
  */
void      cal_set_ref_z0(uint8_t z0_ohm);
uint8_t   cal_get_ref_z0(void);

/**
  * @brief  Renormaliza Gamma_50 a la impedancia de referencia activa (50 o 75 Ohm):
  *         Gamma_Z0 = (Gamma_50 - r0) / (1 - r0 * Gamma_50), r0 = (Z0 - 50) / (Z0 + 50).
  */
cal_cpx_t cal_gamma_to_ref(cal_cpx_t gamma_50);

typedef struct
{
  float   r;          /* Resistencia R en ohmios (>= 0) */
  float   x;          /* Reactancia X en ohmios (+ inductiva, - capacitiva) */
  uint8_t is_open;    /* 1 si D < 1e-5 o impedancia fuera de rango (OPEN / alta Z) */
} cal_imp_t;

/**
  * @brief  Magnitud |z| de un numero complejo.
  */
float cal_cpx_abs(cal_cpx_t z);

/**
  * @brief  Convierte coeficiente de reflexion complejo Gamma_50 a ROE (1.0 .. 10.0)
  *         respecto a la referencia activa (50 o 75 Ohm).
  */
float cal_gamma_to_vswr(cal_cpx_t gamma_50);

/**
  * @brief  Convierte Gamma_50 = gr + j*gi a impedancia compleja fisica Z = R + jX (50 ohm).
  *         D = (1 - gr)^2 + gi^2. Si D < 1e-5, marca is_open = 1.
  */
cal_imp_t cal_gamma_to_impedance(cal_cpx_t gamma_50);

#endif /* __CAL_OSL_H */
