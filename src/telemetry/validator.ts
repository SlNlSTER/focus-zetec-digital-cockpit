import { parseCanDiagnostics } from "./can-diagnostics";
import {
  DOOR_KEYS,
  WARNING_KEYS,
  TRIP_KEYS,
  type AutoStartStopStatus,
  type ConnectionState,
  type CruiseControlStatus,
  type DataOrigin,
  type EnumSignalKey,
  type GearValue,
  type HeadlightStatus,
  type IgnitionStatus,
  type NumericSignalKey,
  type ProcessedTelemetry,
  type RawTelemetryFrame,
  type SignalDerivation,
  type SignalKey,
  type SignalValue,
  type TelemetrySource,
  type TripComputerData,
  type VehicleWarningMessage,
  type WarningLightsState,
} from "./types";

export interface SignalSpec {
  min: number;
  max: number;
  staleMs: number;
}
export const NUMERIC_SIGNAL_SPECS: Record<NumericSignalKey, SignalSpec> = {
  speedMph: { min: 0, max: 160, staleMs: 1500 },
  rpm: { min: 0, max: 8000, staleMs: 1500 },
  boostPsi: { min: -15, max: 25, staleMs: 1500 },
  coolantTempC: { min: -40, max: 150, staleMs: 5000 },
  fuelLevelPct: { min: 0, max: 100, staleMs: 5000 },
  rangeMiles: { min: 0, max: 999, staleMs: 5000 },
  outsideTempC: { min: -40, max: 65, staleMs: 10000 },
  intakeMapKpa: { min: 10, max: 300, staleMs: 1500 },
  barometricPressureKpa: { min: 50, max: 120, staleMs: 10000 },
  engineLoadPct: { min: 0, max: 100, staleMs: 1500 },
  throttlePositionPct: { min: 0, max: 100, staleMs: 1500 },
  controlModuleVoltageV: { min: 6, max: 18, staleMs: 5000 },
};
export const GEAR_STALE_MS = 1500;
export const IGNITION_STALE_MS = 1500;
export const STATUS_STALE_MS = 5000;
export const WARNING_STALE_MS = 1500;
export const DOOR_STALE_MS = 5000;
export const TRIP_STALE_MS = 10000;
export const MESSAGES_STALE_MS = 5000;

const VALID_GEARS = new Set(["P", "R", "N", "1", "2", "3", "4", "5", "6"]);
const VALID_IGNITION = new Set<IgnitionStatus>(["off", "accessory", "on", "crank"]);
const VALID_HEADLIGHTS = new Set<HeadlightStatus>(["off", "sidelights", "dipped", "auto", "mainBeam"]);
const VALID_CRUISE = new Set<CruiseControlStatus>(["off", "standby", "active", "limiter"]);
const VALID_START_STOP = new Set<AutoStartStopStatus>(["off", "ready", "active", "inhibited"]);
const VALID_SEVERITIES = new Set(["info", "warning", "critical"]);

