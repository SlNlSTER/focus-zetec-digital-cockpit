"""Pure offline CAN extraction. Network is always part of message identity."""
from __future__ import annotations
from dataclasses import dataclass
import math
from .mapping_loader import Definition, MappingSet
from .validation import integer_id

@dataclass(frozen=True)
class CanRecord:
    timestamp_ms: float
    network: str
    message_id: int
    payload: bytes
    valid: bool = True

    @classmethod
    def parse(cls, row: dict) -> CanRecord:
        if not isinstance(row, dict):
            raise ValueError("Record must be an object")
        timestamp = row.get("timestampMs")
        if isinstance(timestamp, bool) or not isinstance(timestamp, (int, float)) or not math.isfinite(timestamp) or timestamp < 0:
            raise ValueError("timestampMs must be finite nonnegative relative milliseconds")
        if row.get("network") not in ("can0", "can1"):
            raise ValueError("Explicit can0/can1 required")
        data = row.get("data")
        if isinstance(data, str):
            payload = bytes.fromhex(data)
        elif isinstance(data, list) and all(type(x) is int and 0 <= x <= 255 for x in data):
            payload = bytes(data)
        else:
            raise ValueError("data must be hex bytes or a byte array")
        if len(payload) > 8:
            raise ValueError("Only classic CAN payloads supported")
        valid = row.get("valid", True)
        if type(valid) is not bool:
            raise ValueError("valid must be boolean")
        return cls(float(timestamp), row["network"], integer_id(row.get("id")), payload, valid)

@dataclass(frozen=True)
class DecodedSignal:
    definition: Definition
    raw: int | None
    value: float | int | None
    label: str | None
    validity: str
    timestamp_ms: float
    reason: str = ""

def extract_bits(data: bytes, start: int, length: int, convention: str, signed: bool = False) -> int:
    if start < 0 or not 1 <= length <= 64:
        raise ValueError("Invalid bit range")
    if convention == "lsb_linear":
        if start + length > len(data) * 8:
            raise ValueError("Truncated payload")
        value = (int.from_bytes(data, "little") >> start) & ((1 << length) - 1)
    elif convention == "msb_linear":
        if start + length > len(data) * 8:
            raise ValueError("Truncated payload")
        value = (int.from_bytes(data, "big") >> (len(data) * 8 - start - length)) & ((1 << length) - 1)
    elif convention == "motorola_sawtooth":
        value, bit = 0, start
        for _ in range(length):
            if not 0 <= bit < len(data) * 8:
                raise ValueError("Truncated payload")
            value = (value << 1) | ((data[bit // 8] >> (bit % 8)) & 1)
            bit = bit + 15 if bit % 8 == 0 else bit - 1
    else:
        raise ValueError("No verified extraction convention")
    if signed and value & (1 << (length - 1)):
        value -= 1 << length
    return value

class OfflineCanDecoder:
    def __init__(self, mappings: MappingSet):
        self.mappings = mappings
        self._index: dict[tuple[str, int], list[Definition]] = {}
        for d in mappings.definitions:
            if d.message_id is not None:
                self._index.setdefault((d.network, d.message_id), []).append(d)

    def decode(self, record: CanRecord) -> list[DecodedSignal]:
        output = []
        for d in self._index.get((record.network, record.message_id), []):
            r, p = d.raw, d.policy
            if d.group != "broadcastSignals":
                mode, pid = integer_id(r["mode"]), None
                try:
                    pid = integer_id(r["pid"])
                except ValueError:
                    continue
                header = bytes([mode + 0x40]) + pid.to_bytes(1 if mode == 1 else 2, "big")
                # Only matching recorded positive responses, never requests or negative responses.
                if record.payload[1:1 + len(header)] != header:
                    continue
            if d.status != "software_verified":
                output.append(DecodedSignal(d, None, None, None, "missing", record.timestamp_ms, d.reason))
                continue
            try:
                if not record.valid:
                    raise ValueError("Record explicitly invalid")
                dlc = r.get("dlc", r.get("bytesReturned"))
                if len(record.payload) != dlc:
                    raise ValueError("Payload length differs from definition")
                if d.group == "broadcastSignals":
                    raw = extract_bits(record.payload, r["startBit"], r["bitLength"], p["extraction"], r.get("signed", False))
                else:
                    length = p.get("dataLength", r.get("dataLength", 1))
                    start = r["byteIndex"]
                    # Reject ISO-TP multi-frame/short service data, no reassembly or flow control.
                    end = start + length
                    if record.payload[0] >> 4 != 0 or record.payload[0] < end - 1 or end > len(record.payload):
                        raise ValueError("Truncated/unsupported recorded diagnostic response")
                    raw = int.from_bytes(record.payload[start:end], "big", signed=r.get("signed", False))
                if raw in p.get("invalidRaw", []):
                    raise ValueError("Documented invalid raw sentinel")
                if raw in p.get("unavailableRaw", []):
                    output.append(DecodedSignal(d, raw, None, None, "missing", record.timestamp_ms, "Unavailable sentinel"))
                    continue
                value = raw * p.get("scale", r.get("scale", 1)) + p.get("offset", r.get("offset", 0))
                labels = r.get("valueMap", r.get("buttonMap", {}))
                label = next((v for k, v in labels.items() if integer_id(k) == raw), None)
                if labels and label is None:
                    raise ValueError("Unknown enumerated value")
                if not math.isfinite(value):
                    raise ValueError("Nonfinite decoded value")
                output.append(DecodedSignal(d, raw, value, label, "valid", record.timestamp_ms))
            except (ValueError, KeyError, OverflowError) as exc:
                output.append(DecodedSignal(d, None, None, None, "invalid", record.timestamp_ms, str(exc)))
        return output
