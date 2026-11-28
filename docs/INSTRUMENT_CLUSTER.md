# 2017 Ford Focus Mk3.5 Zetec 1.0 EcoBoost — Digital Instrument Cluster Prototype

Offline-first, bench-testable 1920 × 720 automotive digital instrument cluster built with React, TypeScript, Vite, and hardware-friendly SVG gauges optimised for Raspberry Pi 5.

## Architecture Overview

Telemetry ingestion, validation, and physics simulation are strictly separated from UI rendering:

```text
  [EcoBoostSimulator] ──┐
  [WS Loopback (JSON)] ─┼─▶ [validator.ts] ─▶ [TelemetryProvider (60 Hz)] ─▶ [InstrumentCluster UI]
  [WebSocket Client]  ──┘     │                                                ├── WarningLightBar
                              ├─ Range & Type Validation (invalid)             ├── TachometerGauge (+ Coolant)
                              ├─ Null/Undefined Detection (missing)            ├── CenterMfd (MPH, Gear, Trip)
                              └─ Watchdog Staleness Timer (stale)              └── BoostFuelGauge (+ Range)
```

### Directory Structure

- `src/telemetry/types.ts` — Canonical telemetry contracts, `SignalValue<T>`, warning lights, themes, and fault injection types.
- `src/telemetry/validator.ts` — Pure validation and staleness detection engine. Every signal carries `{ value, raw, status, updatedAt, ageMs, reason }`.
- `src/telemetry/simulator.ts` — 1.0 EcoBoost (125 PS, 6-speed B6 manual) physics simulator with realistic gear ratios, turbo spool lag, thermostat warm-up, fuel economy, and fault injection.
- `src/telemetry/websocket-client.ts` — Auto-reconnecting WebSocket client for local CAN-bus / OBD-II bridges.
- `src/telemetry/provider.tsx` — React context running a `requestAnimationFrame`-aligned 60 FPS loop and a 250 ms staleness watchdog for WebSocket mode.
- `src/components/cluster/` — Reusable, memoised SVG gauges, Center MFD, factory telltale strip, Ford-inspired ignition startup animation, and slide-over bench-testing console.

## Data Integrity & Stale/Invalid/Missing Rules

The cluster **never silently displays outdated or invalid readings as current**:

| Signal | Valid Range | Stale Timeout | Fault Behaviour |
| --- | --- | --- | --- |
| `speedMph` | `0..160` MPH | `1500 ms` | Displays `---` and pulsing `SPEED SIGNAL STALE / INVALID / MISSING` |
| `rpm` | `0..8000` RPM | `1500 ms` | Drops & dims needle, clears arc, displays `----` + status |
| `boostPsi` | `-15..25` PSI | `1500 ms` | Drops & dims needle, clears arc, displays `--.-` + status |
| `gear` | `P, R, N, 1..6` | `1500 ms` | Replaces gear numeral with `-` in warning outline |
| `coolantTempC` | `-40..150` °C | `5000 ms` | Clears arc, displays `--°C` + status |
| `fuelLevelPct` | `0..100` % | `5000 ms` | Clears arc, displays `FUEL STALE/INVALID/MISSING` |
| `rangeMiles` | `0..999` MI | `5000 ms` | Displays `--- MI` |
| `outsideTempC` | `-40..65` °C | `10000 ms` | Displays `--.-°C` + status |

## WebSocket Telemetry Protocol

Select **Live WebSocket** in the Bench Testing Console (`D` key) and point to the local Python FastAPI backend (`backend/run.py`) at `ws://localhost:8765/ws/telemetry`.

Send UTF-8 JSON frames at 20–60 Hz:

```json
{
  "timestamp": 1735689600000,
  "speedMph": 48.2,
  "rpm": 2180,
  "boostPsi": 6.4,
  "coolantTempC": 90.0,
  "fuelLevelPct": 68.5,
  "rangeMiles": 318,
  "outsideTempC": 13.5,
  "gear": "4",
  "shiftHint": "none",
  "warnings": {
    "checkEngine": false,
    "lowFuel": false,
    "turnLeft": false,
    "turnRight": false
  },
  "trip": {
    "odometerMiles": 48240.2,
    "tripAMiles": 25.6,
    "tripBMiles": 268.3,
    "avgMpg": 47.4,
    "instantMpg": 52.1,
    "avgSpeedMph": 38,
    "driveTimeSec": 2410
  }
}
```

## Keyboard Shortcuts (Bench Testing)

- `D` — Open / close the Bench Testing Console drawer
- `1` / `2` / `3` / `4` — Switch themes (`Normal`, `Sport`, `Eco`, `Night`)
- `T` — Cycle Trip Computer (`Trip A`, `Trip B`, `Fuel Economy`, `Odometer`)
- `R` — Replay Ford-inspired ignition startup sweep & telltale lamp check

## Raspberry Pi 5 Deployment Notes (1920 × 720 Kiosk)

1. Build the static bundle offline: `bun run build`
2. Serve locally on the Pi 5 (e.g. `bun run preview -- --host 127.0.0.1 --port 4173` or Nginx).
3. Launch Chromium in GPU-accelerated full-screen kiosk mode on the 1920 × 720 bar display:

```bash
chromium-browser \
  --kiosk \
  --app=http://127.0.0.1:4173 \
  --window-size=1920,720 \
  --window-position=0,0 \
  --enable-gpu-rasterization \
  --enable-zero-copy \
  --ignore-gpu-blocklist \
  --noerrdialogs \
  --disable-infobars \
  --incognito
```

All gauges use lightweight pure SVG paths and CSS `transform` rotation with `React.memo`, avoiding heavy canvas/WebGL shaders or cloud dependencies so Raspberry Pi 5 maintains a steady 60 FPS offline.