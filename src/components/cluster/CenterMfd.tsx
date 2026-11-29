import { memo, useEffect, useState } from "react";
import type {
  AutoStartStopStatus,
  ClusterTheme,
  CruiseControlStatus,
  DataOrigin,
  DoorStatusState,
  GearValue,
  HeadlightStatus,
  IgnitionStatus,
  ShiftHint,
  SignalValue,
  TripComputerData,
  TripMode,
  VehicleWarningMessage,
} from "@/telemetry/types";

interface CenterMfdProps {
  speedMph: SignalValue<number>;
  gear: SignalValue<GearValue>;
  shiftHint: ShiftHint;
  outsideTempC: SignalValue<number>;
  ignitionStatus: SignalValue<IgnitionStatus>;
  headlightStatus: SignalValue<HeadlightStatus>;
  cruiseControlStatus: SignalValue<CruiseControlStatus>;
  autoStartStopStatus: SignalValue<AutoStartStopStatus>;
  doors: DoorStatusState;
  messages: VehicleWarningMessage[];
  trip: TripComputerData;
  tripMode: TripMode;
  onCycleTripMode: () => void;
  theme: ClusterTheme;
  dataOrigin: DataOrigin;
  sweepProgress: number | null;
}

const TRIP_LABELS: Record<TripMode, string> = {
  tripA: "TRIP A",
  tripB: "TRIP B",
  fuelEconomy: "FUEL ECONOMY",
  odometer: "ODOMETER",
};

