/*
*****************************************************************************
**
**  File        : saa2_at32f403a.ld
**
**  Abstract    : Custom linker script for Zeenko SAA-2 (Artery AT32F403A).
**                Factory bootloader occupies 0x08000000 - 0x08003FFF (16 KB).
**                Application firmware MUST start strictly at 0x08004000.
**
**                Base reference: AT32F403AxC_FLASH.ld (256 KB FLASH, 96 KB RAM)
**                Available FLASH after 16 KB bootloader: 240 KB.
**
**  Target      : Artery AT32F403A (Cortex-M4F)
**  Environment : arm-none-eabi-gcc
**
*****************************************************************************
*/

/* Entry Point */
ENTRY(Reset_Handler)

/* Highest address of the user mode stack (8-byte aligned top of RAM) */
_estack = ORIGIN(RAM) + LENGTH(RAM);

/* Generate a link error if heap and stack don't fit into RAM */
_Min_Heap_Size = 0x200;   /* 512 B minimum heap  */
_Min_Stack_Size = 0x400;  /* 1 KB minimum stack  */

/* Specify the memory areas */
MEMORY
{
  /* 256 KB total FLASH (0x08000000 - 0x0803FFFF):
     - 0x08000000 - 0x08003FFF ( 16 KB): Bootloader de fabrica (intocable)
     - 0x08004000 - 0x08035FFF (200 KB): Codigo y constantes del firmware
     - 0x08036000 - 0x08038FFF ( 12 KB): 6 ranuras S21 x 2 KB (1 sector de 2 KB c/u)
     - 0x08039000 - 0x0803EFFF ( 24 KB): 6 ranuras OSL x 4 KB (2 sectores de 2 KB c/u)
     - 0x0803F000 - 0x0803F7FF (  2 KB): Ajustes de usuario (magic + CRC32)
     - 0x0803F800 - 0x0803FFFF (  2 KB): Reservado libre al final de los 256 KB */
  FLASH (rx)      : ORIGIN = 0x08004000, LENGTH = 200K
  S21_FLASH (r)   : ORIGIN = 0x08036000, LENGTH = 12K
  CAL_FLASH (r)   : ORIGIN = 0x08039000, LENGTH = 24K
  CFG_FLASH (r)   : ORIGIN = 0x0803F000, LENGTH = 2K
  /* 48 KB minus 8 bytes at 0x2000BFF8..0x2000BFFF reserved for bootloader DFU magic
     (_estack = 0x2000BFF8, identico a SAA2_original.bin y seguro en 48 KB / 96 KB) */
  RAM (xrw)       : ORIGIN = 0x20000000, LENGTH = 49144
}

/* Define output sections */
SECTIONS
{
  /* The vector table MUST go first at 0x08004000 */
  .isr_vector :
  {
    . = ALIGN(4);
    KEEP(*(.isr_vector))
    . = ALIGN(4);
  } >FLASH

  /* Program code into FLASH */
  .text :
  {
    . = ALIGN(4);
    *(.text)
    *(.text*)
    *(.glue_7)
    *(.glue_7t)
    *(.eh_frame)

    KEEP (*(.init))
    KEEP (*(.fini))

    . = ALIGN(4);
    _etext = .;
  } >FLASH

  /* Constant data into FLASH */
  .rodata :
  {
    . = ALIGN(4);
    *(.rodata)
    *(.rodata*)
    . = ALIGN(4);
  } >FLASH

  .ARM.extab :
  {
    *(.ARM.extab* .gnu.linkonce.armextab.*)
  } >FLASH

  .ARM :
  {
    __exidx_start = .;
    *(.ARM.exidx*)
    __exidx_end = .;
  } >FLASH

  .preinit_array :
  {
    PROVIDE_HIDDEN (__preinit_array_start = .);
    KEEP (*(.preinit_array*))
    PROVIDE_HIDDEN (__preinit_array_end = .);
  } >FLASH

  .init_array :
  {
    PROVIDE_HIDDEN (__init_array_start = .);
    KEEP (*(SORT(.init_array.*)))
    KEEP (*(.init_array*))
    PROVIDE_HIDDEN (__init_array_end = .);
  } >FLASH

  .fini_array :
  {
    PROVIDE_HIDDEN (__fini_array_start = .);
    KEEP (*(SORT(.fini_array.*)))
    KEEP (*(.fini_array*))
    PROVIDE_HIDDEN (__fini_array_end = .);
  } >FLASH

  /* Used by startup_at32f403a_407.s to copy .data from FLASH to RAM */
  _sidata = LOADADDR(.data);

  /* Initialized data section in RAM, LMA in FLASH */
  .data :
  {
    . = ALIGN(4);
    _sdata = .;
    *(.data)
    *(.data*)
    . = ALIGN(4);
    _edata = .;
  } >RAM AT> FLASH

  /* Uninitialized data section (zero-initialized by startup) */
  . = ALIGN(4);
  .bss :
  {
    _sbss = .;
    __bss_start__ = _sbss;
    *(.bss)
    *(.bss*)
    *(COMMON)
    . = ALIGN(4);
    _ebss = .;
    __bss_end__ = _ebss;
  } >RAM

  /* Ensure enough RAM remains for minimum heap and stack */
  ._user_heap_stack :
  {
    . = ALIGN(8);
    PROVIDE ( end = . );
    PROVIDE ( _end = . );
    . = . + _Min_Heap_Size;
    . = . + _Min_Stack_Size;
    . = ALIGN(8);
  } >RAM

  /* Remove unused standard library metadata */
  /DISCARD/ :
  {
    libc.a ( * )
    libm.a ( * )
    libgcc.a ( * )
  }

  .ARM.attributes 0 : { *(.ARM.attributes) }
}
