/**
  * @file     tune_mode.h
  * @brief    Pantalla 05 Sintonia (Tune Mode) en 320x240 horizontal y teclado
  *           numerico tactil/botones "INGRESAR FREC" (100% espanol ASCII).
  */

#ifndef __TUNE_MODE_H
#define __TUNE_MODE_H

#include <stdint.h>
#include "input.h"

typedef enum
{
  TUNE_ACT_NONE = 0,
  TUNE_ACT_EXIT_MENU
} tune_act_t;

/**
  * @brief  Entra a 05 Sintonia arrancando cerca de `init_freq_hz` (ej. target o f_dip),
  *         carga el termino OSL interpolado de Flash y dibuja la interfaz estatica.
  */
void tune_mode_enter(uint32_t init_freq_hz, uint32_t now_ms);

/**
  * @brief  Procesa eventos de entrada (botones + tactil) tanto en Sintonia como
  *         en el teclado numerico INGRESAR FREC.
  */
tune_act_t tune_mode_handle(input_event_t ev, uint32_t now_ms);

/**
  * @brief  Ejecuta una medicion RF puntual (no bloqueante, ~10 Hz o inmediata al cambiar
  *         de frecuencia) y actualiza la vista en vivo cuando el teclado esta cerrado.
  */
void tune_mode_measure_step(uint32_t now_ms, void (*delay_fn)(uint32_t));

/**
  * @brief  Devuelve 1 si el teclado numerico esta abierto, 0 si esta en medicion en vivo.
  */
uint8_t tune_mode_in_keypad(void);

#endif /* __TUNE_MODE_H */
