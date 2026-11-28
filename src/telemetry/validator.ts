import {
  DEFAULT_WARNINGS,
  type ConnectionState,
  type DataOrigin,
  type GearValue,
  type ProcessedTelemetry,
  type RawTelemetryFrame,
  type ShiftHint,
  type SignalKey,
  type SignalValue,
  type TelemetryHealth,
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
const VALID_GEARS = new Set<GearValue>(["P", "R", "N", "1", "2", "3", "4", "5", "6"]);

export function validateNumericSignal(
  raw: unknown,
  spec: SignalSpec,
  now: number,
  prev?: SignalValue<number>,
  preserveLastOnMissing = false,
): SignalValue<number> {
  if (raw === undefined || raw === null) {
    if (preserveLastOnMissing && prev && prev.status === "valid") {
      const ageMs = Math.max(0, now - prev.updatedAt);
      if (ageMs > spec.staleMs) {
        return {
          value: null,
          raw: prev.raw,
          status: "stale",
          updatedAt: prev.updatedAt,
          ageMs,
          reason: `Stale (${Math.round(ageMs)}ms)`,
        };
      }
      return { ...prev, ageMs };
    }
    return {
      value: null,
      raw,
      status: "missing",
      updatedAt: prev?.updatedAt ?? 0,
      ageMs: prev?.updatedAt ? Math.max(0, now - prev.updatedAt) : Infinity,
      reason: "Signal missing",
    };
  }

  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return {
      value: null,
      raw,
      status: "invalid",
      updatedAt: now,
      ageMs: 0,
      reason: "Non-numeric or NaN",
    };
  }

  if (raw < spec.min || raw > spec.max) {
    return {
      value: null,
      raw,
      status: "invalid",
      updatedAt: now,
      ageMs: 0,
      reason: `Out of range (${spec.min}..${spec.max})`,
    };
  }

  return {
    value: raw,
    raw,
    status: "valid",
    updatedAt: now,
    ageMs: 0,
  };
}

export function validateGearSignal(
  raw: unknown,
  now: number,
  prev?: SignalValue<GearValue>,
  preserveLastOnMissing = false,
): SignalValue<GearValue> {
  if (raw === undefined || raw === null) {
    if (preserveLastOnMissing && prev && prev.status === "valid") {
      const ageMs = Math.max(0, now - prev.updatedAt);
      if (ageMs > GEAR_STALE_MS) {
        return {
          value: null,
          raw: prev.raw,
          status: "stale",
          updatedAt: prev.updatedAt,
          ageMs,
          reason: `Stale (${Math.round(ageMs)}ms)`,
        };
      }
      return { ...prev, ageMs };
    }
    return {
      value: null,
      raw,
      status: "missing",
      updatedAt: prev?.updatedAt ?? 0,
      ageMs: prev?.updatedAt ? Math.max(0, now - prev.updatedAt) : Infinity,
      reason: "Gear missing",
    };
  }

  const normalized = typeof raw === "number" ? String(raw) : raw;
  if (typeof normalized !== "string" || !VALID_GEARS.has(normalized as GearValue)) {
    return {
      value: null,
      raw,
      status: "invalid",
      updatedAt: now,
      ageMs: 0,
      reason: "Invalid gear value",
    };
  }

  return {
    value: normalized as GearValue,
    raw: normalized,
    status: "valid",
    updatedAt: now,
    ageMs: 0,
  };
}

export function evaluateStaleness<T>(
  signal: SignalValue<T>,
  staleMs: number,
  now: number,
): SignalValue<T> {
  if (signal.status === "invalid" || signal.status === "missing") {
    return {
      ...signal,
      ageMs: signal.updatedAt > 0 ? Math.max(0, now - signal.updatedAt) : Infinity,
    };
  }
  const ageMs = Math.max(0, now - signal.updatedAt);
  if (ageMs > staleMs) {
    return {
      value: null,
      raw: signal.raw,
      status: "stale",
      updatedAt: signal.updatedAt,
      ageMs,
      reason: `Stale (${Math.round(ageMs)}ms)`,
    };
  }
  return { ...signal, ageMs };
}

