"""Pure offline CAN log format importers (.json, .log, .asc, .trc, CAN .csv)."""
from __future__ import annotations
import csv
import io
import json
import math
from pathlib import Path
import re
from .decoder import CanRecord
from .validation import integer_id

SUPPORTED_CAN_LOG_EXTENSIONS = frozenset({".json", ".log", ".asc", ".trc", ".csv"})

_CANDUMP_RE = re.compile(r"^\(([-+]?\d+(?:\.\d+)?)\)\s+(\S+)\s+([0-9A-Fa-f]+)#([0-9A-Fa-f]*)$")
_ASC_RE = re.compile(
    r"^([-+]?\d+(?:\.\d+)?)\s+(\S+)\s+([0-9A-Fa-f]+)[xX]?\s+(?:Rx|Tx)\s+d\s+(\d+)(?:\s+(.*))?$",
    re.IGNORECASE,
)
_TRC_V1_RE = re.compile(
    r"^\d+\)\s+([-+]?\d+(?:\.\d+)?)\s+(?:Rx|Tx)\s+([0-9A-Fa-f]+)\s+(\d+)(?:\s+(.*))?$",
    re.IGNORECASE,
)
_TRC_V2_RE = re.compile(
    r"^\d+\s+([-+]?\d+(?:\.\d+)?)\s+DT\s+(\S+)\s+([0-9A-Fa-f]+)\s+(?:Rx|Tx)\s+(\d+)(?:\s+(.*))?$",
    re.IGNORECASE,
)


def _normalize_network(raw: str | int | None, *, one_based: bool = False) -> str:
    if raw is None:
        raise ValueError("Explicit CAN network required")
    text = str(raw).strip().lower()
    if text in ("can0", "hs", "hs-can", "hscan", "vcan0"):
        return "can0"
    if text in ("can1", "ms", "ms-can", "mscan", "vcan1"):
        return "can1"
    if one_based:
        if text == "1":
            return "can0"
        if text == "2":
            return "can1"
    else:
        if text == "0":
            return "can0"
        if text == "1":
            return "can1"
    raise ValueError(f"Unmapped CAN bus/channel: {raw}")


def _parse_hex_bytes(tokens: list[str], expected_dlc: int | None = None) -> bytes:
    if expected_dlc is not None and (expected_dlc < 0 or expected_dlc > 8):
        raise ValueError("Only classic CAN DLC 0..8 supported")
    cleaned = [t.strip() for t in tokens if t.strip()]
    if expected_dlc is not None and len(cleaned) != expected_dlc:
        raise ValueError("Payload byte count does not match DLC")
    payload = bytes(int(tok, 16) for tok in cleaned)
    if len(payload) > 8:
        raise ValueError("Only classic CAN payloads supported")
    return payload


def _parse_candump(text: str) -> tuple[list[CanRecord], int]:
    records: list[CanRecord] = []
    malformed = 0
    first_ts_sec: float | None = None
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        m = _CANDUMP_RE.match(line)
        if not m:
            malformed += 1
            continue
        try:
            ts_sec = float(m.group(1))
            if not math.isfinite(ts_sec):
                raise ValueError("Non-finite timestamp")
            network = _normalize_network(m.group(2))
            msg_id = int(m.group(3), 16)
            if msg_id < 0 or msg_id > 0x1FFFFFFF:
                raise ValueError("Invalid CAN ID")
            hex_data = m.group(4)
            if len(hex_data) % 2 != 0:
                raise ValueError("Odd hex data length")
            payload = bytes.fromhex(hex_data)
            if len(payload) > 8:
                raise ValueError("Only classic CAN payloads supported")
            if first_ts_sec is None:
                first_ts_sec = ts_sec
            rel_ms = (ts_sec - first_ts_sec) * 1000.0
            if rel_ms < 0:
                # Preserve unsorted records by allowing non-negative rebase after parsing.
                records.append(CanRecord(ts_sec * 1000.0, network, msg_id, payload, True))
            else:
                records.append(CanRecord(ts_sec * 1000.0, network, msg_id, payload, True))
        except ValueError:
            malformed += 1
    if records:
        min_ts = min(r.timestamp_ms for r in records)
        records = [CanRecord(r.timestamp_ms - min_ts, r.network, r.message_id, r.payload, r.valid) for r in records]
    return records, malformed


