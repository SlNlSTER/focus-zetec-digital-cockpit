"""Tests for 120s comprehensive synthetic CAN recording, missing/stale scenarios, log importers, and .gitattributes."""
from __future__ import annotations
from pathlib import Path
import sys
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fastapi.testclient import TestClient
from app.can.log_importer import load_can_log
from app.can.mapping_loader import load_mappings
from app.main import create_app, create_provider
from app.models import TelemetryFrame
from app.providers.can_replay import CanReplayTelemetryProvider

ROOT = Path(__file__).resolve().parents[2]
NOW = 1700000000000
ORIGIN = {"origin": "http://127.0.0.1:4173"}


def test_gitattributes_preserves_lf_for_vendor_mappings():
    content = (ROOT / ".gitattributes").read_text(encoding="utf-8")
    assert "backend/app/can/mappings/*.json text eol=lf" in content


def test_original_four_second_synthetic_recording_preserved():
    provider = CanReplayTelemetryProvider.from_file(ROOT / "recordings/focus-can-synthetic.json", loop=False)
    assert provider.duration == 4000
    assert provider.source_id == "synthetic-focus-can-bench"
    assert provider.sample(0, NOW).rpm == 1000


def test_comprehensive_120s_recording_exercises_all_verified_signals_without_unintended_staleness():
    mappings = load_mappings()
    verified_keys = {d.key for d in mappings.definitions if d.status == "software_verified"}
    provider = CanReplayTelemetryProvider.from_file(ROOT / "recordings/focus-can-comprehensive-120s.json", loop=False)

    assert provider.duration == 120000
    assert "synthetic" in provider.source_id.lower()
    assert provider.data_origin == "recorded"
    assert provider.malformed == 0

    seen_valid: set[str] = set()
    seen_nav: list[str] = []
    max_speed = 0.0
    min_rpm_running = 9999
    max_rpm = 0
    coolants: list[float] = []
    fuels: list[float] = []
    seen_turn_left = seen_turn_right = seen_high_beam = False
    seen_door_open = seen_boot_open = False
    seen_abs = seen_tcs = seen_mil = seen_airbag = seen_oil = False
    seen_cruise_states: set[str] = set()

    # Staleness thresholds matching src/telemetry/validator.ts
    fast_signals = ("rpm", "speedMph", "engineLoadPct", "throttlePositionPct", "ignitionStatus")
    medium_signals = ("coolantTempC", "fuelLevelPct", "rangeMiles", "controlModuleVoltageV", "cruiseControlStatus")
    slow_signals = ("outsideTempC", "barometricPressureKpa")

    for step in range(241):  # 0.0s .. 120.0s at 0.5s intervals
        now_ms = NOW + step * 500
        frame = provider.sample(0.0 if step == 0 else 0.5, now_ms)
        assert frame.dataOrigin == "recorded"
        assert frame.boostPsi is None
        assert frame.headlightStatus is None

        # Verify no populated signal becomes unintentionally stale once active
        for key in fast_signals:
            assert now_ms - frame.signalTimestamps[key] <= 1500, f"{key} went stale at step {step}"
        for key in medium_signals:
            assert now_ms - frame.signalTimestamps[key] <= 5000, f"{key} went stale at step {step}"
        for key in slow_signals:
            assert now_ms - frame.signalTimestamps[key] <= 10000, f"{key} went stale at step {step}"
        assert now_ms - frame.tripTimestamps["odometerMiles"] <= 10000
        for w_key in ("abs", "tractionControl", "turnLeft", "turnRight", "highBeam", "parkingBrake", "airbag", "oilPressure", "checkEngine"):
            assert now_ms - frame.warningTimestamps[w_key] <= 1500, f"warning {w_key} went stale at step {step}"
        for d_key in ("driver", "passenger", "rearLeft", "rearRight", "boot"):
            assert now_ms - frame.doorTimestamps[d_key] <= 5000, f"door {d_key} went stale at step {step}"

        if frame.speedMph is not None:
            max_speed = max(max_speed, frame.speedMph)
        if frame.rpm is not None:
            max_rpm = max(max_rpm, frame.rpm)
            if step >= 6:
                min_rpm_running = min(min_rpm_running, frame.rpm)
        if frame.coolantTempC is not None:
            coolants.append(frame.coolantTempC)
        if frame.fuelLevelPct is not None:
            fuels.append(frame.fuelLevelPct)
        if frame.cruiseControlStatus is not None:
            seen_cruise_states.add(frame.cruiseControlStatus)
        if frame.warnings:
            seen_turn_left = seen_turn_left or bool(frame.warnings.turnLeft)
            seen_turn_right = seen_turn_right or bool(frame.warnings.turnRight)
            seen_high_beam = seen_high_beam or bool(frame.warnings.highBeam)
            seen_abs = seen_abs or bool(frame.warnings.abs)
            seen_tcs = seen_tcs or bool(frame.warnings.tractionControl)
            seen_mil = seen_mil or bool(frame.warnings.checkEngine)
            seen_airbag = seen_airbag or bool(frame.warnings.airbag)
            seen_oil = seen_oil or bool(frame.warnings.oilPressure)
        if frame.doors:
            seen_door_open = seen_door_open or any(
                bool(v) for v in (frame.doors.driver, frame.doors.passenger, frame.doors.rearLeft, frame.doors.rearRight)
            )
            seen_boot_open = seen_boot_open or bool(frame.doors.boot)
        if frame.canDiagnostics:
            seen_nav.extend(e.action for e in frame.canDiagnostics.events)
            for entry in frame.canDiagnostics.entries:
                if entry.definitionStatus == "software_verified" and entry.validity == "valid":
                    seen_valid.add(entry.key)
                if entry.definitionStatus != "software_verified":
                    assert entry.value is None and entry.validity == "missing"

    assert provider.adapter.conflicts == 0
    assert seen_valid == verified_keys
    assert max_speed >= 58.0
    assert max_rpm >= 3000 and min_rpm_running <= 950
    assert min(coolants) <= 73.0 and max(coolants) >= 90.0
    assert max(fuels) > min(fuels)
    assert seen_turn_left and seen_turn_right and seen_high_beam
    assert seen_door_open and seen_boot_open
    assert seen_abs and seen_tcs and seen_mil and seen_airbag and seen_oil
    assert seen_cruise_states == {"off", "standby", "active"}
    assert seen_nav == ["down", "right", "ok"]


