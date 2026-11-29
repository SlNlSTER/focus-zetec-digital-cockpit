import { DOOR_KEYS, TRIP_KEYS, WARNING_KEYS, type RawTelemetryFrame } from "./types";
import { ENUM_STALE_MS, NUMERIC_SIGNAL_SPECS } from "./validator";

export type TimestampFormat = "epoch_ms" | "epoch_sec" | "relative_ms" | "relative_sec" | "iso8601";
export type UnitConversion =
  | "raw"
  | "kmh"
  | "bar_to_kpa"
  | "psi_to_kpa"
  | "kpa_to_psi"
  | "bar_to_psi"
  | "f_to_c"
  | "km_to_mi"
  | "mv_to_v"
  | "ratio_to_pct"
  | "mpg_us_to_uk"
  | "l_per_100km_to_mpg_uk";

export interface SignalMappingRule {
  target: string;
  column: string;
  unit: UnitConversion;
  timestampColumn?: string;
  scale?: number;
  offset?: number;
}

export interface SignalMappingConfig {
  sourceId: string;
  timestampColumn: string;
  timestampFormat: TimestampFormat;
  missingTokens: string[];
  rules: SignalMappingRule[];
}

export interface ParsedRecording {
  format: "csv" | "json";
  delimiter?: "," | ";";
  columns: string[];
  rows: Record<string, unknown>[];
}

export interface AutoMapResult {
  rules: SignalMappingRule[];
  matchedColumns: string[];
  unmatchedColumns: string[];
  timestampConfig: { timestampColumn: string; timestampFormat: TimestampFormat } | null;
}

export const DEFAULT_MISSING_TOKENS = ["", "null", "NULL", "None", "NA", "N/A", "NaN", "nan", "-"];

const INT_FIELDS = new Set(["rpm", "rangeMiles", "avgSpeedMph", "driveTimeSec"]);
const ENUM_FIELDS = new Set([
  "gear",
  "shiftHint",
  "ignitionStatus",
  "headlightStatus",
  "cruiseControlStatus",
  "autoStartStopStatus",
]);

export function convertUnit(value: number, unit: UnitConversion): number {
  switch (unit) {
    case "kmh":
      return value * 0.621371;
    case "bar_to_kpa":
      return value * 100;
    case "psi_to_kpa":
      return value * 6.89476;
    case "kpa_to_psi":
      return value / 6.89476;
    case "bar_to_psi":
      return value * 14.5038;
    case "f_to_c":
      return (value - 32) * (5 / 9);
    case "km_to_mi":
      return value * 0.621371;
    case "mv_to_v":
      return value / 1000;
    case "ratio_to_pct":
      return value * 100;
    case "mpg_us_to_uk":
      return value * 1.20095;
    case "l_per_100km_to_mpg_uk":
      return value > 0 ? 282.481 / value : 0;
    default:
      return value;
  }
}

function countUnquotedDelimiter(line: string, delimiter: "," | ";"): number {
  let count = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      count++;
    }
  }
  return count;
}

export function detectCsvDelimiter(lines: string[]): "," | ";" {
  const sample = lines.slice(0, 6);
  const header = sample[0] ?? "";
  const headerSemi = countUnquotedDelimiter(header, ";");
  const headerComma = countUnquotedDelimiter(header, ",");
  if (headerSemi > headerComma && headerSemi > 0) return ";";
  if (headerComma > headerSemi && headerComma > 0) return ",";

  let totalSemi = 0;
  let totalComma = 0;
  for (const line of sample) {
    totalSemi += countUnquotedDelimiter(line, ";");
    totalComma += countUnquotedDelimiter(line, ",");
  }
  return totalSemi > totalComma ? ";" : ",";
}

