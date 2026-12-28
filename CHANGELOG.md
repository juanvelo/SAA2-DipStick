# Changelog

## [1.2.1] - 2026-12-28 (Web App Only)

> **Note:** This is a Web App–only update. No firmware reflashing is required — reload the Web App with `Ctrl + F5` to activate the updated PWA cache (`v18`).

### Added
- **Interactive Graph Zoom & Pan (`VNA` and `Filter S21`):**
  - **Box Zoom:** Drag (> 6 px) over linear RF plots to zoom into a frequency span while keeping short clicks (≤ 6 px) strictly for pinning markers.
  - **Wheel Zoom & Pan:** Mouse wheel zooms centered on the cursor frequency without scrolling the page; `Shift + drag` (or right/middle-click drag) pans within sweep bounds.
  - **Auto-Y & Reset:** Automatic Y-axis fit to the visible frequency range, with double-click or a compact bilingual `Reset Zoom` button to restore the full sweep.
  - Full compatibility with offline Demo mode, `Hold Ref` traces, `Daylight` theme, PNG snapshots, and `REC` capture.
- **Flash FW Screen-Size Guard:** Added a required hardware selector (`2.8 in NanoVNA-SAA2` vs. `4.0 in Zeenko SAA-2N`) with `.bin` filename mismatch validation, bilingual (EN/ES) warning requiring explicit confirmation, and a direct link to GitHub Releases.
- **Automated Tests:** Added `phase12_v121_zoom_guard.test.mjs` covering zoom/pan state, dual tooltip collision avoidance, and Flash FW guard validation (10/10 test suites passing; 228 EN/ES i18n keys verified).

### Changed
- **Independent Dual Tooltips (`PIN` + Live Hover):** Decoupled pinned markers from the live cursor across `CartesianChart`, `SmithChart`, and `FilterChart`. Both complete floating readouts (`PIN` and live hover) now stay visible simultaneously with automatic collision avoidance so they never overlap each other or the resonance badge.
- **PWA Cache:** Updated Service Worker precache to `saa2-dipstick-web-v18` (including `js/chart_zoom.js`).

All notable changes to **SAA2-DipStick** are documented in this file.

## [1.3.0] - Roadmap

Planned enhancements for future releases:
- **TDR (IFFT):** Time-Domain Reflectometry cable fault & impedance-discontinuity analysis directly from frequency sweeps.
- **Port Extension / Electrical Delay:** Phase-shift compensation for test fixtures, adapters, and coaxial pigtails.
- **4 Interactive Markers with ΔM:** Multi-marker comparison table with frequency, loss, and impedance deltas.
- **Offline `.s1p` / `.s2p` Viewer:** Drag-and-drop Touchstone file inspection without a VNA connected.
- **Multiple Named Reference Traces:** Store and compare several named overlay traces simultaneously alongside portable SOLT kits.
- **On-Device PNG Screen Capture:** Export crisp screenshots directly from the SAA-2 / SAA-2N screen over USB (`320×240` / `480×320`).

---

## [1.2.0]

### Firmware (AT32F403A — NanoVNA-SAA2 2.8" & Zeenko SAA-2N 4.0")
- Added **USB V2 binary protocol** over USB CDC VCP (`VID 0x0483`, `PID 0x5740`) compatible with **NanoVNA-App**, **NanoVNA-Saver**, and **NanoVNA-QT** (`0x30` raw 32-byte IQ FIFO with `0x46` rolling checksum).
- Added **DipStick Phase 2 extension registers** (`0x80`–`0xDF`), including `"DIPS"` magic (`0x80`), mode control (`0x84`), capability bitmask (`0x8C`), and MCU-calibrated S11/S21 stream FIFO (`0x88`, 20-byte Little-Endian float32 samples with live `OSL`, `S21`, and `ISOLN` flags).
- Added one-shot **`USB MODE (V2)`** overlay screen natively scaled for both `2.8"` (`320×240`) and `4.0"` (`480×320`), with 5-second inactivity auto-return and instant physical button exit.

### Web App (`SAA2-DipStick-Web` — 6-Tab Offline RF Workbench)
- Launched **SAA2-DipStick Web App**, a 100% static, zero-dependency offline PWA powered by WebSerial API (Chrome, Edge, Brave, Opera on Windows, macOS, and Linux) and deployed automatically via GitHub Pages.
- Added dual measurement modes:
  - **`Flash 0x88` (DipStick Mode):** reads MCU-calibrated S11/S21 directly from the VNA's internal Flash calibration slots with live `OSL` / `S21` / `ISOLN` indicators.
  - **`PC Raw 0x30` (PC SOLT Mode):** reads raw 32-byte IQ samples and runs a double-precision **`Float64Array` SOLT calibration engine** (`Open`, `Short`, `Load 50 Ω`, optional `Isoln`, `Thru`) with non-blocking standard sanity checks, 140 MHz hardware-boundary-aware interpolation (`CAL: EXACT` / `CAL: INTERP` / `CAL: RAW`), `localStorage` saved profiles, and `.json` profile export/import.
