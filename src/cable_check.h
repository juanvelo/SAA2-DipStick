/**
  * @file     cable_check.h
  * @brief    Pantalla 06 Cable (Cable Check) en 320x240 horizontal (100% espanol ASCII).
  *           Medicion 1-puerto (S11 en Puerto 1, extremo lejano abierto o en corto):
  *           - Regresion lineal de fase desenvuelta (exacto de dt_cable_analyze).
  *           - Longitud en m / ft, estado del extremo (ABIERTO / CORTO / CARGA 50 / MUY LARGO).
  *           - Presets VF en Flash (.rodata): RG-58, RG-213, RG-316, RG-6, LMR-400 + Manual (0.50-0.99).
  *           - Perdida estimada de ida (RL/2 en dB) en 14, 28, 146 y 435 MHz.
  */

#ifndef __CABLE_CHECK_H
#define __CABLE_CHECK_H

#include <stdint.h>
#include "input.h"

typedef enum
{
  CABLE_ACT_NONE = 0,
  CABLE_ACT_EXIT_MENU
} cable_act_t;

/**
  * @brief  Entra a la pantalla 06 Cable y dibuja la interfaz inicial (conserva
  *         el preset VF y unidades elegidas).
  */
void cable_check_enter(uint32_t now_ms);

/**
  * @brief  Procesa eventos de entrada (botones + tactil) en 06 Cable y en el
  *         selector de VF. Ejecuta el barrido RF al pulsar MEDIR.
  */
cable_act_t cable_check_handle(input_event_t ev, uint32_t now_ms, void (*delay_fn)(uint32_t));

/**
  * @brief  Permite a 07 Prueba Coax guardar un VF medido (50..99 -> 0.50..0.99)
  *         en modo Manual para usarlo de inmediato en 06 Cable.
  */
void cable_check_set_custom_vf(uint8_t vf_hundredths);

#endif /* __CABLE_CHECK_H */
