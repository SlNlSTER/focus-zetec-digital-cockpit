import {
  DEFAULT_DOORS,
  DEFAULT_WARNINGS,
  type AutoStartStopStatus,
  type CruiseControlStatus,
  type DoorStatusState,
  type DriveScenario,
  type FaultInjections,
  type GearValue,
  type HeadlightStatus,
  type IgnitionStatus,
  type ManualOverrides,
  type RawTelemetryFrame,
  type ShiftHint,
  type SignalKey,
  type VehicleWarningMessage,
  type WarningLightsState,
} from "./types";

/**
 * Realistic 2017 Ford Focus Mk3.5 Zetec 1.0 EcoBoost (125 PS, 6-speed B6 manual)
 * bench-testing vehicle simulator.
 */
const GEAR_MPH_PER_1000_RPM: Record<number, number> = {
  1: 5.2,
  2: 9.4,
  3: 14.3,
  4: 19.6,
  5: 24.4,
  6: 29.2,
};

const TANK_CAPACITY_GAL_UK = 12.1; // 55 L Focus Mk3.5 tank

export class EcoBoostSimulator {
  private scenario: DriveScenario = "city";
  private elapsedSec = 0;
  private sequence = 0;
  private speedMph = 0;
  private rpm = 850;
  private boostPsi = -6.2;
  private coolantTempC = 88;
  private fuelLevelPct = 74;
  private outsideTempC = 14.5;
  private barometricPressureKpa = 101.3;
  private gearNum = 1;
  private odometerMiles = 48214.6;
  private tripAMiles = 18.4;
  private tripBMiles = 242.7;
  private avgMpg = 46.8;
  private instantMpg = 48.2;
  private driveTimeSec = 1420;
  private overrides: ManualOverrides = {};
  private faultInjections: FaultInjections = {};
  private warningOverrides: Partial<WarningLightsState> = {};
  private doorOverrides: Partial<DoorStatusState> = {};
  private messageOverrides: VehicleWarningMessage[] | null = null;
  private feedFrozen = false;
  private frozenAtMs = 0;
  private lastFrozenFrame: RawTelemetryFrame | null = null;

  setScenario(scenario: DriveScenario) {
    this.scenario = scenario;
    this.elapsedSec = 0;
    if (scenario === "coldStart") {
      this.coolantTempC = 32;
      this.speedMph = 0;
      this.rpm = 1180;
      this.gearNum = 0;
    } else if (scenario === "motorway") {
      this.speedMph = 68;
      this.gearNum = 6;
      this.coolantTempC = 90;
    } else if (scenario === "spirited") {
      this.speedMph = 34;
      this.gearNum = 2;
      this.coolantTempC = 92;
    } else if (scenario === "idle") {
      this.speedMph = 0;
      this.gearNum = 0;
      this.coolantTempC = 90;
    }
  }

  getScenario(): DriveScenario {
    return this.scenario;
  }

  setOverrides(next: ManualOverrides) {
    this.overrides = { ...next };
  }

  setFaultInjections(next: FaultInjections) {
    this.faultInjections = { ...next };
  }

  setWarningOverrides(next: Partial<WarningLightsState>) {
    this.warningOverrides = { ...next };
  }

  setDoorOverrides(next: Partial<DoorStatusState>) {
    this.doorOverrides = { ...next };
  }

  setMessageOverrides(next: VehicleWarningMessage[] | null) {
    this.messageOverrides = next ? next.map((m) => ({ ...m })) : null;
  }

  setFeedFrozen(frozen: boolean, now: number) {
    this.feedFrozen = frozen;
    if (frozen) {
      this.frozenAtMs = now;
    } else {
      this.lastFrozenFrame = null;
    }
  }

  resetTrip(which: "tripA" | "tripB") {
    if (which === "tripA") this.tripAMiles = 0;
    else this.tripBMiles = 0;
  }

