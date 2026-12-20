/**
  * @file     touch.h
  * @brief    Driver del panel tactil resistivo XPT2046 en SPI1 compartido
  *           para Zeenko SAA-2 (AT32F403A).
  *
  *           Cableado verificado en PINOUT.md / SAA2_original.bin:
  *           - Bus compartido SPI1 remapeado: PB3 (SCK), PB4 (MISO), PB5 (MOSI)
  *           - TOUCH_CS  : PB7 (activo en BAJO)
  *           - TOUCH_IRQ : PB8 (entrada Pull-Up, activo en BAJO al tocar)
  *           - LCD_CS    : PA15 (se garantiza ALTO antes de bajar PB7)
  *           - SD_CS     : PB9  (se mantiene ALTO)
  *           - Velocidad : APB2 / 128 = 937.5 kHz (<= 2 MHz), restaurando la
  *             velocidad previa de SPI1 (ILI9341) al finalizar cada lectura.
  */

#ifndef __TOUCH_H
#define __TOUCH_H

#include <stdint.h>

#ifdef TARGET_SAA2N
/* Constantes de calibracion tactil de fabrica (SAA2N_original.bin off 0x114E4 / 0x080154E4).
 * Panel 4.0": eje X invertido fisicamente (3760 -> 395, dx = -3365), Y normal (+3278). */
#define TOUCH_CAL_X1          3760
#define TOUCH_CAL_Y1          414
#define TOUCH_CAL_X2          395
#define TOUCH_CAL_Y2          3692
#else
/* Constantes de calibracion tactil de fabrica (extraidas de SAA2_original.bin 0x080158C4).
 * Ajustables facilmente si algun ejemplar o panel tiene ejes invertidos o desplazados. */
#define TOUCH_CAL_X1          380
#define TOUCH_CAL_Y1          561
#define TOUCH_CAL_X2          3534
#define TOUCH_CAL_Y2          3650
#endif
#define TOUCH_CAL_MARGIN      16

/* Orientacion 180 deg (SMA arriba, coincidente con MADCTL = 0xE8 de ili9341.c) */
#define TOUCH_ROTATE_180      1
#define TOUCH_SWAP_XY         0

/* Umbral minimo de presion Z = Z1 + (4095 - Z2) para descartar ruido */
#define TOUCH_Z_THRESHOLD     120U

typedef struct
{
  uint16_t x;       /* Coordenada X mapeada a pantalla (0 .. 319) */
  uint16_t y;       /* Coordenada Y mapeada a pantalla (0 .. 239) */
  uint16_t z;       /* Presion estimada Z = Z1 + (4095 - Z2)      */
  uint16_t raw_x;   /* Mediana cruda 12-bit del canal X (0x91)    */
  uint16_t raw_y;   /* Mediana cruda 12-bit del canal Y (0xD1)    */
} touch_point_t;

/**
  * @brief  Inicializa PB7 (TOUCH_CS), PB8 (TOUCH_IRQ) y envia comando power-down
  *         0xD4 al XPT2046 para habilitar PENIRQ. Debe llamarse despues de ili9341_init().
  */
void touch_init(void);

/**
  * @brief  Comprobacion rapida por hardware (PB8 == BAJO) sin ocupar SPI1.
  * @retval 1 si el panel esta tocado, 0 si no.
  */
uint8_t touch_is_pressed(void);

/**
  * @brief  Lee la posicion tactil filtrada (mediana de 5 muestras para X, Y, Z1 y Z2)
  *         cambiando temporalmente SPI1 a 937.5 kHz y restaurandolo al salir.
  * @param  out  Estructura de destino con (x, y) mapeadas a 320x240.
  * @retval 1 si se detecto un toque valido y estable; 0 si no hay toque o fue ruido.
  */
uint8_t touch_read(touch_point_t *out);

#endif /* __TOUCH_H */
