import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TelemetryProvider } from "@/telemetry/provider";
import { InstrumentCluster } from "@/components/cluster/InstrumentCluster";
import { FakeWebSocket, latestSocket } from "./fake-websocket";
import type { TripMode } from "@/telemetry/types";
vi.mock("@/components/cluster/CenterMfd", () => ({CenterMfd:({tripMode}:{tripMode:TripMode})=><output data-testid="trip-mode">{tripMode}</output>}));
vi.mock("@/components/cluster/TachometerGauge", () => ({TachometerGauge:()=>null}));
vi.mock("@/components/cluster/SpeedometerGauge", () => ({SpeedometerGauge:()=>null}));
vi.mock("@/components/cluster/StartupOverlay", () => ({StartupOverlay:()=>null}));
const diagnostic={format:"dcv2-can-mapping",version:1,files:["can1_ms.json"],definitionCount:0,entries:[],malformedRecords:0,conflicts:0,elapsedMs:0,durationMs:1000,rate:1,finished:false,events:[]};
function send(sequence:number, events: unknown[] = []) {
  latestSocket().receive(JSON.stringify({timestamp:Date.now(),sequence,dataOrigin:"recorded",providerId:"recorded:can-replay:test",canDiagnostics:{...diagnostic,events}}));
}
describe("Isolated offline UI event navigation",()=>{
  beforeEach(()=>{
    vi.useFakeTimers();vi.setSystemTime(50000);
    vi.stubGlobal("requestAnimationFrame",()=>1);vi.stubGlobal("cancelAnimationFrame",()=>{});
    vi.stubGlobal("WebSocket",FakeWebSocket);FakeWebSocket.instances=[];
    window.localStorage.clear();window.history.replaceState({},"","/?source=websocket&ws=ws%3A%2F%2F127.0.0.1%3A8765%2Fws%2Ftelemetry");
  });
  afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals();window.history.replaceState({},"","/");});
  it("requires opt-in, ignores repeated recorded events, and keeps keyboard navigation separate",()=>{
    render(<TelemetryProvider><InstrumentCluster /></TelemetryProvider>);
    act(()=>{latestSocket().open();send(1,[{id:"before-opt-in",action:"up",timestamp:50000}]);});
    expect(screen.getByTestId("trip-mode")).toHaveTextContent("tripA");
    fireEvent.click(screen.getByRole("button",{name:"Open Bench Testing Console"}));
    fireEvent.click(screen.getByRole("button",{name:"Inspector"}));
    fireEvent.click(screen.getByRole("checkbox",{name:"Enable prerecorded UI navigation"}));
    act(()=>send(2,[{id:"next",action:"up",timestamp:50000}]));
    expect(screen.getByTestId("trip-mode")).toHaveTextContent("odometer");
    act(()=>send(3,[{id:"next",action:"up",timestamp:50000}]));
    act(()=>vi.advanceTimersByTime(250));
    expect(screen.getByTestId("trip-mode")).toHaveTextContent("odometer");
    fireEvent.keyDown(window,{key:"ArrowRight"});
    expect(screen.getByTestId("trip-mode")).toHaveTextContent("tripA");
    const search=screen.getByRole("textbox",{name:"Search CAN mappings"});
    fireEvent.keyDown(search,{key:"ArrowRight"});
    expect(screen.getByTestId("trip-mode")).toHaveTextContent("tripA");
  });
});
