#!/usr/bin/env bash
# Copia ffmpeg y ffprobe a src-tauri/binaries con el nombre que Tauri espera
# para incluirlos en la app (externalBin): <nombre>-<target>.exe.
# Uso: bash desktop/scripts/preparar-ffmpeg.sh [carpeta-con-ffmpeg]
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
target="$(rustc -vV | sed -n 's/^host: //p')"
src="${1:-$(dirname "$(command -v ffmpeg)")}"
ext=""; [[ "$target" == *windows* ]] && ext=".exe"
mkdir -p "$here/src-tauri/binaries"
for tool in ffmpeg ffprobe; do
  cp "$src/$tool$ext" "$here/src-tauri/binaries/$tool-$target$ext"
  echo "listo: binaries/$tool-$target$ext"
done
