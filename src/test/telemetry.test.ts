import { describe, expect, it } from "vitest";
import { EcoBoostSimulator } from "@/telemetry/simulator";
import {
  createEmptyProcessedTelemetry,
  NUMERIC_SIGNAL_SPECS,
  processTelemetryFrame,
  refreshTelemetryStaleness,
  validateGearSignal,
  validateNumericSignal,
} from "@/telemetry/validator";

describe("Telemetry validation and fault detection", () => {
  it("marks missing, NaN, and out-of-range numeric signals explicitly without faking values", () => {
    const now = 10_000;
    const spec = NUMERIC_SIGNAL_SPECS.rpm;

    const missing = validateNumericSignal(undefined, spec, now);
    expect(missing.status).toBe("missing");
    expect(missing.value).toBeNull();

    const nanVal = validateNumericSignal(Number.NaN, spec, now);
    expect(nanVal.status).toBe("invalid");
    expect(nanVal.value).toBeNull();

    const overMax = validateNumericSignal(12_500, spec, now);
    expect(overMax.status).toBe("invalid");
    expect(overMax.value).toBeNull();

    const valid = validateNumericSignal(2400, spec, now);
    expect(valid.status).toBe("valid");
    expect(valid.value).toBe(2400);
  });

  it("validates gear signals and rejects unknown gears", () => {
    const now = 10_000;
    expect(validateGearSignal("4", now).status).toBe("valid");
    expect(validateGearSignal(6, now).value).toBe("6");
    expect(validateGearSignal("X9", now).status).toBe("invalid");
    expect(validateGearSignal(undefined, now).status).toBe("missing");
  });

  it("never silently displays outdated readings as current once past stale threshold", () => {
    const t0 = 50_000;
    const empty = createEmptyProcessedTelemetry("websocket", "connected", t0);
    const fresh = processTelemetryFrame(
      {
        timestamp: t0,
        speedMph: 62,
        rpm: 2350,
        boostPsi: 4.2,
        coolantTempC: 90,
        fuelLevelPct: 68,
        rangeMiles: 320,
        outsideTempC: 14,
        gear: "6",
      },
      empty,
      t0,
      "websocket",
      "connected",
    );

    expect(fresh.overallHealth).toBe("healthy");
    expect(fresh.speedMph.status).toBe("valid");
    expect(fresh.speedMph.value).toBe(62);

    // Advance 2000ms (> 1500ms fast powertrain stale limit, < 5000ms coolant/fuel limit)
    const after2s = refreshTelemetryStaleness(fresh, t0 + 2000, "connected");
    expect(after2s.speedMph.status).toBe("stale");
    expect(after2s.speedMph.value).toBeNull();
    expect(after2s.rpm.status).toBe("stale");
    expect(after2s.boostPsi.status).toBe("stale");
    expect(after2s.gear.status).toBe("stale");
    expect(after2s.coolantTempC.status).toBe("valid");
    expect(after2s.overallHealth).toBe("degraded");
    expect(after2s.staleCount).toBe(4);
  });

  it("automatically triggers coolant and low-fuel warnings at safety thresholds", () => {
    const now = 20_000;
    const empty = createEmptyProcessedTelemetry("simulator", "connected", now);
    const hotLowFuel = processTelemetryFrame(
      {
        timestamp: now,
        speedMph: 30,
        rpm: 2100,
        boostPsi: 1.5,
        coolantTempC: 115,
        fuelLevelPct: 10,
        rangeMiles: 42,
        outsideTempC: 18,
        gear: "3",
      },
      empty,
      now,
      "simulator",
      "connected",
    );

    expect(hotLowFuel.warnings.coolantTemp).toBe(true);
    expect(hotLowFuel.warnings.lowFuel).toBe(true);
  });

  it("labels simulated telemetry explicitly and separates it from vehicle or unlabelled frames", () => {
    const now = 30_000;
    const empty = createEmptyProcessedTelemetry("websocket", "connected", now);
    const simulatedFrame = processTelemetryFrame(
      { timestamp: now, dataOrigin: "simulated", providerId: "simulated-focus-mk35-ecoboost", speedMph: 20 },
      empty,
      now,
      "websocket",
      "connected",
    );
    expect(simulatedFrame.dataOrigin).toBe("simulated");
    expect(simulatedFrame.providerId).toBe("simulated-focus-mk35-ecoboost");

    const unlabelledFrame = processTelemetryFrame(
      { timestamp: now, speedMph: 20 },
      empty,
      now,
      "websocket",
      "connected",
    );
    expect(unlabelledFrame.dataOrigin).toBe("unknown");
  });
});

describe("EcoBoost 1.0 simulator physics", () => {
  it("produces valid telemetry frames across drive scenarios and honors fault injection", () => {
    const sim = new EcoBoostSimulator();
    sim.setScenario("motorway");
    const frame = sim.step(1 / 60, 100_000);

    expect(typeof frame.speedMph).toBe("number");
    expect(Number(frame.speedMph)).toBeGreaterThan(50);
    expect(typeof frame.rpm).toBe("number");
    expect(frame.gear).toBe("6");

    sim.setFaultInjections({ boostPsi: "invalid", rpm: "missing" });
    const faultFrame = sim.step(1 / 60, 100_016);
    expect(Number.isNaN(faultFrame.boostPsi)).toBe(true);
    expect(faultFrame.rpm).toBeUndefined();
  });
});