def _parse_asc(text: str) -> tuple[list[CanRecord], int]:
    records: list[CanRecord] = []
    malformed = 0
    id_base = 16
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("//") or line.startswith(";"):
            continue
        lower = line.lower()
        if lower.startswith("base "):
            id_base = 10 if "dec" in lower else 16
            continue
        if lower.startswith(("date ", "internal events", "begin triggerblock", "end triggerblock", "no internal")):
            continue
        m = _ASC_RE.match(line)
        if not m:
            malformed += 1
            continue
        try:
            ts_sec = float(m.group(1))
            if not math.isfinite(ts_sec) or ts_sec < 0:
                raise ValueError("Invalid ASC timestamp")
            network = _normalize_network(m.group(2), one_based=True)
            msg_id = int(m.group(3), id_base)
            if msg_id < 0 or msg_id > 0x1FFFFFFF:
                raise ValueError("Invalid CAN ID")
            dlc = int(m.group(4))
            byte_tokens = (m.group(5) or "").split()[:dlc] if dlc else []
            payload = _parse_hex_bytes(byte_tokens, expected_dlc=dlc)
            records.append(CanRecord(ts_sec * 1000.0, network, msg_id, payload, True))
        except ValueError:
            malformed += 1
    return records, malformed


def _parse_trc(text: str, *, default_network: str = "can0") -> tuple[list[CanRecord], int]:
    records: list[CanRecord] = []
    malformed = 0
    if default_network not in ("can0", "can1"):
        raise ValueError("default_network must be can0 or can1")
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith(";"):
            continue
        m2 = _TRC_V2_RE.match(line)
        m1 = None if m2 else _TRC_V1_RE.match(line)
        if not m2 and not m1:
            malformed += 1
            continue
        try:
            if m2:
                ts_ms = float(m2.group(1))
                network = _normalize_network(m2.group(2), one_based=True)
                msg_id = int(m2.group(3), 16)
                dlc = int(m2.group(4))
                byte_tokens = (m2.group(5) or "").split()
            else:
                assert m1 is not None
                ts_ms = float(m1.group(1))
                network = default_network
                msg_id = int(m1.group(2), 16)
                dlc = int(m1.group(3))
                byte_tokens = (m1.group(4) or "").split()
            if not math.isfinite(ts_ms) or ts_ms < 0:
                raise ValueError("Invalid TRC timestamp")
            if msg_id < 0 or msg_id > 0x1FFFFFFF:
                raise ValueError("Invalid CAN ID")
            payload = _parse_hex_bytes(byte_tokens, expected_dlc=dlc)
            records.append(CanRecord(ts_ms, network, msg_id, payload, True))
        except ValueError:
            malformed += 1
    return records, malformed