  step(dtSec: number, now: number): RawTelemetryFrame {
    if (this.feedFrozen && this.lastFrozenFrame) {
      return { ...this.lastFrozenFrame, timestamp: this.frozenAtMs };
    }

    const clampedDt = Math.min(Math.max(dtSec, 0.001), 0.1);
    this.elapsedSec += clampedDt;
    this.driveTimeSec += clampedDt;

    const { targetSpeed, throttleAggression, upshiftRpm, downshiftRpm } =
      this.computeScenarioTargets(this.elapsedSec);

    // Smooth speed dynamics
    const speedDiff = targetSpeed - this.speedMph;
    const accelRate = speedDiff >= 0 ? 5.5 + throttleAggression * 14 : 11 + throttleAggression * 6;
    this.speedMph = Math.max(
      0,
      this.speedMph + Math.sign(speedDiff) * Math.min(Math.abs(speedDiff), accelRate * clampedDt),
    );

    // 6-speed gearbox logic
    if (this.speedMph < 0.8) {
      this.gearNum = 0; // Neutral
    } else {
      if (this.gearNum === 0) this.gearNum = 1;
      const ratio = GEAR_MPH_PER_1000_RPM[this.gearNum] ?? 5.2;
      const projectedRpm = (this.speedMph / ratio) * 1000;
      if (projectedRpm > upshiftRpm && this.gearNum < 6) {
        this.gearNum += 1;
      } else if (projectedRpm < downshiftRpm && this.gearNum > 1) {
        this.gearNum -= 1;
      }
    }

    // Engine RPM (3-cylinder 1.0 EcoBoost idle ~850 RPM, cold idle ~1150 RPM)
    const idleRpm = this.coolantTempC < 55 ? 1140 : 850;
    const idleJitter = Math.sin(this.elapsedSec * 9.5) * 14;
    const targetRpm =
      this.gearNum === 0
        ? idleRpm + idleJitter
        : Math.max(idleRpm, (this.speedMph / (GEAR_MPH_PER_1000_RPM[this.gearNum] ?? 5.2)) * 1000);
    this.rpm += (targetRpm - this.rpm) * Math.min(1, clampedDt * 9);

    // Turbo boost PSI (-8.5 PSI vacuum on decel/idle up to +18.5 PSI peak overboost)
    const loadFactor =
      speedDiff > 1.2
        ? Math.min(1, (speedDiff / 18) * (0.45 + throttleAggression * 0.65))
        : speedDiff < -1.5
          ? -0.35
          : 0.14;
    const spoolEfficiency = Math.min(1, Math.max(0, (this.rpm - 1350) / 1400));
    const targetBoost =
      loadFactor > 0.15
        ? -2.0 + loadFactor * spoolEfficiency * 20.5
        : loadFactor < 0
          ? -8.4
          : -5.8 + (this.speedMph / 70) * 3.6;
    this.boostPsi += (targetBoost - this.boostPsi) * Math.min(1, clampedDt * 5.2);

    // Coolant temperature warm-up toward 90°C thermostat setpoint
    const targetCoolant = this.scenario === "spirited" ? 94.5 : 90.0;
    const warmupRate = this.coolantTempC < 80 ? 1.8 : 0.25;
    this.coolantTempC +=
      (targetCoolant - this.coolantTempC) * Math.min(1, clampedDt * warmupRate * 0.25);

    // Distance & fuel economy
    const deltaMiles = (this.speedMph / 3600) * clampedDt;
    this.odometerMiles += deltaMiles;
    this.tripAMiles += deltaMiles;
    this.tripBMiles += deltaMiles;

    const loadMpgPenalty = Math.max(0, this.boostPsi + 4) * 1.4;
    const targetInstantMpg =
      this.speedMph < 1
        ? 0
        : Math.max(12, Math.min(99.9, 64 - loadMpgPenalty - Math.abs(this.speedMph - 52) * 0.32));
    this.instantMpg += (targetInstantMpg - this.instantMpg) * Math.min(1, clampedDt * 2.5);
    if (this.speedMph > 2) {
      this.avgMpg += (this.instantMpg - this.avgMpg) * clampedDt * 0.015;
    }

    const fuelBurnPct = (deltaMiles / (Math.max(15, this.avgMpg) * TANK_CAPACITY_GAL_UK)) * 100;
    this.fuelLevelPct = Math.max(2, this.fuelLevelPct - fuelBurnPct);

    const effectiveSpeed = this.overrides.speedMph ?? this.speedMph;
    const effectiveRpm = this.overrides.rpm ?? this.rpm;
    const effectiveBoost = this.overrides.boostPsi ?? this.boostPsi;
    const effectiveCoolant = this.overrides.coolantTempC ?? this.coolantTempC;
    const effectiveFuel = this.overrides.fuelLevelPct ?? this.fuelLevelPct;
    const effectiveOutsideTemp = this.overrides.outsideTempC ?? this.outsideTempC;
    const effectiveGear: GearValue =
      this.overrides.gear ?? (this.gearNum === 0 ? "N" : (String(this.gearNum) as GearValue));
    const effectiveBaro = this.overrides.barometricPressureKpa ?? this.barometricPressureKpa;
    const effectiveMap =
      this.overrides.intakeMapKpa ??
      Math.max(15, Math.min(260, effectiveBaro + effectiveBoost * 6.89476));
    const effectiveEngineLoad =
      this.overrides.engineLoadPct ??
      Math.max(12, Math.min(100, 18 + Math.max(0, (effectiveMap - 35) / 185) * 82));
    const effectiveThrottle =
      this.overrides.throttlePositionPct ??
      Math.max(3.5, Math.min(100, effectiveSpeed > 0.5 ? 4 + Math.max(0, loadFactor) * 86 : 4.2));
    const effectiveVoltage =
      this.overrides.controlModuleVoltageV ?? 14.2 + Math.sin(this.elapsedSec * 0.7) * 0.12;
    const effectiveIgnition: IgnitionStatus = this.overrides.ignitionStatus ?? "on";
    const effectiveHeadlights: HeadlightStatus =
      this.overrides.headlightStatus ?? (this.scenario === "idle" ? "sidelights" : "auto");
    const effectiveCruise: CruiseControlStatus =
      this.overrides.cruiseControlStatus ??
      (this.scenario === "motorway" && effectiveSpeed > 55 ? "active" : "standby");
    const effectiveStartStop: AutoStartStopStatus =
      this.overrides.autoStartStopStatus ?? (effectiveCoolant < 65 ? "inhibited" : "ready");

    const rangeMiles =
      this.overrides.rangeMiles ??
      Math.round((effectiveFuel / 100) * TANK_CAPACITY_GAL_UK * this.avgMpg);

    const shiftHint: ShiftHint =
      effectiveGear !== "N" && effectiveGear !== "P" && effectiveGear !== "R"
        ? effectiveRpm > 2750 && effectiveGear !== "6" && this.scenario !== "spirited"
          ? "up"
          : effectiveRpm < 1250 && effectiveGear !== "1" && effectiveSpeed > 8
            ? "down"
            : "none"
        : "none";

    // Occasional realistic turn signal blink in city scenario
    const blinkPulse = Math.floor(this.elapsedSec * 2.2) % 2 === 0;
    const cityTurnCycle = this.elapsedSec % 24;
    const simTurnLeft =
      this.scenario === "city" && cityTurnCycle > 9 && cityTurnCycle < 13 && blinkPulse;
    const simTurnRight =
      this.scenario === "city" && cityTurnCycle > 19 && cityTurnCycle < 22.5 && blinkPulse;

    const warnings: WarningLightsState = {
      ...DEFAULT_WARNINGS,
      coolantTemp: effectiveCoolant >= 112,
      lowFuel: effectiveFuel <= 14,
      parkingBrake: effectiveSpeed < 0.5 && this.scenario === "idle",
      turnLeft: simTurnLeft,
      turnRight: simTurnRight,
      ...this.warningOverrides,
    };
    const doors: DoorStatusState = {
      ...DEFAULT_DOORS,
      ...this.doorOverrides,
    };
    const derivedMessages: VehicleWarningMessage[] = [];
    if (warnings.lowFuel) {
      derivedMessages.push({
        id: "low-fuel",
        code: "IPC-FUEL-LOW",
        severity: "warning",
        title: "Low Fuel Level",
        detail: `Estimated range ${rangeMiles} miles remaining.`,
        active: true,
        timestamp: now,
      });
    }
    if (warnings.coolantTemp) {
      derivedMessages.push({
        id: "coolant-overtemp",
        code: "IPC-ENG-TEMP",
        severity: "critical",
        title: "Engine Coolant Overtemperature",
        detail: "Stop safely and allow engine to cool.",
        active: true,
        timestamp: now,
      });
    }
    if (Object.values(doors).some((open) => open === true)) {
      derivedMessages.push({
        id: "door-ajar",
        code: "IPC-DOOR-OPEN",
        severity: "warning",
        title: doors.boot ? "Boot Lid Open" : "Door Ajar",
        detail: "Check vehicle doors and tailgate.",
        active: true,
        timestamp: now,
      });
    }
    const messages =
      this.messageOverrides !== null
        ? this.messageOverrides.map((m) => ({ ...m, timestamp: Math.min(m.timestamp, now) }))
        : derivedMessages;

    const frame: RawTelemetryFrame = {
      timestamp: now,
      sequence: ++this.sequence,
      // NaN becomes null on JSON serialization; retain explicit invalid bench metadata.
      signalValidity: Object.fromEntries(
        Object.entries(this.faultInjections).filter(
          ([, mode]) => mode === "invalid" || mode === "missing",
        ),
      ),
      dataOrigin: "simulated",
      providerId: "browser-simulated-ecoboost",
      speedMph: this.applyFault("speedMph", Number(effectiveSpeed.toFixed(1))),
      rpm: this.applyFault("rpm", Math.round(effectiveRpm)),
      boostPsi: this.applyFault("boostPsi", Number(effectiveBoost.toFixed(1))),
      coolantTempC: this.applyFault("coolantTempC", Number(effectiveCoolant.toFixed(1))),
      fuelLevelPct: this.applyFault("fuelLevelPct", Number(effectiveFuel.toFixed(1))),
      rangeMiles: this.applyFault("rangeMiles", rangeMiles),
      outsideTempC: this.applyFault("outsideTempC", Number(effectiveOutsideTemp.toFixed(1))),
      gear: this.applyFault("gear", effectiveGear),
      shiftHint,
      ignitionStatus: this.applyFault("ignitionStatus", effectiveIgnition),
      intakeMapKpa: this.applyFault("intakeMapKpa", Number(effectiveMap.toFixed(1))),
      barometricPressureKpa: this.applyFault("barometricPressureKpa", Number(effectiveBaro.toFixed(1))),
      engineLoadPct: this.applyFault("engineLoadPct", Number(effectiveEngineLoad.toFixed(1))),
      throttlePositionPct: this.applyFault("throttlePositionPct", Number(effectiveThrottle.toFixed(1))),
      controlModuleVoltageV: this.applyFault("controlModuleVoltageV", Number(effectiveVoltage.toFixed(2))),
      headlightStatus: this.applyFault("headlightStatus", effectiveHeadlights),
      cruiseControlStatus: this.applyFault("cruiseControlStatus", effectiveCruise),
      autoStartStopStatus: this.applyFault("autoStartStopStatus", effectiveStartStop),
      warnings,
      doors,
      messages,
      trip: {
        odometerMiles: Number(this.odometerMiles.toFixed(1)),
        tripAMiles: Number(this.tripAMiles.toFixed(1)),
        tripBMiles: Number(this.tripBMiles.toFixed(1)),
        avgMpg: Number(this.avgMpg.toFixed(1)),
        instantMpg: Number(this.instantMpg.toFixed(1)),
        avgSpeedMph: Number(
          Math.max(0, this.tripAMiles / Math.max(0.05, this.driveTimeSec / 3600)).toFixed(0),
        ),
        driveTimeSec: Math.floor(this.driveTimeSec),
      },
    };

    this.lastFrozenFrame = frame;
    return frame;
  }

