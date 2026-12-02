"""Read-only recorded telemetry provider for offline CSV and JSON logs.

Always emits `dataOrigin="recorded"` and never labels recorded logs as live vehicle data.
Supports signal mapping configuration with unit conversion, independent per-signal
timestamps, missing-value token handling, and explicit source identification.
"""

from __future__ import annotations

from bisect import bisect_right
import csv
import io
import json
import math
import re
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


_COLUMN_MATCHERS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("rpm", re.compile(r"^(rpm|eng_rpm|engine_rpm|engine_speed|tach)$")),
    ("speedMph", re.compile(r"^(vss|veh_speed|veh_speed_kmh|veh_speed_mph|vehicle_speed|speed|speed_kmh|speed_mph|speedmph)$")),
    ("coolantTempC", re.compile(r"^(ect|ect_c|ect_f|coolant|coolant_temp|coolant_temp_c|coolant_c|coolant_f|coolanttempc|eng_coolant_temp)$")),
    ("intakeMapKpa", re.compile(r"^(map|map_kpa|map_bar|map_psi|intake_map|intake_map_kpa|intakemapkpa|manifold_abs_pressure)$")),
    ("barometricPressureKpa", re.compile(r"^(baro|baro_kpa|baro_bar|baro_psi|barometric_pressure|barometricpressurekpa|atm_press)$")),
    ("boostPsi", re.compile(r"^(boost|boost_psi|boost_bar|boost_kpa|boostpsi|turbo_boost|tcbp)$")),
    ("engineLoadPct", re.compile(r"^(load|load_pct|calc_load|eng_load|eng_load_pct|eng_load_ratio|engine_load|engine_load_pct|engineloadpct)$")),
    ("throttlePositionPct", re.compile(r"^(tp|tp_rel|tp_b|tps|throttle|throttle_pos|throttle_pct|throttle_position|throttlepositionpct|etc_act)$")),
    ("controlModuleVoltageV", re.compile(r"^(vpwr|vbatt|batt_v|battery_v|ecu_v|ecu_mv|cm_volt|control_module_voltage|controlmodulevoltagev)$")),
    ("fuelLevelPct", re.compile(r"^(fli|fuel_lvl|fuel_level|fuel_pct|fuel_level_pct|fuellevelpct)$")),
    ("rangeMiles", re.compile(r"^(dte|range|range_km|range_mi|range_miles|rangemiles|dist_empty|dist_to_empty)$")),
    ("outsideTempC", re.compile(r"^(aat|amb_temp|amb_temp_c|amb_temp_f|ambient_temp|outside_temp|outside_temp_c|outsidetempc)$")),
    ("gear", re.compile(r"^(gear|gear_pos|gear_cmd|cur_gear|trans_gear|selected_gear)$")),
    ("ignitionStatus", re.compile(r"^(ign|ign_state|ign_status|ign_sw|ignition|ignition_status|ignitionstatus)$")),
    ("headlightStatus", re.compile(r"^(lights|headlight|headlights|headlight_status|headlightstatus)$")),
    ("cruiseControlStatus", re.compile(r"^(cruise|cruise_status|cruise_control|cruise_control_status|cruisecontrolstatus)$")),
    ("autoStartStopStatus", re.compile(r"^(start_stop|auto_start_stop|start_stop_status|autostartstopstatus)$")),
    ("warnings.checkEngine", re.compile(r"^(mil|mil_status|check_engine|cel)$")),
    ("warnings.oilPressure", re.compile(r"^(oil_press_warn|oil_lamp|oil_pressure_warn)$")),
    ("warnings.battery", re.compile(r"^(batt_warn|chg_lamp|battery_warn)$")),
    ("warnings.coolantTemp", re.compile(r"^(ect_warn|coolant_warn|coolant_overtemp)$")),
    ("warnings.abs", re.compile(r"^(abs_warn|abs_lamp|abs_fault)$")),
    ("warnings.tractionControl", re.compile(r"^(esc_warn|tcs_warn|traction_warn)$")),
    ("warnings.tpms", re.compile(r"^(tpms_warn|tpms_lamp)$")),
    ("warnings.seatbelt", re.compile(r"^(seatbelt|belt_warn|seatbelt_warn)$")),
    ("warnings.parkingBrake", re.compile(r"^(park_brake|pbrake|handbrake|parking_brake)$")),
    ("warnings.lowFuel", re.compile(r"^(low_fuel|low_fuel_warn)$")),
    ("warnings.highBeam", re.compile(r"^(high_beam|main_beam)$")),
    ("warnings.frontFog", re.compile(r"^(front_fog|fog_front)$")),
    ("warnings.rearFog", re.compile(r"^(rear_fog|fog_rear)$")),
    ("warnings.turnLeft", re.compile(r"^(turn_left|left_turn|ind_left)$")),
    ("warnings.turnRight", re.compile(r"^(turn_right|right_turn|ind_right)$")),
    ("warnings.airbag", re.compile(r"^(airbag|airbag_warn|srs_lamp|rcm_lamp)$")),
    ("warnings.brakeSystem", re.compile(r"^(brake_warn|brake_fault|brake_system)$")),
    ("warnings.powerSteering", re.compile(r"^(epas_warn|pscm_warn|power_steering)$")),
    ("warnings.powertrainMalfunction", re.compile(r"^(wrench|powertrain_fault|powertrain_malfunction)$")),
    ("doors.driver", re.compile(r"^(driver_door|door_driver|door_fl|door_drv)$")),
    ("doors.passenger", re.compile(r"^(passenger_door|pass_door|door_fr|door_pass)$")),
    ("doors.rearLeft", re.compile(r"^(rear_left_door|door_rl)$")),
    ("doors.rearRight", re.compile(r"^(rear_right_door|door_rr)$")),
    ("doors.boot", re.compile(r"^(boot|boot_ajar|tailgate|liftgate|door_boot)$")),
    ("trip.odometerMiles", re.compile(r"^(odo|odo_km|odo_mi|odometer|odometer_km|odometer_mi|odometermiles)$")),
    ("trip.tripAMiles", re.compile(r"^(trip_a|trip_a_km|trip_a_mi|tripamiles)$")),
    ("trip.tripBMiles", re.compile(r"^(trip_b|trip_b_km|trip_b_mi|tripbmiles)$")),
    ("trip.avgMpg", re.compile(r"^(avg_mpg|avg_fuel|avgmpg)$")),
    ("trip.instantMpg", re.compile(r"^(inst_mpg|instant_mpg|inst_fuel|instantmpg)$")),
    ("trip.avgSpeedMph", re.compile(r"^(avg_speed|avg_speed_mph|avgspeedmph)$")),
    ("trip.driveTimeSec", re.compile(r"^(drive_time|drive_time_sec|drivetimesec)$")),
)


