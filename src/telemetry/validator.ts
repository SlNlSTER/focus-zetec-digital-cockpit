import {
  WARNING_KEYS,
  TRIP_KEYS,
  type ConnectionState,
  type DataOrigin,
  type GearValue,
  type ProcessedTelemetry,
  type RawTelemetryFrame,
  type SignalKey,
  type SignalValue,
  type TelemetrySource,
  type TripComputerData,
  type WarningLightsState,
} from "./types";

export interface SignalSpec {
  min: number;
  max: number;
  staleMs: number;
}
export const NUMERIC_SIGNAL_SPECS: Record<Exclude<SignalKey, "gear">, SignalSpec> = {
  speedMph: { min: 0, max: 160, staleMs: 1500 },
  rpm: { min: 0, max: 8000, staleMs: 1500 },
  boostPsi: { min: -15, max: 25, staleMs: 1500 },
  coolantTempC: { min: -40, max: 150, staleMs: 5000 },
  fuelLevelPct: { min: 0, max: 100, staleMs: 5000 },
  rangeMiles: { min: 0, max: 999, staleMs: 5000 },
  outsideTempC: { min: -40, max: 65, staleMs: 10000 },
};
export const GEAR_STALE_MS = 1500;
export const WARNING_STALE_MS = 1500;
export const TRIP_STALE_MS = 10000;
const VALID_GEARS = new Set(["P", "R", "N", "1", "2", "3", "4", "5", "6"]);
const SIGNAL_KEYS: SignalKey[] = [
  ...(Object.keys(NUMERIC_SIGNAL_SPECS) as Exclude<SignalKey, "gear">[]),
  "gear",
];
const TRIP_SPECS: Record<keyof TripComputerData, SignalSpec> = {
  odometerMiles: { min: 0, max: 9999999, staleMs: TRIP_STALE_MS },
  tripAMiles: { min: 0, max: 9999999, staleMs: TRIP_STALE_MS },
  tripBMiles: { min: 0, max: 9999999, staleMs: TRIP_STALE_MS },
  avgMpg: { min: 0, max: 999, staleMs: TRIP_STALE_MS },
  instantMpg: { min: 0, max: 999, staleMs: TRIP_STALE_MS },
  avgSpeedMph: { min: 0, max: 160, staleMs: TRIP_STALE_MS },
  driveTimeSec: { min: 0, max: Number.MAX_SAFE_INTEGER, staleMs: TRIP_STALE_MS },
};
export function isRecord(raw: unknown): raw is Record<string, unknown> {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw);
}
function emptySignal<T>(raw: unknown = null): SignalValue<T> {
  return {
    value: null,
    raw,
    status: "missing",
    updatedAt: 0,
    ageMs: Infinity,
    reason: "Signal unavailable",
  };
}
function invalid<T>(raw: unknown, now: number, reason: string): SignalValue<T> {
  return { value: null, raw, status: "invalid", updatedAt: now, ageMs: 0, reason };
}
export function validateNumericSignal(
  raw: unknown,
  spec: SignalSpec,
  now: number,
): SignalValue<number> {
  if (raw === undefined || raw === null) return emptySignal(raw);
  if (typeof raw !== "number" || !Number.isFinite(raw))
    return invalid(raw, now, "Non-numeric or non-finite value");
  if (raw < spec.min || raw > spec.max)
    return invalid(raw, now, `Out of range (${spec.min}..${spec.max})`);
  return { value: raw, raw, status: "valid", updatedAt: now, ageMs: 0 };
}
export function validateGearSignal(raw: unknown, now: number): SignalValue<GearValue> {
  if (raw === undefined || raw === null) return emptySignal(raw);
  const normalized = typeof raw === "number" ? String(raw) : raw;
  if (typeof normalized !== "string" || !VALID_GEARS.has(normalized))
    return invalid(raw, now, "Invalid gear");
  return { value: normalized as GearValue, raw, status: "valid", updatedAt: now, ageMs: 0 };
}
export function evaluateStaleness<T>(
  signal: SignalValue<T>,
  staleMs: number,
  now: number,
): SignalValue<T> {
  const ageMs = signal.updatedAt > 0 ? Math.max(0, now - signal.updatedAt) : Infinity;
  if ((signal.status === "valid" || signal.status === "stale") && ageMs > staleMs) {
    return {
      ...signal,
      value: null,
      status: "stale",
      ageMs,
      reason: `Stale (${Math.round(ageMs)}ms)`,
    };
  }
  return { ...signal, ageMs };
}
function mapKeys<K extends string, V>(keys: readonly K[], fn: (key: K) => V): Record<K, V> {
  return Object.fromEntries(keys.map((key) => [key, fn(key)])) as Record<K, V>;
}
export function createEmptyProcessedTelemetry(
  source: TelemetrySource,
  connectionState: ConnectionState,
  _now: number,
): ProcessedTelemetry {
  const warningSignals = mapKeys(WARNING_KEYS, () => emptySignal<boolean>());
  const tripSignals = mapKeys(TRIP_KEYS, () => emptySignal<number>());
  return {
    speedMph: emptySignal(),
    rpm: emptySignal(),
    boostPsi: emptySignal(),
    coolantTempC: emptySignal(),
    fuelLevelPct: emptySignal(),
    rangeMiles: emptySignal(),
    outsideTempC: emptySignal(),
    gear: emptySignal(),
    shiftHint: "none",
    warnings: mapKeys(WARNING_KEYS, () => null),
    trip: mapKeys(TRIP_KEYS, () => null),
    warningSignals,
    tripSignals,
    lastSequence: null,
    rejectedFrameCount: 0,
    rejectionReason: null,
    source,
    dataOrigin: source === "websocket" ? "unknown" : "simulated",
    providerId: source === "websocket" ? "external-websocket" : "browser-simulated-ecoboost",
    connectionState,
    lastFrameAt: 0,
    frameAgeMs: Infinity,
    overallHealth: connectionState === "connected" ? "degraded" : "disconnected",
    faultCount: 0,
    staleCount: 0,
    missingCount: 28,
  };
}

