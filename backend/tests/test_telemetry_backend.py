"""Unit and WebSocket integration tests for the read-only FastAPI telemetry backend."""

from __future__ import annotations

import sys
from pathlib import Path
from fastapi.testclient import TestClient

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.main import app  # noqa: E402
from app.providers.simulated import SimulatedEcoBoostProvider  # noqa: E402


def test_health_reports_simulated_readonly_provider() -> None:
    client = TestClient(app)
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["dataOrigin"] == "simulated"
    assert body["readOnly"] is True
    assert body["websocketPath"] == "/ws/telemetry"


def test_simulated_provider_bounds_and_label() -> None:
    provider = SimulatedEcoBoostProvider(scenario="motorway")
    frame = provider.sample(dt_sec=1 / 30, now_ms=1_700_000_000_000)
    assert frame.dataOrigin == "simulated"
    assert frame.providerId == "simulated-focus-mk35-ecoboost"
    assert 0.0 <= frame.speedMph <= 160.0
    assert 0 <= frame.rpm <= 8000
    assert -15.0 <= frame.boostPsi <= 25.0
    assert frame.gear == "6"


def test_websocket_streams_valid_simulated_telemetry_frames() -> None:
    client = TestClient(app)
    with client.websocket_connect("/ws/telemetry?scenario=spirited&hz=60") as ws:
        first = ws.receive_json()
        second = ws.receive_json()

    assert first["dataOrigin"] == "simulated"
    assert first["sequence"] == 1
    assert second["sequence"] == 2
    assert "speedMph" in first
    assert "rpm" in first
    assert "boostPsi" in first
    assert "coolantTempC" in first
    assert "fuelLevelPct" in first
    assert "rangeMiles" in first
    assert "outsideTempC" in first
    assert "gear" in first
    assert "warnings" in first
    assert "trip" in first