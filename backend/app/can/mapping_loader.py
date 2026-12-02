"""Read immutable vendor JSON and separate allowlisted offline interpretation policy."""
from __future__ import annotations
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
from typing import Any
from .validation import GROUPS, definition_errors, integer_id

ROOT = Path(__file__).resolve().parent

@dataclass(frozen=True)
class Definition:
    key: str
    network: str
    name: str
    group: str
    source: str
    raw: dict[str, Any]
    policy: dict[str, Any]
    status: str
    reason: str
    @property
    def message_id(self) -> int | None:
        try:
            return integer_id(self.raw.get("id", self.raw.get("responseId")))
        except ValueError:
            return None

@dataclass
class MappingSet:
    definitions: list[Definition]
    files: list[str]
    hashes: dict[str, str]
    notes: list[dict]
    overlaps: list[list[str]]

def load_mappings(paths: list[Path] | None = None, policy_path: Path | None = None) -> MappingSet:
    paths = paths or [ROOT / "mappings/can0_hs.json", ROOT / "mappings/can1_ms.json"]
    policy = json.loads((policy_path or ROOT / "compatibility.json").read_text(encoding="utf-8"))
    if not isinstance(policy, dict) or policy.get("format") != "focus-offline-can-policy" or policy.get("version") != 1 or not isinstance(policy.get("definitions"), dict):
        raise ValueError("Invalid separate CAN interpretation policy")
    definitions, notes, hashes, seen = [], [], {}, set()
    for path in paths:
        content = path.read_bytes()
        document = json.loads(content)
        if not isinstance(document, dict) or not isinstance(document.get("meta"), dict):
            raise ValueError("Mapping must contain object metadata")
        meta = document.get("meta", {})
        if meta.get("format") != "dcv2-can-mapping" or type(meta.get("version")) is not int or meta["version"] != 1:
            raise ValueError("Expected dcv2-can-mapping version 1")
        network = str(meta.get("bus", "")).split(" ")[0]
        if network not in ("can0", "can1") or network in seen:
            raise ValueError("Missing/duplicate network metadata")
        seen.add(network)
        hashes[path.name] = hashlib.sha256(content).hexdigest()
        notes.append({"source": path.name, "group": "meta", "text": meta})
        for group in GROUPS:
            entries = document.get(group, {})
            if not isinstance(entries, dict):
                raise ValueError("Signal groups must be objects")
            for name, raw in entries.items():
                if not isinstance(raw, dict) or not any(k in raw for k in ("id", "responseId", "pid")):
                    notes.append({"source": path.name, "group": group, "name": name, "text": raw})
                    continue
                key = f"{network}.{group}.{name}"
                rule = policy.get("definitions", {}).get(key, {})
                if not isinstance(rule, dict):
                    raise ValueError("Interpretation rules must be objects")
                errors = definition_errors(raw, group)
                comment = str(raw.get("comment", ""))
                performance = any(token in name.lower() for token in ("boost", "turbo", "wgdc", "tip_", "ptu", "rdu", "awd", "rsdrive", "rssuspension", "rslaunch", "charge_air_temp_rs"))
                if name.startswith("_disabled") or "DISABLED" in comment:
                    status, reason = "disabled", "Disabled in vendor file"
                elif performance:
                    status, reason = "unsupported", "Excluded performance / ST-RS feature"
                elif errors or "PLACEHOLDER" in comment or "TBD" in comment:
                    status, reason = "unverified", "; ".join(errors) or "Placeholder / location TBD"
                elif rule.get("status") == "software_verified":
                    if rule.get("extraction") not in ("lsb_linear", "msb_linear", "motorola_sawtooth", "response_be"):
                        raise ValueError("Accepted definition needs an explicit extraction convention")
                    status, reason = "software_verified", rule.get("reason", "Comment-backed offline interpretation; Zetec not verified")
                else:
                    status, reason = "unverified", rule.get("reason", "No independently tested interpretation; unavailable")
                definitions.append(Definition(key, network, name, group, path.name, raw, rule, status, reason))
    # Report exact duplicate geometries and intersecting candidate payload ranges, not just duplicate names.
    overlaps = []
    for i, a in enumerate(definitions):
        for b in definitions[i + 1:]:
            if a.network != b.network or a.message_id is None or a.message_id != b.message_id or a.group != b.group:
                continue
            if a.group == "broadcastSignals":
                # Conservative envelope; actual bit conventions are per-definition, not global DBC.
                aa, bb = a.raw.get("startBit", 0), b.raw.get("startBit", 0)
                al, bl = a.raw.get("bitLength", 0), b.raw.get("bitLength", 0)
                overlap = max(aa, bb) < min(aa + al, bb + bl)
            else:
                try:
                    overlap = integer_id(a.raw.get("pid")) == integer_id(b.raw.get("pid"))
                except ValueError:
                    overlap = False  # Repeated TBD placeholders are not shared real definitions.
            if overlap:
                overlaps.append([a.key, b.key])
    return MappingSet(definitions, [p.name for p in paths], hashes, notes, overlaps)
