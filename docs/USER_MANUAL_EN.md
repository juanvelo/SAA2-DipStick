# User Manual — SAA2-DipStick Web VNA (v1.2.0)

**Practical workbench guide for amateur radio operators and RF technicians**  
Compatible with **NanoVNA-SAA2 (2.8")** and **NanoVNA-SAA-2N (4.0")** running **SAA2-DipStick** firmware (`50 kHz – 3000 MHz`). *(If your unit still has factory firmware, you can install SAA2-DipStick directly using the **`Flash FW`** button built into this web app).*

> **How to read this manual:**  
> It is organized in two levels. If you just opened the app, read sections **1** and **2** to start measuring in two minutes. Then jump directly to section **3** for the specific workbench tab you need (`VNA`, `Tune`, `Filter`, `Cable`, `Choke`, or `Multi-Band`).

---

## Table of Contents

1. [Quick Start (2 Minutes)](#1-quick-start-2-minutes)
2. [Hassle-Free SOLT Calibration](#2-hassle-free-solt-calibration)
3. [Workbench Guide by Tab](#3-workbench-guide-by-tab)
   - [3.1 `VNA` Tab — Dual Analyzer (Cartesian + Smith Chart)](#31-vna-tab--dual-analyzer-cartesian--smith-chart)
   - [3.2 `Tune` Tab — Live Single-Frequency Antenna Tuning](#32-tune-tab--live-single-frequency-antenna-tuning)
   - [3.3 `Filter` Tab — 2-Port Filter Analyzer (S21)](#33-filter-tab--2-port-filter-analyzer-s21)
   - [3.4 `Cable` Tab — Length, Loss, VF Calibration & Unknown Z₀](#34-cable-tab--length-loss-vf-calibration--unknown-z₀)
   - [3.5 `Choke` Tab — Common-Mode Choke & Balun Evaluator](#35-choke-tab--common-mode-choke--balun-evaluator)
   - [3.6 `Multi-Band` Tab — Sequential Multiband Antenna Scanner](#36-multi-band-tab--sequential-multiband-antenna-scanner)
4. [Global Controls, Captures, Shortcuts & Firmware](#4-global-controls-captures-shortcuts--firmware)
5. [Quick Troubleshooting](#5-quick-troubleshooting)

---

## 1. Quick Start (2 Minutes)

### What you need

- **Analyzer:** **NanoVNA-SAA2 (2.8")** or **NanoVNA-SAA-2N (4.0")** running **SAA2-DipStick** firmware. If your analyzer still has factory firmware, update it first using the **`Flash FW`** button (see [Section 4](#updating-firmware-from-the-browser-flash-fw)).
- **USB data cable:** make sure your USB cable carries data lines (many charging cables only carry power and the computer will not detect the analyzer).
- **Supported browser:** **Google Chrome**, **Microsoft Edge**, **Brave**, or **Opera** on Windows, macOS, or Linux. *(Firefox and Safari do not currently support direct USB serial access).*
- **Nothing to install:** open the web app in your browser (for example at `https://juanvelo.github.io/SAA2-DipStick/` or your local copy). At the top right, **`EN / ES`** switches between English and Spanish at any time, and **`?`** opens the built-in **Quick Guide**.

### Try without hardware: `Demo` Mode

If you want to explore every tab before connecting your SAA2 or SAA-2N:

1. Click the **`Demo`** button in the top bar (shown whenever no physical USB analyzer is connected).
2. An orange **`DEMO`** badge appears alongside a selector with **5 simulated RF devices**:
   - **`Antenna (Multiband)`:** clean resonances on 40m (7.10 MHz), 20m (14.20 MHz), 2m (146.0 MHz), and 70cm (435.0 MHz).
   - **`Filter (14.2 MHz)`:** 20m band-pass filter (~400 kHz wide, ~1.2 dB insertion loss, and >50 dB stopband rejection).
   - **`Coax (12m Open)`:** 12 m open-ended coax cable with velocity factor `0.66`.
   - **`Choke (FT240-43)`:** FT240-43 ferrite common-mode choke (~33 dB / ~4.5 kΩ in HF).
   - **`EFHW (40/20/15/10m)`:** multiband end-fed half-wave antenna resonant on 40m, 20m, 15m, and 10m.
3. If you switch to a specialized tab (`Filter`, `Cable`, `Choke`, or `Multi-Band`) while using a different Demo profile, a discreet notice offers a one-click button to switch to the matching Demo profile without overriding your choice automatically.
4. As soon as you click **`Connect USB`**, `Demo` Mode turns off automatically before opening the real USB port.

### Connecting your NanoVNA-SAA2 / SAA-2N

1. Turn ON the analyzer and connect it to your computer using a USB data cable.
2. Click **`Connect USB`** in the top bar.
3. In the browser port picker, select your analyzer's serial port (typically listed as *STMicroelectronics Virtual COM Port* or similar) and click **Connect**.
4. The top bar displays the detected model (**`SAA-2 2.8"`** or **`SAA-2N 4.0"`**), firmware version (`FW vX.Y`), and **`Connected`**; the main button changes to **`Disconnect`** and the analyzer screen enters USB mode.

### Choosing a measurement mode: `Flash 0x88` vs. `PC Raw 0x30`

Use the mode switch in the top bar to pick where calibration is applied:

| Feature | **`Flash 0x88`** (Device Calibration) | **`PC Raw 0x30`** (PC Calibration) |
|---|---|---|
| **Where calibration lives** | Uses the calibrations already stored in the internal memory of your SAA2 / SAA-2N. | Reads raw analyzer measurements and computes high-precision SOLT calibration inside the browser. |
| **Ready to measure** | Instant: plug in and sweep right away if your unit is already calibrated. | Calibrate once and click **`Apply SOLT`**, or load a previously saved profile. |
| **Unlimited profiles** | Limited to the memory slots inside the analyzer. | Save as many named profiles as you need in your browser and export/import them as `.json` files. |
| **Top bar indicators** | Lights up the active internal calibration badges (**`OSL`**, **`S21`**, **`ISOLN`**). | Displays your PC calibration status: **`CAL: RAW`**, **`CAL: EXACT`**, or **`CAL: INTERP`**. |
| **Best suited for** | Quick field checks or when you already calibrated on the analyzer itself. | Demanding bench measurements, multiple test leads/jigs, or high-resolution 401–1024 point sweeps. |

### Your first sweep

1. Connect your antenna or test cable to **Port 1 (S11)** on your **NanoVNA-SAA2 / SAA-2N** *(skip this step if using `Demo` Mode)*.
2. In the **`VNA`** tab, click a quick preset under **`Sweep Control`** — such as **`2m`** (`140–150 MHz`) or **`HF`** (`1–30 MHz`) — or type your own **`Start (MHz)`** and **`Stop (MHz)`** values.
3. Leave **`Points`** at **`101`** (the best balance between speed and resolution).
4. Click **`Single Scan`** for one sweep, or **`Live Sweep`** (changes to **`Live ON`**) for continuous updates while tuning your antenna or circuit.
5. **Instant reading:** the amber curve shows **VSWR** (the closer to `1.00:1`, the better the match) and the **`Resonance (Min VSWR)`** card on the left automatically reports the exact best-match frequency.
6. If a long sweep (`401`, `801`, or `1024` points) takes longer than needed, click **`■ Stop`** to halt safely while keeping the points already captured.

### 100% offline use (install as a desktop app)

Once you open the app online once, it stays cached in your browser and runs **completely offline** in the field, on a laptop, or in the shack.

- **Install as a standalone app:** in Chrome or Edge, click the small **Install app** icon (screen with arrow or `+`) at the right end of the address bar. It will launch in its own clean window from your desktop or applications menu.

---

## 2. Hassle-Free SOLT Calibration

This section applies when using **`PC Raw 0x30`** mode. Selecting it opens the **`PC Calibration (SOLT)`** panel in the left sidebar of the `VNA` tab.

### What is the "calibration plane"? (The pigtail example)

A VNA cannot tell where its connector ends and your antenna or filter begins. Every coax jumper, SMA-to-UHF adapter, or test fixture in between adds phase delay and loss.

- **Golden rule:** connect your calibration standards (**Open**, **Short**, **Load**) **at the exact point where your antenna, cable, or filter will be connected**.
- **Practical example:** if you plan to measure a VHF filter through a 30 cm SMA jumper with a BNC adapter on the end, **leave that jumper and adapter attached during calibration** and screw the `Open`, `Short`, and `Load` standards onto the free end of the jumper. The calibration mathematically cancels out the jumper so you measure only your device.

### Step-by-step: 1-Port Calibration (`OSL`)

Use this for antennas, coax cables (`S11`), impedance, and VSWR:

1. Switch the top bar to **`PC Raw 0x30`**.
2. Set **`Start (MHz)`**, **`Stop (MHz)`**, and **`Points`** to your desired sweep range (for example `140–150 MHz`, `101` points, or a wider range if checking multiple bands).
3. Attach your **Open** standard to Port 1 (or the end of your test jumper) and click **`Open`**. Wait until `○` changes to `✓`.
4. Swap to your **Short** standard and click **`Short`** until `✓` appears.
5. Swap to your **50 Ω Load** standard and click **`Load (50 Ω)`** until `✓` appears.
6. **⚠️ MANDATORY STEP — Click `Apply SOLT`:**  
   Capturing `Open`, `Short`, and `Load` **does not activate calibration by itself**. You must click **`Apply SOLT`** to compute and enable the correction.
7. **Immediate check:** confirm the top bar badge changes from **`CAL: RAW`** to green **`CAL: EXACT`**. With the `50 Ω` load still attached, run **`Single Scan`**: the dot should sit dead center on the Smith Chart with VSWR near `1.00:1`.

> **Note:** if you change `Start`, `Stop`, or `Points` partway through capturing standards, any unapplied steps are cleared automatically so mismatched frequencies are never mixed.

### Step-by-step: 2-Port Calibration (`S21 THRU` + optional `ISOLN`)

Add these steps when measuring filters (`Filter`) or common-mode chokes (`Choke`):

1. Complete **`Open`**, **`Short`**, and **`Load (50 Ω)`** first over the same range and point count (or capture only `Thru` if you only need `S21` transmission).
2. **Optional step — `Isoln (opt.)`:** disconnect the link between Port 1 and Port 2 (ideally with a `50 Ω` load on Port 2 and another on Port 1) and click **`Isoln (opt.)`**. This improves the noise floor when measuring deep stopbands (>50–60 dB). You may skip it if not needed.
3. **`Thru` step:** connect Port 1 directly to Port 2 using the exact same test cables and adapters you will use for your filter or choke, then click **`Thru`** until `✓` appears.
4. **⚠️ MANDATORY STEP — Click `Apply SOLT`:**  
   This activates both 1-port and 2-port corrections and turns the top badge green (**`CAL: EXACT`**). With the `Thru` jumper still connected, run a sweep: the `S21` trace should sit flat at **`0.00 dB`**.

### Automatic standard validation (bench error detector)

To catch loose connectors or wrong calibration standards early, each captured standard is checked automatically and displays a **non-blocking yellow warning** if anything looks wrong:

- **`Load` shows high reflection:** you may have left `Open` or `Short` attached, or the connector is loose.
- **Very weak reflection on `Open` or `Short`:** check the Port 1 jumper and connector.
- **`Open` and `Short` phase difference is too close (< 35°):** possible duplicate standard attached by mistake.
- **Severe attenuation on `Thru` (< −35 dB):** the jumper cable between Port 1 and Port 2 is disconnected or faulty.
- **High S21 leakage on `Isoln` (> −25 dB):** the `Thru` jumper was still connected during isolation capture.

The step is still kept in case you are running a special test, or you can fix the connection and recapture that step before clicking **`Apply SOLT`**.

### `Saved Profiles` & the 140 MHz hardware boundary

- **Save and reuse profiles:** once calibration is active, type a descriptive name (such as `Direct SMA 140-150` or `1m HF Pigtail`) and click **`Save`** *(leaving the name blank generates an automatic name with range and points)*. It stays available in the **`— Select profile —`** dropdown even after closing the browser.
- **Backup & share:** use **`Export .json`** to download your profile to a file and **`Import .json`** to load it on another computer (importing automatically saves and applies it). **`Delete`** removes the selected profile, and **`Reset`** clears the active calibration back to `CAL: RAW`.
- **Safe interpolation (`CAL: INTERP`) & the 140 MHz boundary:** if you zoom in or change the sweep range within your calibrated region, the app interpolates error terms automatically and displays **`CAL: INTERP`**. Because the SAA2 / SAA-2N switches between two internal synthesizers at `140 MHz` (`Si5351` below `140 MHz`, `ADF4350` at and above `140 MHz`), calibration **never interpolates across the 140 MHz boundary**: if you calibrated only in HF (`< 140 MHz`) and later sweep `2m` (`≥ 140 MHz`), the status reverts to **`CAL: RAW`** until you load or create a calibration covering that band.

---

## 3. Workbench Guide by Tab

The 6 mode tabs sit in the horizontal bar below the top header. Switching tabs cleanly stops any running live sweep, multiband scan, or video recording.

---

### 3.1 `VNA` Tab — Dual Analyzer (Cartesian + Smith Chart)

This is the main dual-view analyzer: the Cartesian plot (`VSWR`, `S11 dB`, and `S21 dB`) on the left and the interactive **Smith Chart** on the right.

#### Sweep controls & quick presets

- **Frequency & Span:** enter **`Start (MHz)`** and **`Stop (MHz)`** (`0.05` to `3000 MHz`; pressing `Enter` runs a sweep). Click **`Span ÷2`** to zoom in on a dip or **`Span ×2`** to widen the view around the same center frequency.
- **Quick band presets:** `HF` (`1–30`), `6m` (`48–56`), `2m` (`140–150`), `2m+` (`130–165`), `70cm` (`420–450`), `70cm+` (`400–470`), `V/U` (`100–500`), and `Wide` (`50–1500 MHz`). The active preset stays highlighted and clears immediately if you manually edit the frequencies.
- **`Points`:** `11`, `21`, `51`, `101`, `201`, `401`, `801`, and `1024`.
- **Averaging (`Avg`):** `Off`, `2×`, `4×`, or `8×`. Averages the full complex signal (both magnitude and phase, not just scalar dB) to clean up noise on weak signals. In `Single Scan` it performs N consecutive passes; in `Live Sweep` (`Live ON`) it maintains a rolling average of the latest N sweeps.
- **`Visible Traces`:** toggle **`VSWR`**, **`S11 dB`**, and **`S21 dB`**. The dB axis includes headroom up to **`+5 dB`** so a `0.00 dB` Thru trace sits cleanly below the top border.

#### Reading the charts, Smith Chart & markers

- **`Smith Chart (Z₀ = 50 Ω)`:** displays constant-resistance circles, reactance arcs, the dashed **VSWR 2:1** circle, and four outer orientation labels: **`short`** (left), **`open`** (right), **`inductive`** (upper half), and **`capacitive`** (lower half).
- **Cursor & Pinning (`Pinned ×`):** hovering over either chart updates both the compact floating readout and the **`Mouse Cursor`** card. **Click** a point to pin it (showing the **`Pinned ×`** button): moving the mouse off the chart keeps that point visible; clicking another point moves the pin, and clicking the **same** point, clicking **`Pinned ×`**, **double-clicking**, or pressing **`Esc`** releases it. Use **`←` / `→`** to pin and step point-by-point from the pinned marker or resonance dip (`Shift + arrows` jumps 10 points).
- **Mouse-wheel zoom & pan:** scroll the wheel over the Cartesian chart to zoom in/out centered on the frequency under the cursor; hold **`Shift + wheel`** to pan left or right. After a brief pause, the analyzer automatically refreshes the sweep.

#### Analysis tools in `VNA`

- **`Resonance (Min VSWR)` card:** automatically finds the lowest VSWR and refines the exact frequency between sample points. Displays `Frequency`, `VSWR`, `Return Loss`, `S21`, `Impedance Z` (`R ± jX Ω`), `|Z|`, equivalent **`Series L / C`** (`nH`/`µH`, `pF`/`nF`, or `Resonant` when `|X| < 0.5 Ω`), **`Q`** factor, and usable bandwidths **`BW 1.5:1`** and **`BW 2.0:1`** with frequency edges (or `Full span` when the entire sweep stays below the threshold).
- **Antenna Trim Hint:** inside the resonance card, type your desired operating frequency into **`Target (MHz)`** (for example `146.52`). The app compares the measured dip against your target and reports:
  - **`ON TARGET`**: within `0.25%` of your target (with the offset in kHz).
  - **`SHORTEN X%`**: antenna resonates below target (electrically too long), with the offset in kHz.
  - **`LENGTHEN X%`**: antenna resonates above target (electrically too short), with the offset in kHz.
  - **`FLAT (50 Ω load?)`** or **`NO LOAD / HIGH VSWR`**: automatic notices when no real antenna dip is present.
- **Reference trace (`Hold Ref` / `Clear Ref`):** click **`Hold Ref`** above the charts to freeze the current sweep as a subtle dashed reference trace on both the Cartesian plot and the Smith Chart. The button changes to **`Ref Held`** alongside a `REF:` range pill (click it again to update the reference). Ideal for before-and-after comparisons while trimming elements or adjusting matching networks. Click **`Clear Ref`** to remove it.
- **Amateur band shading & ITU Region:** the **`Bands`** button toggles soft vertical shading for official amateur allocations (`160m` through `23cm`), selectable between **`ITU R1`** (Europe/Africa), **`ITU R2`** (Americas, default), and **`ITU R3`** (Asia/Oceania). *(The ITU selector is active while **`Bands`** is enabled and automatically applies to `Choke` and `Multi-Band` as well).*
- **Data export:**
  - **`Export .s1p`**: standard 1-port Touchstone v1.1 (`S11`).
  - **`Export .s2p`**: standard 2-port Touchstone v1.1 (`S11` and `S21`), ready for SimSmith, QUCS, NanoVNA-Saver, or MATLAB.
  - **`Export .csv`**: spreadsheet table with frequency, VSWR, S11 dB, S21 dB, R, X, |Z|, and Q.

---

### 3.2 `Tune` Tab — Live Single-Frequency Antenna Tuning

Designed for hands-on antenna adjustments (telescopic whips, sliding coils, or manual tuners) when you want a huge, glanceable VSWR readout from across the bench or yard. Connect your antenna to **Port 1 (S11)**.

- **Setting the tuning frequency:**
  - Type a value in **`Frequency`** and press `Enter`, or step with **`−`** and **`+`** (or **`↓` / `↑`** arrow keys) using your chosen **`Step`** (`10 kHz`, `50 kHz`, `100 kHz`, `500 kHz`, or `1 MHz`). When paused, each change automatically takes a single reading.
  - Click **`Use VNA Dip`** to copy the minimum-VSWR frequency from your last `VNA` sweep (or your `VNA` **`Target (MHz)`** frequency if you have not run a `VNA` sweep yet).
- **Live monitoring:** click **`Start`** (or press `Space`) to begin live updates and **`Pause`** to hold.
- **Giant readout & SWR bar:**
  - Color-coded status: green **`GOOD`** (`VSWR ≤ 1.5:1`), amber **`OK`** (`1.5 < VSWR ≤ 2.0:1`), and red **`HIGH`** (`> 2.0:1`).
  - The horizontal bar (`1.0` to `5.0+`) displays live SWR together with a fixed **`Best`** marker showing the lowest **`Best SWR`** achieved at the current frequency, so you immediately see whether your last tweak improved on your best match.
- **Reset buttons:**
  - **`Reset Best`**: resets only the `Best SWR` marker to the current reading without clearing the history chart.
  - **`Clear`**: clears both the SWR history graph and `Best SWR`. *(Changing frequency also resets both automatically).*
- **Live impedance & history chart:** displays live `Impedance Z`, `|Z|`, `Return Loss`, `Series L / C`, and `Q`, plus a scrolling chart of the latest **120 samples** with a `VSWR 2.0:1` reference line and automatic vertical scaling (`1.0–5.0`, expanding to `10.0` if SWR exceeds `4.8`).
- **Outdoor tip:** toggle **`☀ Daylight`** in the mode bar for maximum legibility in direct sunlight.

---

### 3.3 `Filter` Tab — 2-Port Filter Analyzer (S21)

Dedicated tool for characterizing band-pass, low-pass, high-pass, band-stop / notch filters (such as FM broadcast traps), and attenuators.

- **Bench setup:** connect **Port 1 (S11 / TX) → Filter Input → Filter Output → Port 2 (S21 / RX)**. Make sure **`S21 THRU`** calibration is active (a discreet reminder appears in the sidebar if it is not).
- **Presets & controls:** quick filter presets — `HF` (`1–30`), `20m` (`13–15.4`), `6m` (`48–56`), `2m` (`140–150`), `70cm` (`420–450`), and `Wide` (`1–500 MHz`) — plus `Points` (`51`–`801`), `Avg` (`Off`–`8×`), `Single Scan`, `Live Sweep` (`Live ON`), and `■ Stop`.
- **`Show S11` checkbox:** overlays input return loss (`S11 dB`) on top of transmission (`S21 dB`) so you can inspect `50 Ω` passband match at the same time.
- **Automatic classification & key metrics:**
  - Automatically identifies **`BAND-PASS`**, **`LOW-PASS`**, **`HIGH-PASS`**, **`BAND-STOP`**, or **`FLAT`** (total variation under `3 dB`, such as a flat attenuator or direct Thru jumper).
  - **`Insertion Loss`:** minimum passband attenuation plus internal passband **`Ripple`** in dB.
  - **`Cutoff −3 dB / BW`:** interpolates the exact **`fL`** and/or **`fH`** frequencies where response drops `3.01 dB` below peak, along with the resulting bandwidth (`BW`).
  - **`Center Freq / Q`:** displays center frequency and selectivity factor **`Q`**. For **`BAND-STOP`** filters, center frequency is computed as the geometric mean (`fc = √(fL × fH)`) for `Q`, while the deepest rejection point is displayed separately as **`fN` / `fNotch`**.
  - **`Stopband / S11`:** out-of-band rejection (or total notch depth) and worst `S11` measured inside the passband.
- **Clutter-free interactive chart:** shades the passband, draws the dashed **`−3 dB`** threshold, and renders `fL`, `fH`, and `fNotch` pills cleanly above all traces (automatically flanking `fL` left and `fH` right on narrow filters so labels never overlap). **Click** to lock the floating readout (**`PINNED`**, ignoring mouse movement while locked); click the same point, **double-click**, or press **`Esc`** to unlock.
- **Export:** **`Export .s2p`** and **`Export .csv`**.

---

### 3.4 `Cable` Tab — Length, Loss, VF Calibration & Unknown Z₀

Measures physical coax length, detects whether the far end is open, shorted, or loaded, estimates real one-way cable loss, and measures the characteristic impedance (`50 Ω` vs. `75 Ω`) of unmarked coax.

- **Bench setup:** connect one end of the coax to **Port 1 (S11)** and leave the far end **OPEN** (disconnected) or **SHORT**. *(Port 2 is not used).*
- **Choosing a frequency range:** use **`Short 1–30`**, **`VHF 1–150`**, or **`UHF 1–500`** (or enter custom frequencies). As a rule of thumb, for long runs (>20 m) use a lower span (e.g., `1–30 MHz`) with enough points (`201`–`401`) so phase does not rotate more than half a turn between adjacent points; for short jumpers (1–5 m), `1–150 MHz` or `1–500 MHz` works great.
- **Cable type & Velocity Factor (`Cable Type / VF`):** choose from 8 common presets — `RG-58` (`0.66`), `RG-174` (`0.66`), `RG-213` (`0.66`), `RG-316 PTFE` (`0.70`), `RG-8X` (`0.82`), `RG-6 75Ω` (`0.82`), `LMR-240 / KMR-240` (`0.84`), `LMR-400 / KMR-400` (`0.85`) — or **`Custom VF...`** (`0.30`–`0.99`). Changing VF recalculates length and `dB / 100 m` instantly without re-sweeping.
- **`Known length (Calibrate VF)` tool:**
  Have an unmarked reel or coax jumper and want its true velocity factor?
  1. Measure a sample piece physically with a tape measure (for example `1.82 m` or `6.0 ft`).
  2. Run a sweep with the far end **OPEN** or **SHORT**.
  3. Enter that length in **`Known length (Calibrate VF)`**, choose **`m`** or **`ft`**, and click **`Calc VF`**.
  4. The app computes the true VF, automatically switches to **`Custom VF...`**, remembers it for future measurements, and updates both length and `dB / 100 m` loss.
- **Summary cards & chart views:**
  - **`Length / Distance`:** physical length in meters and feet, plus electrical length and active VF.
  - **`Far End`:** automatically detects **`OPEN`**, **`SHORT`**, or **`LOADED`**, along with the linear fit quality **`Fit R²`**. An `R²` near `0.99–1.00` confirms a clean reading; below `0.92`, **`(noisy)`** warns of bad splices, water ingress, or too wide a span for the selected point count.
  - **`One-Way Loss`:** one-way attenuation (half the round-trip return loss) in dB, normalized to **`dB / 100 m`** (and **`dB / 100 ft`**). Above the chart, a summary strip also lists interpolated loss at **`10`, `30`, `50`, `145`, and `435 MHz`** whenever they fall inside your sweep.
  - **Chart view toggle:** switch between **`One-Way Loss (dB)`** and **`Unwrapped Phase (°)`** (showing the linear regression fit line behind the continuous phase curve). **Click** on the curve to lock the floating readout (**`PINNED`**) and click the same point, **double-click**, or press **`Esc`** to unlock.
- **Measuring unknown impedance — `Unknown Z₀ (Open + Short)`:**
  1. Leave the far end **open** and click **`Capture Open`** until `✓` appears.
  2. Without changing the sweep range, **short** the far end and click **`Capture Short`** until `✓` appears.
  3. The **`Characteristic Z₀`** card reports the measured impedance in ohms and its standard match (`~50 Ω`, `~75 Ω`, `~93 Ω`, or exact value), automatically filtering out quarter-wave resonances. Click **`Reset Z₀`** to clear and start over.
- **Export:** **`Export .s1p`** and **`Export .csv`**.

---

### 3.5 `Choke` Tab — Common-Mode Choke & Balun Evaluator

Directly evaluates 1:1 current baluns, snap-on ferrite chokes, and toroidal common-mode chokes (FT240-43, FT240-31, etc.) using the standard 2-port series fixture method (**G3TXQ / K9YC**).

- **Bench setup (2-port series jig):**
  1. Use a small test jig with two connectors (SMA or SO-239) whose **grounds (shields)** are bonded directly together with a short strap.
  2. Calibrate **`S21 THRU`** by temporarily linking the two center pins together between Port 1 and Port 2.
  3. Remove that temporary center link and connect the choke **in series** between the two center pins: **Port 1 center → choke shield end 1 → choke shield end 2 → Port 2 center**. *(For a coax-wound choke, short center to shield at each end of the choke so you measure the common-mode path. If **`S21 THRU`** calibration is missing, a discreet reminder appears in the sidebar).*
- **Presets & controls:** **`HF 1–30`**, **`HF+6m`** (`1–55 MHz`), and **`VHF 30–180`** (`30–180 MHz`), `Points` (`51`–`401`), `Avg` (`Off`–`8×`), `Single Scan`, `Live Sweep` (`Live ON`), and `■ Stop`.
- **Two chart views (with shaded ITU amateur bands):**
  - **`Attenuation (dB)`:** shows common-mode current suppression in dB with guide lines at **`20 dB`** and **`30 dB`**.
  - **`|Zcm| / R / X (Ω)`:** breaks down common-mode impedance (`Zcm = 2 × Z₀ × (1 − S21) / S21`) into total magnitude **`|Zcm|`**, resistive component **`R`**, and reactive component **`|X|`**, with guide lines at **`1 kΩ`** and **`3 kΩ`**.
- **Why `Resistive` vs. `Reactive` matters:**
  - A **`Resistive`** choke (`R ≥ |X|`) dissipates unwanted common-mode RF as heat inside the ferrite core and delivers reliable choking regardless of feedline length.
  - A **`Reactive`** choke (`|X| > R`) behaves mostly as an inductor or capacitor; in a real installation it can resonate with the feedline reactance and lose choking effectiveness.
- **`Suppression by Amateur Band` table (`160m` to `2m`):**
  For every amateur band inside your sweep (using the **ITU Region** chosen next to **`Bands`** in the `VNA` tab), reports minimum attenuation (`Min dB`), average attenuation (`Avg dB`), average `|Zcm|`, `Type` (`Resistive`/`Reactive`), and `Rating`:
  - **`GOOD`**: minimum attenuation **`≥ 25 dB`**.
  - **`MARGINAL`**: between **`15` and `25 dB`**.
  - **`WEAK`**: below **`15 dB`**.
- **Summary cards, marker & export:** displays `Peak Suppression`, `Peak |Zcm|`, `Dominant Character`, and `Bands Passing (≥ 25 dB)`. **Click** the curve to lock the floating readout (**`PINNED`**) and click the same point, **double-click**, or press **`Esc`** to unlock. Export via **`Export .s2p`** and **`Export .csv`**.

---

### 3.6 `Multi-Band` Tab — Sequential Multiband Antenna Scanner

Built to evaluate multiband antennas (EFHWs, fan dipoles, trapped verticals, or dual/tri-band VHF/UHF antennas) in one automated pass instead of typing each band manually. Connect your antenna to **Port 1 (S11)**.

- **Selecting bands:**
  - **Group presets:** **`HF All (80–10m)`**, **`EFHW (40/20/15/10m)`** (active by default), **`HF + 6m`**, and **`V/U (6m/2m/70cm)`**. The matching group stays highlighted; clicking an already-active group toggles it off cleanly.
  - **Individual bands & `Clear`:** check or uncheck any band from `160m` to `70cm` (band edges follow the **ITU Region** chosen next to **`Bands`** in the `VNA` tab). Click **`Clear`** next to the group buttons to uncheck all bands at once (at `0` bands selected, scanning disables with a clear notice until at least one band is chosen).
- **Running the scan:** choose **`Points / band`** (`51`, `101`, or `201`) and click **`Scan Selected Bands`**. The progress bar shows which band is currently being swept; click **`■ Stop`** at any time to halt safely.
- **Bar chart & results table:**
  - Each band is color-coded by its minimum VSWR:
    - **`EXCELLENT`**: `VSWR ≤ 1.5:1` (green)
    - **`GOOD`**: `1.5 < VSWR ≤ 2.0:1` (blue)
    - **`TUNER`**: `2.0 < VSWR ≤ 3.0:1` (amber — usable with an antenna tuner)
    - **`HIGH`**: `VSWR > 3.0:1` (red)
  - The bar chart includes `1.5:1` and `2.0:1` reference lines and hover tooltips. The **`Band Results`** table lists `Min VSWR`, `Res. Freq`, `RL (dB)`, `Z (R ± jX)`, `BW 1.5:1`, `BW 2.0:1`, and `Status`. Use **`Clear`** in the table header to wipe previous results.
- **Jump straight into `VNA`:** click **any table row or any bar** to switch directly to the **`VNA`** tab with that band's exact limits preloaded and launch a full sweep with Smith Chart.
- **Export:** click **`Export .csv`** to save the complete multiband summary table.

---

## 4. Global Controls, Captures, Shortcuts & Firmware

### Global tools (always accessible)

At the right side of the mode tab bar, three tools work across all 6 tabs:

- **`☀ Daylight` / `☾ Dark`:** switches between the dark lab theme and a high-contrast light theme built for outdoor sunlight. Your preference is remembered automatically, and PNG/video captures match your active theme.
- **`📷 PNG` (Composite screenshot + clipboard):** creates a high-resolution (`1600×900`) composite image combining the active tab's chart(s) with a **technical telemetry header** (model, mode, active calibration, local timestamp, sweep range, and key readings). Downloads automatically with a descriptive filename (e.g., `SAA2_140-150MHz_...png` or `SAA2_filter_...png`) and attempts to copy it to your clipboard (**`Saved & Copied`**, or **`PNG Saved`** if clipboard access is blocked) so you can paste immediately with `Ctrl+V`.
- **`REC` (Short video clip):** records a composite video (`1280×720`, 15 frames per second, `.webm` or `.mp4` depending on browser) with a live telemetry bar — ideal for capturing live antenna or filter tuning. Displays a red live timer (`REC 00:12 / 01:00`) with a **1-minute safety cap** and downloads automatically when you click `REC` again, reach `01:00`, or switch tabs.
- **`EN / ES` & `?` (in the top bar):** **`EN / ES`** switches the entire interface and charts between English and Spanish instantly without dropping your USB connection or current sweep; **`?`** opens the built-in **`Quick Guide`** (4-step summary, 6-tab map, key shortcuts, and a link **`Open Full User Manual (EN) ↗`**).

### Updating firmware from the browser (`Flash FW`)

You can flash or update **SAA2-DipStick** firmware on both **NanoVNA-SAA2 (2.8")** and **NanoVNA-SAA-2N (4.0")** directly inside Chrome, Edge, Brave, or Opera, with no external flashing utilities:

> **⚠️ Choose the right `.bin` file for your screen:**  
> - **NanoVNA-SAA2 (2.8"):** use `firmware.bin` (or `SAA2-DipStick-*.bin`).  
> - **NanoVNA-SAA-2N (4.0"):** use `firmware_saa2n.bin` (or `SAA2N-DipStick-*.bin`).  
> Flashing the wrong file for your screen will not harm the bootloader, but the screen will remain blank until you re-enter DFU and flash the matching file.

**Flashing steps:**

1. Turn the analyzer **OFF**.
2. Hold down the **button closest to the power switch** while turning power **ON**. The screen will stay completely **blank/white** (**DFU Bootloader Mode**).
3. Connect the analyzer via USB and click **`Flash FW`** in the top bar.
4. Click **`Connect DFU Port`** and pick your analyzer's serial port *(any active VNA session is disconnected automatically first)*.
   - *Windows / Chrome note:* in DFU mode, the port often appears with the word **`"Demo"`** in its name (for example *STMicroelectronics Virtual COM Port / Demo*). Select it — the flasher automatically verifies DFU mode and displays green **`DFU Ready`**. *(If the unit booted normally by mistake, it shows **`Not in DFU mode`** and safely closes the port).*
5. Drag and drop your **`.bin`** file (or click the drop area to browse). The app verifies file size (`4 KB – 240 KB`), checks compatibility for SAA2 / SAA-2N, and displays **`OK`** along with its **SHA-256** checksum.
6. Click **`Flash Firmware`** and **do not unplug the USB cable** until progress reaches **`100%`** *(closing the dialog or browser tab is blocked while writing to protect the device)*.
7. Once complete, you will see **`Flashed · Rebooting`** and the analyzer restarts automatically into normal mode while preserving your stored calibrations and settings. Close the dialog and click **`Connect USB`** to measure.

### Complete keyboard & mouse shortcuts

*(Keyboard shortcuts are active whenever the cursor is not typing inside a text or number field).*

| Shortcut / Action | Where it works | What it does |
|---|---|---|
| **`Space`** | `VNA`, `Filter`, `Cable`, `Choke` | Starts `Live Sweep` or stops the active sweep. |
| **`Space`** | `Tune` | Starts or pauses live single-frequency monitoring. |
| **`Space`** | `Multi-Band` | Starts or stops the sequential multiband scan. |
| **`←`** / **`→`** | `VNA` | Pins and steps the marker 1 point left or right (from the pinned point or resonance dip). |
| **`Shift + ←`** / **`Shift + →`** | `VNA` | Pins and jumps the marker 10 points left or right. |
| **`↑`** / **`↓`** | `Tune` | Steps the tuning frequency up or down by the selected `Step` (`10 kHz` to `1 MHz`). |
| **`Esc`** | Global (`VNA`, `Filter`, `Cable`, `Choke`, `Flash FW`, `Quick Guide`) | Closes open dialogs (except while flashing), or releases the pinned marker (`Pinned ×` / `PINNED`). |
| **`Enter`** | `Start`/`Stop` inputs (`VNA`, `Filter`, `Cable`, `Choke`) | Runs an immediate `Single Scan` with the new range. |
| **`Enter`** | `Frequency` (`Tune`), `Custom VF (0.30–0.99)`, or `Known length (Calibrate VF)` (`Cable`) | Applies frequency in `Tune`, applies custom VF, or runs `Calc VF` in `Cable`. |
| **Click on chart** | `VNA`, `Filter`, `Cable`, `Choke` | Pins the marker (`Pinned ×` in `VNA`; locked `PINNED` readout in `Filter`/`Cable`/`Choke`). Clicking the same point releases it. |
| **Double-click on chart** | `VNA`, `Filter`, `Cable`, `Choke` | Releases the pinned marker. |
| **Mouse wheel** | Cartesian chart (`VNA`) | Zooms span in or out centered on the frequency under the cursor. |
| **`Shift + wheel`** | Cartesian chart (`VNA`) | Pans the frequency window left or right. |
| **Click bar or table row** | `Multi-Band` | Opens that band directly in `VNA` and runs a detailed sweep. |

---

## 5. Quick Troubleshooting

| Symptom | Most likely cause | Practical fix |
|---|---|---|
| **No USB port appears when clicking `Connect USB`** | Charge-only USB cable, unsupported browser, or analyzer is stuck in DFU mode (blank screen). | Try a known USB data cable; use Chrome, Edge, Brave, or Opera; verify the analyzer shows its normal screen. On Linux, make sure your user belongs to the `dialout` group. |
| **Port shows up but fails to open or connect** | Another application (`NanoVNA-App`, `NanoVNA-Saver`, serial monitor, or another browser tab) is holding the port. | Close any other program or tab using that COM port and click **`Connect USB`** again. |
| **Clicking `Connect USB` reports unrecognized firmware** | Your NanoVNA-SAA2 / SAA-2N still has factory firmware instead of **SAA2-DipStick**. | Install **SAA2-DipStick** firmware directly from the **`Flash FW`** button following Section 4 (choose the `2.8"` or `4.0"` `.bin` for your model). |
| **In `PC Raw 0x30`, I captured Open, Short, and Load, but readings are still wrong and badge says `CAL: RAW`** | The calibration was captured but not computed/activated yet. | Click **`Apply SOLT`** inside the `PC Calibration (SOLT)` panel and verify the top badge turns green **`CAL: EXACT`**. |
| **In `Cable`, measured length disagrees with a tape measure** | The chosen **Velocity Factor (VF)** does not match your coax dielectric, or too few points were used for a long run. | Pick the exact coax preset or use **`Known length (Calibrate VF)`** on a measured sample to find its true VF. If `Fit R²` is low, lower the sweep span (e.g., `1–30 MHz`) or increase `Points` to `201`/`401`. |
| **In `Cable`, far end reads `LOADED` and no length is shown** | The far end is still connected to a matched antenna or `50 Ω` load, so very little reflected signal returns. | Disconnect the antenna or load, leave the far end **completely OPEN** or **SHORT**, and run `Single Scan` again. |
| **A small step or glitch appears near `140 MHz`** | Internal hardware transition between the two synthesizers in SAA2 / SAA-2N (`Si5351` below `140 MHz` and `ADF4350` at/above `140 MHz`). | Normal hardware behavior. Avoid centering a critical filter right on `140.0 MHz` without calibrating over the exact sweep; PC SOLT never interpolates across `140 MHz`, so include points on both sides when calibrating wide sweeps that cross `140 MHz`. |
| **In `Filter` or `Choke`, `S21` does not reach `0 dB` or reads unexpected loss** | Missing `S21 THRU` calibration for the current test cables/jig, or Port 1 and Port 2 are swapped. | Verify signal goes from **Port 1** into **Port 2**, and perform **`Thru`** calibration (on the device for `Flash 0x88`, or in `PC Raw 0x30` + **`Apply SOLT`**). |
| **After a web app update, new buttons are missing or layout looks outdated** | Browser is still serving an older offline cached copy. | While online, perform a hard reload with **`Ctrl + Shift + R`** (macOS: **`Cmd + Shift + R`**). If installed as an app, close it completely and reopen; if it persists, clear site data from the address bar padlock/settings icon and reload. |
| **After flashing with `Flash FW`, the analyzer powers on with a blank white screen** | The `.bin` file for the other screen size (`2.8"` vs. `4.0"`) was flashed. | The DFU bootloader stays intact: power OFF, re-enter DFU (hold button next to power switch + power ON), open **`Flash FW`**, and flash the correct `.bin` for your model (`SAA2` 2.8" or `SAA2N` 4.0"). |

---

## Acknowledgments

- Special thanks to **`myqrplife`** and the desktop project **[DipDesk](https://github.com/myqrplife/DipDesk)** for inspiring the **Demo Mode** and the practical, task-focused RF workbench tools approach in this web app.
- Thanks as well to the open-source amateur radio community behind the **NanoVNA** and **DipStick** ecosystem for making accessible RF instrumentation possible both on the bench and in the field. 73!
