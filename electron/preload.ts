import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("RothkoBridge", {
  initLibrary: () => ipcRenderer.invoke("rothko:init-library"),
  loadDemoSuite: () => ipcRenderer.invoke("rothko:load-demo-suite"),
  openDialog: (mode: "folder" | "files") =>
    ipcRenderer.invoke("rothko:open-dialog", mode),
  scanPaths: (paths: string[]) => ipcRenderer.invoke("rothko:scan-paths", paths),
  getTrackCover: (filePath: string) =>
    ipcRenderer.invoke("rothko:get-track-cover", filePath),
  saveState: (state: unknown) => ipcRenderer.invoke("rothko:save-state", state),
  saveStateSync: (state: unknown) =>
    ipcRenderer.sendSync("rothko:save-state-sync", state),
  windowControl: (action: "fullscreen" | "minimize" | "quit") =>
    ipcRenderer.send("rothko:window-control", action),
  getPathForFile: (file: File): string => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === "function") {
        return webUtils.getPathForFile(file);
      }
    } catch {
      // Fallback
    }
    return (file as unknown as { path?: string }).path || "";
  },
});