export function detectTimestampConfig(
  columns: string[],
): { timestampColumn: string; timestampFormat: TimestampFormat } | null {
  for (const col of columns) {
    const normalized = col.trim().toLowerCase();
    if (/^time\s*\(\s*ms\s*\)$/.test(normalized) || normalized === "t_ms" || normalized === "time_ms") {
      return { timestampColumn: col, timestampFormat: "relative_ms" };
    }
  }
  for (const col of columns) {
    const normalized = col.trim().toLowerCase();
    if (/^time\s*\(\s*s(ec)?\s*\)$/.test(normalized) || normalized === "t_sec" || normalized === "time_s" || normalized === "time_sec") {
      return { timestampColumn: col, timestampFormat: "relative_sec" };
    }
  }
  for (const col of columns) {
    if (col.trim().toLowerCase() === "timestamp") {
      return { timestampColumn: col, timestampFormat: "epoch_ms" };
    }
  }
  return null;
}

interface ParsedColumnHeader {
  base: string;
  unit: string;
}

function parseColumnHeader(column: string): ParsedColumnHeader {
  const trimmed = column.trim();
  const unitMatch = /\(([^)]+)\)\s*$/.exec(trimmed);
  const rawUnit = unitMatch?.[1]?.trim().toLowerCase() ?? "";
  const withoutUnit = unitMatch ? trimmed.slice(0, unitMatch.index).trim() : trimmed;
  // Strip optional FORScan module prefix such as "PCM.", "IPC.", "BCM.", "ABS.", "RCM.", "PSCM."
  const withoutModule = withoutUnit.replace(/^[a-z0-9_-]+\./i, "").trim();
  const base = withoutModule.toLowerCase().replace(/[\s-]+/g, "_");
  const unit = rawUnit.replace(/\s+/g, "");
  return { base, unit };
}

function resolveUnit(target: string, base: string, unit: string): UnitConversion {
  if (target === "speedMph") {
    if (unit === "km/h" || unit === "kmh" || unit === "kph" || unit === "km/hr" || /_(kmh|kph)$/.test(base)) {
      return "kmh";
    }
    return "raw";
  }
  if (target === "intakeMapKpa" || target === "barometricPressureKpa") {
    if (unit === "bar" || /_bar$/.test(base)) return "bar_to_kpa";
    if (unit === "psi" || /_psi$/.test(base)) return "psi_to_kpa";
    return "raw";
  }
  if (target === "boostPsi") {
    if (unit === "kpa" || /_kpa$/.test(base)) return "kpa_to_psi";
    if (unit === "bar" || /_bar$/.test(base)) return "bar_to_psi";
    return "raw";
  }
  if (target === "coolantTempC" || target === "outsideTempC") {
    if (unit === "°f" || unit === "f" || unit === "degf" || /_f$/.test(base)) return "f_to_c";
    return "raw";
  }
  if (
    target === "rangeMiles" ||
    target === "trip.odometerMiles" ||
    target === "trip.tripAMiles" ||
    target === "trip.tripBMiles"
  ) {
    if (unit === "km" || /_km$/.test(base)) return "km_to_mi";
    return "raw";
  }
  if (target === "controlModuleVoltageV") {
    if (unit === "mv" || /_mv$/.test(base)) return "mv_to_v";
    return "raw";
  }
  if (target === "engineLoadPct" || target === "throttlePositionPct" || target === "fuelLevelPct") {
    if (unit === "ratio" || /_ratio$/.test(base)) return "ratio_to_pct";
    return "raw";
  }
  if (target === "trip.avgMpg" || target === "trip.instantMpg") {
    if (unit === "l/100km" || unit === "l/100" || /l_per_100km/.test(base)) {
      return "l_per_100km_to_mpg_uk";
    }
    if (unit === "mpg(us)" || unit === "usmpg" || /mpg_us/.test(base)) {
      return "mpg_us_to_uk";
    }
    return "raw";
  }
  return "raw";
}

