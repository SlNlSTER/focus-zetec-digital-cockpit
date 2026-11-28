#!/bin/sh
set -eu
# Wait for the frontend, not the backend: a failed backend must remain visibly disconnected.
until curl --silent --fail http://127.0.0.1:4173/ >/dev/null; do sleep 2; done
if command -v chromium >/dev/null 2>&1; then browser=chromium
else browser=chromium-browser
fi
exec "$browser" --kiosk '--app=http://127.0.0.1:4173/?source=websocket' \
  --user-data-dir="$HOME/.local/share/focus-cluster-chromium" \
  --window-size=1920,720 --window-position=0,0 --noerrdialogs --disable-infobars \
  --enable-gpu-rasterization --enable-zero-copy
