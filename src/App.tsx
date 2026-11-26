import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import {
  CURATED_ROTHKO_PALETTES,
  RothkoPalette,
  extractRothkoPaletteFromCover,
} from "./palettes";
import { PlaybackSessionState, TrackItem } from "./types";

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${rem.toString().padStart(2, "0")}`;
}

function getParentFolder(filePath: string): string {
  const normalized = filePath.replace(/[\\/]+$/, "");
  const lastSep = Math.max(
    normalized.lastIndexOf("/"),
    normalized.lastIndexOf("\\")
  );
  return lastSep > 0 ? normalized.slice(0, lastSep) : normalized;
}

export const App: React.FC = () => {
  // Library & playback state
  const [tracks, setTracks] = useState<TrackItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [volume, setVolume] = useState<number>(0.78);
  const [sourceFolder, setSourceFolder] = useState<string>("~/Music");
  const [usingDemo, setUsingDemo] = useState<boolean>(false);

  // Rothko Palette Engine state
  const [paletteIndex, setPaletteIndex] = useState<number>(0);
  const [autoExtractCoverPalette, setAutoExtractCoverPalette] =
    useState<boolean>(true);
  const [extractedPalette, setExtractedPalette] =
    useState<RothkoPalette | null>(null);

  // Ghostly UI & Drawer state
  const [isIdle, setIsIdle] = useState<boolean>(false);
  const [completeVanishOnIdle, setCompleteVanishOnIdle] =
    useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [showKeyGuide, setShowKeyGuide] = useState<boolean>(false);
  const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);

  // Transient whisper indicator when user adjusts volume, seeks, or switches palette
  const [whisperHint, setWhisperHint] = useState<string | null>(null);
  const whisperTimeoutRef = useRef<number | null>(null);

  // Audio & Web Audio API refs
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const smoothedBassRef = useRef<number>(0);
  const smoothedMidRef = useRef<number>(0);
  const consecutiveErrorsRef = useRef<number>(0);

  // DOM refs for zero-rerender 60fps breathing & pointer interactions
  const canvasMainRef = useRef<HTMLElement | null>(null);
  const horizonRef = useRef<HTMLDivElement | null>(null);
  const bottomFieldRef = useRef<HTMLDivElement | null>(null);
  const isSeekingRef = useRef<boolean>(false);
  const isAdjustingVolumeRef = useRef<boolean>(false);
  const idleTimerRef = useRef<number | null>(null);

  // Cover palette cache keyed by track id
  const extractedPaletteCacheRef = useRef<Map<string, RothkoPalette | null>>(
    new Map()
  );

  const currentTrack: TrackItem | undefined = tracks[currentIndex];

  const triggerWhisper = useCallback((msg: string) => {
    setWhisperHint(msg);
    if (whisperTimeoutRef.current) {
      window.clearTimeout(whisperTimeoutRef.current);
    }
    whisperTimeoutRef.current = window.setTimeout(() => {
      setWhisperHint(null);
    }, 1900);
  }, []);

  useEffect(() => {
    return () => {
      if (whisperTimeoutRef.current) {
        window.clearTimeout(whisperTimeoutRef.current);
      }
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  // Active palette resolution
  const normalizedPaletteIndex =
    ((paletteIndex % CURATED_ROTHKO_PALETTES.length) +
      CURATED_ROTHKO_PALETTES.length) %
    CURATED_ROTHKO_PALETTES.length;

  const activePalette: RothkoPalette = useMemo(() => {
    if (autoExtractCoverPalette && extractedPalette) {
      return extractedPalette;
    }
    return (
      CURATED_ROTHKO_PALETTES[normalizedPaletteIndex] ||
      CURATED_ROTHKO_PALETTES[0]
    );
  }, [autoExtractCoverPalette, extractedPalette, normalizedPaletteIndex]);

  // Pending resume time restored from previous session
  const pendingResumeTimeRef = useRef<number | null>(null);
  const isInitializedRef = useRef<boolean>(false);

  // Initialize library and restore saved playback session on mount
  useEffect(() => {
    let mounted = true;
    async function init() {
      if (window.RothkoBridge) {
        const res = await window.RothkoBridge.initLibrary();
        if (!mounted) return;
        setTracks(res.tracks);
        setUsingDemo(res.usingDemo);
        setSourceFolder(
          res.usingDemo
            ? "Rothko Chapel Archive (Built-in Synthesis)"
            : res.musicDir
        );

        const saved = res.savedState;
        if (saved) {
          if (
            typeof saved.volume === "number" &&
            Number.isFinite(saved.volume)
          ) {
            setVolume(Math.max(0, Math.min(1, saved.volume)));
          }
          if (
            typeof saved.paletteIndex === "number" &&
            Number.isFinite(saved.paletteIndex)
          ) {
            setPaletteIndex(saved.paletteIndex);
          }
          if (typeof saved.autoExtractCoverPalette === "boolean") {
            setAutoExtractCoverPalette(saved.autoExtractCoverPalette);
          }
          if (typeof saved.completeVanishOnIdle === "boolean") {
            setCompleteVanishOnIdle(saved.completeVanishOnIdle);
          }

          let restoredIdx = 0;
          if (saved.currentTrackPath) {
            const foundIdx = res.tracks.findIndex(
              (t) => t.filePath === saved.currentTrackPath
            );
            if (foundIdx >= 0) {
              restoredIdx = foundIdx;
            } else if (
              typeof saved.currentIndex === "number" &&
              saved.currentIndex >= 0 &&
              saved.currentIndex < res.tracks.length
            ) {
              restoredIdx = saved.currentIndex;
            }
          } else if (
            typeof saved.currentIndex === "number" &&
            saved.currentIndex >= 0 &&
            saved.currentIndex < res.tracks.length
          ) {
            restoredIdx = saved.currentIndex;
          }

          setCurrentIndex(restoredIdx);

          if (
            typeof saved.currentTime === "number" &&
            Number.isFinite(saved.currentTime) &&
            saved.currentTime > 0.5
          ) {
            pendingResumeTimeRef.current = saved.currentTime;
            setCurrentTime(saved.currentTime);
          }
        }
        isInitializedRef.current = true;
      }
    }
    init();
    return () => {
      mounted = false;
    };
  }, []);

  // Lazily fetch cover thumbnail and extract pigment palette only for the active track
  useEffect(() => {
    if (!currentTrack || !autoExtractCoverPalette) {
      setExtractedPalette(null);
      return;
    }

    const cacheKey = currentTrack.id;
    if (extractedPaletteCacheRef.current.has(cacheKey)) {
      setExtractedPalette(extractedPaletteCacheRef.current.get(cacheKey) ?? null);
      return;
    }

    let cancelled = false;
    async function loadCoverPalette() {
      let coverUrl = currentTrack?.coverDataUrl ?? null;
      if (!coverUrl && currentTrack && !currentTrack.isCuratedDemo && window.RothkoBridge) {
        coverUrl = await window.RothkoBridge.getTrackCover(currentTrack.filePath);
      }
      if (cancelled) return;

      if (coverUrl && currentTrack) {
        const pal = await extractRothkoPaletteFromCover(
          coverUrl,
          currentTrack.album || currentTrack.title
        );
        if (!cancelled) {
          extractedPaletteCacheRef.current.set(cacheKey, pal);
          setExtractedPalette(pal);
        }
      } else {
        extractedPaletteCacheRef.current.set(cacheKey, null);
        setExtractedPalette(null);
      }
    }

    loadCoverPalette();
    return () => {
      cancelled = true;
    };
  }, [currentTrack, autoExtractCoverPalette]);

  // Setup Web Audio API FFT analyzer for subtle low-frequency breathing
  const ensureAudioGraph = useCallback(() => {
    if (!audioRef.current) return;
    if (!audioCtxRef.current) {
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = new AudioContextClass();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.91; // Ultra-smooth meditative response

      const src = ctx.createMediaElementSource(audioRef.current);
      src.connect(analyser);
      src.connect(ctx.destination);

      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
    }
    if (audioCtxRef.current.state !== "running") {
      audioCtxRef.current.resume().catch(() => {});
    }
  }, []);

  // Zero-rerender 60fps animation loop for low-frequency meditative breathing
  useEffect(() => {
    const freqData = new Uint8Array(128);

    const applyEnergyVars = (bass: number, mid: number) => {
      const el = canvasMainRef.current;
      if (!el) return;
      el.style.setProperty("--rothko-breath-x", (1 + bass * 0.022).toFixed(4));
      el.style.setProperty("--rothko-breath-y", (1 + bass * 0.028).toFixed(4));
      el.style.setProperty(
        "--rothko-horizon-glow",
        `${(22 + mid * 34).toFixed(1)}px`
      );
    };

    const tick = () => {
      if (analyserRef.current && isPlaying) {
        analyserRef.current.getByteFrequencyData(freqData);
        // Sub-bass & warm cello/drone frequencies (bins 1..8)
        let bassSum = 0;
        for (let i = 1; i <= 8; i++) {
          bassSum += freqData[i];
        }
        const rawBass = bassSum / (8 * 255);

        // Warm low-mid harmonics (bins 9..24)
        let midSum = 0;
        for (let i = 9; i <= 24; i++) {
          midSum += freqData[i];
        }
        const rawMid = midSum / (16 * 255);

        smoothedBassRef.current = smoothedBassRef.current * 0.92 + rawBass * 0.08;
        smoothedMidRef.current = smoothedMidRef.current * 0.93 + rawMid * 0.07;

        applyEnergyVars(smoothedBassRef.current, smoothedMidRef.current);
        rafRef.current = requestAnimationFrame(tick);
      } else {
        smoothedBassRef.current *= 0.92;
        smoothedMidRef.current *= 0.92;

        if (smoothedBassRef.current < 0.001 && smoothedMidRef.current < 0.001) {
          smoothedBassRef.current = 0;
          smoothedMidRef.current = 0;
          applyEnergyVars(0, 0);
          rafRef.current = null;
          return;
        }
        applyEnergyVars(smoothedBassRef.current, smoothedMidRef.current);
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    if (
      isPlaying ||
      smoothedBassRef.current > 0.001 ||
      smoothedMidRef.current > 0.001
    ) {
      rafRef.current = requestAnimationFrame(tick);
    }

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isPlaying]);

  // Load current track into <audio> element when track changes
  const loadedTrackPathRef = useRef<string>("");

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;

    if (loadedTrackPathRef.current !== currentTrack.filePath) {
      loadedTrackPathRef.current = currentTrack.filePath;
      const encodedPath = encodeURIComponent(currentTrack.filePath);
      audio.src = `rothko-audio://local?path=${encodedPath}`;
      audio.load();
      if (pendingResumeTimeRef.current !== null) {
        setCurrentTime(pendingResumeTimeRef.current);
      } else {
        setCurrentTime(0);
      }
      setDuration(currentTrack.duration || 0);
    }

    if (isPlaying) {
      ensureAudioGraph();
      if (audio.paused) {
        audio.play().catch((err) => {
          console.error("Audio play failed:", err);
          setIsPlaying(false);
        });
      }
    } else {
      if (!audio.paused) {
        audio.pause();
      }
    }
  }, [currentTrack, isPlaying, ensureAudioGraph]);

  // Sync audio volume
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = Math.max(0, Math.min(1, volume));
    }
  }, [volume]);

  // Ref-backed snapshot builder so session saves & global listeners never thrash on currentTime updates
  const sessionMetaRef = useRef({
    sourceFolder,
    tracks,
    currentTrack,
    currentIndex,
    currentTime,
    volume,
    paletteIndex,
    autoExtractCoverPalette,
    completeVanishOnIdle,
    usingDemo,
  });

  sessionMetaRef.current = {
    sourceFolder,
    tracks,
    currentTrack,
    currentIndex,
    currentTime,
    volume,
    paletteIndex,
    autoExtractCoverPalette,
    completeVanishOnIdle,
    usingDemo,
  };

  const buildSessionSnapshot = useCallback((): PlaybackSessionState => {
    const meta = sessionMetaRef.current;
    const liveTime =
      audioRef.current &&
      Number.isFinite(audioRef.current.currentTime) &&
      audioRef.current.currentTime > 0
        ? audioRef.current.currentTime
        : meta.currentTime;
    return {
      sourceFolder: meta.sourceFolder,
      trackPaths: meta.tracks.map((t) => t.filePath),
      currentTrackPath: meta.currentTrack?.filePath,
      currentIndex: meta.currentIndex,
      currentTime: liveTime,
      volume: meta.volume,
      paletteIndex: meta.paletteIndex,
      autoExtractCoverPalette: meta.autoExtractCoverPalette,
      completeVanishOnIdle: meta.completeVanishOnIdle,
      usingDemo: meta.usingDemo,
    };
  }, []);

  const lastSavedTimeRef = useRef<number>(0);

  // Save state only when meaningful settings, track, or library change (NOT on every timeupdate)
  useEffect(() => {
    if (!isInitializedRef.current || tracks.length === 0) return;
    window.RothkoBridge?.saveState(buildSessionSnapshot());
  }, [
    currentIndex,
    volume,
    paletteIndex,
    autoExtractCoverPalette,
    completeVanishOnIdle,
    sourceFolder,
    tracks,
    usingDemo,
    buildSessionSnapshot,
  ]);

  // Save synchronously right before window closes/unloads (registered once)
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (!isInitializedRef.current || sessionMetaRef.current.tracks.length === 0)
        return;
      window.RothkoBridge?.saveStateSync(buildSessionSnapshot());
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [buildSessionSnapshot]);

  const quitWithSave = useCallback(() => {
    if (isInitializedRef.current && sessionMetaRef.current.tracks.length > 0) {
      window.RothkoBridge?.saveStateSync(buildSessionSnapshot());
    }
    window.RothkoBridge?.windowControl("quit");
  }, [buildSessionSnapshot]);

  // Mouse idle detector (2.5 seconds -> fade UI to ghostly 13% or 0%)
  const resetIdleTimer = useCallback(() => {
    setIsIdle(false);
    if (idleTimerRef.current) {
      window.clearTimeout(idleTimerRef.current);
    }
    idleTimerRef.current = window.setTimeout(() => {
      setIsIdle(true);
    }, 2500);
  }, []);

  useEffect(() => {
    resetIdleTimer();
    const handleMove = () => resetIdleTimer();
    const handleDown = () => resetIdleTimer();
    window.addEventListener("mousemove", handleMove, { passive: true });
    window.addEventListener("mousedown", handleDown, { passive: true });
    window.addEventListener("wheel", handleMove, { passive: true });
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mousedown", handleDown);
      window.removeEventListener("wheel", handleMove);
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    };
  }, [resetIdleTimer]);

  // Playback Controls
  const togglePlayPause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    ensureAudioGraph();
    if (!isPlaying) {
      setIsPlaying(true);
      triggerWhisper("RESONATING");
    } else {
      setIsPlaying(false);
      triggerWhisper("STILLNESS");
      if (isInitializedRef.current) {
        window.RothkoBridge?.saveState(buildSessionSnapshot());
      }
    }
  }, [
    currentTrack,
    isPlaying,
    ensureAudioGraph,
    triggerWhisper,
    buildSessionSnapshot,
  ]);

  const selectTrack = useCallback(
    (index: number, autoPlay = true) => {
      if (tracks.length === 0) return;
      pendingResumeTimeRef.current = null;
      const clamped = ((index % tracks.length) + tracks.length) % tracks.length;
      setCurrentIndex(clamped);
      setCurrentTime(0);
      if (autoExtractCoverPalette) {
        setPaletteIndex(clamped % CURATED_ROTHKO_PALETTES.length);
      }
      if (autoPlay) {
        setIsPlaying(true);
      }
    },
    [tracks.length, autoExtractCoverPalette]
  );

  const nextTrack = useCallback(() => {
    if (tracks.length === 0) return;
    selectTrack(currentIndex + 1, isPlaying);
  }, [currentIndex, isPlaying, selectTrack, tracks.length]);

  const prevTrack = useCallback(() => {
    if (tracks.length === 0) return;
    if (audioRef.current && audioRef.current.currentTime > 4) {
      audioRef.current.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    selectTrack(currentIndex - 1, isPlaying);
  }, [currentIndex, isPlaying, selectTrack, tracks.length]);

  const seekRelative = useCallback(
    (deltaSec: number) => {
      const audio = audioRef.current;
      if (!audio || !duration) return;
      const target = Math.max(0, Math.min(duration, audio.currentTime + deltaSec));
      audio.currentTime = target;
      setCurrentTime(target);
      triggerWhisper(`${formatDuration(target)} / ${formatDuration(duration)}`);
    },
    [duration, triggerWhisper]
  );

  const adjustVolumeRelative = useCallback(
    (delta: number) => {
      setVolume((prev) => {
        const next = Math.max(0, Math.min(1, Number((prev + delta).toFixed(2))));
        triggerWhisper(`LUMINOSITY · ${Math.round(next * 100)}%`);
        return next;
      });
    },
    [triggerWhisper]
  );

  const handleOpenFolder = useCallback(
    async (mode: "folder" | "files" = "folder") => {
      if (!window.RothkoBridge) return;
      const res = await window.RothkoBridge.openDialog(mode);
      if (res && res.tracks.length > 0) {
        pendingResumeTimeRef.current = null;
        consecutiveErrorsRef.current = 0;
        extractedPaletteCacheRef.current.clear();
        setTracks(res.tracks);
        setUsingDemo(false);
        setSourceFolder(res.sourcePath);
        setCurrentIndex(0);
        setCurrentTime(0);
        setIsPlaying(true);
        triggerWhisper(`LOADED ${res.tracks.length} CANVASES`);
      }
    },
    [triggerWhisper]
  );

  const handleRestoreChapelTapes = useCallback(async () => {
    if (!window.RothkoBridge) return;
    const res = await window.RothkoBridge.loadDemoSuite();
    if (res && res.tracks.length > 0) {
      pendingResumeTimeRef.current = null;
      consecutiveErrorsRef.current = 0;
      extractedPaletteCacheRef.current.clear();
      setTracks(res.tracks);
      setUsingDemo(true);
      setSourceFolder(res.musicDir);
      setCurrentIndex(0);
      setCurrentTime(0);
      setIsPlaying(true);
      triggerWhisper("ROTHKO CHAPEL TAPES RESTORED");
    }
  }, [triggerWhisper]);

  const cyclePalette = useCallback(() => {
    setAutoExtractCoverPalette(false);
    setExtractedPalette(null);
    setPaletteIndex((prev) => {
      const next = (prev + 1) % CURATED_ROTHKO_PALETTES.length;
      const p = CURATED_ROTHKO_PALETTES[next];
      triggerWhisper(`${p.name.toUpperCase()} (${p.year})`);
      return next;
    });
  }, [triggerWhisper]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      resetIdleTimer();
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      switch (e.code) {
        case "Space":
          e.preventDefault();
          togglePlayPause();
          break;
        case "KeyO":
          e.preventDefault();
          handleOpenFolder(e.shiftKey ? "files" : "folder");
          break;
        case "KeyL":
          e.preventDefault();
          setDrawerOpen((prev) => !prev);
          break;
        case "KeyF":
          e.preventDefault();
          window.RothkoBridge?.windowControl("fullscreen");
          break;
        case "KeyH":
          e.preventDefault();
          setCompleteVanishOnIdle((prev) => {
            const next = !prev;
            triggerWhisper(
              next
                ? "IDLE MODE: PURE CANVAS (0%)"
                : "IDLE MODE: GHOST TYPOGRAPHY (13%)"
            );
            return next;
          });
          break;
        case "KeyP":
          e.preventDefault();
          cyclePalette();
          break;
        case "KeyK":
        case "Slash":
          e.preventDefault();
          setShowKeyGuide((prev) => !prev);
          break;
        case "BracketRight":
        case "KeyN":
          e.preventDefault();
          nextTrack();
          break;
        case "BracketLeft":
        case "KeyB":
          e.preventDefault();
          prevTrack();
          break;
        case "ArrowRight":
          e.preventDefault();
          seekRelative(5);
          break;
        case "ArrowLeft":
          e.preventDefault();
          seekRelative(-5);
          break;
        case "ArrowUp":
          e.preventDefault();
          adjustVolumeRelative(0.05);
          break;
        case "ArrowDown":
          e.preventDefault();
          adjustVolumeRelative(-0.05);
          break;
        case "Escape":
          e.preventDefault();
          if (showKeyGuide) {
            setShowKeyGuide(false);
          } else if (drawerOpen) {
            setDrawerOpen(false);
          } else {
            quitWithSave();
          }
          break;
        case "KeyQ":
          e.preventDefault();
          quitWithSave();
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    resetIdleTimer,
    togglePlayPause,
    handleOpenFolder,
    cyclePalette,
    nextTrack,
    prevTrack,
    seekRelative,
    adjustVolumeRelative,
    drawerOpen,
    showKeyGuide,
    triggerWhisper,
    quitWithSave,
  ]);

  // Horizon Seek Band pointer interaction
  const seekFromClientX = useCallback(
    (clientX: number) => {
      if (!horizonRef.current || !audioRef.current || !duration) return;
      const rect = horizonRef.current.getBoundingClientRect();
      const ratio = Math.max(
        0,
        Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))
      );
      const nextTime = ratio * duration;
      audioRef.current.currentTime = nextTime;
      setCurrentTime(nextTime);
      triggerWhisper(`${formatDuration(nextTime)} / ${formatDuration(duration)}`);
    },
    [duration, triggerWhisper]
  );

  // Bottom Field Vertical Volume pointer interaction
  const updateVolumeFromClientY = useCallback(
    (clientY: number) => {
      if (!bottomFieldRef.current) return;
      const rect = bottomFieldRef.current.getBoundingClientRect();
      // Top of bottom rectangle = 100% volume, bottom edge = 0% volume
      const ratio =
        1 -
        Math.max(
          0,
          Math.min(1, (clientY - rect.top) / Math.max(1, rect.height))
        );
      const rounded = Number(ratio.toFixed(2));
      setVolume(rounded);
      triggerWhisper(`LUMINOSITY · ${Math.round(rounded * 100)}%`);
    },
    [triggerWhisper]
  );

  // Non-passive native wheel listener for bottom volume field
  useEffect(() => {
    const el = bottomFieldRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = e.deltaY < 0 ? 0.04 : -0.04;
      adjustVolumeRelative(step);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [adjustVolumeRelative]);

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (isSeekingRef.current) {
        seekFromClientX(e.clientX);
      } else if (isAdjustingVolumeRef.current) {
        updateVolumeFromClientY(e.clientY);
      }
    };
    const onMouseUp = () => {
      isSeekingRef.current = false;
      isAdjustingVolumeRef.current = false;
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [seekFromClientX, updateVolumeFromClientY]);

  // Drag and Drop files/folders directly onto Rothko canvas
  const handleDrop = useCallback(
    async (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDraggingOver(false);

      if (!window.RothkoBridge) return;
      const files = Array.from(e.dataTransfer.files);
      const paths: string[] = [];
      for (const f of files) {
        const p = window.RothkoBridge.getPathForFile(f);
        if (p) paths.push(p);
      }

      if (paths.length > 0) {
        const scanned = await window.RothkoBridge.scanPaths(paths);
        if (scanned.length > 0) {
          pendingResumeTimeRef.current = null;
          consecutiveErrorsRef.current = 0;
          extractedPaletteCacheRef.current.clear();
          setTracks(scanned);
          setUsingDemo(false);
          setSourceFolder(getParentFolder(scanned[0].filePath));
          setCurrentIndex(0);
          setCurrentTime(0);
          setIsPlaying(true);
          triggerWhisper(`CANVAS INFUSED WITH ${scanned.length} TRACKS`);
        }
      }
    },
    [triggerWhisper]
  );

  const handleAudioError = useCallback(() => {
    if (!currentTrack) return;
    consecutiveErrorsRef.current += 1;
    if (tracks.length > 1 && consecutiveErrorsRef.current < tracks.length) {
      triggerWhisper("UNSUPPORTED AUDIO · SKIPPING");
      selectTrack(currentIndex + 1, isPlaying);
    } else {
      setIsPlaying(false);
      triggerWhisper("UNABLE TO PLAY TRACK");
    }
  }, [currentTrack, tracks.length, currentIndex, isPlaying, selectTrack, triggerWhisper]);

  // Computed visual metrics
  const progressPercent =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  // Typography opacity based on idle state and H toggle
  const typographyOpacity = isIdle
    ? completeVanishOnIdle
      ? 0
      : 0.13
    : 0.78;

  // Volume shifts bottom block's saturation and brightness subtly
  const bottomFilterStyle = `saturate(${0.65 + volume * 0.65}) brightness(${
    0.72 + volume * 0.42
  })`;

  return (
    <div
      className="relative w-screen h-screen overflow-hidden select-none font-sans"
      style={{
        backgroundColor: activePalette.ground,
        transition: "background-color 5200ms cubic-bezier(0.22, 0.61, 0.36, 1)",
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDraggingOver) setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingOver(false);
      }}
      onDrop={handleDrop}
    >
      {/* Hidden Native HTML5 Audio Element */}
      <audio
        ref={audioRef}
        onTimeUpdate={() => {
          if (audioRef.current && !isSeekingRef.current) {
            const t = audioRef.current.currentTime;
            setCurrentTime(t);
            const now = Date.now();
            if (
              now - lastSavedTimeRef.current > 3000 &&
              isInitializedRef.current
            ) {
              lastSavedTimeRef.current = now;
              window.RothkoBridge?.saveState(buildSessionSnapshot());
            }
          }
        }}
        onLoadedMetadata={() => {
          consecutiveErrorsRef.current = 0;
          if (audioRef.current) {
            if (Number.isFinite(audioRef.current.duration)) {
              setDuration(audioRef.current.duration);
            }
            if (pendingResumeTimeRef.current !== null) {
              const target = pendingResumeTimeRef.current;
              pendingResumeTimeRef.current = null;
              const maxDur = Number.isFinite(audioRef.current.duration)
                ? audioRef.current.duration
                : target + 10;
              const clamped = Math.max(
                0,
                Math.min(target, Math.max(0, maxDur - 0.5))
              );
              audioRef.current.currentTime = clamped;
              setCurrentTime(clamped);
            }
          }
        }}
        onPlaying={() => {
          consecutiveErrorsRef.current = 0;
        }}
        onError={handleAudioError}
        onEnded={nextTrack}
      />

      {/* Global SVG Filter Definition for Organic Matte Pigment & Raw Linen Canvas Texture */}
      <svg
        className="pointer-events-none fixed inset-0 w-0 h-0 opacity-0"
        aria-hidden="true"
      >
        <defs>
          <filter
            id="rothko-canvas-grain"
            x="0%"
            y="0%"
            width="100%"
            height="100%"
          >
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.82"
              numOctaves="4"
              stitchTiles="stitch"
              result="noise"
            />
            <feColorMatrix
              type="matrix"
              values="
                0 0 0 0 0.06
                0 0 0 0 0.05
                0 0 0 0 0.04
                0 0 0 0.14 0"
              in="noise"
              result="coloredNoise"
            />
          </filter>
        </defs>
      </svg>

      {/* Top Frameless Window Drag Bar (Invisible raw canvas margin at the top of the gallery frame) */}
      <div
        className="rothko-drag-region fixed top-0 left-0 right-16 h-8 z-30 flex items-center px-7"
        title="Drag gallery frame"
      >
        <div
          className="text-[10px] tracking-[0.32em] uppercase transition-opacity duration-1000 pointer-events-none"
          style={{
            color: activePalette.textPrimary,
            opacity: isIdle ? 0 : 0.34,
          }}
        >
          {activePalette.name} ({activePalette.year})
        </div>
      </div>

      {/* Subtle Top-Right Gallery Controls (Only visible on hover) */}
      <div
        className="rothko-no-drag fixed top-2 right-6 z-30 flex items-center gap-4 text-[10px] tracking-[0.26em] uppercase transition-opacity duration-700"
        style={{
          color: activePalette.textPrimary,
          opacity: isIdle ? 0 : 0.48,
        }}
      >
        <button
          onClick={cyclePalette}
          className="hover:opacity-100 opacity-75 transition-opacity py-1"
          title="Cycle Rothko Palette (P)"
        >
          Pigment
        </button>
        <button
          onClick={() => setDrawerOpen((v) => !v)}
          className="hover:opacity-100 opacity-75 transition-opacity py-1"
          title="Toggle Playlist Drawer (L)"
        >
          Archive [{tracks.length}]
        </button>
        <button
          onClick={() => setShowKeyGuide((v) => !v)}
          className="hover:opacity-100 opacity-75 transition-opacity py-1"
          title="Keyboard Guide (K)"
        >
          Keys
        </button>
        <button
          onClick={() => window.RothkoBridge?.windowControl("fullscreen")}
          className="hover:opacity-100 opacity-75 transition-opacity py-1"
          title="Toggle Fullscreen (F)"
        >
          Full
        </button>
        <button
          onClick={quitWithSave}
          className="hover:opacity-100 opacity-75 transition-opacity py-1"
          title="Close Canvas (Q / Esc)"
        >
          Close
        </button>
      </div>

      {/* =====================================================================
          THE MARK ROTHKO STACKED COLOR FIELD COMPOSITION
          Outer raw canvas ground surrounds the 3 asymmetrical feathered blocks
      ====================================================================== */}
      <main
        ref={canvasMainRef}
        className="relative w-full h-full px-8 sm:px-12 md:px-16 py-9 sm:py-12 flex flex-col justify-between gap-3 sm:gap-4 z-10"
      >
        {/* -------------------------------------------------------------------
            1. TOP RECTANGLE (58% height):
               Primary Emotional Color Space. Clicking anywhere toggles Play/Pause.
        -------------------------------------------------------------------- */}
        <section
          onClick={togglePlayPause}
          aria-label="Top Color Field — Click to toggle Play or Pause"
          className="rothko-field-top relative w-full basis-[58%] cursor-pointer group flex items-center justify-center"
          style={{
            transform:
              "scale(var(--rothko-breath-x, 1), var(--rothko-breath-y, 1))",
            transition: "transform 450ms ease-out",
          }}
        >
          {/* Outer feathered pigment wash */}
          <div
            className="absolute inset-0 pointer-events-none rothko-breath-slow"
            style={{
              backgroundColor: activePalette.topField,
              backgroundImage: `
                radial-gradient(ellipse 84% 78% at 50% 46%, ${activePalette.topGlow} 0%, ${activePalette.topField} 62%, transparent 100%),
                linear-gradient(180deg, ${activePalette.topField}E6 0%, ${activePalette.topGlow}D9 48%, ${activePalette.topField}EB 100%)
              `,
              filter: "blur(18px)",
              boxShadow: `0 0 75px 28px ${activePalette.topField}, inset 0 0 90px 24px ${activePalette.topGlow}`,
              borderRadius: "28px",
              transition:
                "background-color 5200ms ease, box-shadow 5200ms ease, background-image 5200ms ease",
            }}
          />

          {/* Inner layered dry-brush pigment core */}
          <div
            className="absolute inset-3 sm:inset-5 pointer-events-none rothko-breath-reverse"
            style={{
              background: `radial-gradient(circle at 47% 52%, ${activePalette.topGlow} 0%, ${activePalette.topField} 74%, transparent 98%)`,
              filter: "blur(12px)",
              opacity: isPlaying ? 0.92 : 0.72,
              borderRadius: "22px",
              transition: "opacity 1600ms ease, background 5200ms ease",
            }}
          />

          {/* Ultra-discreet hover micro-hint inside Top Field */}
          <div
            className="relative z-10 pointer-events-none flex flex-col items-center gap-2 transition-opacity duration-1000"
            style={{
              color: activePalette.textPrimary,
              opacity: isIdle ? 0 : 0.28,
            }}
          >
            <span className="text-[10px] tracking-[0.42em] uppercase">
              {isPlaying
                ? "Resonating · Click Canvas to Pause"
                : "Stillness · Click Canvas to Resonate"}
            </span>
          </div>
        </section>

        {/* -------------------------------------------------------------------
            2. MIDDLE THIN BAND / HORIZON (10% height):
               Interactive Seek / Progress Bar. Feathered horizontal color bleed.
        -------------------------------------------------------------------- */}
        <section
          ref={horizonRef}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            isSeekingRef.current = true;
            seekFromClientX(e.clientX);
          }}
          aria-label="Middle Horizon Band — Drag horizontally to seek"
          className="relative w-full basis-[10%] min-h-[42px] max-h-[82px] cursor-ew-resize flex items-center my-0.5"
        >
          {/* Base horizon atmospheric band */}
          <div
            className="absolute inset-0 pointer-events-none rothko-horizon-breath"
            style={{
              backgroundColor: activePalette.horizonBand,
              filter: "blur(13px)",
              boxShadow: `0 0 42px 14px ${activePalette.horizonBand}`,
              borderRadius: "20px",
              transition: "background-color 5200ms ease, box-shadow 5200ms ease",
            }}
          />

          {/* Feathered horizontal color bleed representing song progress */}
          <div
            className="absolute inset-y-0 left-0 pointer-events-none"
            style={{
              width: `${Math.max(4, progressPercent)}%`,
              background: `linear-gradient(90deg, ${activePalette.horizonBand} 0%, ${activePalette.horizonBleed} 78%, ${activePalette.horizonBleed}00 100%)`,
              filter: "blur(11px)",
              boxShadow: `0 0 var(--rothko-horizon-glow, 22px) 10px ${activePalette.horizonBleed}88`,
              borderRadius: "20px",
              transition: isSeekingRef.current
                ? "none"
                : "width 280ms linear, background 5200ms ease",
            }}
          />

          {/* Soft luminous leading edge of the horizon bleed */}
          <div
            className="absolute top-1/2 -translate-y-1/2 pointer-events-none w-16 h-full"
            style={{
              left: `calc(${progressPercent}% - 32px)`,
              background: `radial-gradient(circle, ${activePalette.textPrimary}66 0%, ${activePalette.horizonBleed}44 45%, transparent 78%)`,
              filter: "blur(9px)",
              opacity: duration > 0 ? 0.85 : 0,
            }}
          />

          {/* Discreet time whisper on hover */}
          <div
            className="relative z-10 w-full px-6 flex justify-between items-center pointer-events-none text-[10px] tracking-[0.34em] uppercase transition-opacity duration-700"
            style={{
              color: activePalette.textPrimary,
              opacity: isIdle ? (completeVanishOnIdle ? 0 : 0.08) : 0.52,
            }}
          >
            <span>{formatDuration(currentTime)}</span>
            <span className="opacity-60">Horizon · Seek</span>
            <span>{formatDuration(duration)}</span>
          </div>
        </section>

        {/* -------------------------------------------------------------------
            3. BOTTOM RECTANGLE (30% height):
               Houses Ghostly Typography & acts as Vertical Volume Zone
        -------------------------------------------------------------------- */}
        <section
          ref={bottomFieldRef}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            // Ignore clicks on subtle track navigation micro-triggers
            if ((e.target as HTMLElement).closest("[data-nav-trigger]")) return;
            isAdjustingVolumeRef.current = true;
            updateVolumeFromClientY(e.clientY);
          }}
          aria-label="Bottom Color Field — Scroll or drag vertically to adjust volume"
          className="relative w-full basis-[30%] cursor-ns-resize flex flex-col justify-end p-7 sm:p-10"
          style={{
            filter: bottomFilterStyle,
            transition: "filter 350ms ease-out",
          }}
        >
          {/* Base feathered bottom pigment field */}
          <div
            className="absolute inset-0 pointer-events-none rothko-breath-bottom"
            style={{
              backgroundColor: activePalette.bottomField,
              backgroundImage: `
                radial-gradient(ellipse 88% 80% at 52% 55%, ${activePalette.bottomGlow} 0%, ${activePalette.bottomField} 68%, transparent 100%)
              `,
              filter: "blur(17px)",
              boxShadow: `0 0 68px 24px ${activePalette.bottomField}, inset 0 0 75px 18px ${activePalette.bottomGlow}`,
              borderRadius: "26px",
              transition:
                "background-color 5200ms ease, box-shadow 5200ms ease, background-image 5200ms ease",
            }}
          />

          {/* Vertical luminosity rise reflecting current volume level */}
          <div
            className="absolute inset-x-3 bottom-2 pointer-events-none"
            style={{
              height: `${Math.max(12, Math.round(volume * 94))}%`,
              background: `linear-gradient(0deg, ${activePalette.bottomGlow}AA 0%, ${activePalette.horizonBleed}38 65%, transparent 100%)`,
              filter: "blur(15px)",
              borderRadius: "22px",
              transition: "height 220ms ease-out, background 5200ms ease",
            }}
          />

          {/* Ghostly Typography & Minimalist Track Navigation */}
          <div
            className="relative z-10 flex flex-col sm:flex-row sm:items-end justify-between gap-4 pointer-events-auto"
            style={{
              color: activePalette.textPrimary,
              opacity: typographyOpacity,
              transition: "opacity 800ms ease",
            }}
          >
            {/* Left: Track Title, Artist, Album */}
            <div className="space-y-1.5 max-w-2xl">
              <div className="text-[10px] tracking-[0.34em] uppercase opacity-70">
                {currentTrack
                  ? `${currentTrack.artist} — ${currentTrack.album}`
                  : "No Canvas Loaded"}
              </div>
              <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.22em] uppercase leading-relaxed">
                {currentTrack
                  ? currentTrack.title
                  : "Drop Audio Folder onto Canvas"}
              </h1>
            </div>

            {/* Right: Subtle typographic micro-actions & Volume Luminosity Readout */}
            <div
              data-nav-trigger="true"
              className="flex items-center gap-5 text-[10px] tracking-[0.3em] uppercase cursor-pointer"
            >
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  prevTrack();
                }}
                className="opacity-65 hover:opacity-100 transition-opacity py-1"
                title="Previous Track ([ or B)"
              >
                Prev
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlayPause();
                }}
                className="opacity-80 hover:opacity-100 transition-opacity py-1"
                title="Play / Pause (Space)"
              >
                {isPlaying ? "Pause" : "Play"}
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  nextTrack();
                }}
                className="opacity-65 hover:opacity-100 transition-opacity py-1"
                title="Next Track (] or N)"
              >
                Next
              </button>
              <span
                className="opacity-55 pl-2 border-l border-current/20"
                title="Scroll or drag vertically inside bottom block to adjust volume"
              >
                Vol {Math.round(volume * 100)}%
              </span>
            </div>
          </div>
        </section>
      </main>

      {/* =====================================================================
          GLOBAL PROCEDURAL CANVAS GRAIN & MATTE OIL PIGMENT TEXTURE OVERLAY
          Layered over the color fields (z-20) but beneath interactive drawers (z-40)
      ====================================================================== */}
      <div
        className="pointer-events-none fixed inset-0 z-20 opacity-90 mix-blend-overlay"
        style={{
          filter: "url(#rothko-canvas-grain)",
        }}
      />
      <div
        className="pointer-events-none fixed inset-0 z-20 rothko-vignette"
        style={{
          boxShadow: `inset 0 0 110px 36px ${activePalette.ground}`,
          transition: "box-shadow 5200ms ease",
        }}
      />

      {/* =====================================================================
          FAR-RIGHT FEATHERED EDGE TRIGGER FOR MINIMALIST PLAYLIST DRAWER
      ====================================================================== */}
      <div
        onClick={() => setDrawerOpen((v) => !v)}
        title="Click far-right feathered edge or press L to toggle Playlist Drawer"
        className="fixed top-12 bottom-12 right-0 w-5 z-30 cursor-pointer group flex items-center justify-center"
      >
        <div
          className="w-1.5 h-32 rounded-full transition-all duration-700 group-hover:h-48"
          style={{
            backgroundColor: activePalette.textPrimary,
            opacity: isIdle ? 0.05 : 0.22,
            filter: "blur(3px)",
          }}
        />
      </div>

      {/* =====================================================================
          TRANSIENT WHISPER INDICATOR (Center-bottom subtle pigment caption)
      ====================================================================== */}
      <div
        className="pointer-events-none fixed bottom-3 left-1/2 -translate-x-1/2 z-30 text-[10px] tracking-[0.38em] uppercase transition-opacity duration-700"
        style={{
          color: activePalette.textPrimary,
          opacity: whisperHint ? 0.65 : 0,
        }}
      >
        {whisperHint}
      </div>

      {/* =====================================================================
          MINIMALIST LIBRARY / PLAYLIST DRAWER (Translucent, Blurred Overlay)
      ====================================================================== */}
      <aside
        aria-label="Minimalist Library Drawer"
        className={`fixed top-0 right-0 bottom-0 w-full max-w-md z-40 transition-transform duration-700 ease-out flex flex-col justify-between p-8 sm:p-10 ${
          drawerOpen ? "translate-x-0" : "translate-x-full pointer-events-none"
        }`}
        style={{
          backgroundColor: `${activePalette.ground}CC`,
          backdropFilter: "blur(36px) saturate(1.15)",
          WebkitBackdropFilter: "blur(36px) saturate(1.15)",
          boxShadow: `-28px 0 60px 18px ${activePalette.ground}`,
          color: activePalette.textPrimary,
        }}
      >
        {/* Drawer Header */}
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] tracking-[0.36em] uppercase opacity-60">
              Gallery Archive · Queue
            </span>
            <button
              onClick={() => setDrawerOpen(false)}
              className="text-[10px] tracking-[0.3em] uppercase opacity-65 hover:opacity-100 transition-opacity py-1"
            >
              Close [L]
            </button>
          </div>

          {/* Current Directory & Folder Selector Actions */}
          <div className="space-y-2.5">
            <div
              className="text-[11px] tracking-[0.14em] opacity-55 truncate"
              title={sourceFolder}
            >
              {sourceFolder}
            </div>
            <div className="flex flex-wrap items-center gap-4 pt-1 text-[10px] tracking-[0.26em] uppercase">
              <button
                onClick={() => handleOpenFolder("folder")}
                className="opacity-80 hover:opacity-100 transition-opacity py-1 underline underline-offset-8 decoration-current/30"
              >
                Open Folder [O]
              </button>
              <button
                onClick={() => handleOpenFolder("files")}
                className="opacity-70 hover:opacity-100 transition-opacity py-1 underline underline-offset-8 decoration-current/30"
              >
                Select Files
              </button>
              <button
                onClick={handleRestoreChapelTapes}
                className="opacity-65 hover:opacity-100 transition-opacity py-1 underline underline-offset-8 decoration-current/30"
              >
                Chapel Tapes
              </button>
            </div>
          </div>

          {/* Curated Rothko Palette Selector inside Drawer */}
          <div className="pt-2 space-y-2">
            <div className="flex items-center justify-between text-[10px] tracking-[0.28em] uppercase opacity-55">
              <span>Pigment Study [P]</span>
              <button
                onClick={() => setAutoExtractCoverPalette((v) => !v)}
                className="hover:opacity-100 transition-opacity"
              >
                {autoExtractCoverPalette ? "Auto-Cover: On" : "Curated Only"}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              {CURATED_ROTHKO_PALETTES.map((pal, idx) => {
                const isSelected =
                  !(autoExtractCoverPalette && extractedPalette) &&
                  normalizedPaletteIndex === idx;
                return (
                  <button
                    key={pal.id}
                    onClick={() => {
                      setAutoExtractCoverPalette(false);
                      setExtractedPalette(null);
                      setPaletteIndex(idx);
                      triggerWhisper(`${pal.name.toUpperCase()} (${pal.year})`);
                    }}
                    className={`text-left px-3 py-2 rounded-lg transition-all duration-500 flex items-center gap-2.5 ${
                      isSelected ? "opacity-100" : "opacity-55 hover:opacity-85"
                    }`}
                    style={{
                      background: `linear-gradient(90deg, ${pal.topField}99 0%, ${pal.bottomField}99 100%)`,
                    }}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{
                        backgroundColor: pal.horizonBleed,
                        boxShadow: `0 0 8px ${pal.horizonBleed}`,
                      }}
                    />
                    <span className="text-[10px] tracking-[0.16em] uppercase truncate">
                      {pal.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Clean, Borderless Typographic Track Queue List */}
        <div className="my-6 flex-1 overflow-y-auto pr-2 space-y-1 rothko-scrollbar">
          {tracks.map((t, idx) => {
            const active = idx === currentIndex;
            return (
              <button
                key={t.id}
                onClick={() => selectTrack(idx, true)}
                className={`w-full text-left py-2.5 px-3 rounded-xl transition-all duration-500 flex items-baseline justify-between gap-4 ${
                  active ? "opacity-100" : "opacity-50 hover:opacity-85"
                }`}
                style={{
                  background: active
                    ? `linear-gradient(90deg, ${activePalette.topField}66 0%, transparent 100%)`
                    : "transparent",
                }}
              >
                <div className="min-w-0 flex-1">
                  <div className="text-xs tracking-[0.18em] uppercase truncate">
                    {t.title}
                  </div>
                  <div className="text-[10px] tracking-[0.22em] uppercase opacity-60 truncate mt-0.5">
                    {t.artist}
                  </div>
                </div>
                <div className="text-[10px] tracking-[0.24em] opacity-65 shrink-0">
                  {formatDuration(t.duration)}
                </div>
              </button>
            );
          })}
        </div>

        {/* Drawer Footer */}
        <div className="text-[9px] tracking-[0.28em] uppercase opacity-40 flex items-center justify-between">
          <span>Drop FLAC / WAV / MP3 / OGG / M4A anywhere</span>
          <span>H: Ghost Mode</span>
        </div>
      </aside>

      {/* =====================================================================
          SUBTLE KEYBOARD SHORTCUTS OVERLAY (Toggled with K or ?)
      ====================================================================== */}
      {showKeyGuide && (
        <div
          onClick={() => setShowKeyGuide(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-6 cursor-pointer"
          style={{
            backgroundColor: `${activePalette.ground}D8`,
            backdropFilter: "blur(28px)",
            color: activePalette.textPrimary,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-lg w-full p-8 sm:p-10 rounded-3xl space-y-6 cursor-default"
            style={{
              background: `radial-gradient(circle at 50% 30%, ${activePalette.topField}88 0%, ${activePalette.bottomField}88 100%)`,
              boxShadow: `0 0 80px 20px ${activePalette.ground}`,
            }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-xs tracking-[0.36em] uppercase opacity-85">
                Rothko Canvas · Interaction & Shortcuts
              </h2>
              <button
                onClick={() => setShowKeyGuide(false)}
                className="text-[10px] tracking-[0.28em] uppercase opacity-60 hover:opacity-100"
              >
                Close [Esc]
              </button>
            </div>

            <div className="grid grid-cols-2 gap-y-3 gap-x-6 text-[11px] tracking-[0.2em] uppercase">
              <div className="opacity-60">Top Color Field</div>
              <div>Click to Play / Pause</div>

              <div className="opacity-60">Middle Horizon Band</div>
              <div>Drag Horizontally to Seek</div>

              <div className="opacity-60">Bottom Color Field</div>
              <div>Scroll or Drag Vertically for Volume</div>

              <div className="opacity-60">Space</div>
              <div>Play / Pause</div>

              <div className="opacity-60">Left / Right</div>
              <div>Seek ±5 Seconds</div>

              <div className="opacity-60">Up / Down</div>
              <div>Luminosity Volume ±5%</div>

              <div className="opacity-60">O / Shift+O</div>
              <div>Open Music Folder / Audio Files</div>

              <div className="opacity-60">L</div>
              <div>Toggle Library Drawer</div>

              <div className="opacity-60">P</div>
              <div>Cycle 6 Iconic Rothko Palettes</div>

              <div className="opacity-60">H</div>
              <div>Toggle Idle Fade (13% vs 0% Vanish)</div>

              <div className="opacity-60">F</div>
              <div>Toggle Gallery Fullscreen</div>

              <div className="opacity-60">Esc / Q</div>
              <div>Quit Application</div>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          DRAG-AND-DROP CANVAS GLOW OVERLAY
      ====================================================================== */}
      {isDraggingOver && (
        <div
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center transition-opacity duration-500"
          style={{
            backgroundColor: `${activePalette.topField}BB`,
            backdropFilter: "blur(24px)",
            color: activePalette.textPrimary,
          }}
        >
          <div className="text-xs tracking-[0.42em] uppercase opacity-90">
            Release Audio Files or Folder onto the Canvas
          </div>
        </div>
      )}
    </div>
  );
};