const FORSCAN_COLUMN_MATCHERS: ReadonlyArray<{ target: string; pattern: RegExp }> = [
  { target: "rpm", pattern: /^(rpm|eng_rpm|engine_rpm|engine_speed|tach)$/ },
  { target: "speedMph", pattern: /^(vss|veh_speed|veh_speed_kmh|veh_speed_mph|vehicle_speed|speed|speed_kmh|speed_mph|speedmph)$/ },
  { target: "coolantTempC", pattern: /^(ect|ect_c|ect_f|coolant|coolant_temp|coolant_temp_c|coolant_c|coolant_f|coolanttempc|eng_coolant_temp)$/ },
  { target: "intakeMapKpa", pattern: /^(map|map_kpa|map_bar|map_psi|intake_map|intake_map_kpa|intakemapkpa|manifold_abs_pressure)$/ },
  { target: "barometricPressureKpa", pattern: /^(baro|baro_kpa|baro_bar|baro_psi|barometric_pressure|barometricpressurekpa|atm_press)$/ },
  { target: "boostPsi", pattern: /^(boost|boost_psi|boost_bar|boost_kpa|boostpsi|turbo_boost|tcbp)$/ },
  { target: "engineLoadPct", pattern: /^(load|load_pct|calc_load|eng_load|eng_load_pct|eng_load_ratio|engine_load|engine_load_pct|engineloadpct)$/ },
  { target: "throttlePositionPct", pattern: /^(tp|tp_rel|tp_b|tps|throttle|throttle_pos|throttle_pct|throttle_position|throttlepositionpct|etc_act)$/ },
  { target: "controlModuleVoltageV", pattern: /^(vpwr|vbatt|batt_v|battery_v|ecu_v|ecu_mv|cm_volt|control_module_voltage|controlmodulevoltagev)$/ },
  { target: "fuelLevelPct", pattern: /^(fli|fuel_lvl|fuel_level|fuel_pct|fuel_level_pct|fuellevelpct)$/ },
  { target: "rangeMiles", pattern: /^(dte|range|range_km|range_mi|range_miles|rangemiles|dist_empty|dist_to_empty)$/ },
  { target: "outsideTempC", pattern: /^(aat|amb_temp|amb_temp_c|amb_temp_f|ambient_temp|outside_temp|outside_temp_c|outsidetempc)$/ },
  { target: "gear", pattern: /^(gear|gear_pos|gear_cmd|cur_gear|trans_gear|selected_gear)$/ },
  { target: "ignitionStatus", pattern: /^(ign|ign_state|ign_status|ign_sw|ignition|ignition_status|ignitionstatus)$/ },
  { target: "headlightStatus", pattern: /^(lights|headlight|headlights|headlight_status|headlightstatus)$/ },
  { target: "cruiseControlStatus", pattern: /^(cruise|cruise_status|cruise_control|cruise_control_status|cruisecontrolstatus)$/ },
  { target: "autoStartStopStatus", pattern: /^(start_stop|auto_start_stop|start_stop_status|autostartstopstatus)$/ },
  { target: "warnings.checkEngine", pattern: /^(mil|mil_status|check_engine|cel)$/ },
  { target: "warnings.oilPressure", pattern: /^(oil_press_warn|oil_lamp|oil_pressure_warn)$/ },
  { target: "warnings.battery", pattern: /^(batt_warn|chg_lamp|battery_warn)$/ },
  { target: "warnings.coolantTemp", pattern: /^(ect_warn|coolant_warn|coolant_overtemp)$/ },
  { target: "warnings.abs", pattern: /^(abs_warn|abs_lamp|abs_fault)$/ },
  { target: "warnings.tractionControl", pattern: /^(esc_warn|tcs_warn|traction_warn)$/ },
  { target: "warnings.tpms", pattern: /^(tpms_warn|tpms_lamp)$/ },
  { target: "warnings.seatbelt", pattern: /^(seatbelt|belt_warn|seatbelt_warn)$/ },
  { target: "warnings.parkingBrake", pattern: /^(park_brake|pbrake|handbrake|parking_brake)$/ },
  { target: "warnings.lowFuel", pattern: /^(low_fuel|low_fuel_warn)$/ },
  { target: "warnings.highBeam", pattern: /^(high_beam|main_beam)$/ },
  { target: "warnings.frontFog", pattern: /^(front_fog|fog_front)$/ },
  { target: "warnings.rearFog", pattern: /^(rear_fog|fog_rear)$/ },
  { target: "warnings.turnLeft", pattern: /^(turn_left|left_turn|ind_left)$/ },
  { target: "warnings.turnRight", pattern: /^(turn_right|right_turn|ind_right)$/ },
  { target: "warnings.airbag", pattern: /^(airbag|airbag_warn|srs_lamp|rcm_lamp)$/ },
  { target: "warnings.brakeSystem", pattern: /^(brake_warn|brake_fault|brake_system)$/ },
  { target: "warnings.powerSteering", pattern: /^(epas_warn|pscm_warn|power_steering)$/ },
  { target: "warnings.powertrainMalfunction", pattern: /^(wrench|powertrain_fault|powertrain_malfunction)$/ },
  { target: "doors.driver", pattern: /^(driver_door|door_driver|door_fl|door_drv)$/ },
  { target: "doors.passenger", pattern: /^(passenger_door|pass_door|door_fr|door_pass)$/ },
  { target: "doors.rearLeft", pattern: /^(rear_left_door|door_rl)$/ },
  { target: "doors.rearRight", pattern: /^(rear_right_door|door_rr)$/ },
  { target: "doors.boot", pattern: /^(boot|boot_ajar|tailgate|liftgate|door_boot)$/ },
  { target: "trip.odometerMiles", pattern: /^(odo|odo_km|odo_mi|odometer|odometer_km|odometer_mi|odometermiles)$/ },
  { target: "trip.tripAMiles", pattern: /^(trip_a|trip_a_km|trip_a_mi|tripamiles)$/ },
  { target: "trip.tripBMiles", pattern: /^(trip_b|trip_b_km|trip_b_mi|tripbmiles)$/ },
  { target: "trip.avgMpg", pattern: /^(avg_mpg|avg_fuel|avgmpg)$/ },
  { target: "trip.instantMpg", pattern: /^(inst_mpg|instant_mpg|inst_fuel|instantmpg)$/ },
  { target: "trip.avgSpeedMph", pattern: /^(avg_speed|avg_speed_mph|avgspeedmph)$/ },
  { target: "trip.driveTimeSec", pattern: /^(drive_time|drive_time_sec|drivetimesec)$/ },
];

