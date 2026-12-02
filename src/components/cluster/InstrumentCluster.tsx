import { useCallback, useEffect, useRef, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { useTelemetry } from "@/telemetry/provider";
import type { ClusterTheme, TripMode } from "@/telemetry/types";
import { localReplayNavigationAllowed, navigationTripIndex, type NavigationAction } from "@/telemetry/can-diagnostics";
import { CenterMfd } from "./CenterMfd";
import { DeveloperPanel } from "./DeveloperPanel";
import { SpeedometerGauge } from "./SpeedometerGauge";
import { StartupOverlay } from "./StartupOverlay";
import { TachometerGauge } from "./TachometerGauge";
import { WarningLightBar } from "./WarningLightBar";

const CLUSTER_WIDTH = 1920;
const CLUSTER_HEIGHT = 720;
const STARTUP_DURATION_MS = 2600;
const TRIP_MODES: TripMode[] = ["tripA", "tripB", "fuelEconomy", "odometer"];
const THEME_KEYS: Record<string, ClusterTheme> = {
  "1": "normal",
  "2": "sport",
  "3": "eco",
  "4": "night",
};

export function InstrumentCluster() {
  const { telemetry, theme, setTheme, source, wsUrl } = useTelemetry();
  const [navigationEnabled, setNavigationEnabled] = useState(false);
  const [telemetryStarted, setTelemetryStarted] = useState(false);
  const [scale, setScale] = useState(1);
  const [devOpen, setDevOpen] = useState(false);
  const [tripModeIndex, setTripModeIndex] = useState(0);
  const [startupKey, setStartupKey] = useState(1);
  const [startupActive, setStartupActive] = useState(true);
  const [sweepProgress, setSweepProgress] = useState<number | null>(0);
  const [lampCheck, setLampCheck] = useState(true);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const navigationEvents = useRef(new Set<string>());
  const previousNavigationSequence = useRef<number | null>(null);
  const previousNavigationProvider = useRef("");

  // Wait for an accepted frame, not merely an open socket. After startup, retain
  // the dashboard on disconnect so stale/missing states stay visible during recovery.
  useEffect(() => {
    if (telemetry.lastSequence !== null) setTelemetryStarted(true);
  }, [telemetry.lastSequence]);
  const waitingForTelemetry = source === "websocket" && !telemetryStarted;
  const startupStatus = !waitingForTelemetry
    ? null
    : telemetry.connectionState === "connected"
      ? "WAITING FOR TELEMETRY"
      : "CONNECTING TO LOCAL TELEMETRY";

  // Fit 1920x720 cluster cleanly into any viewport (1:1 pixel-perfect on Pi 5 1920x720)
  useEffect(() => {
    const updateScale = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const nextScale = Math.min(vw / CLUSTER_WIDTH, vh / CLUSTER_HEIGHT);
      setScale(nextScale > 0 ? nextScale : 1);
    };
    updateScale();
    window.addEventListener("resize", updateScale);
    return () => window.removeEventListener("resize", updateScale);
  }, []);

  // Ford-inspired ignition startup sweep (0 -> max -> 0) + telltale lamp check
  useEffect(() => {
    let rafId = 0;
    const startTime = performance.now();
    setStartupActive(true);
    setLampCheck(true);

    const animate = (now: number) => {
      const elapsed = now - startTime;
      if (elapsed >= STARTUP_DURATION_MS) {
        setStartupActive(false);
        setSweepProgress(null);
        setLampCheck(false);
        return;
      }

      // Lamp check stays illuminated during the first 1.85s
      setLampCheck(elapsed < 1850);

      // Needle sweep runs from 0.45s to 2.25s (0 -> 1 -> 0 smooth sine curve)
      if (elapsed < 450) {
        setSweepProgress(0);
      } else if (elapsed <= 2250) {
        const norm = (elapsed - 450) / 1800;
        setSweepProgress(Math.sin(norm * Math.PI));
      } else {
        setSweepProgress(null);
      }

      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(rafId);
  }, [startupKey]);

  const replayStartup = useCallback(() => {
    setStartupKey((k) => k + 1);
  }, []);

  const cycleTripMode = useCallback(() => {
    setTripModeIndex((i) => (i + 1) % TRIP_MODES.length);
  }, []);

  const navigateOffline = useCallback((action: NavigationAction) => {
    setTripModeIndex(index => navigationTripIndex(index, action, TRIP_MODES.length));
  }, []);

  useEffect(() => {
    if (previousNavigationProvider.current !== telemetry.providerId ||
      (telemetry.lastSequence !== null && previousNavigationSequence.current !== null && telemetry.lastSequence < previousNavigationSequence.current)) {
      navigationEvents.current.clear();
    }
    previousNavigationProvider.current = telemetry.providerId;
    previousNavigationSequence.current = telemetry.lastSequence;
    for (const event of telemetry.canDiagnostics?.events ?? []) {
      const identity = `${event.id}:${event.timestamp}`;
      if (navigationEvents.current.has(identity)) continue;
      navigationEvents.current.add(identity);
      if (localReplayNavigationAllowed(navigationEnabled, telemetry.providerId, telemetry.dataOrigin, wsUrl)) navigateOffline(event.action);
    }
    if (navigationEvents.current.size > 1024) navigationEvents.current = new Set([...navigationEvents.current].slice(-512));
  }, [telemetry.canDiagnostics, telemetry.lastSequence, telemetry.providerId, telemetry.dataOrigin, navigationEnabled, wsUrl, navigateOffline]);

  // Keyboard shortcuts for bench testing without cluttering cluster UI
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (e.defaultPrevented || e.repeat || e.ctrlKey || e.altKey || e.metaKey || target?.closest("input, textarea, select, button, [contenteditable=true]")) return;
      const key = e.key.toLowerCase();
      if (key === "d") {
        setDevOpen((prev) => !prev);
      } else if (key === "t") {
        cycleTripMode();
      } else if (key === "r") {
        replayStartup();
      } else if (key === "arrowleft" || key === "arrowup" || key === "arrowright" || key === "arrowdown" || key === "enter") {
        e.preventDefault();
        navigateOffline(key === "enter" ? "ok" : key.slice(5) as NavigationAction);
      } else if (THEME_KEYS[key]) {
        setTheme(THEME_KEYS[key]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cycleTripMode, replayStartup, setTheme, navigateOffline]);

  // Only the main-display summary excludes hidden signals; inspector/provider counts stay intact.
  // shiftHint has no independently counted signal record in the telemetry schema.
  const hiddenSignals = [telemetry.boostPsi, telemetry.gear];
  const displayFaultCount =
    telemetry.faultCount - hiddenSignals.filter((signal) => signal.status === "invalid").length;
  const displayStaleCount =
    telemetry.staleCount - hiddenSignals.filter((signal) => signal.status === "stale").length;
  const displayMissingCount =
    telemetry.missingCount - hiddenSignals.filter((signal) => signal.status === "missing").length;
  const displayHealth =
    telemetry.connectionState !== "connected"
      ? "disconnected"
      : displayFaultCount > 0
        ? "fault"
        : displayStaleCount + displayMissingCount > 0
          ? "degraded"
          : "healthy";

  const faultSummary =
    displayHealth === "disconnected"
      ? "TELEMETRY DISCONNECTED"
      : displayFaultCount > 0
        ? `SIGNAL FAULT (${displayFaultCount})`
        : displayStaleCount > 0
          ? `STALE DATA (${displayStaleCount})`
          : displayMissingCount > 0
            ? `MISSING SIGNAL (${displayMissingCount})`
            : null;

  const activeTripMode = TRIP_MODES[tripModeIndex] ?? "tripA";

  return (
    <main
      ref={stageRef}
      data-cluster-theme={theme}
      className="relative flex items-center justify-center w-screen h-dvh overflow-hidden bg-cluster-bg text-cluster-fg"
    >
      {/* 1920 x 720 True Automotive Instrument Cluster Frame */}
      <div
        style={{
          width: `${CLUSTER_WIDTH}px`,
          height: `${CLUSTER_HEIGHT}px`,
          transform: `scale(${scale})`,
          transformOrigin: "center center",
        }}
        className="relative shrink-0 flex flex-col justify-between bg-cluster-bg overflow-hidden"
      >
        {/* Subtle automotive glass hood vignette */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse 90% 80% at 50% 50%, transparent 55%, oklch(0.015 0.004 250 / 0.85) 100%)",
          }}
        />

        {/* Top Factory Warning Light Strip */}
        <WarningLightBar
          warnings={telemetry.warnings}
          lampCheck={lampCheck}
          overallHealth={displayHealth}
          faultSummary={faultSummary}
        />

        {/* Traditional Dual-Dial Instrument Layout: Tachometer | Center MFD | Speedometer */}
        <div className="relative z-10 flex items-center justify-between px-12 flex-1">
          <TachometerGauge
            rpm={telemetry.rpm}
            coolantTempC={telemetry.coolantTempC}
            sweepProgress={sweepProgress}
          />

          <CenterMfd
            speedMph={telemetry.speedMph}
            outsideTempC={telemetry.outsideTempC}
            ignitionStatus={telemetry.ignitionStatus}
            headlightStatus={telemetry.headlightStatus}
            cruiseControlStatus={telemetry.cruiseControlStatus}
            autoStartStopStatus={telemetry.autoStartStopStatus}
            doors={telemetry.doors}
            messages={telemetry.messages}
            trip={telemetry.trip}
            tripCounters={telemetry.tripCounters}
            tripMode={activeTripMode}
            onCycleTripMode={cycleTripMode}
            theme={theme}
            dataOrigin={telemetry.dataOrigin}
            sweepProgress={sweepProgress}
          />

          <SpeedometerGauge
            speedMph={telemetry.speedMph}
            fuelLevelPct={telemetry.fuelLevelPct}
            rangeMiles={telemetry.rangeMiles}
            sweepProgress={sweepProgress}
          />
        </div>

        {/* Bottom subtle bezel trim line */}
        <div className="h-[18px] w-full flex items-center justify-center border-t border-cluster-bezel/40">
          <div
            className="h-[2px] w-[420px] rounded-full opacity-50"
            style={{ backgroundColor: "var(--cluster-accent)" }}
          />
        </div>

        {/* Ford-inspired Ignition Startup Animation */}
        <StartupOverlay key={startupKey} visible={startupActive || waitingForTelemetry} status={startupStatus} />
      </div>

      {/* Unobtrusive Corner Bench-Testing Drawer Trigger (also toggled via 'D' key) */}
      <button
        type="button"
        onClick={() => setDevOpen(true)}
        aria-label="Open Bench Testing Console"
        className="fixed bottom-3 right-3 z-40 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-cluster-surface/60 hover:bg-cluster-surface border border-cluster-bezel/70 text-[11px] font-semibold tracking-wider uppercase text-cluster-muted hover:text-cluster-fg opacity-45 hover:opacity-100 transition-opacity"
      >
        <SlidersHorizontal className="w-3.5 h-3.5" />
        <span>Bench</span>
      </button>

      <DeveloperPanel
        open={devOpen}
        onClose={() => setDevOpen(false)}
        onReplayStartup={replayStartup}
        navigationEnabled={navigationEnabled}
        onNavigationEnabledChange={setNavigationEnabled}
      />
    </main>
  );
}
