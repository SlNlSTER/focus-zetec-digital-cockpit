import { createElement } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CanMappingDiagnostics } from "@/components/cluster/CanMappingDiagnostics";
import {
  filterCanEntries,
  localReplayNavigationAllowed,
  mappingCategoryLabel,
  mappingDiagnosticCategory,
  mappingRuntimeStatus,
  navigationTripIndex,
  parseCanDiagnostics,
  summarizeCanDiagnostics,
  type CanDiagnostics,
} from "@/telemetry/can-diagnostics";
import { createEmptyProcessedTelemetry, processTelemetryFrame, refreshTelemetryStaleness } from "@/telemetry/validator";
import type { RawTelemetryFrame } from "@/telemetry/types";
const diagnostics: CanDiagnostics = {
  format:"dcv2-can-mapping",version:1,files:["can0_hs.json","can1_ms.json"],definitionCount:2,
  entries:[
    {key:"can0.broadcastSignals.rpm",network:"can0",name:"rpm",target:"rpm",unit:"rpm",definitionStatus:"software_verified",validity:"valid",value:1000,timestamp:50000,reason:"Software vectors only"},
    {key:"can1.broadcastSignals.headlampSwitch",network:"can1",name:"headlampSwitch",target:"",unit:"enum",definitionStatus:"unverified",validity:"missing",value:null,timestamp:null,reason:"Conflicting bit comments"},
  ],malformedRecords:0,conflicts:0,elapsedMs:0,durationMs:86000,rate:1,finished:false,
  events:[{id:"0:1",action:"up",timestamp:50000}],
};
function frame(extra: RawTelemetryFrame = {}): RawTelemetryFrame {
  return { timestamp:50000,sequence:1,dataOrigin:"recorded",providerId:"recorded:can-replay:synthetic",rpm:1000,
    signalTimestamps:{rpm:50000},canDiagnostics:diagnostics,...extra };
}
function process(raw=frame()) { return processTelemetryFrame(raw,createEmptyProcessedTelemetry("websocket","connected",50000),50000,"websocket","connected"); }
describe("Offline CAN telemetry compatibility", () => {
  it("accepts optional recorded diagnostics without inventing unavailable measurements", () => {
    const p=process();
    expect(p.rpm.value).toBe(1000);
    expect(p.canDiagnostics?.definitionCount).toBe(2);
    expect(p.warnings.abs).toBeNull();
    expect(p.warningSignals.abs.status).toBe("missing");
    expect(p.boostPsi.value).toBeNull();
    expect(p.headlightStatus.value).toBeNull();
    expect(p.dataOrigin).toBe("recorded");
    expect(p.missingCount).toBe(process(frame({canDiagnostics:null})).missingCount);
  });
  it("keeps sparse RPM stale after 1500ms despite new envelope/diagnostics timestamps", () => {
    const initial=process();
    const next=processTelemetryFrame(frame({timestamp:52000,sequence:2,canDiagnostics:null}),initial,52000,"websocket","connected");
    expect(next.rpm.updatedAt).toBe(50000);
    expect(next.rpm.status).toBe("stale");
    expect(next.rpm.value).toBeNull();
    expect(next.canDiagnostics?.events).toEqual([]);
    const rpmEntry = diagnostics.entries[0];
    if (!rpmEntry) throw new Error("Missing test RPM definition");
    expect(mappingRuntimeStatus(rpmEntry, next)).toBe("stale");
    expect(filterCanEntries(diagnostics.entries,"rpm","stale",next)).toHaveLength(1);
    expect(refreshTelemetryStaleness(next,54000,"disconnected").dataOrigin).toBe("recorded");
  });
  it("drops malformed metadata without rejecting good measurements and clears it on provider change", () => {
    const bad=process(frame({canDiagnostics:{...diagnostics,entries:new Array(257).fill(diagnostics.entries[0])}}));
    expect(bad.rpm.value).toBe(1000);
    expect(bad.rejectedFrameCount).toBe(0);
    expect(bad.canDiagnostics).toBeNull();
    const switched=processTelemetryFrame(frame({sequence:2,providerId:"simulated",dataOrigin:"simulated",canDiagnostics:null}),process(),50000,"websocket","connected");
    expect(switched.canDiagnostics).toBeNull();
  });
  it("rejects unverified values, future timestamps and unrecognised navigation commands", () => {
    expect(parseCanDiagnostics({...diagnostics,entries:diagnostics.entries.map(e=>e.name==="headlampSwitch"?{...e,value:1}:e)},50000)).toBeNull();
    expect(parseCanDiagnostics({...diagnostics,events:[{id:"x",action:"transmit",timestamp:50000}]},50000)).toBeNull();
    expect(parseCanDiagnostics({...diagnostics,events:[{id:"x",action:"up",timestamp:50001}]},50000)).toBeNull();
  });
  it("filters mapping records by name, network, target and validation status", () => {
    expect(filterCanEntries(diagnostics.entries,"can0","software_verified").map(e=>e.name)).toEqual(["rpm"]);
    expect(filterCanEntries(diagnostics.entries,"headlamp","missing").map(e=>e.name)).toEqual(["headlampSwitch"]);
    expect(filterCanEntries(diagnostics.entries,"rpm","unverified")).toEqual([]);
  });
  it("allows prerecorded navigation only with explicit opt-in and a local recorded CAN provider", () => {
    const args=["recorded:can-replay:synthetic","recorded","ws://127.0.0.1:8765/ws/telemetry"] as const;
    expect(localReplayNavigationAllowed(true,...args)).toBe(true);
    expect(localReplayNavigationAllowed(false,...args)).toBe(false);
    expect(localReplayNavigationAllowed(true,args[0],"vehicle",args[2])).toBe(false);
    expect(localReplayNavigationAllowed(true,args[0],"recorded","ws://remote.invalid/telemetry")).toBe(false);
  });
  it("directional offline actions navigate only the four existing trip views", () => {
    expect(navigationTripIndex(0,"up",4)).toBe(3);
    expect(navigationTripIndex(3,"right",4)).toBe(0);
    expect(navigationTripIndex(1,"ok",4)).toBe(2);
  });
  it("distinguishes unverified mappings from supported mappings absent from a recording", () => {
    const mixed: CanDiagnostics = {
      ...diagnostics,
      definitionCount: 4,
      entries: [
        ...diagnostics.entries,
        {
          key: "can1.polledSignals.fuelPercentSmoothed",
          network: "can1",
          name: "fuelPercentSmoothed",
          target: "fuelLevelPct",
          unit: "%",
          definitionStatus: "software_verified",
          validity: "missing",
          value: null,
          timestamp: null,
          reason: "Comment-backed offline interpretation; Zetec not verified",
        },
        {
          key: "can0.broadcastSignals.boost_pressure",
          network: "can0",
          name: "boost_pressure",
          target: "",
          unit: "psi",
          definitionStatus: "unsupported",
          validity: "missing",
          value: null,
          timestamp: null,
          reason: "Excluded performance / ST-RS feature",
        },
      ],
    };
    const telemetry = process(frame({ canDiagnostics: mixed }));
    const summary = summarizeCanDiagnostics(mixed.entries, telemetry);
    expect(summary).toEqual({
      active: 1,
      absentSupported: 1,
      stale: 0,
      invalid: 0,
      unverified: 1,
      unsupported: 1,
      disabled: 0,
    });
    expect(mappingDiagnosticCategory(mixed.entries[2]!, telemetry)).toBe("absent_supported");
    expect(mappingCategoryLabel("absent_supported")).toBe("Supported · absent from recording");
    expect(mappingDiagnosticCategory(mixed.entries[1]!, telemetry)).toBe("unverified");
    expect(mappingCategoryLabel("unverified")).toBe("Unverified · not decoded");
    expect(filterCanEntries(mixed.entries, "", "absent_supported", telemetry).map(e => e.name)).toEqual(["fuelPercentSmoothed"]);
    expect(filterCanEntries(mixed.entries, "", "unverified", telemetry).map(e => e.name)).toEqual(["headlampSwitch"]);
    expect(filterCanEntries(mixed.entries, "", "excluded_policy", telemetry).map(e => e.name)).toEqual(["headlampSwitch", "boost_pressure"]);

    render(createElement(CanMappingDiagnostics, { telemetry }));
    expect(screen.getByText(/1 active · 1 supported \(absent from recording\)/i)).toBeInTheDocument();
    expect(screen.getByText(/1 unverified · 1 unsupported · 0 disabled/i)).toBeInTheDocument();
    expect(screen.getByText(/Supported · absent from recording · ts:/i)).toBeInTheDocument();
    expect(screen.getByText(/Unverified · not decoded · ts:/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Filter CAN mappings"), { target: { value: "absent_supported" } });
    expect(screen.getByText("1 matching definitions")).toBeInTheDocument();
    expect(screen.getByText("fuelPercentSmoothed")).toBeInTheDocument();
    expect(screen.queryByText("headlampSwitch")).not.toBeInTheDocument();
  });
});
