"""Model, security, disconnect, provider-failure and recovery tests."""
import sys
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from pydantic import ValidationError

BACKEND_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_ROOT))
from app.main import app, create_app
from app.models import TelemetryFrame, WarningLights, TripComputer
from app.providers.simulated import SimulatedEcoBoostProvider
from run import DEFAULT_HOST, DEFAULT_PORT

ORIGIN = {"origin": "http://127.0.0.1:4173"}

def base(**overrides):
    return dict(timestamp=1700000000000, sequence=1, dataOrigin="vehicle", providerId="test", **overrides)

def test_loopback_defaults():
    assert DEFAULT_HOST == "127.0.0.1"
    assert DEFAULT_PORT == 8765

def test_health():
    with TestClient(app) as client:
        body = client.get("/health").json()
        assert body["dataOrigin"] == "simulated"
        assert body["readOnly"] is True

def test_missing_measurements_are_null_not_defaults():
    frame = TelemetryFrame(**base())
    assert frame.speedMph is None
    assert frame.trip is None
    assert frame.warnings is None
    assert frame.signalValidity["rpm"] == "missing"
    assert TripComputer().odometerMiles is None
    assert TripComputer().avgMpg is None
    assert WarningLights().oilPressure is None

def test_individual_metadata_roundtrip():
    frame = TelemetryFrame(**base(speedMph=0.0, rpm=None, warnings=WarningLights(abs=False, checkEngine=True),
        signalTimestamps={"speedMph": 1699999999000}, signalValidity={"speedMph": "invalid"}))
    wire = frame.model_dump_json()
    decoded = TelemetryFrame.model_validate_json(wire)
    assert decoded.signalTimestamps["speedMph"] == 1699999999000
    assert decoded.signalValidity["speedMph"] == "invalid"
    assert decoded.warningValidity["abs"] == "valid"
    assert decoded.warningValidity["oilPressure"] == "missing"

@pytest.mark.parametrize("value", ["false", "true", 0, 1, [], {}])
def test_warning_runtime_validation(value):
    with pytest.raises(ValidationError):
        WarningLights(abs=value)

@pytest.mark.parametrize("overrides", [dict(speedMph=float("nan")), dict(speedMph=161.0), dict(rpm="900"),
    dict(signalTimestamps={"rpm": 1700000000001}), dict(signalValidity={"rpm": "valid"}),
    dict(signalValidity={"rpm": "nonsense"}), dict(gear="X9")])
def test_invalid_signals_or_metadata_rejected(overrides):
    with pytest.raises(ValidationError):
        TelemetryFrame(**base(**overrides))

def test_simulator_samples_explicit_inactive_warnings_and_sequence():
    provider = SimulatedEcoBoostProvider("motorway")
    frame = provider.sample(1 / 30, 1700000000000)
    assert frame.speedMph is not None and 0 <= frame.speedMph <= 160
    assert frame.rpm is not None and 0 <= frame.rpm <= 8000
    assert frame.warnings is not None and frame.warnings.checkEngine is False
    assert frame.dataOrigin == "simulated"
    assert frame.signalTimestamps["speedMph"] == frame.timestamp
    assert frame.sequence == 1

@pytest.mark.parametrize("headers", [{}, {"origin": "null"}, {"origin": "https://evil.example"}, {"origin": "http://127.0.0.1:4173.evil.example"}])
def test_rejects_missing_or_foreign_origins(headers):
    with TestClient(create_app()) as client:
        with pytest.raises(WebSocketDisconnect) as error:
            with client.websocket_connect("/ws/telemetry", headers=headers):
                pass
        assert error.value.code == 1008

def test_concurrent_limit_and_disconnect_slot_recovery():
    local = create_app(max_connections=1)
    with TestClient(local) as client:
        with client.websocket_connect("/ws/telemetry", headers=ORIGIN) as ws:
            assert ws.receive_json()["sequence"] == 1
            with pytest.raises(WebSocketDisconnect) as error:
                with client.websocket_connect("/ws/telemetry", headers=ORIGIN):
                    pass
            assert error.value.code == 1013
        with client.websocket_connect("/ws/telemetry", headers=ORIGIN) as recovered:
            assert recovered.receive_json()["sequence"] == 1
    assert local.state.active_connections == 0

@pytest.mark.parametrize("message", ["{bad-json", '{"command":"accelerate"}'])
def test_rejects_all_inbound_messages(message):
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws/telemetry", headers=ORIGIN) as ws:
            ws.receive_json()
            ws.send_text(message)
            with pytest.raises(WebSocketDisconnect) as error:
                # There can be one already queued telemetry frame before the close.
                for _ in range(10):
                    ws.receive_json()
            assert error.value.code == 1008

def test_stream_disconnection_reconnection():
    local = create_app()
    with TestClient(local) as client:
        for _ in range(3):
            with client.websocket_connect("/ws/telemetry?scenario=spirited&hz=60", headers=ORIGIN) as ws:
                first, second = ws.receive_json(), ws.receive_json()
                assert first["sequence"] == 1 and second["sequence"] == 2
                assert first["dataOrigin"] == "simulated"
                assert first["warningValidity"]["checkEngine"] == "valid"
    assert local.state.active_connections == 0

def test_provider_crash_closes_stream_and_releases_slot(monkeypatch):
    import app.main as module
    original = module.create_provider
    class Broken:
        def sample(self, **kwargs):
            raise RuntimeError("bench provider crashed")
    local = create_app(max_connections=1)
    with TestClient(local) as client:
        monkeypatch.setattr(module, "create_provider", lambda scenario="city": Broken())
        with client.websocket_connect("/ws/telemetry", headers=ORIGIN) as ws:
            with pytest.raises(WebSocketDisconnect) as error:
                ws.receive_json()
            assert error.value.code == 1011
        monkeypatch.setattr(module, "create_provider", original)
        with client.websocket_connect("/ws/telemetry", headers=ORIGIN) as ws:
            assert ws.receive_json()["sequence"] == 1
    assert local.state.active_connections == 0

@pytest.mark.parametrize("kind", ["duplicate", "older"])
def test_provider_invalid_order_closes_stream(monkeypatch, kind):
    import app.main as module
    class BadOrdering:
        def __init__(self): self.count = 0
        def sample(self, **kwargs):
            self.count += 1
            return TelemetryFrame(timestamp=1000 if self.count == 1 or kind == "duplicate" else 999,
                sequence=1 if kind == "duplicate" else self.count, dataOrigin="simulated", providerId="ordering-test")
    monkeypatch.setattr(module, "create_provider", lambda scenario="city": BadOrdering())
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws/telemetry", headers=ORIGIN) as ws:
            assert ws.receive_json()["sequence"] == 1
            with pytest.raises(WebSocketDisconnect) as error: ws.receive_json()
            assert error.value.code == 1011
