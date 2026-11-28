import type { ConnectionState, RawTelemetryFrame } from "./types";

export interface TelemetryWebSocketOptions {
  url: string;
  onFrame: (frame: RawTelemetryFrame) => void;
  onStateChange: (state: ConnectionState, message?: string) => void;
  reconnectDelayMs?: number;
}

/**
 * Resilient WebSocket telemetry client for Raspberry Pi 5 CAN/OBD-II bridge
 * or local Node/Python bench-testing server.
 */
export class TelemetryWebSocketClient {
  private socket: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private attempt = 0;
  private readonly options: TelemetryWebSocketOptions;

  constructor(options: TelemetryWebSocketOptions) {
    this.options = options;
  }

  connect() {
    this.disposed = false;
    this.openSocket();
  }

  disconnect() {
    this.disposed = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.onopen = null;
      this.socket.onmessage = null;
      this.socket.onerror = null;
      this.socket.onclose = null;
      this.socket.close();
      this.socket = null;
    }
    this.options.onStateChange("disconnected");
  }

  private openSocket() {
    if (this.disposed || typeof WebSocket === "undefined") return;
    this.options.onStateChange("connecting");

    try {
      const ws = new WebSocket(this.options.url);
      this.socket = ws;

      ws.onopen = () => {
        if (this.disposed) return;
        this.attempt = 0;
        this.options.onStateChange("connected");
      };

      ws.onmessage = (event) => {
        if (this.disposed) return;
        try {
          const parsed: unknown = JSON.parse(String(event.data));
          if (parsed && typeof parsed === "object") {
            this.options.onFrame(parsed as RawTelemetryFrame);
          } else {
            this.options.onFrame({ timestamp: Date.now() });
          }
        } catch {
          // Malformed JSON frame: deliver empty frame with invalid markers rather than silently ignoring
          this.options.onFrame({
            timestamp: Date.now(),
            speedMph: Number.NaN,
            rpm: Number.NaN,
          });
        }
      };

      ws.onerror = () => {
        if (this.disposed) return;
        this.options.onStateChange("error", "WebSocket connection error");
      };

      ws.onclose = () => {
        if (this.disposed) return;
        this.options.onStateChange("disconnected", "Reconnecting...");
        this.scheduleReconnect();
      };
    } catch {
      this.options.onStateChange("error", "Invalid WebSocket URL");
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.disposed) return;
    const base = this.options.reconnectDelayMs ?? 1500;
    const delay = Math.min(8000, base * Math.pow(1.4, Math.min(this.attempt, 5)));
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }
}