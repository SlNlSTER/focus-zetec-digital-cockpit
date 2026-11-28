"""Nullable read-only telemetry: only simulator providers may invent measurements."""
from __future__ import annotations
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator

DataOrigin = Literal["simulated", "vehicle"]
GearValue = Literal["P", "R", "N", "1", "2", "3", "4", "5", "6"]
ShiftHint = Literal["up", "down", "none"]
DriveScenario = Literal["idle", "city", "motorway", "spirited", "coldStart"]
Validity = Literal["valid", "invalid", "missing"]
SignalKey = Literal["speedMph", "rpm", "boostPsi", "coolantTempC", "fuelLevelPct", "rangeMiles", "outsideTempC", "gear"]
WarningKey = Literal["checkEngine", "oilPressure", "battery", "abs", "tractionControl", "tpms", "seatbelt", "parkingBrake", "highBeam", "coolantTemp", "lowFuel", "turnLeft", "turnRight"]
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

class TripComputer(StrictModel):
    odometerMiles: float | None = Field(default=None, ge=0, le=9999999)
    tripAMiles: float | None = Field(default=None, ge=0, le=9999999)
    tripBMiles: float | None = Field(default=None, ge=0, le=9999999)
    avgMpg: float | None = Field(default=None, ge=0, le=999)
    instantMpg: float | None = Field(default=None, ge=0, le=999)
    avgSpeedMph: int | None = Field(default=None, ge=0, le=160)
    driveTimeSec: int | None = Field(default=None, ge=0, le=9007199254740991)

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
    warnings: WarningLights | None = None
    trip: TripComputer | None = None
    signalTimestamps: dict[SignalKey, int] = Field(default_factory=dict)
    signalValidity: dict[SignalKey, Validity] = Field(default_factory=dict)
    warningTimestamps: dict[WarningKey, int] = Field(default_factory=dict)
    warningValidity: dict[WarningKey, Validity] = Field(default_factory=dict)
    tripTimestamps: dict[TripKey, int] = Field(default_factory=dict)
    tripValidity: dict[TripKey, Validity] = Field(default_factory=dict)

    @model_validator(mode="after")
    def measurement_metadata(self) -> TelemetryFrame:
        groups = [
            (list(SignalKey.__args__), self, self.signalTimestamps, self.signalValidity),
            (list(WarningLights.model_fields), self.warnings, self.warningTimestamps, self.warningValidity),
            (list(TripComputer.model_fields), self.trip, self.tripTimestamps, self.tripValidity),
        ]
        for keys, values, timestamps, validity in groups:
            for key in keys:
                value = getattr(values, key, None)
                # Missing metadata timestamps values sampled with this frame, never fills a value.
                measured_at = timestamps.setdefault(key, self.timestamp)
                if measured_at <= 0 or measured_at > self.timestamp:
                    raise ValueError("Sample timestamp must be positive and no later than the frame")
                state = validity.setdefault(key, "missing" if value is None else "valid")
                if state == "valid" and value is None:
                    raise ValueError("Unavailable samples cannot be marked valid")
        return self

class HealthResponse(StrictModel):
    status: Literal["ok"]
    providerId: str
    dataOrigin: DataOrigin
    readOnly: bool = True
    websocketPath: str = "/ws/telemetry"