def _parse_column_header(column: str) -> tuple[str, str]:
    trimmed = column.strip()
    match = re.search(r"\(([^)]+)\)\s*$", trimmed)
    raw_unit = match.group(1).strip().lower() if match else ""
    without_unit = trimmed[: match.start()].strip() if match else trimmed
    without_module = re.sub(r"^[a-z0-9_-]+\.", "", without_unit, flags=re.IGNORECASE).strip()
    base = re.sub(r"[\s-]+", "_", without_module.lower())
    unit = re.sub(r"\s+", "", raw_unit)
    return base, unit


def _resolve_auto_unit(target: str, base: str, unit: str) -> str:
    if target == "speedMph":
        return "kmh" if unit in ("km/h", "kmh", "kph", "km/hr") or re.search(r"_(kmh|kph)$", base) else "raw"
    if target in ("intakeMapKpa", "barometricPressureKpa"):
        if unit == "bar" or base.endswith("_bar"):
            return "bar_to_kpa"
        if unit == "psi" or base.endswith("_psi"):
            return "psi_to_kpa"
    if target == "boostPsi":
        if unit == "kpa" or base.endswith("_kpa"):
            return "kpa_to_psi"
        if unit == "bar" or base.endswith("_bar"):
            return "bar_to_psi"
    if target in ("coolantTempC", "outsideTempC"):
        if unit in ("°f", "f", "degf") or base.endswith("_f"):
            return "f_to_c"
    if target in ("rangeMiles", "trip.odometerMiles", "trip.tripAMiles", "trip.tripBMiles"):
        if unit == "km" or base.endswith("_km"):
            return "km_to_mi"
    if target == "controlModuleVoltageV":
        if unit == "mv" or base.endswith("_mv"):
            return "mv_to_v"
    if target in ("engineLoadPct", "throttlePositionPct", "fuelLevelPct"):
        if unit == "ratio" or base.endswith("_ratio"):
            return "ratio_to_pct"
    if target in ("trip.avgMpg", "trip.instantMpg"):
        if unit in ("l/100km", "l/100") or "l_per_100km" in base:
            return "l_per_100km_to_mpg_uk"
        if unit in ("mpg(us)", "usmpg") or "mpg_us" in base:
            return "mpg_us_to_uk"
    return "raw"


