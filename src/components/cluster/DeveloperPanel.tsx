import { useState } from "react";
import { X, RotateCcw, Radio, AlertTriangle, Gauge } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTelemetry } from "@/telemetry/provider";
import type {
  AutoStartStopStatus,
  ClusterTheme,
  CruiseControlStatus,
  DoorStatusState,
  DriveScenario,
  FaultInjectionMode,
  GearValue,
  HeadlightStatus,
  IgnitionStatus,
  SignalKey,
  TelemetrySource,
  VehicleWarningMessage,
  WarningLightsState,
} from "@/telemetry/types";
import { RecordingPanel } from "./RecordingPanel";
import { TelemetryInspector } from "./TelemetryInspector";

interface DeveloperPanelProps {
  open: boolean;
  onClose: () => void;
  onReplayStartup: () => void;
  navigationEnabled: boolean;
  onNavigationEnabledChange: (enabled: boolean) => void;
}

const THEMES: ClusterTheme[] = ["normal", "sport", "eco", "night"];
const SOURCES: { id: TelemetrySource; label: string }[] = [
  { id: "simulator", label: "Simulator" },
  { id: "recorded", label: "Recorded" },
  { id: "ws-loopback", label: "WS Loopback" },
  { id: "websocket", label: "Live WebSocket" },
];
const SCENARIOS: { id: DriveScenario; label: string }[] = [
  { id: "city", label: "City" },
  { id: "motorway", label: "Motorway" },
  { id: "spirited", label: "Spirited" },
  { id: "idle", label: "Idle" },
  { id: "coldStart", label: "Cold Start" },
];
const GEARS: GearValue[] = ["P", "R", "N", "1", "2", "3", "4", "5", "6"];
const IGNITION_STATES: IgnitionStatus[] = ["off", "accessory", "on", "crank"];
const HEADLIGHT_STATES: HeadlightStatus[] = ["off", "sidelights", "dipped", "auto", "mainBeam"];
const CRUISE_STATES: CruiseControlStatus[] = ["off", "standby", "active", "limiter"];
const START_STOP_STATES: AutoStartStopStatus[] = ["off", "ready", "active", "inhibited"];
const FAULT_SIGNALS: { key: SignalKey; label: string }[] = [
  { key: "speedMph", label: "Speed" },
  { key: "rpm", label: "RPM" },
  { key: "boostPsi", label: "Boost" },
  { key: "coolantTempC", label: "Coolant" },
  { key: "fuelLevelPct", label: "Fuel" },
  { key: "rangeMiles", label: "Range" },
  { key: "outsideTempC", label: "Ext Temp" },
  { key: "gear", label: "Gear" },
  { key: "intakeMapKpa", label: "MAP" },
  { key: "barometricPressureKpa", label: "Baro" },
  { key: "engineLoadPct", label: "Load" },
  { key: "throttlePositionPct", label: "Throttle" },
  { key: "controlModuleVoltageV", label: "Voltage" },
  { key: "ignitionStatus", label: "Ignition" },
];
const FAULT_MODES: FaultInjectionMode[] = ["none", "stale", "invalid", "missing"];
const WARNING_KEYS: { key: keyof WarningLightsState; label: string }[] = [
  { key: "checkEngine", label: "MIL / Engine" },
  { key: "oilPressure", label: "Oil Pressure" },
  { key: "battery", label: "Battery" },
  { key: "coolantTemp", label: "Coolant Hot" },
  { key: "abs", label: "ABS" },
  { key: "tractionControl", label: "ESC" },
  { key: "tpms", label: "TPMS" },
  { key: "seatbelt", label: "Seatbelt" },
  { key: "parkingBrake", label: "Park Brake" },
  { key: "lowFuel", label: "Low Fuel" },
  { key: "highBeam", label: "High Beam" },
  { key: "frontFog", label: "Front Fog" },
  { key: "rearFog", label: "Rear Fog" },
  { key: "turnLeft", label: "Turn Left" },
  { key: "turnRight", label: "Turn Right" },
  { key: "airbag", label: "Airbag / SRS" },
  { key: "brakeSystem", label: "Brake Sys" },
  { key: "powerSteering", label: "EPAS Steer" },
  { key: "powertrainMalfunction", label: "PT Wrench" },
];
const DOOR_LIST: { key: keyof DoorStatusState; label: string }[] = [
  { key: "driver", label: "Driver Door" },
  { key: "passenger", label: "Pass. Door" },
  { key: "rearLeft", label: "Rear Left" },
  { key: "rearRight", label: "Rear Right" },
  { key: "boot", label: "Boot / Lid" },
];
const MESSAGE_PRESETS: Omit<VehicleWarningMessage, "timestamp">[] = [
  { id: "msg-door", code: "IPC-DOOR-FL", severity: "warning", title: "Driver Door Open", detail: "Close driver door before moving off.", active: true },
  { id: "msg-pt", code: "IPC-PT-WRENCH", severity: "critical", title: "Engine Malfunction — Service Now", detail: "Powertrain output reduced.", active: true },
  { id: "msg-brake", code: "IPC-BRK-SYS", severity: "critical", title: "Brake System Fault", detail: "Stop safely and inspect brake fluid.", active: true },
  { id: "msg-ass", code: "IPC-ASS-ACT", severity: "info", title: "Auto Start-Stop Active", detail: "Depress clutch to restart engine.", active: true },
];

