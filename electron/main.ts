import {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  protocol,
  Menu,
  nativeImage,
} from "electron";
import * as path from "path";
import * as fs from "fs";
import * as os from "os";
import { Readable } from "stream";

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

const MIME_BY_EXT: Record<string, string> = {
  ".flac": "audio/flac",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".opus": "audio/opus",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
};

export interface TrackItem {
  id: string;
  filePath: string;
  fileName: string;
  title: string;
  artist: string;
  album: string;
  year?: number;
  duration: number;
  coverDataUrl?: string | null;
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
  usingDemo?: boolean;
}

interface DemoTrackSpec {
  fileName: string;
  title: string;
  artist: string;
  album: string;
  year: number;
  duration: number;
  freqs: number[];
}

const DEMO_TRACK_SPECS: DemoTrackSpec[] = [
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

let mainWindow: BrowserWindow | null = null;

// Whitelist of audio file paths authorized for rothko-audio:// streaming & cover reads
const allowedAudioPaths = new Set<string>();

function registerAllowedTracks(tracks: TrackItem[]): void {
  for (const track of tracks) {
    if (track.filePath) {
      allowedAudioPaths.add(path.resolve(track.filePath));
    }
  }
}

function isAllowedAudioPath(filePath: string): string | null {
  const resolved = path.resolve(filePath);
  const ext = path.extname(resolved).toLowerCase();
  if (!SUPPORTED_EXT.has(ext) || !allowedAudioPaths.has(resolved)) {
    return null;
  }
  return resolved;
}

// Cached ESM import for music-metadata (avoids eval() per file)
type MusicMetadataModule = typeof import("music-metadata");
let musicMetadataPromise: Promise<MusicMetadataModule> | null = null;

function getMusicMetadata(): Promise<MusicMetadataModule> {
  if (!musicMetadataPromise) {
    const dynamicImport = new Function(
      "specifier",
      "return import(specifier)"
    ) as (specifier: string) => Promise<MusicMetadataModule>;
    musicMetadataPromise = dynamicImport("music-metadata");
  }
  return musicMetadataPromise;
}

function getDemoDir(): string {
  return path.join(app.getPath("userData"), "chapel-sessions");
}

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

function saveSessionStateSync(state: PlaybackSessionState): boolean {
  try {
    const p = getSessionStatePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const tmp = `${p}.${process.pid}.sync.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf-8");
    fs.renameSync(tmp, p);
    return true;
  } catch {
    return false;
  }
}

// Coalesced async persistence queue so rapid saves never race on temp files
let pendingSaveState: PlaybackSessionState | null = null;
let saveFlushPromise: Promise<boolean> | null = null;

function saveSessionStateAsync(state: PlaybackSessionState): Promise<boolean> {
  pendingSaveState = state;
  if (!saveFlushPromise) {
    saveFlushPromise = (async () => {
      let ok = true;
      try {
        while (pendingSaveState !== null) {
          const next = pendingSaveState;
          pendingSaveState = null;
          const p = getSessionStatePath();
          await fs.promises.mkdir(path.dirname(p), { recursive: true });
          const tmp = `${p}.${process.pid}.tmp`;
          await fs.promises.writeFile(
            tmp,
            JSON.stringify(next, null, 2),
            "utf-8"
          );
          await fs.promises.rename(tmp, p);
        }
      } catch {
        ok = false;
      } finally {
        saveFlushPromise = null;
      }
      return ok;
    })();
  }
  return saveFlushPromise;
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
    },
  },
]);

async function generateAmbientSineWav(
  filePath: string,
  freqs: number[],
  durationSec: number,
  ampScale = 0.78
): Promise<void> {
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

    const norm = freqs.length > 0 ? ampScale / (freqs.length * 1.15) : 0.4;
    // Soft saturation (tanh-like) for warm analog loudness without clipping
    const rawL = sampleL * norm * env;
    const rawR = sampleR * norm * env;
    const valL = Math.tanh(rawL * 1.4);
    const valR = Math.tanh(rawR * 1.4);

    buffer.writeInt16LE(Math.floor(valL * 31500), offset);
    buffer.writeInt16LE(Math.floor(valR * 31500), offset + 2);
    offset += 4;
  }

  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(filePath, buffer);
}

async function ensureDemoGalleryAudio(): Promise<TrackItem[]> {
  const demoDir = getDemoDir();
  await fs.promises.mkdir(demoDir, { recursive: true });

  const tracks: TrackItem[] = [];
  for (let idx = 0; idx < DEMO_TRACK_SPECS.length; idx++) {
    const spec = DEMO_TRACK_SPECS[idx];
    const fullPath = path.join(demoDir, spec.fileName);
    if (!fs.existsSync(fullPath)) {
      await generateAmbientSineWav(fullPath, spec.freqs, spec.duration);
    }
    tracks.push({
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
    });
  }

  registerAllowedTracks(tracks);
  return tracks;
}

function isPathInsideDir(filePath: string, dirPath: string): boolean {
  const rel = path.relative(path.resolve(dirPath), path.resolve(filePath));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

async function parseTrackMetadata(filePath: string): Promise<TrackItem | null> {
  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) return null;

    const ext = path.extname(filePath).toLowerCase();
    if (!SUPPORTED_EXT.has(ext)) return null;

    const baseName = path.basename(filePath, ext);
    let title = baseName.replace(/[_-]+/g, " ").trim();
    let artist = "Unknown Artist";
    let album = "Untitled Canvas";
    let year: number | undefined = undefined;
    let duration = 0;
    let format = ext.replace(".", "").toUpperCase();
    let sampleRate: number | undefined = undefined;
    let bitsPerSample: number | undefined = undefined;

    try {
      const mm = await getMusicMetadata();
      // Skip embedded cover art during library scan to keep RAM & IPC lean;
      // covers are fetched lazily on demand for the active track only.
      const meta = await mm.parseFile(filePath, {
        duration: true,
        skipCovers: true,
      });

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
    } catch {
      // Fallback to filename heuristics if tag parsing fails
      const parts = baseName.split(" - ");
      if (parts.length >= 2) {
        artist = parts[0].trim();
        title = parts.slice(1).join(" - ").trim();
      }
    }

    return {
      id: `${filePath}-${stat.mtimeMs}`,
      filePath,
      fileName: path.basename(filePath),
      title,
      artist,
      album,
      year,
      duration,
      coverDataUrl: null,
      format,
      sampleRate,
      bitsPerSample,
    };
  } catch {
    return null;
  }
}

async function extractTrackCoverThumbnail(
  filePath: string
): Promise<string | null> {
  const resolved = isAllowedAudioPath(filePath);
  if (!resolved) return null;

  try {
    const mm = await getMusicMetadata();
    const meta = await mm.parseFile(resolved, {
      duration: false,
      skipCovers: false,
    });
    const pic = meta.common.picture?.[0];
    if (!pic || !pic.data || pic.data.length === 0) {
      return null;
    }

    const rawBuf = Buffer.from(pic.data);
    // Downscale cover art in main process to a tiny 48x48 swatch for palette extraction
    const img = nativeImage.createFromBuffer(rawBuf);
    if (!img.isEmpty()) {
      return img.resize({ width: 48, height: 48, quality: "good" }).toDataURL();
    }

    // Fallback for image formats nativeImage cannot decode (e.g., WebP), capped at 2MB
    if (rawBuf.length <= 2 * 1024 * 1024) {
      const mime = pic.format || "image/jpeg";
      return `data:${mime};base64,${rawBuf.toString("base64")}`;
    }
    return null;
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
          discoveredFiles.push(path.resolve(currentPath));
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

  // Parse metadata with bounded concurrency while preserving original order
  const CONCURRENCY = 8;
  const parsed: (TrackItem | null)[] = new Array(discoveredFiles.length).fill(
    null
  );
  let cursor = 0;

  const workers = Array.from(
    { length: Math.min(CONCURRENCY, discoveredFiles.length) },
    async () => {
      while (cursor < discoveredFiles.length) {
        const idx = cursor++;
        parsed[idx] = await parseTrackMetadata(discoveredFiles[idx]);
      }
    }
  );
  await Promise.all(workers);

  const results = parsed.filter((item): item is TrackItem => item !== null);
  registerAllowedTracks(results);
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
  const demoDir = getDemoDir();

  // Restore saved session if present
  if (savedState?.trackPaths && savedState.trackPaths.length > 0) {
    const wasDemoSession =
      savedState.usingDemo === true ||
      savedState.trackPaths.every((p) => isPathInsideDir(p, demoDir));

    if (wasDemoSession) {
      const demoTracks = await ensureDemoGalleryAudio();
      return {
        musicDir: "Rothko Chapel Archive (Built-in Synthesis)",
        tracks: demoTracks,
        usingDemo: true,
        savedState,
      };
    }

    const existingPaths = savedState.trackPaths.filter((p) => fs.existsSync(p));
    if (existingPaths.length > 0) {
      const restoredTracks = await scanPathsRecursively(existingPaths);
      if (restoredTracks.length > 0) {
        return {
          musicDir: savedState.sourceFolder || path.dirname(existingPaths[0]),
          tracks: restoredTracks,
          usingDemo: false,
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

  if (localTracks.length > 0) {
    return {
      musicDir,
      tracks: localTracks,
      usingDemo: false,
      savedState,
    };
  }

  // Only synthesize Chapel Tapes when no local tracks are available
  const demoTracks = await ensureDemoGalleryAudio();
  return {
    musicDir: "Rothko Chapel Archive (Built-in Synthesis)",
    tracks: demoTracks,
    usingDemo: true,
    savedState,
  };
});

ipcMain.handle(
  "rothko:save-state",
  (_evt, state: PlaybackSessionState): Promise<boolean> => {
    return saveSessionStateAsync(state);
  }
);

ipcMain.on("rothko:save-state-sync", (evt, state: PlaybackSessionState) => {
  evt.returnValue = saveSessionStateSync(state);
});

ipcMain.handle("rothko:load-demo-suite", async () => {
  const demoTracks = await ensureDemoGalleryAudio();
  return {
    musicDir: "Rothko Chapel Archive (Built-in Synthesis)",
    tracks: demoTracks,
    usingDemo: true,
  };
});

ipcMain.handle("rothko:get-track-cover", async (_evt, filePath: string) => {
  if (typeof filePath !== "string" || !filePath) return null;
  return await extractTrackCoverThumbnail(filePath);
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

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);

  // Register custom rothko-audio://local?path=/abs/path/to/track.flac handler
  // Enforces strict track whitelist and streams asynchronously with HTTP 206 Range support
  protocol.handle("rothko-audio", async (request) => {
    try {
      const parsed = new URL(request.url);
      const rawPath = parsed.searchParams.get("path");
      if (!rawPath) {
        return new Response("Missing path", { status: 400 });
      }

      const resolvedPath = isAllowedAudioPath(rawPath);
      if (!resolvedPath) {
        return new Response("Forbidden", { status: 403 });
      }

      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(resolvedPath);
      } catch {
        return new Response("File not found", { status: 404 });
      }

      if (!stat.isFile()) {
        return new Response("Not a file", { status: 404 });
      }

      const totalSize = stat.size;
      const ext = path.extname(resolvedPath).toLowerCase();
      const mimeType = MIME_BY_EXT[ext] || "application/octet-stream";
      const rangeHeader = request.headers.get("range");

      if (rangeHeader) {
        if (totalSize === 0) {
          return new Response(null, {
            status: 416,
            headers: { "Content-Range": "bytes */0" },
          });
        }

        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
          return new Response(null, {
            status: 416,
            headers: { "Content-Range": `bytes */${totalSize}` },
          });
        }

        let start: number;
        let end: number;
        if (match[1] === "" && match[2] !== "") {
          // Suffix range: bytes=-N
          const suffixLen = parseInt(match[2], 10);
          start = Math.max(0, totalSize - suffixLen);
          end = totalSize - 1;
        } else {
          start = match[1] ? parseInt(match[1], 10) : 0;
          end = match[2] ? parseInt(match[2], 10) : totalSize - 1;
        }

        if (
          !Number.isFinite(start) ||
          !Number.isFinite(end) ||
          start < 0 ||
          start >= totalSize ||
          end < start
        ) {
          return new Response(null, {
            status: 416,
            headers: { "Content-Range": `bytes */${totalSize}` },
          });
        }

        const clampedEnd = Math.min(end, totalSize - 1);
        const chunkLength = clampedEnd - start + 1;
        const stream = fs.createReadStream(resolvedPath, {
          start,
          end: clampedEnd,
        });
        const webStream = Readable.toWeb(stream) as ReadableStream;

        return new Response(webStream, {
          status: 206,
          headers: {
            "Content-Type": mimeType,
            "Content-Length": String(chunkLength),
            "Content-Range": `bytes ${start}-${clampedEnd}/${totalSize}`,
            "Accept-Ranges": "bytes",
            "Access-Control-Allow-Origin": "*",
          },
        });
      }

      const stream = fs.createReadStream(resolvedPath);
      const webStream = Readable.toWeb(stream) as ReadableStream;
      return new Response(webStream, {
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