def test_deliberate_missing_and_invalid_scenario():
    provider = CanReplayTelemetryProvider.from_file(ROOT / "recordings/focus-can-missing-synthetic.json", loop=False)
    assert "synthetic" in provider.source_id.lower()
    first = provider.sample(0, NOW)
    assert first.rpm == 850 and first.speedMph == 0.0 and first.ignitionStatus == "on"
    assert first.fuelLevelPct is None and first.signalValidity["fuelLevelPct"] == "missing"
    assert first.outsideTempC is None and first.warnings is None

    at_1s = provider.sample(1.0, NOW + 1000)
    assert at_1s.headlightStatus is None
    assert at_1s.canDiagnostics is not None
    headlamp = next(e for e in at_1s.canDiagnostics.entries if e.name == "headlampSwitch")
    assert headlamp.definitionStatus == "unverified" and headlamp.value is None and headlamp.validity == "missing"

    at_3s = provider.sample(2.0, NOW + 3000)
    assert at_3s.coolantTempC is None and at_3s.signalValidity["coolantTempC"] == "invalid"


def test_deliberate_stale_scenario():
    provider = CanReplayTelemetryProvider.from_file(ROOT / "recordings/focus-can-stale-synthetic.json", loop=False)
    assert "synthetic" in provider.source_id.lower()
    provider.sample(0, NOW)
    at_2s = provider.sample(2.0, NOW + 2000)
    assert at_2s.rpm == 2100 and at_2s.speedMph == pytest.approx(42.0, abs=0.1)
    assert (NOW + 2000) - at_2s.signalTimestamps["rpm"] == 0

    at_5s = provider.sample(3.0, NOW + 5000)
    # RPM and speed stopped refreshing at 2000ms -> 3000ms old (> 1500ms stale threshold)
    assert (NOW + 5000) - at_5s.signalTimestamps["rpm"] == 3000
    assert (NOW + 5000) - at_5s.signalTimestamps["speedMph"] == 3000
    # Coolant, fuel, range and ignition keep refreshing cleanly
    assert (NOW + 5000) - at_5s.signalTimestamps["coolantTempC"] == 0
    assert (NOW + 5000) - at_5s.signalTimestamps["fuelLevelPct"] == 0
    assert (NOW + 5000) - at_5s.signalTimestamps["ignitionStatus"] == 0


def test_import_candump_log(tmp_path):
    log = tmp_path / "bench.log"
    log.write_text(
        "# synthetic candump sample\n"
        "(1700000000.000000) can0 090#0000CA00A1F40000\n"
        "(1700000000.500000) can1 1A8#0001000000000000\n"
        "(1700000000.600000) can9 090#0000000000000000\n"
        "corrupt line\n",
        encoding="utf-8",
    )
    provider = CanReplayTelemetryProvider.from_file(log, loop=False)
    f0 = provider.sample(0, NOW)
    assert f0.dataOrigin == "recorded" and f0.rpm == 1000
    assert f0.canDiagnostics is not None and f0.canDiagnostics.malformedRecords == 2
    f1 = provider.sample(0.5, NOW + 500)
    assert f1.warnings is not None and f1.warnings.highBeam is True


