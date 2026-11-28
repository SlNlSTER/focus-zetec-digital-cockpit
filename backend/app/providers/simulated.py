"""Simulated 2017 Ford Focus Mk3.5 Zetec 1.0 EcoBoost (125 PS, 6-speed B6) provider.

Clearly labelled with `dataOrigin="simulated"` and strictly separated from any
future hardware/CAN-bus telemetry provider.
"""

from __future__ import annotations

import math
from app.models import (
    AutoStartStopStatus,
    CruiseControlStatus,
    DataOrigin,
    DoorStatus,
    DriveScenario,
    GearValue,
    HeadlightStatus,
    ShiftHint,
    TelemetryFrame,
    TripComputer,
    VehicleWarningMessage,
    WarningLights,
)
from .base import TelemetryProvider

GEAR_MPH_PER_1000_RPM: dict[int, float] = {
    1: 5.2,
    2: 9.4,
    3: 14.3,
    4: 19.6,
    5: 24.4,
    6: 29.2,
}

TANK_CAPACITY_GAL_UK = 12.1  # 55 L Ford Focus Mk3.5 fuel tank


class SimulatedEcoBoostProvider(TelemetryProvider):
    """Deterministic, offline 1.0 EcoBoost bench-testing telemetry simulator."""

    def __init__(self, scenario: DriveScenario = "city") -> None:
        self._scenario: DriveScenario = scenario
        self._sequence = 0
        self._elapsed_sec = 0.0
        self._speed_mph = 0.0
        self._rpm = 850.0
        self._boost_psi = -6.2
        self._coolant_temp_c = 88.0
        self._fuel_level_pct = 74.0
        self._outside_temp_c = 14.5
        self._barometric_kpa = 101.3
        self._gear_num = 0
        self._odometer_miles = 48214.6
        self._trip_a_miles = 18.4
        self._trip_b_miles = 242.7
        self._avg_mpg = 46.8
        self._instant_mpg = 0.0
        self._drive_time_sec = 1420.0
        self.set_scenario(scenario)

    @property
    def provider_id(self) -> str:
        return "simulated-focus-mk35-ecoboost"

    @property
    def data_origin(self) -> DataOrigin:
        return "simulated"

    def set_scenario(self, scenario: DriveScenario) -> None:
        self._scenario = scenario
        self._elapsed_sec = 0.0
        if scenario == "coldStart":
            self._coolant_temp_c = 32.0
            self._speed_mph = 0.0
            self._rpm = 1180.0
            self._gear_num = 0
        elif scenario == "motorway":
            self._speed_mph = 68.0
            self._gear_num = 6
            self._coolant_temp_c = 90.0
        elif scenario == "spirited":
            self._speed_mph = 34.0
            self._gear_num = 2
            self._coolant_temp_c = 92.0
        elif scenario == "idle":
            self._speed_mph = 0.0
            self._gear_num = 0
            self._coolant_temp_c = 90.0

    def sample(self, dt_sec: float, now_ms: int) -> TelemetryFrame:
        dt = min(max(dt_sec, 0.001), 0.1)
        self._elapsed_sec += dt
        self._drive_time_sec += dt
        self._sequence += 1

        target_speed, aggression, upshift_rpm, downshift_rpm = self._scenario_targets(
            self._elapsed_sec
        )

        speed_diff = target_speed - self._speed_mph
        accel_rate = 5.5 + aggression * 14.0 if speed_diff >= 0 else 11.0 + aggression * 6.0
        delta_speed = math.copysign(min(abs(speed_diff), accel_rate * dt), speed_diff)
        self._speed_mph = max(0.0, min(140.0, self._speed_mph + delta_speed))

        if self._speed_mph < 0.8:
            self._gear_num = 0
        else:
            if self._gear_num == 0:
                self._gear_num = 1
            ratio = GEAR_MPH_PER_1000_RPM[self._gear_num]
            projected_rpm = (self._speed_mph / ratio) * 1000.0
            if projected_rpm > upshift_rpm and self._gear_num < 6:
                self._gear_num += 1
            elif projected_rpm < downshift_rpm and self._gear_num > 1:
                self._gear_num -= 1

        idle_rpm = 1140.0 if self._coolant_temp_c < 55.0 else 850.0
        idle_jitter = math.sin(self._elapsed_sec * 9.5) * 14.0
        if self._gear_num == 0:
            target_rpm = idle_rpm + idle_jitter
        else:
            target_rpm = max(
                idle_rpm,
                (self._speed_mph / GEAR_MPH_PER_1000_RPM[self._gear_num]) * 1000.0,
            )
        self._rpm += (target_rpm - self._rpm) * min(1.0, dt * 9.0)
        self._rpm = max(0.0, min(7000.0, self._rpm))

        if speed_diff > 1.2:
            load_factor = min(1.0, (speed_diff / 18.0) * (0.45 + aggression * 0.65))
        elif speed_diff < -1.5:
            load_factor = -0.35
        else:
            load_factor = 0.14

        spool_eff = min(1.0, max(0.0, (self._rpm - 1350.0) / 1400.0))
        if load_factor > 0.15:
            target_boost = -2.0 + load_factor * spool_eff * 20.5
        elif load_factor < 0:
            target_boost = -8.4
        else:
            target_boost = -5.8 + (self._speed_mph / 70.0) * 3.6
        self._boost_psi += (target_boost - self._boost_psi) * min(1.0, dt * 5.2)
        self._boost_psi = max(-10.0, min(20.0, self._boost_psi))

        target_coolant = 94.5 if self._scenario == "spirited" else 90.0
        warmup_rate = 1.8 if self._coolant_temp_c < 80.0 else 0.25
        self._coolant_temp_c += (target_coolant - self._coolant_temp_c) * min(
            1.0, dt * warmup_rate * 0.25
        )

        delta_miles = (self._speed_mph / 3600.0) * dt
        self._odometer_miles += delta_miles
        self._trip_a_miles += delta_miles
        self._trip_b_miles += delta_miles

        load_penalty = max(0.0, self._boost_psi + 4.0) * 1.4
        if self._speed_mph < 1.0:
            target_inst_mpg = 0.0
        else:
            target_inst_mpg = max(
                12.0, min(99.9, 64.0 - load_penalty - abs(self._speed_mph - 52.0) * 0.32)
            )
        self._instant_mpg += (target_inst_mpg - self._instant_mpg) * min(1.0, dt * 2.5)
        if self._speed_mph > 2.0:
            self._avg_mpg += (self._instant_mpg - self._avg_mpg) * dt * 0.015

        fuel_burn_pct = (delta_miles / (max(15.0, self._avg_mpg) * TANK_CAPACITY_GAL_UK)) * 100.0
        self._fuel_level_pct = max(2.0, self._fuel_level_pct - fuel_burn_pct)

        gear_val: GearValue = "N" if self._gear_num == 0 else str(self._gear_num)  # type: ignore[assignment]
        range_miles = int(
            round((self._fuel_level_pct / 100.0) * TANK_CAPACITY_GAL_UK * self._avg_mpg)
        )

        shift_hint: ShiftHint = "none"
        if self._gear_num > 0:
            if self._rpm > 2750 and self._gear_num < 6 and self._scenario != "spirited":
                shift_hint = "up"
            elif self._rpm < 1250 and self._gear_num > 1 and self._speed_mph > 8:
                shift_hint = "down"

        blink_pulse = int(self._elapsed_sec * 2.2) % 2 == 0
        city_cycle = self._elapsed_sec % 24.0
        turn_left = self._scenario == "city" and 9.0 < city_cycle < 13.0 and blink_pulse
        turn_right = self._scenario == "city" and 19.0 < city_cycle < 22.5 and blink_pulse

        warning_values = dict.fromkeys(WarningLights.model_fields, False)
        warning_values.update(
            parkingBrake=self._speed_mph < 0.5 and self._scenario == "idle",
            coolantTemp=self._coolant_temp_c >= 112.0,
            lowFuel=self._fuel_level_pct <= 14.0,
            turnLeft=turn_left,
            turnRight=turn_right,
        )

        warnings = WarningLights(**warning_values)

        avg_speed = int(round(max(0.0, self._trip_a_miles / max(0.05, self._drive_time_sec / 3600.0))))
        intake_map_kpa = max(15.0, min(260.0, self._barometric_kpa + self._boost_psi * 6.89476))
        engine_load_pct = max(
            12.0,
            min(100.0, 18.0 + max(0.0, (intake_map_kpa - 35.0) / 185.0) * 82.0),
        )
        throttle_pct = max(
            3.5,
            min(100.0, 4.0 + max(0.0, load_factor) * 86.0 if self._speed_mph > 0.5 else 4.2),
        )
        voltage_v = 14.2 + math.sin(self._elapsed_sec * 0.7) * 0.12
        headlight: HeadlightStatus = "auto" if self._scenario != "idle" else "sidelights"
        cruise: CruiseControlStatus = "active" if self._scenario == "motorway" and self._speed_mph > 55 else "standby"
        start_stop: AutoStartStopStatus = (
            "inhibited"
            if self._coolant_temp_c < 65.0
            else "ready"
            if self._speed_mph < 1.0
            else "ready"
        )
        doors = DoorStatus(driver=False, passenger=False, rearLeft=False, rearRight=False, boot=False)
        messages: list[VehicleWarningMessage] = []
        if self._fuel_level_pct <= 14.0:
            messages.append(
                VehicleWarningMessage(
                    id="low-fuel",
                    code="IPC-FUEL-LOW",
                    severity="warning",
                    title="Low Fuel Level",
                    detail=f"Estimated range {max(0, min(999, range_miles))} miles remaining.",
                    active=True,
                    timestamp=now_ms,
                )
            )
        if self._coolant_temp_c >= 112.0:
            messages.append(
                VehicleWarningMessage(
                    id="coolant-overtemp",
                    code="IPC-ENG-TEMP",
                    severity="critical",
                    title="Engine Coolant Overtemperature",
                    detail="Stop safely and allow engine to cool.",
                    active=True,
                    timestamp=now_ms,
                )
            )

        return TelemetryFrame(
            timestamp=now_ms,
            sequence=self._sequence,
            dataOrigin=self.data_origin,
            providerId=self.provider_id,
            speedMph=round(self._speed_mph, 1),
            rpm=int(round(self._rpm)),
            boostPsi=round(self._boost_psi, 1),
            coolantTempC=round(self._coolant_temp_c, 1),
            fuelLevelPct=round(self._fuel_level_pct, 1),
            rangeMiles=max(0, min(999, range_miles)),
            outsideTempC=round(self._outside_temp_c, 1),
            gear=gear_val,
            shiftHint=shift_hint,
            ignitionStatus="on",
            intakeMapKpa=round(intake_map_kpa, 1),
            barometricPressureKpa=round(self._barometric_kpa, 1),
            engineLoadPct=round(engine_load_pct, 1),
            throttlePositionPct=round(throttle_pct, 1),
            controlModuleVoltageV=round(voltage_v, 2),
            headlightStatus=headlight,
            cruiseControlStatus=cruise,
            autoStartStopStatus=start_stop,
            warnings=warnings,
            doors=doors,
            messages=messages,
            trip=TripComputer(
                odometerMiles=round(self._odometer_miles, 1),
                tripAMiles=round(self._trip_a_miles, 1),
                tripBMiles=round(self._trip_b_miles, 1),
                avgMpg=round(self._avg_mpg, 1),
                instantMpg=round(self._instant_mpg, 1),
                avgSpeedMph=avg_speed,
                driveTimeSec=int(self._drive_time_sec),
            ),
        )

    def _scenario_targets(self, t: float) -> tuple[float, float, float, float]:
        if self._scenario in ("idle", "coldStart"):
            return (0.0, 0.1, 2500.0, 1200.0)
        if self._scenario == "motorway":
            cruise = 70.0 + math.sin(t * 0.22) * 4.5 + math.sin(t * 0.08) * 3.0
            return (cruise, 0.35, 2900.0, 1650.0)
        if self._scenario == "spirited":
            wave = (math.sin(t * 0.42) + 1.0) / 2.0
            return (24.0 + wave * 64.0, 0.95, 5900.0, 2800.0)
        # Default: city
        cycle = t % 28.0
        if cycle < 3.0:
            target = 0.0
        elif cycle < 11.0:
            target = 32.0
        elif cycle < 16.0:
            target = 18.0
        elif cycle < 23.0:
            target = 42.0
        else:
            target = 0.0
        return (target, 0.55, 2850.0, 1450.0)