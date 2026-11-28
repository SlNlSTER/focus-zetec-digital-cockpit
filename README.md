# 2017 Ford Focus Mk3.5 Zetec 1.0 EcoBoost — Digital Instrument Cluster

Offline-first, bench-testable **1920 × 720** automotive digital instrument cluster prototype built with React, TypeScript, Vite, SVG gauges, and a modular **Python FastAPI** read-only telemetry backend (`ws://localhost:8765/ws/telemetry`), optimised for **Raspberry Pi 5**.

> **Read-Only Bench Prototype Notice:** All telemetry in this version is **simulated** (`dataOrigin: "simulated"`) and strictly separated from any future live vehicle telemetry provider. No vehicle control commands, CAN-bus writes, or direct vehicle communication are implemented.

---

## Architecture

Telemetry generation, transport, validation, and UI rendering are strictly decoupled:

```text
┌─────────────────────────────────────────┐       ws://localhost:8765/ws/telemetry
│ Python FastAPI Backend (backend/)       │       (JSON frames, read-only, 1-60 Hz)
│                                         │ ────────────────────────────────────────┐
│  app/providers/base.py                  │                                         │
│    ▲  (TelemetryProvider ABC, read-only)│                                         ▼
│  app/providers/simulated.py             │                          ┌──────────────────────────────────┐
│    (SimulatedEcoBoostProvider)          │                          │ React / Vite Cluster (src/)      │
│    dataOrigin = "simulated"             │                          │                                  │
└─────────────────────────────────────────┘                          │  src/telemetry/                  │
                                                                     │   ├── websocket-client.ts        │
  Local Offline Fallbacks (zero backend required):                   │   ├── simulator.ts (in-browser)  │
  • Browser Simulator (60 Hz)                                        │   ├── validator.ts               │
  • Offline WS Loopback (JSON serialize/deserialize)                 │   └── provider.tsx               │
                                                                     │          │                       │
                                                                     │          ▼ (SignalValue<T>)      │
                                                                     │  src/components/cluster/         │
                                                                     │   ├── InstrumentCluster.tsx      │
                                                                     │   ├── TachometerGauge.tsx        │
                                                                     │   ├── CenterMfd.tsx              │
                                                                     │   ├── BoostFuelGauge.tsx         │
                                                                     │   ├── WarningLightBar.tsx        │
                                                                     │   ├── StartupOverlay.tsx         │
                                                                     │   └── DeveloperPanel.tsx         │
                                                                     └──────────────────────────────────┘
```

### Separation of Simulated vs. Future Vehicle Telemetry

- Every backend provider implements the read-only `TelemetryProvider` abstract base class in `backend/app/providers/base.py`.
- The current provider (`SimulatedEcoBoostProvider` in `backend/app/providers/simulated.py`) tags every frame with `"dataOrigin": "simulated"` and `"providerId": "simulated-focus-mk35-ecoboost"`.
- Future hardware telemetry adapters (for example, a read-only SocketCAN or OBD-II reader on Raspberry Pi) can implement `TelemetryProvider` with `data_origin = "vehicle"` without changing the WebSocket protocol, validator, or UI.
- The frontend surfaces the active `dataOrigin` (`SIMULATED DATA`, `VEHICLE DATA`, or `UNLABELLED`) inside the Bench Testing Console.

---

## Features

- **1920 × 720 Automotive Layout**: Deep-black three-pod instrument cluster that scales 1:1 on a 1920 × 720 bar display and proportionally on desktop/mobile without website navigation or headers.
- **60 FPS SVG Gauges**:
  - Animated Tachometer (0–7,000 RPM, 6,250 RPM redline) with integrated Coolant Temperature sub-gauge (50–130 °C).
  - Digital Speedometer in MPH, Gear Indicator (`P`/`R`/`N`/`1`–`6`) with EcoBoost shift prompts, Outside Temperature (with `ICE` alert ≤ 4 °C), Clock, and interactive Trip Computer (`Trip A`, `Trip B`, `Fuel Economy`, `Odometer`).
  - Turbo Boost Gauge (-10 to +20 PSI) with integrated Fuel Level sub-gauge and Estimated Range (miles).
