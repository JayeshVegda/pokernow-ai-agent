#!/usr/bin/env bash
# ==============================================================================
# start-kev.sh - Launcher for Jared Palmer's Kev Decision Model Server
# Open-source, self-hosted System 1 Decision Model (Qwen3.5 architecture)
# ==============================================================================
set -e

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
KEV_DIR="$DIR/tools/kev"
PORT="${KEV_PORT:-8009}"
MODEL_CHOICE="${1:-${KEV_MODEL:-0.8b}}"

# Resolve model slug
case "$MODEL_CHOICE" in
    "0.8b"|"0.8B"|"kev-0.8b")
        MODEL="jaredpalmer/kev-0.8b"
        ;;
    "4b"|"4B"|"kev-4b")
        MODEL="jaredpalmer/kev-4b"
        ;;
    "9b"|"9B"|"kev-9b")
        MODEL="jaredpalmer/kev-9b"
        ;;
    "27b"|"27B"|"kev-27b")
        MODEL="jaredpalmer/kev-27b"
        ;;
    *)
        MODEL="$MODEL_CHOICE"
        ;;
esac

echo "================================================================================"
echo "🎯 Launching Kev System 1 Decision Server"
echo "   Model:      $MODEL"
echo "   Port:       $PORT"
echo "   Endpoint:   http://127.0.0.1:$PORT/v1/systemone"
echo "   Directory:  $KEV_DIR"
echo "================================================================================"

if [ ! -d "$KEV_DIR" ]; then
    echo "[Kev] tools/kev not found. Cloning https://github.com/jaredpalmer/kev.git..."
    git clone https://github.com/jaredpalmer/kev.git "$KEV_DIR"
fi

cd "$KEV_DIR"

# Pre-flight disk space check
AVAIL_GB=$(df -BG "$DIR" | awk 'NR==2 {gsub("G","",$4); print $4}')
if [ -n "$AVAIL_GB" ] && [ "$AVAIL_GB" -lt 5 ]; then
    echo "⚠️  [Kev] Low root disk space detected: ${AVAIL_GB}GB available."
    echo "    First-time PyTorch wheel installation requires ~4-5GB free space."
    echo "    Tip: 'uv cache clean' or free up ~5GB if download fails with ENOSPC."
fi

# Check uv binary
UV_BIN="$(which uv || echo "$HOME/.local/bin/uv")"
if [ ! -x "$UV_BIN" ]; then
    echo "[Kev] Error: 'uv' package manager not found. Please install uv or run from your python env."
    exit 1
fi

echo "[Kev] Starting server via uv..."
exec "$UV_BIN" run --extra serve python -m kev.serve --run "$MODEL" --port "$PORT"
