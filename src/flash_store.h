/**
  * @file     flash_store.h
  * @brief    Persistencia multi-ranura de calibracion vectorial OSL en Flash interna
  *           del AT32F403A (6 ranuras independientes de 4 KB = 24 KB totales).
  *
  *           Zona reservada en saa2_at32f403a.ld (compatible con chips de 256 KB):
  *           - CAL_FLASH : 0x08039000 - 0x0803EFFF (24 KB = 6 ranuras x 4 KB)
  *           - Ranura 0  : 0x08039000 - 0x08039FFF (2 sectores de 2 KB)
  *           - Ranura 1  : 0x0803A000 - 0x0803AFFF (2 sectores de 2 KB)
  *           - Ranura 2  : 0x0803B000 - 0x0803BFFF (2 sectores de 2 KB)
  *           - Ranura 3  : 0x0803C000 - 0x0803CFFF (2 sectores de 2 KB)
  *           - Ranura 4  : 0x0803D000 - 0x0803DFFF (2 sectores de 2 KB)
  *           - Ranura 5  : 0x0803E000 - 0x0803EFFF (2 sectores de 2 KB)
  *           - 0x0803F000 - 0x0803FFFF (4 KB): intacto al final de la Flash.
  */

#ifndef __FLASH_STORE_H
#define __FLASH_STORE_H

#include <stdint.h>
#include "cal_osl.h"
#include "cal_s21.h"

/* Region dedicada S21_FLASH (0x08036000 - 0x08038FFF, 12 KB = 6 ranuras x 2 KB) */
#define FLASH_S21_BASE            0x08036000UL
#define FLASH_S21_SLOT_SIZE       0x0800UL     /* 2048 bytes = 1 sector */
#define FLASH_S21_SLOTS           6U
#define S21_SLOT_ADDR(slot)       (FLASH_S21_BASE + ((uint32_t)(slot) * FLASH_S21_SLOT_SIZE))

#define FLASH_S21_MAGIC           0x53323143UL /* "S21C" */
#define FLASH_S21_VERSION         1UL

/* Region OSL CAL_FLASH (0x08039000 - 0x0803EFFF, 24 KB = 6 ranuras x 4 KB, INTACTA v1.0.0) */

#define FLASH_STORE_BASE_ADDR     0x08039000UL
#define FLASH_STORE_SECTOR_SIZE   2048UL
#define FLASH_STORE_SECTORS_SLOT  2U
#define FLASH_STORE_SLOT_SIZE     (FLASH_STORE_SECTOR_SIZE * FLASH_STORE_SECTORS_SLOT) /* 0x1000 = 4 KB */
#define FLASH_STORE_NUM_SLOTS     6U

#define CAL_SLOT_ADDR(slot)       (FLASH_STORE_BASE_ADDR + ((uint32_t)(slot) * FLASH_STORE_SLOT_SIZE))

#define FLASH_STORE_MAGIC         0x53414132UL /* "SAA2" */
#define FLASH_STORE_VERSION       1UL

/**
  * @brief  Borra UNICAMENTE los 2 sectores de 2 KB correspondientes a `slot` (0..5),
  *         programa cabecera + 101 coeficientes complejos + CRC32 palabra por palabra
  *         y verifica leyendo de vuelta desde Flash. No altera las otras 5 ranuras.
  * @retval 1 si la grabacion y verificacion tuvieron exito, 0 en caso de error.
  */
uint8_t flash_store_save_slot(uint8_t slot, uint32_t f_start, uint32_t f_stop,
                              uint32_t num_points, const cal_osl_term_t *terms);

/**
  * @brief  Consulta rapida de validez de la ranura `slot` (0..5): verifica magic,
  *         version, num_points, range_idx == slot, coincidencia de f_start/f_stop
  *         y CRC32 integro sobre todo el bloque.
  * @retval 1 si la ranura tiene calibracion valida para ese rango, 0 si no.
  */
uint8_t flash_store_slot_is_valid(uint8_t slot, uint32_t f_start, uint32_t f_stop);

/**
  * @brief  Valida la ranura `slot` (0..5) y carga directamente sus 101 coeficientes
  *         en cal_osl (activando CAL: OSL para esa banda) sin usar RAM adicional.
  * @retval 1 si se cargo una calibracion valida, 0 si la ranura esta virgen o no coincide.
  */
uint8_t flash_store_load_slot(uint8_t slot, uint32_t f_start, uint32_t f_stop);

/**
  * @brief  Busca entre las 6 ranuras Flash (0..5) la calibracion valida con menor
  *         ancho de banda que cubra [sweep_lo, sweep_hi] (o al menos [band_lo, band_hi]).
  *         Si coincide 1:1 carga directo; si cubre un rango mas ancho interpola
  *         linealmente los 101 terminos complejos (e00, e11, e_track) en cal_osl.
  * @retval Indice de ranura (0..5) cargada, o -1 si ninguna ranura cubre la banda.
  */
