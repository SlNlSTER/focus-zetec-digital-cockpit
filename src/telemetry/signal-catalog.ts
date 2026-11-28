export type SignalCategory = "core" | "powertrain" | "status" | "warnings" | "doors" | "trip";
export type DiagnosticSourceType = "standard-obd2" | "manufacturer-specific" | "calculated";

export interface SignalMetadata {
  key: string;
  label: string;
  unit: string;
  category: SignalCategory;
  classification: DiagnosticSourceType;
  reference: string;
}

export const SIGNAL_CATALOG: SignalMetadata[] = [
  // Core Cluster
  { key: "speedMph", label: "Vehicle Speed", unit: "mph", category: "core", classification: "standard-obd2", reference: "OBD-II PID 0x0D (converted km/h → mph)" },
  { key: "rpm", label: "Engine Speed", unit: "RPM", category: "core", classification: "standard-obd2", reference: "OBD-II PID 0x0C" },
  { key: "boostPsi", label: "Turbo Boost", unit: "psi", category: "core", classification: "calculated", reference: "Calculated from MAP − Barometric (or Ford extended PID)" },
  { key: "coolantTempC", label: "Coolant Temperature", unit: "°C", category: "core", classification: "standard-obd2", reference: "OBD-II PID 0x05" },
  { key: "fuelLevelPct", label: "Fuel Tank Level", unit: "%", category: "core", classification: "standard-obd2", reference: "OBD-II PID 0x2F" },
  { key: "rangeMiles", label: "Estimated Range", unit: "mi", category: "core", classification: "calculated", reference: "Calculated from tank capacity, fuel %, and avg MPG" },
  { key: "outsideTempC", label: "Outside Air Temp", unit: "°C", category: "core", classification: "standard-obd2", reference: "OBD-II PID 0x46" },
  { key: "gear", label: "Selected Gear", unit: "gear", category: "core", classification: "manufacturer-specific", reference: "Ford HS-CAN PCM/IPC gear state" },
  // Powertrain & Diagnostic
  { key: "intakeMapKpa", label: "Intake Manifold Abs Pressure", unit: "kPa", category: "powertrain", classification: "standard-obd2", reference: "OBD-II PID 0x0B" },
  { key: "barometricPressureKpa", label: "Atmospheric Pressure", unit: "kPa", category: "powertrain", classification: "standard-obd2", reference: "OBD-II PID 0x33" },
  { key: "engineLoadPct", label: "Calculated Engine Load", unit: "%", category: "powertrain", classification: "standard-obd2", reference: "OBD-II PID 0x04" },
  { key: "throttlePositionPct", label: "Throttle Position", unit: "%", category: "powertrain", classification: "standard-obd2", reference: "OBD-II PID 0x11" },
  { key: "controlModuleVoltageV", label: "Control Module Voltage", unit: "V", category: "powertrain", classification: "standard-obd2", reference: "OBD-II PID 0x42" },
  // Vehicle Status
  { key: "ignitionStatus", label: "Ignition Status", unit: "state", category: "status", classification: "manufacturer-specific", reference: "Ford BCM/IPC ignition state" },
  { key: "headlightStatus", label: "Headlight Status", unit: "state", category: "status", classification: "manufacturer-specific", reference: "Ford MS-CAN BCM lighting switch" },
  { key: "cruiseControlStatus", label: "Cruise Control", unit: "state", category: "status", classification: "manufacturer-specific", reference: "Ford HS-CAN PCM/IPC cruise state" },
  { key: "autoStartStopStatus", label: "Auto Start-Stop", unit: "state", category: "status", classification: "manufacturer-specific", reference: "Ford PCM start-stop supervisor" },
  // Warning & Indicator Lamps
  { key: "warnings.checkEngine", label: "Check Engine (MIL)", unit: "bool", category: "warnings", classification: "standard-obd2", reference: "OBD-II PID 0x01 MIL bit" },
  { key: "warnings.oilPressure", label: "Oil Pressure", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford IPC oil pressure switch" },
  { key: "warnings.battery", label: "Battery / Charging", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford PCM/BCM charging system" },
  { key: "warnings.coolantTemp", label: "Coolant Overtemp", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford IPC thermal warning" },
  { key: "warnings.abs", label: "ABS Fault", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford ABS module status" },
  { key: "warnings.tractionControl", label: "ESC / Traction", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford ABS/ESC module status" },
  { key: "warnings.tpms", label: "TPMS Warning", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford BCM/DDS tyre monitor" },
  { key: "warnings.seatbelt", label: "Seatbelt Reminder", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford RCM/IPC buckle state" },
  { key: "warnings.parkingBrake", label: "Parking Brake", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford IPC handbrake switch" },
  { key: "warnings.lowFuel", label: "Low Fuel Lamp", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford IPC low fuel threshold" },
  { key: "warnings.highBeam", label: "Main Beam", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford BCM high beam indicator" },
  { key: "warnings.frontFog", label: "Front Fog Lamp", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford BCM front fog indicator" },
  { key: "warnings.rearFog", label: "Rear Fog Lamp", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford BCM rear fog indicator" },
  { key: "warnings.turnLeft", label: "Left Turn Indicator", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford BCM turn flasher" },
  { key: "warnings.turnRight", label: "Right Turn Indicator", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford BCM turn flasher" },
  { key: "warnings.airbag", label: "Airbag / SRS Fault", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford RCM SRS telltale" },
  { key: "warnings.brakeSystem", label: "Brake System Fault", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford ABS/IPC brake fluid & EBD" },
  { key: "warnings.powerSteering", label: "Power Steering Fault", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford PSCM EPAS telltale" },
  { key: "warnings.powertrainMalfunction", label: "Powertrain Wrench", unit: "bool", category: "warnings", classification: "manufacturer-specific", reference: "Ford PCM powertrain wrench lamp" },
  // Doors & Boot
  { key: "doors.driver", label: "Driver Door", unit: "bool", category: "doors", classification: "manufacturer-specific", reference: "Ford BCM door ajar switch" },
  { key: "doors.passenger", label: "Passenger Door", unit: "bool", category: "doors", classification: "manufacturer-specific", reference: "Ford BCM door ajar switch" },
  { key: "doors.rearLeft", label: "Rear Left Door", unit: "bool", category: "doors", classification: "manufacturer-specific", reference: "Ford BCM door ajar switch" },
  { key: "doors.rearRight", label: "Rear Right Door", unit: "bool", category: "doors", classification: "manufacturer-specific", reference: "Ford BCM door ajar switch" },
  { key: "doors.boot", label: "Boot / Tailgate", unit: "bool", category: "doors", classification: "manufacturer-specific", reference: "Ford BCM tailgate latch" },
  // Trip Computer
  { key: "trip.odometerMiles", label: "Odometer", unit: "mi", category: "trip", classification: "manufacturer-specific", reference: "Ford IPC non-volatile odometer" },
  { key: "trip.tripAMiles", label: "Trip A Distance", unit: "mi", category: "trip", classification: "calculated", reference: "Integrated from vehicle speed" },
  { key: "trip.tripBMiles", label: "Trip B Distance", unit: "mi", category: "trip", classification: "calculated", reference: "Integrated from vehicle speed" },
  { key: "trip.avgMpg", label: "Average Economy", unit: "mpg", category: "trip", classification: "calculated", reference: "Calculated rolling UK MPG" },
  { key: "trip.instantMpg", label: "Instant Economy", unit: "mpg", category: "trip", classification: "calculated", reference: "Calculated from speed & fuel flow" },
  { key: "trip.avgSpeedMph", label: "Average Speed", unit: "mph", category: "trip", classification: "calculated", reference: "Calculated from Trip A / drive time" },
  { key: "trip.driveTimeSec", label: "Drive Time", unit: "s", category: "trip", classification: "calculated", reference: "Elapsed ignition-on duration" },
];