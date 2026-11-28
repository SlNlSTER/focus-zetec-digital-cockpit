"""Local Raspberry Pi entrypoint; intentionally not deployed to Lovable hosting."""
from __future__ import annotations
import os
import uvicorn

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765

def main() -> None:
    uvicorn.run("app.main:app", host=os.environ.get("TELEMETRY_HOST", DEFAULT_HOST),
                port=int(os.environ.get("TELEMETRY_PORT", str(DEFAULT_PORT))),
                workers=1, log_level="info", ws_max_size=4096, ws_max_queue=4,
                ws_ping_interval=20, ws_ping_timeout=20, timeout_graceful_shutdown=5)

if __name__ == "__main__":
    main()
