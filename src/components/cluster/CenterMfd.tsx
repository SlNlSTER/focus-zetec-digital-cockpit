import { memo, useEffect, useState } from "react";
import type {
  ClusterTheme,
  DataOrigin,
  GearValue,
  ShiftHint,
  SignalValue,
  TripComputerData,
  TripMode,
} from "@/telemetry/types";

interface CenterMfdProps {
  speedMph: SignalValue<number>;
  gear: SignalValue<GearValue>;
  shiftHint: ShiftHint;
  outsideTempC: SignalValue<number>;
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
    ? Math.round(sweepProgress * 140)
    : Math.round(speedMph.value ?? 0);

  const gearValid = !isSweeping && gear.status === "valid" && gear.value !== null;
  const tempValid = outsideTempC.status === "valid" && outsideTempC.value !== null;
  const frostWarning = tempValid && (outsideTempC.value ?? 10) <= 4;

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
          FOCUS · {theme} ·{" "}
          {dataOrigin === "simulated"
            ? "SIMULATED"
            : dataOrigin === "vehicle"
              ? "VEHICLE"
              : "UNKNOWN"}
        </span>

        <span className="cluster-mono text-[20px] font-semibold text-cluster-fg">{clockText}</span>
      </div>

      {/* Hero Digital Speedometer (MPH) */}
      <div className="flex flex-col items-center justify-center my-auto py-2">
        {speedValid ? (
          <>
            <div
              className="cluster-numeral text-[128px] leading-none font-extrabold tracking-tight text-cluster-fg cluster-accent-glow"
              aria-label={`Speed ${displaySpeed} MPH`}
            >
              {displaySpeed}
            </div>
            <div className="mt-1 text-[16px] font-bold tracking-[0.34em] uppercase text-cluster-accent">
              MPH
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center cluster-fault-pulse">
            <div
              className="cluster-mono text-[108px] leading-none font-bold"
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

        {/* Gear Indicator + EcoBoost Shift Prompt */}
        <div className="mt-5 flex items-center gap-4">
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
            className="flex items-center justify-center w-16 h-14 rounded-lg border-2"
            style={{
              borderColor: gearValid ? "var(--cluster-accent)" : "var(--cluster-warn)",
              backgroundColor: "var(--cluster-bg)",
            }}
          >
            <span
              className="cluster-numeral text-[34px] font-extrabold leading-none"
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
