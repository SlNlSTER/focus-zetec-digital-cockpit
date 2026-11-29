import { memo, useMemo } from "react";
import type { SignalValue } from "@/telemetry/types";
import { describeArc, mapRange, polarToCartesian } from "./svg-gauge-utils";
import { useSmoothedAngle } from "./useSmoothedAngle";

interface BoostFuelGaugeProps {
  boostPsi: SignalValue<number>;
  fuelLevelPct: SignalValue<number>;
  rangeMiles: SignalValue<number>;
  sweepProgress: number | null;
}

const CX = 270;
const CY = 270;
const RADIUS = 212;
const START_ANGLE = -135;
const END_ANGLE = 135;
const MIN_PSI = -10;
const MAX_PSI = 20;
const ZERO_ANGLE = mapRange(0, MIN_PSI, MAX_PSI, START_ANGLE, END_ANGLE);
const OVERBOOST_ANGLE = mapRange(16, MIN_PSI, MAX_PSI, START_ANGLE, END_ANGLE);

const FUEL_RADIUS = 248;
const FUEL_START = 212; // bottom-left (E)
const FUEL_END = 148; // bottom-right (F), sweeps left-to-right matching Coolant C -> H

export const BoostFuelGauge = memo(function BoostFuelGauge({
  boostPsi,
  fuelLevelPct,
  rangeMiles,
  sweepProgress,
}: BoostFuelGaugeProps) {
  const isSweeping = sweepProgress !== null;
  const boostValid = isSweeping || (boostPsi.status === "valid" && boostPsi.value !== null);
  const displayBoost = isSweeping ? MIN_PSI + sweepProgress * (MAX_PSI - MIN_PSI) : (boostPsi.value ?? 0);
  const targetBoostAngle = boostValid
    ? mapRange(displayBoost, MIN_PSI, MAX_PSI, START_ANGLE, END_ANGLE)
    : ZERO_ANGLE;
  const animatedBoostAngle = useSmoothedAngle(targetBoostAngle, isSweeping);
  const isHighBoost = boostValid && displayBoost >= 16;

  const fuelValid = isSweeping || (fuelLevelPct.status === "valid" && fuelLevelPct.value !== null);
  const displayFuel = isSweeping ? sweepProgress * 100 : (fuelLevelPct.value ?? 0);
  const fuelAngle = mapRange(displayFuel, 0, 100, FUEL_START, FUEL_END);
  const lowFuel = fuelValid && displayFuel <= 14;

  const rangeValid = isSweeping || (rangeMiles.status === "valid" && rangeMiles.value !== null);
  const displayRange = isSweeping ? Math.round(sweepProgress * 420) : Math.round(rangeMiles.value ?? 0);

  const ticks = useMemo(() => {
    const items = [];
    for (let i = 0; i <= 24; i += 1) {
      const psi = MIN_PSI + i * 1.25;
      const angle = mapRange(psi, MIN_PSI, MAX_PSI, START_ANGLE, END_ANGLE);
      const isLabeled = i % 4 === 0; // -10, -5, 0, +5, +10, +15, +20
      const isHalf = i % 2 === 0 && !isLabeled;
      const outer = polarToCartesian(CX, CY, RADIUS, angle);
      const inner = polarToCartesian(CX, CY, RADIUS - (isLabeled ? 22 : isHalf ? 14 : 9), angle);
      const labelPos = isLabeled ? polarToCartesian(CX, CY, RADIUS - 44, angle) : null;
      const inHighBoost = psi >= 16;

      items.push(
        <g key={psi}>
          <line
            x1={outer.x}
            y1={outer.y}
            x2={inner.x}
            y2={inner.y}
            stroke={
              inHighBoost
                ? "var(--cluster-danger)"
                : psi === 0
                  ? "var(--cluster-secondary)"
                  : isLabeled
                    ? "var(--cluster-fg)"
                    : "var(--cluster-muted)"
            }
            strokeWidth={isLabeled ? 2.8 : 1.4}
            strokeLinecap="round"
          />
          {labelPos && (
            <text
              x={labelPos.x}
              y={labelPos.y}
              textAnchor="middle"
              dominantBaseline="central"
              fill={inHighBoost ? "var(--cluster-danger)" : psi < 0 ? "var(--cluster-muted)" : "var(--cluster-fg)"}
              className="cluster-numeral text-[19px] font-bold select-none"
            >
              {psi > 0 ? `+${psi}` : psi}
            </text>
          )}
        </g>,
      );
    }
    return items;
  }, []);

  return (
    <div className="relative flex items-center justify-center w-[540px] h-[540px] select-none">
      <svg viewBox="0 0 540 540" className="w-full h-full overflow-visible" aria-label="Turbo Boost and Fuel Gauge">
        <defs>
          <radialGradient id="boost-face" cx="50%" cy="48%" r="52%">
            <stop offset="0%" stopColor="var(--cluster-surface)" stopOpacity="0.96" />
            <stop offset="82%" stopColor="var(--cluster-bg)" stopOpacity="0.98" />
            <stop offset="100%" stopColor="var(--cluster-bezel)" stopOpacity="0.7" />
          </radialGradient>
        </defs>

        {/* Outer metallic bezel ring */}
        <circle
          cx={CX}
          cy={CY}
          r={RADIUS + 14}
          fill="url(#boost-face)"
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

        {/* Background arc */}
        <path
          d={describeArc(CX, CY, RADIUS - 8, START_ANGLE, END_ANGLE)}
          fill="none"
          stroke="var(--cluster-bezel)"
          strokeOpacity="0.45"
          strokeWidth="12"
        />

        {/* Overboost zone highlight */}
        <path
          d={describeArc(CX, CY, RADIUS - 8, OVERBOOST_ANGLE, END_ANGLE)}
          fill="none"
          stroke="var(--cluster-danger)"
          strokeOpacity="0.45"
          strokeWidth="12"
        />

        {/* Active boost/vacuum arc originating from 0 PSI */}
        {boostValid && Math.abs(animatedBoostAngle - ZERO_ANGLE) > 0.5 && (
          <path
            d={
              animatedBoostAngle >= ZERO_ANGLE
                ? describeArc(CX, CY, RADIUS - 8, ZERO_ANGLE, animatedBoostAngle)
                : describeArc(CX, CY, RADIUS - 8, animatedBoostAngle, ZERO_ANGLE)
            }
            fill="none"
            stroke={
              isHighBoost
                ? "var(--cluster-danger)"
                : animatedBoostAngle >= ZERO_ANGLE
                  ? "var(--cluster-accent)"
                  : "var(--cluster-secondary)"
            }
            strokeOpacity={animatedBoostAngle >= ZERO_ANGLE ? 1 : 0.65}
            strokeWidth="12"
            className={animatedBoostAngle >= ZERO_ANGLE ? "cluster-accent-glow" : undefined}
          />
        )}

        {ticks}

        {/* Caption */}
        <text
          x={CX}
          y={CY - 58}
          textAnchor="middle"
          fill="var(--cluster-muted)"
          className="text-[12px] font-semibold tracking-[0.22em] uppercase"
        >
          TURBO · PSI
        </text>

        {/* Needle */}
        <g transform={`translate(${CX}, ${CY})`}>
          <g
            data-testid="boost-needle"
            data-angle={animatedBoostAngle.toFixed(2)}
            style={{
              transform: `rotate(${animatedBoostAngle.toFixed(2)}deg)`,
              transformOrigin: "0px 0px",
              transformBox: "view-box",
              willChange: "transform",
            }}
            opacity={boostValid ? 1 : 0.25}
          >
            <polygon
              points={`-5,24 5,24 2,${-RADIUS + 28} -2,${-RADIUS + 28}`}
              fill={isHighBoost ? "var(--cluster-danger)" : "var(--cluster-accent)"}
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

        {/* Digital Boost Readout */}
        <g transform={`translate(${CX}, ${CY + 94})`}>
          {boostValid ? (
            <>
              <text
                x="0"
                y="0"
                textAnchor="middle"
                fill={isHighBoost ? "var(--cluster-danger)" : "var(--cluster-fg)"}
                className="cluster-numeral text-[34px] font-bold"
              >
                {displayBoost >= 0 ? `+${displayBoost.toFixed(1)}` : displayBoost.toFixed(1)}
              </text>
              <text
                x="0"
                y="20"
                textAnchor="middle"
                fill="var(--cluster-muted)"
                className="text-[11px] font-semibold tracking-[0.22em]"
              >
                {displayBoost >= 0 ? "BOOST PSI" : "VACUUM PSI"}
              </text>
            </>
          ) : (
            <g className="cluster-fault-pulse">
              <text
                x="0"
                y="0"
                textAnchor="middle"
                fill={boostPsi.status === "invalid" ? "var(--cluster-danger)" : "var(--cluster-warn)"}
                className="cluster-mono text-[28px] font-bold"
              >
                --.-
              </text>
              <text
                x="0"
                y="20"
                textAnchor="middle"
                fill={boostPsi.status === "invalid" ? "var(--cluster-danger)" : "var(--cluster-warn)"}
                className="cluster-mono text-[11px] font-semibold tracking-[0.16em] uppercase"
              >
                BOOST {boostPsi.status}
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
            x="492"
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
            x="492"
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