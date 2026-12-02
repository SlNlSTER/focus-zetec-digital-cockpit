import type { CanDiagnostics } from "./can-diagnostics";

export type SignalStatus = "valid" | "stale" | "invalid" | "missing";

export type DataOrigin = "simulated" | "recorded" | "vehicle" | "unknown";

export type SignalDerivation = "decoded" | "calculated" | "simulated";

export type GearValue = "P" | "R" | "N" | "1" | "2" | "3" | "4" | "5" | "6";

export type ShiftHint = "up" | "down" | "none";

export type IgnitionStatus = "off" | "accessory" | "on" | "crank";

export type HeadlightStatus = "off" | "sidelights" | "dipped" | "auto" | "mainBeam";

export type CruiseControlStatus = "off" | "standby" | "active" | "limiter";

export type AutoStartStopStatus = "off" | "ready" | "active" | "inhibited";

export type MessageSeverity = "info" | "warning" | "critical";

export type ClusterTheme = "normal" | "sport" | "eco" | "night";

export type TelemetrySource = "simulator" | "recorded" | "websocket" | "ws-loopback";

export type ConnectionState = "connected" | "connecting" | "disconnected" | "error";

export type DriveScenario = "idle" | "city" | "motorway" | "spirited" | "coldStart";

export type TripMode = "tripA" | "tripB" | "fuelEconomy" | "odometer";

export type NumericSignalKey =
  | "speedMph"
  | "rpm"
  | "boostPsi"
  | "coolantTempC"
  | "fuelLevelPct"
  | "rangeMiles"
  | "outsideTempC"
  | "intakeMapKpa"
  | "barometricPressureKpa"
  | "engineLoadPct"
  | "throttlePositionPct"
  | "controlModuleVoltageV";

export type EnumSignalKey =
  | "gear"
  | "ignitionStatus"
  | "headlightStatus"
  | "cruiseControlStatus"
  | "autoStartStopStatus";

export type SignalKey = NumericSignalKey | EnumSignalKey;

export interface SignalValue<T> {
  value: T | null;
  raw: unknown;
  status: SignalStatus;
  updatedAt: number;
  ageMs: number;
  reason?: string;
  derivation?: SignalDerivation;
}

export interface WarningLightsState {
  checkEngine: boolean | null;
  oilPressure: boolean | null;
  battery: boolean | null;
  abs: boolean | null;
  tractionControl: boolean | null;
  tpms: boolean | null;
  seatbelt: boolean | null;
  parkingBrake: boolean | null;
  highBeam: boolean | null;
  coolantTemp: boolean | null;
  lowFuel: boolean | null;
  turnLeft: boolean | null;
  turnRight: boolean | null;
  airbag: boolean | null;
  brakeSystem: boolean | null;
  powerSteering: boolean | null;
  powertrainMalfunction: boolean | null;
  frontFog: boolean | null;
  rearFog: boolean | null;
}

export interface DoorStatusState {
  driver: boolean | null;
  passenger: boolean | null;
  rearLeft: boolean | null;
  rearRight: boolean | null;
  boot: boolean | null;
}

export interface VehicleWarningMessage {
  id: string;
  code: string;
  severity: MessageSeverity;
  title: string;
  detail: string | null;
  active: boolean;
  timestamp: number;
}

export interface TripComputerData {
  odometerMiles: number | null;
  tripAMiles: number | null;
  tripBMiles: number | null;
  avgMpg: number | null;
  instantMpg: number | null;
  avgSpeedMph: number | null;
  driveTimeSec: number | null;
}

export interface TripCounterSummary {
  distanceMiles: number | null;
  driveTimeSec: number | null;
  avgSpeedMph: number | null;
  updatedAt: number;
  calculated: boolean;
}

export interface RawTelemetryFrame {
  canDiagnostics?: unknown;
  calculatedSignals?: unknown;
  signalTimestamps?: unknown;
  signalValidity?: unknown;
  warningTimestamps?: unknown;
  warningValidity?: unknown;
  doorTimestamps?: unknown;
  doorValidity?: unknown;
  tripTimestamps?: unknown;
  tripValidity?: unknown;
  timestamp?: unknown;
  sequence?: unknown;
  dataOrigin?: unknown;
  providerId?: unknown;
  speedMph?: unknown;
  rpm?: unknown;
  boostPsi?: unknown;
  coolantTempC?: unknown;
  fuelLevelPct?: unknown;
  rangeMiles?: unknown;
  outsideTempC?: unknown;
  gear?: unknown;
  shiftHint?: unknown;
  ignitionStatus?: unknown;
  intakeMapKpa?: unknown;
  barometricPressureKpa?: unknown;
  engineLoadPct?: unknown;
  throttlePositionPct?: unknown;
  controlModuleVoltageV?: unknown;
  headlightStatus?: unknown;
  cruiseControlStatus?: unknown;
  autoStartStopStatus?: unknown;
  warnings?: unknown;
  doors?: unknown;
  trip?: unknown;
  messages?: unknown;
}

