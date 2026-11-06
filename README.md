# ROTHKO — Color Field Music Player for Ubuntu Linux

An avant-garde, zero-chrome desktop music player for Ubuntu Linux inspired entirely by the **Color Field paintings of Mark Rothko**.

Rather than a standard media player with a background skin, **the player's layout IS the Mark Rothko painting**—composed of three asymmetrical, feathered, breathing color fields floating over a raw linen gallery ground.

---

## Visual & Interactive Architecture

1. **Top Color Field (`58%` viewport height):**
   - Represents the current track's primary emotional pigment space.
   - **Click anywhere** inside this upper rectangle to toggle **Play / Pause**.
   - Subtly expands and contracts (`1–3%`) at a slow meditative pace and gently responds to low-frequency sub-bass energy via Web Audio API `AnalyserNode` FFT analysis.

2. **Middle Horizon Band (`10%` viewport height):**
   - Acts as the interactive **Seek / Progress Bar**.
   - Song progress is rendered as a soft, feathered horizontal color bleed across the horizon band.
   - **Click or drag horizontally** across this middle band to seek through the track.

3. **Bottom Color Field (`30%` viewport height):**
   - Houses the ghostly typography (`Artist — Album`, `Track Title`, and discreet `Prev / Play / Next` micro-triggers).
   - Acts as the **Vertical Luminosity & Volume Zone**: **scroll the mouse wheel** or **drag vertically** inside the bottom rectangle to adjust volume, which dynamically shifts the color saturation and brightness of the lower pigment block.

4. **Ghostly Typography & Idle Fade:**
   - After `2.5 seconds` of mouse inactivity, all typography and micro-controls fade down to `13%` opacity (or `0%` pure painting mode when toggled with `H`).
   - Moving the mouse gently restores typography (`opacity: 0.78`, `800ms ease`).

5. **Curated Rothko Palette Engine + Album Art Pigment Extraction:**
   - Includes **6 iconic Rothko palettes** (*Seagram Murals 1958*, *No. 61 Rust and Blue 1953*, *Orange and Yellow 1956*, *Black on Grey 1969*, *No. 14 1960*, and *White Center 1950*) with `5.2s` cross-fades.
   - Automatically extracts dominant colors from embedded album cover art (`ID3` / `Vorbis` / `FLAC` pictures via `music-metadata`) and maps them into deep, muted, matte Rothko pigment tones.

6. **Minimalist Library Drawer & Built-in Chapel Tapes:**
   - Press `L` or click the far-right feathered edge to slide out the translucent blurred archive drawer.
   - Automatically scans `~/Music` on startup. If `~/Music` is empty, it synthesizes and loads 4 ambient harmonic pieces (*Seagram Murals*, *No. 61*, *Orange and Yellow*, *Black on Grey*) so you can experience audio-reactive playback immediately.
   - Supports **Drag-and-Drop** of `.flac`, `.wav`, `.mp3`, `.ogg`, `.m4a`, `.opus`, and `.aac` files or folders directly onto the canvas.

---

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `Left` / `Right` | Seek backward / forward `5s` |
| `Up` / `Down` | Adjust Volume & Bottom Field Luminosity `±5%` |
| `O` / `Shift+O` | Open Music Folder / Select Audio Files |
| `L` | Toggle Minimalist Library / Playlist Drawer |
| `P` | Cycle through the 6 Iconic Mark Rothko Palettes |
| `H` | Toggle Idle Mode (`13% Ghost Typography` vs `0% Pure Painting`) |
| `N` / `B` (or `]` / `[`) | Next / Previous Track |
| `F` | Toggle Gallery Fullscreen |
| `K` or `?` | Toggle Keyboard & Interaction Guide |
| `Esc` / `Q` | Close Drawer or Quit Application |

---

## Quick Start & Releases (Linux / Windows / macOS)

Pre-built binaries are available in **[Codeberg Releases (v1.0.0)](https://codeberg.org/yunoarasaka/rothko-player/releases)**:

- **Ubuntu / Debian Linux (`.deb` with `--no-sandbox` wrapper & AppArmor profile):**
  ```bash
  sudo dpkg -i RothkoPlayer-1.0.0-linux.deb
  rothko-player
  ```
- **Windows (`x64 .zip`):** Extract `RothkoPlayer-1.0.0-win-x64.zip` and run `RothkoPlayer.exe`.
- **macOS (`.zip`):** Extract `RothkoPlayer-1.0.0-mac.zip` and open `ROTHKO.app`.

### Run from Source on Ubuntu Linux

```bash
chmod +x run.sh
./run.sh
```

To also ensure all Ubuntu system packages for Electron/audio are installed:

```bash
./run.sh --install-system-deps
```

### Build Release Packages Locally

```bash
bun run dist:linux
bun run dist:win
bun run dist:mac
```