  private applyFault<T>(key: SignalKey, value: T): unknown {
    const mode = this.faultInjections[key];
    if (!mode || mode === "none" || mode === "stale") return value;
    if (mode === "missing") return undefined;
    if (mode === "invalid") {
      if (
        key === "gear" ||
        key === "ignitionStatus" ||
        key === "headlightStatus" ||
        key === "cruiseControlStatus" ||
        key === "autoStartStopStatus"
      ) {
        return "INVALID_ENUM";
      }
      return Number.NaN;
    }
    return value;
  }

  private computeScenarioTargets(t: number): {
    targetSpeed: number;
    throttleAggression: number;
    upshiftRpm: number;
    downshiftRpm: number;
  } {
    switch (this.scenario) {
      case "idle":
      case "coldStart":
        return { targetSpeed: 0, throttleAggression: 0.1, upshiftRpm: 2500, downshiftRpm: 1200 };
      case "motorway": {
        const cruise = 70 + Math.sin(t * 0.22) * 4.5 + Math.sin(t * 0.08) * 3;
        return {
          targetSpeed: cruise,
          throttleAggression: 0.35,
          upshiftRpm: 2900,
          downshiftRpm: 1650,
        };
      }
      case "spirited": {
        const wave = (Math.sin(t * 0.42) + 1) / 2;
        const targetSpeed = 24 + wave * 64;
        return {
          targetSpeed,
          throttleAggression: 0.95,
          upshiftRpm: 5900,
          downshiftRpm: 2800,
        };
      }
      case "city":
      default: {
        const cycle = t % 28;
        let targetSpeed = 0;
        if (cycle < 3) targetSpeed = 0;
        else if (cycle < 11) targetSpeed = 32;
        else if (cycle < 16) targetSpeed = 18;
        else if (cycle < 23) targetSpeed = 42;
        else targetSpeed = 0;
        return {
          targetSpeed,
          throttleAggression: 0.55,
          upshiftRpm: 2850,
          downshiftRpm: 1450,
        };
      }
    }
  }
}