export const ENUM_STALE_MS: Record<EnumSignalKey, number> = {
  gear: GEAR_STALE_MS,
  ignitionStatus: IGNITION_STALE_MS,
  headlightStatus: STATUS_STALE_MS,
  cruiseControlStatus: STATUS_STALE_MS,
  autoStartStopStatus: STATUS_STALE_MS,
};
const NUMERIC_KEYS = Object.keys(NUMERIC_SIGNAL_SPECS) as NumericSignalKey[];
const SIGNAL_KEYS: SignalKey[] = [
  ...NUMERIC_KEYS,
  "gear",
  "ignitionStatus",
  "headlightStatus",
  "cruiseControlStatus",
  "autoStartStopStatus",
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
function validateEnumSignal<T extends string>(
  raw: unknown,
  allowed: Set<T>,
  label: string,
  now: number,
): SignalValue<T> {
  if (raw === undefined || raw === null) return emptySignal(raw);
  if (typeof raw !== "string" || !allowed.has(raw as T))
    return invalid(raw, now, `Invalid ${label}`);
  return { value: raw as T, raw, status: "valid", updatedAt: now, ageMs: 0 };
}
function validateMessages(
  raw: unknown,
  frameTime: number,
): { messages: VehicleWarningMessage[]; signal: SignalValue<number> } {
  if (raw === undefined || raw === null) {
    return { messages: [], signal: emptySignal(raw) };
  }
  if (!Array.isArray(raw)) {
    return { messages: [], signal: invalid(raw, frameTime, "Messages must be an array or null") };
  }
  const parsed: VehicleWarningMessage[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      return { messages: [], signal: invalid(raw, frameTime, "Malformed warning message entry") };
    }
    const id = item["id"];
    const code = item["code"];
    const severity = item["severity"];
    const title = item["title"];
    const detail = item["detail"];
    const active = item["active"];
    const timestamp = item["timestamp"];
    if (
      typeof id !== "string" ||
      !id.trim() ||
      typeof code !== "string" ||
      !code.trim() ||
      typeof severity !== "string" ||
      !VALID_SEVERITIES.has(severity) ||
      typeof title !== "string" ||
      !title.trim() ||
      (detail !== undefined && detail !== null && typeof detail !== "string") ||
      typeof active !== "boolean" ||
      typeof timestamp !== "number" ||
      !Number.isSafeInteger(timestamp) ||
      timestamp <= 0 ||
      timestamp > frameTime
    ) {
      return { messages: [], signal: invalid(raw, frameTime, "Invalid warning message fields") };
    }
    parsed.push({
      id,
      code,
      severity: severity as VehicleWarningMessage["severity"],
      title,
      detail: detail ?? null,
      active,
      timestamp,
    });
  }
  return {
    messages: parsed,
    signal: { value: parsed.length, raw, status: "valid", updatedAt: frameTime, ageMs: 0 },
  };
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
  const doorSignals = mapKeys(DOOR_KEYS, () => emptySignal<boolean>());
  const tripSignals = mapKeys(TRIP_KEYS, () => emptySignal<number>());
  const dataOrigin: DataOrigin =
    source === "websocket" ? "unknown" : source === "recorded" ? "recorded" : "simulated";
  const providerId =
    source === "websocket"
      ? "external-websocket"
      : source === "recorded"
        ? "recorded-provider"
        : "browser-simulated-ecoboost";
  return {
    speedMph: emptySignal(),
    canDiagnostics: null,
    rpm: emptySignal(),
    boostPsi: emptySignal(),
    coolantTempC: emptySignal(),
    fuelLevelPct: emptySignal(),
    rangeMiles: emptySignal(),
    outsideTempC: emptySignal(),
    gear: emptySignal(),
    shiftHint: "none",
    ignitionStatus: emptySignal(),
    intakeMapKpa: emptySignal(),
    barometricPressureKpa: emptySignal(),
    engineLoadPct: emptySignal(),
    throttlePositionPct: emptySignal(),
    controlModuleVoltageV: emptySignal(),
    headlightStatus: emptySignal(),
    cruiseControlStatus: emptySignal(),
    autoStartStopStatus: emptySignal(),
    warnings: mapKeys(WARNING_KEYS, () => null),
    doors: mapKeys(DOOR_KEYS, () => null),
    trip: mapKeys(TRIP_KEYS, () => null),
    tripCounters: null,
    warningSignals,
    doorSignals,
    tripSignals,
    messages: [],
    messagesSignal: emptySignal(),
    lastSequence: null,
    rejectedFrameCount: 0,
    rejectionReason: null,
    source,
    dataOrigin,
    providerId,
    connectionState,
    lastFrameAt: 0,
    frameAgeMs: Infinity,
    overallHealth: connectionState === "connected" ? "degraded" : "disconnected",
    faultCount: 0,
    staleCount: 0,
    missingCount: SIGNAL_KEYS.length + WARNING_KEYS.length + DOOR_KEYS.length + TRIP_KEYS.length,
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
  derivation?: SignalDerivation,
): SignalValue<T> {
  const declared =
    validity === undefined ? undefined : isRecord(validity) ? validity[key] : "invalid";
  if (
    declared !== undefined &&
    declared !== "valid" &&
    declared !== "invalid" &&
    declared !== "missing"
  ) {
    return invalid(signal.raw, 0, "Invalid validity metadata");
  }
  // Missing measurements have no valid sample and must never receive a refreshed timestamp.
  if (declared === "missing" || (declared === undefined && signal.status === "missing")) {
    if (isRecord(timestamps) && key in timestamps && timestamps[key] !== undefined && timestamps[key] !== null) {
      const explicitTime = timestamps[key];
      if (
        typeof explicitTime !== "number" ||
        !Number.isSafeInteger(explicitTime) ||
        explicitTime <= 0 ||
        explicitTime > frameTime
      ) {
        return invalid(signal.raw, 0, "Invalid sample timestamp");
      }
    }
    return emptySignal(signal.raw);
  }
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
  if (declared === "valid" && signal.value === null) {
    return invalid(signal.raw, sampleTime, "Unavailable sample marked valid");
  }
  // Repeated samples keep their measurement time and cannot regain freshness.
  if (previous.updatedAt > sampleTime) return evaluateStaleness(previous, staleMs, now);
  if (declared === "invalid") signal = invalid(signal.raw, sampleTime, "Provider marked invalid");
  // A changed value with the same measurement timestamp is inconsistent.
  if (
    derivation !== "calculated" &&
    previous.updatedAt === sampleTime &&
    previous.status !== "missing" &&
    !Object.is(previous.raw, signal.raw)
  ) {
    return invalid(signal.raw, sampleTime, "Changed sample without a newer timestamp");
  }
  const stamped: SignalValue<T> = {
    ...signal,
    updatedAt: sampleTime,
    ...(derivation ? { derivation } : {}),
  };
  return evaluateStaleness(stamped, staleMs, now);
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
      frame["doors"],
      frame["trip"],
      frame["signalTimestamps"],
      frame["signalValidity"],
      frame["warningTimestamps"],
      frame["warningValidity"],
      frame["doorTimestamps"],
      frame["doorValidity"],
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
  const providerId =
    typeof frame["providerId"] === "string" && frame["providerId"].trim()
      ? frame["providerId"]
      : "unlabelled-provider";
  const dataOrigin: DataOrigin =
    source === "recorded"
      ? "recorded"
      : source !== "websocket"
      ? "simulated"
      : frame["dataOrigin"] === "simulated" ||
          frame["dataOrigin"] === "recorded" ||
          frame["dataOrigin"] === "vehicle"
        ? frame["dataOrigin"]
        : "unknown";
  const calculatedSet = new Set<string>(
    Array.isArray(frame["calculatedSignals"])
      ? frame["calculatedSignals"].filter((item): item is string => typeof item === "string")
      : [],
  );
  const defaultDerivation: SignalDerivation | undefined =
    dataOrigin === "simulated"
      ? "simulated"
      : dataOrigin === "recorded" && providerId.startsWith("recorded:can-replay:")
        ? "decoded"
        : undefined;
  const derivationFor = (fullKey: string): SignalDerivation | undefined =>
    calculatedSet.has(fullKey) ? "calculated" : defaultDerivation;
  const numeric = mapKeys(NUMERIC_KEYS, (key) => {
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
      derivationFor(key),
    );
  });
  const gear = applyMetadata(
    validateGearSignal(frame["gear"], frameTime),
    "gear",
    frame["signalTimestamps"],
    frame["signalValidity"],
    frameTime,
    now,
    GEAR_STALE_MS,
    prev.gear,
    derivationFor("gear"),
  );
  const ignitionStatus = applyMetadata(
    validateEnumSignal(frame["ignitionStatus"], VALID_IGNITION, "ignition status", frameTime),
    "ignitionStatus",
    frame["signalTimestamps"],
    frame["signalValidity"],
    frameTime,
    now,
    IGNITION_STALE_MS,
    prev.ignitionStatus,
    derivationFor("ignitionStatus"),
  );
  const headlightStatus = applyMetadata(
    validateEnumSignal(frame["headlightStatus"], VALID_HEADLIGHTS, "headlight status", frameTime),
    "headlightStatus",
    frame["signalTimestamps"],
    frame["signalValidity"],
    frameTime,
    now,
    STATUS_STALE_MS,
    prev.headlightStatus,
    derivationFor("headlightStatus"),
  );
  const cruiseControlStatus = applyMetadata(
    validateEnumSignal(frame["cruiseControlStatus"], VALID_CRUISE, "cruise control status", frameTime),
    "cruiseControlStatus",
    frame["signalTimestamps"],
    frame["signalValidity"],
    frameTime,
    now,
    STATUS_STALE_MS,
    prev.cruiseControlStatus,
    derivationFor("cruiseControlStatus"),
  );
  const autoStartStopStatus = applyMetadata(
    validateEnumSignal(frame["autoStartStopStatus"], VALID_START_STOP, "auto start-stop status", frameTime),
    "autoStartStopStatus",
    frame["signalTimestamps"],
    frame["signalValidity"],
    frameTime,
    now,
    STATUS_STALE_MS,
    prev.autoStartStopStatus,
    derivationFor("autoStartStopStatus"),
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
      derivationFor(`warnings.${key}`),
    );
  });
  const doorSignals = mapKeys(DOOR_KEYS, (key) => {
    const raw = isRecord(frame["doors"]) ? frame["doors"][key] : null;
    const signal: SignalValue<boolean> =
      raw === null || raw === undefined
        ? emptySignal(raw)
        : typeof raw === "boolean"
          ? { value: raw, raw, status: "valid", updatedAt: frameTime, ageMs: 0 }
          : invalid(raw, frameTime, "Door status must be boolean or null");
    return applyMetadata(
      signal,
      key,
      frame["doorTimestamps"],
      frame["doorValidity"],
      frameTime,
      now,
      DOOR_STALE_MS,
      prev.doorSignals[key],
      derivationFor(`doors.${key}`),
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
      derivationFor(`trip.${key}`),
    ),
  );
  const validatedMessages = validateMessages(frame["messages"], frameTime);
  const messagesSignal = evaluateStaleness(validatedMessages.signal, MESSAGES_STALE_MS, now);
  const activeMessages = messagesSignal.status === "valid" ? validatedMessages.messages : [];
  return summarize({
    ...prev,
    ...numeric,
    canDiagnostics:
      dataOrigin === "recorded" && providerId.startsWith("recorded:can-replay:")
        ? frame["canDiagnostics"] === null || frame["canDiagnostics"] === undefined
          ? providerId === prev.providerId && prev.canDiagnostics
            ? { ...prev.canDiagnostics, events: [] }
            : null
          : parseCanDiagnostics(frame["canDiagnostics"], frameTime)
        : null,
    gear,
    ignitionStatus,
    headlightStatus,
    cruiseControlStatus,
    autoStartStopStatus,
    warningSignals,
    doorSignals,
    tripSignals,
    warnings: mapKeys(WARNING_KEYS, (key) => warningSignals[key].value),
    doors: mapKeys(DOOR_KEYS, (key) => doorSignals[key].value),
    trip: mapKeys(TRIP_KEYS, (key) => tripSignals[key].value),
    messages: activeMessages,
    messagesSignal,
    shiftHint:
      frame["shiftHint"] === "up" || frame["shiftHint"] === "down" ? frame["shiftHint"] : "none",
    source,
    dataOrigin,
    providerId,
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
  const numeric = mapKeys(NUMERIC_KEYS, (key) =>
    evaluateStaleness(current[key], NUMERIC_SIGNAL_SPECS[key].staleMs, now),
  );
  const warningSignals = mapKeys(WARNING_KEYS, (key) =>
    evaluateStaleness(current.warningSignals[key], WARNING_STALE_MS, now),
  );
  const doorSignals = mapKeys(DOOR_KEYS, (key) =>
    evaluateStaleness(current.doorSignals[key], DOOR_STALE_MS, now),
  );
  const tripSignals = mapKeys(TRIP_KEYS, (key) =>
    evaluateStaleness(current.tripSignals[key], TRIP_STALE_MS, now),
  );
  const messagesSignal = evaluateStaleness(current.messagesSignal, MESSAGES_STALE_MS, now);
  return summarize({
    ...current,
    ...numeric,
    gear: evaluateStaleness(current.gear, GEAR_STALE_MS, now),
    ignitionStatus: evaluateStaleness(current.ignitionStatus, IGNITION_STALE_MS, now),
    headlightStatus: evaluateStaleness(current.headlightStatus, STATUS_STALE_MS, now),
    cruiseControlStatus: evaluateStaleness(current.cruiseControlStatus, STATUS_STALE_MS, now),
    autoStartStopStatus: evaluateStaleness(current.autoStartStopStatus, STATUS_STALE_MS, now),
    warningSignals,
    doorSignals,
    tripSignals,
    warnings: mapKeys(WARNING_KEYS, (key) => warningSignals[key].value),
    doors: mapKeys(DOOR_KEYS, (key) => doorSignals[key].value),
    trip: mapKeys(TRIP_KEYS, (key) => tripSignals[key].value),
    messages: messagesSignal.status === "valid" ? current.messages : [],
    messagesSignal,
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
    ...Object.values(current.doorSignals),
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
