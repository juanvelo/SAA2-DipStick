[English](README.md) | **Español**

## [1.2.1] - 2026-12-28 (Solo Web App)

> **Nota:** Esta es una actualización únicamente de la Web App. No requiere reflashear el firmware — recarga la Web App con `Ctrl + F5` para activar la caché PWA actualizada (`v18`).

### Añadido
- **Zoom y paneo interactivo en gráficas (`VNA` y `Filter S21`):**
  - **Zoom por recuadro:** Arrastra (> 6 px) sobre las gráficas RF lineales para hacer zoom en un rango de frecuencia, manteniendo los clics cortos (≤ 6 px) estrictamente para fijar marcadores.
  - **Zoom con rueda y paneo:** La rueda del ratón hace zoom centrado en la frecuencia del cursor sin desplazar la página; `Shift + arrastrar` (o arrastrar con clic derecho/central) desplaza la vista dentro de los límites del barrido.
  - **Auto-Y y reinicio:** Ajuste automático del eje Y al rango de frecuencia visible, con doble clic o un botón compacto bilingüe `Reset Zoom` para restaurar el barrido completo.
  - Compatibilidad total con el modo Demo sin conexión, trazas `Hold Ref`, tema `Daylight`, capturas PNG y grabación `REC`.
- **Protección de tamaño de pantalla en Flash FW:** Se añadió un selector de hardware obligatorio (`2.8 in NanoVNA-SAA2` vs. `4.0 in Zeenko SAA-2N`) con validación de discrepancia en el nombre del archivo `.bin`, advertencia bilingüe (EN/ES) que exige confirmación explícita y un enlace directo a GitHub Releases.
- **Pruebas automatizadas:** Se añadió `phase12_v121_zoom_guard.test.mjs` cubriendo el estado de zoom/paneo, la prevención de colisiones en cuadros flotantes dobles y la validación del guardia de Flash FW (10/10 suites de pruebas aprobadas; 228 claves i18n EN/ES verificadas).

### Cambiado
- **Cuadros flotantes dobles independientes (`PIN` + cursor en vivo):** Se desacoplaron los marcadores fijados del cursor en vivo en `CartesianChart`, `SmithChart` y `FilterChart`. Ambas lecturas flotantes completas (`PIN` y cursor en vivo) permanecen visibles de forma simultánea con prevención automática de colisiones para que nunca se solapen entre sí ni con la etiqueta de resonancia.
- **Caché PWA:** Se actualizó la precaché del Service Worker a `saa2-dipstick-web-v18` (incluyendo `js/chart_zoom.js`).

# SAA2-DipStick v1.2.0

