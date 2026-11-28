import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TelemetryWebSocketClient } from "@/telemetry/websocket-client";
import { FakeWebSocket, latestSocket } from "./fake-websocket";

beforeEach(() => {
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function setup(url = "ws://localhost:8765/ws/telemetry") {
  const onFrame = vi.fn();
  const onStateChange = vi.fn();
  const onRejectedFrame = vi.fn();
  const onSessionStart = vi.fn();
  const client = new TelemetryWebSocketClient({
    url,
    onFrame,
    onStateChange,
    onRejectedFrame,
    onSessionStart,
  });
  client.connect();
  return { client, onFrame, onStateChange, onRejectedFrame, onSessionStart };
}
describe("Read-only telemetry WebSocket", () => {
  it("rejects invalid URLs without retry storms", () => {
    const test = setup("https://example.com");
    vi.advanceTimersByTime(60000);
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(test.onStateChange).toHaveBeenLastCalledWith("error", expect.any(String));
    test.client.disconnect();
  });
  it("does not create duplicate sockets for repeated connect", () => {
    const test = setup();
    test.client.connect();
    expect(FakeWebSocket.instances).toHaveLength(1);
    test.client.disconnect();
  });
  it("rejects malformed messages without synthesizing frames", () => {
    const test = setup();
    const socket = latestSocket();
    socket.open();
    for (const data of [
      "{",
      "[]",
      "null",
      "42",
      '{"speedMph":3}',
      '{"timestamp":1,"sequence":1.5}',
    ])
      socket.receive(data);
    expect(test.onFrame).not.toHaveBeenCalled();
    expect(test.onRejectedFrame).toHaveBeenCalledTimes(6);
    test.client.disconnect();
  });
  it("times out a hung connection and retries once", () => {
    const test = setup();
    const first = latestSocket();
    vi.advanceTimersByTime(5000);
    expect(first.closed).toBe(true);
    vi.advanceTimersByTime(1500);
    expect(FakeWebSocket.instances).toHaveLength(2);
    test.client.disconnect();
  });
  it("recovers after backend crash and starts a new sequence epoch", () => {
    const test = setup();
    const first = latestSocket();
    first.open();
    first.receive('{"timestamp":10000,"sequence":99,"speedMph":62}');
    first.crash();
    expect(test.onStateChange).toHaveBeenLastCalledWith("disconnected", expect.any(String));
    vi.advanceTimersByTime(1500);
    const next = latestSocket();
    next.open();
    next.receive('{"timestamp":12000,"sequence":1,"speedMph":15}');
    expect(test.onSessionStart).toHaveBeenCalledTimes(2);
    expect(test.onFrame).toHaveBeenLastCalledWith({ timestamp: 12000, sequence: 1, speedMph: 15 });
    test.client.disconnect();
  });
  it("retries silent streams and malformed frames cannot postpone recovery", () => {
    const test = setup();
    const socket = latestSocket();
    socket.open();
    vi.advanceTimersByTime(9000);
    socket.receive("bad JSON");
    vi.advanceTimersByTime(1000);
    expect(socket.closed).toBe(true);
    vi.advanceTimersByTime(1500);
    expect(FakeWebSocket.instances).toHaveLength(2);
    test.client.disconnect();
  });
  it("rejected duplicate frames cannot postpone the silent-stream deadline", () => {
    const test = setup();
    const socket = latestSocket();
    socket.open();
    test.onFrame.mockReturnValue(false);
    vi.advanceTimersByTime(9000);
    socket.receive('{"timestamp":10000,"sequence":1}');
    vi.advanceTimersByTime(1000);
    expect(socket.closed).toBe(true);
    test.client.disconnect();
  });
  it("cancels reconnection and ignores old socket callbacks after disposal", () => {
    const test = setup();
    const socket = latestSocket();
    const late = socket.onopen;
    socket.crash();
    test.client.disconnect();
    late?.(new Event("open"));
    vi.advanceTimersByTime(60000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(test.onSessionStart).not.toHaveBeenCalled();
    expect(socket.onmessage).toBeNull();
  });
  it("uses bounded exponential backoff across consecutive failures", () => {
    const test = setup();
    latestSocket().crash();
    vi.advanceTimersByTime(1499);
    expect(FakeWebSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    latestSocket().crash();
    vi.advanceTimersByTime(2099);
    expect(FakeWebSocket.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeWebSocket.instances).toHaveLength(3);
    test.client.disconnect();
  });
});
