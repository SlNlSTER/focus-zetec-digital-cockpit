"""Conservative definition validation; software interpretation is not vehicle verification."""
from __future__ import annotations
import math
import re
from typing import Any

GROUPS = ("broadcastSignals", "polledSignalsMode01", "polledSignalsMode22", "polledSignals")
ORDERS = {"motorola", "bigEndian", "big", "little", "littleEndian"}

def integer_id(value: Any) -> int:
    if isinstance(value, bool):
        raise ValueError("Boolean identifier")
    if isinstance(value, int):
        result = value
    elif isinstance(value, str) and re.fullmatch(r"0x[0-9a-fA-F]+|[0-9]+", value):
        result = int(value, 16 if value.startswith("0x") else 10)
    else:
        raise ValueError("Unknown/placeholder identifier")
    if not 0 <= result <= 0x1FFFFFFF:
        raise ValueError("Identifier outside CAN range")
    return result

def definition_errors(raw: dict, group: str) -> list[str]:
    errors = []
    try:
        integer_id(raw.get("id") if group == "broadcastSignals" else raw.get("responseId"))
        if group != "broadcastSignals":
            integer_id(raw.get("pid"))
            if integer_id(raw.get("mode")) not in (1, 0x22):
                errors.append("Unsupported response service")
        dlc = raw.get("dlc", raw.get("bytesReturned"))
        if type(dlc) is not int or not 1 <= dlc <= 8:
            errors.append("Invalid classic CAN payload length")
        if group == "broadcastSignals":
            start, length = raw.get("startBit"), raw.get("bitLength")
            if type(start) is not int or type(length) is not int or start < 0 or not 1 <= length <= 64 or start >= 64:
                errors.append("Invalid bit geometry")
            if raw.get("endian") not in ORDERS:
                errors.append("Unknown byte-order terminology")
        else:
            start, length = raw.get("byteIndex"), raw.get("dataLength", 1)
            if type(start) is not int or type(length) is not int or start < 0 or length < 1 or start + length > 8:
                errors.append("Invalid response byte geometry")
        for key in ("scale", "offset"):
            v = raw.get(key, 1 if key == "scale" else 0)
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
                errors.append("Invalid " + key)
        if "signed" in raw and type(raw["signed"]) is not bool:
            errors.append("Invalid signed flag")
    except ValueError as exc:
        errors.append(str(exc))
    return errors
