import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RecordingPanel } from "@/components/cluster/RecordingPanel";
import { TelemetryProvider, useTelemetry } from "@/telemetry/provider";
import {
  advancePlaybackClock,
  buildRecordingTimeline,
  findFrameIndexAtElapsed,
  formatPlaybackTime,
} from "@/telemetry/recording-playback";

function buildSyntheticForscan86sCsv(frameCount = 2872, intervalMs = 30): string {
  const lines = ["time(ms);RPM(1/min);BOOST(psi);MAP(kPa)"];
  for (let i = 0; i < frameCount; i += 1) {
    const tMs = i * intervalMs;
    const rpm = 850 + Math.round(2500 * Math.abs(Math.sin(i / 60)));
    const boost = (-5 + 14 * Math.abs(Math.sin(i / 80))).toFixed(1);
    const mapCell = i % 10 === 0 ? "" : "120.5";
    lines.push(`${tMs};${rpm};${boost};${mapCell}`);
  }
  return lines.join("\n");
}

describe("Monotonic recorded playback scheduler", () => {
  it("plays a 2872-frame (~86s, 30ms) relative_ms recording in ~86s at 1x, ~43s at 2x, and ~172s at 0.5x", () => {
    const frameCount = 2872;
    const intervalMs = 30;
    const rows = Array.from({ length: frameCount }, (_, i) => ({
      "time(ms)": String(i * intervalMs),
      "RPM(1/min)": String(850 + (i % 2000)),
    }));
    const timeline = buildRecordingTimeline(rows, "time(ms)", "relative_ms");

    // 2871 * 30ms = 86,130ms (~86.13s)
    expect(timeline.hasSourceTimestamps).toBe(true);
    expect(timeline.durationMs).toBe(86130);

    const simulateToFinish = (rate: number) => {
      let elapsedMs = 0;
      let wallMs = 0;
      let frameIndex = 0;
      let finished = false;
      const stepWallMs = 16; // ~60 FPS rAF
      while (!finished && wallMs < 300_000) {
        wallMs += stepWallMs;
        const res = advancePlaybackClock(timeline, elapsedMs, stepWallMs, rate, false);
        elapsedMs = res.elapsedMs;
        frameIndex = res.frameIndex;
        finished = res.finished;
      }
      return { wallMs, frameIndex, finished };
    };

    const at1x = simulateToFinish(1);
    expect(at1x.finished).toBe(true);
    expect(at1x.frameIndex).toBe(frameCount - 1);
    expect(at1x.wallMs).toBeGreaterThanOrEqual(86_000);
    expect(at1x.wallMs).toBeLessThanOrEqual(86_300);

    const at2x = simulateToFinish(2);
    expect(at2x.finished).toBe(true);
    expect(at2x.frameIndex).toBe(frameCount - 1);
    expect(at2x.wallMs).toBeGreaterThanOrEqual(43_000);
    expect(at2x.wallMs).toBeLessThanOrEqual(43_200);

    const at05x = simulateToFinish(0.5);
    expect(at05x.finished).toBe(true);
    expect(at05x.frameIndex).toBe(frameCount - 1);
    expect(at05x.wallMs).toBeGreaterThanOrEqual(172_200);
    expect(at05x.wallMs).toBeLessThanOrEqual(172_500);
  });

  it("handles duplicate timestamps and irregular intervals monotonically", () => {
    const rows = [
      { "time(ms)": "0" },
      { "time(ms)": "0" },
      { "time(ms)": "30" },
      { "time(ms)": "30" },
      { "time(ms)": "30" },
      { "time(ms)": "450" },
      { "time(ms)": "420" }, // out-of-order glitch clamped monotonically
      { "time(ms)": "1200" },
    ];
    const timeline = buildRecordingTimeline(rows, "time(ms)", "relative_ms");
    expect(timeline.offsets).toEqual([0, 0, 30, 30, 30, 450, 450, 1200]);
    expect(timeline.durationMs).toBe(1200);

    // Duplicate timestamps jump directly to the latest row at that timestamp
    expect(findFrameIndexAtElapsed(timeline.offsets, 0)).toBe(1);
    expect(findFrameIndexAtElapsed(timeline.offsets, 30)).toBe(4);
    expect(findFrameIndexAtElapsed(timeline.offsets, 200)).toBe(4);
    expect(findFrameIndexAtElapsed(timeline.offsets, 450)).toBe(6);
    expect(findFrameIndexAtElapsed(timeline.offsets, 1200)).toBe(7);
  });

  it("formats elapsed and total playback times as mm:ss.t", () => {
    expect(formatPlaybackTime(0)).toBe("00:00.0");
    expect(formatPlaybackTime(43_065)).toBe("00:43.0");
    expect(formatPlaybackTime(86_130)).toBe("01:26.1");
  });
});

