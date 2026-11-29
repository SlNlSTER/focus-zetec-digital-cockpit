"""Read-only recorded telemetry provider for offline CSV and JSON logs.

Always emits `dataOrigin="recorded"` and never labels recorded logs as live vehicle data.
Supports signal mapping configuration with unit conversion, independent per-signal
timestamps, missing-value token handling, and explicit source identification.
"""

from __future__ import annotations

import csv
import io
import json
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

from app.models import (
    DataOrigin,
    DoorStatus,
    SignalKey,
    TelemetryFrame,
    TripComputer,
    VehicleWarningMessage,
    WarningLights,
)
from .base import TelemetryProvider

DEFAULT_MISSING_TOKENS = frozenset({"", "null", "NULL", "None", "NA", "N/A", "NaN", "nan", "-"})
TimestampFormat = Literal["epoch_ms", "epoch_sec", "relative_ms", "relative_sec", "iso8601"]


@dataclass(frozen=True)
class SignalMappingRule:
    target: str
    column: str
    unit: str = "raw"
    timestamp_column: str | None = None
    scale: float = 1.0
    offset: float = 0.0


@dataclass(frozen=True)
class SignalMappingConfig:
    source_id: str = "recorded-file"
    timestamp_column: str = "timestamp"
    timestamp_format: TimestampFormat = "epoch_ms"
    missing_tokens: frozenset[str] = field(default_factory=lambda: DEFAULT_MISSING_TOKENS)
    rules: tuple[SignalMappingRule, ...] = ()


def convert_unit(value: float, unit: str) -> float:
    if unit == "kmh":
        return value * 0.621371
    if unit == "bar_to_kpa":
        return value * 100.0
    if unit == "psi_to_kpa":
        return value * 6.89476
    if unit == "kpa_to_psi":
        return value / 6.89476
    if unit == "bar_to_psi":
        return value * 14.5038
    if unit == "f_to_c":
        return (value - 32.0) * (5.0 / 9.0)
    if unit == "km_to_mi":
        return value * 0.621371
    if unit == "mv_to_v":
        return value / 1000.0
    if unit == "ratio_to_pct":
        return value * 100.0
    if unit == "mpg_us_to_uk":
        return value * 1.20095
    if unit == "l_per_100km_to_mpg_uk":
        return 282.481 / value if value > 0 else 0.0
    return value


def _lookup_path(row: dict[str, Any], path: str) -> Any:
    if path in row:
        return row[path]
    current: Any = row
    for part in path.split("."):
        if isinstance(current, dict) and part in current:
            current = current[part]
        else:
            return None
    return current


def _detect_csv_delimiter(text: str) -> str:
    lines = [line for line in text.splitlines() if line.strip()][:6]
    if not lines:
        return ","
    header = lines[0]
    semi_header = header.count(";")
    comma_header = header.count(",")
    if semi_header > comma_header and semi_header > 0:
        return ";"
    if comma_header > semi_header and comma_header > 0:
        return ","
    total_semi = sum(line.count(";") for line in lines)
    total_comma = sum(line.count(",") for line in lines)
    return ";" if total_semi > total_comma else ","


def _parse_float(raw: Any) -> float:
    if isinstance(raw, str):
        trimmed = raw.strip()
        if "," in trimmed and "." not in trimmed:
            candidate = trimmed.replace(",", ".", 1)
            try:
                return float(candidate)
            except ValueError:
                pass
        return float(trimmed)
    return float(raw)


def _parse_timestamp_ms(raw: Any, fmt: TimestampFormat, base_ms: int) -> int | None:
    if raw is None or (isinstance(raw, str) and raw.strip() == ""):
        return None
    if fmt == "iso8601":
        if isinstance(raw, str):
            dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            return int(dt.timestamp() * 1000)
        return None
    try:
        num = _parse_float(raw)
    except (TypeError, ValueError):
        return None
    if fmt == "epoch_sec":
        return int(round(num * 1000.0))
    if fmt == "relative_ms":
        return base_ms + int(round(num))
    if fmt == "relative_sec":
        return base_ms + int(round(num * 1000.0))
    return int(round(num))


def _coerce_bool(raw: Any) -> bool | None:
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, (int, float)) and raw in (0, 1):
        return bool(raw)
    if isinstance(raw, str):
        low = raw.strip().lower()
        if low in ("true", "1", "yes", "on", "open"):
            return True
        if low in ("false", "0", "no", "off", "closed"):
            return False
    return None