export function createEmptyProcessedTelemetry(
  source: TelemetrySource,
  connectionState: ConnectionState,
  now: number,
): ProcessedTelemetry {
  const missingNum = (): SignalValue<number> => ({
    value: null,
    raw: undefined,
    status: "missing",
    updatedAt: 0,
    ageMs: Infinity,
    reason: "Awaiting telemetry",
  });
  const missingGear: SignalValue<GearValue> = {
    value: null,
    raw: undefined,
    status: "missing",
    updatedAt: 0,
    ageMs: Infinity,
    reason: "Awaiting telemetry",
  };

  return {
    speedMph: missingNum(),
    rpm: missingNum(),
    boostPsi: missingNum(),
    coolantTempC: missingNum(),
    fuelLevelPct: missingNum(),
    rangeMiles: missingNum(),
    outsideTempC: missingNum(),
    gear: missingGear,
    shiftHint: "none",
    warnings: { ...DEFAULT_WARNINGS },
    trip: {
      odometerMiles: 48214.6,
      tripAMiles: 0,
      tripBMiles: 0,
      avgMpg: 46.8,
      instantMpg: 0,
      avgSpeedMph: 0,
      driveTimeSec: 0,
    },
    source,
    dataOrigin: source === "websocket" ? "unknown" : "simulated",
    providerId:
      source === "websocket" ? "external-websocket" : "browser-simulated-ecoboost",
    connectionState,
    lastFrameAt: 0,
    frameAgeMs: Infinity,
    overallHealth: connectionState === "connected" ? "degraded" : "disconnected",
    faultCount: 0,
    staleCount: 0,
    missingCount: 8,
  };
}

export function processTelemetryFrame(
  frame: RawTelemetryFrame,
  prev: ProcessedTelemetry,
  now: number,
  source: TelemetrySource,
  connectionState: ConnectionState,
): ProcessedTelemetry {
  const frameTimestamp =
    typeof frame.timestamp === "number" && Number.isFinite(frame.timestamp)
      ? frame.timestamp
      : now;
  const effectiveTime = Math.min(frameTimestamp, now);

  const speedMph = evaluateStaleness(
    validateNumericSignal(frame.speedMph, NUMERIC_SIGNAL_SPECS.speedMph, effectiveTime, prev.speedMph),
    NUMERIC_SIGNAL_SPECS.speedMph.staleMs,
    now,
  );
  const rpm = evaluateStaleness(
    validateNumericSignal(frame.rpm, NUMERIC_SIGNAL_SPECS.rpm, effectiveTime, prev.rpm),
    NUMERIC_SIGNAL_SPECS.rpm.staleMs,
    now,
  );
  const boostPsi = evaluateStaleness(
    validateNumericSignal(frame.boostPsi, NUMERIC_SIGNAL_SPECS.boostPsi, effectiveTime, prev.boostPsi),
    NUMERIC_SIGNAL_SPECS.boostPsi.staleMs,
    now,
  );
  const coolantTempC = evaluateStaleness(
    validateNumericSignal(
      frame.coolantTempC,
      NUMERIC_SIGNAL_SPECS.coolantTempC,
      effectiveTime,
      prev.coolantTempC,
    ),
    NUMERIC_SIGNAL_SPECS.coolantTempC.staleMs,
    now,
  );
  const fuelLevelPct = evaluateStaleness(
    validateNumericSignal(
      frame.fuelLevelPct,
      NUMERIC_SIGNAL_SPECS.fuelLevelPct,
      effectiveTime,
      prev.fuelLevelPct,
    ),
    NUMERIC_SIGNAL_SPECS.fuelLevelPct.staleMs,
    now,
  );
  const rangeMiles = evaluateStaleness(
    validateNumericSignal(
      frame.rangeMiles,
      NUMERIC_SIGNAL_SPECS.rangeMiles,
      effectiveTime,
      prev.rangeMiles,
    ),
    NUMERIC_SIGNAL_SPECS.rangeMiles.staleMs,
    now,
  );
  const outsideTempC = evaluateStaleness(
    validateNumericSignal(
      frame.outsideTempC,
      NUMERIC_SIGNAL_SPECS.outsideTempC,
      effectiveTime,
      prev.outsideTempC,
    ),
    NUMERIC_SIGNAL_SPECS.outsideTempC.staleMs,
    now,
  );
  const gear = evaluateStaleness(
    validateGearSignal(frame.gear, effectiveTime, prev.gear),
    GEAR_STALE_MS,
    now,
  );

  const shiftHint: ShiftHint =
    frame.shiftHint === "up" || frame.shiftHint === "down" || frame.shiftHint === "none"
      ? frame.shiftHint
      : "none";

  const warnings: WarningLightsState = {
    ...DEFAULT_WARNINGS,
    ...frame.warnings,
    coolantTemp:
      Boolean(frame.warnings?.coolantTemp) ||
      (coolantTempC.status === "valid" && (coolantTempC.value ?? 0) >= 112),
    lowFuel:
      Boolean(frame.warnings?.lowFuel) ||
      (fuelLevelPct.status === "valid" && (fuelLevelPct.value ?? 100) <= 14),
  };

  const trip: TripComputerData = {
    odometerMiles: finiteOr(frame.trip?.odometerMiles, prev.trip.odometerMiles),
    tripAMiles: finiteOr(frame.trip?.tripAMiles, prev.trip.tripAMiles),
    tripBMiles: finiteOr(frame.trip?.tripBMiles, prev.trip.tripBMiles),
    avgMpg: finiteOr(frame.trip?.avgMpg, prev.trip.avgMpg),
    instantMpg: finiteOr(frame.trip?.instantMpg, prev.trip.instantMpg),
    avgSpeedMph: finiteOr(frame.trip?.avgSpeedMph, prev.trip.avgSpeedMph),
    driveTimeSec: finiteOr(frame.trip?.driveTimeSec, prev.trip.driveTimeSec),
  };

  const signals = [
    speedMph,
    rpm,
    boostPsi,
    coolantTempC,
    fuelLevelPct,
    rangeMiles,
    outsideTempC,
    gear,
  ];

  let faultCount = 0;
  let staleCount = 0;
  let missingCount = 0;
  for (const sig of signals) {
    if (sig.status === "invalid") faultCount += 1;
    else if (sig.status === "stale") staleCount += 1;
    else if (sig.status === "missing") missingCount += 1;
  }

  const frameAgeMs = Math.max(0, now - effectiveTime);
  const overallHealth = computeOverallHealth(
    connectionState,
    faultCount,
    staleCount,
    missingCount,
  );

  const dataOrigin: DataOrigin =
    frame.dataOrigin === "simulated" || frame.dataOrigin === "vehicle"
      ? frame.dataOrigin
      : source === "websocket"
        ? "unknown"
        : "simulated";
  const providerId =
    typeof frame.providerId === "string" && frame.providerId.trim().length > 0
      ? frame.providerId
      : source === "websocket"
        ? "external-websocket"
        : "browser-simulated-ecoboost";

  return {
    speedMph,
    rpm,
    boostPsi,
    coolantTempC,
    fuelLevelPct,
    rangeMiles,
    outsideTempC,
    gear,
    shiftHint,
    warnings,
    trip,
    source,
    dataOrigin,
    providerId,
    connectionState,
    lastFrameAt: effectiveTime,
    frameAgeMs,
    overallHealth,
    faultCount,
    staleCount,
    missingCount,
  };
}

