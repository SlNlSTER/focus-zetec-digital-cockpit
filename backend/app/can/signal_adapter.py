"""Strict application interpretation, unit conversion and sparse per-signal caches."""
from __future__ import annotations
from pydantic import TypeAdapter, ValidationError
from app.models import TelemetryFrame, WarningLights, DoorStatus, TripComputer
from .decoder import DecodedSignal

MODELS = {"warnings": WarningLights, "doors": DoorStatus, "trip": TripComputer}

class SignalAdapter:
    def __init__(self):
        self.cache: dict[str, tuple[object, int, str, str, int]] = {}
        self.conflicts = 0
        self._validators: dict[str, TypeAdapter] = {}

    def accept(self, decoded: DecodedSignal, timestamp: int):
        # Delay package import to avoid provider-export initialization cycles.
        from app.providers.recorded import convert_unit
        d, p = decoded.definition, decoded.definition.policy
        if d.status != "software_verified":
            return
        targets = {p["target"]: None} if "target" in p else {}
        if "doorBits" in p:
            targets = {"doors." + k: None for k in p["doorBits"]}
        for target in targets:
            validity, value = decoded.validity, None
            if validity == "valid":
                try:
                    if "doorBits" in p:
                        bit = p["doorBits"][target.split(".")[1]]
                        value = ((decoded.raw or 0) & (1 << bit)) == 0
                    elif "booleanMap" in p:
                        value = p["booleanMap"][str(decoded.raw)]
                    elif "enumMap" in p:
                        value = p["enumMap"][str(decoded.raw)]
                    else:
                        value = convert_unit(decoded.value, p.get("conversion", "raw"))
                        # Schema integers are representation conversions, not range clamping.
                        if target in ("rpm", "rangeMiles"):
                            value = int(round(value))
                    model, field = (MODELS[target.split(".")[0]], target.split(".")[1]) if "." in target else (TelemetryFrame, target)
                    validator = self._validators.setdefault(target, TypeAdapter(model.model_fields[field].rebuild_annotation()))
                    value = validator.validate_python(value, strict=True)
                except (KeyError, TypeError, ValueError, ValidationError):
                    value, validity = None, "invalid"
            priority = p.get("priority", 10 if d.group == "broadcastSignals" else 0)
            previous = self.cache.get(target)
            if previous and previous[1] == timestamp:
                if previous[0] != value:
                    self.conflicts += 1
                if previous[4] > priority:
                    continue
            self.cache[target] = (value, timestamp, validity, d.key, priority)

    def frame_fields(self) -> dict:
        values, timestamps, validity = {}, {}, {}
        for target, (value, timestamp, state, _, _) in self.cache.items():
            group, key = target.split(".", 1) if "." in target else ("signal", target)
            if group == "signal":
                values[key] = value
            else:
                values.setdefault(group, {})[key] = value
            prefix = {"signal": "signal", "warnings": "warning", "doors": "door", "trip": "trip"}[group]
            timestamps.setdefault(prefix + "Timestamps", {})[key] = timestamp
            validity.setdefault(prefix + "Validity", {})[key] = state
        return {**values, **timestamps, **validity}
