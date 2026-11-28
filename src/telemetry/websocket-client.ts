import type { ConnectionState, RawTelemetryFrame } from "./types";
import { isRecord } from "./validator";

export interface TelemetryWebSocketOptions {
  url: string;
  onFrame: (frame: RawTelemetryFrame) => boolean | void;
  onStateChange: (state: ConnectionState, message?: string) => void;
  onRejectedFrame?: (reason: string) => void;
  onSessionStart?: () => void;
  reconnectDelayMs?: number;
  connectTimeoutMs?: number;
  silenceTimeoutMs?: number;
}
/** Read-only transport. No outgoing messages or simulated fallback. */
export class TelemetryWebSocketClient {
  private socket: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private deadline: ReturnType<typeof setTimeout> | null = null;
  private disposed = true;
  private attempt = 0;
  constructor(private readonly options: TelemetryWebSocketOptions) {}
  connect() {
    if (!this.disposed) return;
    this.disposed = false;
    this.openSocket();
  }
  disconnect() {
    this.disposed = true;
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.clearDeadline();
    this.releaseSocket();
    this.options.onStateChange("disconnected");
  }
  private clearDeadline() {
    if (this.deadline !== null) clearTimeout(this.deadline);
    this.deadline = null;
  }
  private releaseSocket() {
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
    try {
      socket.close();
    } catch {
      /* already closed */
    }
  }
  private fail(message: string) {
    if (this.disposed) return;
    this.clearDeadline();
    this.releaseSocket();
    this.options.onStateChange("disconnected", message);
    this.scheduleReconnect();
  }
  private armDeadline(ms: number, message: string) {
    this.clearDeadline();
    this.deadline = setTimeout(() => this.fail(message), ms);
  }
  private openSocket() {
    if (this.disposed || typeof WebSocket === "undefined") return;
    let url: URL;
    try {
      url = new URL(this.options.url);
      if (!["ws:", "wss:"].includes(url.protocol) || url.username || url.password || url.hash)
        throw new Error();
    } catch {
      // Invalid configuration is not a transient failure. Wait for an endpoint edit/reconnect.
      this.options.onStateChange("error", "Invalid WebSocket URL; use ws:// or wss://");
      return;
    }
    this.options.onStateChange("connecting");
    try {
      const ws = new WebSocket(url.href);
      this.socket = ws;
      const current = () => !this.disposed && this.socket === ws;
      this.armDeadline(this.options.connectTimeoutMs ?? 5000, "Connection timed out; reconnecting");
      ws.onopen = () => {
        if (!current()) return;
        this.options.onSessionStart?.(); // sequence baseline resets only on a new socket
        this.options.onStateChange("connected");
        this.armDeadline(
          this.options.silenceTimeoutMs ?? 10000,
          "Telemetry stream silent; reconnecting",
        );
      };
      ws.onmessage = (event) => {
        if (!current()) return;
        try {
          if (typeof event.data !== "string" || event.data.length > 65536)
            throw new Error("Invalid payload size/type");
          const parsed: unknown = JSON.parse(event.data);
          if (
            !isRecord(parsed) ||
            !Number.isSafeInteger(parsed["timestamp"]) ||
            !Number.isSafeInteger(parsed["sequence"])
          ) {
            throw new Error("Malformed telemetry envelope");
          }
          if (this.options.onFrame(parsed as RawTelemetryFrame) === false) return;
          this.attempt = 0;
          this.armDeadline(
            this.options.silenceTimeoutMs ?? 10000,
            "Telemetry stream silent; reconnecting",
          );
        } catch {
          // Do not inject synthetic frames, timestamps, or NaN measurements on parsing errors.
          this.options.onRejectedFrame?.("Malformed JSON telemetry frame");
        }
      };
      ws.onerror = () => {
        if (current()) this.fail("WebSocket connection error; reconnecting");
      };
      ws.onclose = () => {
        if (current()) this.fail("Connection lost; reconnecting");
      };
    } catch {
      this.fail("WebSocket connection unavailable; reconnecting");
    }
  }
  private scheduleReconnect() {
    if (this.disposed || this.reconnectTimer !== null) return;
    const delay = Math.min(
      8000,
      (this.options.reconnectDelayMs ?? 1500) * Math.pow(1.4, Math.min(this.attempt, 5)),
    );
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }
}