def test_import_vector_asc(tmp_path):
    asc = tmp_path / "bench.asc"
    asc.write_text(
        "date Wed Dec 02 20:00:00 2026\n"
        "base hex  timestamps absolute\n"
        "Begin Triggerblock Wed Dec 02 20:00:00 2026\n"
        "   0.000000 1  090             Rx   d 8 00 00 CA 00 A1 F4 00 00\n"
        "   0.500000 2  1A8             Rx   d 8 00 01 00 00 00 00 00 00\n"
        "End TriggerBlock\n",
        encoding="utf-8",
    )
    provider = CanReplayTelemetryProvider.from_file(asc, loop=False)
    assert provider.sample(0, NOW).rpm == 1000
    f1 = provider.sample(0.5, NOW + 500)
    assert f1.warnings is not None and f1.warnings.highBeam is True


def test_import_pcan_trc_v1_and_v2(tmp_path):
    trc_v1 = tmp_path / "v1.trc"
    trc_v1.write_text(
        ";$FILEVERSION=1.1\n"
        "   1)       0.0  Rx         0090  8  00 00 CA 00 A1 F4 00 00\n"
        "   2)     500.0  Rx         0090  8  00 00 CA 00 03 E8 00 00\n",
        encoding="utf-8",
    )
    p1 = CanReplayTelemetryProvider.from_file(trc_v1, loop=False)
    assert p1.sample(0, NOW).rpm == 1000
    assert p1.sample(0.5, NOW + 500).rpm == 2000

    trc_v2 = tmp_path / "v2.trc"
    trc_v2.write_text(
        ";$FILEVERSION=2.0\n"
        "     1     0.000 DT 1 0090 Rx 8 00 00 CA 00 A1 F4 00 00\n"
        "     2   500.000 DT 2 01A8 Rx 8 00 01 00 00 00 00 00 00\n",
        encoding="utf-8",
    )
    p2 = CanReplayTelemetryProvider.from_file(trc_v2, loop=False)
    assert p2.sample(0, NOW).rpm == 1000
    f2 = p2.sample(0.5, NOW + 500)
    assert f2.warnings is not None and f2.warnings.highBeam is True


def test_import_can_csv_formats_and_reject_non_can_csv(tmp_path):
    savvy = tmp_path / "savvy.csv"
    savvy.write_text(
        "Time Stamp,ID,Extended,Dir,Bus,LEN,D1,D2,D3,D4,D5,D6,D7,D8\n"
        "0.000,090,false,Rx,0,8,00,00,CA,00,A1,F4,00,00\n"
        "0.500,1A8,false,Rx,1,8,00,01,00,00,00,00,00,00\n",
        encoding="utf-8",
    )
    p = CanReplayTelemetryProvider.from_file(savvy, loop=False)
    assert p.sample(0, NOW).rpm == 1000
    assert p.sample(0.5, NOW + 500).warnings.highBeam is True

    generic = tmp_path / "generic.csv"
    generic.write_text(
        "timestamp_ms;network;id;data\n"
        "0;can0;0x90;00 00 CA 00 A1 F4 00 00\n",
        encoding="utf-8",
    )
    assert CanReplayTelemetryProvider.from_file(generic, loop=False).sample(0, NOW).rpm == 1000

    with pytest.raises(ValueError):
        load_can_log(ROOT / "recordings/focus-bench-synthetic.csv")


def test_websocket_streams_comprehensive_120s_recording():
    app = create_app(max_connections=1)
    url = "/ws/telemetry?provider=can-replay&recording=focus-can-comprehensive-120s.json&rate=2&loop=false"
    with TestClient(app) as client:
        with client.websocket_connect(url, headers=ORIGIN) as ws:
            frame = TelemetryFrame.model_validate(ws.receive_json())
            assert frame.dataOrigin == "recorded"
            assert frame.providerId == "recorded:can-replay:synthetic-focus-can-comprehensive-120s"
            assert frame.canDiagnostics is not None
            assert frame.canDiagnostics.durationMs == 120000
            assert frame.canDiagnostics.malformedRecords == 0
            assert frame.canDiagnostics.conflicts == 0


def test_factory_rejects_unsupported_extension_for_can_replay(tmp_path):
    with pytest.raises(ValueError):
        create_provider(recording="focus-bench-synthetic.csv", provider="can-replay")
    with pytest.raises(ValueError):
        create_provider(recording="nonexistent.log", provider="can-replay")