export type TelemetryHealth = "healthy" | "degraded" | "fault" | "disconnected";

export interface ProcessedTelemetry {
  canDiagnostics: CanDiagnostics | null;
  speedMph: SignalValue<number>;
  rpm: SignalValue<number>;
  boostPsi: SignalValue<number>;
  coolantTempC: SignalValue<number>;
  fuelLevelPct: SignalValue<number>;
  rangeMiles: SignalValue<number>;
  outsideTempC: SignalValue<number>;
  gear: SignalValue<GearValue>;
  shiftHint: ShiftHint;
  ignitionStatus: SignalValue<IgnitionStatus>;
  intakeMapKpa: SignalValue<number>;
  barometricPressureKpa: SignalValue<number>;
  engineLoadPct: SignalValue<number>;
  throttlePositionPct: SignalValue<number>;
  controlModuleVoltageV: SignalValue<number>;
  headlightStatus: SignalValue<HeadlightStatus>;
  cruiseControlStatus: SignalValue<CruiseControlStatus>;
  autoStartStopStatus: SignalValue<AutoStartStopStatus>;
  warnings: WarningLightsState;
  warningSignals: Record<keyof WarningLightsState, SignalValue<boolean>>;
  doors: DoorStatusState;
  doorSignals: Record<keyof DoorStatusState, SignalValue<boolean>>;
  tripSignals: Record<keyof TripComputerData, SignalValue<number>>;
  messages: VehicleWarningMessage[];
  messagesSignal: SignalValue<number>;
  lastSequence: number | null;
  rejectedFrameCount: number;
  rejectionReason: string | null;
  trip: TripComputerData;
  tripCounters: { tripA: TripCounterSummary; tripB: TripCounterSummary } | null;
  source: TelemetrySource;
  dataOrigin: DataOrigin;
  providerId: string;
  connectionState: ConnectionState;
  lastFrameAt: number;
  frameAgeMs: number;
  overallHealth: TelemetryHealth;
  faultCount: number;
  staleCount: number;
  missingCount: number;
}

export type FaultInjectionMode = "none" | "stale" | "invalid" | "missing";

export interface ManualOverrides {
  speedMph?: number;
  rpm?: number;
  boostPsi?: number;
  coolantTempC?: number;
  fuelLevelPct?: number;
  rangeMiles?: number;
  outsideTempC?: number;
  gear?: GearValue;
  ignitionStatus?: IgnitionStatus;
  intakeMapKpa?: number;
  barometricPressureKpa?: number;
  engineLoadPct?: number;
  throttlePositionPct?: number;
  controlModuleVoltageV?: number;
  headlightStatus?: HeadlightStatus;
  cruiseControlStatus?: CruiseControlStatus;
  autoStartStopStatus?: AutoStartStopStatus;
}

export type FaultInjections = Partial<Record<SignalKey, FaultInjectionMode>>;

export const DEFAULT_WARNINGS: WarningLightsState = {
  checkEngine: false,
  oilPressure: false,
  battery: false,
  abs: false,
  tractionControl: false,
  tpms: false,
  seatbelt: false,
  parkingBrake: false,
  highBeam: false,
  coolantTemp: false,
  lowFuel: false,
  turnLeft: false,
  turnRight: false,
  airbag: false,
  brakeSystem: false,
  powerSteering: false,
  powertrainMalfunction: false,
  frontFog: false,
  rearFog: false,
};
export const DEFAULT_DOORS: DoorStatusState = {
  driver: false,
  passenger: false,
  rearLeft: false,
  rearRight: false,
  boot: false,
};
export const WARNING_KEYS = Object.keys(DEFAULT_WARNINGS) as (keyof WarningLightsState)[];
export const DOOR_KEYS = Object.keys(DEFAULT_DOORS) as (keyof DoorStatusState)[];
export const TRIP_KEYS: (keyof TripComputerData)[] = [
  "odometerMiles",
  "tripAMiles",
  "tripBMiles",
  "avgMpg",
  "instantMpg",
  "avgSpeedMph",
  "driveTimeSec",
];
