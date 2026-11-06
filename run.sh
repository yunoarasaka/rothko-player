#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

echo "============================================================"
echo "  ROTHKO — Living Color Field Music Player (Ubuntu Linux)"
echo "============================================================"

# 1. Check and optionally install missing Ubuntu system libraries for Electron / PipeWire / ALSA
if [[ "${1:-}" == "--install-system-deps" ]]; then
  echo "[1/3] Installing Ubuntu system dependencies via apt..."
  sudo apt-get update
  sudo apt-get install -y \
    libnss3 \
    libatk1.0-0 \
    libatk-bridge2.0-0 \
    libcups2 \
    libdrm2 \
    libgtk-3-0 \
    libgbm1 \
    libasound2t64 \
    libpulse0 \
    curl \
    ca-certificates
fi

# 2. Install JS/TS dependencies if node_modules is missing
if [[ ! -d "node_modules" ]]; then
  echo "[2/3] Installing project packages..."
  if command -v bun >/dev/null 2>&1; then
    bun install
  elif command -v npm >/dev/null 2>&1; then
    npm install
  else
    echo "Error: Neither 'bun' nor 'npm' was found in PATH." >&2
    exit 1
  fi
fi

# 3. Build production React + Tailwind + Electron bundles if needed
if [[ ! -f "dist/index.html" || ! -f "dist-electron/main.js" || "${1:-}" == "--rebuild" ]]; then
  echo "[3/3] Compiling TypeScript & Vite production canvas..."
  if command -v bun >/dev/null 2>&1; then
    bun run build
  else
    npm run build
  fi
fi

echo "Launching Rothko Canvas..."
exec ./node_modules/.bin/electron --no-sandbox .
