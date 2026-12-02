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
  autoMapColumns,
  detectTimestampConfig,
  mapRecordedRowToFrame,
  parseRecordingText,
  type AutoMapResult,
  type ParsedRecording,
  type SignalMappingConfig,
} from "./recording-mapper";
import {
  advancePlaybackClock,
  buildRecordingTimeline,
  findFrameIndexAtElapsed,
} from "./recording-playback";
import { SYNTHETIC_RECORDINGS } from "./synthetic-recordings";
import {
  type ClusterTheme,
  type ConnectionState,
  type DoorStatusState,
  type DriveScenario,
  type EnumSignalKey,
  type FaultInjections,
  type ManualOverrides,
  type NumericSignalKey,
  type ProcessedTelemetry,
  type RawTelemetryFrame,
  type SignalKey,
  type TelemetrySource,
  type VehicleWarningMessage,
  type WarningLightsState,
} from "./types";
import {
  createEmptyProcessedTelemetry,
  ENUM_STALE_MS,
  evaluateStaleness,
  NUMERIC_SIGNAL_SPECS,
  processTelemetryFrame,
  refreshTelemetryStaleness,
} from "./validator";
import { OfflineTripTracker } from "./trip-calculator";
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
  doorOverrides: Partial<DoorStatusState>;
  setDoorOverrides: (next: Partial<DoorStatusState>) => void;
  messageOverrides: VehicleWarningMessage[] | null;
  setMessageOverrides: (next: VehicleWarningMessage[] | null) => void;
  feedFrozen: boolean;
  setFeedFrozen: (frozen: boolean) => void;
  resetTrip: (which: "tripA" | "tripB") => void;
  injectCustomFrame: (frame: RawTelemetryFrame) => void;
  recordingName: string;
  recordingFormat: "csv" | "json";
  recordingDelimiter: "," | ";" | null;
  recordingColumns: string[];
  recordingPreviewRows: Record<string, unknown>[];
  recordingFrameIndex: number;
  recordingFrameCount: number;
  recordingElapsedMs: number;
  recordingDurationMs: number;
  recordingEffectiveRate: number;
  recordingPlaying: boolean;
  recordingLoop: boolean;
  recordingRate: number;
  recordingError: string | null;
  mappingConfig: SignalMappingConfig;
  autoMapSummary: AutoMapResult | null;
  selectSyntheticRecording: (id: string) => void;
  loadRecordingText: (name: string, text: string, formatHint?: "csv" | "json") => void;
  updateMappingConfig: (next: SignalMappingConfig) => void;
  autoMapRecordingColumns: () => AutoMapResult;
  setRecordingPlaying: (playing: boolean) => void;
  setRecordingLoop: (loop: boolean) => void;
  setRecordingRate: (rate: number) => void;
  restartRecording: () => void;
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
  const [doorOverrides, setDoorOverridesState] = useState<Partial<DoorStatusState>>({});
  const [messageOverrides, setMessageOverridesState] = useState<VehicleWarningMessage[] | null>(null);
  const [feedFrozen, setFeedFrozenState] = useState(false);

  const defaultPreset = SYNTHETIC_RECORDINGS[0]!;
  const [recordingName, setRecordingName] = useState(defaultPreset.name);
  const [parsedRecording, setParsedRecording] = useState<ParsedRecording>(() =>
    parseRecordingText(defaultPreset.content, defaultPreset.format),
  );
  const [mappingConfig, setMappingConfig] = useState<SignalMappingConfig>(defaultPreset.mapping);
  const [recordingFrameIndex, setRecordingFrameIndex] = useState(0);
  const [recordingElapsedMs, setRecordingElapsedMs] = useState(0);
  const [recordingPlaying, setRecordingPlaying] = useState(true);
  const [recordingLoop, setRecordingLoop] = useState(true);
  const [recordingRate, setRecordingRate] = useState(1);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [autoMapSummary, setAutoMapSummary] = useState<AutoMapResult | null>(null);
  const [recordingRestartNonce, setRecordingRestartNonce] = useState(0);
  const recordingPlayingRef = useRef(true);
  const recordingLoopRef = useRef(true);
  const recordingRateRef = useRef(1);
  const recordingSeqRef = useRef(0);
  const recordingBaseMsRef = useRef(0);

  recordingPlayingRef.current = recordingPlaying;
  recordingLoopRef.current = recordingLoop;
  recordingRateRef.current = recordingRate;

  const recordingTimeline = useMemo(
    () =>
      buildRecordingTimeline(
        parsedRecording.rows,
        mappingConfig.timestampColumn,
        mappingConfig.timestampFormat,
      ),
    [parsedRecording.rows, mappingConfig.timestampColumn, mappingConfig.timestampFormat],
  );

  // Restore saved WebSocket endpoint after hydration (never during SSR)
  useEffect(() => {
    const launchParams = new URLSearchParams(window.location.search);
    let requested = launchParams.get("source");
    const launchEndpoint = launchParams.get("ws")?.trim();
    try {
      const saved = window.localStorage.getItem(WS_URL_STORAGE_KEY);
      if (!launchEndpoint && saved && saved.trim().length > 0) {
        setWsUrlState(saved.trim());
      }
      requested ??= window.localStorage.getItem("focus_cluster_source");
    } catch {
      // Storage restrictions cannot enable bench injection or change the source silently.
    }
    // Explicit kiosk configuration wins without changing saved bench preferences.
    // URL validity is still enforced by the existing WebSocket client; no fallback.
    if (launchEndpoint) setWsUrlState(launchEndpoint);
    if (
      requested === "websocket" ||
      requested === "simulator" ||
      requested === "ws-loopback" ||
      requested === "recorded"
    ) {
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
  const tripTrackerRef = useRef<OfflineTripTracker>(new OfflineTripTracker());
  const telemetryRef = useRef<ProcessedTelemetry>(
    createEmptyProcessedTelemetry("simulator", "connected", 0),
  );
  const [telemetry, setTelemetry] = useState<ProcessedTelemetry>(() => telemetryRef.current);

  const clearBenchControls = useCallback(() => {
    setOverridesState({});
    setFaultInjectionsState({});
    setWarningOverridesState({});
    setDoorOverridesState({});
    setMessageOverridesState(null);
    setFeedFrozenState(false);
    faultInjectionsRef.current = {};
    simRef.current?.setOverrides({});
    simRef.current?.setFaultInjections({});
    simRef.current?.setWarningOverrides({});
    simRef.current?.setDoorOverrides({});
    simRef.current?.setMessageOverrides(null);
    simRef.current?.setFeedFrozen(false, Date.now());
  }, []);
  const setBenchTesting = useCallback(
    (enabled: boolean) => {
      const allowed =
        enabled && sourceRef.current !== "websocket" && sourceRef.current !== "recorded";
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
      tripTrackerRef.current.resetAll();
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
    () =>
      benchTestingRef.current &&
      sourceRef.current !== "websocket" &&
      sourceRef.current !== "recorded",
    [],
  );

  const applyPerSignalStaleOverride = useCallback(
    (processed: ProcessedTelemetry, now: number): ProcessedTelemetry => {
      if (
        !benchTestingRef.current ||
        sourceRef.current === "websocket" ||
        sourceRef.current === "recorded"
      ) {
        return processed;
      }
      const faults = faultInjectionsRef.current;
      const staleKeys = (Object.keys(faults) as SignalKey[]).filter((k) => faults[k] === "stale");
      if (staleKeys.length === 0) return processed;

      const next = { ...processed };
      for (const key of staleKeys) {
        if (key in ENUM_STALE_MS) {
          const enumKey = key as EnumSignalKey;
          const staleMs = ENUM_STALE_MS[enumKey];
          (next as Record<string, unknown>)[enumKey] = evaluateStaleness(
            { ...next[enumKey], updatedAt: now - (staleMs + 2500) },
            staleMs,
            now,
          );
        } else {
          const numKey = key as NumericSignalKey;
          const spec = NUMERIC_SIGNAL_SPECS[numKey];
          next[numKey] = evaluateStaleness(
            { ...next[numKey], updatedAt: now - (spec.staleMs + 2500) },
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
    (frame: RawTelemetryFrame, activeSource: TelemetrySource, recordingOffsetMs?: number) => {
      const now = Date.now();
      const processed = processTelemetryFrame(
        frame,
        telemetryRef.current,
        now,
        activeSource,
        connectionStateRef.current,
      );
      const accepted = processed.rejectedFrameCount === telemetryRef.current.rejectedFrameCount;
      let nextProcessed = processed;
      if (accepted && processed.dataOrigin === "recorded") {
        if (activeSource === "recorded" && recordingOffsetMs !== undefined) {
          tripTrackerRef.current.recordSpeedSample(
            recordingOffsetMs,
            processed.speedMph.status === "valid" ? processed.speedMph.value : null,
            processed.speedMph.updatedAt,
            processed.ignitionStatus.status === "valid" ? processed.ignitionStatus.value : null,
          );
          nextProcessed = tripTrackerRef.current.applyToProcessed(processed, now);
        } else if (activeSource === "websocket") {
          if (processed.providerId !== telemetryRef.current.providerId) {
            tripTrackerRef.current.resetAll();
          }
          if (
            processed.tripSignals.tripAMiles.derivation === "calculated" &&
            processed.tripSignals.tripAMiles.status === "valid" &&
            processed.tripSignals.driveTimeSec.status === "valid"
          ) {
            tripTrackerRef.current.syncBackendCalculated(
              processed.tripSignals.tripAMiles.value,
              processed.tripSignals.driveTimeSec.value,
              processed.tripSignals.tripAMiles.updatedAt,
              processed.canDiagnostics?.elapsedMs ?? null,
            );
            nextProcessed = tripTrackerRef.current.applyToProcessed(processed, now);
          } else if (processed.canDiagnostics) {
            tripTrackerRef.current.syncBackendCalculated(
              null,
              null,
              0,
              processed.canDiagnostics.elapsedMs,
            );
          }
        }
      }
      const withStale = applyPerSignalStaleOverride(nextProcessed, now);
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

  const setDoorOverrides = useCallback(
    (next: Partial<DoorStatusState>) => {
      if (!canInject()) return;
      setDoorOverridesState(next);
      simRef.current?.setDoorOverrides(next);
    },
    [canInject],
  );

  const setMessageOverrides = useCallback(
    (next: VehicleWarningMessage[] | null) => {
      if (!canInject()) return;
      setMessageOverridesState(next);
      simRef.current?.setMessageOverrides(next);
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
      if (
        sourceRef.current === "recorded" ||
        (sourceRef.current === "websocket" && telemetryRef.current.dataOrigin === "recorded")
      ) {
        tripTrackerRef.current.resetCounter(which);
        const updated = tripTrackerRef.current.applyToProcessed(telemetryRef.current, Date.now());
        telemetryRef.current = updated;
        setTelemetry(updated);
        return;
      }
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

  const restartRecording = useCallback(() => {
    tripTrackerRef.current.resetAll();
    recordingBaseMsRef.current = Date.now();
    setRecordingFrameIndex(0);
    setRecordingElapsedMs(0);
    setRecordingRestartNonce((n) => n + 1);
  }, []);

  const selectSyntheticRecording = useCallback((id: string) => {
    const preset = SYNTHETIC_RECORDINGS.find((p) => p.id === id);
    if (!preset) return;
    try {
      const parsed = parseRecordingText(preset.content, preset.format);
      setParsedRecording(parsed);
      setMappingConfig(preset.mapping);
      setRecordingName(preset.name);
      setRecordingError(null);
      setAutoMapSummary(null);
      tripTrackerRef.current.resetAll();
      recordingBaseMsRef.current = Date.now();
      setRecordingFrameIndex(0);
      setRecordingElapsedMs(0);
    } catch (err) {
      setRecordingError(err instanceof Error ? err.message : "Failed to load preset");
    }
  }, []);

  const loadRecordingText = useCallback(
    (name: string, text: string, formatHint?: "csv" | "json") => {
      try {
        const parsed = parseRecordingText(text, formatHint);
        setParsedRecording(parsed);
        setRecordingName(name);
        setRecordingError(null);
        tripTrackerRef.current.resetAll();
        recordingBaseMsRef.current = Date.now();
        setRecordingFrameIndex(0);
        setRecordingElapsedMs(0);
        const auto = parsed.format === "csv" ? autoMapColumns(parsed.columns) : null;
        const detectedTs =
          auto?.timestampConfig ??
          (parsed.format === "csv" ? detectTimestampConfig(parsed.columns) : null);
        const columnSet = new Set(parsed.columns);
        setAutoMapSummary(auto);
        setMappingConfig((prev) => ({
          ...prev,
          sourceId: name.replace(/\.[^.]+$/, ""),
          timestampColumn:
            detectedTs?.timestampColumn ??
            (parsed.format === "csv" && !columnSet.has(prev.timestampColumn)
              ? (parsed.columns[0] ?? prev.timestampColumn)
              : prev.timestampColumn),
          timestampFormat: detectedTs?.timestampFormat ?? prev.timestampFormat,
          rules:
            parsed.format === "json"
              ? []
              : (auto?.rules ?? []),
        }));
      } catch (err) {
        setRecordingError(err instanceof Error ? err.message : "Failed to parse recording");
      }
    },
    [],
  );

  const updateMappingConfig = useCallback((next: SignalMappingConfig) => {
    setMappingConfig(next);
    tripTrackerRef.current.resetAll();
    recordingBaseMsRef.current = Date.now();
    setRecordingFrameIndex(0);
    setRecordingElapsedMs(0);
  }, []);

  const autoMapRecordingColumns = useCallback((): AutoMapResult => {
    const auto = autoMapColumns(parsedRecording.columns);
    setAutoMapSummary(auto);
    if (parsedRecording.format === "csv") {
      setMappingConfig((prev) => ({
        ...prev,
        timestampColumn: auto.timestampConfig?.timestampColumn ?? prev.timestampColumn,
        timestampFormat: auto.timestampConfig?.timestampFormat ?? prev.timestampFormat,
        rules: auto.rules,
      }));
      tripTrackerRef.current.resetAll();
      recordingBaseMsRef.current = Date.now();
      setRecordingFrameIndex(0);
      setRecordingElapsedMs(0);
    }
    return auto;
  }, [parsedRecording.columns, parsedRecording.format]);

  // Main 60 FPS telemetry loop for Simulator & Offline WS Loopback, plus staleness watchdog for live WS
  useEffect(() => {
    if (!ready) return;
    let rafId = 0;
    let lastTime = performance.now();

    if (source === "recorded") {
      connectionStateRef.current = "connected";
      tripTrackerRef.current.resetAll();
      telemetryRef.current = createEmptyProcessedTelemetry("recorded", "connected", Date.now());
      setTelemetry(telemetryRef.current);
      setWsStatusMessage(
        parsedRecording.format === "csv" && mappingConfig.rules.length === 0
          ? `CSV recording loaded (${recordingName}) — no active signal mapping rules`
          : `Offline recording playback: ${recordingName}`,
      );
      recordingBaseMsRef.current = Date.now();

      let elapsedMs = 0;
      let emittedIndex = -1;
      let lastUiElapsedBucket = -1;
      let lastTickPerfMs: number | null = null;
      let lastStaleCheckPerfMs = 0;

      const emitRowAtIndex = (idx: number, currentElapsed: number) => {
        const rows = parsedRecording.rows;
        if (rows.length === 0) return;
        const row = rows[idx];
        if (!row) return;
        const now = Date.now();
        recordingSeqRef.current += 1;
        const frame = mapRecordedRowToFrame(
          row,
          mappingConfig,
          recordingSeqRef.current,
          now,
          recordingBaseMsRef.current,
        );
        ingestFrame(frame, "recorded", recordingTimeline.offsets[idx] ?? currentElapsed);
        emittedIndex = idx;
        setRecordingFrameIndex(idx);
        const bucket = Math.floor(currentElapsed / 100);
        if (bucket !== lastUiElapsedBucket) {
          lastUiElapsedBucket = bucket;
          setRecordingElapsedMs(currentElapsed);
        }
      };

      const initialIdx = findFrameIndexAtElapsed(recordingTimeline.offsets, 0);
      emitRowAtIndex(initialIdx, 0);
      setRecordingElapsedMs(0);

      const tick = (nowPerf: number) => {
        const prevPerf = lastTickPerfMs ?? nowPerf;
        lastTickPerfMs = nowPerf;
        const dtWallMs = Math.max(0, nowPerf - prevPerf);

        if (recordingPlayingRef.current) {
          lastStaleCheckPerfMs = nowPerf;
          const next = advancePlaybackClock(
            recordingTimeline,
            elapsedMs,
            dtWallMs,
            recordingRateRef.current,
            recordingLoopRef.current,
          );
          elapsedMs = next.elapsedMs;

          if (next.wrapped) {
            tripTrackerRef.current.resetAll();
            recordingBaseMsRef.current = Date.now();
          }

          if (next.frameIndex !== emittedIndex || next.wrapped) {
            emitRowAtIndex(next.frameIndex, elapsedMs);
          } else {
            const bucket = Math.floor(elapsedMs / 100);
            if (bucket !== lastUiElapsedBucket) {
              lastUiElapsedBucket = bucket;
              setRecordingElapsedMs(elapsedMs);
            }
          }

          if (next.finished && !recordingLoopRef.current) {
            setRecordingElapsedMs(recordingTimeline.durationMs);
            setRecordingPlaying(false);
          }
        } else {
          if (nowPerf - lastStaleCheckPerfMs >= 250) {
            lastStaleCheckPerfMs = nowPerf;
            const refreshed = refreshTelemetryStaleness(
              telemetryRef.current,
              Date.now(),
              connectionStateRef.current,
            );
            telemetryRef.current = refreshed;
            setTelemetry(refreshed);
          }
        }

        rafId = requestAnimationFrame(tick);
      };

      rafId = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(rafId);
    }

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
  }, [
    ready,
    source,
    wsUrl,
    wsReconnectNonce,
    ingestFrame,
    parsedRecording,
    recordingTimeline,
    mappingConfig,
    recordingName,
    recordingRestartNonce,
  ]);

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
      doorOverrides,
      setDoorOverrides,
      messageOverrides,
      setMessageOverrides,
      feedFrozen,
      setFeedFrozen,
      resetTrip,
      injectCustomFrame,
      recordingName,
      recordingFormat: parsedRecording.format,
      recordingDelimiter: parsedRecording.delimiter ?? null,
      recordingColumns: parsedRecording.columns,
      recordingPreviewRows: parsedRecording.rows.slice(0, 5),
      recordingFrameIndex,
      recordingFrameCount: parsedRecording.rows.length,
      recordingElapsedMs,
      recordingDurationMs: recordingTimeline.durationMs,
      recordingEffectiveRate: recordingPlaying ? recordingRate : 0,
      recordingPlaying,
      recordingLoop,
      recordingRate,
      recordingError,
      mappingConfig,
      autoMapSummary,
      selectSyntheticRecording,
      loadRecordingText,
      updateMappingConfig,
      autoMapRecordingColumns,
      setRecordingPlaying,
      setRecordingLoop,
      setRecordingRate,
      restartRecording,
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
      doorOverrides,
      setDoorOverrides,
      messageOverrides,
      setMessageOverrides,
      feedFrozen,
      setFeedFrozen,
      resetTrip,
      injectCustomFrame,
      recordingName,
      parsedRecording.format,
      parsedRecording.delimiter,
      parsedRecording.columns,
      parsedRecording.rows,
      parsedRecording.rows.length,
      recordingFrameIndex,
      recordingElapsedMs,
      recordingTimeline.durationMs,
      recordingPlaying,
      recordingLoop,
      recordingRate,
      recordingError,
      mappingConfig,
      autoMapSummary,
      selectSyntheticRecording,
      loadRecordingText,
      updateMappingConfig,
      autoMapRecordingColumns,
      restartRecording,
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