def _parse_can_csv(text: str) -> tuple[list[CanRecord], int]:
    cleaned = text.lstrip("\ufeff")
    non_empty = [line for line in cleaned.splitlines() if line.strip() and not line.strip().startswith("#")]
    if len(non_empty) < 2:
        raise ValueError("CAN CSV requires header and data rows")
    header_line = non_empty[0]
    delimiter = ";" if header_line.count(";") > header_line.count(",") else ","
    reader = csv.DictReader(io.StringIO("\n".join(non_empty)), delimiter=delimiter)
    if not reader.fieldnames:
        raise ValueError("CAN CSV missing headers")
    norm_map = {re.sub(r"[^a-z0-9]+", "", h.strip().lower()): h for h in reader.fieldnames if h}

    ts_key = next((norm_map[k] for k in ("timestampms", "timems", "timestamp", "time", "relativems") if k in norm_map), None)
    id_key = next((norm_map[k] for k in ("id", "canid", "arbid", "arbitrationid", "messageid") if k in norm_map), None)
    net_key = next((norm_map[k] for k in ("network", "bus", "channel", "interface") if k in norm_map), None)
    data_key = next((norm_map[k] for k in ("data", "payload", "bytes", "hexdata") if k in norm_map), None)
    dlc_key = next((norm_map[k] for k in ("dlc", "len", "length") if k in norm_map), None)
    byte_keys = [
        norm_map[k]
        for k in ("d1", "d2", "d3", "d4", "d5", "d6", "d7", "d8")
        if k in norm_map
    ] or [
        norm_map[k]
        for k in ("d0", "d1", "d2", "d3", "d4", "d5", "d6", "d7")
        if k in norm_map
    ] or [
        norm_map[k]
        for k in ("byte0", "byte1", "byte2", "byte3", "byte4", "byte5", "byte6", "byte7")
        if k in norm_map
    ]

    if not ts_key or not id_key or not net_key or (not data_key and not byte_keys):
        raise ValueError("CSV is not a supported CAN frame log (expected timestamp, id, network/bus, and data/D1..D8)")

    ts_norm = re.sub(r"[^a-z0-9]+", "", ts_key.strip().lower())
    ts_in_seconds = ts_norm in ("timestamp", "time")
    records: list[CanRecord] = []
    malformed = 0
    for row in reader:
        try:
            raw_ts = (row.get(ts_key) or "").strip()
            ts_val = float(raw_ts)
            if not math.isfinite(ts_val) or ts_val < 0:
                raise ValueError("Invalid CSV timestamp")
            ts_ms = ts_val * 1000.0 if ts_in_seconds else ts_val
            network = _normalize_network(row.get(net_key))
            raw_id = (row.get(id_key) or "").strip()
            msg_id = integer_id(raw_id) if raw_id.lower().startswith("0x") else int(raw_id, 16)
            if msg_id < 0 or msg_id > 0x1FFFFFFF:
                raise ValueError("Invalid CAN ID")
            expected_dlc = int((row.get(dlc_key) or "").strip()) if dlc_key and (row.get(dlc_key) or "").strip() else None
            if data_key:
                raw_data = (row.get(data_key) or "").strip()
                payload = bytes.fromhex(raw_data)
                if expected_dlc is not None and len(payload) != expected_dlc:
                    raise ValueError("Payload length does not match DLC")
                if len(payload) > 8:
                    raise ValueError("Only classic CAN payloads supported")
            else:
                tokens = [(row.get(k) or "").strip() for k in byte_keys]
                if expected_dlc is not None:
                    tokens = tokens[:expected_dlc]
                else:
                    tokens = [t for t in tokens if t]
                payload = _parse_hex_bytes(tokens, expected_dlc=expected_dlc)
            records.append(CanRecord(ts_ms, network, msg_id, payload, True))
        except (ValueError, TypeError):
            malformed += 1
    if records and ts_in_seconds:
        # Normalize Unix-epoch timestamps in SavvyCAN-style logs to relative milliseconds.
        min_ts = min(r.timestamp_ms for r in records)
        if min_ts > 1_000_000_000_000:
            records = [CanRecord(r.timestamp_ms - min_ts, r.network, r.message_id, r.payload, r.valid) for r in records]
    return records, malformed


def load_can_log(path: Path, *, default_network: str = "can0") -> tuple[list[dict] | list[CanRecord], str, int]:
    """Load an offline prerecorded CAN log into CanRecords or raw JSON frame dicts."""
    suffix = path.suffix.lower()
    if suffix not in SUPPORTED_CAN_LOG_EXTENSIONS:
        raise ValueError(f"Unsupported CAN log extension: {suffix}")
    text = path.read_text(encoding="utf-8")
    if suffix == ".json":
        payload = json.loads(text)
        if (
            not isinstance(payload, dict)
            or payload.get("format") != "focus-offline-can-recording"
            or type(payload.get("version")) is not int
            or payload.get("version") != 1
            or not isinstance(payload.get("frames"), list)
        ):
            raise ValueError("Expected focus-offline-can-recording version 1 frames")
        # User-supplied origins are deliberately ignored: this provider is always recorded.
        return payload["frames"], str(payload.get("sourceId", path.stem)), 0
    if suffix == ".log":
        records, malformed = _parse_candump(text)
        return records, path.stem, malformed
    if suffix == ".asc":
        records, malformed = _parse_asc(text)
        return records, path.stem, malformed
    if suffix == ".trc":
        records, malformed = _parse_trc(text, default_network=default_network)
        return records, path.stem, malformed
    records, malformed = _parse_can_csv(text)
    return records, path.stem, malformed