**Firmware bare-metal estilo DipStick para análisis de antenas y transmisión RF + Aplicación Web WebSerial offline para Zeenko NanoVNA-SAA2 (2.8") y Zeenko SAA-2N (4.0") — Artery AT32F403A**  
**Por HJ4JCV** — Licencia **[GNU GPL v3.0](https://www.gnu.org/licenses/gpl-3.0.html)**

> **[Abrir Web App en vivo (GitHub Pages)](https://juanvelo.github.io/SAA2-DipStick/)** · **[Manual de Usuario (ES)](docs/USER_MANUAL_ES.md)** · **[User Manual (EN)](docs/USER_MANUAL_EN.md)** · **[Descargar Releases](https://github.com/Juanvelo/SAA2-DipStick/releases)** · **[Changelog](CHANGELOG.md)** · **[Repositorio](https://github.com/Juanvelo/SAA2-DipStick)**

SAA2-DipStick lleva el flujo intuitivo de campo **DipStick** al microcontrolador **Artery AT32F403A** (Cortex-M4F @ 120 MHz con FPU por hardware, Si5351A `50 kHz – 140 MHz` y doble ADF4350 `140 MHz – 3 GHz`). Escrito desde cero en C bare-metal ligero (cero `malloc`, cero sobrecarga de RTOS), ofrece **control dual completo** (pantalla táctil resistiva + 3 botones físicos), **interfaz bilingüe Inglés / Español en vivo**, **protocolo binario USB V2** y una **Web App PWA 100% offline con flasheo DFU integrado**.

---

## Soporte Dual de Hardware (v1.2.0)

Ambas variantes de hardware se compilan desde la misma base de código multi-target:

| Hardware Objetivo | Pantalla y Táctil | Binario de Release | Salida de Compilación Local | Target de Build |
|---|---|---|---|---|
| **NanoVNA-SAA2 (2.8")** | `320×240` ILI9341 + XPT2046 | `SAA2-DipStick-v1.2.0.bin` | `build/firmware.bin` | `TARGET=SAA2` (por defecto) |
| **Zeenko SAA-2N (4.0")** | `480×320` nativo **ST7796S** (SPI1 @ **30 MHz**, `DIV_4`) + XPT2046 (`DIV_128`) | `SAA2N-DipStick-v1.2.0.bin` | `build/firmware_saa2n.bin` | `TARGET=SAA2N` |

En el **Zeenko SAA-2N**, las **9 pantallas**, el Menú Principal 2×5, selectores de rango/banda, asistentes de calibración, teclados numéricos y la pantalla `USB MODE (V2)` escalan de forma nativa a **`480×320`** sin recortes y con mapeo táctil completo (`0..479 × 0..319`).

---

## Novedades en v1.2.0

### 1. Protocolo Binario USB V2 (Compatible con PC y Web)
- Compatibilidad completa con el **protocolo binario NanoVNA V2** sobre USB CDC VCP (`VID 0x0483`, `PID 0x5740`) para **NanoVNA-App**, **NanoVNA-Saver** y **NanoVNA-QT**.
- Pantalla dedicada **`USB MODE (V2)`** escalada de forma nativa para **`2.8"` (`320×240`)** y **`4.0"` (`480×320`)**, con retorno automático al modo local tras 5 segundos de inactividad USB o salida instantánea al pulsar cualquier botón físico.
- Registros extendidos DipStick Fase 2 (`0x80`–`0xDF`) que exponen un stream calibrado en el MCU (`0x88`) directamente desde los slots de calibración en Flash del VNA.

### 2. SAA2-DipStick Web App — Banco RF Offline de 6 Pestañas (WebSerial PWA, EN / ES)
Abre **[https://juanvelo.github.io/SAA2-DipStick/](https://juanvelo.github.io/SAA2-DipStick/)** en **Chrome**, **Edge**, **Brave** u **Opera** en Windows, macOS o Linux — sin instalar programas, sin CDNs externos y 100% funcional sin conexión tras cargarse. Compatible con **NanoVNA-SAA2 (2,8")** y **NanoVNA-SAA-2N (4,0")**:
- **Doble Motor de Medición (`Flash 0x88` y `PC Raw 0x30`):**
  - **`Flash 0x88` (Calibración del equipo):** recibe S11 y S21 ya calibrados desde la memoria Flash interna del VNA con indicadores en vivo **`OSL`**, **`S21`** e **`ISOLN`**.
  - **`PC Raw 0x30` (SOLT en PC):** lee tramas IQ crudas de 32 bytes y ejecuta un **motor SOLT en `Float64Array`** (`Open`, `Short`, `Load 50 Ω`, `Isoln` opcional, `Thru`) con validación automática de estándares, interpolación respetando la frontera de 140 MHz (`CAL: EXACT` / `CAL: INTERP` / `CAL: RAW`), perfiles guardados en el navegador y exportar/importar `.json`.
- **6 Pestañas Especializadas de Taller:**
  - **`VNA`:** Gráfico cartesiano HiDPI (`VSWR`, `S11 dB`, `S21 dB` con margen superior `+5 dB`) + **Carta de Smith** interactiva, hasta `1024` puntos (`11`–`1024`), promediado complejo vectorial (`Avg` `Off`/`2×`/`4×`/`8×`), refinamiento parabólico de resonancia, `|Z|`, Serie `L/C`, `Q`, **`BW 1.5:1`** y **`BW 2.0:1`**, **`Trim Hint`** (`Objetivo MHz`), traza de referencia **`Hold Ref`**, bandas ITU R1/R2/R3, zoom/pan con rueda y exportación **`.s1p` / `.s2p` / `.csv`**.
  - **`Tune`:** Medidor gigante de SWR en una frecuencia con semáforo (`BUENO`/`OK`/`ALTO`), marca **`Mejor SWR`**, `Usar Dip VNA`, pasos (`10 kHz`–`1 MHz`), tarjetas de impedancia e historial de 120 muestras.
  - **`Filter`:** Analizador `S21` de 2 puertos con clasificación automática (`PASA-BANDA`, `PASA-BAJOS`, `PASA-ALTOS`, `RECHAZA-BANDA`, `PLANO`), `Pérdida de Inserción`, rizado, cortes `-3 dB` (`fL`/`fH`), `fc` geométrico vs. `fNotch`, `Q`, rechazo y casilla **`Mostrar S11`**.
  - **`Cable`:** Analizador de coaxial de 1 puerto con longitud física/eléctrica (`m`/`ft`) por regresión lineal de fase desenrollada (`Ajuste R²`), detección `ABIERTO`/`CORTO`/`CON CARGA`, pérdida en 1 sentido (`dB`, `dB/100m`, `dB/100ft`), 8 presets de VF + **`Calibrar VF`** con longitud conocida y **`Z₀ Desconocido`** en 2 pasos (`Capturar Open` + `Capturar Short`).
  - **`Choke`:** Evaluador serie de choques de modo común (**G3TXQ / K9YC**) con vistas **`Atenuación (dB)`** y **`|Zcm| / R / X (Ω)`**, análisis **Resistivo vs. Reactivo** y tabla de calificación por banda amateur (`BUENO ≥ 25 dB` / `REGULAR` / `DÉBIL`).
  - **`Multi-Band`:** Escáner secuencial de antenas multibanda (`HF Todas`, `EFHW`, `HF + 6m`, `V/U` o selección libre `160m`–`70cm`) con gráfico de barras de VSWR mínimo, tabla resumen, exportación CSV y salto en un clic a `VNA`.
- **Modo `Demo` Offline, Herramientas Globales y Ayuda Integrada:**
  - **Modo `Demo`:** prueba las 6 pestañas sin hardware físico con 5 perfiles RF simulados (`Antena`, `Filtro`, `Coax`, `Choque`, `EFHW`).
  - **Barra Global:** tema de alto contraste **`☀ Daylight` / `☾ Dark`**, pantallazo compuesto **`📷 PNG`** (`1600×900` con telemetría y copiado al portapapeles), grabación de clips **`REC`** (`1280×720`, máx. 60 s), cambio instantáneo **`EN / ES`** y modal **`?` Guía Rápida** con acceso directo a **[Manual de Usuario (ES)](docs/USER_MANUAL_ES.md)** y **[User Manual (EN)](docs/USER_MANUAL_EN.md)**.

### 3. Flasheo DFU desde el Navegador (`Flash FW`)
- Actualiza tu SAA-2 o SAA-2N directamente desde Chrome/Edge usando el botón **`Flash FW`** en la barra superior de la Web App, sin instalar utilidades externas.
- Valida automáticamente el archivo `.bin` antes de escribir en Flash: verificación de extensión, tamaño seguro (`4 KB – 240 KB`), tabla de vectores ARM Cortex-M (`initialSP` alineado en SRAM y `resetVector` Thumb dentro de `0x08004000 – 0x0803FFFF`) y huella **SHA-256**.
- Confirma el modo bootloader NanoVNA-V2 (`0xF3 === 0xFF`), programa desde `0x08004000` en bloques sincronizados de 128 bytes (`WRITEFIFO 0xE4` + ACK por bloque) y envía el reinicio suave (`0xEF = 0x5E`).

---

## Capturas de Pantalla

<!-- Espacios reservados: reemplazar por capturas reales antes del tag v1.2.0 -->
| SAA2-DipStick Web App (Live Sweep y Carta de Smith) | Pantalla `USB MODE (V2)` en el Equipo |
|---|---|
| ![SAA2-DipStick Web App — espacio reservado](docs/img/web-app.png) <br>  | ![SAA2-DipStick USB MODE (V2) — espacio reservado](docs/img/usb-mode-v2.jpg) <br>  |

---

## Destacados Anteriores (v1.1.0)

- **Modo `09 S21 / Filter` (SAA-2 y SAA-2N):** 4 vistas cíclicas (`LOGMAG` con línea automática `-3 dB` y ancho de banda `BW`, `PHASE`, `Z-SER` para choques de modo común/baluns y `S21+SWR`), teclado `Start/Stop` personalizado y marcador interactivo.
- **Calibración `S21_FLASH` dedicada (`0x08036000`):** 6 slots protegidos con CRC32 (`R0–R5`) con badges **`+TI`** (Thru + Isolation) y **`+T`** (solo Thru), retorno unificado a `SCR_CAL_SETUP` y preservación de `CAL_FLASH` / `CFG_FLASH` entre actualizaciones.
- **Medidor SWR sin parpadeo en `05 Tune Mode`:** renderizado diferencial en pantallas de 2.8" y 4.0".

---

## Funcionalidades (9/9 Herramientas Verificadas en Hardware)

- **Interfaz Bilingüe (Inglés por defecto / Español):** cambia en vivo desde `08 Settings -> Language` con guardado en Flash (`CFG_FLASH`).
- **Control Dual:** todas las pantallas, selectores y teclados numéricos funcionan tanto por pantalla táctil (`XPT2046`) como con los 3 botones físicos (`LEFT`, `CENTER`, `RIGHT`, con auto-repetición acelerada e inversión `L/R` opcional).
- **24 Bandas Predefinidas + Regiones ITU (R1/R2/R3):** HF (`160m–10m`), VHF/UHF (`6m–23cm`), LoRa/ISM (`433/868/915`) y Otros Servicios (`Airband`, `MURS`, `Marine`, `GMRS/FRS`, `CB`) con objetivos de modo (`BAND`, `CW`, `DIGI`, `SSB`, `AM`, `FM`).
- **5 Temas de Color Oficiales DipStick:** `DT` (oscuro + amarillo), `NIGHT`, `DAY`, `PHOSPHOR` y `CB SAFE`.

| # | Pantalla | Capacidades |
|---|---|---|
| **01** | **Antenna** | `SWR AT TARGET` en tiempo real, calificación de 5 estrellas (`GOOD`/`OK`/`HIGH`/`FLAT`/`OPEN`), buscador parabólico de resonancia, guía de ajuste (`SHORTEN / LENGTHEN %` o `ON TARGET!`), `BEST SWR`, `Z AT TARGET (R ± jX)`, `2:1 WIDTH`, `BAND EDGES` y mini-gráfico SWR interactivo. |
| **02** | **SWR Chart** | Curva SWR de 101 puntos sin parpadeo (1.0–5.0 con guía 2:1), marcador automático `[MIN]` o manual `[MAN]` táctil/botón, `RUN`/`HOLD` y lectura en MHz con 3 decimales e impedancia `R ± jX`. |
| **03** | **Smith Chart** | Gráfico complejo de reflexión en tiempo real (grilla `r = 0.5, 1, 2` y `x = ±1`), referencia `50 Ω` / `75 Ω`, marcador táctil al punto más cercano `[MAN]` y alternancia rápida con `SWR Chart`. |
| **04** | **Calibrate** | Asistente guiado **OSL** 1-puerto (`OPEN`, `SHORT`, `LOAD 50 Ω`) con detección vectorial de pieza incorrecta (`dt_cal_check`) + **S21** 2-puertos (`THRU`, `ISOLN` opcional) en 6 slots contiguos en Flash (`R0–R5`, `50 kHz – 3 GHz`), retorno unificado a `SCR_CAL_SETUP` e interpolación polar automática en las 24 bandas. |
| **05** | **Tune Mode** | Medición continua en frecuencia única (`50 kHz – 3 GHz`), pasos de `100 Hz` a `1 MHz`, `L/C` serie, Return Loss (`dB`), `|Z|`, fase, `Q`, medidor analógico diferencial de SWR sin parpadeo con marcador de mejor SWR y teclado numérico (`ENTER FREQ`). |
| **06** | **Cable Check** | Longitud de cable 1-puerto (`m`/`ft`) por regresión lineal de fase desenrollada, detección de terminación (`OPEN`, `SHORT`, `LOAD 50`, `LONG`), 5 presets de factor de velocidad (`RG-58`, `RG-213`, `RG-316`, `RG-6`, `LMR-400`) + VF manual (`0.50–0.99`) y pérdida de ida (`RL/2` en dB) en `14 / 28 / 146 / 435 MHz`. |
| **07** | **Coax Test** | Dos modos 1-puerto: **LOSS** (pérdida `dB`, `% de potencia` entregada a la antena y veredicto `GOOD`/`FAIR`/`POOR` en `14 / 50 / 146 / 435 MHz` + banda activa) y **Z0 O/S** (`OPEN` → `SHORT` impedancia característica `Z0 = sqrt(|Z_open| * |Z_short|)` para distinguir coaxial `50 Ω` vs `75 Ω` + retardo en `ns`). |
| **08** | **Settings** | Configuración persistente de `Language`, `Theme`, `ITU Region`, `Reference (50/75 Ohm)`, `L/R Buttons (Normal/Inverted)` y pantalla `About`, guardada en Flash con CRC32. |
| **09** | **S21 / Filter** | Analizador de transmisión 2-puertos (`50 kHz – 3 GHz`) con 4 vistas cíclicas (`LOGMAG`, `PHASE`, `Z-SER`, `S21+SWR`), ancho de banda `-3 dB`, teclado `Start/Stop` y selector de rango (`Custom`, Banda Activa, `R0–R5`). |

---

## Mapa Seguro de Memoria (AT32F403A — 256 KB Flash / 48 KB RAM Segura)

SAA2-DipStick preserva estrictamente el bootloader de fábrica (`0x08000000 – 0x08003FFF`) y todas las regiones de calibración y configuración en Flash al actualizar.

| Región | Rango de Direcciones | Tamaño | Propósito |
|---|---|---|---|
| **Bootloader de Fábrica** | `0x08000000 – 0x08003FFF` | 16 KB | **Intacto** (bootloader USB DFU de fábrica) |
| **Aplicación (`FLASH`)** | `0x08004000 – 0x08035FFF` | 200 KB | Imagen del firmware (`.isr_vector` estrictamente en `0x08004000`) |
| **Cal S21 (`S21_FLASH`)** | `0x08036000 – 0x08038FFF` | 12 KB | 6 slots S21 independientes (`T0–T5`, 2 KB c/u, `E_T` + `E_X` opcional, CRC32 — **preservado al actualizar**) |
| **Cal OSL (`CAL_FLASH`)** | `0x08039000 – 0x0803EFFF` | 24 KB | 6 slots OSL independientes (`R0–R5`, 4 KB c/u, CRC32 — **preservado al actualizar**) |
| **Ajustes (`CFG_FLASH`)** | `0x0803F000 – 0x0803F7FF` | 2 KB | Configuración persistente (Idioma, Tema, ITU, Z0, L/R, CRC32 — **preservado al actualizar**) |
| **Reservado** | `0x0803F800 – 0x0803FFFF` | 2 KB | Sector final libre al tope de los 256 KB de Flash |
| **RAM Segura** | `0x20000000 – 0x2000BFF7` | 48 KB | `_estack = 0x2000BFF8` (preserva los 8 bytes mágicos DFU del bootloader) |

---

## Flasheo en Modo DFU

> **Advertencia — Elige el archivo `.bin` correcto para tu pantalla:**  
> - **NanoVNA-SAA2 2.8" (`320×240`):** usa `firmware.bin` (o `SAA2-DipStick-v1.2.0.bin` en [Releases](https://github.com/Juanvelo/SAA2-DipStick/releases)).  
> - **Zeenko SAA-2N 4.0" (`480×320`):** usa `firmware_saa2n.bin` (o `SAA2N-DipStick-v1.2.0.bin` en [Releases](https://github.com/Juanvelo/SAA2-DipStick/releases)).  
> Flashear el binario de la otra pantalla no daña el bootloader, pero la pantalla quedará en blanco hasta volver a entrar en DFU y flashear el archivo correspondiente.

### Método 1 (Recomendado): Flasheo desde el Navegador (`Flash FW` en SAA2-DipStick Web App)

1. Descarga el `.bin` correspondiente a tu pantalla desde **[GitHub Releases](https://github.com/Juanvelo/SAA2-DipStick/releases)**.
2. Apaga (**OFF**) el SAA-2 / SAA-2N.
3. **Entra en modo DFU:** mantén presionado el **botón más cercano al interruptor de encendido** mientras pasas el interruptor a **ON**. La pantalla quedará **en blanco** — el equipo ya está en **modo bootloader DFU**.
4. Conecta el analizador al PC por USB y abre **[SAA2-DipStick Web App](https://juanvelo.github.io/SAA2-DipStick/)** en **Chrome**, **Edge** o **Brave**.
5. Haz clic en **`Flash FW`** en la barra superior y luego en **`Conectar puerto DFU`** (`Connect DFU Port`).
   > **Nota en Windows / Chrome:** Cuando el SAA-2 está en el bootloader DFU de fábrica, Windows y Chrome suelen mostrar el puerto COM con la palabra **`"Demo"`** en el nombre del dispositivo (por ejemplo, *STMicroelectronics Virtual COM Port / Demo...*). Selecciona ese puerto COM — el flasher verificará automáticamente la firma del bootloader V2 (`0xF3 === 0xFF`) y mostrará **`DFU Ready`**.
6. Arrastra y suelta (o selecciona) tu archivo `.bin`. Comprueba que la validación Cortex-M marque **`OK`** y revisa el SHA-256.
7. Pulsa **`Flashear Firmware`** (`Flash Firmware`) y espera hasta el `100%`. El equipo se reiniciará automáticamente en **SAA2-DipStick**, conservando intactos tus slots `S21_FLASH`, `CAL_FLASH` y `CFG_FLASH`.

### Método 2 (Alternativo): NanoVNA-QT / NanoVNA-App

Si prefieres una aplicación de escritorio, entra en modo DFU (pasos 2–3) y flashea el `.bin` correspondiente usando **NanoVNA-QT** (`Device -> Flash firmware...`) o **NanoVNA-App** (el bootloader de fábrica programa automáticamente a partir de `0x08004000`), luego apaga y vuelve a encender el equipo.

> **Consejo:** Para volver al firmware de fábrica en cualquier momento, entra de nuevo en modo DFU y flashea tu `.bin` original de fábrica.

---

## Compilación desde el Código Fuente y Ejecución Local de la Web App

### Requisitos del Firmware
- **ARM GNU Toolchain** (`arm-none-eabi-gcc`, `arm-none-eabi-objcopy`, `arm-none-eabi-size`) en el `PATH`.
- **GNU Make** (en Windows, instalar vía **[MSYS2](https://www.msys2.org/)** UCRT64 con `pacman -S make`).

### Clonar y Compilar Ambos Targets
```bash
git clone https://github.com/Juanvelo/SAA2-DipStick.git
cd SAA2-DipStick

# Compilar NanoVNA-SAA2 (2.8", 320x240) -> build/firmware.bin
make clean && make TARGET=SAA2

# Compilar Zeenko SAA-2N (4.0", 480x320) -> build/firmware_saa2n.bin
# (conserva build/firmware.bin usando directorios de objetos separados)
make TARGET=SAA2N
```

Desde Windows PowerShell (invocando MSYS2 UCRT64):
```powershell
C:\msys64\usr\bin\bash.exe -lc "cd /c/dev/SAA2-DipStick && export PATH=/ucrt64/bin:/usr/bin:$PATH && make clean && make TARGET=SAA2 && make TARGET=SAA2N"
```

### Ejecutar la Web App en Local (Sin Compilación)
```bash
python -m http.server 8080 --directory SAA2-DipStick-Web
# Abre http://localhost:8080 en Chrome, Edge o Brave
```

### Salidas de Compilación y Verificación Estándar
Los archivos objeto se aíslan por target (`build/saa2/` y `build/saa2n/`), permitiendo que ambos binarios coexistan en `build/`:
- `build/firmware.bin` (`build/saa2/firmware.elf`, `build/saa2/firmware.map`) — **NanoVNA-SAA2 (2.8")**
- `build/firmware_saa2n.bin` (`build/saa2n/firmware_saa2n.elf`, `build/saa2n/firmware_saa2n.map`) — **Zeenko SAA-2N (4.0")**

Cada build de lanzamiento se verifica con controles bare-metal estrictos:
- Compila limpiamente con `-Wall -Wextra` (**0 errores y 0 advertencias**).
- **Cero asignación dinámica** (sin `malloc` / `calloc` / `realloc` / `free` en `src/`).
- **ASCII estricto de 7 bits** en todo `src/` (compatibilidad con fuente bitmap).
- Invariantes de memoria verificados: `.isr_vector = 0x08004000`, `_estack = 0x2000BFF8`, y regiones `S21_FLASH` / `CAL_FLASH` / `CFG_FLASH` intactas.

---

## Créditos y Agradecimientos

- **Jaap (PA5J):** pruebas en hardware real, documentación en video y validación del diseño nativo `480×320` y modo S21 en el Zeenko SAA-2N.
- **Siegfried Jackstien (DG9BFC)** y la comunidad **`NanoVNA-V2@groups.io`** por sus valiosos comentarios y sugerencias.
- **Colaboradores técnicos de sparring y auditoría** (Antigravity, Gemini y flujo de verificación adversarial) en arquitectura multi-target, implementación y auditoría de compilación.
- Inspirado y alineado matemáticamente con **[NanoVNA-DipStick](https://github.com/HamRadioDude/NanoVNA-DipStick)** por **HamRadioDude / Dude Tested**.
- Inspirado en el **Modo Demo** y el enfoque de pestañas RF especializadas de la web app por **[DipDesk](https://github.com/myqrplife/DipDesk)** de **`myqrplife`**.
- Construido sobre el ecosistema open-source de VNA RF impulsado por **NanoVNA** (**edy555** / **DiSlord**) y la comunidad **NanoVNA V2 / SAA-2**.
- Incluye los archivos mínimos necesarios de CMSIS y drivers periféricos de la **Artery AT32F403A/407 Firmware Library**.

---

## Licencia

**SAA2-DipStick** es software libre publicado bajo la **[GNU General Public License v3.0](https://www.gnu.org/licenses/gpl-3.0.html)**.

---

## Hoja de Ruta

- [x] **Interfaz Serie USB CDC** — protocolo binario NanoVNA V2 + stream calibrado DipStick (`0x88`) compatible con herramientas de escritorio y web (v1.2.0).
- [x] **Web App Compañera de 6 Pestañas, Modo Demo y Flasher DFU** — PWA WebSerial offline (`VNA`, `Tune`, `Filter`, `Cable`, `Choke`, `Multi-Band`) con `Flash 0x88`, `PC Raw 0x30` + SOLT en `Float64`, simulador Demo, tema `Daylight`, capturas `PNG`/`REC`, Guía Rápida `?`, manuales bilingües, exportación `.s1p`/`.s2p`/`.csv` y `Flash FW` (v1.2.0).
- [ ] **Captura de Pantalla PNG** — exportar capturas nítidas por USB (`320×240` / `480×320`).

73, Juan Carlos — HJ4JCV
