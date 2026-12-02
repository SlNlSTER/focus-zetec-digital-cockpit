import type { IgnitionStatus, ProcessedTelemetry, SignalValue, TripCounterSummary } from "./types";
import { evaluateStaleness, TRIP_STALE_MS } from "./validator";

export const MAX_TRIP_SPEED_GAP_MS = 1500;

interface CounterOffset {
  distanceMiles: number;
  driveTimeMs: number;
}

function emptyCounter(): TripCounterSummary {
  return {
    distanceMiles: null,
    driveTimeSec: null,
    avgSpeedMph: null,
    updatedAt: 0,
    calculated: false,
  };
}

/**
 * Offline calculated trip distance, average speed, and drive time with
 * independent Trip A and Trip B counters. Integrates valid speed over
 * recording timestamps only — never wall-clock time or fabricated fuel data.
 */
export class OfflineTripTracker {
  private totalDistanceMiles = 0;
  private totalDriveTimeMs = 0;
  private hasValidSample = false;
  private lastRecordingMs: number | null = null;
  private lastSpeedMph: number | null = null;
  private lastSampleTimestamp = 0;
  private lastBackendElapsedMs: number | null = null;
  private lastBackendDistanceMiles: number | null = null;
  private tripAOffset: CounterOffset = { distanceMiles: 0, driveTimeMs: 0 };
  private tripBOffset: CounterOffset = { distanceMiles: 0, driveTimeMs: 0 };

  resetAll(): void {
    this.totalDistanceMiles = 0;
    this.totalDriveTimeMs = 0;
    this.hasValidSample = false;
    this.lastRecordingMs = null;
    this.lastSpeedMph = null;
    this.lastSampleTimestamp = 0;
    this.lastBackendElapsedMs = null;
    this.lastBackendDistanceMiles = null;
    this.tripAOffset = { distanceMiles: 0, driveTimeMs: 0 };
    this.tripBOffset = { distanceMiles: 0, driveTimeMs: 0 };
  }

  resetCounter(which: "tripA" | "tripB"): void {
    const snapshot: CounterOffset = {
      distanceMiles: this.totalDistanceMiles,
      driveTimeMs: this.totalDriveTimeMs,
    };
    if (which === "tripA") {
      this.tripAOffset = snapshot;
    } else {
      this.tripBOffset = snapshot;
    }
  }

  /** Direct recording-timestamp integration for browser-side offline CSV/JSON recordings. */
  recordSpeedSample(
    recordingMs: number,
    speedMph: number | null,
    sampleTimestamp: number,
    ignitionStatus?: IgnitionStatus | null,
  ): void {
    if (
      speedMph === null ||
      !Number.isFinite(speedMph) ||
      speedMph < 0 ||
      speedMph > 160
    ) {
      this.lastRecordingMs = null;
      this.lastSpeedMph = null;
      return;
    }

    if (this.lastRecordingMs !== null && this.lastSpeedMph !== null) {
      const dtMs = recordingMs - this.lastRecordingMs;
      if (dtMs > 0 && dtMs <= MAX_TRIP_SPEED_GAP_MS && ignitionStatus !== "off") {
        const avgSegMph = (this.lastSpeedMph + speedMph) * 0.5;
        this.totalDistanceMiles += avgSegMph * (dtMs / 3_600_000);
        this.totalDriveTimeMs += dtMs;
      }
    }

    this.hasValidSample = true;
    this.lastRecordingMs = recordingMs;
    this.lastSpeedMph = speedMph;
    this.lastSampleTimestamp = sampleTimestamp;
  }

  /** Syncs cumulative backend-calculated trip values while preserving independent A/B resets. */
  syncBackendCalculated(
    cumulativeMiles: number | null,
    cumulativeDriveSec: number | null,
    sampleTimestamp: number,
    elapsedMs?: number | null,
  ): void {
    const restartedByElapsed =
      elapsedMs !== undefined &&
      elapsedMs !== null &&
      this.lastBackendElapsedMs !== null &&
      elapsedMs + 50 < this.lastBackendElapsedMs;
    const restartedByDistance =
      cumulativeMiles !== null &&
      this.lastBackendDistanceMiles !== null &&
      cumulativeMiles + 0.005 < this.lastBackendDistanceMiles;

    if (restartedByElapsed || restartedByDistance) {
      this.resetAll();
    }
    if (elapsedMs !== undefined && elapsedMs !== null) {
      this.lastBackendElapsedMs = elapsedMs;
    }
    if (cumulativeMiles === null || cumulativeDriveSec === null || sampleTimestamp <= 0) {
      return;
    }
    this.totalDistanceMiles = cumulativeMiles;
    this.totalDriveTimeMs = cumulativeDriveSec * 1000;
    this.lastBackendDistanceMiles = cumulativeMiles;
    this.lastSampleTimestamp = sampleTimestamp;
    this.hasValidSample = true;
  }

