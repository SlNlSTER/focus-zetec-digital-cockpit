/** Optional offline diagnostics, never measurements or permission to transmit. */
import type { DoorStatusState, ProcessedTelemetry, SignalKey, TripComputerData, WarningLightsState } from "./types";
export type DefinitionStatus = "software_verified" | "unverified" | "unsupported" | "disabled";
export type NavigationAction = "up" | "down" | "left" | "right" | "ok";
export type MappingDiagnosticCategory =
  | "active"
  | "absent_supported"
  | "stale"
  | "invalid"
  | "unverified"
  | "unsupported"
  | "disabled";
export interface CanDiagnosticsSummary {
  active: number;
  absentSupported: number;
  stale: number;
  invalid: number;
  unverified: number;
  unsupported: number;
  disabled: number;
}
export interface CanMappingEntry {
  key: string;
  network: "can0" | "can1";
  name: string;
  target: string;
  unit: string;
  definitionStatus: DefinitionStatus;
  validity: "valid" | "invalid" | "missing";
  value: number | null;
  timestamp: number | null;
  reason: string;
}
export interface OfflineNavigationEvent { id: string; action: NavigationAction; timestamp: number }
export interface CanDiagnostics {
  format: "dcv2-can-mapping";
  version: 1;
  files: string[];
  definitionCount: number;
  entries: CanMappingEntry[];
  malformedRecords: number;
  conflicts: number;
  elapsedMs: number;
  durationMs: number;
  rate: number;
  finished: boolean;
  events: OfflineNavigationEvent[];
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const boundedString = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const nonnegative = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const timestamp = (v: unknown, now: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= now;
export function isNavigationAction(v: unknown): v is NavigationAction {
  return v === "up" || v === "down" || v === "left" || v === "right" || v === "ok";
}
export function parseCanDiagnostics(raw: unknown, now: number): CanDiagnostics | null {
  if (!record(raw) || raw["format"] !== "dcv2-can-mapping" || raw["version"] !== 1) return null;
  const files = raw["files"], entries = raw["entries"], events = raw["events"];
  if (!Array.isArray(files) || files.length > 2 || !files.every(f => boundedString(f, 100))) return null;
  if (!Array.isArray(entries) || entries.length > 256 || !Array.isArray(events) || events.length > 64) return null;
  if (raw["definitionCount"] !== entries.length) return null;
  if (![raw["malformedRecords"], raw["conflicts"]].every(v => nonnegative(v) && Number.isSafeInteger(v))) return null;
  if (!nonnegative(raw["elapsedMs"]) || !nonnegative(raw["durationMs"]) || raw["elapsedMs"] > raw["durationMs"]) return null;
  if (!nonnegative(raw["rate"]) || raw["rate"] < 0.25 || raw["rate"] > 4 || typeof raw["finished"] !== "boolean") return null;
  const parsedEntries: CanMappingEntry[] = [];
  for (const e of entries) {
    if (!record(e) || !boundedString(e["key"], 160) || !boundedString(e["name"], 100) || !boundedString(e["target"], 100) || !boundedString(e["unit"], 32) || !boundedString(e["reason"], 240)) return null;
    const network = e["network"], status = e["definitionStatus"], validity = e["validity"], value = e["value"], time = e["timestamp"];
    if (network !== "can0" && network !== "can1") return null;
    if (status !== "software_verified" && status !== "unverified" && status !== "unsupported" && status !== "disabled") return null;
    if (validity !== "valid" && validity !== "invalid" && validity !== "missing") return null;
    if (value !== null && (typeof value !== "number" || !Number.isFinite(value))) return null;
    if (time !== null && !timestamp(time, now)) return null;
    if (status !== "software_verified" && (value !== null || validity !== "missing")) return null;
    parsedEntries.push({ key: e["key"], name: e["name"], target: e["target"], unit: e["unit"], reason: e["reason"], network, definitionStatus: status, validity, value, timestamp: time });
  }
  const parsedEvents: OfflineNavigationEvent[] = [];
  for (const e of events) {
    if (!record(e) || !boundedString(e["id"], 64) || !e["id"] || !isNavigationAction(e["action"]) || !timestamp(e["timestamp"], now)) return null;
    parsedEvents.push({id:e["id"], action:e["action"], timestamp:e["timestamp"]});
  }
  return { format: "dcv2-can-mapping", version: 1, files, definitionCount: entries.length, entries: parsedEntries,
    malformedRecords: raw["malformedRecords"] as number, conflicts: raw["conflicts"] as number,
    elapsedMs: raw["elapsedMs"], durationMs: raw["durationMs"], rate: raw["rate"], finished: raw["finished"], events: parsedEvents };
}
export function mappingRuntimeStatus(entry: CanMappingEntry, telemetry: ProcessedTelemetry): string {
  if (entry.validity !== "valid") return entry.validity;
  const [group, field] = entry.target.split(".");
  if (group === "warnings" && field && field in telemetry.warningSignals) return telemetry.warningSignals[field as keyof WarningLightsState].status;
  if (group === "doors" && field && field in telemetry.doorSignals) return telemetry.doorSignals[field as keyof DoorStatusState].status;
  if (group === "trip" && field && field in telemetry.tripSignals) return telemetry.tripSignals[field as keyof TripComputerData].status;
  if (group && group in telemetry) {
    const signal = telemetry[group as SignalKey];
    if (signal && typeof signal === "object" && "status" in signal) return signal.status;
  }
  return entry.validity;
}
export function mappingDiagnosticCategory(entry: CanMappingEntry, telemetry?: ProcessedTelemetry): MappingDiagnosticCategory {
  if (entry.definitionStatus === "unverified") return "unverified";
  if (entry.definitionStatus === "unsupported") return "unsupported";
  if (entry.definitionStatus === "disabled") return "disabled";
  const runtime = telemetry ? mappingRuntimeStatus(entry, telemetry) : entry.validity;
  if (runtime === "valid") return "active";
  if (runtime === "stale") return "stale";
  if (runtime === "invalid") return "invalid";
  return "absent_supported";
}
export function mappingCategoryLabel(category: MappingDiagnosticCategory): string {
  switch (category) {
    case "active": return "Supported · active";
    case "absent_supported": return "Supported · absent from recording";
    case "stale": return "Supported · stale";
    case "invalid": return "Supported · invalid";
    case "unverified": return "Unverified · not decoded";
    case "unsupported": return "Unsupported · excluded";
    case "disabled": return "Disabled in vendor file";
  }
}
export function summarizeCanDiagnostics(entries: CanMappingEntry[], telemetry?: ProcessedTelemetry): CanDiagnosticsSummary {
  const summary: CanDiagnosticsSummary = { active: 0, absentSupported: 0, stale: 0, invalid: 0, unverified: 0, unsupported: 0, disabled: 0 };
  for (const entry of entries) {
    const category = mappingDiagnosticCategory(entry, telemetry);
    if (category === "absent_supported") summary.absentSupported += 1;
    else summary[category] += 1;
  }
  return summary;
}
export function filterCanEntries(entries: CanMappingEntry[], search: string, status: string, telemetry?: ProcessedTelemetry): CanMappingEntry[] {
  const term = search.trim().toLowerCase();
  return entries.filter(e => {
    const runtime = telemetry ? mappingRuntimeStatus(e, telemetry) : e.validity;
    const category = mappingDiagnosticCategory(e, telemetry);
    const matchesStatus =
      status === "all" ||
      e.definitionStatus === status ||
      runtime === status ||
      category === status ||
      (status === "excluded_policy" && e.definitionStatus !== "software_verified");
    return matchesStatus && `${e.name} ${e.key} ${e.target} ${e.unit} ${e.reason}`.toLowerCase().includes(term);
  });
}
export function navigationTripIndex(index: number, action: NavigationAction, count: number): number {
  return (index + (action === "left" || action === "up" ? -1 : 1) + count) % count;
}
export function localReplayNavigationAllowed(enabled: boolean, providerId: string, origin: string, endpoint: string): boolean {
  if (!enabled || origin !== "recorded" || !providerId.startsWith("recorded:can-replay:")) return false;
  try {
    const url = new URL(endpoint);
    return (url.protocol === "ws:" || url.protocol === "wss:") && (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]");
  } catch { return false; }
}
