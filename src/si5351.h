/**
  * @file     si5351.h
  * @brief    Driver Si5351A por Soft-I2C (PB0=SDA, PB1=SCL, dir. 0x60)
  *           para Zeenko SAA-2 (cristal externo 24 MHz, TX=CLK2, LO=CLK0).
  */

#ifndef __SI5351_H
#define __SI5351_H

#include <stdint.h>

#define SI5351_I2C_ADDR_7BIT   0x60U
#define SI5351_XTAL_FREQ_HZ    24000000UL
#define SI5351_FREQ_MIN_HZ     50000UL
#define SI5351_FREQ_MAX_HZ     140000000UL

uint8_t si5351_init(void);
uint8_t si5351_set_freq_tx(uint32_t freq_hz);
uint8_t si5351_set_tx_enable(uint8_t enable);

/**
  * @brief  Sintoniza simultaneamente TX (CLK2) y LO/RX (CLK0) en 50 kHz .. 140 MHz:
  *         - <= 100 MHz: PLLA fijo (816 MHz) + MultiSynth fraccional + R_DIV (/32, /4, /1).
  *         - >  100 MHz: MS0=MS2=6 entero con PLLA (LO) y PLLB (TX) en 600..840 MHz.
  */
uint8_t si5351_set_freq_rx_tx(uint32_t tx_hz, uint32_t rx_hz);

/**
  * @brief  Habilita o deshabilita ambos canales CLK0 (LO) y CLK2 (TX) (REG 0x03 = 0xFA / 0xFF).
  */
uint8_t si5351_set_rx_tx_enable(uint8_t enable);

#endif /* __SI5351_H */
