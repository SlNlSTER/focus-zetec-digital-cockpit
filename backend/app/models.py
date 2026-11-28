"""Canonical telemetry schemas for the Focus Mk3.5 digital instrument cluster.

All frames carry explicit `dataOrigin` metadata so simulated bench-testing data
is never confused with future live vehicle telemetry. Read-only by design: no
vehicle actuation or control command models exist in this module.
"""

from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field

DataOrigin = Literal["simulated", "vehicle"]
GearValue = Literal["P", "R", "N", "1", "2", "3", "4", "5", "6"]
ShiftHint = Literal["up", "down", "none"]
DriveScenario = Literal["idle", "city", "motorway", "spirited", "coldStart"]


class WarningLights(BaseModel):
    checkEngine: bool = False
    oilPressure: bool = False
    battery: bool = False
    abs: bool = False
    tractionControl: bool = False
    tpms: bool = False
    seatbelt: bool = False
    parkingBrake: bool = False
    highBeam: bool = False
    coolantTemp: bool = False
    lowFuel: bool = False
    turnLeft: bool = False
    turnRight: bool = False


class TripComputer(BaseModel):
    odometerMiles: float
    tripAMiles: float
    tripBMiles: float
    avgMpg: float
    instantMpg: float
    avgSpeedMph: int
    driveTimeSec: int


class TelemetryFrame(BaseModel):
    """Read-only telemetry frame streamed over ws://localhost:8765/ws/telemetry."""

    timestamp: int = Field(..., description="UTC epoch milliseconds when sample was produced")
    sequence: int = Field(..., ge=0, description="Monotonic frame counter")
    dataOrigin: DataOrigin = Field(
        default="simulated",
        description="Explicitly distinguishes simulated bench data from future vehicle telemetry",
    )
    providerId: str = Field(..., description="Identifier of the active telemetry provider")
    speedMph: float = Field(..., ge=0.0, le=160.0)
    rpm: int = Field(..., ge=0, le=8000)
    boostPsi: float = Field(..., ge=-15.0, le=25.0)
    coolantTempC: float = Field(..., ge=-40.0, le=150.0)
    fuelLevelPct: float = Field(..., ge=0.0, le=100.0)
    rangeMiles: int = Field(..., ge=0, le=999)
    outsideTempC: float = Field(..., ge=-40.0, le=65.0)
    gear: GearValue
    shiftHint: ShiftHint = "none"
    warnings: WarningLights = Field(default_factory=WarningLights)
    trip: TripComputer


class HealthResponse(BaseModel):
    status: Literal["ok"]
    providerId: str
    dataOrigin: DataOrigin
    readOnly: bool = True
    websocketPath: str = "/ws/telemetry"