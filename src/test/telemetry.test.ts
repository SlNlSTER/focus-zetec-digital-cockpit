import { describe, expect, it } from "vitest";
import { EcoBoostSimulator } from "@/telemetry/simulator";
import {
  autoMapColumns,
  detectCsvDelimiter,
  detectTimestampConfig,
  mapRecordedRowToFrame,
  parseRecordingText,
  DEFAULT_MISSING_TOKENS,
} from "@/telemetry/recording-mapper";
import { SYNTHETIC_RECORDINGS } from "@/telemetry/synthetic-recordings";
import { DEFAULT_DOORS, DEFAULT_WARNINGS, type RawTelemetryFrame } from "@/telemetry/types";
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
    ignitionStatus: "on",
    intakeMapKpa: 130.2,
    barometricPressureKpa: 101.3,
    engineLoadPct: 48.5,
    throttlePositionPct: 26.0,
    controlModuleVoltageV: 14.2,
    headlightStatus: "auto",
    cruiseControlStatus: "active",
    autoStartStopStatus: "ready",
    warnings: { ...DEFAULT_WARNINGS },
    doors: { ...DEFAULT_DOORS },
    messages: [],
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
    expect(stale.staleCount).toBe(27);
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
        signalTimestamps: {
          ...timestamps,
          speedMph: now - 2000,
          gear: now,
          ignitionStatus: now,
          headlightStatus: now,
          cruiseControlStatus: now,
          autoStartStopStatus: now,
        },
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
    expect(process(frame({ dataOrigin: "recorded" })).dataOrigin).toBe("recorded");
    expect(process(frame()).dataOrigin).toBe("vehicle");
    expect(process(frame({ dataOrigin: undefined })).dataOrigin).toBe("unknown");
  });
  it("validates expanded powertrain, status, door, warning and structured message fields", () => {
    const res = process(
      frame({
        ignitionStatus: "crank",
        intakeMapKpa: 155.4,
        barometricPressureKpa: 100.8,
        engineLoadPct: 68,
        throttlePositionPct: 44,
        controlModuleVoltageV: 14.1,
        headlightStatus: "dipped",
        cruiseControlStatus: "limiter",
        autoStartStopStatus: "inhibited",
        warnings: { ...DEFAULT_WARNINGS, airbag: true, brakeSystem: true, frontFog: true },
        doors: { ...DEFAULT_DOORS, driver: true, boot: null },
        messages: [
          {
            id: "m1",
            code: "IPC-BRK",
            severity: "critical",
            title: "Brake System Fault",
            detail: "Stop safely",
            active: true,
            timestamp: now,
          },
        ],
      }),
    );
    expect(res.ignitionStatus.value).toBe("crank");
    expect(res.intakeMapKpa.value).toBe(155.4);
    expect(res.controlModuleVoltageV.value).toBe(14.1);
    expect(res.warnings.airbag).toBe(true);
    expect(res.warnings.brakeSystem).toBe(true);
    expect(res.warnings.frontFog).toBe(true);
    expect(res.doors.driver).toBe(true);
    expect(res.doors.boot).toBeNull();
    expect(res.messages).toHaveLength(1);
    expect(res.messages[0]?.code).toBe("IPC-BRK");
  });
  it("never labels recorded telemetry as live vehicle data even when raw log claims vehicle", () => {
    const faultPreset = SYNTHETIC_RECORDINGS.find((r) => r.id === "fault-degradation-json")!;
    const parsed = parseRecordingText(faultPreset.content, "json");
    const mapped = mapRecordedRowToFrame(parsed.rows[0]!, faultPreset.mapping, 1, now, now);
    const processed = processTelemetryFrame(
      mapped,
      createEmptyProcessedTelemetry("recorded", "connected", now),
      now,
      "recorded",
      "connected",
    );
    expect(mapped.dataOrigin).toBe("recorded");
    expect(processed.dataOrigin).toBe("recorded");
    expect(processed.warnings.airbag).toBe(true);
    expect(processed.doors.boot).toBe(true);
  });
  it("maps CSV recordings with unit conversions, independent timestamps and missing tokens", () => {
    const csvPreset = SYNTHETIC_RECORDINGS.find((r) => r.id === "motorway-metric-csv")!;
    const parsed = parseRecordingText(csvPreset.content, "csv");
    expect(parsed.rows).toHaveLength(5);
    // Row index 2 has t_sec=2.0, veh_speed_kmh=114.2, map_bar=1.35, eng_load_ratio=0.56, coolant_f=195.0, range_km=NA, ecu_mv=14260
    const mapped = mapRecordedRowToFrame(parsed.rows[2]!, csvPreset.mapping, 1, now, now - 2000);
    const processed = processTelemetryFrame(
      mapped,
      createEmptyProcessedTelemetry("recorded", "connected", now),
      now,
      "recorded",
      "connected",
    );
    expect(processed.dataOrigin).toBe("recorded");
    expect(processed.speedMph.value).toBeCloseTo(70.96, 1);
    expect(processed.intakeMapKpa.value).toBeCloseTo(135, 1);
    expect(processed.engineLoadPct.value).toBeCloseTo(56, 1);
    expect(processed.coolantTempC.value).toBeCloseTo(90.56, 1);
    expect(processed.controlModuleVoltageV.value).toBeCloseTo(14.26, 2);
    expect(processed.rangeMiles.status).toBe("missing");
    expect(processed.warnings.frontFog).toBe(true);
    // Row index 1 has t_sec=1.0 and coolant_ts_sec=0.0 -> independent timestamp is 1000ms older than frame
    const row1 = mapRecordedRowToFrame(parsed.rows[1]!, csvPreset.mapping, 2, now + 1000, now - 1000);
    const sigTs = row1.signalTimestamps as Record<string, number>;
    expect(sigTs["coolantTempC"]).toBe((row1.timestamp as number) - 1000);
    expect(DEFAULT_MISSING_TOKENS).toContain("NA");
  });
  it("auto-detects comma and semicolon FORScan CSVs with unit headers, relative_ms timestamps, and preserves missing values", () => {
    const forscanSemi = [
      "\uFEFFtime(ms);RPM(1/min);VSS(km/h);ECT(°C);MAP(kPa);BARO(kPa);LOAD_PCT(%);VPWR(V);",
      "0;820;0.0;88.5;;101.2;21.4;14.3;",
      "250;2150;48.2;89.0;132.4;101.2;;14.2;",
      "500;;52.0;NA;138.0;101.1;44.0;-;",
    ].join("\n");

    const parsedSemi = parseRecordingText(forscanSemi, "csv");
    expect(parsedSemi.delimiter).toBe(";");
    expect(parsedSemi.columns).toEqual([
      "time(ms)",
      "RPM(1/min)",
      "VSS(km/h)",
      "ECT(°C)",
      "MAP(kPa)",
      "BARO(kPa)",
      "LOAD_PCT(%)",
      "VPWR(V)",
    ]);
    expect(detectTimestampConfig(parsedSemi.columns)).toEqual({
      timestampColumn: "time(ms)",
      timestampFormat: "relative_ms",
    });

    const forscanComma = [
      "time(ms),RPM(1/min),VSS(km/h),ECT(°C)",
      "0,850,0.0,87.0",
      "200,1900,32.2,",
    ].join("\n");
    expect(detectCsvDelimiter(forscanComma.split("\n"))).toBe(",");
    const parsedComma = parseRecordingText(forscanComma, "csv");
    expect(parsedComma.delimiter).toBe(",");
    expect(parsedComma.columns).toEqual(["time(ms)", "RPM(1/min)", "VSS(km/h)", "ECT(°C)"]);

    // Even if missingTokens omits "", empty CSV cells must remain null (missing), never 0
    const config = {
      sourceId: "forscan-bench",
      timestampColumn: "time(ms)",
      timestampFormat: "relative_ms" as const,
      missingTokens: ["NA", "-"],
      rules: [
        { target: "rpm", column: "RPM(1/min)", unit: "raw" as const },
        { target: "speedMph", column: "VSS(km/h)", unit: "kmh" as const },
        { target: "coolantTempC", column: "ECT(°C)", unit: "raw" as const },
        { target: "intakeMapKpa", column: "MAP(kPa)", unit: "raw" as const },
        { target: "barometricPressureKpa", column: "BARO(kPa)", unit: "raw" as const },
        { target: "engineLoadPct", column: "LOAD_PCT(%)", unit: "raw" as const },
        { target: "controlModuleVoltageV", column: "VPWR(V)", unit: "raw" as const },
      ],
    };

    // Row 0: real 0.0 speed preserved, empty MAP(kPa) stays missing (null, not 0)
    const frame0 = mapRecordedRowToFrame(parsedSemi.rows[0]!, config, 1, now, now);
    const proc0 = processTelemetryFrame(
      frame0,
      createEmptyProcessedTelemetry("recorded", "connected", now),
      now,
      "recorded",
      "connected",
    );
    expect(proc0.dataOrigin).toBe("recorded");
    expect(proc0.rpm.value).toBe(820);
    expect(proc0.speedMph.value).toBe(0);
    expect(proc0.intakeMapKpa.value).toBeNull();
    expect(proc0.intakeMapKpa.status).toBe("missing");

    // Row 2: empty RPM, NA ECT, and "-" VPWR all stay missing (never 0)
    const frame2 = mapRecordedRowToFrame(parsedSemi.rows[2]!, config, 2, now + 500, now);
    const proc2 = processTelemetryFrame(
      frame2,
      proc0,
      now + 500,
      "recorded",
      "connected",
    );
    expect(proc2.rpm.value).toBeNull();
    expect(proc2.rpm.status).toBe("missing");
    expect(proc2.coolantTempC.value).toBeNull();
    expect(proc2.coolantTempC.status).toBe("missing");
    expect(proc2.controlModuleVoltageV.value).toBeNull();
    expect(proc2.controlModuleVoltageV.status).toBe("missing");
    expect(proc2.speedMph.value).toBeCloseTo(32.31, 1);

    // Independent relative_ms timestamp calculation
    const indConfig = {
      ...config,
      rules: [
        {
          target: "coolantTempC",
          column: "ECT(°C)",
          unit: "raw" as const,
          timestampColumn: "ect_time(ms)",
        },
      ],
    };
    const indFrame = mapRecordedRowToFrame(
      { "time(ms)": "1500", "ECT(°C)": "91.0", "ect_time(ms)": "1000" },
      indConfig,
      3,
      now + 1500,
      now,
    );
    const indTs = indFrame.signalTimestamps as Record<string, number>;
    expect(indTs["coolantTempC"]).toBe((indFrame.timestamp as number) - 500);
  });
  it("auto-maps recognised FORScan columns and units while leaving unrecognised signals missing", () => {
    const columns = [
      "time(ms)",
      "PCM.RPM(1/min)",
      "VSS(km/h)",
      "ECT(°F)",
      "MAP(bar)",
      "BARO(kPa)",
      "LOAD_PCT(%)",
      "TP(%)",
      "VPWR(mV)",
      "FLI(%)",
      "DTE(km)",
      "AAT(°C)",
      "CUSTOM_UNRECOGNISED(raw)",
    ];
    const auto = autoMapColumns(columns);
    expect(auto.timestampConfig).toEqual({
      timestampColumn: "time(ms)",
      timestampFormat: "relative_ms",
    });
    expect(auto.unmatchedColumns).toEqual(["CUSTOM_UNRECOGNISED(raw)"]);
    expect(auto.rules).toEqual([
      { target: "rpm", column: "PCM.RPM(1/min)", unit: "raw" },
      { target: "speedMph", column: "VSS(km/h)", unit: "kmh" },
      { target: "coolantTempC", column: "ECT(°F)", unit: "f_to_c" },
      { target: "intakeMapKpa", column: "MAP(bar)", unit: "bar_to_kpa" },
      { target: "barometricPressureKpa", column: "BARO(kPa)", unit: "raw" },
      { target: "engineLoadPct", column: "LOAD_PCT(%)", unit: "raw" },
      { target: "throttlePositionPct", column: "TP(%)", unit: "raw" },
      { target: "controlModuleVoltageV", column: "VPWR(mV)", unit: "mv_to_v" },
      { target: "fuelLevelPct", column: "FLI(%)", unit: "raw" },
      { target: "rangeMiles", column: "DTE(km)", unit: "km_to_mi" },
      { target: "outsideTempC", column: "AAT(°C)", unit: "raw" },
    ]);

    const mapped = mapRecordedRowToFrame(
      {
        "time(ms)": "0",
        "PCM.RPM(1/min)": "2200",
        "VSS(km/h)": "100",
        "ECT(°F)": "194",
        "MAP(bar)": "1.4",
        "BARO(kPa)": "101.0",
        "LOAD_PCT(%)": "52.5",
        "TP(%)": "31.0",
        "VPWR(mV)": "14200",
        "FLI(%)": "65",
        "DTE(km)": "400",
        "AAT(°C)": "12.5",
        "CUSTOM_UNRECOGNISED(raw)": "999",
      },
      {
        sourceId: "forscan-auto",
        timestampColumn: auto.timestampConfig!.timestampColumn,
        timestampFormat: auto.timestampConfig!.timestampFormat,
        missingTokens: DEFAULT_MISSING_TOKENS,
        rules: auto.rules,
      },
      1,
      now,
      now,
    );
    const processed = processTelemetryFrame(
      mapped,
      createEmptyProcessedTelemetry("recorded", "connected", now),
      now,
      "recorded",
      "connected",
    );
    expect(processed.dataOrigin).toBe("recorded");
    expect(processed.rpm.value).toBe(2200);
    expect(processed.speedMph.value).toBeCloseTo(62.14, 1);
    expect(processed.coolantTempC.value).toBeCloseTo(90, 1);
    expect(processed.intakeMapKpa.value).toBeCloseTo(140, 1);
    expect(processed.controlModuleVoltageV.value).toBeCloseTo(14.2, 2);
    expect(processed.rangeMiles.value).toBeCloseTo(249, 0);
    // Unrecognised/unavailable signals remain missing
    expect(processed.gear.status).toBe("missing");
    expect(processed.warnings.checkEngine).toBeNull();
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
