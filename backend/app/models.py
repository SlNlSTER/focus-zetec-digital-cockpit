"""Nullable read-only telemetry: only simulator providers may invent measurements."""
from __future__ import annotations
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator

DataOrigin = Literal["simulated", "recorded", "vehicle"]
GearValue = Literal["P", "R", "N", "1", "2", "3", "4", "5", "6"]
ShiftHint = Literal["up", "down", "none"]
IgnitionStatus = Literal["off", "accessory", "on", "crank"]
HeadlightStatus = Literal["off", "sidelights", "dipped", "auto", "mainBeam"]
CruiseControlStatus = Literal["off", "standby", "active", "limiter"]
AutoStartStopStatus = Literal["off", "ready", "active", "inhibited"]
MessageSeverity = Literal["info", "warning", "critical"]
DriveScenario = Literal["idle", "city", "motorway", "spirited", "coldStart"]
Validity = Literal["valid", "invalid", "missing"]
SignalKey = Literal[
    "speedMph",
    "rpm",
    "boostPsi",
    "coolantTempC",
    "fuelLevelPct",
    "rangeMiles",
    "outsideTempC",
    "gear",
    "ignitionStatus",
    "intakeMapKpa",
    "barometricPressureKpa",
    "engineLoadPct",
    "throttlePositionPct",
    "controlModuleVoltageV",
    "headlightStatus",
    "cruiseControlStatus",
    "autoStartStopStatus",
]
WarningKey = Literal[
    "checkEngine",
    "oilPressure",
    "battery",
    "abs",
    "tractionControl",
    "tpms",
    "seatbelt",
    "parkingBrake",
    "highBeam",
    "coolantTemp",
    "lowFuel",
    "turnLeft",
    "turnRight",
    "airbag",
    "brakeSystem",
    "powerSteering",
    "powertrainMalfunction",
    "frontFog",
    "rearFog",
]
DoorKey = Literal["driver", "passenger", "rearLeft", "rearRight", "boot"]
TripKey = Literal["odometerMiles", "tripAMiles", "tripBMiles", "avgMpg", "instantMpg", "avgSpeedMph", "driveTimeSec"]

class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)

class WarningLights(StrictModel):
    checkEngine: StrictBool | None = None
    oilPressure: StrictBool | None = None
    battery: StrictBool | None = None
    abs: StrictBool | None = None
    tractionControl: StrictBool | None = None
    tpms: StrictBool | None = None
    seatbelt: StrictBool | None = None
    parkingBrake: StrictBool | None = None
    highBeam: StrictBool | None = None
    coolantTemp: StrictBool | None = None
    lowFuel: StrictBool | None = None
    turnLeft: StrictBool | None = None
    turnRight: StrictBool | None = None
    airbag: StrictBool | None = None
    brakeSystem: StrictBool | None = None
    powerSteering: StrictBool | None = None
    powertrainMalfunction: StrictBool | None = None
    frontFog: StrictBool | None = None
    rearFog: StrictBool | None = None

class DoorStatus(StrictModel):
    driver: StrictBool | None = None
    passenger: StrictBool | None = None
    rearLeft: StrictBool | None = None
    rearRight: StrictBool | None = None
    boot: StrictBool | None = None

class VehicleWarningMessage(StrictModel):
    id: str = Field(..., min_length=1, max_length=64, pattern=r"\S")
    code: str = Field(..., min_length=1, max_length=32, pattern=r"\S")
    severity: MessageSeverity
    title: str = Field(..., min_length=1, max_length=120, pattern=r"\S")
    detail: str | None = Field(default=None, max_length=240)
    active: StrictBool = True
    timestamp: int = Field(..., gt=0, le=9007199254740991)

class TripComputer(StrictModel):
    odometerMiles: float | None = Field(default=None, ge=0, le=9999999)
    tripAMiles: float | None = Field(default=None, ge=0, le=9999999)
    tripBMiles: float | None = Field(default=None, ge=0, le=9999999)
    avgMpg: float | None = Field(default=None, ge=0, le=999)
    instantMpg: float | None = Field(default=None, ge=0, le=999)
    avgSpeedMph: int | None = Field(default=None, ge=0, le=160)
    driveTimeSec: int | None = Field(default=None, ge=0, le=9007199254740991)

class CanMappingEntry(StrictModel):
    key: str = Field(max_length=160)
    network: Literal["can0", "can1"]
    name: str = Field(max_length=100)
    target: str = Field(max_length=100)
    unit: str = Field(max_length=32)
    definitionStatus: Literal["software_verified", "unverified", "unsupported", "disabled"]
    validity: Validity
    value: float | int | None = None
    timestamp: int | None = Field(default=None, gt=0, le=9007199254740991)
    reason: str = Field(max_length=240)

class OfflineNavigationEvent(StrictModel):
    id: str = Field(min_length=1, max_length=64)
    action: Literal["up", "down", "left", "right", "ok"]
    timestamp: int = Field(gt=0, le=9007199254740991)

