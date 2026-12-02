"""Offline CAN event replay; no vehicle/hardware interface, requests or transmission."""
from __future__ import annotations
import json
import math
from pathlib import Path
from app.can.decoder import CanRecord, OfflineCanDecoder
from app.can.mapping_loader import MappingSet, load_mappings
from app.can.signal_adapter import SignalAdapter
from app.models import DataOrigin, TelemetryFrame
from .base import TelemetryProvider
from .recorded import RecordedTelemetryProvider, SignalMappingConfig

class CanReplayTelemetryProvider(TelemetryProvider):
    def __init__(self, rows: list[dict], *, source_id="offline-can", loop=True, playback_rate=1.0, mappings: MappingSet | None = None):
        if isinstance(playback_rate, bool) or not math.isfinite(playback_rate) or not 0.25 <= playback_rate <= 4:
            raise ValueError("CAN playback rate must be 0.25..4")
        if not isinstance(source_id, str) or not source_id.strip() or len(source_id) > 100:
            raise ValueError("Invalid CAN sourceId")
        self.source_id, self.loop, self.rate = source_id, loop, playback_rate
        self.mappings = mappings or load_mappings()
        self.decoder = OfflineCanDecoder(self.mappings)
        self.malformed = 0
        records = []
        for row in rows:
            try:
                records.append(CanRecord.parse(row))
            except (ValueError, TypeError):
                self.malformed += 1
        if not records:
            raise ValueError("CAN recording contains no valid timestamped records")
        self.records = sorted(records, key=lambda r: r.timestamp_ms)  # Stable order for duplicates.
        timeline = RecordedTelemetryProvider(
            [{"timestamp": r.timestamp_ms} for r in self.records],
            SignalMappingConfig(timestamp_format="relative_ms"), loop=loop, playback_rate=playback_rate,
        )
        self.offsets = [r.timestamp_ms - self.records[0].timestamp_ms for r in self.records]
        self.duration = self.offsets[-1]
        self.cycle = self.duration + (timeline._loop_cycle_ms - timeline._duration_ms)
        self.elapsed = 0.0
        self.started = False
        self.base = 0
        self.sequence = 0
        self.loop_number = 0
        self.index = 0
        self.adapter = SignalAdapter()
        self.decoded = {}
        self.last_control = "none"
        self.last_diagnostics = -math.inf
        self.pending_events = []

    @classmethod
    def from_file(cls, path: Path, **kwargs):
        payload = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(payload, dict) or payload.get("format") != "focus-offline-can-recording" or type(payload.get("version")) is not int or payload.get("version") != 1 or not isinstance(payload.get("frames"), list):
            raise ValueError("Expected focus-offline-can-recording version 1 frames")
        # User-supplied origins are deliberately ignored: this provider is always recorded.
        return cls(payload["frames"], source_id=payload.get("sourceId", path.stem), **kwargs)

    @property
    def provider_id(self) -> str:
        return "recorded:can-replay:" + self.source_id

    @property
    def data_origin(self) -> DataOrigin:
        return "recorded"

    def sample(self, dt_sec: float, now_ms: int) -> TelemetryFrame:
        if not math.isfinite(dt_sec) or dt_sec < 0:
            raise ValueError("Invalid monotonic delta")
        if not self.started:
            self.started, self.base = True, now_ms
        else:
            self.elapsed += dt_sec * 1000 * self.rate
        loop_number = int(self.elapsed // self.cycle) if self.loop else 0
        local = self.elapsed % self.cycle if self.loop else min(self.elapsed, self.duration)
        if loop_number != self.loop_number:
            self.adapter = SignalAdapter()
            self.decoded = {}
            self.index = 0
            self.last_control = "none"
            self.pending_events = []
            self.loop_number = loop_number
        events = []
        while self.index < len(self.records) and self.offsets[self.index] <= local:
            record = self.records[self.index]
            timestamp = self.base + round((loop_number * self.cycle + self.offsets[self.index]) / self.rate)
            timestamp = max(1, min(now_ms, timestamp))
            for decoded in self.decoder.decode(record):
                self.decoded[decoded.definition.key] = (decoded, timestamp)
                self.adapter.accept(decoded, timestamp)
                if decoded.definition.policy.get("control") and decoded.validity == "valid":
                    action = decoded.label or "none"
                    if action != "none" and action != self.last_control:
                        events.append({"id": f"{loop_number}:{self.index}", "action": action, "timestamp": timestamp})
                    self.last_control = action
            self.index += 1
        diagnostics = None
        self.pending_events.extend(events)
        # Bound optional diagnostics frequency/size; sparse measurement frames stay lightweight.
        if self.pending_events or self.sequence == 0 or self.elapsed - self.last_diagnostics >= 500:
            diagnostics = self.diagnostics(now_ms, local, self.pending_events[:64])
            del self.pending_events[:64]
            self.last_diagnostics = self.elapsed
        self.sequence += 1
        return TelemetryFrame(timestamp=now_ms, sequence=self.sequence, dataOrigin="recorded", providerId=self.provider_id,
                              canDiagnostics=diagnostics, **self.adapter.frame_fields())

    def diagnostics(self, now_ms, local, events):
        entries = []
        for d in self.mappings.definitions:
            item = self.decoded.get(d.key)
            decoded, timestamp = item if item else (None, None)
            target = d.policy.get("target", "")
            cached = self.adapter.cache.get(target)
            adapted_invalid = cached is not None and cached[3] == d.key and cached[2] == "invalid"
            entries.append({"key": d.key, "network": d.network, "name": d.name,
                            "target": d.policy.get("target", "doors" if "doorBits" in d.policy else ""),
                            "unit": d.raw.get("unit", ""), "definitionStatus": d.status,
                            "validity": "invalid" if adapted_invalid else decoded.validity if decoded else "missing",
                            "value": decoded.value if decoded else None,
                            "timestamp": timestamp,
                            "reason": ("Canonical schema rejected value; no clamping" if adapted_invalid and decoded and decoded.validity == "valid" else decoded.reason if decoded and decoded.reason else d.reason)[:240]})
        return {"format": "dcv2-can-mapping", "version": 1, "files": self.mappings.files,
                "definitionCount": len(entries), "entries": entries,
                "malformedRecords": self.malformed, "conflicts": self.adapter.conflicts,
                "elapsedMs": min(local, self.duration), "durationMs": self.duration,
                "rate": self.rate, "finished": not self.loop and self.elapsed >= self.duration,
                "events": events}
