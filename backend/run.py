"""Local & Raspberry Pi 5 entrypoint for the read-only FastAPI telemetry server."""

from __future__ import annotations

import os
import uvicorn

if __name__ == "__main__":
    host = os.environ.get("TELEMETRY_HOST", "0.0.0.0")
    port = int(os.environ.get("TELEMETRY_PORT", "8765"))
    uvicorn.run("app.main:app", host=host, port=port, log_level="info")