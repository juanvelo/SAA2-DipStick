# Makefile - SAA2-DipStick (Zeenko SAA-2 / Artery AT32F403A)

TARGET      := firmware
BUILD_DIR   := build
AT32_LIB    := AT32F403A_407_Firmware_Library/libraries

# Toolchain
PREFIX      := arm-none-eabi-
CC          := $(PREFIX)gcc
AS          := $(PREFIX)gcc -x assembler-with-cpp
OBJCOPY     := $(PREFIX)objcopy
OBJDUMP     := $(PREFIX)objdump
SIZE        := $(PREFIX)size

# Arquitectura Cortex-M4F con FPU por hardware (precision simple)
MCU_FLAGS   := -mcpu=cortex-m4 -mthumb -mfpu=fpv4-sp-d16 -mfloat-abi=hard

# Definiciones del microcontrolador y placa (Zeenko SAA-2: cristal 24 MHz)
DEFS        := -DAT32F403ACCT7 \
               -DUSE_STDPERIPH_DRIVER \
               -DHEXT_VALUE=24000000

# Rutas de headers
INCLUDES    := -Isrc \
               -I$(AT32_LIB)/cmsis/cm4/core_support \
               -I$(AT32_LIB)/cmsis/cm4/device_support \
               -I$(AT32_LIB)/drivers/inc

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
               -Wl,-Map=$(BUILD_DIR)/$(TARGET).map,--cref

LIBS        := -lm

# Fuentes C y ensamblador
C_SOURCES   := src/main.c \
               src/ili9341.c \
               src/font8x8.c \
               src/si5351.c \
               src/adf4350.c \
               src/rf_rx.c \
               src/cal_osl.c \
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
               $(AT32_LIB)/cmsis/cm4/device_support/system_at32f403a_407.c \
               $(AT32_LIB)/drivers/src/at32f403a_407_crm.c \
               $(AT32_LIB)/drivers/src/at32f403a_407_gpio.c \
               $(AT32_LIB)/drivers/src/at32f403a_407_spi.c \
               $(AT32_LIB)/drivers/src/at32f403a_407_adc.c \
               $(AT32_LIB)/drivers/src/at32f403a_407_dma.c \
               $(AT32_LIB)/drivers/src/at32f403a_407_flash.c \
               $(AT32_LIB)/drivers/src/at32f403a_407_misc.c

ASM_SOURCES := $(AT32_LIB)/cmsis/cm4/device_support/startup/gcc/startup_at32f403a_407.s

# Objetos dentro de build/
OBJECTS     := $(addprefix $(BUILD_DIR)/,$(notdir $(C_SOURCES:.c=.o))) \
               $(addprefix $(BUILD_DIR)/,$(notdir $(ASM_SOURCES:.s=.o)))

vpath %.c $(sort $(dir $(C_SOURCES)))
vpath %.s $(sort $(dir $(ASM_SOURCES)))

.PHONY: all clean

all: $(BUILD_DIR)/$(TARGET).bin

$(BUILD_DIR):
	mkdir -p $(BUILD_DIR)

$(BUILD_DIR)/%.o: %.c | $(BUILD_DIR)
	$(CC) -c $(CFLAGS) $< -o $@

$(BUILD_DIR)/%.o: %.s | $(BUILD_DIR)
	$(AS) -c $(ASFLAGS) $< -o $@

$(BUILD_DIR)/$(TARGET).elf: $(OBJECTS) $(LDSCRIPT)
	$(CC) $(OBJECTS) $(LDFLAGS) $(LIBS) -o $@
	$(SIZE) $@

$(BUILD_DIR)/$(TARGET).bin: $(BUILD_DIR)/$(TARGET).elf
	$(OBJCOPY) -O binary -S $< $@

clean:
	rm -rf $(BUILD_DIR)
