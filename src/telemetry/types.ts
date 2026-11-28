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
  checkEngine: boolean;
  oilPressure: boolean;
  battery: boolean;
  abs: boolean;
  tractionControl: boolean;
  tpms: boolean;
  seatbelt: boolean;
  parkingBrake: boolean;
  highBeam: boolean;
  coolantTemp: boolean;
  lowFuel: boolean;
  turnLeft: boolean;
  turnRight: boolean;
}

export interface TripComputerData {
  odometerMiles: number;
  tripAMiles: number;
  tripBMiles: number;
  avgMpg: number;
  instantMpg: number;
  avgSpeedMph: number;
  driveTimeSec: number;
}

export interface RawTelemetryFrame {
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
  warnings?: Partial<WarningLightsState>;
  trip?: Partial<TripComputerData>;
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