int8_t flash_store_load_best_for_range(uint8_t band_id,
                                       uint32_t sweep_lo, uint32_t sweep_hi,
                                       uint32_t band_lo,  uint32_t band_hi);

/**
  * @brief  Devuelve 1 si existe al menos una ranura Flash valida que cubra [band_lo, band_hi].
  */
uint8_t flash_store_has_cal_for_range(uint32_t band_lo, uint32_t band_hi);

/**
  * @brief  Consulta si la ranura `slot` (0..5) tiene una calibracion valida (cualquier rango)
  *         y opcionalmente devuelve su [f_start, f_stop].
  */
uint8_t flash_store_get_slot_info(uint8_t slot, uint32_t *f_start_out, uint32_t *f_stop_out);

/**
  * @brief  Busca la ranura Flash valida mas estrecha que cubra `freq_hz` e interpola
  *         linealmente el termino OSL exacto (e00, e11, e_track) para esa frecuencia.
  *         No modifica la tabla de 101 puntos de la banda activa (ideal para 05 Sintonia).
  * @retval Indice de ranura (0..5) si encontrada, o -1 si ninguna ranura cubre freq_hz.
  */
int8_t flash_store_get_term_at_freq(uint32_t freq_hz, cal_osl_term_t *term_out);

/**
  * @brief  Devuelve el indice de ranura Flash (0..5) cargado actualmente para la banda
  *         activa, o -1 si opera sin calibracion.
  */
int8_t flash_store_get_active_slot(void);

/**
  * @brief  Valida la ranura `slot` (0..5) una sola vez y devuelve puntero de solo lectura
  *         a sus 101 terminos OSL directamente en Flash (0 bytes de RAM extra), junto
  *         con sus limites [f_start, f_stop]. Devuelve 0 si la ranura esta vacia/invalida.
  */
const cal_osl_term_t *flash_store_get_slot_terms(uint8_t slot, uint32_t *f_start_out, uint32_t *f_stop_out);

/* ==================== Persistencia S21 en S21_FLASH (0x08036000 - 0x08038FFF) ==================== */

/**
  * @brief  Borra UNICAMENTE el sector de 2 KB de `slot` (0..5) dentro de S21_FLASH
  *         (sin tocar CAL_FLASH ni CFG_FLASH), graba cabecera + flags + E_T[101] + E_X[101] + CRC32
  *         y verifica leyendo de vuelta desde Flash.
  * @param  e_x  Puede ser NULL si CAL_S21_FLAG_ISOLN no esta activo (se graba 0 deterministico).
  * @retval 1 si la grabacion y verificacion tuvieron exito, 0 en caso de error.
  */
uint8_t flash_store_save_s21(uint8_t slot, uint32_t f_start, uint32_t f_stop,
                             uint32_t num_points, uint32_t s21_flags,
                             const cal_cpx_t *e_t, const cal_cpx_t *e_x);

/**
  * @brief  Valida la ranura S21 `slot` (0..5) contra magic, version, num_points,
  *         rango [f_start, f_stop] y CRC32, y carga E_T/E_X en cal_s21.
  * @retval 1 si se cargo una calibracion S21 valida, 0 si vacia/invalida/no coincide.
  */
uint8_t flash_store_load_s21(uint8_t slot, uint32_t f_start, uint32_t f_stop);

/**
  * @brief  Consulta rapida de banderas S21 de la ranura `slot` (0..5) tras verificar
  *         magic, version, num_points y CRC32.
  * @retval Banderas (CAL_S21_FLAG_THRU | CAL_S21_FLAG_ISOLN) si valida, o 0 si vacia/invalida.
  */
uint32_t flash_store_get_s21_flags(uint8_t slot);

/**
  * @brief  Consulta rango [f_start, f_stop] y banderas de una ranura S21 valida (0..5).
  * @retval 1 si valida, 0 si vacia o corrupta.
  */
uint8_t flash_store_get_s21_slot_info(uint8_t slot, uint32_t *f_start_out,
                                      uint32_t *f_stop_out, uint32_t *flags_out);

/**
  * @brief  Busca la ranura S21 valida mas estrecha que cubra `freq_hz` del mismo lado de
  *         140 MHz e interpola (E_T, E_X) respetando estrictamente la barrera de 140 MHz.
  * @retval Indice de ranura (0..5) si encontrada, o -1 si ninguna ranura valida cubre freq_hz.
  */
int8_t flash_store_get_s21_term_at_freq(uint32_t freq_hz, cal_s21_term_t *term_out);

#endif /* __FLASH_STORE_H */
