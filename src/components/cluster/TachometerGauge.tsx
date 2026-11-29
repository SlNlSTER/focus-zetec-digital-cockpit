import { memo, useMemo } from "react";
import type { SignalValue } from "@/telemetry/types";
import { describeArc, mapRange, polarToCartesian } from "./svg-gauge-utils";
import { useSmoothedAngle } from "./useSmoothedAngle";

interface TachometerGaugeProps {
  rpm: SignalValue<number>;
  coolantTempC: SignalValue<number>;
  sweepProgress: number | null;
}

const CX = 270;
const CY = 270;
const RADIUS = 212;
const START_ANGLE = -135;
const END_ANGLE = 135;
const MAX_RPM = 7000;
const REDLINE_RPM = 6250;

const COOLANT_RADIUS = 248;
const COOLANT_START = -148;
const COOLANT_END = -212; // sweeps upward along outer left edge (bottom-left to mid-left)

export const TachometerGauge = memo(function TachometerGauge({
  rpm,
  coolantTempC,
  sweepProgress,
}: TachometerGaugeProps) {
  const isSweeping = sweepProgress !== null;
  const rpmValid = isSweeping || (rpm.status === "valid" && rpm.value !== null);
  const displayRpm = isSweeping ? sweepProgress * MAX_RPM : (rpm.value ?? 0);
  const targetRpmAngle = rpmValid
    ? mapRange(displayRpm, 0, MAX_RPM, START_ANGLE, END_ANGLE)
    : START_ANGLE;
  const animatedRpmAngle = useSmoothedAngle(targetRpmAngle, isSweeping);
  const redlineStartAngle = mapRange(REDLINE_RPM, 0, MAX_RPM, START_ANGLE, END_ANGLE);
  const isRedline = rpmValid && displayRpm >= REDLINE_RPM;

  const coolantValid = isSweeping || (coolantTempC.status === "valid" && coolantTempC.value !== null);
  const displayCoolant = isSweeping ? 50 + sweepProgress * 80 : (coolantTempC.value ?? 50);
  const coolantAngle = mapRange(displayCoolant, 50, 130, COOLANT_START, COOLANT_END);
  const coolantHot = coolantValid && displayCoolant >= 112;

  const ticks = useMemo(() => {
    const items = [];
    for (let i = 0; i <= 28; i += 1) {
      const value = i * 250;
      const angle = mapRange(value, 0, MAX_RPM, START_ANGLE, END_ANGLE);
      const isMajor = i % 4 === 0;
      const isHalf = i % 2 === 0 && !isMajor;
      const outer = polarToCartesian(CX, CY, RADIUS, angle);
      const inner = polarToCartesian(CX, CY, RADIUS - (isMajor ? 22 : isHalf ? 14 : 9), angle);
      const labelPos = isMajor ? polarToCartesian(CX, CY, RADIUS - 44, angle) : null;
      const inRedline = value >= REDLINE_RPM;

      items.push(
        <g key={i}>
          <line
            x1={outer.x}
            y1={outer.y}
            x2={inner.x}
            y2={inner.y}
            stroke={
              inRedline
                ? "var(--cluster-danger)"
                : isMajor
                  ? "var(--cluster-fg)"
                  : "var(--cluster-muted)"
            }
            strokeWidth={isMajor ? 3 : isHalf ? 1.8 : 1.1}
            strokeLinecap="round"
          />
          {labelPos && (
            <text
              x={labelPos.x}
              y={labelPos.y}
              textAnchor="middle"
              dominantBaseline="central"
              fill={inRedline ? "var(--cluster-danger)" : "var(--cluster-fg)"}
              className="cluster-numeral text-[24px] font-bold select-none"
            >
              {value / 1000}
            </text>
          )}
        </g>,
      );
    }
    return items;
  }, []);

  return (
    <div className="relative flex items-center justify-center w-[540px] h-[540px] select-none">
      <svg viewBox="0 0 540 540" className="w-full h-full overflow-visible" aria-label="Tachometer">
        <defs>
          <radialGradient id="tach-face" cx="50%" cy="48%" r="52%">
            <stop offset="0%" stopColor="var(--cluster-surface)" stopOpacity="0.96" />
            <stop offset="82%" stopColor="var(--cluster-bg)" stopOpacity="0.98" />
            <stop offset="100%" stopColor="var(--cluster-bezel)" stopOpacity="0.7" />
          </radialGradient>
          <linearGradient id="tach-needle" x1="0%" y1="0%" x2="0%" y2="100%">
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
          fill="url(#tach-face)"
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

        {/* Redline zone arc */}
        <path
          d={describeArc(CX, CY, RADIUS - 8, redlineStartAngle, END_ANGLE)}
          fill="none"
          stroke="var(--cluster-danger)"
          strokeOpacity="0.55"
          strokeWidth="12"
        />

        {/* Live RPM active arc */}
        {rpmValid && animatedRpmAngle > START_ANGLE + 1.5 && (
          <path
            d={describeArc(CX, CY, RADIUS - 8, START_ANGLE, animatedRpmAngle)}
            fill="none"
            stroke={isRedline ? "var(--cluster-danger)" : "var(--cluster-accent)"}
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
          RPM × 1000
        </text>

        {/* Needle */}
        <g transform={`translate(${CX}, ${CY})`}>
          <g
            data-testid="rpm-needle"
            data-angle={animatedRpmAngle.toFixed(2)}
            style={{
              transform: `rotate(${animatedRpmAngle.toFixed(2)}deg)`,
              transformOrigin: "0px 0px",
              transformBox: "view-box",
              willChange: "transform",
            }}
            opacity={rpmValid ? 1 : 0.25}
          >
            <polygon
              points={`-5,24 5,24 2,${-RADIUS + 28} -2,${-RADIUS + 28}`}
              fill={isRedline ? "var(--cluster-danger)" : "url(#tach-needle)"}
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

        {/* Digital RPM readout */}
        <g transform={`translate(${CX}, ${CY + 94})`}>
          {rpmValid ? (
            <>
              <text
                x="0"
                y="0"
                textAnchor="middle"
                fill={isRedline ? "var(--cluster-danger)" : "var(--cluster-fg)"}
                className="cluster-numeral text-[34px] font-bold"
              >
                {Math.round(displayRpm)}
              </text>
              <text
                x="0"
                y="20"
                textAnchor="middle"
                fill="var(--cluster-muted)"
                className="text-[11px] font-semibold tracking-[0.22em]"
              >
                REV/MIN
              </text>
            </>
          ) : (
            <g className="cluster-fault-pulse">
              <text
                x="0"
                y="0"
                textAnchor="middle"
                fill={rpm.status === "invalid" ? "var(--cluster-danger)" : "var(--cluster-warn)"}
                className="cluster-mono text-[28px] font-bold"
              >
                ----
              </text>
              <text
                x="0"
                y="20"
                textAnchor="middle"
                fill={rpm.status === "invalid" ? "var(--cluster-danger)" : "var(--cluster-warn)"}
                className="cluster-mono text-[11px] font-semibold tracking-[0.16em] uppercase"
              >
                RPM {rpm.status}
              </text>
            </g>
          )}
        </g>

        {/* Integrated Coolant Temperature Sub-Gauge (bottom-left outer arc) */}
        <g aria-label="Coolant Temperature">
          <path
            d={describeArc(CX, CY, COOLANT_RADIUS, COOLANT_START, COOLANT_END)}
            fill="none"
            stroke="var(--cluster-bezel)"
            strokeOpacity="0.5"
            strokeWidth="8"
            strokeLinecap="round"
          />
          {coolantValid && (
            <path
              d={describeArc(CX, CY, COOLANT_RADIUS, COOLANT_START, coolantAngle)}
              fill="none"
              stroke={coolantHot ? "var(--cluster-danger)" : "var(--cluster-accent)"}
              strokeWidth="8"
              strokeLinecap="round"
            />
          )}
          {/* C and H labels */}
          <text
            x={polarToCartesian(CX, CY, COOLANT_RADIUS + 18, COOLANT_START + 4).x}
            y={polarToCartesian(CX, CY, COOLANT_RADIUS + 18, COOLANT_START + 4).y}
            textAnchor="middle"
            dominantBaseline="central"
            fill="var(--cluster-accent)"
            className="text-[12px] font-bold"
          >
            C
          </text>
          <text
            x={polarToCartesian(CX, CY, COOLANT_RADIUS + 18, COOLANT_END - 4).x}
            y={polarToCartesian(CX, CY, COOLANT_RADIUS + 18, COOLANT_END - 4).y}
            textAnchor="middle"
            dominantBaseline="central"
            fill="var(--cluster-danger)"
            className="text-[12px] font-bold"
          >
            H
          </text>
          {/* Coolant digital readout */}
          <text
            x="48"
            y="494"
            textAnchor="start"
            fill={
              !coolantValid
                ? "var(--cluster-warn)"
                : coolantHot
                  ? "var(--cluster-danger)"
                  : "var(--cluster-fg)"
            }
            className="cluster-mono text-[16px] font-semibold"
          >
            {coolantValid ? `${Math.round(displayCoolant)}°C` : `--°C`}
          </text>
          <text
            x="48"
            y="512"
            textAnchor="start"
            fill={!coolantValid ? "var(--cluster-warn)" : "var(--cluster-muted)"}
            className="text-[10px] font-semibold tracking-[0.16em] uppercase"
          >
            {coolantValid ? "COOLANT" : `COOLANT ${coolantTempC.status}`}
          </text>
        </g>
      </svg>
    </div>
  );
});