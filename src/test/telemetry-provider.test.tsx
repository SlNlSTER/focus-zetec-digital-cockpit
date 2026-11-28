import { act, cleanup, renderHook } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { type ReactNode } from "react";
import { TelemetryProvider, useTelemetry } from "@/telemetry/provider";
import { FakeWebSocket, latestSocket } from "./fake-websocket";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(50000);
  window.localStorage.clear();
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn(() => 1),
  );
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const wrapper = ({ children }: { children: ReactNode }) => (
  <TelemetryProvider>{children}</TelemetryProvider>
);
describe("Bench isolation and external recovery", () => {
  it("honors explicit external startup even if browser storage is unavailable", () => {
    window.history.replaceState({}, "", "/?source=websocket");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("Storage denied");
    });
    const { result } = renderHook(useTelemetry, { wrapper });
    expect(result.current.source).toBe("websocket");
    expect(latestSocket().url).toBe("ws://localhost:8765/ws/telemetry");
    expect(result.current.telemetry.speedMph.value).toBeNull();
  });
  it("blocks all injection until dedicated bench mode is enabled", () => {
    const { result } = renderHook(useTelemetry, { wrapper });
    act(() => {
      result.current.setOverrides({ speedMph: 140 });
      result.current.setFaultInjections({ rpm: "invalid" });
      result.current.setWarningOverrides({ checkEngine: true });
      result.current.setFeedFrozen(true);
      result.current.setScenario("motorway");
      result.current.injectCustomFrame({ timestamp: 50000, sequence: 1, speedMph: 100 });
    });
    expect(result.current.overrides).toEqual({});
    expect(result.current.faultInjections).toEqual({});
    expect(result.current.warningOverrides).toEqual({});
    expect(result.current.feedFrozen).toBe(false);
    expect(result.current.scenario).toBe("city");
    expect(result.current.telemetry.speedMph.value).toBeNull();
    act(() => {
      result.current.setBenchTesting(true);
      result.current.setOverrides({ speedMph: 100 });
    });
    expect(result.current.overrides.speedMph).toBe(100);
  });
  it("clears overrides and blocks custom frames after switching to external source", () => {
    const { result } = renderHook(useTelemetry, { wrapper });
    act(() => {
      result.current.setBenchTesting(true);
      result.current.setOverrides({ rpm: 7000 });
      result.current.setFaultInjections({ rpm: "invalid" });
    });
    act(() => {
      result.current.setSource("websocket");
      result.current.setBenchTesting(true);
      result.current.setWarningOverrides({ abs: true });
      result.current.injectCustomFrame({ timestamp: 50000, sequence: 1, rpm: 7000 });
    });
    expect(result.current.benchTesting).toBe(false);
    expect(result.current.overrides).toEqual({});
    expect(result.current.warningOverrides).toEqual({});
    expect(result.current.faultInjections).toEqual({});
    expect(result.current.telemetry.rpm.value).toBeNull();
  });
  it("clears bench controls when bench mode is turned off", () => {
    const { result } = renderHook(useTelemetry, { wrapper });
    act(() => {
      result.current.setBenchTesting(true);
      result.current.setWarningOverrides({ abs: true });
      result.current.setFeedFrozen(true);
    });
    act(() => result.current.setBenchTesting(false));
    expect(result.current.warningOverrides).toEqual({});
    expect(result.current.feedFrozen).toBe(false);
  });
  it("preserves external source across reloads and recovers real samples after a crash", () => {
    window.localStorage.setItem("focus_cluster_source", "websocket");
    const { result } = renderHook(useTelemetry, { wrapper });
    const first = latestSocket();
    act(() => {
      first.open();
      first.receive(
        '{"timestamp":50000,"sequence":20,"dataOrigin":"vehicle","speedMph":62,"warnings":{"abs":false}}',
      );
    });
    expect(result.current.telemetry.speedMph.value).toBe(62);
    act(() => first.crash());
    act(() => vi.advanceTimersByTime(2000));
    expect(result.current.source).toBe("websocket");
    expect(result.current.telemetry.speedMph.value).toBeNull();
    expect(result.current.telemetry.warnings.abs).toBeNull();
    expect(result.current.telemetry.dataOrigin).toBe("vehicle");
    const next = latestSocket();
    act(() => {
      next.open();
      next.receive(
        '{"timestamp":52000,"sequence":1,"dataOrigin":"vehicle","speedMph":20,"warnings":{"abs":false}}',
      );
    });
    expect(result.current.telemetry.speedMph.value).toBe(20);
    expect(result.current.telemetry.lastSequence).toBe(1);
    expect(result.current.telemetry.warnings.abs).toBe(false);
  });
});
