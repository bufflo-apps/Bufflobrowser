#!/usr/bin/env bash
# BuffloBrowser v16 (Chromium/Electron) build + install.
#   ./build-appimage.sh --install-deps --install
# --install-deps installs Node.js/npm (build tools only).
# The AppImage bundles Chromium, so it is roughly 150-250 MB.
set -euo pipefail
cd "$(dirname "$0")"

INSTALL_DEPS=0
INSTALL=0
for arg in "$@"; do
  case "$arg" in
    --install-deps) INSTALL_DEPS=1 ;;
    --install) INSTALL=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

if [ "$INSTALL_DEPS" = 1 ]; then
  if command -v apt-get >/dev/null 2>&1; then
    sudo apt-get update
    sudo apt-get install -y nodejs npm libfuse2t64 2>/dev/null \
      || sudo apt-get install -y nodejs npm libfuse2
  elif command -v pacman >/dev/null 2>&1; then
    sudo pacman -S --needed nodejs npm fuse2
  else
    echo "Install Node.js 20+ and npm manually, then re-run." >&2
    exit 1
  fi
fi

command -v node >/dev/null 2>&1 || { echo "node not found; run with --install-deps" >&2; exit 1; }
command -v npm >/dev/null 2>&1 || { echo "npm not found; run with --install-deps" >&2; exit 1; }
echo "node $(node --version) / npm $(npm --version)"

if [ -f package-lock.json ]; then
  npm ci
else
  npm install
fi

npx electron-builder --linux AppImage

APPIMAGE="$(ls -t dist/BuffloBrowser-*.AppImage | head -n 1)"
echo "Built: $APPIMAGE ($(du -h "$APPIMAGE" | cut -f1))"

if [ "$INSTALL" = 1 ]; then
  DEST="$HOME/.local/opt/bufflobrowser"
  mkdir -p "$DEST" "$HOME/.local/share/applications"
  # Replace via a temp name so a running copy is not truncated.
  cp "$APPIMAGE" "$DEST/BuffloBrowser.AppImage.new"
  chmod +x "$DEST/BuffloBrowser.AppImage.new"
  mv -f "$DEST/BuffloBrowser.AppImage.new" "$DEST/BuffloBrowser.AppImage"
  for size in 32 128 256 512; do
    dir="$HOME/.local/share/icons/hicolor/${size}x${size}/apps"
    mkdir -p "$dir"
    cp "icons/${size}x${size}.png" "$dir/bufflobrowser.png"
  done
  cat > "$HOME/.local/share/applications/bufflobrowser.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=BuffloBrowser
Comment=Chromium browser with tabs, OneTab, sessions and Shield
Exec=$DEST/BuffloBrowser.AppImage %U
Icon=bufflobrowser
Terminal=false
Categories=Network;WebBrowser;
MimeType=text/html;x-scheme-handler/http;x-scheme-handler/https;
EOF
  gtk-update-icon-cache -f "$HOME/.local/share/icons/hicolor" >/dev/null 2>&1 || true
  update-desktop-database "$HOME/.local/share/applications" >/dev/null 2>&1 || true
  echo "Installed: $DEST/BuffloBrowser.AppImage"
  echo "Close any old BuffloBrowser window, then launch it from the app menu."
fi