// Missing metadata maps mean all supplied samples were measured at frame["timestamp"].
// Once a map is supplied, each supplied sample must have a trustworthy timestamp.
function applyMetadata<T>(
  signal: SignalValue<T>,
  key: string,
  timestamps: unknown,
  validity: unknown,
  frameTime: number,
  now: number,
  staleMs: number,
  previous: SignalValue<T>,
): SignalValue<T> {
  const sampleTime =
    timestamps === undefined ? frameTime : isRecord(timestamps) ? timestamps[key] : null;
  if (
    typeof sampleTime !== "number" ||
    !Number.isSafeInteger(sampleTime) ||
    sampleTime <= 0 ||
    sampleTime > frameTime
  ) {
    return invalid(signal.raw, 0, "Invalid or absent sample timestamp");
  }
  // Repeated samples keep their measurement time and cannot regain freshness.
  if (previous.updatedAt > sampleTime) return evaluateStaleness(previous, staleMs, now);
  const declared =
    validity === undefined ? undefined : isRecord(validity) ? validity[key] : "invalid";
  if (
    declared !== undefined &&
    declared !== "valid" &&
    declared !== "invalid" &&
    declared !== "missing"
  ) {
    return invalid(signal.raw, sampleTime, "Invalid validity metadata");
  }
  if (declared === "invalid") signal = invalid(signal.raw, sampleTime, "Provider marked invalid");
  if (declared === "missing") signal = emptySignal(signal.raw);
  // A changed value with the same measurement timestamp is inconsistent.
  if (
    previous.updatedAt === sampleTime &&
    previous.status !== "missing" &&
    !Object.is(previous.raw, signal.raw)
  ) {
    return invalid(signal.raw, sampleTime, "Changed sample without a newer timestamp");
  }
  return evaluateStaleness({ ...signal, updatedAt: sampleTime }, staleMs, now);
}

