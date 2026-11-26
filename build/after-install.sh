#!/bin/bash
set -e

if [ -f "/opt/ROTHKO/chrome-sandbox" ]; then
  chmod 4755 "/opt/ROTHKO/chrome-sandbox" || true
fi

# Wrap the Electron binary on fresh install AND package upgrades (skip only if already a shell wrapper)
if [ -f "/opt/ROTHKO/RothkoPlayer" ] && [ "$(head -c 2 /opt/ROTHKO/RothkoPlayer 2>/dev/null || true)" != "#!" ]; then
  mv -f "/opt/ROTHKO/RothkoPlayer" "/opt/ROTHKO/RothkoPlayer.bin"
  cat > "/opt/ROTHKO/RothkoPlayer" <<'EOF'
#!/usr/bin/env bash
exec "/opt/ROTHKO/RothkoPlayer.bin" --no-sandbox --disable-setuid-sandbox "$@"
EOF
  chmod 755 "/opt/ROTHKO/RothkoPlayer"
fi

ln -sf "/opt/ROTHKO/RothkoPlayer" /usr/bin/rothko-player || true
update-desktop-database /usr/share/applications 2>/dev/null || true
gtk-update-icon-cache -f -t /usr/share/icons/hicolor 2>/dev/null || true
