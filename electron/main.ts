import {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  protocol,
  Menu,
  nativeImage,
  net,
} from "electron";
import * as path from "path";
import * as fs from "fs";
import * as os from "os";
import { pathToFileURL } from "url";

// Ensure smooth operation on Ubuntu 24.04+ / 26.04+ without AppArmor userns issues
app.commandLine.appendSwitch("no-sandbox");
app.commandLine.appendSwitch("disable-setuid-sandbox");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

if (process.platform === "linux") {
  app.setName("rothko-player");
}

const SUPPORTED_EXT = new Set([
  ".flac",
  ".wav",
  ".mp3",
  ".ogg",
  ".m4a",
  ".opus",
  ".aac",
]);

export interface TrackItem {
  id: string;
  filePath: string;
  fileName: string;
  title: string;
  artist: string;
  album: string;
  year?: number;
  duration: number;
  coverDataUrl: string | null;
  format?: string;
  sampleRate?: number;
  bitsPerSample?: number;
  isCuratedDemo?: boolean;
}

export interface PlaybackSessionState {
  sourceFolder?: string;
  trackPaths?: string[];
  currentTrackPath?: string;
  currentIndex?: number;
  currentTime?: number;
  volume?: number;
  paletteIndex?: number;
  autoExtractCoverPalette?: boolean;
  completeVanishOnIdle?: boolean;
}

let mainWindow: BrowserWindow | null = null;

function getSessionStatePath(): string {
  return path.join(app.getPath("userData"), "session-state.json");
}

function loadSessionState(): PlaybackSessionState | null {
  try {
    const p = getSessionStatePath();
    if (fs.existsSync(p)) {
      const raw = fs.readFileSync(p, "utf-8");
      return JSON.parse(raw) as PlaybackSessionState;
    }
  } catch {
    // Ignore corrupt state file
  }
  return null;
}

