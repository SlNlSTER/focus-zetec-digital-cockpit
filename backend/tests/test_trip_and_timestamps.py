"""Tests for missing-measurement timestamp behaviour and offline calculated trip counters."""
from __future__ import annotations
from pathlib import Path
import pytest
from pydantic import ValidationError
from app.models import TelemetryFrame
from app.providers.can_replay import CanReplayTelemetryProvider
from app.providers.recorded import RecordedTelemetryProvider
from app.providers.trip_calculator import OfflineTripCalculator

ROOT = Path(__file__).resolve().parents[2]
NOW = 1_760_000_000_000


def _speed_record(ts_ms: int, kph: float) -> dict:
    raw = int(round(kph * 100))
    b6 = (raw >> 8) & 0xFF
    b7 = raw & 0xFF
    return {"timestampMs": ts_ms, "network": "can0", "id": "0x130", "data": [0, 0, 0, 0, 0, 0, b6, b7]}


def test_missing_measurements_never_receive_refreshed_timestamps():
    frame = TelemetryFrame(
        timestamp=NOW,
        sequence=1,
        dataOrigin="recorded",
        providerId="recorded:can-replay:test",
        rpm=1500,
    )
    assert frame.signalTimestamps["rpm"] == NOW
    assert "speedMph" not in frame.signalTimestamps
    assert frame.signalValidity["speedMph"] == "missing"
    assert "battery" not in frame.warningTimestamps
    assert frame.warningValidity["battery"] == "missing"
    assert "driver" not in frame.doorTimestamps
    assert "avgMpg" not in frame.tripTimestamps

    # Explicit future timestamp on a missing signal must still be rejected.
    with pytest.raises(ValidationError):
        TelemetryFrame(
            timestamp=NOW,
            sequence=2,
            dataOrigin="recorded",
            providerId="recorded:can-replay:test",
            signalTimestamps={"speedMph": NOW + 1},
        )


def test_can_replay_missing_signals_have_no_timestamps_across_frames():
    provider = CanReplayTelemetryProvider.from_file(ROOT / "recordings/focus-can-missing-synthetic.json", loop=False)
    f1 = provider.sample(0.0, NOW)
    f2 = provider.sample(0.5, NOW + 500)
    for frame in (f1, f2):
        assert frame.signalValidity["fuelLevelPct"] == "missing"
        assert "fuelLevelPct" not in frame.signalTimestamps
        assert frame.warningValidity["battery"] == "missing"
        assert "battery" not in frame.warningTimestamps
        assert frame.warnings is None or frame.warnings.battery is None
        assert frame.trip is None or frame.trip.avgMpg is None
        assert "avgMpg" not in frame.tripTimestamps

    # A recording with no valid speed signal must leave calculated trip fields missing (never fabricated).
    rpm_only = CanReplayTelemetryProvider(
        [{"timestampMs": 0, "network": "can0", "id": "0x90", "data": "00 00 CA 00 A1 F4 00 00"}],
        source_id="rpm-only",
        loop=False,
    )
    no_speed = rpm_only.sample(0.0, NOW)
    assert no_speed.trip is None or no_speed.trip.tripAMiles is None
    assert "tripAMiles" not in no_speed.tripTimestamps
    assert no_speed.calculatedSignals is None


def test_recorded_csv_missing_cells_do_not_receive_timestamps():
    provider = RecordedTelemetryProvider.from_file(ROOT / "recordings/focus-bench-synthetic.csv", loop=False)
    f0 = provider.sample(0.0, NOW)
    assert f0.signalValidity["rangeMiles"] == "missing"
    assert "rangeMiles" not in f0.signalTimestamps
    f500 = provider.sample(0.5, NOW + 500)
    assert f500.signalValidity["intakeMapKpa"] == "missing"
    assert "intakeMapKpa" not in f500.signalTimestamps