export function autoMapColumns(columns: string[]): AutoMapResult {
  const timestampConfig = detectTimestampConfig(columns);
  const tsColumn = timestampConfig?.timestampColumn ?? null;
  const usedTargets = new Set<string>();
  const rules: SignalMappingRule[] = [];
  const matchedColumns: string[] = [];
  const unmatchedColumns: string[] = [];

  for (const col of columns) {
    if (tsColumn && col === tsColumn) continue;
    const { base, unit } = parseColumnHeader(col);
    const match = FORSCAN_COLUMN_MATCHERS.find(
      (entry) => !usedTargets.has(entry.target) && entry.pattern.test(base),
    );
    if (match) {
      usedTargets.add(match.target);
      rules.push({
        target: match.target,
        column: col,
        unit: resolveUnit(match.target, base, unit),
      });
      matchedColumns.push(col);
    } else {
      unmatchedColumns.push(col);
    }
  }

  return { rules, matchedColumns, unmatchedColumns, timestampConfig };
}

function parseCsvLine(line: string, delimiter: "," | ";"): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseRecordingText(text: string, formatHint?: "csv" | "json"): ParsedRecording {
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (!trimmed) throw new Error("Recording file is empty");
  const isJson = formatHint === "json" || trimmed.startsWith("{") || trimmed.startsWith("[");
  if (isJson) {
    const parsed: unknown = JSON.parse(trimmed);
    const list =
      Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object" && "frames" in parsed && Array.isArray((parsed as { frames: unknown }).frames)
          ? (parsed as { frames: unknown[] }).frames
          : null;
    if (!list || list.length === 0) {
      throw new Error("JSON recording must contain a non-empty array or 'frames' list");
    }
    const rows = list.filter((item): item is Record<string, unknown> => item !== null && typeof item === "object" && !Array.isArray(item));
    if (rows.length === 0) throw new Error("JSON recording contains no frame objects");
    const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
    return { format: "json", columns: cols, rows };
  }

  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) throw new Error("CSV recording must have a header and at least one data row");
  const delimiter = detectCsvDelimiter(lines);
  const rawHeader = parseCsvLine(lines[0] ?? "", delimiter);
  const parsedValues = lines.slice(1).map((line) => parseCsvLine(line, delimiter));
  // Drop trailing empty column caused by a trailing delimiter (common in FORScan exports)
  let colCount = rawHeader.length;
  while (
    colCount > 1 &&
    rawHeader[colCount - 1] === "" &&
    parsedValues.every((vals) => (vals[colCount - 1] ?? "") === "")
  ) {
    colCount--;
  }
  const header = rawHeader.slice(0, colCount);
  const rows = parsedValues.map((values) => {
    return Object.fromEntries(header.map((col, idx) => [col, values[idx] ?? ""]));
  });
  return { format: "csv", delimiter, columns: header, rows };
}