class RecordedTelemetryProvider(TelemetryProvider):
    """Replays offline CSV or JSON telemetry recordings with strict `recorded` origin."""

    def __init__(
        self,
        rows: list[dict[str, Any]],
        mapping: SignalMappingConfig | None = None,
        *,
        loop: bool = True,
    ) -> None:
        if not rows:
            raise ValueError("Recording contains no rows")
        self._rows = rows
        self._mapping = mapping or SignalMappingConfig()
        self._loop = loop
        self._index = 0
        self._sequence = 0
        self._base_ms = 0

    @classmethod
    def from_csv_text(
        cls, text: str, mapping: SignalMappingConfig | None = None, *, loop: bool = True
    ) -> RecordedTelemetryProvider:
        cleaned = text.lstrip("\ufeff").strip()
        delimiter = _detect_csv_delimiter(cleaned)
        reader = csv.DictReader(io.StringIO(cleaned), delimiter=delimiter)
        rows: list[dict[str, Any]] = []
        for row in reader:
            normalized_row = {
                k.strip(): (v.strip() if isinstance(v, str) else v)
                for k, v in row.items()
                if k is not None and k.strip() != ""
            }
            rows.append(normalized_row)
        return cls(rows, mapping, loop=loop)

    @classmethod
    def from_json_text(
        cls, text: str, mapping: SignalMappingConfig | None = None, *, loop: bool = True
    ) -> RecordedTelemetryProvider:
        payload = json.loads(text)
        rows = payload["frames"] if isinstance(payload, dict) and "frames" in payload else payload
        if not isinstance(rows, list):
            raise ValueError("JSON recording must be an array or an object with a 'frames' array")
        return cls(rows, mapping, loop=loop)

    @classmethod
    def from_file(
        cls, path: Path, mapping: SignalMappingConfig | None = None, *, loop: bool = True
    ) -> RecordedTelemetryProvider:
        content = path.read_text(encoding="utf-8")
        if path.suffix.lower() == ".csv":
            return cls.from_csv_text(content, mapping, loop=loop)
        return cls.from_json_text(content, mapping, loop=loop)

    @property
    def provider_id(self) -> str:
        return f"recorded:{self._mapping.source_id}"

    @property
    def data_origin(self) -> DataOrigin:
        return "recorded"

    def sample(self, dt_sec: float, now_ms: int) -> TelemetryFrame:
        _ = dt_sec
        if self._base_ms == 0:
            self._base_ms = now_ms
        row = self._rows[self._index]
        if self._index + 1 < len(self._rows):
            self._index += 1
        elif self._loop:
            self._index = 0
        self._sequence += 1

        return self._row_to_frame(row, now_ms)

    def _is_missing(self, raw: Any) -> bool:
        if raw is None:
            return True
        if isinstance(raw, str):
            stripped = raw.strip()
            if stripped == "":
                return True
            if stripped in self._mapping.missing_tokens:
                return True
        return False

    def _row_to_frame(self, row: dict[str, Any], now_ms: int) -> TelemetryFrame:
        cfg = self._mapping
        raw_ts = _lookup_path(row, cfg.timestamp_column)
        parsed_ts = _parse_timestamp_ms(raw_ts, cfg.timestamp_format, self._base_ms)
        frame_ts = now_ms
        time_offset = (frame_ts - parsed_ts) if parsed_ts is not None else 0

        if not cfg.rules:
            # Direct JSON/canonical frame passthrough with forced `recorded` origin
            data = dict(row)
            data["timestamp"] = now_ms
            data["sequence"] = self._sequence
            data["dataOrigin"] = "recorded"
            data["providerId"] = self.provider_id
            return TelemetryFrame.model_validate(data)

        top_fields: dict[str, Any] = {}
        warnings_map: dict[str, bool | None] = {}
        doors_map: dict[str, bool | None] = {}
        trip_map: dict[str, float | int | None] = {}
        sig_ts: dict[str, int] = {}
        warn_ts: dict[str, int] = {}
        door_ts: dict[str, int] = {}
        trip_ts: dict[str, int] = {}
        int_fields = {"rpm", "rangeMiles", "avgSpeedMph", "driveTimeSec"}
        enum_fields = {"gear", "shiftHint", "ignitionStatus", "headlightStatus", "cruiseControlStatus", "autoStartStopStatus"}

        for rule in cfg.rules:
            raw = _lookup_path(row, rule.column)
            sample_ts = frame_ts
            if rule.timestamp_column:
                ind = _parse_timestamp_ms(_lookup_path(row, rule.timestamp_column), cfg.timestamp_format, self._base_ms)
                if ind is not None:
                    shifted = ind + time_offset
                    if 0 < shifted <= frame_ts:
                        sample_ts = shifted
            if self._is_missing(raw):
                val: Any = None
            elif rule.target.startswith("warnings.") or rule.target.startswith("doors."):
                val = _coerce_bool(raw)
            elif rule.target in enum_fields:
                val = str(raw).strip()
            else:
                num = convert_unit(_parse_float(raw), rule.unit) * rule.scale + rule.offset
                field_name = rule.target.split(".")[-1]
                val = int(round(num)) if field_name in int_fields else round(num, 2)

            if rule.target.startswith("warnings."):
                key = rule.target.split(".", 1)[1]
                warnings_map[key] = val
                warn_ts[key] = sample_ts
            elif rule.target.startswith("doors."):
                key = rule.target.split(".", 1)[1]
                doors_map[key] = val
                door_ts[key] = sample_ts
            elif rule.target.startswith("trip."):
                key = rule.target.split(".", 1)[1]
                trip_map[key] = val
                trip_ts[key] = sample_ts
            else:
                top_fields[rule.target] = val
                if rule.target in SignalKey.__args__:
                    sig_ts[rule.target] = sample_ts

        messages: list[VehicleWarningMessage] | None = None
        if isinstance(row.get("messages"), list):
            messages = [VehicleWarningMessage.model_validate({**m, "timestamp": min(m.get("timestamp", frame_ts), frame_ts)}) for m in row["messages"]]

        return TelemetryFrame(
            timestamp=frame_ts,
            sequence=self._sequence,
            dataOrigin="recorded",
            providerId=self.provider_id,
            warnings=WarningLights(**warnings_map) if warnings_map else None,
            doors=DoorStatus(**doors_map) if doors_map else None,
            trip=TripComputer(**trip_map) if trip_map else None,
            messages=messages,
            signalTimestamps=sig_ts,  # type: ignore[arg-type]
            warningTimestamps=warn_ts,  # type: ignore[arg-type]
            doorTimestamps=door_ts,  # type: ignore[arg-type]
            tripTimestamps=trip_ts,  # type: ignore[arg-type]
            **top_fields,
        )