export function refreshTelemetryStaleness(
  current: ProcessedTelemetry,
  now: number,
  connectionState: ConnectionState,
): ProcessedTelemetry {
  const speedMph = evaluateStaleness(current.speedMph, NUMERIC_SIGNAL_SPECS.speedMph.staleMs, now);
  const rpm = evaluateStaleness(current.rpm, NUMERIC_SIGNAL_SPECS.rpm.staleMs, now);
  const boostPsi = evaluateStaleness(current.boostPsi, NUMERIC_SIGNAL_SPECS.boostPsi.staleMs, now);
  const coolantTempC = evaluateStaleness(
    current.coolantTempC,
    NUMERIC_SIGNAL_SPECS.coolantTempC.staleMs,
    now,
  );
  const fuelLevelPct = evaluateStaleness(
    current.fuelLevelPct,
    NUMERIC_SIGNAL_SPECS.fuelLevelPct.staleMs,
    now,
  );
  const rangeMiles = evaluateStaleness(
    current.rangeMiles,
    NUMERIC_SIGNAL_SPECS.rangeMiles.staleMs,
    now,
  );
  const outsideTempC = evaluateStaleness(
    current.outsideTempC,
    NUMERIC_SIGNAL_SPECS.outsideTempC.staleMs,
    now,
  );
  const gear = evaluateStaleness(current.gear, GEAR_STALE_MS, now);

  const signals = [
    speedMph,
    rpm,
    boostPsi,
    coolantTempC,
    fuelLevelPct,
    rangeMiles,
    outsideTempC,
    gear,
  ];

  let faultCount = 0;
  let staleCount = 0;
  let missingCount = 0;
  for (const sig of signals) {
    if (sig.status === "invalid") faultCount += 1;
    else if (sig.status === "stale") staleCount += 1;
    else if (sig.status === "missing") missingCount += 1;
  }

  const frameAgeMs = current.lastFrameAt > 0 ? Math.max(0, now - current.lastFrameAt) : Infinity;
  const overallHealth = computeOverallHealth(
    connectionState,
    faultCount,
    staleCount,
    missingCount,
  );

  return {
    ...current,
    speedMph,
    rpm,
    boostPsi,
    coolantTempC,
    fuelLevelPct,
    rangeMiles,
    outsideTempC,
    gear,
    connectionState,
    frameAgeMs,
    overallHealth,
    faultCount,
    staleCount,
    missingCount,
  };
}

function computeOverallHealth(
  connectionState: ConnectionState,
  faultCount: number,
  staleCount: number,
  missingCount: number,
): TelemetryHealth {
  if (connectionState === "disconnected" || connectionState === "error") {
    return "disconnected";
  }
  if (faultCount > 0) return "fault";
  if (staleCount > 0 || missingCount > 0) return "degraded";
  return "healthy";
}

function finiteOr(candidate: unknown, fallback: number): number {
  return typeof candidate === "number" && Number.isFinite(candidate) ? candidate : fallback;
}