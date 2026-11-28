"""FastAPI read-only telemetry WebSocket server for local bench testing and Raspberry Pi 5.

Endpoint:
    ws://localhost:8765/ws/telemetry

Strictly read-only: streams simulated telemetry frames (`dataOrigin="simulated"`)
and does not implement vehicle control commands or direct vehicle communication.
"""

from __future__ import annotations

import asyncio
import time
from typing import cast
from fastapi import FastAPI, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from app.models import DriveScenario, HealthResponse
from app.providers import SimulatedEcoBoostProvider, TelemetryProvider

VALID_SCENARIOS: set[str] = {"idle", "city", "motorway", "spirited", "coldStart"}


def create_provider(scenario: DriveScenario = "city") -> TelemetryProvider:
    """Factory for the active telemetry provider.

    Returns the simulated provider for bench testing. A future hardware CAN/OBD-II
    provider can be swapped in here while preserving the same read-only interface.
    """
    return SimulatedEcoBoostProvider(scenario=scenario)


app = FastAPI(
    title="Focus Mk3.5 Digital Instrument Cluster — Telemetry Backend",
    version="1.0.0",
    description=(
        "Offline, read-only simulated telemetry WebSocket server for the 2017 Ford Focus "
        "Mk3.5 Zetec 1.0 EcoBoost digital instrument cluster prototype."
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:8080",
        "http://127.0.0.1:8080",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
    allow_methods=["GET"],
    allow_headers=["*"],
)


@app.get("/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    provider = create_provider()
    return HealthResponse(
        status="ok",
        providerId=provider.provider_id,
        dataOrigin=provider.data_origin,
        readOnly=True,
        websocketPath="/ws/telemetry",
    )


@app.websocket("/ws/telemetry")
async def telemetry_websocket(
    websocket: WebSocket,
    scenario: str = Query(default="city"),
    hz: int = Query(default=30, ge=1, le=60),
) -> None:
    """Stream read-only JSON telemetry frames over ws://localhost:8765/ws/telemetry."""
    await websocket.accept()
    selected: DriveScenario = cast(
        DriveScenario, scenario if scenario in VALID_SCENARIOS else "city"
    )
    provider = create_provider(scenario=selected)
    interval = 1.0 / float(hz)
    last_perf = time.perf_counter()

    try:
        while True:
            now_perf = time.perf_counter()
            dt_sec = now_perf - last_perf
            last_perf = now_perf

            frame = provider.sample(dt_sec=dt_sec, now_ms=int(time.time() * 1000))
            await websocket.send_text(frame.model_dump_json())
            await asyncio.sleep(interval)
    except WebSocketDisconnect:
        return