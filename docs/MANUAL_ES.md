# SAA2-DipStick v1.0.0 — Manual de Usuario (Español)

**Firmware nativo bare-metal estilo DipStick para el analizador Zeenko SAA-2 (Artery AT32F403A)**  
**Autor:** HJ4JCV  
**Repositorio:** <https://github.com/Juanvelo/SAA2-DipStick>  
**Licencia:** GNU General Public License v3.0 (GPL v3)

> *[Read this manual in English →](MANUAL_EN.md)*

---

## Contenido

1. [Descripción general y filosofía SAA2-DipStick](#1-descripción-general-y-filosofía-saa2-dipstick)
2. [Hardware y arquitectura RF completa (50 kHz – 3 GHz)](#2-hardware-y-arquitectura-rf-completa-50-khz--3-ghz)
3. [Instalación por DFU, protección del bootloader y recuperación](#3-instalación-por-dfu-protección-del-bootloader-y-recuperación)
4. [Controles físicos, pantalla táctil y navegación](#4-controles-físicos-pantalla-táctil-y-navegación)
5. [Barra superior y Menú Principal](#5-barra-superior-y-menú-principal)
6. [01 Antena — Diagnóstico rápido y guía de ajuste](#6-01-antena--diagnóstico-rápido-y-guía-de-ajuste)
7. [02 Gráfica SWR — Barrido en vivo de 101 puntos](#7-02-gráfica-swr--barrido-en-vivo-de-101-puntos)
8. [03 Carta Smith — Plano de impedancia compleja](#8-03-carta-smith--plano-de-impedancia-compleja)
9. [04 Calibrar — OSL de 1 puerto y 6 ranuras contiguas en Flash](#9-04-calibrar--osl-de-1-puerto-y-6-ranuras-contiguas-en-flash)
10. [05 Sintonía — Medición continua en frecuencia única (50 kHz – 3 GHz)](#10-05-sintonía--medición-continua-en-frecuencia-única-50-khz--3-ghz)
11. [06 Cable — Longitud, detección de fallas y pérdida de ida](#11-06-cable--longitud-detección-de-fallas-y-pérdida-de-ida)
12. [07 Prueba Coax — Atenuación por banda e impedancia Z0 (50 Ω / 75 Ω)](#12-07-prueba-coax--atenuación-por-banda-e-impedancia-z0-50--75-)
13. [08 Ajustes y Acerca de](#13-08-ajustes-y-acerca-de)
14. [Catálogo de 24 bandas y Regiones UIT (R1 / R2 / R3)](#14-catálogo-de-24-bandas-y-regiones-uit-r1--r2--r3)
15. [Notas prácticas de campo y monitoreo de batería](#15-notas-prácticas-de-campo-y-monitoreo-de-batería)
16. [Solución de problemas frecuentes](#16-solución-de-problemas-frecuentes)
17. [Créditos y licencia](#17-créditos-y-licencia)

---

## 1. Descripción general y filosofía SAA2-DipStick

**SAA2-DipStick** convierte tu **Zeenko SAA-2** (hardware NanoVNA V2 con microcontrolador Artery **AT32F403A**) en un analizador de antenas y líneas coaxiales directo, legible y pensado para trabajo en campo, inspirado en **NanoVNA-DipStick**.

En lugar de navegar por múltiples submenús de VNA clásico para tareas cotidianas, SAA2-DipStick reúne **8 herramientas directas** adaptadas a la pantalla **320×240 horizontal**:

- **Cobertura completa de 50 kHz a 3 GHz** aprovechando ambos sintetizadores integrados (`Si5351A` + doble `ADF4350`).
- **Control dual 100% equivalente:** todas las pantallas, selectores y el teclado numérico se operan indistintamente con la **pantalla táctil** o con los **3 botones físicos**.
- **Interfaz bilingüe (Inglés por defecto / Español):** cambia de idioma en vivo desde `08 Settings → Language` / `08 Ajustes → Idioma` sin reiniciar.
- **Memoria persistente en Flash con CRC32:** 6 ranuras OSL independientes (`R0–R5`) más preferencias guardadas (`Idioma`, `Tema`, `Región UIT`, `Referencia 50/75 Ω`, `Botones L/R`).
- **Código bare-metal en C puro:** optimizado para Cortex-M4F con FPU por hardware (`120 MHz`, `~87 KB` de Flash, `~11.1 KB` de RAM estática).

---

## 2. Hardware y arquitectura RF completa (50 kHz – 3 GHz)

| Subsistema | Hardware / Implementación |
|---|---|
| **Equipo objetivo** | Zeenko SAA-2 (NanoVNA V2) |
| **Microcontrolador** | Artery AT32F403A (ARM Cortex-M4F + FPU @ 120 MHz) |
| **Pantalla** | TFT LCD ILI9341 de 320×240 en orientación horizontal con los **conectores SMA arriba** |
| **Panel táctil** | Controlador resistivo XPT2046 con filtro de mediana de 5 muestras |
| **Sintetizador banda baja (`50 kHz – 139.9 MHz`)** | **Si5351A** (TCXO de 24 MHz por Soft-I2C) en 4 sub-bandas dentro de la especificación AN619 (`VCO 600–900 MHz`):<br>• `50 – 400 kHz`: `PLLA = 816 MHz`, `R_DIV = /32`<br>• `400 kHz – 1 MHz`: `PLLA = 816 MHz`, `R_DIV = /4`<br>• `1 – 100 MHz`: `PLLA = 816 MHz`, `R_DIV = /1`<br>• `>100 – 139.9 MHz`: divisores enteros `MS0 = MS2 = 6` con `PLLA = 6×LO` y `PLLB = 6×TX` (`600–840 MHz`) |
| **Sintetizadores banda alta (`140 MHz – 3 GHz`)** | **Doble ADF4350** (TX y RX, referencia 24 MHz, `MOD = 4000`, FI exacta de 12 kHz), 5 divisores RF (`/16`, `/8`, `/4`, `/2`, `/1`, VCO `2.2–4.4 GHz`), despertar en 2 pasos para enganche limpio en frío y ganancia automática de banda base (`BBGAIN = 1` en `140 MHz – 2.5 GHz`, `BBGAIN = 2` por encima de `2.5 GHz`) |
| **Receptor y demodulación** | FI de `12 kHz` muestreada por `ADC1` (`PA0`) + `DMA1_Ch1` circular ping-pong a `375 kSPS` (`125` muestras = `4` ciclos exactos de FI), relación coherente en fase $M = Z_{\text{refl}} / Z_{\text{ref}}$ frente a la referencia interna `ECAL_OPEN` |

> **Nota de RF del hardware:** ambos sintetizadores enganchan con estabilidad en todo el espectro **50 kHz – 3 GHz**. Por encima de ~1.5–2.5 GHz el rango dinámico del puente RF del SAA-2 disminuye de forma natural; una calibración OSL reciente en `R4`/`R5` ofrece la mejor precisión en UHF/SHF.

---

## 3. Instalación por DFU, protección del bootloader y recuperación

### Mapa seguro de memoria Flash

SAA2-DipStick **nunca sobrescribe los 16 KB del bootloader DFU de fábrica** (`0x08000000 – 0x08003FFF`). La tabla de vectores siempre arranca en `0x08004000` y `_estack = 0x2000BFF8` preserva intactos los 8 bytes de firma DFU del bootloader en RAM.

| Región | Rango de direcciones | Tamaño | Propósito |
|---|---|---|---|
| **Bootloader de fábrica** | `0x08000000 – 0x08003FFF` | 16 KB | **Intocable** (la recuperación DFU por USB siempre queda disponible) |
| **Aplicación (`FLASH`)** | `0x08004000 – 0x08038FFF` | 212 KB | Firmware SAA2-DipStick (`~87.0 KB` usados en v1.0.0) |
| **Calibración (`CAL_FLASH`)** | `0x08039000 – 0x0803EFFF` | 24 KB | 6 ranuras OSL independientes (`R0–R5`, 4 KB c/u, protegidas con CRC32) |
| **Ajustes (`CFG_FLASH`)** | `0x0803F000 – 0x0803F7FF` | 2 KB | Preferencias persistentes (`Idioma`, `Tema`, `UIT`, `Z0`, `L/R`, CRC32) |

### Cómo flashear por DFU (`PB11 + ON`)

1. Descarga `SAA2-DipStick-v1.0.0.bin` desde [GitHub Releases](https://github.com/Juanvelo/SAA2-DipStick/releases) (o compila `build/firmware.bin`).
2. Apaga completamente el Zeenko SAA-2 (**OFF**).
3. Mantén presionado el botón físico **IZQUIERDO** (`PB11`, el más cercano a los conectores SMA al sostener el equipo horizontal con los SMA arriba) y enciende el equipo (**ON**).
4. Suelta el botón. La pantalla quedará en blanco/sin imagen: el SAA-2 ya está en **modo bootloader DFU**.
5. Conecta el equipo a tu PC por USB.
6. Abre **NanoVNA-QT** (`Device → Flash firmware...`) o **NanoVNA-App**, selecciona `SAA2-DipStick-v1.0.0.bin` y graba. El bootloader de fábrica escribe automáticamente a partir de `0x08004000`.
7. Apaga y vuelve a encender el equipo. Arrancará directo en el **Menú Principal** en inglés (puedes cambiarlo a español al instante en `08 Settings → Language`).

### Cómo restaurar el firmware original de fábrica

Como el bootloader en `0x08000000` jamás se altera, puedes regresar al firmware original de Zeenko cuando quieras: repite exactamente el arranque **`PB11 + ON`** y flashea tu archivo `.bin` original con NanoVNA-QT o NanoVNA-App.

---

## 4. Controles físicos, pantalla táctil y navegación

Sostén el SAA-2 **en horizontal con los conectores SMA apuntando hacia arriba** (el **Puerto 1 / S11** es el conector SMA superior izquierdo, usado en todas las mediciones de 1 puerto).

### Capa de entrada dual unificada

| Acción | Pantalla táctil (`XPT2046`) | Botones físicos (`PB13 / PB12 / PB11`) |
|---|---|---|
| **Anterior / Bajar / Reducir** | Tocar soft key `<` o `-` | Pulsar **LEFT** (mantener `> 400 ms` activa auto-repetición acelerada) |
| **Siguiente / Subir / Aumentar** | Tocar soft key `>` o `+` | Pulsar **RIGHT** (mantener `> 400 ms` activa auto-repetición acelerada) |
| **Seleccionar / Confirmar / Cambiar** | Tocar tarjeta, fila o soft key resaltada | **CENTER pulsación corta** (`< 0.8 s`) |
| **Atrás / Volver al Menú Principal** | Tocar soft key `MENU` o `ATRAS` | **CENTER pulsación larga** (`≥ 0.8 s`) |
| **Mover marcador / objetivo** | Tocar o arrastrar sobre la gráfica | `LEFT` / `RIGHT` |
| **Volver de `[MAN]` a `[MIN]`** | Tocar la **barra superior** | Cambiar de vista o volver a entrar |

> **Invertir botones L/R:** si prefieres intercambiar el sentido de `LEFT` y `RIGHT`, entra en `08 Ajustes → Botones L/R` y elige `Invertido`.

---

## 5. Barra superior y Menú Principal

![Menú Principal](images/01_main_menu.jpg)

### Barra de estado superior (20 px)
Todas las pantallas comparten una barra superior uniforme estilo DipStick:
1. **Insignia amarilla `DT`** y **título de la pantalla** (`MENU PRINCIPAL`, `ANTENA`, `GRAFICA SWR`, etc.).
2. **Banda activa** (p. ej. `2m`, `40m`, `70cm`) o ranura activa (`R0..R5` en `Sintonía`).
3. **Indicador `PAUSA`** opcional (naranja) cuando el barrido está congelado.
4. **Estado de calibración:** **`CAL R0`..`CAL R5`** (o `CAL OK`) en verde cuando hay calibración OSL válida cubriendo esa frecuencia, o **`SIN CAL`** en naranja cuando opera sobre la referencia básica `ECAL_OPEN`.
5. **Cuadro de latido (extremo derecho):** parpadea en verde cada `500 ms` confirmando que el sistema está vivo.

### Cuadrícula del Menú Principal
Muestra las **8 funciones** en una cuadrícula 2×4. Toca cualquier tarjeta directamente, o muévete con `LEFT`/`RIGHT` y pulsa `CENTER` (o `ABRIR`). La tecla **`BANDA`** abre el **Selector de 24 Bandas** agrupado en 4 pestañas (`HF`, `VHF/UHF`, `LoRa/ISM`, `OTROS`), marcando con **`CAL`** en verde las bandas cubiertas por tu Flash.

---

## 6. 01 Antena — Diagnóstico rápido y guía de ajuste

![Prueba de Antena](images/02_antenna.jpg)

Pensada para ajustar dipolos, verticales, Yagis o antenas portátiles conectadas al **Puerto 1** en segundos:

- **Columna izquierda:**
  - Lectura grande **`SWR EN OBJETIVO`** en tu frecuencia objetivo.
  - Veredicto y **calificación de 5 estrellas**:
    - `5★` (`BUENA`): `SWR < 1.20`
    - `4★` (`BUENA`): `1.20 – 1.50`
    - `3★` (`OK`): `1.50 – 2.00`
    - `2★` (`ALTA`): `2.00 – 2.50`
    - `1★` (`ALTA`): `2.50 – 3.00`
    - `0★` (`ALTA` / `ABIERTO` / `PLANA`): `≥ 3.00`, puerto abierto o carga plana de banda ancha
  - **Guía de recorte/ajuste:** usa interpolación parabólica sobre el valle de resonancia (`f_dip`) para indicar **`ACORTAR X.X%`** (resonancia muy baja), **`ALARGAR X.X%`** (resonancia muy alta) o **`EN OBJETIVO!`**.
- **Columna derecha:**
  - **`MEJOR SWR`:** ROE mínima y frecuencia exacta del valle (`3 decimales MHz`).
  - **`Z OBJETIVO`:** impedancia compleja `R ± jX Ohm` en la frecuencia objetivo.
  - **`ANCHO 2:1`:** ancho de banda utilizable con `SWR ≤ 2.0` (en kHz o MHz).
  - **`BORDES`:** ROE en los límites inferior y superior de la banda (según tu Región UIT).
  - **`OBJETIVO [MODO]`:** frecuencia objetivo y modo operativo (`BANDA`, `CW`, `DIGI`, `SSB`, `AM`, `FM`). **Toca esta fila** o haz **pulsación corta en `CENTER`** para cambiar de modo.
- **Mini-gráfica SWR inferior:** zona sombreada de la banda, línea punteada `2:1`, línea vertical en el valle y marcador de objetivo. Toca la mini-gráfica (o usa `LEFT`/`RIGHT`) para desplazar la frecuencia objetivo.
- **Soft keys:** `[ < ]` `[BANDA]` `[ > ]` `[MENU]`.

---

## 7. 02 Gráfica SWR — Barrido en vivo de 101 puntos

![Gráfica SWR](images/03_swr_chart.jpg)

Gráfica 2D de **101 puntos** sin parpadeo (`eje Y` de `1.0` a `5.0` con línea guía punteada en `2.0`):

- **Encabezado:** modo del marcador (`[MIN]` en cian para el mínimo automático o `[MAN]` en magenta para el marcador manual), frecuencia exacta con **3 decimales en MHz**, ROE, impedancia `Z: R ± jX Ohm` y estado `[VIVO]` / `[PAUSA]`.
- **Marcador manual (`[MAN]`):** toca o arrastra dentro del área de gráfica para inspeccionar cualquiera de los 101 puntos (funciona tanto en `[VIVO]` como en `[PAUSA]`).
- **Volver a `[MIN]`:** toca la **barra superior** (`y < 48`).
- **Soft keys:** `[BANDA]` `[SMITH]` `[PAUSA/VIVO]` `[MENU]`. `CENTER` corto alterna pausa; `LEFT`/`RIGHT` mueven el marcador.

---

## 8. 03 Carta Smith — Plano de impedancia compleja

![Carta de Smith](images/04_smith_chart.jpg)

Traza el coeficiente de reflexión complejo $\Gamma = \Gamma_r + j\Gamma_i$ de los 101 puntos:

- **Rejilla:** círculo unitario (`|Γ| = 1`), eje real horizontal (`X = 0`), círculos de resistencia constante (`r = 0.5, 1.0, 2.0`) y arcos de reactancia (`x = +1, -1`) recortados limpiamente.
- **Referencia `50 Ω` / `75 Ω`:** se adapta automáticamente a la impedancia de referencia elegida en `08 Ajustes`.
- **Marcador táctil por punto más cercano:** toca en cualquier punto dentro del círculo de Smith para fijar el marcador magenta `[MAN]` en la muestra más cercana de la traza y leer su frecuencia, ROE y `R ± jX`. Toca la barra superior para volver a `[MIN]`.
- **Soft keys:** `[BANDA]` `[SWR]` `[PAUSA/VIVO]` `[MENU]`.

---

## 9. 04 Calibrar — OSL de 1 puerto y 6 ranuras contiguas en Flash

![Calibrar](images/05_calibrate.jpg)

SAA2-DipStick guarda **6 calibraciones vectoriales OSL independientes de 101 puntos** (`e00`, `e11`, `e_track`) en Flash interna (`0x08039000 – 0x0803EFFF`), verificadas con CRC32 IEEE 802.3.

### Las 6 ranuras contiguas (`50 kHz – 3 GHz`, sin huecos ni cruce de 140 MHz)

Ningún preset cruza la frontera de `140 MHz` entre `Si5351A` y `ADF4350`, garantizando interpolación de fase continua en todo el espectro:

| Ranura | Etiqueta y rango exacto guardado | Paso / pt | Sintetizador | Bandas típicas cubiertas |
|---|---|---|---|---|
| **R0** | `R0: 50k-31M` (`50 kHz – 31 MHz`) | `310 kHz` | Si5351A | VLF/LF/MF, 160m–10m, CB |
| **R1** | `R1: 31-139.9M` (`31 – 139.9 MHz`) | `1.09 MHz` | Si5351A | 6m, FM comercial, Aérea |
| **R2** | `R2: 140-300M` (`140 – 300 MHz`) | `1.60 MHz` | ADF4350 | 2m, MURS, Marina, 1.25m |
| **R3** | `R3: 300-600M` (`300 – 600 MHz`) | `3.00 MHz` | ADF4350 | 70cm, LoRa 433, GMRS/FRS |
| **R4** | `R4: 600-1.5G` (`600 MHz – 1.5 GHz`) | `9.00 MHz` | ADF4350 | LoRa 868, LoRa 915, 33cm, 23cm |
| **R5** | `R5: 1.5-3.0G` (`1.5 – 3.0 GHz`) | `15.0 MHz` | ADF4350 | GPS, Wi-Fi/ISM 2.4 GHz, SHF |

- **Fila 0 (`Banda activa: <nombre>`):** permite calibrar opcionalmente un barrido estrecho de alta resolución (101 puntos) solo para tu banda activa, guardándolo en su ranura sugerida `R0..R5`.
- **Indicador de color a la derecha de cada ranura:**
  - **Verde:** la Flash contiene una calibración válida que coincide exactamente con el rango del preset.
  - **Naranja:** la Flash contiene una calibración válida pero con un rango **distinto** (por ejemplo, una calibración estrecha de Fila 0 o una ranura heredada de una versión anterior).
  - **Gris (`VACIA`):** la ranura está sin calibrar.

### Asistente guiado de 3 pasos y detección de pieza equivocada

1. Selecciona la Fila 0 o cualquier preset `R0..R5` y pulsa `CENTER` o toca `MEDIR`.
2. **PASO 1/3 (`OPEN`):** conecta el patrón `OPEN` (o deja el SMA del Puerto 1 abierto) y toca `MEDIR`.
3. **PASO 2/3 (`SHORT`):** conecta el patrón `SHORT` y toca `MEDIR`.
4. **PASO 3/3 (`LOAD 50`):** conecta la terminación de `50 Ω` (**calibrar siempre con 50 Ω**, incluso si luego visualizas sistemas de 75 Ω) y toca `MEDIR`.
5. **Detección vectorial de pieza equivocada (`dt_cal_check`):** si dejas conectada la pieza incorrecta por descuido, aparece un recuadro naranja de aviso (`PARECE UN OPEN`, `PARECE UN SHORT`, `PARECE UN LOAD` o `OPEN PARECIA LOAD`) con las opciones `[ATRAS]`, `[IGNORAR]`, `[REMEDIR]` y `[SALIR]`.
6. Al finalizar, los 101 coeficientes se graban en Flash y se verifican leyendo de vuelta con CRC32 (`CAL GUARDADA (Rx)`). Al cambiar de banda o sintonizar una frecuencia, el equipo selecciona automáticamente la **ranura válida más estrecha** que la cubra y aplica **interpolación polar** (magnitud + fase desenvuelta).

---

## 10. 05 Sintonía — Medición continua en frecuencia única (50 kHz – 3 GHz)

![Modo Sintonía](images/06_tune_mode.jpg)

Ideal para ajustar acopladores (tuners), bobinas de carga, trampas o observar la ROE en vivo en una sola frecuencia de **50 kHz a 3000 MHz**:

- **Panel izquierdo:** lectura grande de `SWR`, veredicto (`BUENA`/`OK`/`ALTA`/`ABIER.`), 5 estrellas y memoria de mínimo histórico **`Mejor X.XX`** (**toca el panel izquierdo** para reiniciarla).
- **Panel derecho (6 filas en vivo):**
  1. **`FREC [Tocar]`:** frecuencia exacta (`XX.X kHz` por debajo de `1 MHz`, `3 decimales MHz` en `≥ 1 MHz`, o `4 decimales MHz` cuando `PASO = 100 Hz` o hay centenas de Hz). **Toca esta fila** (o la tecla `FREC`) para abrir el teclado numérico.
  2. **`PASO [Tocar]`:** cicla `100 Hz → 1 kHz → 10 kHz → 100 kHz → 1 MHz`.
  3. **`Z (R +/- jX)`:** impedancia compleja en ohmios.
  4. **`L/C SERIE`:** inductancia serie (`nH`/`uH`), capacitancia serie (`pF`/`nF`) o `Resonante` (`|X| < 0.5 Ω`).
  5. **`PERD. RET.`:** pérdida de retorno en `dB` (`-20 log10|Γ|`).
  6. **`|Z| FASE Q`:** magnitud de impedancia, fase en grados y factor de calidad `Q = |X|/R`.
- **Medidor analógico de SWR:** barra verde/blanca/naranja (`1.0` a `3.0+`) con una **línea vertical blanca** indicando la mejor ROE alcanzada.
- **Teclado numérico (`INGRESAR FREC`):** operable por táctil o botones (`0–9`, `.`, `<-`, `[ATRAS]`, `[BORR.]`, `[kHz]`, `[MHz]`), validando `50 kHz – 3000 MHz`.
- **Soft keys (5):** `[PASO]` `[ - ]` `[ + ]` `[FREC]` `[MENU]`.

---

## 11. 06 Cable — Longitud, detección de fallas y pérdida de ida

![Verificación de Cable](images/07_cable_check.jpg)

Conecta un cable coaxial en el **Puerto 1** con el **extremo lejano ABIERTO (desconectado)** o en **CORTO** (requiere al menos una calibración HF o VHF válida en Flash):

- **Panel izquierdo:**
  - **Longitud del cable** en metros (`m`) o pies (`ft`) calculada por regresión lineal de la pendiente de fase desenvuelta $\Delta\phi / \Delta f$, junto con el retardo en `ns`.
  - **Estado del extremo lejano:** `ABIERTO` (extremo libre OK), `CORTO!` (cortocircuito o falla — muestra `DIST. A CORTO`), `CARGA50` (antena o carga conectada) o `LARGO!` (supera el paso de fase del rango calibrado).
- **Panel derecho:**
  - **`COAX / VF [Tocar]`:** selector de factor de velocidad con 5 presets (`RG-58 0.66`, `RG-213 0.66`, `RG-316 0.70`, `RG-6 0.82`, `LMR-400 0.85`) y modo **`Manual` (`0.50 – 0.99`)**.
  - **`EXTREMO LEJANO`:** diagnóstico textual del extremo.
  - **`PERDIDA 14 / 28 / 146 / 435 MHz`:** estimación de **atenuación de ida** (`RL / 2` en `dB`) en cada frecuencia cubierta por tus ranuras calibradas.
- **Soft keys:** `[ VF ]` `[MEDIR]` `[m/ft]` `[MENU]`.

---

## 12. 07 Prueba Coax — Atenuación por banda e impedancia Z0 (50 Ω / 75 Ω)

![Prueba Coax](images/08_coax_test.jpg)

Evaluador de estado del coaxial en 1 puerto con dos modos (pulsa `[MODO]` para alternar):

### Modo 1: PERDIDA (1 paso, extremo ABIERTO)
1. Conecta el coaxial al **Puerto 1** y deja el **extremo lejano ABIERTO** (sin antena ni carga).
2. Pulsa `CENTER` o toca `MEDIR`.
3. Muestra atenuación de ida (`dB`), **`Pot. ant`** (`%` de potencia que realmente llega a la antena), **`Perdida`** (`%` disipada en el cable) y veredicto `BUENO` / `REGULAR` / `MALO` en **`14 MHz`, `50 MHz`, `146 MHz`, `435 MHz` y tu banda activa**. Usa `LEFT`/`RIGHT` o toca cualquier fila para ver su desglose a la izquierda.

### Modo 2: Z0 O/S (Impedancia característica en 2 pasos)
Mide la $Z_0$ real del coaxial **sin conocer su longitud ni su factor de velocidad**:
1. **Paso 1 de 2:** deja el extremo lejano **ABIERTO** y toca `MEDIR`.
2. **Paso 2 de 2:** conecta un tapón **SHORT** (o une vivo y malla) en el extremo lejano y toca `MEDIR`.
3. Calcula $Z_0 = \sqrt{|Z_{\text{open}}| \cdot |Z_{\text{short}}|}$ promediado en múltiples frecuencias, distinguiendo **`Coax 50 Ohm`**, **`Coax 75 Ohm`** o **`Impedancia especial`**, más el retardo de ida en `ns`.

- **Soft keys:** `[MODO]` `[FILA]` `[MEDIR]` `[MENU]`.

---

## 13. 08 Ajustes y Acerca de

![Ajustes](images/09_settings.jpg)

Todas las opciones se guardan al instante en `CFG_FLASH` (`0x0803F000`) con CRC32 sin afectar jamás tus 6 ranuras de calibración (`CAL_FLASH`):

| Opción | Valores | Descripción |
|---|---|---|
| **Idioma** | `ENGLISH` (defecto) / `ESPANOL` | Redibuja toda la interfaz al instante sin reiniciar |
| **Tema** | `DT`, `NOCHE`, `DIA`, `FOSFORO`, `DALTONICO` | Las 5 paletas de color oficiales de DipStick |
| **Región UIT** | `Region 1`, `Region 2` (defecto), `Region 3` | Ajusta bordes de banda y objetivos `CW/DIGI/SSB/AM/FM` |
| **Referencia** | `50 Ohm` (defecto) / `75 Ohm` | Recalcula ROE y Carta de Smith para 75 Ω (calibrar siempre con 50 Ω) |
| **Botones L/R** | `Normal` / `Invertido` | Invierte el sentido físico de los botones `LEFT` y `RIGHT` |
| **Acerca de** | `Ver info >` | Muestra versión, autor (`HJ4JCV`), hardware, URL y créditos GPL v3 |

![Acerca de](images/10_about.jpg)

---

## 14. Catálogo de 24 bandas y Regiones UIT (R1 / R2 / R3)

| Categoría | Banda | Región 2 (Defecto) | Región 1 (Europa/África) | Región 3 (Asia-Pacífico) | Ranura sugerida |
|---|---|---|---|---|---|
| **HF** | `160m` | `1.800 – 2.000 MHz` | `1.810 – 2.000 MHz` | — | `R0` |
| **HF** | `80m` | `3.500 – 4.000 MHz` | `3.500 – 3.800 MHz` | `3.500 – 3.900 MHz` | `R0` |
| **HF** | `60m` | `5.3305 – 5.4065 MHz` | `5.2585 – 5.4065 MHz` | — | `R0` |
| **HF** | `40m` | `7.000 – 7.300 MHz` | `7.000 – 7.200 MHz` | `7.000 – 7.200 MHz` | `R0` |
| **HF** | `30m` | `10.100 – 10.150 MHz` | — | — | `R0` |
| **HF** | `20m` | `14.000 – 14.350 MHz` | — | — | `R0` |
| **HF** | `17m` | `18.068 – 18.168 MHz` | — | — | `R0` |
| **HF** | `15m` | `21.000 – 21.450 MHz` | — | — | `R0` |
| **HF** | `12m` | `24.890 – 24.990 MHz` | — | — | `R0` |
| **HF** | `10m` | `28.000 – 29.700 MHz` | — | — | `R0` |
| **VHF/UHF** | `6m` | `50.000 – 54.000 MHz` | `50.000 – 52.000 MHz` | — | `R1` |
| **VHF/UHF** | `2m` | `144.000 – 148.000 MHz` | `144.000 – 146.000 MHz` | — | `R2` |
| **VHF/UHF** | `1.25m` | `222.000 – 225.000 MHz` | — | — | `R2` |
| **VHF/UHF** | `70cm` | `420.000 – 450.000 MHz` | `430.000 – 440.000 MHz` | `420.000 – 440.000 MHz` | `R3` |
| **VHF/UHF** | `33cm` | `902.000 – 928.000 MHz` | — | — | `R4` |
| **VHF/UHF** | `23cm` | `1240.0 – 1300.0 MHz` | — | — | `R4` |
| **LoRa/ISM** | `LoRa 433` | `433.05 – 434.79 MHz` | — | — | `R3` |
| **LoRa/ISM** | `LoRa 868` | `863.00 – 870.00 MHz` | — | — | `R4` |
| **LoRa/ISM** | `LoRa 915` | `902.00 – 928.00 MHz` | — | — | `R4` |
| **OTROS** | `Aérea` | `118.00 – 137.00 MHz` | — | — | `R1` |
| **OTROS** | `MURS` | `151.82 – 154.60 MHz` | — | — | `R2` |
| **OTROS** | `Marina` | `156.00 – 162.025 MHz` | — | — | `R2` |
| **OTROS** | `GMRS/FRS` | `462.55 – 467.725 MHz` | — | — | `R3` |
| **OTROS** | `CB` | `26.965 – 27.405 MHz` | — | — | `R0` |

---

## 15. Notas prácticas de campo y monitoreo de batería

### Cuándo recalibrar la ranura activa
- **Si agregas o cambias un adaptador SMA, barril o latiguillo (pigtail):** cada milímetro de conector introduce rotación de fase — especialmente notoria en VHF, UHF y SHF (`R2–R5`). Calibra siempre en el **mismo plano de conector** donde conectarás la antena o el cable.
- **Tras actualizar una versión de firmware RF:** si una ranura en `04 Calibrar` muestra su rango guardado en **naranja** (rango distinto al preset actual o heredado de una versión previa), ejecuta una calibración OSL rápida en esa ranura para actualizarla al nuevo rango contiguo (pasará a **verde**).

### Monitoreo de batería (4 LEDs físicos)
La placa Zeenko SAA-2 **no cuenta con divisor resistivo ni canal ADC interno conectado a la batería (`VBAT`)** — el `ADC1` está dedicado exclusivamente a la señal de FI RF de `12 kHz` en `PA0`, por lo que ni el firmware de fábrica ni SAA2-DipStick muestran porcentaje de batería por software. Consulta el nivel de carga directamente en los **4 LEDs físicos de batería** del lateral de la carcasa del SAA-2.

---

## 16. Solución de problemas frecuentes

- **La barra superior muestra `SIN CAL` en naranja:** ninguna ranura de Flash (`R0..R5`) cubre la banda o frecuencia activa. Entra a `04 Calibrar` y calibra la ranura correspondiente (`R0` HF, `R1` 6m/Aérea, `R2` 2m/1.25m, `R3` 70cm/GMRS, `R4` 33cm/23cm/LoRa 868–915, `R5` 1.5–3 GHz).
- **Una ranura en `04 Calibrar` aparece en naranja:** la Flash guarda un rango válido pero diferente al preset de la izquierda (p. ej. una calibración de Fila 0 de una sola banda o de una versión anterior). Sigue funcionando para las bandas que cubra, o puedes remedirla para actualizarla al preset completo (verde).
- **Pantalla blanca tras flashear:** asegúrate de soltar `PB11` antes de reiniciar el equipo y confirma que el `.bin` se grabó en `0x08004000` (comportamiento normal de NanoVNA-QT y NanoVNA-App).
- **`06 Cable` indica `CARGA50`:** desconecta la antena o carga del extremo lejano del coaxial y vuelve a pulsar `MEDIR`.
- **`06 Cable` indica `LARGO!`:** el cable es suficientemente largo como para que la fase gire más de `180°` entre dos puntos consecutivos de la ranura elegida. Calibra **`R0` (`50k-31M`)** para que `Cable` disponga del paso fino de `310 kHz` en HF en líneas largas.

---

## 17. Créditos y licencia

- **SAA2-DipStick** es software libre bajo licencia **GNU General Public License v3.0** (ver [`../LICENSE`](../LICENSE)).
- Inspirado y alineado matemáticamente con **[NanoVNA-DipStick](https://github.com/HamRadioDude/NanoVNA-DipStick)** (`https://github.com/HamRadioDude/NanoVNA-DipStick`) de **HamRadioDude / Dude Tested**.
- Construido sobre el ecosistema abierto de **NanoVNA** (**edy555** / **DiSlord**) y la comunidad **NanoVNA V2 / SAA-2**.
- Página oficial del proyecto: <https://github.com/Juanvelo/SAA2-DipStick> — **73 de HJ4JCV**.
