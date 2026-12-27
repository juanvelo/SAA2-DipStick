# Makefile - SAA2-DipStick (Zeenko SAA-2 / SAA-2N, Artery AT32F403A)
# Uso:
#   make                (equivale a make TARGET=SAA2  -> build/firmware.bin)
#   make TARGET=SAA2    (SAA-2  2.8" ILI9341 320x240 -> build/firmware.bin)
#   make TARGET=SAA2N   (SAA-2N 4.0" ST7796S 480x320 -> build/firmware_saa2n.bin)

TARGET      ?= SAA2
BUILD_ROOT  := build
AT32_LIB    := AT32F403A_407_Firmware_Library/libraries
AT32_MW     := AT32F403A_407_Firmware_Library/middlewares

ifeq ($(TARGET),SAA2)
  OBJ_DIR     := $(BUILD_ROOT)/saa2
  OUT_NAME    := firmware
  TARGET_DEFS :=
else ifeq ($(TARGET),SAA2N)
  OBJ_DIR     := $(BUILD_ROOT)/saa2n
  OUT_NAME    := firmware_saa2n
  TARGET_DEFS := -DTARGET_SAA2N
else
  $(error TARGET invalido '$(TARGET)'. Usa TARGET=SAA2 o TARGET=SAA2N)
endif

OUT_ELF     := $(OBJ_DIR)/$(OUT_NAME).elf
OUT_MAP     := $(OBJ_DIR)/$(OUT_NAME).map
OUT_BIN     := $(BUILD_ROOT)/$(OUT_NAME).bin

# Toolchain
PREFIX      := arm-none-eabi-
CC          := $(PREFIX)gcc
AS          := $(PREFIX)gcc -x assembler-with-cpp
OBJCOPY     := $(PREFIX)objcopy
OBJDUMP     := $(PREFIX)objdump
SIZE        := $(PREFIX)size

# Arquitectura Cortex-M4F con FPU por hardware (precision simple)
MCU_FLAGS   := -mcpu=cortex-m4 -mthumb -mfpu=fpv4-sp-d16 -mfloat-abi=hard

# Definiciones del microcontrolador y placa (Zeenko SAA-2/SAA-2N: cristal 24 MHz)
DEFS        := -DAT32F403ACCT7 \
               -DUSE_STDPERIPH_DRIVER \
               -DHEXT_VALUE=24000000 \
               $(TARGET_DEFS)

# Rutas de headers
INCLUDES    := -Isrc \
               -I$(AT32_LIB)/cmsis/cm4/core_support \
               -I$(AT32_LIB)/cmsis/cm4/device_support \
               -I$(AT32_LIB)/drivers/inc \
               -I$(AT32_MW)/usbd_drivers/inc

# Banderas de compilacion y ensamblado
CFLAGS      := $(MCU_FLAGS) $(DEFS) $(INCLUDES) \
               -O2 -g -std=gnu11 \
               -Wall -Wextra \
               -ffunction-sections -fdata-sections

ASFLAGS     := $(MCU_FLAGS) -g

# Linker script propio (FLASH arranca estrictamente en 0x08004000)
LDSCRIPT    := saa2_at32f403a.ld

LDFLAGS     := $(MCU_FLAGS) \
               -T$(LDSCRIPT) \
               --specs=nano.specs \
               --specs=nosys.specs \
               -Wl,--gc-sections \
               -Wl,-Map=$(OUT_MAP),--cref

LIBS        := -lm

# Fuentes C y ensamblador
C_SOURCES   := src/main.c \
               src/ili9341.c \
               src/font8x8.c \
               src/si5351.c \
               src/adf4350.c \
               src/rf_rx.c \
               src/cal_osl.c \
               src/cal_s21.c \
               src/flash_store.c \
               src/smith_view.c \
               src/touch.c \
               src/themes.c \
               src/lang.c \
               src/input.c \
               src/bands.c \
               src/ui_menu.c \
               src/antenna_check.c \
               src/settings.c \
               src/tune_mode.c \
               src/cable_check.c \
               src/coax_test.c \
               src/s21_view.c \
               src/usb_vcp.c \
               src/protocol_v2.c \
               $(AT32_LIB)/cmsis/cm4/device_support/system_at32f403a_407.c \
               $(AT32_LIB)/drivers/src/at32f403a_407_crm.c \
               $(AT32_LIB)/drivers/src/at32f403a_407_gpio.c \
               $(AT32_LIB)/drivers/src/at32f403a_407_spi.c \
               $(AT32_LIB)/drivers/src/at32f403a_407_adc.c \
               $(AT32_LIB)/drivers/src/at32f403a_407_dma.c \
               $(AT32_LIB)/drivers/src/at32f403a_407_flash.c \
               $(AT32_LIB)/drivers/src/at32f403a_407_misc.c \
               $(AT32_LIB)/drivers/src/at32f403a_407_usb.c \
               $(AT32_MW)/usbd_drivers/src/usbd_core.c \
               $(AT32_MW)/usbd_drivers/src/usbd_int.c \
               $(AT32_MW)/usbd_drivers/src/usbd_sdr.c

ASM_SOURCES := $(AT32_LIB)/cmsis/cm4/device_support/startup/gcc/startup_at32f403a_407.s

# Objetos separados por target dentro de build/<target>/
OBJECTS     := $(addprefix $(OBJ_DIR)/,$(notdir $(C_SOURCES:.c=.o))) \
               $(addprefix $(OBJ_DIR)/,$(notdir $(ASM_SOURCES:.s=.o)))

vpath %.c $(sort $(dir $(C_SOURCES)))
vpath %.s $(sort $(dir $(ASM_SOURCES)))

.PHONY: all clean

all: $(OUT_BIN)

$(OBJ_DIR):
	mkdir -p $(OBJ_DIR)

$(OBJ_DIR)/usbd_%.o: $(AT32_MW)/usbd_drivers/src/usbd_%.c | $(OBJ_DIR)
	$(CC) -c $(CFLAGS) -Wno-unused-parameter $< -o $@

$(OBJ_DIR)/%.o: %.c | $(OBJ_DIR)
	$(CC) -c $(CFLAGS) $< -o $@

$(OBJ_DIR)/%.o: %.s | $(OBJ_DIR)
	$(AS) -c $(ASFLAGS) $< -o $@

$(OUT_ELF): $(OBJECTS) $(LDSCRIPT)
	$(CC) $(OBJECTS) $(LDFLAGS) $(LIBS) -o $@
	$(SIZE) $@

$(OUT_BIN): $(OUT_ELF)
	$(OBJCOPY) -O binary -S $< $@

clean:
	rm -rf $(BUILD_ROOT)
