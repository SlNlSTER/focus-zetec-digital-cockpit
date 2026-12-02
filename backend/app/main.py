"""Local-only, bounded, read-only simulated telemetry transport. No vehicle commands."""
from __future__ import annotations
import asyncio
import logging
import os
import time
from fastapi import FastAPI, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from app.models import DriveScenario, HealthResponse
from pathlib import Path
from typing import Literal
from app.providers import CanReplayTelemetryProvider
from app.providers import RecordedTelemetryProvider, SimulatedEcoBoostProvider, TelemetryProvider

logger = logging.getLogger("telemetry")
DEFAULT_ORIGINS = [f"http://{host}:{port}" for host in ("localhost", "127.0.0.1") for port in (8080, 5173, 4173)]
RECORDINGS_DIR = Path(__file__).resolve().parents[2] / "recordings"
ALLOWED_RECORDING_EXTENSIONS = {".csv", ".json"}
ALLOWED_CAN_RECORDING_EXTENSIONS = {".json", ".log", ".asc", ".trc", ".csv"}

def _resolve_recording_path(recording: str, *, allowed_extensions: set[str] | None = None) -> Path:
    if not recording or Path(recording).name != recording or "/" in recording or "\\" in recording or ".." in recording:
        raise ValueError(f"Invalid recording filename: {recording}")
    recordings_root = RECORDINGS_DIR.resolve()
    candidate = (recordings_root / recording).resolve()
    extensions = ALLOWED_RECORDING_EXTENSIONS if allowed_extensions is None else allowed_extensions
    if candidate.parent != recordings_root or candidate.suffix.lower() not in extensions:
        raise ValueError(f"Recording not permitted: {recording}")
    if not candidate.is_file():
        raise ValueError(f"Recording not found: {recording}")
    return candidate

def create_provider(
    scenario: DriveScenario = "city",
    recording: str | None = None,
    *,
    playback_rate: float = 1.0,
    loop: bool = True,
    provider: Literal["default", "can-replay"] = "default",
) -> TelemetryProvider:
    selected_provider = provider if provider != "default" else os.environ.get("TELEMETRY_PROVIDER", "default")
    if selected_provider not in ("default", "can-replay"):
        raise ValueError("Unknown offline provider")
    selected_recording = recording if recording is not None else os.environ.get("TELEMETRY_RECORDING")
    if selected_provider == "can-replay":
        if not selected_recording:
            raise ValueError("CAN replay requires an explicit offline recording")
        candidate = _resolve_recording_path(selected_recording.strip(), allowed_extensions=ALLOWED_CAN_RECORDING_EXTENSIONS)
        return CanReplayTelemetryProvider.from_file(candidate, loop=loop, playback_rate=playback_rate)
    if selected_recording:
        candidate = _resolve_recording_path(selected_recording.strip())
        return RecordedTelemetryProvider.from_file(candidate, loop=loop, playback_rate=playback_rate)
    return SimulatedEcoBoostProvider(scenario=scenario)

def create_app(*, allowed_origins: list[str] | None = None, max_connections: int = 4) -> FastAPI:
    if max_connections < 1:
        raise ValueError("max_connections must be positive")
    origins = DEFAULT_ORIGINS if allowed_origins is None else allowed_origins
    app = FastAPI(title="Focus Mk3.5 — Read-only Bench Telemetry", version="2.0.0")
    app.state.active_connections = 0
    app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["GET"], allow_headers=[])

    @app.get("/health", response_model=HealthResponse)
    async def health() -> HealthResponse:
        provider = create_provider()
        return HealthResponse(status="ok", providerId=provider.provider_id, dataOrigin=provider.data_origin)

    @app.websocket("/ws/telemetry")
    async def telemetry_websocket(websocket: WebSocket, scenario: DriveScenario = Query(default="city"),
                                  hz: int = Query(default=30, ge=1, le=60),
                                  recording: str | None = Query(default=None),
                                  rate: float = Query(default=1.0, ge=0.25, le=4.0),
                                  loop: bool = Query(default=True),
                                  provider: Literal["default", "can-replay"] = Query(default="default")) -> None:
        # CORS middleware does not secure WebSockets. Deny missing/null/foreign origins.
        if websocket.headers.get("origin") not in origins:
            await websocket.close(code=1008, reason="Origin not allowed")
            return
        if app.state.active_connections >= max_connections:
            await websocket.close(code=1013, reason="Connection limit reached")
            return
        # Atomic within a single event loop; run.py deliberately uses exactly one worker.
        app.state.active_connections += 1
        receiver: asyncio.Task | None = None
        sender: asyncio.Task | None = None
        try:
            await websocket.accept()
            if provider != "default" or recording is not None or os.environ.get("TELEMETRY_RECORDING") or os.environ.get("TELEMETRY_PROVIDER"):
                telemetry_provider = create_provider(scenario, recording, playback_rate=rate, loop=loop, provider=provider)
            else:
                telemetry_provider = create_provider(scenario)

            async def receive_only_disconnects() -> None:
                while True:
                    message = await websocket.receive()
                    if message["type"] == "websocket.disconnect":
                        return
                    # No inbound telemetry, commands, or heartbeats are defined. Reject ALL messages.
                    await websocket.close(code=1008, reason="Read-only endpoint rejects inbound messages")
                    return

            async def stream() -> None:
                last_perf = time.perf_counter()
                last_timestamp = 0
                last_sequence = -1
                while True:
                    now_perf = time.perf_counter()
                    now_ms = int(time.time() * 1000)
                    frame = telemetry_provider.sample(dt_sec=now_perf - last_perf, now_ms=now_ms)
                    last_perf = now_perf
                    if frame.sequence <= last_sequence or frame.timestamp < last_timestamp:
                        raise ValueError("Provider emitted duplicate or out-of-order frame")
                    last_sequence, last_timestamp = frame.sequence, frame.timestamp
                    await websocket.send_text(frame.model_dump_json())
                    await asyncio.sleep(1.0 / hz)

            receiver = asyncio.create_task(receive_only_disconnects())
            sender = asyncio.create_task(stream())
            done, _ = await asyncio.wait({receiver, sender}, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
        except (WebSocketDisconnect, ConnectionError, OSError):
            pass
        except Exception:
            logger.exception("Telemetry stream failed")
            try:
                await websocket.close(code=1011, reason="Telemetry provider unavailable")
            except (RuntimeError, WebSocketDisconnect, OSError):
                pass
        finally:
            for task in (receiver, sender):
                if task is not None and not task.done():
                    task.cancel()
            app.state.active_connections -= 1
            # Release the slot before any cancellable await (including ASGI shutdown).
            await asyncio.gather(*(task for task in (receiver, sender) if task is not None), return_exceptions=True)

    return app

app = create_app(
    allowed_origins=[origin.strip() for origin in os.environ.get("TELEMETRY_ALLOWED_ORIGINS", ",".join(DEFAULT_ORIGINS)).split(",") if origin.strip()],
    max_connections=int(os.environ.get("TELEMETRY_MAX_CONNECTIONS", "4")),
)