def auto_detect_csv_mapping(columns: list[str], source_id: str = "recorded-csv") -> SignalMappingConfig:
    """Detect timestamp column/format and recognised FORScan or metric columns for offline CSV playback."""
    ts_col = "timestamp"
    ts_fmt: TimestampFormat = "epoch_ms"
    for col in columns:
        low = col.strip().lower()
        if re.match(r"^(time|t|elapsed)\s*\(\s*ms\s*\)$", low) or low in ("time_ms", "t_ms", "elapsed_ms"):
            ts_col, ts_fmt = col, "relative_ms"
            break
        if re.match(r"^(time|t|elapsed)\s*\(\s*s(ec)?\s*\)$", low) or low in ("time_s", "time_sec", "t_sec", "elapsed_s"):
            ts_col, ts_fmt = col, "relative_sec"
            break
        if low == "timestamp":
            ts_col, ts_fmt = col, "epoch_ms"
            break

    used_targets: set[str] = set()
    rules: list[SignalMappingRule] = []
    for col in columns:
        if col == ts_col:
            continue
        base, unit = _parse_column_header(col)
        for target, pattern in _COLUMN_MATCHERS:
            if target not in used_targets and pattern.match(base):
                used_targets.add(target)
                rules.append(SignalMappingRule(target=target, column=col, unit=_resolve_auto_unit(target, base, unit)))
                break
    return SignalMappingConfig(source_id=source_id, timestamp_column=ts_col, timestamp_format=ts_fmt, rules=tuple(rules))


