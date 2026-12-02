"""Offline trip distance, average speed, and drive time from recorded speed and timestamps."""
from __future__ import annotations
import math

MAX_SPEED_GAP_MS = 1500.0


class OfflineTripCalculator:
    """Integrates valid recorded speed over recording timestamps; never fabricates fuel economy."""

    def __init__(self) -> None:
        self.reset()

    def reset(self) -> None:
        self.distance_miles: float = 0.0
        self.drive_time_ms: float = 0.0
        self.has_valid_sample: bool = False
        self._last_recording_ms: float | None = None
        self._last_speed_mph: float | None = None
        self._last_sample_timestamp: int | None = None

    def record_speed(
        self,
        recording_ms: float,
        speed_mph: float | None,
        sample_timestamp: int,
        *,
        ignition_status: str | None = None,
    ) -> None:
        if (
            speed_mph is None
            or isinstance(speed_mph, bool)
            or not math.isfinite(speed_mph)
            or speed_mph < 0
            or speed_mph > 160
        ):
            # Break integration across missing or invalid speed gaps.
            self._last_recording_ms = None
            self._last_speed_mph = None
            return

        if self._last_recording_ms is not None and self._last_speed_mph is not None:
            dt_ms = recording_ms - self._last_recording_ms
            if 0 < dt_ms <= MAX_SPEED_GAP_MS and ignition_status != "off":
                avg_segment_mph = (self._last_speed_mph + speed_mph) * 0.5
                self.distance_miles += avg_segment_mph * (dt_ms / 3_600_000.0)
                self.drive_time_ms += dt_ms

        self.has_valid_sample = True
        self._last_recording_ms = recording_ms
        self._last_speed_mph = speed_mph
        self._last_sample_timestamp = sample_timestamp

    def merge_into_frame_fields(self, fields: dict) -> list[str]:
        """Adds calculated trip distance, avg speed, and drive time without overwriting decoded fields."""
        if not self.has_valid_sample or self._last_sample_timestamp is None:
            return []

        trip = dict(fields.get("trip") or {})
        trip_ts = dict(fields.get("tripTimestamps") or {})
        trip_val = dict(fields.get("tripValidity") or {})
        calculated: list[str] = []

        drive_sec = int(round(self.drive_time_ms / 1000.0))
        avg_speed = (
            min(160, max(0, int(round(self.distance_miles / (self.drive_time_ms / 3_600_000.0)))))
            if self.drive_time_ms > 0
            else 0
        )
        derived = {
            "tripAMiles": round(self.distance_miles, 3),
            "tripBMiles": round(self.distance_miles, 3),
            "avgSpeedMph": avg_speed,
            "driveTimeSec": drive_sec,
        }
        for key, value in derived.items():
            if trip.get(key) is None and trip_val.get(key) != "invalid":
                trip[key] = value
                trip_ts[key] = self._last_sample_timestamp
                trip_val[key] = "valid"
                calculated.append(f"trip.{key}")

        if calculated:
            fields["trip"] = trip
            fields["tripTimestamps"] = trip_ts
            fields["tripValidity"] = trip_val
        return calculated