export function processTelemetryFrame(
  frame: RawTelemetryFrame,
  prev: ProcessedTelemetry,
  now: number,
  source: TelemetrySource,
  connectionState: ConnectionState,
): ProcessedTelemetry {
  let rejection: string | null = null;
  if (
    !isRecord(frame) ||
    !Number.isSafeInteger(frame["timestamp"]) ||
    typeof frame["timestamp"] !== "number" ||
    frame["timestamp"] <= 0 ||
    frame["timestamp"] > now + 1000
  ) {
    rejection = "Malformed frame timestamp or envelope";
  } else if (
    !Number.isSafeInteger(frame["sequence"]) ||
    typeof frame["sequence"] !== "number" ||
    frame["sequence"] < 0
  ) {
    rejection = "Missing or malformed sequence";
  } else if (prev.lastSequence !== null && frame["sequence"] <= prev.lastSequence) {
    rejection = "Duplicate or out-of-order sequence";
  } else if (prev.lastFrameAt > frame["timestamp"]) {
    rejection = "Out-of-order frame timestamp";
  } else if (
    [
      frame["warnings"],
      frame["trip"],
      frame["signalTimestamps"],
      frame["signalValidity"],
      frame["warningTimestamps"],
      frame["warningValidity"],
      frame["tripTimestamps"],
      frame["tripValidity"],
    ].some((value) => value !== undefined && value !== null && !isRecord(value))
  ) {
    rejection = "Malformed telemetry container";
  }
  if (
    rejection ||
    typeof frame["timestamp"] !== "number" ||
    typeof frame["sequence"] !== "number"
  ) {
    return {
      ...refreshTelemetryStaleness(prev, now, connectionState),
      rejectedFrameCount: prev.rejectedFrameCount + 1,
      rejectionReason: rejection,
    };
  }
  const frameTime = frame["timestamp"];
  const numeric = mapKeys(
    Object.keys(NUMERIC_SIGNAL_SPECS) as Exclude<SignalKey, "gear">[],
    (key) => {
      const spec = NUMERIC_SIGNAL_SPECS[key];
      return applyMetadata(
        validateNumericSignal(frame[key], spec, frameTime),
        key,
        frame["signalTimestamps"],
        frame["signalValidity"],
        frameTime,
        now,
        spec.staleMs,
        prev[key],
      );
    },
  );
  const gear = applyMetadata(
    validateGearSignal(frame["gear"], frameTime),
    "gear",
    frame["signalTimestamps"],
    frame["signalValidity"],
    frameTime,
    now,
    GEAR_STALE_MS,
    prev.gear,
  );
  const warningSignals = mapKeys(WARNING_KEYS, (key) => {
    const raw = isRecord(frame["warnings"]) ? frame["warnings"][key] : null;
    const signal: SignalValue<boolean> =
      raw === null || raw === undefined
        ? emptySignal(raw)
        : typeof raw === "boolean"
          ? { value: raw, raw, status: "valid", updatedAt: frameTime, ageMs: 0 }
          : invalid(raw, frameTime, "Warning must be boolean or null");
    return applyMetadata(
      signal,
      key,
      frame["warningTimestamps"],
      frame["warningValidity"],
      frameTime,
      now,
      WARNING_STALE_MS,
      prev.warningSignals[key],
    );
  });
  const tripSignals = mapKeys(TRIP_KEYS, (key) =>
    applyMetadata(
      validateNumericSignal(
        isRecord(frame["trip"]) ? frame["trip"][key] : null,
        TRIP_SPECS[key],
        frameTime,
      ),
      key,
      frame["tripTimestamps"],
      frame["tripValidity"],
      frameTime,
      now,
      TRIP_STALE_MS,
      prev.tripSignals[key],
    ),
  );
  const dataOrigin: DataOrigin =
    source !== "websocket"
      ? "simulated"
      : frame["dataOrigin"] === "simulated" || frame["dataOrigin"] === "vehicle"
        ? frame["dataOrigin"]
        : "unknown";
  return summarize({
    ...prev,
    ...numeric,
    gear,
    warningSignals,
    tripSignals,
    warnings: mapKeys(WARNING_KEYS, (key) => warningSignals[key].value),
    trip: mapKeys(TRIP_KEYS, (key) => tripSignals[key].value),
    shiftHint:
      frame["shiftHint"] === "up" || frame["shiftHint"] === "down" ? frame["shiftHint"] : "none",
    source,
    dataOrigin,
    providerId:
      typeof frame["providerId"] === "string" && frame["providerId"].trim()
        ? frame["providerId"]
        : "unlabelled-provider",
    connectionState,
    lastFrameAt: frameTime,
    lastSequence: frame["sequence"],
    frameAgeMs: Math.max(0, now - frameTime),
    rejectionReason: null,
  });
}
export function refreshTelemetryStaleness(
  current: ProcessedTelemetry,
  now: number,
  connectionState: ConnectionState,
): ProcessedTelemetry {
  const numeric = mapKeys(
    Object.keys(NUMERIC_SIGNAL_SPECS) as Exclude<SignalKey, "gear">[],
    (key) => evaluateStaleness(current[key], NUMERIC_SIGNAL_SPECS[key].staleMs, now),
  );
  const warningSignals = mapKeys(WARNING_KEYS, (key) =>
    evaluateStaleness(current.warningSignals[key], WARNING_STALE_MS, now),
  );
  const tripSignals = mapKeys(TRIP_KEYS, (key) =>
    evaluateStaleness(current.tripSignals[key], TRIP_STALE_MS, now),
  );
  return summarize({
    ...current,
    ...numeric,
    gear: evaluateStaleness(current.gear, GEAR_STALE_MS, now),
    warningSignals,
    tripSignals,
    warnings: mapKeys(WARNING_KEYS, (key) => warningSignals[key].value),
    trip: mapKeys(TRIP_KEYS, (key) => tripSignals[key].value),
    connectionState,
    frameAgeMs: current.lastFrameAt > 0 ? Math.max(0, now - current.lastFrameAt) : Infinity,
    shiftHint:
      numeric.rpm.status === "valid" && current.gear.status === "valid"
        ? current.shiftHint
        : "none",
  });
}
function summarize(current: ProcessedTelemetry): ProcessedTelemetry {
  const signals = [
    ...SIGNAL_KEYS.map((key) => current[key]),
    ...Object.values(current.warningSignals),
    ...Object.values(current.tripSignals),
  ];
  const faultCount = signals.filter((signal) => signal.status === "invalid").length;
  const staleCount = signals.filter((signal) => signal.status === "stale").length;
  const missingCount = signals.filter((signal) => signal.status === "missing").length;
  const overallHealth =
    current.connectionState !== "connected"
      ? "disconnected"
      : faultCount > 0
        ? "fault"
        : staleCount + missingCount > 0
          ? "degraded"
          : "healthy";
  return { ...current, faultCount, staleCount, missingCount, overallHealth };
}
