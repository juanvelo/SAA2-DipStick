/**
  * @file     at32f403a_407_conf.h
  * @brief    Configuracion de la libreria AT32F403A para Zeenko SAA-2.
  */

#ifndef __AT32F403A_407_CONF_H
#define __AT32F403A_407_CONF_H

#ifdef __cplusplus
extern "C" {
#endif

/* Cristal/TCXO externo de la placa Zeenko SAA-2: 24 MHz */
#if !defined (HEXT_VALUE)
#define HEXT_VALUE                       ((uint32_t)24000000)
#endif

#define HEXT_STARTUP_TIMEOUT             ((uint16_t)0x3000)
#define HICK_VALUE                       ((uint32_t)8000000)
#define LEXT_VALUE                       ((uint32_t)32768)

/* Modulos habilitados */
#define CRM_MODULE_ENABLED
#define GPIO_MODULE_ENABLED
#define SPI_MODULE_ENABLED
#define ADC_MODULE_ENABLED
#define DMA_MODULE_ENABLED
#define FLASH_MODULE_ENABLED
#define MISC_MODULE_ENABLED
#define USB_MODULE_ENABLED

#ifdef CRM_MODULE_ENABLED
#include "at32f403a_407_crm.h"
#endif

#ifdef GPIO_MODULE_ENABLED
#include "at32f403a_407_gpio.h"
#endif

#ifdef SPI_MODULE_ENABLED
#include "at32f403a_407_spi.h"
#endif

#ifdef ADC_MODULE_ENABLED
#include "at32f403a_407_adc.h"
#endif

#ifdef DMA_MODULE_ENABLED
#include "at32f403a_407_dma.h"
#endif

#ifdef FLASH_MODULE_ENABLED
#include "at32f403a_407_flash.h"
#endif

#ifdef MISC_MODULE_ENABLED
#include "at32f403a_407_misc.h"
#endif

#ifdef USB_MODULE_ENABLED
#include "at32f403a_407_usb.h"
#endif

#ifdef __cplusplus
}
#endif

#endif /* __AT32F403A_407_CONF_H */
