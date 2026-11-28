import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { EcoBoostSimulator } from "./simulator";
import {
  type ClusterTheme,
  type ConnectionState,
  type DriveScenario,
  type FaultInjections,
  type ManualOverrides,
  type ProcessedTelemetry,
  type RawTelemetryFrame,
  type SignalKey,
  type TelemetrySource,
  type WarningLightsState,
} from "./types";
import {
  createEmptyProcessedTelemetry,
  evaluateStaleness,
  GEAR_STALE_MS,
  NUMERIC_SIGNAL_SPECS,
  processTelemetryFrame,
  refreshTelemetryStaleness,
} from "./validator";
import { TelemetryWebSocketClient } from "./websocket-client";

const WS_URL_STORAGE_KEY = "focus_cluster_ws_url";
export const DEFAULT_WS_URL = "ws://localhost:8765/ws/telemetry";

export interface TelemetryContextValue {
  telemetry: ProcessedTelemetry;
  theme: ClusterTheme;
  setTheme: (theme: ClusterTheme) => void;
  source: TelemetrySource;
  setSource: (source: TelemetrySource) => void;
  wsUrl: string;
  setWsUrl: (url: string) => void;
  wsStatusMessage: string | null;
  reconnectWebSocket: () => void;
  scenario: DriveScenario;
  setScenario: (scenario: DriveScenario) => void;
  overrides: ManualOverrides;
  setOverrides: (next: ManualOverrides) => void;
  faultInjections: FaultInjections;
  setFaultInjections: (next: FaultInjections) => void;
  warningOverrides: Partial<WarningLightsState>;
  setWarningOverrides: (next: Partial<WarningLightsState>) => void;
  feedFrozen: boolean;
  setFeedFrozen: (frozen: boolean) => void;
  resetTrip: (which: "tripA" | "tripB") => void;
  injectCustomFrame: (frame: RawTelemetryFrame) => void;
}

const TelemetryContext = createContext<TelemetryContextValue | null>(null);

