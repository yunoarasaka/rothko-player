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

export interface LibraryInitResponse {
  musicDir: string;
  tracks: TrackItem[];
  usingDemo: boolean;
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
  windowControl: (action: "fullscreen" | "minimize" | "quit") => void;
  getPathForFile: (file: File) => string;
}

declare global {
  interface Window {
    RothkoBridge?: RothkoBridgeAPI;
  }
}
