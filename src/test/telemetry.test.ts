import { describe, expect, it } from "vitest";
import { EcoBoostSimulator } from "@/telemetry/simulator";
import { DEFAULT_WARNINGS, type RawTelemetryFrame } from "@/telemetry/types";
import {
  createEmptyProcessedTelemetry,
  NUMERIC_SIGNAL_SPECS,
  processTelemetryFrame,
  refreshTelemetryStaleness,
  validateGearSignal,
  validateNumericSignal,
} from "@/telemetry/validator";

const now = 50000;
function frame(overrides: RawTelemetryFrame = {}): RawTelemetryFrame {
  return {
    timestamp: now,
    sequence: 1,
    dataOrigin: "vehicle",
    providerId: "external-test",
    speedMph: 62,
    rpm: 2350,
    boostPsi: 4.2,
    coolantTempC: 90,
    fuelLevelPct: 68,
    rangeMiles: 320,
    outsideTempC: 14,
    gear: "6",
    warnings: { ...DEFAULT_WARNINGS },
    trip: {
      odometerMiles: 100,
      tripAMiles: 3,
      tripBMiles: 5,
      avgMpg: 45,
      instantMpg: 50,
      avgSpeedMph: 30,
      driveTimeSec: 120,
    },
    ...overrides,
  };
}
function process(raw: RawTelemetryFrame) {
  return processTelemetryFrame(
    raw,
    createEmptyProcessedTelemetry("websocket", "connected", now),
    now,
    "websocket",
    "connected",
  );
}
describe("Telemetry reliability", () => {
  it.each([undefined, null, NaN, Infinity, "2400", true, 12500])(
    "does not fabricate RPM for %s",
    (raw) => {
      expect(validateNumericSignal(raw, NUMERIC_SIGNAL_SPECS.rpm, now).value).toBeNull();
    },
  );
  it("preserves real zero measurements", () => {
    expect(validateNumericSignal(0, NUMERIC_SIGNAL_SPECS.rpm, now).value).toBe(0);
  });
  it("validates gears", () => {
    expect(validateGearSignal(6, now).value).toBe("6");
    expect(validateGearSignal("X9", now).status).toBe("invalid");
    expect(validateGearSignal(null, now).value).toBeNull();
  });
  it("starts without invented odometer or fuel economy", () => {
    const empty = createEmptyProcessedTelemetry("websocket", "connected", now);
    expect(empty.trip.odometerMiles).toBeNull();
    expect(empty.trip.avgMpg).toBeNull();
    expect(empty.warnings.oilPressure).toBeNull();
  });
  it("clears missing/null measurements even after previously valid samples", () => {
    const fresh = process(frame());
    const next = processTelemetryFrame(
      { timestamp: now + 1, sequence: 2, speedMph: null, warnings: null, trip: null },
      fresh,
      now + 1,
      "websocket",
      "connected",
    );
    expect(next.speedMph.value).toBeNull();
    expect(next.rpm.status).toBe("missing");
    expect(next.trip.odometerMiles).toBeNull();
    expect(next.trip.avgMpg).toBeNull();
    expect(next.warnings.oilPressure).toBeNull();
  });
  it("expires individual numeric, warning and trip samples", () => {
    const fresh = process(frame());
    expect(fresh.overallHealth).toBe("healthy");
    const stale = refreshTelemetryStaleness(fresh, now + 2000, "connected");
    expect(stale.speedMph.value).toBeNull();
    expect(stale.coolantTempC.value).toBe(90);
    expect(stale.warnings.checkEngine).toBeNull();
    expect(stale.warningSignals.checkEngine.status).toBe("stale");
    expect(stale.staleCount).toBe(17);
    expect(refreshTelemetryStaleness(stale, now + 10001, "disconnected").trip.avgMpg).toBeNull();
  });
  it("does not use a fresh frame timestamp to renew older samples", () => {
    const timestamps = Object.fromEntries(
      Object.keys(NUMERIC_SIGNAL_SPECS).map((key) => [key, now]),
    );
    const fresh = process(frame());
    const next = processTelemetryFrame(
      frame({
        timestamp: now + 3000,
        sequence: 2,
        signalTimestamps: { ...timestamps, speedMph: now - 2000, gear: now },
      }),
      fresh,
      now + 3000,
      "websocket",
      "connected",
    );
    expect(next.speedMph.status).toBe("stale");
    expect(next.speedMph.updatedAt).toBe(now);
    expect(next.coolantTempC.status).toBe("valid");
  });
  it("honors sample validity and rejects future/invalid measurement timestamps", () => {
    const invalid = process(frame({ signalValidity: { rpm: "invalid", speedMph: "missing" } }));
    expect(invalid.rpm.value).toBeNull();
    expect(invalid.speedMph.status).toBe("missing");
    const future = process(frame({ signalTimestamps: { rpm: now + 1 } }));
    expect(future.rpm.status).toBe("invalid");
    expect(future.speedMph.status).toBe("invalid");
  });
  it("retains stale measurement age on repeated per-sample timestamps", () => {
    const fresh = process(frame({ warningTimestamps: { checkEngine: now - 2000 } }));
    expect(fresh.warnings.checkEngine).toBeNull();
    const next = processTelemetryFrame(
      frame({ timestamp: now + 100, sequence: 2, warningTimestamps: { checkEngine: now - 2000 } }),
      fresh,
      now + 100,
      "websocket",
      "connected",
    );
    expect(next.warningSignals.checkEngine.updatedAt).toBe(now - 2000);
    expect(next.warnings.checkEngine).toBeNull();
  });
  it.each([1, 0])(
    "rejects duplicate/out-of-order sequence %s without renewing samples",
    (sequence) => {
      const fresh = process(frame());
      const rejected = processTelemetryFrame(
        frame({ timestamp: now + 2000, sequence, speedMph: 120 }),
        fresh,
        now + 2000,
        "websocket",
        "connected",
      );
      expect(rejected.lastFrameAt).toBe(now);
      expect(rejected.lastSequence).toBe(1);
      expect(rejected.speedMph.value).toBeNull();
      expect(rejected.rejectedFrameCount).toBe(1);
    },
  );
  it("rejects older frame timestamps with newer sequences", () => {
    const fresh = process(frame());
    const rejected = processTelemetryFrame(
      frame({ timestamp: now - 1, sequence: 2 }),
      fresh,
      now,
      "websocket",
      "connected",
    );
    expect(rejected.lastSequence).toBe(1);
    expect(rejected.rejectedFrameCount).toBe(1);
  });
  it.each([
    { timestamp: null },
    { sequence: null },
    { timestamp: now + 1001 },
    { warnings: [] },
    { trip: "bad" },
  ])("rejects malformed envelope %s", (overrides) => {
    const rejected = process(frame(overrides));
    expect(rejected.lastSequence).toBeNull();
    expect(rejected.speedMph.value).toBeNull();
    expect(rejected.rejectedFrameCount).toBe(1);
  });
  it.each(["false", "true", 0, 1, {}, []])("rejects non-boolean warning %s", (warning) => {
    const result = process(frame({ warnings: { checkEngine: warning } }));
    expect(result.warnings.checkEngine).toBeNull();
    expect(result.warningSignals.checkEngine.status).toBe("invalid");
  });
  it("distinguishes active, inactive and unavailable warning values", () => {
    const result = process(
      frame({ warnings: { checkEngine: true, abs: false, oilPressure: null } }),
    );
    expect(result.warnings.checkEngine).toBe(true);
    expect(result.warnings.abs).toBe(false);
    expect(result.warnings.oilPressure).toBeNull();
    expect(result.warnings.battery).toBeNull();
  });
  it("never infers inactive warnings from temperature or fuel readings", () => {
    const result = process(frame({ warnings: {} }));
    expect(result.warnings.lowFuel).toBeNull();
    expect(result.warnings.coolantTemp).toBeNull();
  });
  it("keeps simulated, vehicle and unlabelled origins distinct", () => {
    expect(process(frame({ dataOrigin: "simulated" })).dataOrigin).toBe("simulated");
    expect(process(frame()).dataOrigin).toBe("vehicle");
    expect(process(frame({ dataOrigin: undefined })).dataOrigin).toBe("unknown");
  });
  it("does not switch to simulation after a backend crash", () => {
    const crashed = refreshTelemetryStaleness(process(frame()), now + 11000, "disconnected");
    expect(crashed.source).toBe("websocket");
    expect(crashed.dataOrigin).toBe("vehicle");
    expect(crashed.speedMph.value).toBeNull();
    expect(crashed.warnings.abs).toBeNull();
    expect(crashed.overallHealth).toBe("disconnected");
  });
});
describe("Bench simulator", () => {
  it("retains invalid fault semantics through offline JSON loopback", () => {
    const sim = new EcoBoostSimulator();
    sim.setFaultInjections({ rpm: "invalid" });
    const decoded: RawTelemetryFrame = JSON.parse(JSON.stringify(sim.step(1 / 60, now)));
    expect(process(decoded).rpm.status).toBe("invalid");
    expect(process(decoded).rpm.value).toBeNull();
  });
  it("produces labelled, sequenced data and explicit warnings", () => {
    const sim = new EcoBoostSimulator();
    sim.setScenario("motorway");
    const first = sim.step(1 / 60, now);
    const second = sim.step(1 / 60, now + 16);
    expect(first.sequence).toBe(1);
    expect(second.sequence).toBe(2);
    expect(first.dataOrigin).toBe("simulated");
    expect(first.gear).toBe("6");
    const processed = process(first);
    expect(processed.warnings.checkEngine).toBe(false);
  });
  it("supports numeric, warning and missing fault injection without relabelling simulation", () => {
    const sim = new EcoBoostSimulator();
    sim.setOverrides({ coolantTempC: 115, fuelLevelPct: 10 });
    sim.setFaultInjections({ rpm: "missing", boostPsi: "invalid" });
    sim.setWarningOverrides({ abs: null });
    const result = process(sim.step(1 / 60, now));
    expect(result.rpm.value).toBeNull();
    expect(result.boostPsi.status).toBe("invalid");
    expect(result.warnings.lowFuel).toBe(true);
    expect(result.warnings.coolantTemp).toBe(true);
    expect(result.warnings.abs).toBeNull();
    expect(result.dataOrigin).toBe("simulated");
  });
});