export function lookupPath(row: Record<string, unknown>, path: string): unknown {
  if (path in row) return row[path];
  let current: unknown = row;
  for (const part of path.split(".")) {
    if (current !== null && typeof current === "object" && !Array.isArray(current) && part in current) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return current;
}

function parseNumericValue(raw: unknown): number {
  if (typeof raw === "number") return raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed === "") return Number.NaN;
    const normalized = /^[+-]?\d+,\d+$/.test(trimmed) ? trimmed.replace(",", ".") : trimmed;
    return Number(normalized);
  }
  return Number(raw);
}

export function parseTimestampMs(raw: unknown, fmt: TimestampFormat, baseMs: number): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "string" && raw.trim() === "") return null;
  if (fmt === "iso8601") {
    if (typeof raw !== "string") return null;
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? Math.round(ms) : null;
  }
  const num = parseNumericValue(raw);
  if (!Number.isFinite(num)) return null;
  if (fmt === "epoch_sec") return Math.round(num * 1000);
  if (fmt === "relative_ms") return Math.round(baseMs + num);
  if (fmt === "relative_sec") return Math.round(baseMs + num * 1000);
  return Math.round(num);
}

function coerceBool(raw: unknown): boolean | null {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw === 1 ? true : raw === 0 ? false : null;
  if (typeof raw === "string") {
    const low = raw.trim().toLowerCase();
    if (low === "true" || low === "1" || low === "yes" || low === "on" || low === "open") return true;
    if (low === "false" || low === "0" || low === "no" || low === "off" || low === "closed") return false;
  }
  return null;
}