describe("TelemetryProvider & RecordingPanel monotonic playback integration", () => {
  let rafCallbacks: Map<number, FrameRequestCallback>;
  let nextRafId: number;
  let nowPerfMs: number;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    rafCallbacks = new Map();
    nextRafId = 1;
    nowPerfMs = 1000;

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
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
    window.history.replaceState({}, "", "/");
    window.localStorage.clear();
  });

  function stepRaf(dtMs: number) {
    nowPerfMs += dtMs;
    vi.setSystemTime(Date.now() + dtMs);
    const pending = Array.from(rafCallbacks.entries());
    rafCallbacks.clear();
    act(() => {
      for (const [, cb] of pending) {
        cb(nowPerfMs);
      }
    });
  }

  it("completes an 86-second FORScan CSV in ~86s at 1x and ~43s at 2x, shows timing UI, and preserves missing values & recorded origin", async () => {
    const csv = buildSyntheticForscan86sCsv(2872, 30);
    let renderCount = 0;

    function Harness() {
      const { telemetry, recordingFrameIndex, recordingElapsedMs, recordingDurationMs } =
        useTelemetry();
      renderCount += 1;
      return (
        <>
          <div data-testid="origin">{telemetry.dataOrigin}</div>
          <div data-testid="frame-idx">{recordingFrameIndex}</div>
          <div data-testid="elapsed-ms">{Math.round(recordingElapsedMs)}</div>
          <div data-testid="duration-ms">{Math.round(recordingDurationMs)}</div>
          <div data-testid="map-status">{telemetry.intakeMapKpa.status}</div>
          <RecordingPanel />
        </>
      );
    }

    render(
      <TelemetryProvider>
        <Harness />
      </TelemetryProvider>,
    );

    const fileInput = screen.getByLabelText("Import CSV or JSON Recording");
    const file = new File([csv], "forscan-86s.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => csv });

    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [file] } });
    });

    // Disable loop so we can measure exact completion time
    fireEvent.click(screen.getByLabelText("Loop playback"));

    expect(screen.getByTestId("origin")).toHaveTextContent("recorded");
    expect(screen.getByTestId("duration-ms")).toHaveTextContent("86130");
    expect(screen.getByTestId("map-status")).toHaveTextContent("missing");
    expect(screen.getByTestId("recording-timing")).toHaveTextContent("00:00.0 / 01:26.1");
    expect(screen.getByTestId("recording-timing")).toHaveTextContent("Rate: 1.0x");

    // Prime initial rAF timestamp
    stepRaf(0);

    // Advance 43 seconds at 1x -> should be around halfway (~frame 1433)
    for (let i = 0; i < 43; i += 1) {
      stepRaf(1000);
    }
    const midFrame = Number(screen.getByTestId("frame-idx").textContent);
    expect(midFrame).toBeGreaterThan(1400);
    expect(midFrame).toBeLessThan(1470);
    expect(screen.getByTestId("recording-timing")).toHaveTextContent("00:43.0 / 01:26.1");

    // Advance another 44 seconds (total 87s >= 86.13s) -> reaches final frame 2871 and pauses
    for (let i = 0; i < 44; i += 1) {
      stepRaf(1000);
    }
    expect(screen.getByTestId("frame-idx")).toHaveTextContent("2871");
    expect(screen.getByTestId("recording-timing")).toHaveTextContent("01:26.1 / 01:26.1");
    expect(screen.getByTestId("recording-timing")).toHaveTextContent("0.0x (Paused)");

    // Restart at 2x speed -> completes in ~43 seconds
    fireEvent.click(screen.getByRole("button", { name: "2x" }));
    fireEvent.click(screen.getByRole("button", { name: "Restart Recording" }));
    fireEvent.click(screen.getByRole("button", { name: /Play/i }));
    expect(screen.getByTestId("recording-timing")).toHaveTextContent("Rate: 2.0x");

    stepRaf(0);
    for (let i = 0; i < 42; i += 1) {
      stepRaf(1000);
    }
    expect(Number(screen.getByTestId("frame-idx").textContent)).toBeLessThan(2871);

    // At 44s wall time at 2x (= 88s recording time >= 86.13s) -> completed
    stepRaf(2000);
    expect(screen.getByTestId("frame-idx")).toHaveTextContent("2871");
    expect(screen.getByTestId("origin")).toHaveTextContent("recorded");

    // Confirm no re-renders occur when rAF ticks with 0ms delta while paused
    const rendersBeforeIdle = renderCount;
    stepRaf(50);
    stepRaf(50);
    expect(renderCount).toBe(rendersBeforeIdle);
  });
});