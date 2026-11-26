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

export interface LibraryInitResponse {
  musicDir: string;
  tracks: TrackItem[];
  usingDemo: boolean;
  savedState?: PlaybackSessionState | null;
}

export interface OpenDialogResponse {
  sourcePath: string;
  tracks: TrackItem[];
}

export interface RothkoBridgeAPI {
  initLibrary: () => Promise<LibraryInitResponse>;
  loadDemoSuite: () => Promise<LibraryInitResponse>;
  openDialog: (mode: "folder" | "files") => Promise<OpenDialogResponse | null>;
  scanPaths: (paths: string[]) => Promise<TrackItem[]>;
  getTrackCover: (filePath: string) => Promise<string | null>;
  saveState: (state: PlaybackSessionState) => Promise<boolean>;
  saveStateSync: (state: PlaybackSessionState) => boolean;
  windowControl: (action: "fullscreen" | "minimize" | "quit") => void;
  getPathForFile: (file: File) => string;
}

declare global {
  interface Window {
    RothkoBridge?: RothkoBridgeAPI;
  }
}
