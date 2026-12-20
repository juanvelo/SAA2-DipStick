/**
  * @file     cal_s21.h
  * @brief    Motor matematico de calibracion vectorial 2-puertos S21 (Thru + Isoln opcional)
  *           para 101 puntos en punto flotante (Cortex-M4F con FPU).
  *
  *           Modelo estandar de respuesta de transmision:
  *             S21 = (M21 - E_X) / (E_T - E_X)
  *           donde:
  *             - E_T : medicion compleja de Thru (Puerto 1 -> Puerto 2 directo)
  *             - E_X : medicion compleja de Isoln (piso de aislamiento, (0,0) si no esta activo)
  *
  *           Barrera estricta en 140 MHz:
  *             Nunca se interpola E_T ni E_X entre un punto < 140 MHz (Si5351A)
  *             y un punto >= 140 MHz (ADF4350).
  */

#ifndef __CAL_S21_H
#define __CAL_S21_H

#include <stdint.h>
#include "cal_osl.h"

#define CAL_S21_MAX_POINTS    CAL_OSL_MAX_POINTS   /* 101 puntos */
#define CAL_S21_CROSSOVER_HZ  140000000UL          /* Frontera Si5351A / ADF4350 */
#define CAL_S21_MIN_DB        (-120.0f)            /* Piso seguro para evitar -inf / NaN */
#define CAL_S21_MAX_Z_OHM     99999.0f             /* Techo seguro para |Z_ser| abierto */

#define CAL_S21_FLAG_THRU     (1UL << 0)           /* E_T (Thru) valido */
#define CAL_S21_FLAG_ISOLN    (1UL << 1)           /* E_X (Isoln) valido y activo */

typedef struct
{
  cal_cpx_t e_t;      /* Termino complejo de Thru */
  cal_cpx_t e_x;      /* Termino complejo de Isoln (0,0 si no activo) */
  uint32_t  flags;    /* CAL_S21_FLAG_THRU | CAL_S21_FLAG_ISOLN */
} cal_s21_term_t;

/**
  * @brief  Inicializa el modulo S21 en estado sin calibrar (identidad E_T = 1+j0, E_X = 0+j0).
  */
void cal_s21_init(void);

/**
  * @brief  Desactiva la calibracion S21 activa volviendo a modo RAW.
  */
void cal_s21_clear(void);

/**
  * @brief  Devuelve 1 si existe calibracion S21 activa (Thru valido).
  */
uint8_t cal_s21_is_active(void);

/**
  * @brief  Devuelve las banderas activas (CAL_S21_FLAG_THRU / CAL_S21_FLAG_ISOLN).
  */
uint32_t cal_s21_get_flags(void);

/**
  * @brief  Guarda un punto en los buffers temporales del asistente (sin alterar la cal activa).
  */
void cal_s21_stage_thru(uint32_t idx, cal_cpx_t m_thru);
void cal_s21_stage_isoln(uint32_t idx, cal_cpx_t m_isoln);

/**
  * @brief  Valida y activa los coeficientes S21 a partir de los buffers temporales.
  * @param  slot_id     Identificador de ranura (0..5).
  * @param  num_points  Numero de puntos medidos (1..101).
  * @param  with_isoln  1 para activar E_X (Isoln), 0 para fijar E_X = (0,0).
  * @retval 1 si E_T (y E_T - E_X) es valido en la mayoria de puntos; 0 si degenerado.
  */
uint8_t cal_s21_compute_and_activate(uint8_t slot_id, uint32_t num_points, uint8_t with_isoln);

/**
  * @brief  Devuelve punteros de solo lectura a las tablas activas E_T y E_X (101 puntos).
  */
const cal_cpx_t *cal_s21_get_et_table(void);
const cal_cpx_t *cal_s21_get_ex_table(void);

/**
  * @brief  Carga tablas E_T (y opcionalmente E_X) desde Flash y activa la calibracion S21.
  */
uint8_t cal_s21_load_tables(uint8_t slot_id, uint32_t num_points, uint32_t flags,
                            const cal_cpx_t *e_t, const cal_cpx_t *e_x);

/**
  * @brief  Escribe un punto individual en la tabla activa (para carga interpolada) y activa.
  */
void cal_s21_set_point(uint32_t idx, cal_cpx_t e_t, cal_cpx_t e_x);
void cal_s21_activate_loaded(uint8_t slot_id, uint32_t num_points, uint32_t flags);

/**
  * @brief  Aplica la correccion compleja S21 = (M21 - E_X) / (E_T - E_X) con un termino puntual.
  *         Si CAL_S21_FLAG_ISOLN no esta activo, usa E_X = (0,0).
  *         Protegido contra denominador cercano a cero.
  */
cal_cpx_t cal_s21_apply_term(cal_cpx_t e_t, cal_cpx_t e_x, uint32_t flags, cal_cpx_t m21_raw);

/**
  * @brief  Aplica la correccion S21 activa al punto idx (devuelve m21_raw si no esta activa).
  */
cal_cpx_t cal_s21_apply(uint32_t idx, cal_cpx_t m21_raw);

/**
  * @brief  Convierte S21 complejo a magnitud en dB: 20 * log10(|S21|), acotado a >= CAL_S21_MIN_DB (-120 dB).
  */
float cal_s21_to_db(cal_cpx_t s21);

/**
  * @brief  Convierte S21 complejo a fase en grados [-180.0, +180.0] mediante atan2f.
  */
float cal_s21_to_phase_deg(cal_cpx_t s21);

/**
  * @brief  Calcula impedancia serie de 2 puertos (choques de ferrita / baluns):
  *           Z_ser = 2 * z0 * (1 - S21) / S21
  *         Protegido contra |S21|^2 < 1e-8 (circuito abierto / ruido) y NaN,
  *         acotando |Z| a CAL_S21_MAX_Z_OHM (99999 Ohm).
  * @retval 1 si la lectura es valida (no saturada), 0 si abierto/saturado (>= 99999 Ohm).
  */
uint8_t cal_s21_to_z_series(cal_cpx_t s21, float z0,
                            float *r_out, float *x_out, float *z_mag_out);

/**
  * @brief  Interpola E_T (polar) y E_X (cartesiano) para freq_hz dentro de [f_start, f_stop],
  *         respetando estrictamente la barrera de 140 MHz (nunca mezcla puntos < 140 MHz
  *         con puntos >= 140 MHz).
  * @retval 1 si la interpolacion es valida, 0 si los parametros estan fuera de rango o invalidos.
  */
uint8_t cal_s21_interp_terms(uint32_t f_start, uint32_t f_stop, uint32_t num_points,
                             uint32_t flags, const cal_cpx_t *e_t_src, const cal_cpx_t *e_x_src,
                             uint32_t freq_hz, cal_s21_term_t *term_out);

#endif /* __CAL_S21_H */
