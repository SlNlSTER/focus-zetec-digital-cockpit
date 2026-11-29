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
from app.models import DoorStatus, TelemetryFrame, TripComputer, VehicleWarningMessage, WarningLights
from app.providers.recorded import RecordedTelemetryProvider, SignalMappingConfig, SignalMappingRule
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

def test_expanded_schema_fields_and_messages():
    frame = TelemetryFrame(
        **base(
            ignitionStatus="on",
            intakeMapKpa=142.5,
            barometricPressureKpa=101.3,
            engineLoadPct=62.0,
            throttlePositionPct=38.5,
            controlModuleVoltageV=14.25,
            headlightStatus="dipped",
            cruiseControlStatus="active",
            autoStartStopStatus="ready",
            warnings=WarningLights(airbag=True, brakeSystem=False, powerSteering=True, powertrainMalfunction=True, frontFog=True, rearFog=False),
            doors=DoorStatus(driver=True, passenger=False, rearLeft=False, rearRight=False, boot=None),
            messages=[
                VehicleWarningMessage(id="m1", code="IPC-DOOR", severity="warning", title="Driver Door Open", detail="Close door", active=True, timestamp=1700000000000)
            ],
        )
    )
    assert frame.ignitionStatus == "on"
    assert frame.intakeMapKpa == 142.5
    assert frame.doors is not None and frame.doors.driver is True and frame.doors.boot is None
    assert frame.doorValidity["boot"] == "missing"
    assert frame.warnings is not None and frame.warnings.airbag is True
    assert frame.messages is not None and len(frame.messages) == 1

def test_recorded_provider_csv_mapping_and_origin_enforcement():
    csv_text = (
        "t_sec,speed_kmh,map_bar,coolant_f,coolant_ts,ecu_mv,fog_f,boot\n"
        "2.0,100.0,1.40,194.0,1.0,14200,true,NA\n"
    )
    cfg = SignalMappingConfig(
        source_id="bench-csv",
        timestamp_column="t_sec",
        timestamp_format="relative_sec",
        rules=(
            SignalMappingRule("speedMph", "speed_kmh", "kmh"),
            SignalMappingRule("intakeMapKpa", "map_bar", "bar_to_kpa"),
            SignalMappingRule("coolantTempC", "coolant_f", "f_to_c", timestamp_column="coolant_ts"),
            SignalMappingRule("controlModuleVoltageV", "ecu_mv", "mv_to_v"),
            SignalMappingRule("warnings.frontFog", "fog_f", "raw"),
            SignalMappingRule("doors.boot", "boot", "raw"),
        ),
    )
    provider = RecordedTelemetryProvider.from_csv_text(csv_text, cfg)
    frame = provider.sample(1 / 30, 1700000005000)
    assert frame.dataOrigin == "recorded"
    assert frame.providerId == "recorded:bench-csv"
    assert frame.speedMph == pytest.approx(62.14, abs=0.05)
    assert frame.intakeMapKpa == pytest.approx(140.0, abs=0.1)
    assert frame.coolantTempC == pytest.approx(90.0, abs=0.1)
    assert frame.controlModuleVoltageV == pytest.approx(14.2, abs=0.01)
    assert frame.warnings is not None and frame.warnings.frontFog is True
    assert frame.doors is not None and frame.doors.boot is None
    assert frame.doorValidity["boot"] == "missing"
    assert frame.signalTimestamps["coolantTempC"] < frame.timestamp

def test_recorded_json_never_labels_as_vehicle_and_streams_over_ws():
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws/telemetry?recording=focus-fault-degradation.json&hz=60", headers=ORIGIN) as ws:
            frame = ws.receive_json()
            assert frame["dataOrigin"] == "recorded"
            assert frame["providerId"].startswith("recorded:")
            assert frame["warnings"]["airbag"] is True
            assert frame["doors"]["boot"] is True
            assert len(frame["messages"]) >= 1


