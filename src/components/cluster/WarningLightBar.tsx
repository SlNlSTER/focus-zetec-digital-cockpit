import { memo } from "react";
import type { TelemetryHealth, WarningLightsState } from "@/telemetry/types";

interface WarningLightBarProps {
  warnings: WarningLightsState;
  lampCheck: boolean;
  overallHealth: TelemetryHealth;
  faultSummary: string | null;
}

type Tone = "red" | "amber" | "green" | "blue";

function toneColor(tone: Tone): string {
  switch (tone) {
    case "red":
      return "var(--cluster-danger)";
    case "amber":
      return "var(--cluster-warn)";
    case "green":
      return "var(--cluster-ok)";
    case "blue":
      return "var(--cluster-accent)";
  }
}

function Telltale({
  active,
  tone,
  label,
  children,
}: {
  active: boolean | null;
  tone: Tone;
  label: string;
  children: React.ReactNode;
}) {
  const color =
    active === null ? "var(--cluster-warn)" : active ? toneColor(tone) : "var(--telltale-off)";
  const state = active === null ? "unknown" : active ? "active" : "inactive";
  return (
    <div
      title={`${label}: ${state}`}
      aria-label={`${label}: ${state}`}
      data-warning-state={state}
      className="relative flex items-center justify-center w-9 h-8 transition-opacity duration-150"
      style={{
        color,
        filter: active ? `drop-shadow(0 0 7px ${color})` : "none",
      }}
    >
      {children}
      {active === null && (
        <span className="absolute -top-1 right-0 cluster-mono text-[10px] font-bold">?</span>
      )}
    </div>
  );
}

