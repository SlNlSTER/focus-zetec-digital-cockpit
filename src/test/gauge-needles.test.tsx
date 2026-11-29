import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BoostFuelGauge } from "@/components/cluster/BoostFuelGauge";
import { TachometerGauge } from "@/components/cluster/TachometerGauge";
import { TelemetryProvider, useTelemetry } from "@/telemetry/provider";
import type { SignalValue } from "@/telemetry/types";

function validSignal(value: number): SignalValue<number> {
  return { value, raw: value, status: "valid", updatedAt: 1000, ageMs: 0 };
}

function missingSignal(): SignalValue<number> {
  return {
    value: null,
    raw: null,
    status: "missing",
    updatedAt: 0,
    ageMs: Infinity,
    reason: "Signal unavailable",
  };
}

function parseTransformDeg(el: HTMLElement): number {
  const match = /rotate\(([+-]?\d+(?:\.\d+)?)deg\)/.exec(el.style.transform);
  if (!match?.[1]) throw new Error(`Missing rotate(...) in style.transform: "${el.style.transform}"`);
  return Number(match[1]);
}

function RecordedGaugeHarness() {
  const { telemetry } = useTelemetry();
  return (
    <div>
      <TachometerGauge rpm={telemetry.rpm} coolantTempC={telemetry.coolantTempC} sweepProgress={null} />
      <BoostFuelGauge
        boostPsi={telemetry.boostPsi}
        fuelLevelPct={telemetry.fuelLevelPct}
        rangeMiles={telemetry.rangeMiles}
        sweepProgress={null}
      />
    </div>
  );
}

describe("Gauge needle rotation and smoothing", () => {
  let rafCallbacks: Map<number, FrameRequestCallback>;
  let nextRafId: number;
  let nowMs: number;

  beforeEach(() => {
    vi.useFakeTimers();
    rafCallbacks = new Map();
    nextRafId = 1;
    nowMs = 1000;

    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id: number) => {
      rafCallbacks.delete(id);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    window.history.replaceState({}, "", "/");
    window.localStorage.clear();
  });

  function flushFrames(count: number, stepMs = 16) {
    for (let i = 0; i < count; i += 1) {
      nowMs += stepMs;
      const pending = Array.from(rafCallbacks.entries());
      rafCallbacks.clear();
      act(() => {
        for (const [, cb] of pending) {
          cb(nowMs);
        }
      });
    }
  }

  it("updates RPM needle rotation smoothly when telemetry RPM changes and parks on missing data", () => {
    const { rerender } = render(
      <TachometerGauge rpm={validSignal(850)} coolantTempC={validSignal(88)} sweepProgress={null} />,
    );
    const needle = screen.getByTestId("rpm-needle");
    const initialDeg = parseTransformDeg(needle);
    expect(initialDeg).toBeCloseTo(-102.21, 1);
    expect(needle.style.transformOrigin).toBe("0px 0px");

    rerender(
      <TachometerGauge rpm={validSignal(3500)} coolantTempC={validSignal(88)} sweepProgress={null} />,
    );
    // Mid-flight after a few frames: moves progressively without staying stuck
    flushFrames(6, 16);
    const midDeg = parseTransformDeg(needle);
    expect(midDeg).toBeGreaterThan(initialDeg + 15);
    expect(midDeg).toBeLessThan(0);

    // Converges to 3500 RPM (0 deg) and stops scheduling frames
    flushFrames(50, 16);
    expect(parseTransformDeg(needle)).toBeCloseTo(0, 1);
    expect(rafCallbacks.size).toBe(0);

    // Missing RPM returns needle to resting -135 deg with dimmed opacity
    rerender(
      <TachometerGauge rpm={missingSignal()} coolantTempC={validSignal(88)} sweepProgress={null} />,
    );
    flushFrames(60, 16);
    expect(parseTransformDeg(needle)).toBeCloseTo(-135, 1);
    expect(needle.getAttribute("opacity")).toBe("0.25");
  });

  it("updates Boost needle rotation smoothly across vacuum and positive boost values", () => {
    const { rerender } = render(
      <BoostFuelGauge
        boostPsi={validSignal(-6.4)}
        fuelLevelPct={validSignal(68)}
        rangeMiles={validSignal(360)}
        sweepProgress={null}
      />,
    );
    const needle = screen.getByTestId("boost-needle");
    const initialDeg = parseTransformDeg(needle);
    expect(initialDeg).toBeCloseTo(-102.6, 1);
    expect(needle.style.transformOrigin).toBe("0px 0px");

    rerender(
      <BoostFuelGauge
        boostPsi={validSignal(10)}
        fuelLevelPct={validSignal(68)}
        rangeMiles={validSignal(360)}
        sweepProgress={null}
      />,
    );
    flushFrames(6, 16);
    const midDeg = parseTransformDeg(needle);
    expect(midDeg).toBeGreaterThan(initialDeg + 20);
    expect(midDeg).toBeLessThan(45);

    // Converges to +10 PSI (+45 deg)
    flushFrames(55, 16);
    expect(parseTransformDeg(needle)).toBeCloseTo(45, 1);
    expect(rafCallbacks.size).toBe(0);

    // Missing boost parks at 0 PSI (-45 deg) with dimmed opacity
    rerender(
      <BoostFuelGauge
        boostPsi={missingSignal()}
        fuelLevelPct={validSignal(68)}
        rangeMiles={validSignal(360)}
        sweepProgress={null}
      />,
    );
    flushFrames(60, 16);
    expect(parseTransformDeg(needle)).toBeCloseTo(-45, 1);
    expect(needle.getAttribute("opacity")).toBe("0.25");
  });

  it("rotates both RPM and Boost needles during offline synthetic recorded playback", () => {
    window.history.replaceState({}, "", "/?source=recorded");
    render(
      <TelemetryProvider>
        <RecordedGaugeHarness />
      </TelemetryProvider>,
    );

    // Frame 0 of synthetic-focus-city-commute: rpm=850 (-102.21 deg), boostPsi=-6.4 (-102.6 deg)
    flushFrames(60, 16);
    const rpmNeedle = screen.getByTestId("rpm-needle");
    const boostNeedle = screen.getByTestId("boost-needle");
    const frame0RpmDeg = parseTransformDeg(rpmNeedle);
    const frame0BoostDeg = parseTransformDeg(boostNeedle);
    expect(frame0RpmDeg).toBeCloseTo(-102.21, 1);
    expect(frame0BoostDeg).toBeCloseTo(-102.6, 1);

    // Advance 1s to Frame 1: rpm=2120 (-53.23 deg), boostPsi=+3.8 (-10.8 deg)
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    flushFrames(60, 16);
    const frame1RpmDeg = parseTransformDeg(rpmNeedle);
    const frame1BoostDeg = parseTransformDeg(boostNeedle);
    expect(frame1RpmDeg).toBeCloseTo(-53.23, 1);
    expect(frame1BoostDeg).toBeCloseTo(-10.8, 1);
    expect(frame1RpmDeg).toBeGreaterThan(frame0RpmDeg + 40);
    expect(frame1BoostDeg).toBeGreaterThan(frame0BoostDeg + 80);

    // Advance another 1s to Frame 2: rpm=2340 (-44.74 deg), boostPsi=+6.2 (+10.8 deg)
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    flushFrames(60, 16);
    expect(parseTransformDeg(rpmNeedle)).toBeCloseTo(-44.74, 1);
    expect(parseTransformDeg(boostNeedle)).toBeCloseTo(10.8, 1);
  });
});