#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP_DIR="${HOME}/.local/share/applications"
ICONS_BASE="${HOME}/.local/share/icons"
HICOLOR_DIR="${ICONS_BASE}/hicolor"
BIN_DIR="${HOME}/.local/bin"
LOCAL_ICONS_DIR="${APP_DIR}/icons"

mkdir -p "${DESKTOP_DIR}" "${HICOLOR_DIR}/scalable/apps" "${BIN_DIR}" "${LOCAL_ICONS_DIR}"
chmod +x "${APP_DIR}/run.sh"

# 1. Создаём команду быстрого запуска rothko-player в ~/.local/bin
cat > "${BIN_DIR}/rothko-player" <<EOF
#!/usr/bin/env bash
exec "${APP_DIR}/run.sh" "\$@"
EOF
chmod +x "${BIN_DIR}/rothko-player"

# 2. Копируем векторную круглую иконку и рендерим PNG (48, 64, 128, 256, 512)
cp "${APP_DIR}/rothko-player.svg" "${HICOLOR_DIR}/scalable/apps/rothko-player.svg"
cp "${APP_DIR}/rothko-player.svg" "${LOCAL_ICONS_DIR}/rothko-player.svg"

python3 - "${APP_DIR}/rothko-player.svg" "${ICONS_BASE}" "${LOCAL_ICONS_DIR}" <<'PYEOF'
import re
import sys
from pathlib import Path
import gi
gi.require_version("Gdk", "4.0")
from gi.repository import Gdk, GLib

svg_path = Path(sys.argv[1])
icons_base = Path(sys.argv[2])
local_icons = Path(sys.argv[3])
svg_text = svg_path.read_text(encoding="utf-8")

for size in (48, 64, 128, 256, 512):
    sized_svg = re.sub(r'width="\d+" height="\d+"', f'width="{size}" height="{size}"', svg_text, count=1)
    tex = Gdk.Texture.new_from_bytes(GLib.Bytes.new(sized_svg.encode("utf-8")))
    out_dir = icons_base / "hicolor" / f"{size}x{size}" / "apps"
    out_dir.mkdir(parents=True, exist_ok=True)
    tex.save_to_png(str(out_dir / "rothko-player.png"))
    if size == 256:
        tex.save_to_png(str(icons_base / "rothko-player.png"))
    if size == 512:
        tex.save_to_png(str(local_icons / "rothko-player.png"))
PYEOF

# 3. Создаём .desktop ярлык для меню приложений Ubuntu / GNOME
rm -f "${DESKTOP_DIR}/rothko-player.desktop"

cat > "${DESKTOP_DIR}/rothko-player.desktop" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=ROTHKO
GenericName=Color Field Music Player
Comment=Аудиоплеер-полотно в стиле живописи цветового поля Марка Ротко
Exec=${APP_DIR}/run.sh
Icon=rothko-player
Terminal=false
Categories=AudioVideo;Audio;Player;Music;
Keywords=music;audio;player;rothko;art;flac;музыка;плеер;ротко;
StartupNotify=true
StartupWMClass=rothko-player
EOF

chmod +x "${DESKTOP_DIR}/rothko-player.desktop"
gtk-update-icon-cache -f -t "${HICOLOR_DIR}" 2>/dev/null || true
update-desktop-database "${DESKTOP_DIR}" 2>/dev/null || true

# Меняем имя иконки, чтобы GNOME Shell мгновенно сбросил текстурный кэш и подхватил новый squircle
cp "${LOCAL_ICONS_DIR}/rothko-player.png" "${ICONS_BASE}/rothko-canvas.png"
cp "${APP_DIR}/rothko-player.svg" "${HICOLOR_DIR}/scalable/apps/rothko-canvas.svg"
for size in 48 64 128 256 512; do
  cp "${HICOLOR_DIR}/${size}x${size}/apps/rothko-player.png" "${HICOLOR_DIR}/${size}x${size}/apps/rothko-canvas.png"
done
sed -i 's/^Icon=.*/Icon=rothko-canvas/' "${DESKTOP_DIR}/rothko-player.desktop"
gtk-update-icon-cache -f -t "${HICOLOR_DIR}" 2>/dev/null || true
update-desktop-database "${DESKTOP_DIR}" 2>/dev/null || true

echo "Иконка squircle и ярлык ROTHKO успешно обновлены в меню приложений!"
