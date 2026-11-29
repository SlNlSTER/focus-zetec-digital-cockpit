import { memo, useMemo } from "react";
import type { SignalValue } from "@/telemetry/types";
import { describeArc, mapRange, polarToCartesian } from "./svg-gauge-utils";
import { useSmoothedAngle } from "./useSmoothedAngle";

interface SpeedometerGaugeProps {
  speedMph: SignalValue<number>;
  fuelLevelPct: SignalValue<number>;
  rangeMiles: SignalValue<number>;
  sweepProgress: number | null;
}

const CX = 270;
const CY = 270;
const RADIUS = 212;
const START_ANGLE = -135;
const END_ANGLE = 135;
const MAX_SPEED_MPH = 160;

const FUEL_RADIUS = 248;
const FUEL_START = 212;
const FUEL_END = 148;

export const SpeedometerGauge = memo(function SpeedometerGauge({
  speedMph,
  fuelLevelPct,
  rangeMiles,
  sweepProgress,
}: SpeedometerGaugeProps) {
  const isSweeping = sweepProgress !== null;
  const speedValid = isSweeping || (speedMph.status === "valid" && speedMph.value !== null);
  const displaySpeed = isSweeping ? sweepProgress * MAX_SPEED_MPH : (speedMph.value ?? 0);
  const targetSpeedAngle = speedValid
    ? mapRange(displaySpeed, 0, MAX_SPEED_MPH, START_ANGLE, END_ANGLE)
    : START_ANGLE;
  const animatedSpeedAngle = useSmoothedAngle(targetSpeedAngle, isSweeping);

  const fuelValid = isSweeping || (fuelLevelPct.status === "valid" && fuelLevelPct.value !== null);
  const displayFuel = isSweeping ? sweepProgress * 100 : (fuelLevelPct.value ?? 0);
  const fuelAngle = mapRange(displayFuel, 0, 100, FUEL_START, FUEL_END);
  const lowFuel = fuelValid && displayFuel <= 14;

  const rangeValid = isSweeping || (rangeMiles.status === "valid" && rangeMiles.value !== null);
  const displayRange = isSweeping ? Math.round(sweepProgress * 420) : Math.round(rangeMiles.value ?? 0);

  const ticks = useMemo(() => {
    const items = [];
    for (let i = 0; i <= 32; i += 1) {
      const mph = i * 5;
      const angle = mapRange(mph, 0, MAX_SPEED_MPH, START_ANGLE, END_ANGLE);
      const isMajor = mph % 20 === 0;
      const isHalf = mph % 10 === 0 && !isMajor;
      const outer = polarToCartesian(CX, CY, RADIUS, angle);
      const inner = polarToCartesian(CX, CY, RADIUS - (isMajor ? 22 : isHalf ? 14 : 9), angle);
      const labelPos = isMajor ? polarToCartesian(CX, CY, RADIUS - 46, angle) : null;

      items.push(
        <g key={mph}>
          <line
            x1={outer.x}
            y1={outer.y}
            x2={inner.x}
            y2={inner.y}
            stroke={isMajor ? "var(--cluster-fg)" : "var(--cluster-muted)"}
            strokeWidth={isMajor ? 3 : isHalf ? 1.8 : 1.1}
            strokeLinecap="round"
          />
          {labelPos && (
            <text
              x={labelPos.x}
              y={labelPos.y}
              textAnchor="middle"
              dominantBaseline="central"
              fill="var(--cluster-fg)"
              className="cluster-numeral text-[21px] font-bold select-none"
            >
              {mph}
            </text>
          )}
        </g>,
      );
    }
    return items;
  }, []);

  return (
    <div className="relative flex items-center justify-center w-[540px] h-[540px] select-none">
      <svg viewBox="0 0 540 540" className="w-full h-full overflow-visible" aria-label="Speedometer and Fuel Gauge">
        <defs>
          <radialGradient id="speed-face" cx="50%" cy="48%" r="52%">
            <stop offset="0%" stopColor="var(--cluster-surface)" stopOpacity="0.96" />
            <stop offset="82%" stopColor="var(--cluster-bg)" stopOpacity="0.98" />
            <stop offset="100%" stopColor="var(--cluster-bezel)" stopOpacity="0.7" />
          </radialGradient>
          <linearGradient id="speed-needle" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="var(--cluster-fg)" />
            <stop offset="65%" stopColor="var(--cluster-accent)" />
            <stop offset="100%" stopColor="var(--cluster-accent-soft)" />
          </linearGradient>
        </defs>

        {/* Outer metallic bezel ring */}
        <circle
          cx={CX}
          cy={CY}
          r={RADIUS + 14}
          fill="url(#speed-face)"
          stroke="var(--cluster-bezel)"
          strokeWidth="2.5"
        />
        <circle
          cx={CX}
          cy={CY}
          r={RADIUS + 5}
          fill="none"
          stroke="var(--cluster-accent-soft)"
          strokeOpacity="0.35"
          strokeWidth="1.2"
        />

        {/* Track background arc */}
        <path
          d={describeArc(CX, CY, RADIUS - 8, START_ANGLE, END_ANGLE)}
          fill="none"
          stroke="var(--cluster-bezel)"
          strokeOpacity="0.45"
          strokeWidth="12"
          strokeLinecap="butt"
        />

        {/* Live speed active arc */}
        {speedValid && animatedSpeedAngle > START_ANGLE + 1.5 && (
          <path
            d={describeArc(CX, CY, RADIUS - 8, START_ANGLE, animatedSpeedAngle)}
            fill="none"
            stroke="var(--cluster-accent)"
            strokeWidth="12"
            className="cluster-accent-glow"
          />
        )}

        {/* Scale ticks & numbers */}
        {ticks}

        {/* Unit caption */}
        <text
          x={CX}
          y={CY - 58}
          textAnchor="middle"
          fill="var(--cluster-muted)"
          className="text-[12px] font-semibold tracking-[0.24em] uppercase"
        >
          MPH
        </text>

        {/* Needle */}
        <g transform={`translate(${CX}, ${CY})`}>
          <g
            data-testid="speed-needle"
            data-angle={animatedSpeedAngle.toFixed(2)}
            style={{
              transform: `rotate(${animatedSpeedAngle.toFixed(2)}deg)`,
              transformOrigin: "0px 0px",
              transformBox: "view-box",
              willChange: "transform",
            }}
            opacity={speedValid ? 1 : 0.25}
          >
            <polygon
              points={`-5,24 5,24 2,${-RADIUS + 28} -2,${-RADIUS + 28}`}
              fill="url(#speed-needle)"
              className="cluster-accent-glow"
            />
          </g>
        </g>

        {/* Center hub */}
        <circle
          cx={CX}
          cy={CY}
          r="24"
          fill="var(--cluster-surface)"
          stroke="var(--cluster-bezel)"
          strokeWidth="3"
        />
        <circle cx={CX} cy={CY} r="9" fill="var(--cluster-accent)" fillOpacity="0.7" />

        {/* Digital speed readout inside lower dial */}
        <g transform={`translate(${CX}, ${CY + 94})`}>
          {speedValid ? (
            <>
              <text
                x="0"
                y="0"
                textAnchor="middle"
                fill="var(--cluster-fg)"
                className="cluster-numeral text-[34px] font-bold"
              >
                {Math.round(displaySpeed)}
              </text>
              <text
                x="0"
                y="20"
                textAnchor="middle"
                fill="var(--cluster-muted)"
                className="text-[11px] font-semibold tracking-[0.22em]"
              >
                MILES/HR
              </text>
            </>
          ) : (
            <g className="cluster-fault-pulse">
              <text
                x="0"
                y="0"
                textAnchor="middle"
                fill={speedMph.status === "invalid" ? "var(--cluster-danger)" : "var(--cluster-warn)"}
                className="cluster-mono text-[28px] font-bold"
              >
                ---
              </text>
              <text
                x="0"
                y="20"
                textAnchor="middle"
                fill={speedMph.status === "invalid" ? "var(--cluster-danger)" : "var(--cluster-warn)"}
                className="cluster-mono text-[11px] font-semibold tracking-[0.16em] uppercase"
              >
                SPEED {speedMph.status}
              </text>
            </g>
          )}
        </g>

        {/* Integrated Fuel Level Sub-Gauge (bottom-right outer arc) */}
        <g aria-label="Fuel Level and Range">
          <path
            d={describeArc(CX, CY, FUEL_RADIUS, FUEL_START, FUEL_END)}
            fill="none"
            stroke="var(--cluster-bezel)"
            strokeOpacity="0.5"
            strokeWidth="8"
            strokeLinecap="round"
          />
          {fuelValid && displayFuel > 0.5 && (
            <path
              d={describeArc(CX, CY, FUEL_RADIUS, FUEL_START, fuelAngle)}
              fill="none"
              stroke={lowFuel ? "var(--cluster-warn)" : "var(--cluster-accent)"}
              strokeWidth="8"
              strokeLinecap="round"
            />
          )}
          <text
            x={polarToCartesian(CX, CY, FUEL_RADIUS + 18, FUEL_START + 4).x}
            y={polarToCartesian(CX, CY, FUEL_RADIUS + 18, FUEL_START + 4).y}
            textAnchor="middle"
            dominantBaseline="central"
            fill={lowFuel ? "var(--cluster-warn)" : "var(--cluster-muted)"}
            className="text-[12px] font-bold"
          >
            E
          </text>
          <text
            x={polarToCartesian(CX, CY, FUEL_RADIUS + 18, FUEL_END - 4).x}
            y={polarToCartesian(CX, CY, FUEL_RADIUS + 18, FUEL_END - 4).y}
            textAnchor="middle"
            dominantBaseline="central"
            fill="var(--cluster-fg)"
            className="text-[12px] font-bold"
          >
            F
          </text>

          {/* Range & Fuel % digital readout */}
          <text
            x="512"
            y="494"
            textAnchor="end"
            fill={
              !rangeValid || !fuelValid
                ? "var(--cluster-warn)"
                : lowFuel
                  ? "var(--cluster-warn)"
                  : "var(--cluster-fg)"
            }
            className="cluster-mono text-[16px] font-semibold"
          >
            {rangeValid ? `${displayRange} MI` : "--- MI"}
          </text>
          <text
            x="512"
            y="512"
            textAnchor="end"
            fill={!fuelValid ? "var(--cluster-warn)" : "var(--cluster-muted)"}
            className="text-[10px] font-semibold tracking-[0.16em] uppercase"
          >
            {fuelValid ? `FUEL ${Math.round(displayFuel)}%` : `FUEL ${fuelLevelPct.status}`}
          </text>
        </g>
      </svg>
    </div>
  );
});