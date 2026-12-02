import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { TelemetryInspector } from "@/components/cluster/TelemetryInspector";
import { OfflineTripTracker } from "@/telemetry/trip-calculator";
import type { RawTelemetryFrame } from "@/telemetry/types";
import { createEmptyProcessedTelemetry, processTelemetryFrame } from "@/telemetry/validator";

const NOW = 1_760_000_000_000;

function makeCanFrame(overrides: Partial<RawTelemetryFrame> = {}): RawTelemetryFrame {
  return {
    timestamp: NOW,
    sequence: 1,
    dataOrigin: "recorded",
    providerId: "recorded:can-replay:focus-can-comprehensive-120s",
    rpm: 2100,
    speedMph: 60,
    coolantTempC: 88,
    signalTimestamps: { rpm: NOW, speedMph: NOW, coolantTempC: NOW },
    signalValidity: { rpm: "valid", speedMph: "valid", coolantTempC: "valid", fuelLevelPct: "missing" },
    warnings: { abs: false },
    warningTimestamps: { abs: NOW },
    warningValidity: { abs: "valid", battery: "missing" },
    trip: { odometerMiles: 42100.5, tripAMiles: 0.5, tripBMiles: 0.5, avgSpeedMph: 60, driveTimeSec: 30 },
    tripTimestamps: {
      odometerMiles: NOW,
      tripAMiles: NOW,
      tripBMiles: NOW,
      avgSpeedMph: NOW,
      driveTimeSec: NOW,
    },
    tripValidity: {
      odometerMiles: "valid",
      tripAMiles: "valid",
      tripBMiles: "valid",
      avgSpeedMph: "valid",
      driveTimeSec: "valid",
      avgMpg: "missing",
      instantMpg: "missing",
    },
    calculatedSignals: ["trip.tripAMiles", "trip.tripBMiles", "trip.avgSpeedMph", "trip.driveTimeSec"],
    ...overrides,
  };
}

