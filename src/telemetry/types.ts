export type SignalStatus = "valid" | "stale" | "invalid" | "missing";

export type DataOrigin = "simulated" | "vehicle" | "unknown";

export type GearValue = "P" | "R" | "N" | "1" | "2" | "3" | "4" | "5" | "6";

export type ShiftHint = "up" | "down" | "none";

export type ClusterTheme = "normal" | "sport" | "eco" | "night";

export type TelemetrySource = "simulator" | "websocket" | "ws-loopback";

export type ConnectionState = "connected" | "connecting" | "disconnected" | "error";

export type DriveScenario = "idle" | "city" | "motorway" | "spirited" | "coldStart";

export type TripMode = "tripA" | "tripB" | "fuelEconomy" | "odometer";

export type SignalKey =
  | "speedMph"
  | "rpm"
  | "boostPsi"
  | "coolantTempC"
  | "fuelLevelPct"
  | "rangeMiles"
  | "outsideTempC"
  | "gear";

export interface SignalValue<T> {
  value: T | null;
  raw: unknown;
  status: SignalStatus;
  updatedAt: number;
  ageMs: number;
  reason?: string;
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

export interface RawTelemetryFrame {
  signalTimestamps?: unknown;
  signalValidity?: unknown;
  warningTimestamps?: unknown;
  warningValidity?: unknown;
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
  warnings?: unknown;
  trip?: unknown;
}

export type TelemetryHealth = "healthy" | "degraded" | "fault" | "disconnected";

export interface ProcessedTelemetry {
  speedMph: SignalValue<number>;
  rpm: SignalValue<number>;
  boostPsi: SignalValue<number>;
  coolantTempC: SignalValue<number>;
  fuelLevelPct: SignalValue<number>;
  rangeMiles: SignalValue<number>;
  outsideTempC: SignalValue<number>;
  gear: SignalValue<GearValue>;
  shiftHint: ShiftHint;
  warnings: WarningLightsState;
  warningSignals: Record<keyof WarningLightsState, SignalValue<boolean>>;
  tripSignals: Record<keyof TripComputerData, SignalValue<number>>;
  lastSequence: number | null;
  rejectedFrameCount: number;
  rejectionReason: string | null;
  trip: TripComputerData;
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
};
export const WARNING_KEYS = Object.keys(DEFAULT_WARNINGS) as (keyof WarningLightsState)[];
export const TRIP_KEYS: (keyof TripComputerData)[] = [
  "odometerMiles",
  "tripAMiles",
  "tripBMiles",
  "avgMpg",
  "instantMpg",
  "avgSpeedMph",
  "driveTimeSec",
];