class CanDiagnostics(StrictModel):
    format: Literal["dcv2-can-mapping"]
    version: Literal[1]
    files: list[str] = Field(max_length=2)
    definitionCount: int = Field(ge=0, le=256)
    entries: list[CanMappingEntry] = Field(max_length=256)
    malformedRecords: int = Field(ge=0)
    conflicts: int = Field(ge=0)
    elapsedMs: float = Field(ge=0)
    durationMs: float = Field(ge=0)
    rate: float = Field(ge=0.25, le=4)
    finished: StrictBool
    events: list[OfflineNavigationEvent] = Field(default_factory=list, max_length=64)

class TelemetryFrame(StrictModel):
    timestamp: int = Field(..., gt=0, le=9007199254740991)
    sequence: int = Field(..., ge=0, le=9007199254740991)
    dataOrigin: DataOrigin  # provider must identify its origin explicitly
    providerId: str = Field(..., min_length=1, max_length=128, pattern=r"\S")
    speedMph: float | None = Field(default=None, ge=0, le=160)
    rpm: int | None = Field(default=None, ge=0, le=8000)
    boostPsi: float | None = Field(default=None, ge=-15, le=25)
    coolantTempC: float | None = Field(default=None, ge=-40, le=150)
    fuelLevelPct: float | None = Field(default=None, ge=0, le=100)
    rangeMiles: int | None = Field(default=None, ge=0, le=999)
    outsideTempC: float | None = Field(default=None, ge=-40, le=65)
    gear: GearValue | None = None
    shiftHint: ShiftHint | None = None
    ignitionStatus: IgnitionStatus | None = None
    intakeMapKpa: float | None = Field(default=None, ge=10, le=300)
    barometricPressureKpa: float | None = Field(default=None, ge=50, le=120)
    engineLoadPct: float | None = Field(default=None, ge=0, le=100)
    throttlePositionPct: float | None = Field(default=None, ge=0, le=100)
    controlModuleVoltageV: float | None = Field(default=None, ge=6, le=18)
    headlightStatus: HeadlightStatus | None = None
    cruiseControlStatus: CruiseControlStatus | None = None
    autoStartStopStatus: AutoStartStopStatus | None = None
    warnings: WarningLights | None = None
    doors: DoorStatus | None = None
    trip: TripComputer | None = None
    messages: list[VehicleWarningMessage] | None = None
    signalTimestamps: dict[SignalKey, int] = Field(default_factory=dict)
    signalValidity: dict[SignalKey, Validity] = Field(default_factory=dict)
    warningTimestamps: dict[WarningKey, int] = Field(default_factory=dict)
    warningValidity: dict[WarningKey, Validity] = Field(default_factory=dict)
    doorTimestamps: dict[DoorKey, int] = Field(default_factory=dict)
    doorValidity: dict[DoorKey, Validity] = Field(default_factory=dict)
    tripTimestamps: dict[TripKey, int] = Field(default_factory=dict)
    tripValidity: dict[TripKey, Validity] = Field(default_factory=dict)
    calculatedSignals: list[str] | None = Field(default=None, max_length=32)
    canDiagnostics: CanDiagnostics | None = None

    @model_validator(mode="after")
    def measurement_metadata(self) -> TelemetryFrame:
        groups = [
            (list(SignalKey.__args__), self, self.signalTimestamps, self.signalValidity),
            (list(WarningLights.model_fields), self.warnings, self.warningTimestamps, self.warningValidity),
            (list(DoorStatus.model_fields), self.doors, self.doorTimestamps, self.doorValidity),
            (list(TripComputer.model_fields), self.trip, self.tripTimestamps, self.tripValidity),
        ]
        for keys, values, timestamps, validity in groups:
            for key in keys:
                value = getattr(values, key, None)
                state = validity.setdefault(key, "missing" if value is None else "valid")
                if state == "valid" and value is None:
                    raise ValueError("Unavailable samples cannot be marked valid")
                if key in timestamps:
                    measured_at = timestamps[key]
                    if measured_at <= 0 or measured_at > self.timestamp:
                        raise ValueError("Sample timestamp must be positive and no later than the frame")
                    if state == "missing":
                        del timestamps[key]
                elif state != "missing":
                    # Default timestamp only for present (valid or invalid) samples, never missing ones.
                    timestamps[key] = self.timestamp
        if self.messages is not None:
            for msg in self.messages:
                if msg.timestamp > self.timestamp:
                    raise ValueError("Warning message timestamp cannot be later than the frame")
        if self.canDiagnostics is not None:
            for entry in self.canDiagnostics.entries:
                if entry.timestamp is not None and entry.timestamp > self.timestamp:
                    raise ValueError("CAN measurement timestamp cannot be later than frame")
            if any(event.timestamp > self.timestamp for event in self.canDiagnostics.events):
                raise ValueError("Navigation event timestamp cannot be later than frame")
        return self

class HealthResponse(StrictModel):
    status: Literal["ok"]
    providerId: str
    dataOrigin: DataOrigin
    readOnly: bool = True
    websocketPath: str = "/ws/telemetry"
