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
  benchTesting: boolean;
  setBenchTesting: (enabled: boolean) => void;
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
  const [ready, setReady] = useState(false);
  const [benchTesting, setBenchTestingState] = useState(false);
  const benchTestingRef = useRef(false);
  const sourceRef = useRef<TelemetrySource>("simulator");
  const [theme, setTheme] = useState<ClusterTheme>("normal");
  const [source, setSourceState] = useState<TelemetrySource>("simulator");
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
    let requested = new URLSearchParams(window.location.search).get("source");
    try {
      const saved = window.localStorage.getItem(WS_URL_STORAGE_KEY);
      if (saved && saved.trim().length > 0) {
        setWsUrlState(saved.trim());
      }
      requested ??= window.localStorage.getItem("focus_cluster_source");
    } catch {
      // Storage restrictions cannot enable bench injection or change the source silently.
    }
    if (requested === "websocket" || requested === "simulator" || requested === "ws-loopback") {
      sourceRef.current = requested;
      setSourceState(requested);
    }
    setReady(true);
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
    createEmptyProcessedTelemetry("simulator", "connected", 0),
  );
  const [telemetry, setTelemetry] = useState<ProcessedTelemetry>(() => telemetryRef.current);

  const clearBenchControls = useCallback(() => {
    setOverridesState({});
    setFaultInjectionsState({});
    setWarningOverridesState({});
    setFeedFrozenState(false);
    faultInjectionsRef.current = {};
    simRef.current?.setOverrides({});
    simRef.current?.setFaultInjections({});
    simRef.current?.setWarningOverrides({});
    simRef.current?.setFeedFrozen(false, Date.now());
  }, []);
  const setBenchTesting = useCallback(
    (enabled: boolean) => {
      const allowed = enabled && sourceRef.current !== "websocket";
      benchTestingRef.current = allowed;
      setBenchTestingState(allowed);
      if (!allowed) clearBenchControls();
    },
    [clearBenchControls],
  );
  const setSource = useCallback(
    (next: TelemetrySource) => {
      if (sourceRef.current === next) return;
      sourceRef.current = next;
      benchTestingRef.current = false;
      setBenchTestingState(false);
      clearBenchControls();
      const state = next === "websocket" ? "connecting" : "connected";
      connectionStateRef.current = state;
      telemetryRef.current = createEmptyProcessedTelemetry(next, state, Date.now());
      setTelemetry(telemetryRef.current);
      setSourceState(next);
      try {
        window.localStorage.setItem("focus_cluster_source", next);
      } catch {
        /* kiosk profile */
      }
    },
    [clearBenchControls],
  );
  const canInject = useCallback(
    () => benchTestingRef.current && sourceRef.current !== "websocket",
    [],
  );

  const applyPerSignalStaleOverride = useCallback(
    (processed: ProcessedTelemetry, now: number): ProcessedTelemetry => {
      if (!benchTestingRef.current || sourceRef.current === "websocket") return processed;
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
      const accepted = processed.rejectedFrameCount === telemetryRef.current.rejectedFrameCount;
      telemetryRef.current = withStale;
      setTelemetry(withStale);
      return accepted;
    },
    [applyPerSignalStaleOverride],
  );

  const setScenario = useCallback(
    (next: DriveScenario) => {
      if (!canInject()) return;
      setScenarioState(next);
      simRef.current?.setScenario(next);
    },
    [canInject],
  );

  const setOverrides = useCallback(
    (next: ManualOverrides) => {
      if (!canInject()) return;
      setOverridesState(next);
      simRef.current?.setOverrides(next);
    },
    [canInject],
  );

  const setFaultInjections = useCallback(
    (next: FaultInjections) => {
      if (!canInject()) return;
      setFaultInjectionsState(next);
      faultInjectionsRef.current = next;
      simRef.current?.setFaultInjections(next);
    },
    [canInject],
  );

  const setWarningOverrides = useCallback(
    (next: Partial<WarningLightsState>) => {
      if (!canInject()) return;
      setWarningOverridesState(next);
      simRef.current?.setWarningOverrides(next);
    },
    [canInject],
  );

  const setFeedFrozen = useCallback(
    (frozen: boolean) => {
      if (!canInject()) return;
      setFeedFrozenState(frozen);
      simRef.current?.setFeedFrozen(frozen, Date.now());
    },
    [canInject],
  );

  const resetTrip = useCallback(
    (which: "tripA" | "tripB") => {
      if (!canInject()) return;
      simRef.current?.resetTrip(which);
    },
    [canInject],
  );

  const injectCustomFrame = useCallback(
    (frame: RawTelemetryFrame) => {
      if (!canInject()) return;
      ingestFrame(frame, sourceRef.current);
    },
    [canInject, ingestFrame],
  );

  // Main 60 FPS telemetry loop for Simulator & Offline WS Loopback, plus staleness watchdog for live WS
  useEffect(() => {
    if (!ready) return;
    let rafId = 0;
    let lastTime = performance.now();

    if (source === "simulator" || source === "ws-loopback") {
      connectionStateRef.current = "connected";
      telemetryRef.current = createEmptyProcessedTelemetry(source, "connected", Date.now());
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
      onSessionStart: () => {
        // New transport sessions may restart sequence counters; old samples retain their age.
        telemetryRef.current = { ...telemetryRef.current, lastSequence: null, lastFrameAt: 0 };
      },
      onRejectedFrame: (reason) => {
        telemetryRef.current = {
          ...refreshTelemetryStaleness(
            telemetryRef.current,
            Date.now(),
            connectionStateRef.current,
          ),
          rejectedFrameCount: telemetryRef.current.rejectedFrameCount + 1,
          rejectionReason: reason,
        };
        setTelemetry(telemetryRef.current);
      },
      onFrame: (frame) => {
        return ingestFrame(frame, "websocket");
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
  }, [ready, source, wsUrl, wsReconnectNonce, ingestFrame]);

  const value = useMemo<TelemetryContextValue>(
    () => ({
      telemetry,
      benchTesting,
      setBenchTesting,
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
      benchTesting,
      setBenchTesting,
      theme,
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