function saveSessionState(state: PlaybackSessionState): boolean {
  try {
    const p = getSessionStatePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const tmp = `${p}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf-8");
    fs.renameSync(tmp, p);
    return true;
  } catch {
    return false;
  }
}

// Register custom protocol before app ready for zero-CORS Web Audio API & <audio> streaming
protocol.registerSchemesAsPrivileged([
  {
    scheme: "rothko-audio",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      bypassCSP: true,
    },
  },
]);

function generateAmbientSineWav(
  filePath: string,
  freqs: number[],
  durationSec: number,
  ampScale = 0.78
): void {
  const sampleRate = 44100;
  const numChannels = 2;
  const bitsPerSample = 16;
  const numSamples = sampleRate * durationSec;
  const dataSize = numSamples * numChannels * (bitsPerSample / 8);
  const buffer = Buffer.alloc(44 + dataSize);

  // RIFF header
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28);
  buffer.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    // Fast 0.4s attack so playback is immediately audible
    const fadeIn = Math.min(1, t / 0.4);
    const fadeOut = Math.min(1, (durationSec - t) / 2.2);
    const breath = 0.82 + 0.18 * Math.sin(2 * Math.PI * 0.18 * t);
    const env = fadeIn * fadeOut * breath;

    let sampleL = 0;
    let sampleR = 0;

    for (let fIdx = 0; fIdx < freqs.length; fIdx++) {
      const f = freqs[fIdx];
      const detune = (fIdx % 2 === 0 ? 1 : -1) * 0.35 * (fIdx + 1);
      const slowMod = Math.sin(2 * Math.PI * (0.09 + fIdx * 0.04) * t) * 0.5;
      // Fundamental + warm 2nd and 3rd cello/organ harmonics so laptop speakers project clearly
      const fundamentalL = Math.sin(2 * Math.PI * (f + detune) * t + slowMod);
      const fundamentalR = Math.sin(2 * Math.PI * (f - detune) * t - slowMod);
      const harmonic2L =
        0.55 * Math.sin(2 * Math.PI * (f * 2 + detune) * t + slowMod * 0.5);
      const harmonic2R =
        0.55 * Math.sin(2 * Math.PI * (f * 2 - detune) * t - slowMod * 0.5);
      const harmonic3L = 0.28 * Math.sin(2 * Math.PI * (f * 3) * t);
      const harmonic3R = 0.28 * Math.sin(2 * Math.PI * (f * 3) * t);

      const weight = 1 / Math.pow(fIdx + 1, 0.55);
      sampleL += (fundamentalL + harmonic2L + harmonic3L) * weight;
      sampleR += (fundamentalR + harmonic2R + harmonic3R) * weight;
    }

    const norm =
      freqs.length > 0 ? ampScale / (freqs.length * 1.15) : 0.4;
    // Soft saturation (tanh-like) for warm analog loudness without clipping
    const rawL = sampleL * norm * env;
    const rawR = sampleR * norm * env;
    const valL = Math.tanh(rawL * 1.4);
    const valR = Math.tanh(rawR * 1.4);

    buffer.writeInt16LE(Math.floor(valL * 31500), offset);
    buffer.writeInt16LE(Math.floor(valR * 31500), offset + 2);
    offset += 4;
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buffer);
}

function ensureDemoGalleryAudio(): TrackItem[] {
  const demoDir = path.join(app.getPath("userData"), "chapel-sessions");
  fs.mkdirSync(demoDir, { recursive: true });

  const specs = [
    {
      fileName: "01_Seagram_Murals_Section_IV.wav",
      title: "Seagram Murals (Section IV)",
      artist: "Morton Feldman & Mark Rothko Ensemble",
      album: "Four Seasons — Tate Modern Tapes",
      year: 1958,
      duration: 28,
      freqs: [110.0, 164.81, 220.0, 277.18, 329.63, 440.0],
    },
    {
      fileName: "02_Rust_and_Blue_No_61.wav",
      title: "No. 61 (Rust and Blue)",
      artist: "Houston Chapel String Drones",
      album: "Color Field Meditations I",
      year: 1953,
      duration: 26,
      freqs: [130.81, 196.0, 246.94, 293.66, 392.0, 523.25],
    },
    {
      fileName: "03_Orange_and_Yellow_1956.wav",
      title: "Orange and Yellow (Albright-Knox)",
      artist: "Harold Budd & Rothko Resonance",
      album: "Warm Ochre Studies",
      year: 1956,
      duration: 24,
      freqs: [146.83, 220.0, 293.66, 369.99, 440.0, 587.33],
    },
    {
      fileName: "04_Black_on_Grey_Late_Canvas.wav",
      title: "Untitled (Black on Grey)",
      artist: "Rothko Chapel Harmonium",
      album: "Last Paintings 1969–1970",
      year: 1969,
      duration: 30,
      freqs: [98.0, 146.83, 196.0, 246.94, 293.66, 392.0],
    },
  ];

  return specs.map((spec, idx) => {
    const fullPath = path.join(demoDir, spec.fileName);
    if (!fs.existsSync(fullPath)) {
      generateAmbientSineWav(fullPath, spec.freqs, spec.duration);
    }
    return {
      id: `demo-${idx}-${fullPath}`,
      filePath: fullPath,
      fileName: spec.fileName,
      title: spec.title,
      artist: spec.artist,
      album: spec.album,
      year: spec.year,
      duration: spec.duration,
      coverDataUrl: null,
      format: "WAV PCM 44.1kHz",
      sampleRate: 44100,
      bitsPerSample: 16,
      isCuratedDemo: true,
    };
  });
}

async function parseTrackMetadata(filePath: string): Promise<TrackItem | null> {
  try {
    if (!fs.existsSync(filePath)) return null;
    const ext = path.extname(filePath).toLowerCase();
    if (!SUPPORTED_EXT.has(ext)) return null;

    const baseName = path.basename(filePath, ext);
    let title = baseName.replace(/[_-]+/g, " ").trim();
    let artist = "Unknown Artist";
    let album = "Untitled Canvas";
    let year: number | undefined = undefined;
    let duration = 0;
    let coverDataUrl: string | null = null;
    let format = ext.replace(".", "").toUpperCase();
    let sampleRate: number | undefined = undefined;
    let bitsPerSample: number | undefined = undefined;

    try {
      // Dynamic import of ESM music-metadata
      const mm = await (eval('import("music-metadata")') as Promise<
        typeof import("music-metadata")
      >);
      const meta = await mm.parseFile(filePath, { duration: true });

      if (meta.common.title && meta.common.title.trim()) {
        title = meta.common.title.trim();
      }
      if (meta.common.artist && meta.common.artist.trim()) {
        artist = meta.common.artist.trim();
      }
      if (meta.common.album && meta.common.album.trim()) {
        album = meta.common.album.trim();
      }
      if (meta.common.year) {
        year = meta.common.year;
      }
      if (meta.format.duration) {
        duration = meta.format.duration;
      }
      if (meta.format.codec) {
        format = meta.format.codec;
      }
      if (meta.format.sampleRate) {
        sampleRate = meta.format.sampleRate;
      }
      if (meta.format.bitsPerSample) {
        bitsPerSample = meta.format.bitsPerSample;
      }

      const pic = meta.common.picture?.[0];
      if (pic && pic.data && pic.data.length > 0) {
        const mime = pic.format || "image/jpeg";
        const b64 = Buffer.from(pic.data).toString("base64");
        coverDataUrl = `data:${mime};base64,${b64}`;
      }
    } catch {
      // Fallback to filename heuristics if tag parsing fails
      const parts = baseName.split(" - ");
      if (parts.length >= 2) {
        artist = parts[0].trim();
        title = parts.slice(1).join(" - ").trim();
      }
    }

    return {
      id: `${filePath}-${fs.statSync(filePath).mtimeMs}`,
      filePath,
      fileName: path.basename(filePath),
      title,
      artist,
      album,
      year,
      duration,
      coverDataUrl,
      format,
      sampleRate,
      bitsPerSample,
    };
  } catch {
    return null;
  }
}

async function scanPathsRecursively(
  inputPaths: string[],
  maxFiles = 400
): Promise<TrackItem[]> {
  const discoveredFiles: string[] = [];

  function walk(currentPath: string, depth = 0) {
    if (discoveredFiles.length >= maxFiles || depth > 5) return;
    try {
      const stat = fs.statSync(currentPath);
      if (stat.isFile()) {
        const ext = path.extname(currentPath).toLowerCase();
        if (SUPPORTED_EXT.has(ext)) {
          discoveredFiles.push(currentPath);
        }
      } else if (stat.isDirectory()) {
        const entries = fs.readdirSync(currentPath, { withFileTypes: true });
        entries.sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
          if (entry.name.startsWith(".")) continue;
          walk(path.join(currentPath, entry.name), depth + 1);
          if (discoveredFiles.length >= maxFiles) break;
        }
      }
    } catch {
      // Ignore permission errors
    }
  }

  for (const p of inputPaths) {
    walk(p, 0);
  }

  const results: TrackItem[] = [];
  for (const f of discoveredFiles) {
    const item = await parseTrackMetadata(f);
    if (item) results.push(item);
  }
  return results;
}

function createWindow() {
  const iconPngPath = path.join(__dirname, "../icons/rothko-player.png");
  const iconImg = fs.existsSync(iconPngPath)
    ? nativeImage.createFromPath(iconPngPath)
    : undefined;

  mainWindow = new BrowserWindow({
    width: 980,
    height: 760,
    minWidth: 580,
    minHeight: 500,
    frame: false,
    titleBarStyle: "hidden",
    autoHideMenuBar: true,
    backgroundColor: "#121011",
    title: "ROTHKO — Color Field Music Player",
    icon: iconImg && !iconImg.isEmpty() ? iconImg : undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
    },
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

// IPC Handlers
ipcMain.handle("rothko:init-library", async () => {
  const savedState = loadSessionState();
  const demoTracks = ensureDemoGalleryAudio();

  // If user previously opened a custom folder or specific track list, restore it if valid
  if (savedState?.trackPaths && savedState.trackPaths.length > 0) {
    const existingPaths = savedState.trackPaths.filter((p) => fs.existsSync(p));
    if (existingPaths.length > 0) {
      const restoredTracks = await scanPathsRecursively(existingPaths);
      if (restoredTracks.length > 0) {
        return {
          musicDir: savedState.sourceFolder || path.dirname(existingPaths[0]),
          tracks: restoredTracks,
          usingDemo: restoredTracks.every((t) => t.isCuratedDemo),
          savedState,
        };
      }
    }
  }

  const musicDir = path.join(os.homedir(), "Music");
  let localTracks: TrackItem[] = [];
  if (fs.existsSync(musicDir)) {
    localTracks = await scanPathsRecursively([musicDir]);
  }
  return {
    musicDir,
    tracks: localTracks.length > 0 ? localTracks : demoTracks,
    usingDemo: localTracks.length === 0,
    savedState,
  };
});

ipcMain.handle(
  "rothko:save-state",
  (_evt, state: PlaybackSessionState): boolean => {
    return saveSessionState(state);
  }
);

ipcMain.on("rothko:save-state-sync", (evt, state: PlaybackSessionState) => {
  evt.returnValue = saveSessionState(state);
});

ipcMain.handle("rothko:load-demo-suite", async () => {
  const demoTracks = ensureDemoGalleryAudio();
  return {
    musicDir: "Rothko Chapel Archive (Built-in Audio)",
    tracks: demoTracks,
    usingDemo: true,
  };
});

ipcMain.handle("rothko:open-dialog", async (_evt, mode: "folder" | "files") => {
  if (!mainWindow) return null;
  if (mode === "folder") {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: "Select Music Folder",
      defaultPath: path.join(os.homedir(), "Music"),
      properties: ["openDirectory"],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const tracks = await scanPathsRecursively(res.filePaths);
    return {
      sourcePath: res.filePaths[0],
      tracks,
    };
  } else {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: "Select Audio Files",
      defaultPath: path.join(os.homedir(), "Music"),
      properties: ["openFile", "multiSelections"],
      filters: [
        {
          name: "Audio Files",
          extensions: ["flac", "wav", "mp3", "ogg", "m4a", "opus", "aac"],
        },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const tracks = await scanPathsRecursively(res.filePaths);
    return {
      sourcePath: path.dirname(res.filePaths[0]),
      tracks,
    };
  }
});

ipcMain.handle("rothko:scan-paths", async (_evt, paths: string[]) => {
  if (!Array.isArray(paths) || paths.length === 0) return [];
  return await scanPathsRecursively(paths);
});

ipcMain.on("rothko:window-control", (_evt, action: string) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  switch (action) {
    case "fullscreen":
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      break;
    case "minimize":
      mainWindow.minimize();
      break;
    case "quit":
      app.quit();
      break;
  }
});

const MIME_BY_EXT: Record<string, string> = {
  ".flac": "audio/flac",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".opus": "audio/opus",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
};

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);

  // Register custom rothko-audio://local?path=/abs/path/to/track.flac handler
  // Supports full HTTP 206 Range requests so Chromium <audio> can play & seek seamlessly
  protocol.handle("rothko-audio", async (request) => {
    try {
      const parsed = new URL(request.url);
      const rawPath = parsed.searchParams.get("path");
      if (!rawPath || !fs.existsSync(rawPath)) {
        return new Response("File not found", { status: 404 });
      }

      const stat = fs.statSync(rawPath);
      const totalSize = stat.size;
      const ext = path.extname(rawPath).toLowerCase();
      const mimeType = MIME_BY_EXT[ext] || "application/octet-stream";
      const rangeHeader = request.headers.get("range");

      if (rangeHeader) {
        const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
        const start = match && match[1] ? parseInt(match[1], 10) : 0;
        const end =
          match && match[2] ? parseInt(match[2], 10) : totalSize - 1;
        const clampedStart = Math.max(0, Math.min(start, totalSize - 1));
        const clampedEnd = Math.max(
          clampedStart,
          Math.min(end, totalSize - 1)
        );
        const chunkLength = clampedEnd - clampedStart + 1;

        const fd = fs.openSync(rawPath, "r");
        const buf = Buffer.alloc(chunkLength);
        fs.readSync(fd, buf, 0, chunkLength, clampedStart);
        fs.closeSync(fd);

        return new Response(buf, {
          status: 206,
          headers: {
            "Content-Type": mimeType,
            "Content-Length": String(chunkLength),
            "Content-Range": `bytes ${clampedStart}-${clampedEnd}/${totalSize}`,
            "Accept-Ranges": "bytes",
            "Access-Control-Allow-Origin": "*",
          },
        });
      }

      const fullBuf = fs.readFileSync(rawPath);
      return new Response(fullBuf, {
        status: 200,
        headers: {
          "Content-Type": mimeType,
          "Content-Length": String(totalSize),
          "Accept-Ranges": "bytes",
          "Access-Control-Allow-Origin": "*",
        },
      });
    } catch (err) {
      return new Response(String(err), { status: 500 });
    }
  });

  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
