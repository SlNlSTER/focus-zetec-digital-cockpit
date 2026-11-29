import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InstrumentCluster } from "@/components/cluster/InstrumentCluster";
import { SpeedometerGauge } from "@/components/cluster/SpeedometerGauge";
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
      <SpeedometerGauge
        speedMph={telemetry.speedMph}
        fuelLevelPct={telemetry.fuelLevelPct}
        rangeMiles={telemetry.rangeMiles}
        sweepProgress={null}
      />
    </div>
  );
}

function ClusterBoostExclusionHarness() {
  const { telemetry, setBenchTesting, setFaultInjections } = useTelemetry();
  return (
    <>
      <InstrumentCluster />
      <span data-testid="raw-boost-status">{telemetry.boostPsi.status}</span>
      <span data-testid="raw-gear-status">{telemetry.gear.status}</span>
      <span data-testid="raw-fault-count">{telemetry.faultCount}</span>
      <span data-testid="raw-stale-count">{telemetry.staleCount}</span>
      <span data-testid="raw-missing-count">{telemetry.missingCount}</span>
      {(["missing", "stale", "invalid"] as const).map((status) => (
        <div key={status}>
          <button
            type="button"
            onClick={() => {
              setBenchTesting(true);
              setFaultInjections({ gear: status, boostPsi: status });
            }}
          >
            Inject Hidden {status}
          </button>
          <button
            type="button"
            onClick={() => {
              setBenchTesting(true);
              setFaultInjections({ gear: status, boostPsi: status, rpm: status });
            }}
          >
            Inject Hidden And Rpm {status}
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => {
          setBenchTesting(true);
          setFaultInjections({ boostPsi: "missing" });
        }}
      >
        Inject Boost Missing
      </button>
      <button
        type="button"
        onClick={() => {
          setBenchTesting(true);
          setFaultInjections({ boostPsi: "missing", rpm: "missing" });
        }}
      >
        Inject Boost And Rpm Missing
      </button>
    </>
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
    nowMs = performance.now();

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
      nowMs = Math.max(nowMs, performance.now()) + stepMs;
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

  it("updates Speedometer needle rotation smoothly across MPH values and parks on missing data", () => {
    const { rerender } = render(
      <SpeedometerGauge
        speedMph={validSignal(0)}
        fuelLevelPct={validSignal(68)}
        rangeMiles={validSignal(360)}
        sweepProgress={null}
      />,
    );
    const needle = screen.getByTestId("speed-needle");
    const initialDeg = parseTransformDeg(needle);
    expect(initialDeg).toBeCloseTo(-135, 1);
    expect(needle.style.transformOrigin).toBe("0px 0px");

    rerender(
      <SpeedometerGauge
        speedMph={validSignal(80)}
        fuelLevelPct={validSignal(68)}
        rangeMiles={validSignal(360)}
        sweepProgress={null}
      />,
    );
    flushFrames(6, 16);
    const midDeg = parseTransformDeg(needle);
    expect(midDeg).toBeGreaterThan(initialDeg + 20);
    expect(midDeg).toBeLessThan(0);

    // Converges to 80 MPH (0 deg, mid-scale of 0-160 MPH)
    flushFrames(55, 16);
    expect(parseTransformDeg(needle)).toBeCloseTo(0, 1);
    expect(rafCallbacks.size).toBe(0);

    // Missing speed parks at 0 MPH (-135 deg) with dimmed opacity
    rerender(
      <SpeedometerGauge
        speedMph={missingSignal()}
        fuelLevelPct={validSignal(68)}
        rangeMiles={validSignal(360)}
        sweepProgress={null}
      />,
    );
    flushFrames(60, 16);
    expect(parseTransformDeg(needle)).toBeCloseTo(-135, 1);
    expect(needle.getAttribute("opacity")).toBe("0.25");
  });

  it("rotates both RPM and Speedometer needles during offline synthetic recorded playback", () => {
    window.history.replaceState({}, "", "/?source=recorded");
    render(
      <TelemetryProvider>
        <RecordedGaugeHarness />
      </TelemetryProvider>,
    );

    // Frame 0 of synthetic-focus-city-commute: rpm=850 (-102.21 deg), speedMph=0 (-135 deg)
    flushFrames(60, 16);
    const rpmNeedle = screen.getByTestId("rpm-needle");
    const speedNeedle = screen.getByTestId("speed-needle");
    const frame0RpmDeg = parseTransformDeg(rpmNeedle);
    const frame0SpeedDeg = parseTransformDeg(speedNeedle);
    expect(frame0RpmDeg).toBeCloseTo(-102.21, 1);
    expect(frame0SpeedDeg).toBeCloseTo(-135, 1);

    // Advance 1s to Frame 1: rpm=2120 (-53.23 deg), speedMph=18.4 (-103.95 deg)
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    flushFrames(60, 16);
    const frame1RpmDeg = parseTransformDeg(rpmNeedle);
    const frame1SpeedDeg = parseTransformDeg(speedNeedle);
    expect(frame1RpmDeg).toBeCloseTo(-53.23, 1);
    expect(frame1SpeedDeg).toBeCloseTo(-103.95, 1);
    expect(frame1RpmDeg).toBeGreaterThan(frame0RpmDeg + 40);
    expect(frame1SpeedDeg).toBeGreaterThan(frame0SpeedDeg + 20);

    // Advance another 1s to Frame 2: rpm=2340 (-44.74 deg), speedMph=31.2 (-82.35 deg)
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    flushFrames(60, 16);
    expect(parseTransformDeg(rpmNeedle)).toBeCloseTo(-44.74, 1);
    expect(parseTransformDeg(speedNeedle)).toBeCloseTo(-82.35, 1);
  });

  it.each([
    ["missing", "raw-missing-count", "MISSING SIGNAL (1)"],
    ["stale", "raw-stale-count", "STALE DATA (1)"],
    ["invalid", "raw-fault-count", "SIGNAL FAULT (1)"],
  ] as const)("excludes hidden gear and boost from %s counts while retaining raw telemetry", (status, countId, summary) => {
    render(
      <TelemetryProvider>
        <ClusterBoostExclusionHarness />
      </TelemetryProvider>,
    );

    const updateTelemetry = () => {
      for (let i = 0; i < 4; i += 1) {
        vi.setSystemTime(Date.now() + 16);
        flushFrames(1, 16);
      }
    };

    fireEvent.click(screen.getByText(`Inject Hidden ${status}`));
    updateTelemetry();
    expect(screen.getByTestId("raw-gear-status")).toHaveTextContent(status);
    expect(screen.getByTestId("raw-boost-status")).toHaveTextContent(status);
    expect(screen.getByTestId(countId)).toHaveTextContent("2");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText(`Inject Hidden And Rpm ${status}`));
    updateTelemetry();
    expect(screen.getByTestId(countId)).toHaveTextContent("3");
    expect(screen.getByRole("status")).toHaveTextContent(summary);
  });

  it("omits boost from the main cluster interface and missing-signal count while retaining boost telemetry", () => {
    render(
      <TelemetryProvider>
        <ClusterBoostExclusionHarness />
      </TelemetryProvider>,
    );

    // Main dual-dial cluster renders tachometer + speedometer, never the removed boost gauge
    expect(screen.getByLabelText("Tachometer")).toBeInTheDocument();
    expect(screen.getByLabelText("Speedometer and Fuel Gauge")).toBeInTheDocument();
    expect(screen.queryByLabelText("Turbo Boost and Fuel Gauge")).not.toBeInTheDocument();
    expect(screen.queryByTestId("boost-needle")).not.toBeInTheDocument();

    // Missing boost alone is retained in telemetry, but excluded from main cluster missing-signal count
    fireEvent.click(screen.getByText("Inject Boost Missing"));
    for (let i = 0; i < 4; i += 1) {
      vi.setSystemTime(Date.now() + 16);
      flushFrames(1, 16);
    }
    expect(screen.getByTestId("raw-boost-status")).toHaveTextContent("missing");
    expect(screen.getByTestId("raw-missing-count")).toHaveTextContent("1");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    // When RPM is also missing, raw missingCount is 2, but main cluster displays MISSING SIGNAL (1)
    fireEvent.click(screen.getByText("Inject Boost And Rpm Missing"));
    for (let i = 0; i < 4; i += 1) {
      vi.setSystemTime(Date.now() + 16);
      flushFrames(1, 16);
    }
    expect(screen.getByTestId("raw-missing-count")).toHaveTextContent("2");
    expect(screen.getByRole("status")).toHaveTextContent("MISSING SIGNAL (1)");

    expect(screen.queryByText(/MISSING SIGNAL \(2\)/)).not.toBeInTheDocument();
  });
});