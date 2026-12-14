/**
  * @file     input.h
  * @brief    Capa de entrada unificada (3 botones fisicos PB13/PB12/PB11 + panel
  *           tactil XPT2046) para SAA2-DipStick.
  *
  *           Eventos logicos:
  *           - IN_PREV / IN_NEXT : LEFT / RIGHT (con auto-repeticion acelerada > 400 ms)
  *           - IN_CLICK          : CENTER al soltar en < 0.8 s
  *           - IN_BACK           : CENTER mantenido >= 0.8 s (no dispara IN_CLICK al soltar)
  *           - IN_TAP(x, y)      : toque en area de contenido (y en [DT_STATUS_H, DT_KEYS_Y))
  *           - IN_SOFTKEY(0..3)  : toque en barra inferior de soft keys (y >= DT_KEYS_Y)
  *           - IN_HEADER_TAP     : toque en barra superior (y < DT_STATUS_H)
  */

#ifndef __INPUT_H
#define __INPUT_H

#include <stdint.h>

typedef enum
{
  IN_NONE = 0,
  IN_PREV,
  IN_NEXT,
  IN_CLICK,
  IN_BACK,
  IN_TAP,
  IN_SOFTKEY,
  IN_HEADER_TAP
} input_type_t;

typedef struct
{
  input_type_t type;
  uint16_t     x;
  uint16_t     y;
  uint8_t      key_idx;  /* 0..3 cuando type == IN_SOFTKEY */
  uint8_t      repeat;   /* 1..8 pasos sugeridos en auto-repeticion acelerada */
} input_event_t;

/**
  * @brief  Inicializa GPIOs de los 3 botones fisicos (PB11, PB12, PB13 pull-up).
  *         touch_init() debe llamarse por separado despues de ili9341_init().
  */
void input_init(void);

/**
  * @brief  Bloquea temporalmente nuevos eventos tactiles durante `lock_ms` (tip. 220 ms)
  *         y exige soltar el dedo al cambiar de pantalla para evitar toques fantasma.
  */
void input_screen_lockout(uint32_t now_ms, uint32_t lock_ms);

/**
  * @brief  Habilita (1) o deshabilita (0) el arrastre tactil continuo dentro del area
  *         de grafica (util para deslizar el marcador en SWR/Smith o TARGET).
  */
void input_set_drag_mode(uint8_t enable_drag);

/**
  * @brief  Invierte (1) o restaura (0) los botones fisicos LEFT y RIGHT.
  */
void input_set_invert_lr(uint8_t invert);

/**
  * @brief  Configura cuantas soft keys (4 o 5) tiene la barra inferior actual.
  */
void input_set_softkey_count(uint8_t count);

/**
  * @brief  Consulta no bloqueante de botones y tactil. Devuelve el siguiente evento logico.
  */
input_event_t input_poll(uint32_t now_ms);

/**
  * @brief  Espera a que todos los botones y el panel tactil queden sueltos.
  */
void input_wait_idle(uint32_t (*millis_fn)(void));

#endif /* __INPUT_H */