def test_recorded_provider_forscan_semicolon_csv_and_relative_ms():
    forscan_csv = (
        "\ufefftime(ms);RPM(1/min);VSS(km/h);ECT(°C);MAP(kPa);ect_time(ms);\n"
        "0;820;0.0;88.5;;0;\n"
        "250;;48.2;89.0;132.4;100;\n"
    )
    cfg = SignalMappingConfig(
        source_id="forscan-log",
        timestamp_column="time(ms)",
        timestamp_format="relative_ms",
        missing_tokens=frozenset({"NA"}),
        rules=(
            SignalMappingRule("rpm", "RPM(1/min)", "raw"),
            SignalMappingRule("speedMph", "VSS(km/h)", "kmh"),
            SignalMappingRule("coolantTempC", "ECT(°C)", "raw", timestamp_column="ect_time(ms)"),
            SignalMappingRule("intakeMapKpa", "MAP(kPa)", "raw"),
        ),
    )
    provider = RecordedTelemetryProvider.from_csv_text(forscan_csv, cfg)
    first = provider.sample(1 / 30, 1700000010000)
    assert first.dataOrigin == "recorded"
    assert first.rpm == 820
    assert first.speedMph == 0.0
    assert first.intakeMapKpa is None
    assert first.signalValidity["intakeMapKpa"] == "missing"

    second = provider.sample(1 / 30, 1700000010250)
    assert second.rpm is None
    assert second.signalValidity["rpm"] == "missing"
    assert second.speedMph == pytest.approx(29.95, abs=0.05)
    assert second.intakeMapKpa == pytest.approx(132.4, abs=0.1)
    assert second.signalTimestamps["coolantTempC"] == second.timestamp - 150


def test_recorded_provider_respects_relative_ms_duration_at_1x_and_2x():
    rows = [{"time(ms)": str(i * 30), "RPM(1/min)": str(850 + i)} for i in range(2872)]
    cfg = SignalMappingConfig(
        source_id="forscan-86s",
        timestamp_column="time(ms)",
        timestamp_format="relative_ms",
        rules=(SignalMappingRule("rpm", "RPM(1/min)", "raw"),),
    )

    p1x = RecordedTelemetryProvider(rows, cfg, loop=False, playback_rate=1.0)
    f_start = p1x.sample(0.0, 1700000000000)
    f_mid = p1x.sample(43.0, 1700000043000)
    f_end = p1x.sample(44.0, 1700000087000)
    assert f_start.rpm == 850
    assert 2250 <= (f_mid.rpm or 0) <= 2320
    assert f_end.rpm == 850 + 2871

    p2x = RecordedTelemetryProvider(rows, cfg, loop=False, playback_rate=2.0)
    p2x.sample(0.0, 1700000000000)
    f_2x_end = p2x.sample(43.1, 1700000043100)
    assert f_2x_end.rpm == 850 + 2871


def test_synthetic_bench_csv_auto_maps_preserves_timing_zeros_and_missing():
    recording_path = BACKEND_ROOT.parent / "recordings" / "focus-bench-synthetic.csv"
    assert recording_path.is_file()

    p1x = RecordedTelemetryProvider.from_file(recording_path, loop=False, playback_rate=1.0)
    assert p1x.data_origin == "recorded"
    assert p1x.provider_id == "recorded:focus-bench-synthetic"

    f0 = p1x.sample(0.0, 1700000000000)
    assert f0.dataOrigin == "recorded"
    assert f0.rpm == 820
    assert f0.speedMph == 0.0
    assert f0.signalValidity["speedMph"] == "valid"
    assert f0.rangeMiles is None
    assert f0.signalValidity["rangeMiles"] == "missing"

    # t = 500ms -> RPM=2240, MAP is empty cell -> must stay None / missing
    f500 = p1x.sample(0.5, 1700000000500)
    assert f500.rpm == 2240
    assert f500.intakeMapKpa is None
    assert f500.signalValidity["intakeMapKpa"] == "missing"

    # t = 1000ms -> RPM=3950, FLI is "NA" -> must stay None / missing
    f1000 = p1x.sample(0.5, 1700000001000)
    assert f1000.rpm == 3950
    assert f1000.fuelLevelPct is None
    assert f1000.signalValidity["fuelLevelPct"] == "missing"

    # 2x speed reaches t = 1000ms row in 500ms wall time
    p2x = RecordedTelemetryProvider.from_file(recording_path, loop=False, playback_rate=2.0)
    p2x.sample(0.0, 1700000000000)
    f2x = p2x.sample(0.5, 1700000000500)
    assert f2x.rpm == 3950

    # 0.5x speed reaches t = 500ms row in 1000ms wall time
    p05x = RecordedTelemetryProvider.from_file(recording_path, loop=False, playback_rate=0.5)
    p05x.sample(0.0, 1700000000000)
    f05x = p05x.sample(1.0, 1700000001000)
    assert f05x.rpm == 2240
    assert f05x.intakeMapKpa is None

    # Looping wraps back to start after recording duration + tail step
    p_loop = RecordedTelemetryProvider.from_file(recording_path, loop=True, playback_rate=1.0)
    p_loop.sample(0.0, 1700000000000)
    f_peak = p_loop.sample(1.0, 1700000001000)
    assert f_peak.rpm == 3950
    f_wrapped = p_loop.sample(3.15, 1700000004150)
    assert f_wrapped.rpm == 820