- **Factory Warning Lights**: 13 backlit ISO telltales (Left/Right Turn, MIL/Check Engine, Oil Pressure, Battery, Coolant Overtemp, ABS, ESC/Traction, TPMS, Seatbelt, Parking Brake, Low Fuel, High Beam).
- **Four Cluster Themes**: `Normal` (Ford Ice Blue), `Sport` (Performance Red), `Eco` (Emerald), and `Night` (Low-Glare Dimmed).
- **Ford-Inspired Startup Sequence**: Ignition-on emblem glow, synchronized 0 → max → 0 needle sweep, and full telltale lamp check.
- **Signal Validity & Freshness Monitoring**: Every signal is tracked as `valid`, `stale`, `invalid`, or `missing`. Stale or invalid readings are never silently displayed as current—gauges clear their active arcs, dim needles, and display explicit fault/stale indicators.
- **Developer Bench Testing Console**: Toggle with `D` or the bottom-right **Bench** button to switch themes, switch sources (`Simulator`, `WS Loopback`, `Live WebSocket`), configure the WebSocket URL, override every gauge, inject stale/invalid/missing faults per signal, toggle all 13 warning lights, and replay the startup animation.

---

## Quick Start

### 1. Run the Frontend (React + Vite)

```bash
bun install
bun run dev
```

Open the local preview URL. By default the cluster runs with the built-in offline browser simulator so it works immediately with zero external dependencies.

### 2. Run the Python FastAPI Telemetry Backend

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python run.py
```

The backend starts on `http://localhost:8765`:
- Health check: `GET http://localhost:8765/health`
- WebSocket stream: `ws://localhost:8765/ws/telemetry`
  - Optional query parameters: `?scenario=city|motorway|spirited|idle|coldStart&hz=30` (1–60 Hz)

In the cluster UI, press `D` to open the **Bench Testing Console**, select **Live WebSocket**, and confirm the endpoint is set to `ws://localhost:8765/ws/telemetry`. If the backend stops or restarts, the client automatically reconnects with exponential backoff while marking signals stale once their freshness window expires.

---

## Telemetry Payload Schema & Freshness Rules

Example JSON frame emitted by `ws://localhost:8765/ws/telemetry`:

```json
{
  "timestamp": 1735689600000,
  "sequence": 42,
  "dataOrigin": "simulated",
  "providerId": "simulated-focus-mk35-ecoboost",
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
    "oilPressure": false,
    "battery": false,
    "abs": false,
    "tractionControl": false,
    "tpms": false,
    "seatbelt": false,
    "parkingBrake": false,
    "highBeam": false,
    "coolantTemp": false,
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

| Signal | Valid Range | Stale Timeout | Fault Behaviour |
| --- | --- | --- | --- |
| `speedMph` | `0..160` MPH | `1500 ms` | Displays `---` and `SPEED SIGNAL STALE / INVALID / MISSING` |
| `rpm` | `0..8000` RPM | `1500 ms` | Drops & dims needle, clears arc, displays `----` + status |
| `boostPsi` | `-15..25` PSI | `1500 ms` | Drops & dims needle, clears arc, displays `--.-` + status |
| `gear` | `P, R, N, 1..6` | `1500 ms` | Displays `-` in warning outline |
| `coolantTempC` | `-40..150` °C | `5000 ms` | Clears arc, displays `--°C` + status |
| `fuelLevelPct` | `0..100` % | `5000 ms` | Clears arc, displays `FUEL STALE / INVALID / MISSING` |
| `rangeMiles` | `0..999` MI | `5000 ms` | Displays `--- MI` |
| `outsideTempC` | `-40..65` °C | `10000 ms` | Displays `--.-°C` + status |

---

## Keyboard Shortcuts

- `D` — Toggle Bench Testing Console
- `1` / `2` / `3` / `4` — Switch themes (`Normal`, `Sport`, `Eco`, `Night`)
- `T` — Cycle Trip Computer (`Trip A`, `Trip B`, `Fuel Economy`, `Odometer`)
- `R` — Replay Ford-inspired ignition startup sweep

---

## Testing

Frontend unit tests (Vitest):

```bash
bunx vitest run
```

Backend unit & WebSocket tests (pytest):

```bash
cd backend
pip install -r requirements.txt pytest httpx
pytest
```

---

## Raspberry Pi 5 Offline Deployment (1920 × 720)

1. **Install and run the FastAPI telemetry backend locally** (zero cloud dependencies):
   ```bash
   cd backend
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   TELEMETRY_HOST=127.0.0.1 TELEMETRY_PORT=8765 python run.py
   ```
2. **Build and serve the static frontend locally**:
   ```bash
   bun run build
   bun run preview -- --host 127.0.0.1 --port 4173
   ```
3. **Launch Chromium in GPU-accelerated 1920 × 720 kiosk mode**:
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

See `docs/INSTRUMENT_CLUSTER.md` for additional design and bench-testing notes.