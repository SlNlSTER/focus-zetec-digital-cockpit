import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InstrumentCluster } from "@/components/cluster/InstrumentCluster";
import { TelemetryProvider, useTelemetry } from "@/telemetry/provider";
import { FakeWebSocket, latestSocket } from "./fake-websocket";

function SessionHarness() {
  const { telemetry } = useTelemetry();
  return <>
    <InstrumentCluster />
    <output data-testid="origin">{telemetry.dataOrigin}</output>
    <output data-testid="rpm-validity">{telemetry.rpm.status}</output>
    <output data-testid="speed-validity">{telemetry.speedMph.status}</output>
    <output data-testid="speed-value">{telemetry.speedMph.value ?? "null"}</output>
  </>;
}

describe("Offline telemetry startup and recovery", () => {
  let callbacks: Map<number, FrameRequestCallback>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(50000);
    callbacks = new Map();
    let id = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { callbacks.set(++id, cb); return id; });
    vi.stubGlobal("cancelAnimationFrame", (key: number) => callbacks.delete(key));
    vi.stubGlobal("WebSocket", FakeWebSocket);
    FakeWebSocket.instances = [];
    window.localStorage.clear();
    window.history.replaceState({}, "", "/?source=websocket&ws=ws%3A%2F%2F127.0.0.1%3A8765%2Fws%2Ftelemetry");
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.history.replaceState({}, "", "/");
  });

  it("waits beyond the animation for an accepted frame, then leaves stale/missing recorded data visible through reconnection", () => {
    render(<TelemetryProvider><SessionHarness /></TelemetryProvider>);
    act(() => {
      vi.advanceTimersByTime(3000);
      const pending = [...callbacks.values()];
      callbacks.clear();
      pending.forEach((cb) => cb(performance.now() + 3000));
    });
    expect(screen.getByRole("status", { name: "Telemetry startup" })).toBeInTheDocument();
    const first = latestSocket();
    act(() => first.open());
    expect(screen.getByRole("status", { name: "Telemetry startup" })).toBeInTheDocument();
    act(() => first.receive("not JSON"));
    expect(screen.getByRole("status", { name: "Telemetry startup" })).toBeInTheDocument();
    act(() => first.receive(JSON.stringify({ timestamp: Date.now(), sequence: 20, dataOrigin: "recorded", speedMph: 40 })));
    expect(screen.queryByRole("status", { name: "Telemetry startup" })).not.toBeInTheDocument();
    expect(screen.getByTestId("origin")).toHaveTextContent("recorded");
    expect(screen.getByTestId("rpm-validity")).toHaveTextContent("missing");
    expect(screen.getByTestId("speed-value")).toHaveTextContent("40");

    act(() => first.crash());
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.queryByRole("status", { name: "Telemetry startup" })).not.toBeInTheDocument();
    expect(screen.getByTestId("speed-validity")).toHaveTextContent("stale");
    expect(screen.getByTestId("rpm-validity")).toHaveTextContent("missing");
    expect(screen.getByTestId("speed-value")).toHaveTextContent("null");
    expect(screen.getByTestId("origin")).toHaveTextContent("recorded");
    const next = latestSocket();
    expect(next).not.toBe(first);
    act(() => {
      next.open();
      next.receive(JSON.stringify({ timestamp: Date.now(), sequence: 1, dataOrigin: "recorded", speedMph: 12 }));
    });
    expect(screen.getByTestId("speed-validity")).toHaveTextContent("valid");
    expect(screen.getByTestId("speed-value")).toHaveTextContent("12");
    expect(screen.getByTestId("origin")).toHaveTextContent("recorded");
  });
});