def test_trip_calculator_handles_speed_rate_pauses_gaps_and_restarts():
    # 60 seconds at constant 96.56064 km/h (~60.0 mph) at 500ms intervals -> 1.000 mi, 60s, 60 mph.
    rows = [_speed_record(i * 500, 96.56064) for i in range(121)]

    results = {}
    for rate in (0.5, 1.0, 2.0):
        p = CanReplayTelemetryProvider(rows, source_id="trip-rate", loop=False, playback_rate=rate)
        t = NOW
        frame = p.sample(0.0, t)
        wall_steps = int(round(60.0 / rate / 0.25))
        for _ in range(wall_steps):
            t += 250
            frame = p.sample(0.25, t)
        results[rate] = frame

    for rate, frame in results.items():
        assert frame.trip is not None, f"rate={rate}"
        assert frame.trip.tripAMiles == pytest.approx(1.0, abs=0.01)
        assert frame.trip.tripBMiles == pytest.approx(1.0, abs=0.01)
        assert frame.trip.driveTimeSec == 60
        assert frame.trip.avgSpeedMph == 60
        assert frame.trip.avgMpg is None
        assert frame.trip.instantMpg is None
        assert frame.calculatedSignals == [
            "trip.tripAMiles",
            "trip.tripBMiles",
            "trip.avgSpeedMph",
            "trip.driveTimeSec",
        ]

    # Pause (dt_sec == 0) must not advance distance or drive time.
    p_pause = CanReplayTelemetryProvider(rows, source_id="trip-pause", loop=False, playback_rate=1.0)
    p_pause.sample(0.0, NOW)
    before = p_pause.sample(10.0, NOW + 10_000)
    paused = p_pause.sample(0.0, NOW + 15_000)
    assert paused.trip is not None and before.trip is not None
    assert paused.trip.tripAMiles == before.trip.tripAMiles
    assert paused.trip.driveTimeSec == before.trip.driveTimeSec

    # Missing speed gap > 1500ms must not integrate across the gap.
    calc = OfflineTripCalculator()
    calc.record_speed(0.0, 60.0, NOW)
    calc.record_speed(1000.0, 60.0, NOW + 1000)  # +1s at 60 mph
    calc.record_speed(5000.0, 60.0, NOW + 5000)  # 4s gap > 1500ms -> ignored
    calc.record_speed(6000.0, 60.0, NOW + 6000)  # +1s at 60 mph
    assert calc.drive_time_ms == pytest.approx(2000.0)
    assert calc.distance_miles == pytest.approx(60.0 * (2.0 / 3600.0), abs=1e-6)


def test_trip_calculator_resets_on_loop_and_preserves_stale_timestamp():
    rows = [_speed_record(i * 500, 96.56064) for i in range(5)]  # 2.0s recording
    p = CanReplayTelemetryProvider(rows, source_id="trip-loop", loop=True, playback_rate=1.0)
    p.sample(0.0, NOW)
    end_first = p.sample(2.0, NOW + 2000)
    assert end_first.trip is not None and end_first.trip.tripAMiles is not None and end_first.trip.tripAMiles > 0.03
    wrapped = p.sample(1.0, NOW + 3000)
    assert wrapped.trip is not None and wrapped.trip.tripAMiles is not None
    assert wrapped.trip.tripAMiles < end_first.trip.tripAMiles

    # Stale recording: after speed stops at 2s, trip timestamp must stay pinned at 2s (not refreshed at 5s).
    p_stale = CanReplayTelemetryProvider.from_file(ROOT / "recordings/focus-can-stale-synthetic.json", loop=False)
    p_stale.sample(0.0, NOW)
    at_2s = p_stale.sample(2.0, NOW + 2000)
    at_5s = p_stale.sample(3.0, NOW + 5000)
    assert at_2s.trip is not None and at_5s.trip is not None
    assert at_5s.trip.tripAMiles == at_2s.trip.tripAMiles
    assert at_5s.tripTimestamps["tripAMiles"] == at_2s.tripTimestamps["tripAMiles"]
    assert (NOW + 5000) - at_5s.tripTimestamps["tripAMiles"] == 3000


def test_comprehensive_120s_calculates_trip_and_keeps_fuel_economy_missing():
    p = CanReplayTelemetryProvider.from_file(ROOT / "recordings/focus-can-comprehensive-120s.json", loop=False)
    t = NOW
    frame = p.sample(0.0, t)
    for _ in range(240):
        t += 500
        frame = p.sample(0.5, t)
    assert frame.trip is not None
    assert frame.trip.odometerMiles is not None
    assert frame.trip.tripAMiles is not None and frame.trip.tripAMiles > 0.5
    assert frame.trip.tripBMiles == frame.trip.tripAMiles
    assert frame.trip.driveTimeSec is not None and 115 <= frame.trip.driveTimeSec <= 121
    assert frame.trip.avgSpeedMph is not None and 20 <= frame.trip.avgSpeedMph <= 60
    # Fuel economy must never be fabricated without reliable fuel consumption data.
    assert frame.trip.avgMpg is None
    assert frame.trip.instantMpg is None
    assert "avgMpg" not in frame.tripTimestamps
    assert "instantMpg" not in frame.tripTimestamps
    # Decoded odometer is NOT listed as calculated; calculated trip fields are.
    assert frame.calculatedSignals is not None
    assert "trip.odometerMiles" not in frame.calculatedSignals
    assert "trip.tripAMiles" in frame.calculatedSignals