export function TelemetryProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<ClusterTheme>("normal");
  const [source, setSource] = useState<TelemetrySource>("simulator");
  const [wsUrl, setWsUrlState] = useState(DEFAULT_WS_URL);
  const [wsReconnectNonce, setWsReconnectNonce] = useState(0);
  const [wsStatusMessage, setWsStatusMessage] = useState<string | null>(null);
  const [scenario, setScenarioState] = useState<DriveScenario>("city");
  const [overrides, setOverridesState] = useState<ManualOverrides>({});
  const [faultInjections, setFaultInjectionsState] = useState<FaultInjections>({});
  const [warningOverrides, setWarningOverridesState] = useState<Partial<WarningLightsState>>({});
  const [feedFrozen, setFeedFrozenState] = useState(false);

  // Restore saved WebSocket endpoint after hydration (never during SSR)
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(WS_URL_STORAGE_KEY);
      if (saved && saved.trim().length > 0) {
        setWsUrlState(saved.trim());
      }
    } catch {
      // Ignore storage access errors in restricted kiosk profiles
    }
  }, []);

  const setWsUrl = useCallback((url: string) => {
    setWsUrlState(url);
    try {
      window.localStorage.setItem(WS_URL_STORAGE_KEY, url.trim());
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const reconnectWebSocket = useCallback(() => {
    setWsReconnectNonce((n) => n + 1);
  }, []);

  const simRef = useRef<EcoBoostSimulator | null>(null);
  if (!simRef.current) {
    simRef.current = new EcoBoostSimulator();
  }

  const connectionStateRef = useRef<ConnectionState>("connected");
  const faultInjectionsRef = useRef<FaultInjections>({});
  const telemetryRef = useRef<ProcessedTelemetry>(
    createEmptyProcessedTelemetry("simulator", "connected", Date.now()),
  );
  const [telemetry, setTelemetry] = useState<ProcessedTelemetry>(() => telemetryRef.current);

  const applyPerSignalStaleOverride = useCallback(
    (processed: ProcessedTelemetry, now: number): ProcessedTelemetry => {
      const faults = faultInjectionsRef.current;
      const staleKeys = (Object.keys(faults) as SignalKey[]).filter((k) => faults[k] === "stale");
      if (staleKeys.length === 0) return processed;

      const next = { ...processed };
      for (const key of staleKeys) {
        if (key === "gear") {
          next.gear = evaluateStaleness(
            { ...next.gear, updatedAt: now - (GEAR_STALE_MS + 2500) },
            GEAR_STALE_MS,
            now,
          );
        } else {
          const spec = NUMERIC_SIGNAL_SPECS[key];
          next[key] = evaluateStaleness(
            { ...next[key], updatedAt: now - (spec.staleMs + 2500) },
            spec.staleMs,
            now,
          );
        }
      }
      return refreshTelemetryStaleness(next, now, next.connectionState);
    },
    [],
  );

  const ingestFrame = useCallback(
    (frame: RawTelemetryFrame, activeSource: TelemetrySource) => {
      const now = Date.now();
      const processed = processTelemetryFrame(
        frame,
        telemetryRef.current,
        now,
        activeSource,
        connectionStateRef.current,
      );
      const withStale = applyPerSignalStaleOverride(processed, now);
      telemetryRef.current = withStale;
      setTelemetry(withStale);
    },
    [applyPerSignalStaleOverride],
  );

  const setScenario = useCallback((next: DriveScenario) => {
    setScenarioState(next);
    simRef.current?.setScenario(next);
  }, []);

  const setOverrides = useCallback((next: ManualOverrides) => {
    setOverridesState(next);
    simRef.current?.setOverrides(next);
  }, []);

  const setFaultInjections = useCallback((next: FaultInjections) => {
    setFaultInjectionsState(next);
    faultInjectionsRef.current = next;
    simRef.current?.setFaultInjections(next);
  }, []);

  const setWarningOverrides = useCallback((next: Partial<WarningLightsState>) => {
    setWarningOverridesState(next);
    simRef.current?.setWarningOverrides(next);
  }, []);

  const setFeedFrozen = useCallback((frozen: boolean) => {
    setFeedFrozenState(frozen);
    simRef.current?.setFeedFrozen(frozen, Date.now());
  }, []);

  const resetTrip = useCallback((which: "tripA" | "tripB") => {
    simRef.current?.resetTrip(which);
  }, []);

  const injectCustomFrame = useCallback(
    (frame: RawTelemetryFrame) => {
      ingestFrame(frame, source);
    },
    [ingestFrame, source],
  );

  // Main 60 FPS telemetry loop for Simulator & Offline WS Loopback, plus staleness watchdog for live WS
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    if (source === "simulator" || source === "ws-loopback") {
      connectionStateRef.current = "connected";
      setWsStatusMessage(
        source === "ws-loopback" ? "Offline JSON WebSocket loopback active (60 Hz)" : null,
      );

      const tick = (nowPerf: number) => {
        const dtSec = (nowPerf - lastTime) / 1000;
        lastTime = nowPerf;
        const sim = simRef.current;
        if (sim) {
          const rawFrame = sim.step(dtSec, Date.now());
          if (source === "ws-loopback") {
            // Exercise full JSON wire serialization/deserialization offline
            const wirePayload = JSON.stringify(rawFrame);
            const decoded = JSON.parse(wirePayload) as RawTelemetryFrame;
            ingestFrame(decoded, "ws-loopback");
          } else {
            ingestFrame(rawFrame, "simulator");
          }
        }
        rafId = requestAnimationFrame(tick);
      };

      rafId = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(rafId);
    }

    // Real WebSocket telemetry mode
    connectionStateRef.current = "connecting";
    telemetryRef.current = createEmptyProcessedTelemetry("websocket", "connecting", Date.now());
    setTelemetry(telemetryRef.current);

    const client = new TelemetryWebSocketClient({
      url: wsUrl,
      onFrame: (frame) => {
        ingestFrame(frame, "websocket");
      },
      onStateChange: (state, msg) => {
        connectionStateRef.current = state;
        setWsStatusMessage(msg ?? null);
        const refreshed = refreshTelemetryStaleness(telemetryRef.current, Date.now(), state);
        telemetryRef.current = refreshed;
        setTelemetry(refreshed);
      },
    });
    client.connect();

    // Staleness watchdog: ensures stale signals are flagged promptly even when WS is silent
    const watchdog = setInterval(() => {
      const refreshed = refreshTelemetryStaleness(
        telemetryRef.current,
        Date.now(),
        connectionStateRef.current,
      );
      telemetryRef.current = refreshed;
      setTelemetry(refreshed);
    }, 250);

    return () => {
      clearInterval(watchdog);
      client.disconnect();
    };
  }, [source, wsUrl, wsReconnectNonce, ingestFrame]);

  const value = useMemo<TelemetryContextValue>(
    () => ({
      telemetry,
      theme,
      setTheme,
      source,
      setSource,
      wsUrl,
      setWsUrl,
      wsStatusMessage,
      reconnectWebSocket,
      scenario,
      setScenario,
      overrides,
      setOverrides,
      faultInjections,
      setFaultInjections,
      warningOverrides,
      setWarningOverrides,
      feedFrozen,
      setFeedFrozen,
      resetTrip,
      injectCustomFrame,
    }),
    [
      telemetry,
      theme,
      source,
      wsUrl,
      setWsUrl,
      wsStatusMessage,
      reconnectWebSocket,
      scenario,
      setScenario,
      overrides,
      setOverrides,
      faultInjections,
      setFaultInjections,
      warningOverrides,
      setWarningOverrides,
      feedFrozen,
      setFeedFrozen,
      resetTrip,
      injectCustomFrame,
    ],
  );

  return <TelemetryContext.Provider value={value}>{children}</TelemetryContext.Provider>;
}

export function useTelemetry(): TelemetryContextValue {
  const ctx = useContext(TelemetryContext);
  if (!ctx) {
    throw new Error("useTelemetry must be used within a TelemetryProvider");
  }
  return ctx;
}