def load_mapping_file(path: Path) -> SignalMappingConfig:
    """Load a JSON sidecar signal mapping configuration."""
    raw = json.loads(path.read_text(encoding="utf-8"))
    rules = tuple(
        SignalMappingRule(
            target=r["target"],
            column=r["column"],
            unit=r.get("unit", "raw"),
            timestamp_column=r.get("timestampColumn", r.get("timestamp_column")),
            scale=float(r.get("scale", 1.0)),
            offset=float(r.get("offset", 0.0)),
        )
        for r in raw.get("rules", [])
    )
    missing = frozenset(raw["missingTokens"]) if "missingTokens" in raw else DEFAULT_MISSING_TOKENS
    return SignalMappingConfig(
        source_id=raw.get("sourceId", raw.get("source_id", path.stem)),
        timestamp_column=raw.get("timestampColumn", raw.get("timestamp_column", "timestamp")),
        timestamp_format=raw.get("timestampFormat", raw.get("timestamp_format", "epoch_ms")),
        missing_tokens=missing,
        rules=rules,
    )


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
        playback_rate: float = 1.0,
    ) -> None:
        if not rows:
            raise ValueError("Recording contains no rows")
        self._rows = rows
        self._mapping = mapping or SignalMappingConfig()
        self._loop = loop
        self._playback_rate = max(0.25, playback_rate)
        self._index = 0
        self._sequence = 0
        self._base_ms = 0
        self._last_now_ms: int | None = None
        self._elapsed_ms = 0.0
        self._offsets_ms, self._duration_ms, self._loop_cycle_ms = self._build_timeline()

    def _build_timeline(self) -> tuple[list[float], float, float]:
        cfg = self._mapping
        parsed: list[int | None] = []
        for row in self._rows:
            raw = _lookup_path(row, cfg.timestamp_column)
            if raw is None and "timestamp" in row:
                parsed.append(_parse_timestamp_ms(row["timestamp"], "epoch_ms", 0))
            else:
                parsed.append(_parse_timestamp_ms(raw, cfg.timestamp_format, 0))

        first_valid = next((v for v in parsed if v is not None), None)
        if first_valid is None:
            offsets = [float(i * 1000) for i in range(len(self._rows))]
            duration = offsets[-1] if offsets else 0.0
            return offsets, duration, duration + 1000.0

        offsets = [0.0]
        prev = 0.0
        pos_sum = 0.0
        pos_count = 0
        for raw in parsed[1:]:
            if raw is None:
                offsets.append(prev)
                continue
            mono = max(prev, float(raw - first_valid))
            delta = mono - prev
            if delta > 0:
                pos_sum += delta
                pos_count += 1
            offsets.append(mono)
            prev = mono
        duration = offsets[-1] if offsets else 0.0
        avg_step = (pos_sum / pos_count) if pos_count > 0 else 1000.0
        tail_step = min(1000.0, max(30.0, avg_step))
        return offsets, duration, duration + tail_step

    @classmethod
    def from_csv_text(
        cls,
        text: str,
        mapping: SignalMappingConfig | None = None,
        *,
        loop: bool = True,
        playback_rate: float = 1.0,
        source_id: str = "recorded-csv",
    ) -> RecordedTelemetryProvider:
        cleaned = text.lstrip("\ufeff").strip()
        delimiter = _detect_csv_delimiter(cleaned)
        reader = csv.DictReader(io.StringIO(cleaned), delimiter=delimiter)
        columns = [c.strip() for c in (reader.fieldnames or []) if c is not None and c.strip() != ""]
        rows: list[dict[str, Any]] = []
        for row in reader:
            normalized_row = {
                k.strip(): (v.strip() if isinstance(v, str) else v)
                for k, v in row.items()
                if k is not None and k.strip() != ""
            }
            rows.append(normalized_row)
        resolved_mapping = mapping if mapping is not None else auto_detect_csv_mapping(columns, source_id=source_id)
        return cls(rows, resolved_mapping, loop=loop, playback_rate=playback_rate)

    @classmethod
    def from_json_text(
        cls,
        text: str,
        mapping: SignalMappingConfig | None = None,
        *,
        loop: bool = True,
        playback_rate: float = 1.0,
        source_id: str = "recorded-json",
    ) -> RecordedTelemetryProvider:
        payload = json.loads(text)
        rows = payload["frames"] if isinstance(payload, dict) and "frames" in payload else payload
        if not isinstance(rows, list):
            raise ValueError("JSON recording must be an array or an object with a 'frames' array")
        resolved_mapping = mapping
        if resolved_mapping is None:
            json_source = payload.get("sourceId") if isinstance(payload, dict) else None
            resolved_source = json_source.strip() if isinstance(json_source, str) and json_source.strip() else source_id
            resolved_mapping = SignalMappingConfig(source_id=resolved_source)
        return cls(rows, resolved_mapping, loop=loop, playback_rate=playback_rate)

    @classmethod
    def from_file(
        cls,
        path: Path,
        mapping: SignalMappingConfig | None = None,
        *,
        loop: bool = True,
        playback_rate: float = 1.0,
    ) -> RecordedTelemetryProvider:
        content = path.read_text(encoding="utf-8")
        resolved_mapping = mapping
        if resolved_mapping is None:
            sidecar = path.with_suffix(".mapping.json")
            if sidecar.is_file():
                resolved_mapping = load_mapping_file(sidecar)
        if path.suffix.lower() == ".csv":
            return cls.from_csv_text(content, resolved_mapping, loop=loop, playback_rate=playback_rate, source_id=path.stem)
        return cls.from_json_text(content, resolved_mapping, loop=loop, playback_rate=playback_rate, source_id=path.stem)

    @property
    def provider_id(self) -> str:
        return f"recorded:{self._mapping.source_id}"

    @property
    def data_origin(self) -> DataOrigin:
        return "recorded"

    def sample(self, dt_sec: float, now_ms: int) -> TelemetryFrame:
        if self._base_ms == 0:
            self._base_ms = now_ms
            self._last_now_ms = now_ms
            self._elapsed_ms = 0.0
        else:
            wall_dt_ms = max(0.0, dt_sec * 1000.0)
            if self._last_now_ms is not None and now_ms > self._last_now_ms:
                clock_dt_ms = float(now_ms - self._last_now_ms)
                if clock_dt_ms - wall_dt_ms > 2.0:
                    wall_dt_ms = clock_dt_ms
            self._last_now_ms = now_ms
            self._elapsed_ms += wall_dt_ms * self._playback_rate
            if self._loop and self._loop_cycle_ms > 0 and self._elapsed_ms >= self._loop_cycle_ms:
                self._elapsed_ms = self._elapsed_ms % self._loop_cycle_ms
                self._base_ms = now_ms
            elif not self._loop and self._elapsed_ms >= self._duration_ms:
                self._elapsed_ms = self._duration_ms

        lookup_ms = min(self._elapsed_ms, self._duration_ms)
        self._index = max(0, bisect_right(self._offsets_ms, lookup_ms) - 1)
        row = self._rows[self._index]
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
            if isinstance(data.get("messages"), list):
                data["messages"] = [
                    {**m, "timestamp": min(m.get("timestamp", now_ms), now_ms)} if isinstance(m, dict) else m
                    for m in data["messages"]
                ]
            for ts_map_key in ("signalTimestamps", "warningTimestamps", "doorTimestamps", "tripTimestamps"):
                if isinstance(data.get(ts_map_key), dict):
                    data[ts_map_key] = {k: min(v, now_ms) for k, v in data[ts_map_key].items()}
            return TelemetryFrame.model_validate(data)

        top_fields: dict[str, Any] = {}
        warnings_map: dict[str, bool | None] = {}
        doors_map: dict[str, bool | None] = {}
        trip_map: dict[str, float | int | None] = {}
        sig_ts: dict[str, int] = {}
        warn_ts: dict[str, int] = {}
        door_ts: dict[str, int] = {}
        trip_ts: dict[str, int] = {}
        sig_val: dict[str, str] = {}
        warn_val: dict[str, str] = {}
        door_val: dict[str, str] = {}
        trip_val: dict[str, str] = {}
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
            invalid = False
            if self._is_missing(raw):
                val: Any = None
            elif rule.target.startswith("warnings.") or rule.target.startswith("doors."):
                val = _coerce_bool(raw)
                if val is None:
                    invalid = True
            elif rule.target in enum_fields:
                val = str(raw).strip()
            else:
                try:
                    num = convert_unit(_parse_float(raw), rule.unit) * rule.scale + rule.offset
                    if not math.isfinite(num):
                        raise ValueError("non-finite")
                    field_name = rule.target.split(".")[-1]
                    val = int(round(num)) if field_name in int_fields else round(num, 2)
                except (TypeError, ValueError):
                    val = None
                    invalid = True

            if rule.target.startswith("warnings."):
                key = rule.target.split(".", 1)[1]
                warnings_map[key] = val
                if val is not None or invalid:
                    warn_ts[key] = sample_ts
                if invalid:
                    warn_val[key] = "invalid"
            elif rule.target.startswith("doors."):
                key = rule.target.split(".", 1)[1]
                doors_map[key] = val
                if val is not None or invalid:
                    door_ts[key] = sample_ts
                if invalid:
                    door_val[key] = "invalid"
            elif rule.target.startswith("trip."):
                key = rule.target.split(".", 1)[1]
                trip_map[key] = val
                if val is not None or invalid:
                    trip_ts[key] = sample_ts
                if invalid:
                    trip_val[key] = "invalid"
            else:
                top_fields[rule.target] = val
                if rule.target in SignalKey.__args__:
                    if val is not None or invalid:
                        sig_ts[rule.target] = sample_ts
                    if invalid:
                        sig_val[rule.target] = "invalid"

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
            signalValidity=sig_val,  # type: ignore[arg-type]
            warningTimestamps=warn_ts,  # type: ignore[arg-type]
            warningValidity=warn_val,  # type: ignore[arg-type]
            doorTimestamps=door_ts,  # type: ignore[arg-type]
            doorValidity=door_val,  # type: ignore[arg-type]
            tripTimestamps=trip_ts,  # type: ignore[arg-type]
            tripValidity=trip_val,  # type: ignore[arg-type]
            **top_fields,
        )