@pytest.mark.parametrize("filename", ["focus-bench-synthetic.csv", "focus-motorway-metric.csv"])
def test_csv_recordings_stream_over_websocket_with_recorded_origin(filename):
    local = create_app()
    with TestClient(local) as client:
        with client.websocket_connect(f"/ws/telemetry?recording={filename}&hz=60", headers=ORIGIN) as ws:
            frame = ws.receive_json()
            assert frame["dataOrigin"] == "recorded"
            assert frame["providerId"] == f"recorded:{Path(filename).stem}"
            assert frame["sequence"] == 1
            assert frame["rpm"] is not None
            assert frame["speedMph"] is not None
    assert local.state.active_connections == 0


def test_recorded_stream_disconnect_reconnect_and_slot_recovery():
    local = create_app(max_connections=1)
    with TestClient(local) as client:
        for _ in range(3):
            with client.websocket_connect(
                "/ws/telemetry?recording=focus-bench-synthetic.csv&hz=60&rate=2.0", headers=ORIGIN
            ) as ws:
                first, second = ws.receive_json(), ws.receive_json()
                assert first["sequence"] == 1
                assert second["sequence"] == 2
                assert first["dataOrigin"] == "recorded"
                assert second["dataOrigin"] == "recorded"
                assert first["providerId"] == "recorded:focus-bench-synthetic"
                assert first["speedMph"] == 0.0
                assert first["signalValidity"]["speedMph"] == "valid"
                assert first["rangeMiles"] is None
                assert first["signalValidity"]["rangeMiles"] == "missing"
        # Simulated stream remains explicitly labelled simulated
        with client.websocket_connect("/ws/telemetry?scenario=city&hz=60", headers=ORIGIN) as sim_ws:
            sim_frame = sim_ws.receive_json()
            assert sim_frame["dataOrigin"] == "simulated"
    assert local.state.active_connections == 0


def test_env_default_recording_updates_health_and_stream(monkeypatch):
    monkeypatch.setenv("TELEMETRY_RECORDING", "focus-bench-synthetic.csv")
    local = create_app()
    with TestClient(local) as client:
        health = client.get("/health").json()
        assert health["dataOrigin"] == "recorded"
        assert health["providerId"] == "recorded:focus-bench-synthetic"
        with client.websocket_connect("/ws/telemetry?hz=60", headers=ORIGIN) as ws:
            frame = ws.receive_json()
            assert frame["dataOrigin"] == "recorded"
            assert frame["providerId"] == "recorded:focus-bench-synthetic"
    assert local.state.active_connections == 0


@pytest.mark.parametrize("bad_name", ["../backend/run.py", "..\\backend\\run.py", "missing-file.csv", "focus.txt"])
def test_recording_path_traversal_and_unknown_files_rejected(bad_name):
    local = create_app(max_connections=1)
    with TestClient(local) as client:
        with client.websocket_connect(f"/ws/telemetry?recording={bad_name}", headers=ORIGIN) as ws:
            with pytest.raises(WebSocketDisconnect) as error:
                ws.receive_json()
            assert error.value.code == 1011
    assert local.state.active_connections == 0


def test_recorded_csv_corrupt_numeric_cell_marked_invalid_without_inventing_zero():
    csv_text = "time(ms);RPM(1/min);VSS(km/h)\n0;ERR;0.0\n"
    provider = RecordedTelemetryProvider.from_csv_text(csv_text)
    frame = provider.sample(0.0, 1700000000000)
    assert frame.rpm is None
    assert frame.signalValidity["rpm"] == "invalid"
    assert frame.speedMph == 0.0
    assert frame.signalValidity["speedMph"] == "valid"