- Added **6 dedicated RF workbench tabs** with safe tab-switch sweep/recording stop:
  - **`VNA`:** HiDPI **Cartesian Chart** (`VSWR`, `S11 dB`, `S21 dB` with `+5 dB` top headroom, floating cursor readout, ITU R1/R2/R3 band shading, mouse-wheel zoom/pan) + synchronized **Smith Chart** (outer `short`/`open`/`inductive`/`capacitive` labels), `11`–`1024` sweep points, vectorial complex sweep averaging (`Avg` `Off`/`2×`/`4×`/`8×`), parabolic dip refinement, `|Z|`, Series `L/C`, `Q`, **`BW 1.5:1`** / **`BW 2.0:1`**, **`Trim Hint`** (`Target MHz`), **`Hold Ref` / `Clear Ref`** dashed overlays, safe mid-sweep **`■ Stop`**, and **`.s1p` / `.s2p` / `.csv`** export.
  - **`Tune`:** Live single-frequency giant SWR meter (`GOOD`/`OK`/`HIGH`) with **`Best SWR`** bar marker, `Use VNA Dip`, frequency stepping (`10 kHz`–`1 MHz`, `↑`/`↓` keys), live impedance cards, and 120-sample rolling history chart.
  - **`Filter`:** 2-port `S21` filter analyzer with automatic classification (`BAND-PASS`, `LOW-PASS`, `HIGH-PASS`, `BAND-STOP`, `FLAT`), `Insertion Loss`, passband ripple, interpolated `-3 dB` cutoffs (`fL`/`fH`), geometric `fc` vs. `fNotch`, `Q`, stopband rejection, optional **`Show S11`**, non-overlapping opaque pills, click-to-pin lock, and `.s2p`/`.csv` export.
  - **`Cable`:** 1-port coax analyzer with unwrapped-phase linear regression length (`m`/`ft`, `Fit R²`), `OPEN`/`SHORT`/`LOADED` detection, one-way loss (`dB`, `dB/100m`, `dB/100ft`, standard ref frequencies), 8 coax VF presets + **`Calibrate VF`** (`m`/`ft`) from a known length, 2-step **`Unknown Z₀`** (`Capture Open` + `Capture Short`), and `.s1p`/`.csv` export.
  - **`Choke`:** 2-port series common-mode choke evaluator (**G3TXQ / K9YC**) with **`Attenuation (dB)`** and **`|Zcm| / R / X (Ω)`** views, **Resistive vs. Reactive** analysis, amateur band ratings (`GOOD ≥ 25 dB` / `MARGINAL` / `WEAK`), and `.s2p`/`.csv` export.
  - **`Multi-Band`:** Sequential multiband antenna scanner (`HF All`, `EFHW`, `HF + 6m`, `V/U`, or individual bands `160m`–`70cm` with `Clear` and preset toggle), minimum-VSWR bar chart, results table (`EXCELLENT`/`GOOD`/`TUNER`/`HIGH`), click-to-open directly in `VNA`, and `.csv` export.
- Added offline **`Demo` Mode** simulator with 5 realistic RF profiles (`Antenna`, `Filter`, `Coax`, `Choke`, `EFHW`) — zero hardware required.
- Added global controls across all 6 tabs: high-contrast **`☀ Daylight` / `☾ Dark`** theme, **`📷 PNG`** composite `1600×900` telemetry screenshot (+ clipboard copy), **`REC`** short `1280×720` video clip recorder (max 60 s), live **`EN / ES`** bilingual UI, and **`?` Quick Guide** modal.
- Added comprehensive audited bilingual user manuals (**`docs/USER_MANUAL_EN.md`** and **`docs/USER_MANUAL_ES.md`**) and offline Service Worker precaching (`sw.js`, cache `v17`).

### DFU Firmware Flasher (`Flash FW`)
- Added an in-browser **WebSerial DFU Firmware Flasher** (`js/flasher_v2.js`) accessible from the Web App header (`Flash FW`).
- Validates `.bin` images before writing: extension check, safe size bounds (`4 KB – 240 KB`), ARM Cortex-M initial `SP` (4-byte aligned SRAM) and Thumb `Reset` vector (`0x08004000 – 0x0803FFFF`), plus `crypto.subtle` SHA-256 digest display.
- Verifies NanoVNA-V2 bootloader mode (`0xF3 === 0xFF`), programs Flash starting at `0x08004000` (`0xE0`) in synchronized 128-byte `WRITEFIFO` (`0xE4`) blocks with per-block `INDICATE` ACKs, blocks accidental tab close during flashing, and triggers soft reboot (`0xEF = 0x5E`).

---

## [1.1.0]

- Added multi-target support for **Zeenko SAA-2N (4.0", `480×320` ST7796S)** alongside **NanoVNA-SAA2 (2.8", `320×240` ILI9341)**.
- Added **`09 S21 / Filter`** mode (`LOGMAG`, `PHASE`, `Z-SER`, `S21+SWR`) and dedicated CRC32-protected `S21_FLASH` calibration (`+TI` / `+T` slot badges at `0x08036000`).
- Unified `04 Calibrate` return flow to `SCR_CAL_SETUP` and added flicker-free differential SWR bar rendering in `05 Tune Mode`.

---

## [1.0.0]

- Initial bare-metal C release for **NanoVNA-SAA2 (2.8", AT32F403A)** starting at `0x08004000` (preserving the 16 KB factory bootloader).
- Implemented Antenna Check, SWR Chart, Smith Chart, 6-slot Flash OSL Calibrate, Tune Mode, Cable Check, Coax Test, Settings, dual touch/button input, 5 DipStick themes, 24 bands with ITU regions, and bilingual EN/ES UI.