function formatClock(date: Date): string {
  const h = String(date.getHours()).padStart(2, "0");
  const m = String(date.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

function formatDuration(totalSec: number | null): string {
  if (totalSec === null) return "--:--";
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export const CenterMfd = memo(function CenterMfd({
  speedMph,
  gear,
  shiftHint,
  outsideTempC,
  ignitionStatus,
  headlightStatus,
  cruiseControlStatus,
  autoStartStopStatus,
  doors,
  messages,
  trip,
  tripMode,
  onCycleTripMode,
  theme,
  dataOrigin,
  sweepProgress,
}: CenterMfdProps) {
  const [clockText, setClockText] = useState("--:--");

  useEffect(() => {
    const update = () => setClockText(formatClock(new Date()));
    update();
    const id = setInterval(update, 5000);
    return () => clearInterval(id);
  }, []);

  const isSweeping = sweepProgress !== null;
  const speedValid = isSweeping || (speedMph.status === "valid" && speedMph.value !== null);
  const displaySpeed = isSweeping
    ? Math.round(sweepProgress * 160)
    : Math.round(speedMph.value ?? 0);

  const gearValid = !isSweeping && gear.status === "valid" && gear.value !== null;
  const tempValid = outsideTempC.status === "valid" && outsideTempC.value !== null;
  const frostWarning = tempValid && (outsideTempC.value ?? 10) <= 4;
  const openDoors = Object.entries(doors)
    .filter(([, open]) => open === true)
    .map(([k]) => k);
  const topMessage = messages.find((m) => m.active) ?? null;
  const originLabel =
    dataOrigin === "simulated"
      ? "SIMULATED"
      : dataOrigin === "recorded"
        ? "RECORDED"
        : dataOrigin === "vehicle"
          ? "VEHICLE"
          : "UNKNOWN";

  return (
    <div className="flex flex-col justify-between w-[620px] h-[540px] px-7 py-5 rounded-2xl cluster-bezel-panel select-none">
      {/* Top MFD Status Strip: Outside Temp, Mode Badge, Clock */}
      <div className="flex items-center justify-between pb-3 border-b border-cluster-bezel/70">
        <div className="flex items-center gap-2.5">
          {frostWarning && (
            <span
              className="cluster-mono text-[11px] font-bold px-1.5 py-0.5 rounded border"
              style={{ color: "var(--cluster-warn)", borderColor: "var(--cluster-warn)" }}
            >
              ICE
            </span>
          )}
          <span
            className="cluster-mono text-[20px] font-semibold"
            style={{ color: tempValid ? "var(--cluster-fg)" : "var(--cluster-warn)" }}
          >
            {tempValid ? `${(outsideTempC.value ?? 0).toFixed(1)}°C` : `--.-°C`}
          </span>
          {!tempValid && (
            <span
              className="cluster-mono text-[10px] uppercase tracking-widest"
              style={{ color: "var(--cluster-warn)" }}
            >
              {outsideTempC.status}
            </span>
          )}
        </div>

        <span
          className="text-[11px] font-semibold tracking-[0.26em] uppercase"
          style={{ color: "var(--cluster-accent)" }}
        >
          FOCUS · {theme} · {originLabel}
        </span>

        <span className="cluster-mono text-[20px] font-semibold text-cluster-fg">{clockText}</span>
      </div>

      {/* Center Display: Digital Speed, Selected Gear & Vehicle Messages */}
      <div className="flex flex-col items-center justify-center my-auto py-2">
        {speedValid ? (
          <>
            <div
              className="cluster-numeral text-[104px] leading-none font-extrabold tracking-tight text-cluster-fg cluster-accent-glow"
              aria-label={`Speed ${displaySpeed} MPH`}
            >
              {displaySpeed}
            </div>
            <div className="mt-1 text-[14px] font-bold tracking-[0.34em] uppercase text-cluster-accent">
              MPH
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center cluster-fault-pulse">
            <div
              className="cluster-mono text-[92px] leading-none font-bold"
              style={{
                color:
                  speedMph.status === "invalid" ? "var(--cluster-danger)" : "var(--cluster-warn)",
              }}
            >
              ---
            </div>
            <div
              className="mt-2 cluster-mono text-[13px] font-semibold tracking-[0.22em] uppercase"
              style={{
                color:
                  speedMph.status === "invalid" ? "var(--cluster-danger)" : "var(--cluster-warn)",
              }}
            >
              SPEED SIGNAL {speedMph.status}
            </div>
          </div>
        )}

        {/* Selected Gear Indicator + Shift Prompt */}
        <div className="mt-4 flex items-center gap-4">
          <div className="w-8 flex justify-end">
            {gearValid && shiftHint === "down" && (
              <span
                className="text-[16px] font-bold"
                style={{ color: "var(--cluster-warn)" }}
                aria-label="Shift down"
              >
                ▼
              </span>
            )}
          </div>

          <div
            className="flex items-center justify-center w-20 h-16 rounded-lg border-2"
            style={{
              borderColor: gearValid ? "var(--cluster-accent)" : "var(--cluster-warn)",
              backgroundColor: "var(--cluster-bg)",
            }}
          >
            <span
              className="cluster-numeral text-[40px] font-extrabold leading-none"
              style={{ color: gearValid ? "var(--cluster-fg)" : "var(--cluster-warn)" }}
              aria-label="Gear Indicator"
            >
              {isSweeping ? "6" : gearValid ? gear.value : "-"}
            </span>
          </div>

          <div className="w-8 flex justify-start">
            {gearValid && shiftHint === "up" && (
              <span
                className="text-[16px] font-bold"
                style={{ color: "var(--cluster-ok)" }}
                aria-label="Shift up"
              >
                ▲
              </span>
            )}
          </div>
        </div>

        {/* Compact Focus Mk3.5 Status Micro-Strip (Cruise, Start-Stop, Lights, Doors, Ignition) */}
        <div className="mt-3 flex items-center justify-center gap-3 cluster-mono text-[10px] font-semibold tracking-[0.14em] uppercase">
          {ignitionStatus.value && ignitionStatus.value !== "on" && (
            <span style={{ color: "var(--cluster-warn)" }}>IGN {ignitionStatus.value}</span>
          )}
          {headlightStatus.value && headlightStatus.value !== "off" && (
            <span className="text-cluster-muted">LIGHTS {headlightStatus.value}</span>
          )}
          {cruiseControlStatus.value && cruiseControlStatus.value !== "off" && (
            <span
              style={{
                color:
                  cruiseControlStatus.value === "active"
                    ? "var(--cluster-ok)"
                    : "var(--cluster-muted)",
              }}
            >
              {cruiseControlStatus.value === "limiter" ? "LIM" : `CRUISE ${cruiseControlStatus.value}`}
            </span>
          )}
          {autoStartStopStatus.value && autoStartStopStatus.value !== "off" && (
            <span
              style={{
                color:
                  autoStartStopStatus.value === "active"
                    ? "var(--cluster-ok)"
                    : autoStartStopStatus.value === "inhibited"
                      ? "var(--cluster-warn)"
                      : "var(--cluster-muted)",
              }}
            >
              A/S {autoStartStopStatus.value}
            </span>
          )}
          {openDoors.length > 0 && (
            <span style={{ color: "var(--cluster-warn)" }}>
              OPEN: {openDoors.join(", ")}
            </span>
          )}
        </div>

        {/* Structured Vehicle Warning Message Banner (only when an active message is present) */}
        {topMessage && (
          <div
            role="alert"
            className="mt-2.5 w-full px-3 py-1.5 rounded-md border text-center"
            style={{
              borderColor:
                topMessage.severity === "critical"
                  ? "var(--cluster-danger)"
                  : topMessage.severity === "warning"
                    ? "var(--cluster-warn)"
                    : "var(--cluster-accent)",
              color:
                topMessage.severity === "critical"
                  ? "var(--cluster-danger)"
                  : topMessage.severity === "warning"
                    ? "var(--cluster-warn)"
                    : "var(--cluster-fg)",
            }}
          >
            <div className="text-[12px] font-bold tracking-wide uppercase">
              {topMessage.title}
              {messages.length > 1 ? ` (+${messages.length - 1})` : ""}
            </div>
            {topMessage.detail && (
              <div className="text-[10px] text-cluster-muted truncate">{topMessage.detail}</div>
            )}
          </div>
        )}
      </div>

      {/* Trip Computer Footer Band (click or press T to cycle) */}
      <button
        type="button"
        onClick={onCycleTripMode}
        className="w-full text-left pt-3.5 border-t border-cluster-bezel/70 focus:outline-none group"
        aria-label="Cycle Trip Computer View"
      >
        <div className="flex items-center justify-between mb-2">
          <span className="text-[11px] font-bold tracking-[0.22em] uppercase text-cluster-accent">
            {TRIP_LABELS[tripMode]}
          </span>
          <span className="cluster-mono text-[11px] text-cluster-muted">
            ODO {trip.odometerMiles?.toFixed(1) ?? "--.-"} MI
          </span>
        </div>

        {tripMode === "tripA" && (
          <div className="grid grid-cols-3 gap-3">
            <MetricCell label="DISTANCE" value={`${trip.tripAMiles?.toFixed(1) ?? "--.-"} mi`} />
            <MetricCell label="AVG ECON" value={`${trip.avgMpg?.toFixed(1) ?? "--.-"} mpg`} />
            <MetricCell label="DRIVE TIME" value={formatDuration(trip.driveTimeSec)} />
          </div>
        )}

        {tripMode === "tripB" && (
          <div className="grid grid-cols-3 gap-3">
            <MetricCell label="DISTANCE" value={`${trip.tripBMiles?.toFixed(1) ?? "--.-"} mi`} />
            <MetricCell label="AVG SPEED" value={`${trip.avgSpeedMph ?? "--"} mph`} />
            <MetricCell label="AVG ECON" value={`${trip.avgMpg?.toFixed(1) ?? "--.-"} mpg`} />
          </div>
        )}

        {tripMode === "fuelEconomy" && (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between">
              <span className="text-[11px] tracking-[0.16em] uppercase text-cluster-muted">
                INSTANT MPG
              </span>
              <span className="cluster-mono text-[18px] font-bold text-cluster-fg">
                {trip.instantMpg !== null ? `${trip.instantMpg.toFixed(1)} MPG` : "--.- MPG"}
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full overflow-hidden bg-cluster-bezel/50">
              <div
                className="h-full rounded-full transition-all duration-150"
                style={{
                  width: `${Math.min(100, ((trip.instantMpg ?? 0) / 80) * 100)}%`,
                  backgroundColor: "var(--cluster-accent)",
                }}
              />
            </div>
          </div>
        )}

        {tripMode === "odometer" && (
          <div className="grid grid-cols-3 gap-3">
            <MetricCell
              label="TOTAL ODO"
              value={`${trip.odometerMiles?.toFixed(1) ?? "--.-"} mi`}
            />
            <MetricCell label="TRIP A" value={`${trip.tripAMiles?.toFixed(1) ?? "--.-"} mi`} />
            <MetricCell label="TRIP B" value={`${trip.tripBMiles?.toFixed(1) ?? "--.-"} mi`} />
          </div>
        )}
      </button>
    </div>
  );
});

function MetricCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-[10px] font-semibold tracking-[0.16em] uppercase text-cluster-muted">
        {label}
      </span>
      <span className="cluster-mono text-[18px] font-semibold text-cluster-fg">{value}</span>
    </div>
  );
}