describe("Missing-measurement timestamps and calculated vs decoded CAN distinction", () => {
  it("never refreshes timestamps or ages for missing measurements across frames", () => {
    const empty = createEmptyProcessedTelemetry("websocket", "connected", NOW);
    const first = processTelemetryFrame(makeCanFrame(), empty, NOW + 20, "websocket", "connected");
    const second = processTelemetryFrame(
      makeCanFrame({
        timestamp: NOW + 1000,
        sequence: 2,
        signalTimestamps: { rpm: NOW + 1000, speedMph: NOW + 1000, coolantTempC: NOW + 1000 },
        warningTimestamps: { abs: NOW + 1000 },
        tripTimestamps: {
          odometerMiles: NOW + 1000,
          tripAMiles: NOW + 1000,
          tripBMiles: NOW + 1000,
          avgSpeedMph: NOW + 1000,
          driveTimeSec: NOW + 1000,
        },
      }),
      first,
      NOW + 1020,
      "websocket",
      "connected",
    );

    // Valid signals have fresh timestamps.
    expect(second.rpm.status).toBe("valid");
    expect(second.rpm.updatedAt).toBe(NOW + 1000);
    expect(second.rpm.derivation).toBe("decoded");

    // Missing measurements must retain updatedAt === 0 and ageMs === Infinity (never frame timestamp).
    expect(second.fuelLevelPct.status).toBe("missing");
    expect(second.fuelLevelPct.updatedAt).toBe(0);
    expect(second.fuelLevelPct.ageMs).toBe(Infinity);
    expect(second.warningSignals.battery.status).toBe("missing");
    expect(second.warningSignals.battery.updatedAt).toBe(0);
    expect(second.warningSignals.battery.ageMs).toBe(Infinity);
    expect(second.warnings.battery).toBeNull();
    expect(second.tripSignals.avgMpg.status).toBe("missing");
    expect(second.tripSignals.avgMpg.updatedAt).toBe(0);
    expect(second.tripSignals.avgMpg.ageMs).toBe(Infinity);

    // Calculated trip fields are distinguished from decoded CAN fields.
    expect(second.tripSignals.odometerMiles.derivation).toBe("decoded");
    expect(second.tripSignals.tripAMiles.derivation).toBe("calculated");
    expect(second.tripSignals.tripBMiles.derivation).toBe("calculated");
    expect(second.tripSignals.avgSpeedMph.derivation).toBe("calculated");
    expect(second.tripSignals.driveTimeSec.derivation).toBe("calculated");
  });

  it("calculates independent Trip A and Trip B counters handling pauses, missing gaps, and restarts", () => {
    const tracker = new OfflineTripTracker();
    // 30s at 60 mph -> 0.500 mi, 30s, 60 mph
    for (let i = 0; i <= 30; i++) {
      tracker.recordSpeedSample(i * 1000, 60, NOW + i * 1000, "on");
    }
    let counters = tracker.getCounters();
    expect(counters.tripA.distanceMiles).toBeCloseTo(0.5, 3);
    expect(counters.tripA.driveTimeSec).toBe(30);
    expect(counters.tripA.avgSpeedMph).toBe(60);
    expect(counters.tripB.distanceMiles).toBeCloseTo(0.5, 3);

    // Reset Trip A only; drive another 30s at 30 mph (+0.250 mi)
    tracker.resetCounter("tripA");
    for (let i = 31; i <= 60; i++) {
      tracker.recordSpeedSample(i * 1000, 30, NOW + i * 1000, "on");
    }
    counters = tracker.getCounters();
    expect(counters.tripA.distanceMiles).toBeCloseTo(0.25, 2);
    expect(counters.tripA.driveTimeSec).toBe(30);
    expect(counters.tripA.avgSpeedMph).toBe(30);
    // Trip B was NOT reset: 0.5 + 0.25 = 0.75 mi over 60s -> 45 mph average
    expect(counters.tripB.distanceMiles).toBeCloseTo(0.75, 2);
    expect(counters.tripB.driveTimeSec).toBe(60);
    expect(counters.tripB.avgSpeedMph).toBe(45);

    // Pause (repeated recording timestamp) and missing gap (>1500ms) must not inflate counters
    tracker.recordSpeedSample(60_000, 30, NOW + 65_000, "on");
    tracker.recordSpeedSample(65_000, 30, NOW + 70_000, "on"); // 5s gap > 1500ms
    const afterGap = tracker.getCounters();
    expect(afterGap.tripB.distanceMiles).toBeCloseTo(counters.tripB.distanceMiles!, 3);
    expect(afterGap.tripB.driveTimeSec).toBe(60);

    // Ignition off must not accumulate drive time
    tracker.recordSpeedSample(66_000, 0, NOW + 71_000, "off");
    expect(tracker.getCounters().tripB.driveTimeSec).toBe(60);

    // Reset Trip B independently
    tracker.resetCounter("tripB");
    expect(tracker.getCounters().tripB.distanceMiles).toBe(0);
    expect(tracker.getCounters().tripA.distanceMiles).toBeCloseTo(0.25, 2);

    // Recording restart resets both counters cleanly
    tracker.resetAll();
    expect(tracker.getCounters().tripA.distanceMiles).toBeNull();
    expect(tracker.getCounters().tripB.distanceMiles).toBeNull();
  });

  it("syncs backend-calculated trip values with independent Trip A/B resets and auto-resets on loop", () => {
    const tracker = new OfflineTripTracker();
    tracker.syncBackendCalculated(0.5, 30, NOW + 30_000, 30_000);
    tracker.resetCounter("tripA");
    tracker.syncBackendCalculated(0.75, 60, NOW + 60_000, 60_000);
    expect(tracker.getCounters().tripA.distanceMiles).toBeCloseTo(0.25, 3);
    expect(tracker.getCounters().tripB.distanceMiles).toBeCloseTo(0.75, 3);

    // Backend loop wrap (elapsedMs drops back to 500ms) resets both Trip A and Trip B
    tracker.syncBackendCalculated(0.01, 1, NOW + 61_000, 500);
    expect(tracker.getCounters().tripA.distanceMiles).toBeCloseTo(0.01, 3);
    expect(tracker.getCounters().tripB.distanceMiles).toBeCloseTo(0.01, 3);
  });

  it("renders CALCULATED vs DECODED CAN badges and -- timestamps for missing signals in TelemetryInspector", () => {
    const empty = createEmptyProcessedTelemetry("websocket", "connected", NOW);
    const processed = processTelemetryFrame(makeCanFrame(), empty, NOW + 10, "websocket", "connected");
    render(<TelemetryInspector telemetry={processed} />);

    expect(screen.getAllByText("CALCULATED").length).toBeGreaterThanOrEqual(4);
    expect(screen.getAllByText("DECODED CAN").length).toBeGreaterThanOrEqual(4);
    expect(screen.getAllByText("ts: --").length).toBeGreaterThan(0);
    expect(screen.getAllByText("age: --").length).toBeGreaterThan(0);
  });
});