  getCounters(): { tripA: TripCounterSummary; tripB: TripCounterSummary } {
    if (!this.hasValidSample || this.lastSampleTimestamp <= 0) {
      return { tripA: emptyCounter(), tripB: emptyCounter() };
    }
    return {
      tripA: this.buildCounter(this.tripAOffset),
      tripB: this.buildCounter(this.tripBOffset),
    };
  }

  private buildCounter(offset: CounterOffset): TripCounterSummary {
    const dist = Math.max(0, this.totalDistanceMiles - offset.distanceMiles);
    const timeMs = Math.max(0, this.totalDriveTimeMs - offset.driveTimeMs);
    const driveTimeSec = Math.round(timeMs / 1000);
    const avgSpeedMph =
      timeMs > 0 ? Math.min(160, Math.max(0, Math.round(dist / (timeMs / 3_600_000)))) : 0;
    return {
      distanceMiles: Number(dist.toFixed(3)),
      driveTimeSec,
      avgSpeedMph,
      updatedAt: this.lastSampleTimestamp,
      calculated: true,
    };
  }

  /**
   * Applies independent calculated Trip A / Trip B counters onto a processed recorded frame
   * without overwriting decoded odometer or fabricating fuel economy.
   */
  applyToProcessed(processed: ProcessedTelemetry, now: number): ProcessedTelemetry {
    if (processed.dataOrigin !== "recorded") {
      return { ...processed, tripCounters: null };
    }
    if (!this.hasValidSample || this.lastSampleTimestamp <= 0) {
      return { ...processed, tripCounters: null };
    }

    const { tripA, tripB } = this.getCounters();
    const makeCalcSignal = (
      existing: SignalValue<number>,
      value: number | null,
      allowOverrideCalculated: boolean,
    ): SignalValue<number> => {
      if (existing.status === "valid" && existing.derivation !== "calculated" && !allowOverrideCalculated) {
        return existing;
      }
      if (value === null) return existing;
      return evaluateStaleness(
        {
          value,
          raw: value,
          status: "valid",
          updatedAt: this.lastSampleTimestamp,
          ageMs: 0,
          derivation: "calculated",
        },
        TRIP_STALE_MS,
        now,
      );
    };

    const tripSignals = {
      ...processed.tripSignals,
      tripAMiles: makeCalcSignal(processed.tripSignals.tripAMiles, tripA.distanceMiles, false),
      tripBMiles: makeCalcSignal(processed.tripSignals.tripBMiles, tripB.distanceMiles, false),
      avgSpeedMph: makeCalcSignal(processed.tripSignals.avgSpeedMph, tripB.avgSpeedMph, false),
      driveTimeSec: makeCalcSignal(processed.tripSignals.driveTimeSec, tripA.driveTimeSec, false),
    };
    const trip = {
      ...processed.trip,
      tripAMiles: tripSignals.tripAMiles.value,
      tripBMiles: tripSignals.tripBMiles.value,
      avgSpeedMph: tripSignals.avgSpeedMph.value,
      driveTimeSec: tripSignals.driveTimeSec.value,
    };

    const prevSignals = Object.values(processed.tripSignals);
    const nextSignals = Object.values(tripSignals);
    const deltaInvalid =
      nextSignals.filter((s) => s.status === "invalid").length -
      prevSignals.filter((s) => s.status === "invalid").length;
    const deltaStale =
      nextSignals.filter((s) => s.status === "stale").length -
      prevSignals.filter((s) => s.status === "stale").length;
    const deltaMissing =
      nextSignals.filter((s) => s.status === "missing").length -
      prevSignals.filter((s) => s.status === "missing").length;

    const faultCount = processed.faultCount + deltaInvalid;
    const staleCount = processed.staleCount + deltaStale;
    const missingCount = processed.missingCount + deltaMissing;
    const overallHealth =
      processed.connectionState !== "connected"
        ? "disconnected"
        : faultCount > 0
          ? "fault"
          : staleCount + missingCount > 0
            ? "degraded"
            : "healthy";

    return {
      ...processed,
      trip,
      tripSignals,
      tripCounters: { tripA, tripB },
      faultCount,
      staleCount,
      missingCount,
      overallHealth,
    };
  }
}