export function DeveloperPanel({ open, onClose, onReplayStartup, navigationEnabled, onNavigationEnabledChange }: DeveloperPanelProps) {
  const [tab, setTab] = useState<"controls" | "recordings" | "inspector">("controls");
  const {
    telemetry,
    benchTesting,
    setBenchTesting,
    theme,
    setTheme,
    source,
    setSource,
    wsUrl,
    setWsUrl,
    wsStatusMessage,
    reconnectWebSocket,
    scenario,
    setScenario,
    overrides,
    setOverrides,
    faultInjections,
    setFaultInjections,
    warningOverrides,
    setWarningOverrides,
    doorOverrides,
    setDoorOverrides,
    messageOverrides,
    setMessageOverrides,
    feedFrozen,
    setFeedFrozen,
    resetTrip,
  } = useTelemetry();

  if (!open) return null;

  const hasOverrides = Object.keys(overrides).length > 0;
  const hasFaults = feedFrozen || Object.values(faultInjections).some((m) => m && m !== "none");
  const benchDisabled = source === "websocket" || source === "recorded";
  const originBadge =
    telemetry.dataOrigin === "simulated"
      ? "SIMULATED DATA"
      : telemetry.dataOrigin === "recorded"
        ? "RECORDED DATA"
        : telemetry.dataOrigin === "vehicle"
          ? "VEHICLE DATA"
          : "UNLABELLED";

  return (
    <aside
      aria-label="Developer Bench Testing Panel"
      className="fixed inset-y-0 right-0 z-50 w-full max-w-[400px] bg-card/95 backdrop-blur-md border-l border-border text-card-foreground shadow-2xl flex flex-col"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-border">
        <div className="flex items-center gap-2">
          <Gauge className="w-4 h-4 text-primary" />
          <h2 className="text-sm font-bold tracking-wider uppercase">Bench Testing Console</h2>
        </div>
        <Button
          variant="ghost"
          size="sm"
          type="button"
          onClick={onClose}
          aria-label="Close Developer Panel"
          className="p-1.5 rounded-md hover:bg-secondary text-muted-foreground hover:text-foreground"
        >
          <X className="w-4 h-4" />
        </Button>
      </div>

      {/* Console Mode Tabs */}
      <div className="grid grid-cols-3 border-b border-border text-[11px] font-semibold uppercase tracking-wider">
        {(
          [
            ["controls", "Controls"],
            ["recordings", "Recordings"],
            ["inspector", "Inspector"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`py-2 border-b-2 transition-colors ${
              tab === id
                ? "border-primary text-primary bg-secondary/40"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5 text-xs">
        {/* Telemetry Health Status */}
        <section className="p-3 rounded-lg bg-secondary/50 border border-border space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold uppercase tracking-wider text-muted-foreground">
              Pipeline Health
            </span>
            <span className="cluster-mono font-bold uppercase text-primary">
              {telemetry.overallHealth} · {telemetry.connectionState}
            </span>
          </div>
          <div className="cluster-mono text-[11px] flex items-center justify-between">
            <span className="text-muted-foreground truncate">{telemetry.providerId}</span>
            <span className="px-1.5 py-0.5 rounded bg-secondary border border-border font-bold uppercase text-foreground">
              {originBadge}
            </span>
          </div>
          <div className="cluster-mono text-[11px] text-muted-foreground flex justify-between">
            <span>
              Faults: {telemetry.faultCount} · Stale: {telemetry.staleCount} · Missing:{" "}
              {telemetry.missingCount}
            </span>
            <span>
              Age:{" "}
              {Number.isFinite(telemetry.frameAgeMs)
                ? `${Math.round(telemetry.frameAgeMs)}ms`
                : "--"}
            </span>
          </div>
          <div className="cluster-mono text-[11px] text-muted-foreground">
            Rejected frames: {telemetry.rejectedFrameCount}
            {telemetry.rejectionReason && (
              <span className="block">{telemetry.rejectionReason}</span>
            )}
          </div>
          {wsStatusMessage && (
            <div className="cluster-mono text-[11px] text-muted-foreground truncate">
              {wsStatusMessage}
            </div>
          )}
          {telemetry.canDiagnostics && (
            <div className="cluster-mono text-[11px] text-muted-foreground">
              CAN definitions: {telemetry.canDiagnostics.definitionCount} · Zetec compatibility unverified
            </div>
          )}
          {telemetry.dataOrigin === "recorded" && (
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border/70">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Offline Trip Counters
              </span>
              <div className="flex gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => resetTrip("tripA")}
                  className="h-6 px-2 text-[10px] rounded bg-secondary hover:bg-secondary/80 font-semibold border border-border"
                >
                  Reset Trip A
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => resetTrip("tripB")}
                  className="h-6 px-2 text-[10px] rounded bg-secondary hover:bg-secondary/80 font-semibold border border-border"
                >
                  Reset Trip B
                </Button>
              </div>
            </div>
          )}
        </section>

        {tab === "inspector" && <TelemetryInspector telemetry={telemetry} navigationEnabled={navigationEnabled} onNavigationEnabledChange={onNavigationEnabledChange} />}
        {tab === "recordings" && <RecordingPanel />}

        {tab === "controls" && (
          <>
        {/* Theme & Startup */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold uppercase tracking-wider text-muted-foreground">
              Cluster Theme
            </h3>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={onReplayStartup}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
            >
              <RotateCcw className="w-3 h-3" />
              Replay Startup
            </Button>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {THEMES.map((t) => (
              <Button
                variant="ghost"
                size="sm"
                key={t}
                type="button"
                onClick={() => setTheme(t)}
                className={`py-1.5 rounded-md font-semibold uppercase tracking-wider border transition-colors ${
                  theme === t
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-secondary/60 text-secondary-foreground border-border hover:bg-secondary"
                }`}
              >
                {t}
              </Button>
            ))}
          </div>
        </section>

        {/* Telemetry Data Source */}
        <section className="space-y-2">
          <div className="flex items-center gap-1.5">
            <Radio className="w-3.5 h-3.5 text-primary" />
            <h3 className="font-semibold uppercase tracking-wider text-muted-foreground">
              Telemetry Source
            </h3>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {SOURCES.map((s) => (
              <Button
                variant="ghost"
                size="sm"
                key={s.id}
                type="button"
                onClick={() => setSource(s.id)}
                className={`py-1.5 px-2 rounded-md font-semibold border transition-colors ${
                  source === s.id
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-secondary/60 text-secondary-foreground border-border hover:bg-secondary"
                }`}
              >
                {s.label}
              </Button>
            ))}
          </div>
          {source === "websocket" && (
            <div className="flex gap-1.5">
              <input
                type="text"
                value={wsUrl}
                onChange={(e) => setWsUrl(e.target.value)}
                placeholder="ws://localhost:8765/ws/telemetry"
                aria-label="WebSocket Telemetry URL"
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md bg-background border border-input cluster-mono text-xs text-foreground"
              />
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={reconnectWebSocket}
                className="px-2.5 py-1.5 rounded-md bg-secondary hover:bg-secondary/80 border border-border font-semibold text-foreground shrink-0"
              >
                Reconnect
              </Button>
            </div>
          )}
        </section>

        <label className="flex items-center justify-between gap-2 font-semibold text-muted-foreground">
          <span>Enable bench-testing overrides</span>
          <input
            type="checkbox"
            aria-label="Enable bench-testing overrides"
            checked={benchTesting}
            disabled={benchDisabled}
            onChange={(e) => setBenchTesting(e.target.checked)}
            className="accent-primary"
          />
        </label>
        <fieldset
          disabled={!benchTesting || benchDisabled}
          className="space-y-5 disabled:opacity-50"
        >
          {/* Drive Scenarios */}
          {!benchDisabled && (
            <section className="space-y-2">
              <h3 className="font-semibold uppercase tracking-wider text-muted-foreground">
                Drive Scenario (1.0 EcoBoost)
              </h3>
              <div className="grid grid-cols-3 gap-1.5">
                {SCENARIOS.map((sc) => (
                  <Button
                    variant="ghost"
                    size="sm"
                    key={sc.id}
                    type="button"
                    onClick={() => setScenario(sc.id)}
                    className={`py-1.5 rounded-md font-semibold border transition-colors ${
                      scenario === sc.id
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-secondary/60 text-secondary-foreground border-border hover:bg-secondary"
                    }`}
                  >
                    {sc.label}
                  </Button>
                ))}
              </div>
            </section>
          )}

          {/* Manual Signal Overrides */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold uppercase tracking-wider text-muted-foreground">
                Manual Signal Overrides
              </h3>
              {hasOverrides && (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => setOverrides({})}
                  className="text-[11px] text-primary hover:underline"
                >
                  Clear All
                </Button>
              )}
            </div>

            <SliderOverride
              label="Speed (MPH)"
              min={0}
              max={140}
              step={1}
              value={overrides.speedMph ?? Math.round(telemetry.speedMph.value ?? 0)}
              active={overrides.speedMph !== undefined}
              available={overrides.speedMph !== undefined || telemetry.speedMph.value !== null}
              onChange={(v) => setOverrides({ ...overrides, speedMph: v })}
            />
            <SliderOverride
              label="Engine RPM"
              min={0}
              max={7000}
              step={50}
              value={overrides.rpm ?? Math.round(telemetry.rpm.value ?? 850)}
              active={overrides.rpm !== undefined}
              available={overrides.rpm !== undefined || telemetry.rpm.value !== null}
              onChange={(v) => setOverrides({ ...overrides, rpm: v })}
            />
            <SliderOverride
              label="Turbo Boost (PSI)"
              min={-10}
              max={20}
              step={0.5}
              value={overrides.boostPsi ?? Number((telemetry.boostPsi.value ?? 0).toFixed(1))}
              active={overrides.boostPsi !== undefined}
              available={overrides.boostPsi !== undefined || telemetry.boostPsi.value !== null}
              onChange={(v) => setOverrides({ ...overrides, boostPsi: v })}
            />
            <SliderOverride
              label="Coolant (°C)"
              min={40}
              max={130}
              step={1}
              value={overrides.coolantTempC ?? Math.round(telemetry.coolantTempC.value ?? 90)}
              active={overrides.coolantTempC !== undefined}
              available={
                overrides.coolantTempC !== undefined || telemetry.coolantTempC.value !== null
              }
              onChange={(v) => setOverrides({ ...overrides, coolantTempC: v })}
            />
            <SliderOverride
              label="Fuel Level (%)"
              min={0}
              max={100}
              step={1}
              value={overrides.fuelLevelPct ?? Math.round(telemetry.fuelLevelPct.value ?? 75)}
              active={overrides.fuelLevelPct !== undefined}
              available={
                overrides.fuelLevelPct !== undefined || telemetry.fuelLevelPct.value !== null
              }
              onChange={(v) => setOverrides({ ...overrides, fuelLevelPct: v })}
            />
            <SliderOverride
              label="Est. Range (MI)"
              min={0}
              max={600}
              step={5}
              value={overrides.rangeMiles ?? Math.round(telemetry.rangeMiles.value ?? 320)}
              active={overrides.rangeMiles !== undefined}
              available={overrides.rangeMiles !== undefined || telemetry.rangeMiles.value !== null}
              onChange={(v) => setOverrides({ ...overrides, rangeMiles: v })}
            />
            <SliderOverride
              label="Outside Temp (°C)"
              min={-15}
              max={45}
              step={0.5}
              value={
                overrides.outsideTempC ?? Number((telemetry.outsideTempC.value ?? 14.5).toFixed(1))
              }
              active={overrides.outsideTempC !== undefined}
              available={
                overrides.outsideTempC !== undefined || telemetry.outsideTempC.value !== null
              }
              onChange={(v) => setOverrides({ ...overrides, outsideTempC: v })}
            />
            <SliderOverride
              label="Intake MAP (kPa)"
              min={15}
              max={260}
              step={1}
              value={overrides.intakeMapKpa ?? Math.round(telemetry.intakeMapKpa.value ?? 101)}
              active={overrides.intakeMapKpa !== undefined}
              available={overrides.intakeMapKpa !== undefined || telemetry.intakeMapKpa.value !== null}
              onChange={(v) => setOverrides({ ...overrides, intakeMapKpa: v })}
            />
            <SliderOverride
              label="Atmospheric Pressure (kPa)"
              min={80}
              max={110}
              step={0.5}
              value={
                overrides.barometricPressureKpa ??
                Number((telemetry.barometricPressureKpa.value ?? 101.3).toFixed(1))
              }
              active={overrides.barometricPressureKpa !== undefined}
              available={
                overrides.barometricPressureKpa !== undefined ||
                telemetry.barometricPressureKpa.value !== null
              }
              onChange={(v) => setOverrides({ ...overrides, barometricPressureKpa: v })}
            />
            <SliderOverride
              label="Engine Load (%)"
              min={0}
              max={100}
              step={1}
              value={overrides.engineLoadPct ?? Math.round(telemetry.engineLoadPct.value ?? 25)}
              active={overrides.engineLoadPct !== undefined}
              available={overrides.engineLoadPct !== undefined || telemetry.engineLoadPct.value !== null}
              onChange={(v) => setOverrides({ ...overrides, engineLoadPct: v })}
            />
            <SliderOverride
              label="Throttle Position (%)"
              min={0}
              max={100}
              step={1}
              value={
                overrides.throttlePositionPct ?? Math.round(telemetry.throttlePositionPct.value ?? 5)
              }
              active={overrides.throttlePositionPct !== undefined}
              available={
                overrides.throttlePositionPct !== undefined ||
                telemetry.throttlePositionPct.value !== null
              }
              onChange={(v) => setOverrides({ ...overrides, throttlePositionPct: v })}
            />
            <SliderOverride
              label="Control Module Voltage (V)"
              min={9}
              max={16}
              step={0.1}
              value={
                overrides.controlModuleVoltageV ??
                Number((telemetry.controlModuleVoltageV.value ?? 14.2).toFixed(1))
              }
              active={overrides.controlModuleVoltageV !== undefined}
              available={
                overrides.controlModuleVoltageV !== undefined ||
                telemetry.controlModuleVoltageV.value !== null
              }
              onChange={(v) => setOverrides({ ...overrides, controlModuleVoltageV: v })}
            />

            <div className="space-y-1">
              <span className="text-muted-foreground">Gear Override</span>
              <div className="grid grid-cols-9 gap-1">
                {GEARS.map((g) => (
                  <Button
                    variant="ghost"
                    size="sm"
                    key={g}
                    type="button"
                    onClick={() => setOverrides({ ...overrides, gear: g })}
                    className={`py-1 rounded font-bold border ${
                      overrides.gear === g
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-secondary/60 text-secondary-foreground border-border"
                    }`}
                  >
                    {g}
                  </Button>
                ))}
              </div>
            </div>

            <EnumSelector
              label="Ignition Status"
              options={IGNITION_STATES}
              value={overrides.ignitionStatus}
              onSelect={(v) => setOverrides({ ...overrides, ignitionStatus: v })}
            />
            <EnumSelector
              label="Headlight Status"
              options={HEADLIGHT_STATES}
              value={overrides.headlightStatus}
              onSelect={(v) => setOverrides({ ...overrides, headlightStatus: v })}
            />
            <EnumSelector
              label="Cruise Control"
              options={CRUISE_STATES}
              value={overrides.cruiseControlStatus}
              onSelect={(v) => setOverrides({ ...overrides, cruiseControlStatus: v })}
            />
            <EnumSelector
              label="Auto Start-Stop"
              options={START_STOP_STATES}
              value={overrides.autoStartStopStatus}
              onSelect={(v) => setOverrides({ ...overrides, autoStartStopStatus: v })}
            />
          </section>

          {/* Fault Injection (Stale / Invalid / Missing) */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-destructive" />
                <h3 className="font-semibold uppercase tracking-wider text-muted-foreground">
                  Fault Injection
                </h3>
              </div>
              {hasFaults && (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => {
                    setFeedFrozen(false);
                    setFaultInjections({});
                  }}
                  className="text-[11px] text-primary hover:underline"
                >
                  Clear Faults
                </Button>
              )}
            </div>

            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => setFeedFrozen(!feedFrozen)}
              className={`w-full py-1.5 rounded-md font-semibold border transition-colors ${
                feedFrozen
                  ? "bg-destructive text-destructive-foreground border-destructive"
                  : "bg-secondary/60 text-secondary-foreground border-border hover:bg-secondary"
              }`}
            >
              {feedFrozen
                ? "Feed Frozen (Stale Triggered) — Click to Resume"
                : "Freeze Entire Telemetry Feed"}
            </Button>

            <div className="space-y-1.5">
              {FAULT_SIGNALS.map(({ key, label }) => {
                const activeMode = faultInjections[key] ?? "none";
                return (
                  <div key={key} className="flex items-center justify-between gap-2">
                    <span className="w-16 text-muted-foreground font-medium">{label}</span>
                    <div className="grid grid-cols-4 gap-1 flex-1">
                      {FAULT_MODES.map((m) => (
                        <Button
                          variant="ghost"
                          size="sm"
                          key={m}
                          type="button"
                          onClick={() => setFaultInjections({ ...faultInjections, [key]: m })}
                          className={`py-1 rounded text-[10px] font-semibold uppercase border ${
                            activeMode === m
                              ? m === "none"
                                ? "bg-primary text-primary-foreground border-primary"
                                : "bg-destructive text-destructive-foreground border-destructive"
                              : "bg-secondary/40 text-muted-foreground border-border"
                          }`}
                        >
                          {m === "none" ? "OK" : m}
                        </Button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Warning Light Toggles */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold uppercase tracking-wider text-muted-foreground">
                Warning Telltales
              </h3>
              {Object.keys(warningOverrides).length > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => setWarningOverrides({})}
                  className="text-[11px] text-primary hover:underline"
                >
                  Clear
                </Button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {WARNING_KEYS.map(({ key, label }) => {
                const state = warningOverrides[key];
                const active = state === true;
                return (
                  <Button
                    variant="ghost"
                    size="sm"
                    key={key}
                    type="button"
                    onClick={() =>
                      setWarningOverrides({
                        ...warningOverrides,
                        [key]:
                          state === undefined
                            ? true
                            : state === true
                              ? false
                              : state === false
                                ? null
                                : true,
                      })
                    }
                    className={`py-1.5 px-2 rounded text-left font-medium border transition-colors ${
                      active
                        ? "bg-destructive/90 text-destructive-foreground border-destructive"
                        : "bg-secondary/40 text-secondary-foreground border-border hover:bg-secondary"
                    }`}
                  >
                    {label} ·{" "}
                    {state === true
                      ? "ON"
                      : state === false
                        ? "OFF"
                        : state === null
                          ? "UNKNOWN"
                          : "AUTO"}
                  </Button>
                );
              })}
            </div>
          </section>

          {/* Doors & Boot Status */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold uppercase tracking-wider text-muted-foreground">
                Doors &amp; Boot Status
              </h3>
              {Object.keys(doorOverrides).length > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => setDoorOverrides({})}
                  className="text-[11px] text-primary hover:underline"
                >
                  Clear
                </Button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {DOOR_LIST.map(({ key, label }) => {
                const state = doorOverrides[key];
                return (
                  <Button
                    variant="ghost"
                    size="sm"
                    key={key}
                    type="button"
                    onClick={() =>
                      setDoorOverrides({
                        ...doorOverrides,
                        [key]:
                          state === undefined
                            ? true
                            : state === true
                              ? false
                              : state === false
                                ? null
                                : true,
                      })
                    }
                    className={`py-1.5 px-2 rounded text-left font-medium border transition-colors ${
                      state === true
                        ? "bg-destructive/90 text-destructive-foreground border-destructive"
                        : "bg-secondary/40 text-secondary-foreground border-border hover:bg-secondary"
                    }`}
                  >
                    {label} ·{" "}
                    {state === true
                      ? "OPEN"
                      : state === false
                        ? "CLOSED"
                        : state === null
                          ? "UNKNOWN"
                          : "AUTO"}
                  </Button>
                );
              })}
            </div>
          </section>

          {/* Structured Warning Messages */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold uppercase tracking-wider text-muted-foreground">
                Vehicle Warning Messages
              </h3>
              {messageOverrides !== null && (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => setMessageOverrides(null)}
                  className="text-[11px] text-primary hover:underline"
                >
                  Auto
                </Button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {MESSAGE_PRESETS.map((preset) => {
                const active = messageOverrides?.some((m) => m.id === preset.id) ?? false;
                return (
                  <Button
                    variant="ghost"
                    size="sm"
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      const current = messageOverrides ?? [];
                      if (active) {
                        setMessageOverrides(current.filter((m) => m.id !== preset.id));
                      } else {
                        setMessageOverrides([...current, { ...preset, timestamp: Date.now() }]);
                      }
                    }}
                    className={`py-1.5 px-2 rounded text-left text-[11px] font-medium border truncate ${
                      active
                        ? "bg-destructive/90 text-destructive-foreground border-destructive"
                        : "bg-secondary/40 text-secondary-foreground border-border hover:bg-secondary"
                    }`}
                  >
                    {preset.title}
                  </Button>
                );
              })}
            </div>
          </section>

          {/* Trip Reset */}
          <section className="flex gap-2 pt-2 border-t border-border">
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => resetTrip("tripA")}
              className="flex-1 py-1.5 rounded-md bg-secondary hover:bg-secondary/80 font-semibold border border-border"
            >
              Reset Trip A
            </Button>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => resetTrip("tripB")}
              className="flex-1 py-1.5 rounded-md bg-secondary hover:bg-secondary/80 font-semibold border border-border"
            >
              Reset Trip B
            </Button>
          </section>
        </fieldset>
          </>
        )}
      </div>
    </aside>
  );
}

function EnumSelector<T extends string>({
  label,
  options,
  value,
  onSelect,
}: {
  label: string;
  options: readonly T[];
  value: T | undefined;
  onSelect: (val: T) => void;
}) {
  return (
    <div className="space-y-1">
      <span className="text-muted-foreground">{label}</span>
      <div className="flex flex-wrap gap-1">
        {options.map((opt) => (
          <Button
            variant="ghost"
            size="sm"
            key={opt}
            type="button"
            onClick={() => onSelect(opt)}
            className={`px-2 py-1 rounded text-[10px] font-semibold uppercase border ${
              value === opt
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-secondary/60 text-secondary-foreground border-border"
            }`}
          >
            {opt}
          </Button>
        ))}
      </div>
    </div>
  );
}

function SliderOverride({
  label,
  min,
  max,
  step,
  value,
  active,
  available,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  active: boolean;
  available: boolean;
  onChange: (val: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between">
        <span className={active ? "text-primary font-semibold" : "text-muted-foreground"}>
          {label}
        </span>
        <span className="cluster-mono font-semibold text-foreground">
          {available ? value : "--"}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-primary cursor-pointer"
      />
    </div>
  );
}
