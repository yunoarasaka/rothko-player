# ROTHKO — Living Mark Rothko Color Field Music Player

An avant-garde desktop audio player for **Ubuntu Linux**, **Windows**, and **macOS**, inspired by the **Color Field paintings of Mark Rothko**.

There are no conventional window frames, arrow buttons, or sliders — **the player interface itself is a living, breathing Mark Rothko canvas**, composed of three asymmetric, feathered color fields layered over a deep linen ground.

---

## Visual & Interactive Architecture

1. **Upper Color Field (`58%` of window height):**
   - Embodies the primary emotional and chromatic space of the current composition.
   - **Click anywhere** inside this upper rectangle to toggle **Play / Pause**.
   - The field slowly "breathes" (gently expanding and contracting by `1–3%`) and subtly responds to low bass frequencies via a Web Audio API FFT analyzer (`AnalyserNode`) without turning into an intrusive visualizer.

2. **Middle Band — The Horizon (`10%` of window height):**
   - Functions as an interactive **Seek / Progress Bar**.
   - Track progress appears as a soft, feathered horizontal pigment glow moving from left to right.
   - **Click or drag horizontally** along this band to seek to any position in the track.

3. **Lower Color Field (`30%` of window height):**
   - Houses the ghostly typography (`Artist — Album`, `Track Title`, and minimalist text triggers `Prev / Play / Next`).
   - Acts as a **vertical volume and luminosity zone**: **scrolling the mouse wheel** or **dragging up/down** inside the lower rectangle adjusts the volume while simultaneously shifting the saturation and brightness of the lower pigment block.

4. **Ghost Typography & Idle Mode (Zero-Chrome UI):**
   - After `2.5 seconds` of mouse inactivity, all upper window controls vanish and the text in the lower field gently dissolves into a barely perceptible ghostly silhouette (`13%` opacity) — or down to **`0%` (pure unadorned canvas)** when toggled with the `H` key.
   - At the slightest mouse movement, the typography smoothly fades back in (`800ms ease`).

5. **Mark Rothko Palette Engine & Album Art Pigment Extraction:**
   - Includes **6 canonical Mark Rothko palettes** with smooth cross-fading transitions (`5.2 seconds`):
     - *Seagram Murals (1958)* — deep burgundy, oxblood, and charcoal-black ground.
     - *No. 61 (Rust and Blue, 1953)* — earthy rust, dusty indigo, and deep slate blue.
     - *Orange and Yellow (1956)* — warm ochre, burnt tangerine, and soft carmine ground.
     - *Untitled (Black on Grey, 1969)* — obsidian black, ash grey, and raw canvas border.
     - *No. 14 (1960)* — deep ultramarine, violet, and dark sienna.
     - *White Center (1950)* — Venetian rose, ochre, luminous chalk, and aubergine.
   - When an audio file contains embedded cover art (`ID3` / `Vorbis` / `FLAC`), the player automatically extracts the dominant colors and mutes them into deep, matte Rothko-esque oil tones.

6. **Slide-Out Archive (Playlist Drawer) & Session Persistence:**
   - Pressing `L` or clicking the feathered right edge of the window slides out a translucent blurred archive drawer.
   - Supports `.flac`, `.wav`, `.mp3`, `.ogg`, `.m4a`, `.opus`, and `.aac` formats, folder selection via the system dialog, and direct **Drag-and-Drop** of files or folders straight onto the canvas.
   - If `~/Music` is empty, the player synthesizes 4 meditative ambient canvases (*Chapel Tapes*) so sound and reactive canvas breathing work right out of the box.
   - **Position memory:** on exit, the player automatically saves the current track, exact playback position, open folder/queue, volume level, and selected palette. On next launch, playback resumes right where you left off.

---

## Keyboard Shortcuts & Controls

| Key / Action | Function |
| :--- | :--- |
| **Click Upper Field** or `Space` | Play / Pause |
| **Drag across Middle Horizon** | Seek through track |
| `Left` / `Right` | Seek backward / forward by `5 seconds` |
| **Scroll / Drag in Lower Field** | Adjust volume and lower field luminosity |
| `Up` / `Down` | Volume `±5%` |
| `O` / `Shift+O` | Open music folder / select individual audio files |
| `L` (or click right canvas edge) | Toggle minimalist playlist archive drawer |
| `P` | Cycle Mark Rothko color palette |
| `H` | Toggle idle mode (`13% ghost text` / `0% pure canvas`) |
| `N` / `B` (or `]` / `[`) | Next / Previous track |
| `F` | Fullscreen gallery mode |
| `K` or `?` | Show / hide keyboard shortcuts overlay |
| `Esc` / `Q` | Close archive drawer or quit player (saving position) |

---

## Prebuilt Binaries (Linux / Windows / macOS)

Download ready-to-run packages from **[Releases (v1.0.1)](https://github.com/yunoarasaka/rothko-player/releases)**:

- **Ubuntu / Debian Linux (`.deb` with built-in `--no-sandbox` wrapper and AppArmor profile):**
  ```bash
  sudo apt install ./RothkoPlayer-1.0.1-linux.deb
  rothko-player
  ```
- **Windows (`x64 .zip`):** extract `RothkoPlayer-1.0.1-win-x64.zip` and run `RothkoPlayer.exe`.
- **macOS (`.zip`):** extract `RothkoPlayer-1.0.1-mac.zip` and open `ROTHKO.app`.

---

## Running from Source & Building

### Quick Start on Ubuntu Linux

```bash
chmod +x run.sh
./run.sh
```

To install required Ubuntu system libraries (if running on a fresh system):

```bash
./run.sh --install-system-deps
```

To install the **squircle** icon and **ROTHKO** launcher into the Ubuntu / GNOME application menu:

```bash
./install_desktop.sh
```

### Building Packages Locally

```bash
bun install
bun run dist:linux   # Build .deb package for Linux
bun run dist:win     # Build .zip archive for Windows x64
bun run dist:mac     # Build .zip archive for macOS
```