export const WarningLightBar = memo(function WarningLightBar({
  warnings,
  lampCheck,
  overallHealth,
  faultSummary,
}: WarningLightBarProps) {
  const on = (key: keyof WarningLightsState) => (lampCheck ? true : warnings[key]);

  return (
    <div className="relative flex items-center justify-between w-full px-14 h-[64px] border-b border-cluster-bezel/60">
      {/* Left Turn Indicator */}
      <Telltale active={on("turnLeft")} tone="green" label="Left Turn Indicator">
        <svg viewBox="0 0 28 24" className="w-7 h-6 fill-current">
          <path d="M12 2L1 12l11 10v-6h15V8H12V2z" />
        </svg>
      </Telltale>

      {/* Center Factory Warning Strip */}
      <div className="flex items-center gap-3">
        {/* Check Engine / MIL */}
        <Telltale active={on("checkEngine")} tone="amber" label="Check Engine (MIL)">
          <svg viewBox="0 0 28 24" className="w-7 h-6 fill-none stroke-current" strokeWidth="2">
            <path d="M6 10h2l2-3h8l2 3h3v7h-3l-2 2H9l-3-2v-7z" />
            <path d="M11 4h6M14 4v3M3 10v7" />
          </svg>
        </Telltale>

        {/* Oil Pressure */}
        <Telltale active={on("oilPressure")} tone="red" label="Low Oil Pressure">
          <svg viewBox="0 0 28 24" className="w-7 h-6 fill-none stroke-current" strokeWidth="2">
            <path d="M4 15h14l6-5-2-1-4 3H7l-3 3zM8 10h6M11 10v2" />
            <circle cx="25" cy="14" r="1.4" fill="currentColor" />
          </svg>
        </Telltale>

        {/* Battery / Charging */}
        <Telltale active={on("battery")} tone="red" label="Battery Charging Fault">
          <svg viewBox="0 0 28 24" className="w-7 h-6 fill-none stroke-current" strokeWidth="2">
            <rect x="3" y="7" width="22" height="13" rx="1.5" />
            <path d="M7 7V5h3v2M18 7V5h3v2M7 13.5h4M17 13.5h4M19 11.5v4" />
          </svg>
        </Telltale>

        {/* Coolant Overtemp */}
        <Telltale active={on("coolantTemp")} tone="red" label="Coolant Overtemperature">
          <svg viewBox="0 0 28 24" className="w-7 h-6 fill-none stroke-current" strokeWidth="2">
            <path d="M14 4v10M14 7h4M14 10h4" />
            <circle cx="14" cy="15.5" r="2.2" fill="currentColor" />
            <path d="M4 19c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0" />
          </svg>
        </Telltale>

        {/* ABS */}
        <Telltale active={on("abs")} tone="amber" label="ABS Fault">
          <svg viewBox="0 0 32 24" className="w-8 h-6 fill-none stroke-current" strokeWidth="1.8">
            <circle cx="16" cy="12" r="8" />
            <path d="M5 7a11 11 0 0 0 0 10M27 7a11 11 0 0 1 0 10" />
            <text
              x="16"
              y="15"
              textAnchor="middle"
              fill="currentColor"
              stroke="none"
              className="text-[7px] font-bold tracking-tight"
            >
              ABS
            </text>
          </svg>
        </Telltale>

        {/* Traction Control / ESC */}
        <Telltale active={on("tractionControl")} tone="amber" label="ESC / Traction Control">
          <svg viewBox="0 0 28 24" className="w-7 h-6 fill-none stroke-current" strokeWidth="1.8">
            <path d="M7 9l2-3h10l2 3v4H7V9z" />
            <path d="M9 15c-1.5 2 1.5 3 0 5M19 15c-1.5 2 1.5 3 0 5" />
          </svg>
        </Telltale>

        {/* TPMS */}
        <Telltale active={on("tpms")} tone="amber" label="Tyre Pressure Warning">
          <svg viewBox="0 0 28 24" className="w-7 h-6 fill-none stroke-current" strokeWidth="2">
            <path d="M8 6c-3 3-3 10 0 13h12c3-3 3-10 0-13" />
            <path d="M14 8v5M14 16v1" strokeLinecap="round" />
          </svg>
        </Telltale>

        {/* Seatbelt */}
        <Telltale active={on("seatbelt")} tone="red" label="Seatbelt Reminder">
          <svg viewBox="0 0 28 24" className="w-7 h-6 fill-none stroke-current" strokeWidth="2">
            <circle cx="14" cy="6" r="2.5" />
            <path d="M8 20l2-8h8l2 8M9 11l10 8" />
          </svg>
        </Telltale>

        {/* Parking Brake */}
        <Telltale active={on("parkingBrake")} tone="red" label="Parking Brake Engaged">
          <svg viewBox="0 0 32 24" className="w-8 h-6 fill-none stroke-current" strokeWidth="1.8">
            <circle cx="16" cy="12" r="8" />
            <path d="M5 7a11 11 0 0 0 0 10M27 7a11 11 0 0 1 0 10" />
            <text
              x="16"
              y="15.5"
              textAnchor="middle"
              fill="currentColor"
              stroke="none"
              className="text-[10px] font-bold"
            >
              P
            </text>
          </svg>
        </Telltale>

        {/* Low Fuel */}
        <Telltale active={on("lowFuel")} tone="amber" label="Low Fuel">
          <svg viewBox="0 0 28 24" className="w-7 h-6 fill-none stroke-current" strokeWidth="2">
            <rect x="6" y="5" width="11" height="15" rx="1.5" />
            <path d="M9 9h5M17 9h2l2 2v6a1.5 1.5 0 0 1-3 0v-4" />
          </svg>
        </Telltale>

        {/* High Beam */}
        <Telltale active={on("highBeam")} tone="blue" label="Main Beam Headlamps">
          <svg viewBox="0 0 28 24" className="w-7 h-6 fill-none stroke-current" strokeWidth="2">
            <path d="M13 6h4a6 6 0 0 1 0 12h-4V6z" />
            <path d="M4 8h6M4 12h6M4 16h6" strokeLinecap="round" />
          </svg>
        </Telltale>

        {/* Front Fog */}
        <Telltale active={on("frontFog")} tone="green" label="Front Fog Lamps">
          <svg viewBox="0 0 28 24" className="w-7 h-6 fill-none stroke-current" strokeWidth="1.9">
            <path d="M14 6h3a6 6 0 0 1 0 12h-3V6z" />
            <path d="M5 9l5 2M5 13l5 2M5 17l5 2M8 7c-1 2 1 3 0 5s1 3 0 5" strokeLinecap="round" />
          </svg>
        </Telltale>

        {/* Rear Fog */}
        <Telltale active={on("rearFog")} tone="amber" label="Rear Fog Lamp">
          <svg viewBox="0 0 28 24" className="w-7 h-6 fill-none stroke-current" strokeWidth="1.9">
            <path d="M14 6h-3a6 6 0 0 0 0 12h3V6z" />
            <path d="M17 9h6M17 12h6M17 15h6M20 7c-1 2 1 3 0 5s1 3 0 5" strokeLinecap="round" />
          </svg>
        </Telltale>

        {/* Airbag / SRS */}
        <Telltale active={on("airbag")} tone="red" label="Airbag / SRS Fault">
          <svg viewBox="0 0 28 24" className="w-7 h-6 fill-none stroke-current" strokeWidth="1.9">
            <circle cx="17" cy="6" r="2.2" />
            <circle cx="10" cy="11" r="3.4" />
            <path d="M17 10l-2 6h5M15 16l-3 4" strokeLinecap="round" />
          </svg>
        </Telltale>

        {/* Brake System */}
        <Telltale active={on("brakeSystem")} tone="red" label="Brake System Fault">
          <svg viewBox="0 0 32 24" className="w-8 h-6 fill-none stroke-current" strokeWidth="1.8">
            <circle cx="16" cy="12" r="8" />
            <path d="M5 7a11 11 0 0 0 0 10M27 7a11 11 0 0 1 0 10" />
            <path d="M16 8v5M16 15.5v.8" strokeLinecap="round" strokeWidth="2.2" />
          </svg>
        </Telltale>

        {/* Power Steering */}
        <Telltale active={on("powerSteering")} tone="amber" label="Power Steering Fault">
          <svg viewBox="0 0 28 24" className="w-7 h-6 fill-none stroke-current" strokeWidth="1.9">
            <circle cx="12" cy="12" r="7" />
            <circle cx="12" cy="12" r="1.8" />
            <path d="M5.5 11h13M12 13.8V19M23 7v6M23 15.8v.8" strokeLinecap="round" />
          </svg>
        </Telltale>

        {/* Powertrain Malfunction (Wrench) */}
        <Telltale active={on("powertrainMalfunction")} tone="amber" label="Powertrain Malfunction">
          <svg viewBox="0 0 28 24" className="w-7 h-6 fill-none stroke-current" strokeWidth="1.9">
            <path d="M19 6a4 4 0 0 0-5.2 5.2L7 18l2 2 6.8-6.8A4 4 0 0 0 21 8l-2.5 2.5-2-2L19 6z" />
          </svg>
        </Telltale>
      </div>

      {/* Right side: Telemetry Fault Pill (only visible when degraded/fault/disconnected) + Right Turn Indicator */}
      <div className="flex items-center gap-4">
        {overallHealth !== "healthy" && faultSummary && (
          <div
            role="status"
            className="cluster-mono cluster-fault-pulse px-2.5 py-1 rounded text-[11px] font-semibold tracking-[0.14em] uppercase border"
            style={{
              color:
                overallHealth === "fault" || overallHealth === "disconnected"
                  ? "var(--cluster-danger)"
                  : "var(--cluster-warn)",
              borderColor:
                overallHealth === "fault" || overallHealth === "disconnected"
                  ? "var(--cluster-danger)"
                  : "var(--cluster-warn)",
            }}
          >
            {faultSummary}
          </div>
        )}
        <Telltale active={on("turnRight")} tone="green" label="Right Turn Indicator">
          <svg viewBox="0 0 28 24" className="w-7 h-6 fill-current">
            <path d="M16 2l11 10-11 10v-6H1V8h15V2z" />
          </svg>
        </Telltale>
      </div>
    </div>
  );
});
