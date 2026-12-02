import { describe, expect, it } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { CenterMfd } from "@/components/cluster/CenterMfd";
import { createEmptyProcessedTelemetry } from "@/telemetry/validator";
import { OfflineTripTracker } from "@/telemetry/trip-calculator";

const now = 1_760_000_000_000;
function display(mode: "tripA" | "tripB", miles: number | null, seconds: number | null, average: number | null) {
  const t = createEmptyProcessedTelemetry("websocket", "connected", now);
  const tracker = new OfflineTripTracker();
  tracker.syncBackendCalculated(miles, seconds, now);
  render(<CenterMfd speedMph={t.speedMph} outsideTempC={t.outsideTempC}
    ignitionStatus={t.ignitionStatus} headlightStatus={t.headlightStatus}
    cruiseControlStatus={t.cruiseControlStatus} autoStartStopStatus={t.autoStartStopStatus}
    doors={t.doors} messages={[]} trip={{...t.trip, tripAMiles:miles, tripBMiles:miles, driveTimeSec:seconds, avgSpeedMph:average}}
    tripCounters={tracker.getCounters()} tripMode={mode} onCycleTripMode={()=>{}}
    theme="normal" dataOrigin="recorded" sweepProgress={null}/>);
}
describe("Offline trip display", () => {
  it.each([[0,"00:00:00"],[20,"00:00:20"],[45,"00:00:45"],[65,"00:01:05"],[3661,"01:01:01"]] as const)("displays elapsed seconds at %i", (seconds, expected) => {
    display("tripA", 0, seconds, 0);
    expect(screen.getByText(expected)).toBeInTheDocument();
    cleanup();
  });
  it("preserves unavailable duration", () => {
    display("tripA", null, null, null);
    expect(screen.getByText("--:--:--")).toBeInTheDocument();
    cleanup();
  });
  it("displays backend-derived average speed", () => {
    display("tripB", 0.5, 60, 30);
    expect(screen.getByText("30 mph")).toBeInTheDocument();
    cleanup();
  });
  it("does not invent an unavailable average", () => {
    display("tripB", null, null, null);
    expect(screen.getByText("-- mph")).toBeInTheDocument();
    cleanup();
  });
});
