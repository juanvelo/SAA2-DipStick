# SAA2-DipStick v1.0.0 — User Manual (English)

**Native bare-metal DipStick-style antenna analyzer firmware for the Zeenko SAA-2 (Artery AT32F403A)**  
**Author:** HJ4JCV  
**Repository:** <https://github.com/Juanvelo/SAA2-DipStick>  
**License:** GNU General Public License v3.0 (GPL v3)

> *[Leer este manual en Español →](MANUAL_ES.md)*

---

## Table of Contents

1. [Overview & What SAA2-DipStick Does](#1-overview--what-saa2-dipstick-does)
2. [Hardware Platform & RF Architecture (50 kHz – 3 GHz)](#2-hardware-platform--rf-architecture-50-khz--3-ghz)
3. [DFU Installation, Bootloader Safety & Factory Recovery](#3-dfu-installation-bootloader-safety--factory-recovery)
4. [Physical Controls, Touchscreen & Navigation](#4-physical-controls-touchscreen--navigation)
5. [Status Bar & Main Menu](#5-status-bar--main-menu)
6. [01 Antenna — Quick Antenna Check & Trim Guidance](#6-01-antenna--quick-antenna-check--trim-guidance)
7. [02 SWR Chart — 101-Point Live SWR Sweep](#7-02-swr-chart--101-point-live-swr-sweep)
8. [03 Smith Chart — Complex Impedance Plane](#8-03-smith-chart--complex-impedance-plane)
9. [04 Calibrate — 1-Port OSL & 6 Contiguous Flash Slots](#9-04-calibrate--1-port-osl--6-contiguous-flash-slots)
10. [05 Tune Mode — Continuous Single-Frequency Analyzer (50 kHz – 3 GHz)](#10-05-tune-mode--continuous-single-frequency-analyzer-50-khz--3-ghz)
11. [06 Cable Check — Length, Fault Detection & One-Way Loss](#11-06-cable-check--length-fault-detection--one-way-loss)
12. [07 Coax Test — Attenuation by Band & Z0 (50 Ω / 75 Ω)](#12-07-coax-test--attenuation-by-band--z0-50--75-)
13. [08 Settings & About](#13-08-settings--about)
14. [Band Catalog (24 Bands + ITU Regions R1/R2/R3)](#14-band-catalog-24-bands--itu-regions-r1r2r3)
15. [Practical Field Notes & Battery Monitoring](#15-practical-field-notes--battery-monitoring)
16. [Troubleshooting](#16-troubleshooting)
17. [Credits & License](#17-credits--license)

---

## 1. Overview & What SAA2-DipStick Does

**SAA2-DipStick** transforms the **Zeenko SAA-2** (NanoVNA V2 hardware with the Artery **AT32F403A** MCU) into a fast, clear, field-ready antenna and coax analyzer inspired by **NanoVNA-DipStick**.

Instead of burying everyday measurements behind multi-layer VNA menus, SAA2-DipStick gives you **8 purpose-built screens** in a crisp **320×240 landscape** layout:

- **Full 50 kHz – 3 GHz coverage** using both onboard synthesizers (`Si5351A` + dual `ADF4350`).
- **100% dual control:** every screen, band grid, and numeric keypad works smoothly with either the **resistive touchscreen** or the **3 physical buttons**.
- **Bilingual UI (English default / Spanish):** switch languages live from `08 Settings` without rebooting.
- **Persistent Flash storage with CRC32:** 6 independent OSL calibration slots (`R0–R5`) plus saved user preferences (`Language`, `Theme`, `ITU Region`, `50/75 Ω Reference`, `L/R Buttons`).
- **Bare-metal performance:** written from scratch in C for Cortex-M4F with hardware FPU (`120 MHz`, `~87 KB` Flash, `~11.1 KB` static RAM).

---

## 2. Hardware Platform & RF Architecture (50 kHz – 3 GHz)

| Subsystem | Hardware / Implementation |
|---|---|
| **Device** | Zeenko SAA-2 (NanoVNA V2) |
| **MCU** | Artery AT32F403A (ARM Cortex-M4F + hardware FPU @ 120 MHz) |
| **Display** | 320×240 ILI9341 TFT LCD, oriented landscape with **SMA connectors at the top** |
| **Touchscreen** | XPT2046 resistive controller with 5-sample median filtering |
| **Low-Band Synthesizer (`50 kHz – 139.9 MHz`)** | **Si5351A** (24 MHz TCXO, Soft-I2C), 4 AN619-compliant sub-bands keeping the VCO strictly inside `600–900 MHz`:<br>• `50 – 400 kHz`: `PLLA = 816 MHz`, `R_DIV = /32`<br>• `400 kHz – 1 MHz`: `PLLA = 816 MHz`, `R_DIV = /4`<br>• `1 – 100 MHz`: `PLLA = 816 MHz`, `R_DIV = /1`<br>• `>100 – 139.9 MHz`: integer `MS0 = MS2 = 6` with `PLLA = 6×LO` and `PLLB = 6×TX` (`600–840 MHz`) |
| **High-Band Synthesizers (`140 MHz – 3 GHz`)** | **Dual ADF4350** (TX & RX, 24 MHz ref, `MOD = 4000`, 12 kHz exact IF), 5 RF output dividers (`/16`, `/8`, `/4`, `/2`, `/1`, VCO `2.2–4.4 GHz`), 2-step cold-start VCO lock stabilization, automatic baseband gain (`BBGAIN = 1` in `140 MHz – 2.5 GHz`, `BBGAIN = 2` above `2.5 GHz`) |
| **Receiver & Demodulator** | `12 kHz` IF sampled by `ADC1` (`PA0`) + circular ping-pong `DMA1_Ch1` at `375 kSPS` (`125` samples = `4` exact IF cycles), phase-coherent ratio $M = Z_{\text{refl}} / Z_{\text{ref}}$ against internal `ECAL_OPEN` |

> **Hardware RF note:** Both synthesizers lock cleanly across the full **50 kHz – 3 GHz** span. Above ~1.5–2.5 GHz, raw bridge dynamic range naturally decreases due to the SAA-2 RF hardware; a fresh OSL calibration in `R4`/`R5` gives the best accuracy in UHF/SHF.

---

## 3. DFU Installation, Bootloader Safety & Factory Recovery

### Safe Flash Memory Map

SAA2-DipStick **never touches the 16 KB factory USB DFU bootloader** (`0x08000000 – 0x08003FFF`). The application vector table is strictly linked at `0x08004000`, and `_estack = 0x2000BFF8` preserves the 8-byte bootloader DFU magic in RAM.

| Region | Address Range | Size | Purpose |
|---|---|---|---|
| **Factory Bootloader** | `0x08000000 – 0x08003FFF` | 16 KB | **Untouched** (USB DFU recovery always works) |
| **Application (`FLASH`)** | `0x08004000 – 0x08038FFF` | 212 KB | SAA2-DipStick firmware (`~87.0 KB` used in v1.0.0) |
| **Calibration (`CAL_FLASH`)** | `0x08039000 – 0x0803EFFF` | 24 KB | 6 independent OSL slots (`R0–R5`, 4 KB each, CRC32) |
| **Settings (`CFG_FLASH`)** | `0x0803F000 – 0x0803F7FF` | 2 KB | Persistent user settings (`Language`, `Theme`, `ITU`, `Z0`, `L/R`, CRC32) |

### Flashing via DFU (`PB11 + ON`)

1. Download `SAA2-DipStick-v1.0.0.bin` from [GitHub Releases](https://github.com/Juanvelo/SAA2-DipStick/releases) (or compile `build/firmware.bin`).
2. Switch the Zeenko SAA-2 **OFF**.
3. Hold down the **LEFT physical button** (`PB11`, the button closest to the SMA connectors when holding the device horizontally with SMA ports on top) and switch power **ON**.
4. Release the button. The screen remains blank/white — the SAA-2 is now in **DFU bootloader mode**.
5. Connect the SAA-2 to your PC via USB.
6. Open **NanoVNA-QT** (`Device → Flash firmware...`) or **NanoVNA-App**, select `SAA2-DipStick-v1.0.0.bin`, and flash. The factory bootloader automatically writes starting at `0x08004000`.
7. Power-cycle the device. It boots straight into the **Main Menu** in English.

### Restoring the Factory Firmware

Because the bootloader at `0x08000000` is never modified, you can revert to your original Zeenko SAA-2 firmware at any time: simply repeat **`PB11 + ON`** and flash your original factory `.bin` file with NanoVNA-QT or NanoVNA-App.

---

## 4. Physical Controls, Touchscreen & Navigation

Hold the SAA-2 **horizontally with the SMA connectors pointing up** (Port 1 / S11 is the top-left SMA connector used for all 1-port measurements).

### Unified Dual Input

| Action | Touchscreen (`XPT2046`) | Physical Buttons (`PB13 / PB12 / PB11`) |
|---|---|---|
| **Previous / Down / Decrease** | Tap `<` or `-` soft key | Press **LEFT** (hold `> 400 ms` for accelerated auto-repeat) |
| **Next / Up / Increase** | Tap `>` or `+` soft key | Press **RIGHT** (hold `> 400 ms` for accelerated auto-repeat) |
| **Select / Confirm / Cycle** | Tap item, row, or highlighted soft key | **CENTER short press** (`< 0.8 s`) |
| **Back / Return to Main Menu** | Tap `MENU` or `BACK` soft key | **CENTER long press** (`≥ 0.8 s`) |
| **Move Marker / Target** | Tap or drag directly on SWR/Smith/mini-chart | `LEFT` / `RIGHT` |
| **Reset `[MAN]` Marker to `[MIN]`** | Tap the top **Status Bar** | Switch view or re-enter screen |

> **Button orientation preference:** If you prefer `LEFT` and `RIGHT` swapped, go to `08 Settings → L/R Buttons` and select `Inverted`.

---

## 5. Status Bar & Main Menu

![Main Menu](images/01_main_menu.jpg)

### Top Status Bar (20 px)
From left to right, every screen shares a consistent DipStick status bar:
1. **Yellow `DT` badge** and current **Screen Title** (`MAIN MENU`, `ANTENNA`, `SWR CHART`, etc.).
2. **Active Band** (e.g., `2m`, `40m`, `70cm`) or active calibration slot (`R0..R5` in `Tune Mode`).
3. **Optional `HOLD` indicator** (orange) when a sweep is paused.
4. **Calibration badge:** green **`CAL R0`..`CAL R5`** (or `CAL OK`) when calibrated for the current frequency, or orange **`NO CAL`** when running on uncalibrated `ECAL_OPEN` reference.
5. **Heartbeat LED** (far right): blinks green every `500 ms` to confirm the system and SysTick loop are alive.

### Main Menu Grid
The Main Menu arranges all **8 tools** in a 2×4 grid. Tap any tile directly, or highlight it with `LEFT`/`RIGHT` and press `CENTER` (or tap `OPEN`). Tap **`BAND`** in the bottom soft-key bar to open the **24-Band Picker** grouped by category (`HF`, `VHF/UHF`, `LoRa/ISM`, `OTHER`). Each band cell shows a green **`CAL`** badge if a valid Flash slot covers it.

---

## 6. 01 Antenna — Quick Antenna Check & Trim Guidance

![Antenna Check](images/02_antenna.jpg)

Designed for fast field tuning of dipoles, verticals, Yagis, and rubber-duck antennas on **Port 1**:

- **Left Column:**
  - Large **`SWR AT TARGET`** reading at your selected target frequency.
  - Verdict badge and **5-star rating**:
    - `5★` (`GOOD`): `SWR < 1.20`
    - `4★` (`GOOD`): `1.20 – 1.50`
    - `3★` (`OK`): `1.50 – 2.00`
    - `2★` (`HIGH`): `2.00 – 2.50`
    - `1★` (`HIGH`): `2.50 – 3.00`
    - `0★` (`HIGH` / `OPEN` / `FLAT`): `≥ 3.00`, open port, or flat wideband load
  - **Trim guidance:** uses parabolic interpolation around the resonance dip (`f_dip`) to tell you whether to **`SHORTEN X.X%`** (antenna resonant too low), **`LENGTHEN X.X%`** (resonant too high), or **`ON TARGET!`** (within tolerance).
- **Right Column:**
  - **`BEST SWR`:** lowest SWR and exact dip frequency (`3-decimal MHz`).
  - **`Z AT TARGET`:** complex impedance `R ± jX Ohm` at the target frequency.
  - **`2:1 WIDTH`:** usable bandwidth where `SWR ≤ 2.0` (in kHz or MHz).
  - **`BAND EDGES`:** SWR at the low and high edges of the active band (respecting your selected ITU Region).
  - **`TARGET [MODE]`:** current target frequency and operating mode (`BAND`, `CW`, `DIGI`, `SSB`, `AM`, `FM`). **Tap this row** or press **`CENTER` short** to cycle modes!
- **Bottom Mini SWR Chart:** shaded band region, dashed `2:1` guide line, vertical dip marker, and target marker. Tap anywhere on the mini-chart (or use `LEFT`/`RIGHT` / `<` / `>`) to nudge the target frequency.
- **Soft Keys:** `[ < ]` `[BAND]` `[ > ]` `[MENU]`.

---

## 7. 02 SWR Chart — 101-Point Live SWR Sweep

![SWR Chart](images/03_swr_chart.jpg)

A clean, flicker-free **101-point** SWR plot (`Y` axis from `1.0` to `5.0` with a dashed `2.0` reference line):

- **Header readout:** displays active marker mode (`[MIN]` in cyan for automatic minimum SWR, or `[MAN]` in magenta for manual frequency), exact **3-decimal MHz** frequency, SWR, impedance `Z: R ± jX Ohm`, and `[RUN]` / `[HOLD]`.
- **Touch Marker (`[MAN]`):** tap or drag anywhere inside the plot area to inspect any of the 101 points (works in both `[RUN]` and `[HOLD]`).
- **Return to Auto `[MIN]`:** tap the **top Status Bar** (`y < 48`).
- **Soft Keys:** `[BAND]` `[SMITH]` `[HOLD/RUN]` `[MENU]`. Pressing `CENTER` short toggles `RUN`/`HOLD`; `LEFT`/`RIGHT` move the manual marker.

---

## 8. 03 Smith Chart — Complex Impedance Plane

![Smith Chart](images/04_smith_chart.jpg)

Displays the complex reflection coefficient $\Gamma = \Gamma_r + j\Gamma_i$ over all 101 sweep points:

- **Grid:** unit circle (`|Γ| = 1`), horizontal real axis (`X = 0`), constant-resistance circles (`r = 0.5, 1.0, 2.0`), and constant-reactance arcs (`x = +1, -1`) clipped cleanly inside the circle.
- **Reference Impedance:** automatically reflects your `50 Ω` or `75 Ω` setting from `08 Settings`.
- **Touch Nearest-Point Marker:** tap anywhere inside the Smith circle to snap the `[MAN]` magenta marker to the closest trace point and inspect its frequency, SWR, and `R ± jX`. Tap the top bar to return to `[MIN]`.
- **Soft Keys:** `[BAND]` `[SWR]` `[HOLD/RUN]` `[MENU]`.

---

## 9. 04 Calibrate — 1-Port OSL & 6 Contiguous Flash Slots

![Calibrate](images/05_calibrate.jpg)

SAA2-DipStick stores **6 independent 101-point 3-term vector OSL calibrations** (`e00`, `e11`, `e_track`) in internal Flash (`0x08039000 – 0x0803EFFF`), protected by IEEE 802.3 CRC32.

### The 6 Contiguous Flash Slots (`50 kHz – 3 GHz`, Zero Gaps, Zero Crossover)

None of the presets cross the `140 MHz` boundary between `Si5351A` and `ADF4350`, ensuring smooth phase interpolation everywhere:

| Slot | Preset Label & Exact Saved Range | Step / pt | Synthesizer | Typical Bands Covered |
|---|---|---|---|---|
| **R0** | `R0: 50k-31M` (`50 kHz – 31 MHz`) | `310 kHz` | Si5351A | VLF/LF/MF, 160m–10m, CB |
| **R1** | `R1: 31-139.9M` (`31 – 139.9 MHz`) | `1.09 MHz` | Si5351A | 6m, FM Broadcast, Airband |
| **R2** | `R2: 140-300M` (`140 – 300 MHz`) | `1.60 MHz` | ADF4350 | 2m, MURS, Marine, 1.25m |
| **R3** | `R3: 300-600M` (`300 – 600 MHz`) | `3.00 MHz` | ADF4350 | 70cm, LoRa 433, GMRS/FRS |
| **R4** | `R4: 600-1.5G` (`600 MHz – 1.5 GHz`) | `9.00 MHz` | ADF4350 | LoRa 868, LoRa 915, 33cm, 23cm |
| **R5** | `R5: 1.5-3.0G` (`1.5 – 3.0 GHz`) | `15.0 MHz` | ADF4350 | GPS, 2.4 GHz Wi-Fi/ISM, SHF |

- **Row 0 (`Active band: <name>`):** optionally calibrates a narrow high-resolution 101-point sweep strictly for your active band (saved into its suggested slot `R0..R5`).
- **Right-Column Color Indicator:**
  - **Green:** Flash contains a valid calibration matching the preset's exact start/stop range.
  - **Orange:** Flash contains a valid calibration with a **different** range (for example, a narrow Row 0 single-band calibration or a slot from an older firmware version).
  - **Gray (`EMPTY`):** slot is blank.

### Guided 3-Step Wizard & Wrong-Piece Protection

1. Select Row 0 or any preset `R0..R5` and press `CENTER` or tap `MEAS.`.
2. **STEP 1/3 (`OPEN`):** attach the SMA `OPEN` standard (or leave Port 1 open) and tap `MEAS.`.
3. **STEP 2/3 (`SHORT`):** attach the SMA `SHORT` standard and tap `MEAS.`.
4. **STEP 3/3 (`LOAD 50`):** attach the `50 Ω` precision load (**always calibrate with 50 Ω**, even if you plan to view 75 Ω systems) and tap `MEAS.`.
5. **Vector Wrong-Piece Detection (`dt_cal_check`):** if you accidentally leave the wrong standard connected (e.g., `OPEN` during `SHORT`, or `SHORT` during `LOAD`), an orange warning dialog alerts you (`LOOKS LIKE AN OPEN`, `LOOKS LIKE A SHORT`, `LOOKS LIKE A LOAD`, or `OPEN LOOKED LIKE LOAD`) with `[BACK]`, `[IGNORE]`, `[RETRY]`, and `[EXIT]`.
6. Once verified, the 101 complex error terms are written to Flash and read back to verify CRC32 (`CAL SAVED (Rx)`). Whenever you switch bands or tune a frequency, SAA2-DipStick automatically picks the **narrowest valid Flash slot** covering that range and applies **polar interpolation** (unwrapped phase + magnitude).

---

## 10. 05 Tune Mode — Continuous Single-Frequency Analyzer (50 kHz – 3 GHz)

![Tune Mode](images/06_tune_mode.jpg)

Ideal for adjusting antenna tuners, loading coils, traps, stubs, or watching live SWR changes at one exact frequency from **50 kHz to 3000 MHz**:

- **Left Panel:** large live `SWR`, verdict (`GOOD`/`OK`/`HIGH`/`OPEN`), 5-star bar, and **`Best X.XX`** peak-hold memory (**tap the left panel** anytime to reset `Best`).
- **Right Panel (6 live rows):**
  1. **`FREQ [Tap]`:** exact frequency (`XX.X kHz` below `1 MHz`, `3-decimal MHz` at `≥ 1 MHz`, or `4-decimal MHz` when `STEP = 100 Hz` or hundreds of Hz are non-zero). **Tap this row** (or the `FREQ` soft key) to open the numeric keypad.
  2. **`STEP [Tap]`:** cycles `100 Hz → 1 kHz → 10 kHz → 100 kHz → 1 MHz`.
  3. **`Z (R +/- jX)`:** complex impedance in Ohms.
  4. **`SERIES L/C`:** equivalent series inductance (`nH`/`uH`), capacitance (`pF`/`nF`), or `Resonant` (`|X| < 0.5 Ω`).
  5. **`RETURN LOSS`:** return loss in `dB` (`-20 log10|Γ|`).
  6. **`|Z| PHASE Q`:** impedance magnitude, phase angle in degrees, and quality factor `Q = |X|/R`.
- **Analog SWR Meter:** green/white/orange bar (`1.0` to `3.0+`) with a crisp **white vertical line** marking your `Best` SWR.
- **Numeric Keypad (`ENTER FREQ`):** touch or button-navigable `0–9`, `.`, `<-`, `[BACK]`, `[CLR]`, `[kHz]`, `[MHz]`, validating `50 kHz – 3000 MHz`.
- **Soft Keys (5):** `[STEP]` `[ - ]` `[ + ]` `[FREQ]` `[MENU]`.

---

## 11. 06 Cable Check — Length, Fault Detection & One-Way Loss

![Cable Check](images/07_cable_check.jpg)

Connect a coaxial cable to **Port 1** with the **far end OPEN (disconnected)** or **SHORTED** (requires at least one valid HF or VHF calibration in Flash):

- **Left Panel:**
  - Large **cable length** (in `m` or `ft`) computed via linear regression of the unwrapped reflection phase slope $\Delta\phi / \Delta f$, plus round-trip / one-way delay in `ns`.
  - **Far-end status detection:** `OPEN` (normal open end), `SHORT!` (short circuit or fault — displays `DIST. TO SHORT`), `LOAD 50` (antenna or 50 Ω load still connected), or `LONG!` (exceeds phase-unwrapping step of the sweep range).
- **Right Panel:**
  - **`COAX / VF [Tap]`:** velocity factor picker with 5 common presets (`RG-58 0.66`, `RG-213 0.66`, `RG-316 0.70`, `RG-6 0.82`, `LMR-400 0.85`) plus **`Manual` (`0.50 – 0.99`)**.
  - **`FAR END`:** summary of detected termination.
  - **`LOSS 14 / 28 / 146 / 435 MHz`:** estimated **one-way attenuation** (`RL / 2` in `dB`) at each key frequency covered by your Flash calibration slots.
- **Soft Keys:** `[ VF ]` `[MEAS.]` `[m/ft]` `[MENU]`.

---

## 12. 07 Coax Test — Attenuation by Band & Z0 (50 Ω / 75 Ω)

![Coax Test](images/08_coax_test.jpg)

A 1-port coaxial health tester with two selectable modes (press `[MODE]` to switch):

### Mode 1: LOSS (1-Step, Far End OPEN)
1. Connect the coax to **Port 1** and leave the **far end OPEN** (disconnect the antenna/load).
2. Press `CENTER` or tap `MEAS.`.
3. Shows one-way attenuation (`dB`), **`Ant. pwr`** (`%` of transmitter power actually reaching the antenna), **`Lost`** (`%` wasted as heat in the cable), and a `GOOD` / `FAIR` / `POOR` rating across **`14 MHz`, `50 MHz`, `146 MHz`, `435 MHz`, and your active band**. Use `LEFT`/`RIGHT` or tap any row to inspect its power breakdown on the left.

### Mode 2: Z0 O/S (2-Step Characteristic Impedance Test)
Measures true coaxial $Z_0$ **without knowing cable length or velocity factor**:
1. **Step 1 of 2:** leave the far end **OPEN** and tap `MEAS.`.
2. **Step 2 of 2:** attach a **SHORT** at the far end (or bridge center pin to shield) and tap `MEAS.`.
3. Computes $Z_0 = \sqrt{|Z_{\text{open}}| \cdot |Z_{\text{short}}|}$ across multiple frequencies, clearly identifying **`50 Ohm Coax`**, **`75 Ohm Coax`**, or **`Special impedance`**, along with one-way propagation delay (`ns`).

- **Soft Keys:** `[MODE]` `[ROW]` `[MEAS.]` `[MENU]`.

---

## 13. 08 Settings & About

![Settings](images/09_settings.jpg)

All preferences are saved immediately to `CFG_FLASH` (`0x0803F000`) with CRC32 verification and never affect your 6 calibration slots in `CAL_FLASH`:

| Option | Values | Notes |
|---|---|---|
| **Language** | `ENGLISH` (default) / `ESPANOL` | Redraws the entire UI live immediately |
| **Theme** | `DT`, `NIGHT`, `DAY`, `PHOSPHOR`, `CB SAFE` | Official 5 DipStick color palettes |
| **ITU Region** | `Region 1`, `Region 2` (default), `Region 3` | Updates band edges and `CW/DIGI/SSB/AM/FM` targets |
| **Reference** | `50 Ohm` (default) / `75 Ohm` | Re-maps SWR and Smith Chart to 75 Ω (always calibrate OSL with 50 Ω!) |
| **L/R Buttons** | `Normal` / `Inverted` | Swaps physical `LEFT` and `RIGHT` button direction |
| **About** | `View info >` | Opens the firmware identity, hardware, and GPL v3 credits screen |

![About](images/10_about.jpg)

---

## 14. Band Catalog (24 Bands + ITU Regions R1/R2/R3)

| Category | Band | Region 2 (Default) | Region 1 Override | Region 3 Override | Suggested Slot |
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
| **OTHER** | `Airband` | `118.00 – 137.00 MHz` | — | — | `R1` |
| **OTHER** | `MURS` | `151.82 – 154.60 MHz` | — | — | `R2` |
| **OTHER** | `Marine` | `156.00 – 162.025 MHz` | — | — | `R2` |
| **OTHER** | `GMRS/FRS` | `462.55 – 467.725 MHz` | — | — | `R3` |
| **OTHER** | `CB` | `26.965 – 27.405 MHz` | — | — | `R0` |

---

## 15. Practical Field Notes & Battery Monitoring

### When to Recalibrate Your Active Slot
- **Whenever you add or change an SMA adapter, barrel, or pigtail:** every millimeter of connector shifts the reference plane phase — especially noticeable in VHF, UHF, and SHF (`R2–R5`). Always calibrate **at the exact connector plane** where your antenna or coax will attach.
- **After upgrading RF driver firmware:** if a slot in `04 Calibrate` displays its saved range in **orange** (indicating a legacy range from an earlier firmware release), run a quick 3-step OSL calibration on that slot so it matches the new contiguous preset and turns **green**.

### Battery Monitoring (4 Physical LEDs)
The Zeenko SAA-2 PCB has **no internal ADC divider wired to the battery (`VBAT`)** — `ADC1` is dedicated exclusively to demodulating the `12 kHz` RF IF signal on `PA0`, and neither the factory firmware nor SAA2-DipStick reads battery voltage in software. Check your remaining charge using the **4 physical battery LEDs** on the side of the SAA-2 enclosure.

---

## 16. Troubleshooting

- **Status bar shows orange `NO CAL`:** no valid Flash slot (`R0..R5`) covers the active band or frequency. Open `04 Calibrate` and calibrate the corresponding slot (`R0` for HF, `R1` for 6m/Airband, `R2` for 2m/1.25m, `R3` for 70cm/GMRS, `R4` for 33cm/23cm/LoRa 868–915, `R5` for 1.5–3 GHz).
- **`04 Calibrate` shows an orange range on a slot:** Flash currently stores a different frequency span (such as a narrow single-band Row 0 calibration or an older firmware layout). It still works for any band it covers, or you can re-measure that row to update it to the full preset range (turns green).
- **Screen stays white after flashing:** make sure you released `PB11` before power-cycling, and verify that your `.bin` was flashed at `0x08004000` (standard behavior of NanoVNA-QT and NanoVNA-App).
- **Cable Check shows `LOAD 50`:** disconnect the antenna or dummy load from the far end of the coax and press `MEAS.` again.
- **Cable Check shows `LONG!`:** the cable is long enough that reflection phase wraps by more than `180°` per sweep point in the selected calibration slot. Calibrate **`R0` (`50k-31M`)** so Cable Check can use the finer `310 kHz` HF step for long feedlines.

---

## 17. Credits & License

- **SAA2-DipStick** is free software released under the **GNU General Public License v3.0** (see [`../LICENSE`](../LICENSE)).
- Inspired by and mathematically aligned with **[NanoVNA-DipStick](https://github.com/HamRadioDude/NanoVNA-DipStick)** (`https://github.com/HamRadioDude/NanoVNA-DipStick`) by **HamRadioDude / Dude Tested**.
- Built on the shoulders of the open-source **NanoVNA** (**edy555** / **DiSlord**) and **NanoVNA V2 / SAA-2** community.
- Project homepage: <https://github.com/Juanvelo/SAA2-DipStick> — **73 de HJ4JCV**.