export function mapRecordedRowToFrame(
  row: Record<string, unknown>,
  config: SignalMappingConfig,
  sequence: number,
  nowMs: number,
  baseMs: number,
): RawTelemetryFrame {
  const missingSet = new Set(config.missingTokens.map((t) => t.trim()));
  const isMissing = (val: unknown) => {
    if (val === undefined || val === null) return true;
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed === "") return true;
      return missingSet.has(trimmed);
    }
    return false;
  };
  const providerId = `recorded:${config.sourceId.trim() || "imported-file"}`;

  // If no explicit rules are configured, treat row as canonical JSON telemetry frame
  // while strictly forcing `dataOrigin: "recorded"` and fresh replay frame timestamps.
  if (config.rules.length === 0) {
    const rawMessages = Array.isArray(row["messages"])
      ? row["messages"].map((m) =>
          m && typeof m === "object" && !Array.isArray(m)
            ? { ...(m as Record<string, unknown>), timestamp: nowMs }
            : m,
        )
      : row["messages"];
    return {
      ...(row as RawTelemetryFrame),
      timestamp: nowMs,
      sequence,
      dataOrigin: "recorded",
      providerId,
      messages: rawMessages,
    };
  }

  const rawFrameTs = parseTimestampMs(
    lookupPath(row, config.timestampColumn),
    config.timestampFormat,
    baseMs,
  );
  const frameTime = nowMs;
  const timeOffset = rawFrameTs !== null ? frameTime - rawFrameTs : 0;

  const frame: RawTelemetryFrame = {
    timestamp: frameTime,
    sequence,
    dataOrigin: "recorded",
    providerId,
  };
  const warnings: Record<string, boolean | null> = {};
  const doors: Record<string, boolean | null> = {};
  const trip: Record<string, number | null> = {};
  const signalTimestamps: Record<string, number> = {};
  const warningTimestamps: Record<string, number> = {};
  const doorTimestamps: Record<string, number> = {};
  const tripTimestamps: Record<string, number> = {};
  let hasIndSignalTs = false;
  let hasIndWarnTs = false;
  let hasIndDoorTs = false;
  let hasIndTripTs = false;

  for (const rule of config.rules) {
    const raw = lookupPath(row, rule.column);
    let sampleTime = frameTime;
    if (rule.timestampColumn) {
      const indRaw = parseTimestampMs(
        lookupPath(row, rule.timestampColumn),
        config.timestampFormat,
        baseMs,
      );
      if (indRaw !== null) {
        sampleTime = Math.min(frameTime, Math.max(1, indRaw + timeOffset));
      }
    }

    let value: unknown = null;
    if (!isMissing(raw)) {
      if (rule.target.startsWith("warnings.") || rule.target.startsWith("doors.")) {
        value = coerceBool(raw);
      } else if (ENUM_FIELDS.has(rule.target)) {
        value = String(raw).trim();
      } else {
        const num = parseNumericValue(raw);
        if (Number.isFinite(num)) {
          const converted = convertUnit(num, rule.unit) * (rule.scale ?? 1) + (rule.offset ?? 0);
          const leaf = rule.target.split(".").pop() ?? rule.target;
          value = INT_FIELDS.has(leaf) ? Math.round(converted) : Number(converted.toFixed(2));
        } else {
          value = Number.NaN;
        }
      }
    }

    if (rule.target.startsWith("warnings.")) {
      const k = rule.target.slice("warnings.".length);
      warnings[k] = value as boolean | null;
      warningTimestamps[k] = sampleTime;
      if (rule.timestampColumn) hasIndWarnTs = true;
    } else if (rule.target.startsWith("doors.")) {
      const k = rule.target.slice("doors.".length);
      doors[k] = value as boolean | null;
      doorTimestamps[k] = sampleTime;
      if (rule.timestampColumn) hasIndDoorTs = true;
    } else if (rule.target.startsWith("trip.")) {
      const k = rule.target.slice("trip.".length);
      trip[k] = value as number | null;
      tripTimestamps[k] = sampleTime;
      if (rule.timestampColumn) hasIndTripTs = true;
    } else {
      (frame as Record<string, unknown>)[rule.target] = value;
      signalTimestamps[rule.target] = sampleTime;
      if (rule.timestampColumn) hasIndSignalTs = true;
    }
  }

  // Derive estimated boostPsi from MAP & barometric pressure when mapped without explicit boost
  if (
    frame.boostPsi === undefined &&
    typeof frame.intakeMapKpa === "number" &&
    typeof frame.barometricPressureKpa === "number"
  ) {
    frame.boostPsi = Number(((frame.intakeMapKpa - frame.barometricPressureKpa) / 6.89476).toFixed(1));
    signalTimestamps["boostPsi"] = signalTimestamps["intakeMapKpa"] ?? frameTime;
  }

  if (Object.keys(warnings).length > 0) {
    frame.warnings = warnings;
    if (hasIndWarnTs) {
      for (const k of WARNING_KEYS) warningTimestamps[k] ??= frameTime;
      frame.warningTimestamps = warningTimestamps;
    }
  }
  if (Object.keys(doors).length > 0) {
    frame.doors = doors;
    if (hasIndDoorTs) {
      for (const k of DOOR_KEYS) doorTimestamps[k] ??= frameTime;
      frame.doorTimestamps = doorTimestamps;
    }
  }
  if (Object.keys(trip).length > 0) {
    frame.trip = trip;
    if (hasIndTripTs) {
      for (const k of TRIP_KEYS) tripTimestamps[k] ??= frameTime;
      frame.tripTimestamps = tripTimestamps;
    }
  }
  if (hasIndSignalTs) {
    for (const k of [...Object.keys(NUMERIC_SIGNAL_SPECS), ...Object.keys(ENUM_STALE_MS)]) {
      signalTimestamps[k] ??= frameTime;
    }
    frame.signalTimestamps = signalTimestamps;
  }
  if (Array.isArray(row["messages"])) {
    frame.messages = row["messages"].map((m) =>
      m && typeof m === "object" && !Array.isArray(m)
        ? { ...(m as Record<string, unknown>), timestamp: frameTime }
        : m,
    );
  }
  return frame;
}