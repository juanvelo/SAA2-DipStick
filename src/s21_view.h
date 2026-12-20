/**
  * @file     s21_view.h
  * @brief    Pantalla 09 S21 / Filter (Transmision 2-puertos: LOGMAG 0..-80 dB,
  *           PHASE -180..+180 deg, perdida de insercion IL, ancho de banda -3 dB,
  *           marcador [PEAK]/[MAN] y selector de rango R0..R5 / banda / Custom Start-Stop).
  */

#ifndef __S21_VIEW_H
#define __S21_VIEW_H

#include <stdint.h>
#include "input.h"

typedef enum
{
  S21_ACT_NONE = 0,
  S21_ACT_EXIT_MENU
} s21_act_t;

/**
  * @brief  Entra a la pantalla 09 S21 / Filter preparando la calibracion S21 para el rango activo.
  */
void s21_view_enter(uint8_t active_band_idx, uint32_t now_ms);

/**
  * @brief  Procesa eventos de entrada (botones fisicos, tactil, soft keys, selector de rango y teclado).
  */
s21_act_t s21_view_handle(input_event_t ev, uint8_t active_band_idx, uint32_t now_ms);

/**
  * @brief  Ejecuta 1 punto de barrido S21 (no bloqueante entre puntos para respuesta tactil fluida).
  */
void s21_view_sweep_step(void (*delay_fn)(uint32_t ms));

#endif /* __S21_VIEW_H */
