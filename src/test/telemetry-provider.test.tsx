import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { type ReactNode } from "react";
import { RecordingPanel } from "@/components/cluster/RecordingPanel";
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
  it("uses an explicit offline launch endpoint instead of saved preferences without persisting it", () => {
    const endpoint = "ws://127.0.0.1:8765/ws/telemetry?recording=focus-bench-synthetic.csv&rate=2&loop=true";
    window.localStorage.setItem("focus_cluster_ws_url", "ws://localhost:9999/old-session");
    window.localStorage.setItem("focus_cluster_source", "simulator");
    window.history.replaceState({}, "", `/?source=websocket&ws=${encodeURIComponent(endpoint)}`);
    const { result } = renderHook(useTelemetry, { wrapper });
    expect(result.current.source).toBe("websocket");
    expect(latestSocket().url).toBe(endpoint);
    expect(window.localStorage.getItem("focus_cluster_ws_url")).toBe("ws://localhost:9999/old-session");
    expect(result.current.telemetry.speedMph.value).toBeNull();
  });
  it("honors the local launch endpoint even when browser storage is unavailable", () => {
    const endpoint = "ws://127.0.0.1:8765/ws/telemetry";
    window.history.replaceState({}, "", `/?source=websocket&ws=${encodeURIComponent(endpoint)}`);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Storage denied"); });
    renderHook(useTelemetry, { wrapper });
    expect(latestSocket().url).toBe(endpoint);
  });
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

describe("FORScan CSV importer UI and playback", () => {
  const FORSCAN_CSV = [
    "time(ms);RPM(1/min);VSS(km/h);ECT(°C);MAP(kPa);CUSTOM_PID",
    "0;840;0.0;86.5;;42",
    "200;1620;24.0;87.0;112.5;43",
    "400;2280;48.0;87.5;134.0;44",
    "600;;56.0;NA;129.0;45",
    "800;2600;64.0;88.0;140.2;46",
    "1000;2750;70.0;88.5;144.0;47",
  ].join("\n");

  it("auto-maps recognised FORScan columns on import, shows review summary, and supports Auto Map Columns", async () => {
    function Harness() {
      const { telemetry } = useTelemetry();
      return (
        <>
          <div data-testid="origin">{telemetry.dataOrigin}</div>
          <div data-testid="rpm">{telemetry.rpm.value ?? "null"}</div>
          <div data-testid="rpm-status">{telemetry.rpm.status}</div>
          <div data-testid="map">{telemetry.intakeMapKpa.value ?? "null"}</div>
          <div data-testid="map-status">{telemetry.intakeMapKpa.status}</div>
          <div data-testid="gear-status">{telemetry.gear.status}</div>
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
    const file = new File([FORSCAN_CSV], "focus-forscan.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => FORSCAN_CSV });

    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [file] } });
    });

    // Auto-detected relative_ms timestamp format and time(ms) column
    expect(screen.getByLabelText("Timestamp Column")).toHaveValue("time(ms)");
    expect(screen.getByDisplayValue("relative_ms")).toBeInTheDocument();

    // Automatically generated mappings shown for review; unrecognised column listed
    expect(screen.getByTestId("auto-map-summary")).toHaveTextContent(
      /Auto-mapped 4 signal column\(s\) for review/i,
    );
    expect(screen.getByTestId("auto-map-summary")).toHaveTextContent(/CUSTOM_PID/);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Individually parsed column names appear in the Source column selector
    const sourceSelect = screen.getByLabelText("Source column");
    const optionTexts = within(sourceSelect)
      .getAllByRole("option")
      .map((opt) => opt.textContent);
    expect(optionTexts).toEqual([
      "time(ms)",
      "RPM(1/min)",
      "VSS(km/h)",
      "ECT(°C)",
      "MAP(kPa)",
      "CUSTOM_PID",
    ]);

    // Preview shows first 5 of 6 rows (header + 5 body rows), with missing cell rendered as "—"
    expect(screen.getByText(/Row Preview \(First 5 of 6\)/i)).toBeInTheDocument();
    const previewTable = screen.getByRole("table");
    const bodyRows = within(previewTable).getAllByRole("row").slice(1);
    expect(bodyRows).toHaveLength(5);
    expect(bodyRows[0]).toHaveTextContent("—");

    // Auto-mapped playback populates RPM from row 0, preserves missing MAP as null, leaves unavailable gear missing
    expect(screen.getByTestId("origin")).toHaveTextContent("recorded");
    expect(screen.getByTestId("rpm")).toHaveTextContent("840");
    expect(screen.getByTestId("map")).toHaveTextContent("null");
    expect(screen.getByTestId("map-status")).toHaveTextContent("missing");
    expect(screen.getByTestId("gear-status")).toHaveTextContent("missing");

    // Removing all rules triggers the clear missing-rules alert; Auto Map Columns restores them
    for (const target of ["rpm", "speedMph", "coolantTempC", "intakeMapKpa"]) {
      fireEvent.click(screen.getByRole("button", { name: `Remove mapping ${target}` }));
    }
    expect(screen.getByRole("alert")).toHaveTextContent(/No active signal mapping rules/i);

    fireEvent.click(screen.getByRole("button", { name: /Auto Map Columns/i }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByTestId("rpm")).toHaveTextContent("840");
  });

  it("shows no-active-rules error when importing a CSV with only unrecognised columns", async () => {
    const unknownCsv = "time(ms);FOO_1;BAR_2\n0;10;20\n200;11;21";
    render(
      <TelemetryProvider>
        <RecordingPanel />
      </TelemetryProvider>,
    );
    const fileInput = screen.getByLabelText("Import CSV or JSON Recording");
    const file = new File([unknownCsv], "unknown-log.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => unknownCsv });

    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [file] } });
    });

    expect(screen.getByRole("alert")).toHaveTextContent(/No active signal mapping rules/i);
    expect(screen.getByTestId("auto-map-summary")).toHaveTextContent(/FOO_1, BAR_2/);
  });
});
