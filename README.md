# Focus Mk3.5 Zetec 1.0 EcoBoost — Digital Instrument Cluster

Standalone **1920 × 720** offline telemetry development platform inspired by the 2017 Ford Focus Mk3.5 Zetec 1.0 EcoBoost: React 19, TypeScript, TanStack Start/Vite and SVG gauges, with a separate **Python FastAPI** read-only telemetry server. The instrument layout, themes, and startup animation are preserved.

> **Not a road-use instrument cluster.** Every implemented provider is simulated or recorded offline. No direct OBD-II/CAN communication, module programming, vehicle actuation, login, database, or cloud service is implemented. External transport does not mean real vehicle data. Simulated and recorded data are strictly labelled and never presented as live vehicle data.

## Architecture

```text
Browser simulator / JSON loopback ─┐
Offline recorded CSV / JSON player ├─> validator ─> telemetry context ─> SVG cluster + Inspector
Local FastAPI simulated/recorded  ─┘       │
         ws://localhost:8765/ws/telemetry  ├─ per-sample timestamp/validity
                                          ├─ frame sequence/order checks
                                          └─ numeric, status, warning, door, trip & message freshness
```

- `backend/app/models.py`: strict nullable schemas and measurement metadata.
- `backend/app/providers/base.py`: read-only provider interface; no command methods.
- `backend/app/providers/simulated.py`: deterministic 1.0 EcoBoost bench simulator (`dataOrigin="simulated"`).
- `backend/app/providers/recorded.py`: CSV/JSON recorded telemetry provider with signal mapping, unit conversion, independent timestamps, and forced `dataOrigin="recorded"`.
- `backend/app/main.py`: bounded, origin-validated WebSocket transport and `/health`.
- `src/telemetry/types.ts`, `validator.ts`: browser-safe wire types and pure runtime validation.
- `src/telemetry/recording-mapper.ts`, `synthetic-recordings.ts`: offline CSV/JSON import, mapping engine, and bundled synthetic recordings.
- `src/telemetry/signal-catalog.ts`: metadata and diagnostic-source classification for every measurement.
- `src/telemetry/websocket-client.ts`: bounded retry, connection timeout, silent-stream recovery, and session epochs.
- `src/telemetry/provider.tsx`: telemetry rendering state and guarded bench controls.
- `recordings/`: sample offline CSV and JSON recordings for bench testing and backend replay (`?recording=focus-city-commute.json`).
- `deploy/`: static frontend server, Chromium launcher and systemd restart policies.

## Local quick start

Requirements: Python **3.11–3.13**, Bun **1.4.4**, an up-to-date Chromium browser, and a 64-bit OS. The pinned native Python dependencies require wheels for your Python version and CPU architecture.

```bash
# From the repository root, with internet available for this one-time installation:
bun install --frozen-lockfile
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements.txt
backend/.venv/bin/python backend/run.py
```

In another terminal:

```bash
bun run dev -- --host 127.0.0.1 --port 8080
```

Open `http://127.0.0.1:8080/?source=websocket`. `/health` is available at `http://127.0.0.1:8765/health`. The WebSocket endpoint is `ws://localhost:8765/ws/telemetry`; optional parameters are `scenario=idle|city|motorway|spirited|coldStart`, `recording=<filename>` (from `recordings/`), and `hz=1..60` (default city, 30 Hz).

### Windows PowerShell (local offline backend & tests)

Run these commands from the repository root in PowerShell:

```powershell
# 1. Create the virtual environment and install backend runtime + test dependencies
py -m venv backend\.venv
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements-test.txt

# 2. Run the automated backend test suite
backend\.venv\Scripts\python.exe -m pytest backend\tests\test_telemetry_backend.py -v

# 3. Start the backend in default simulated mode (127.0.0.1:8765)
backend\.venv\Scripts\python.exe backend\run.py

# Optional: Start the backend streaming the synthetic CSV recording by default
$env:TELEMETRY_RECORDING = "focus-bench-synthetic.csv"
backend\.venv\Scripts\python.exe backend\run.py

# To switch back to simulated mode in the same PowerShell session:
Remove-Item Env:TELEMETRY_RECORDING -ErrorAction SilentlyContinue
```

In a second PowerShell window, verify `/health` and stream the synthetic recording over WebSocket:

```powershell
Invoke-RestMethod http://127.0.0.1:8765/health

# Or connect the dashboard to a specific recording without restarting the backend:
# ws://127.0.0.1:8765/ws/telemetry?recording=focus-bench-synthetic.csv&rate=1.0&loop=true
```

Without `?source=websocket`, the first visit uses the browser simulator. Later visits retain the last manually selected source and endpoint in the local browser profile. An external connection failure **never changes the source to simulation**. The source query parameter can explicitly select `websocket`, `simulator`, `recorded`, or `ws-loopback`, including when saved preferences differ.

An explicit `ws` query parameter overrides the saved endpoint for that launch without changing saved preferences. The standalone launchers always select the loopback backend explicitly, so an old endpoint in a browser profile cannot silently redirect the kiosk. Example: `http://127.0.0.1:4173/?source=websocket&ws=ws%3A%2F%2F127.0.0.1%3A8765%2Fws%2Ftelemetry`.

## Standalone Windows offline kiosk

### One-time preparation (before disconnecting)

Use Windows 10/11, Python 3.11–3.13 and an installed Edge or Chrome browser. Build on a connected development machine, or transfer an already prepared release with `frontend/index.html`, the complete `frontend/assets/`, `backend/`, `deploy/` and `recordings/`. Do not transfer virtual environments between machines/operating systems. The runtime never builds, installs packages, downloads recordings, or requires Bun/Node.

From the repository root in PowerShell:

```powershell
bun install --frozen-lockfile
bun run build
# Set this to the emitted STATIC directory reported by the build, not a server bundle.
$StaticDirectory = "dist\client"
if (-not (Test-Path "$StaticDirectory\index.html") -or -not (Test-Path "$StaticDirectory\assets")) {
    throw "Select the actual prerendered directory (dist/client, .output/public or .output/client)."
}
New-Item -ItemType Directory -Force frontend | Out-Null
Copy-Item "$StaticDirectory\*" frontend -Recurse -Force
py -m venv backend\.venv
# Download on Windows with the SAME Python version/architecture as the target.
backend\.venv\Scripts\python.exe -m pip download --only-binary=:all: --dest wheelhouse -r backend\requirements-test.txt
# This installation also works disconnected once wheelhouse is transferred.
backend\.venv\Scripts\python.exe -m pip install --no-index --find-links=wheelhouse -r backend\requirements-test.txt
```

For a release transfer, include `frontend`, `backend` (without `.venv`/caches), `deploy`, `recordings`, `wheelhouse` and this README; create the virtual environment on the target. Windows wheels are not Raspberry Pi wheels. Ensure Edge/Chrome and OS updates are installed before going offline. Disable network adapters for a fully isolated bench; the app itself uses only local assets and loopback traffic.

### Single startup command

```powershell
# Simulated backend, production frontend and fullscreen kiosk, all started together:
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\deploy\start-windows.ps1

# Recorded backend; original timestamps, nullable signals and RECORDED label retained:
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\deploy\start-windows.ps1 -Recording focus-bench-synthetic.csv -Rate 1
# Supported rate choices: 0.5, 1, 2
```

The bypass applies only to this invocation of the reviewed local script; it does not change system execution policy. Optional `-FrontendDirectory "C:\Focus\frontend"` and `-BrowserPath "C:\...\chrome.exe"` select explicit installations. Artifact auto-detection requires `index.html` **and** `assets/`; an occupied port 4173 or 8765 is refused instead of taking over another session. Close older development backend sessions first.

The script supervises its own backend and static server, restarting crashed services after two seconds. Chromium has a dedicated profile under `logs/offline/kiosk-profile` and opens without address bars/browser controls. Startup waits for the frontend, not the backend. The existing Ford startup screen remains until an accepted telemetry frame arrives. A socket opening or malformed frame does not dismiss it. After the first frame, later disconnections leave the normal dashboard visible: missing values remain missing, expired values become stale/unavailable, and the last validated **SIMULATED/RECORDED** origin remains visible. Automatic WebSocket retries restore readings; there is no simulator fallback.

Keep the launching PowerShell window open. Logs are `logs/offline/backend.log`, `frontend.log` and `kiosk.log`. To launch at Windows sign-in, create a shortcut in your user Startup folder (`Win+R`, `shell:startup`) targeting `powershell.exe` with arguments `-NoProfile -ExecutionPolicy Bypass -File "C:\Focus\deploy\start-windows.ps1"` (replace the installation path). Kiosk startup requires an interactive desktop session; a task running while signed out will not show the display.

### Clean exit and shutdown

Close the dedicated kiosk with **Alt+F4**, or press **Ctrl+C** in the launching PowerShell window. Alternatively, in another PowerShell window:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\deploy\start-windows.ps1 -Stop
```

This closes only the owned kiosk and services, requests graceful shutdown, and force-stops only their process trees if they do not exit within the grace period. Unrelated browser windows are not closed. The launcher does **not** power off Windows; after it reports the bench session stopped, use the normal Start → Power → Shut down action. Do not close the terminal forcibly or cut power to exit.

```powershell
# Local automated checks after offline test dependencies are installed:
backend\.venv\Scripts\python.exe -m pytest backend\tests deploy\tests -q
# Frontend tests require the cached development dependencies, not just the release:
bunx vitest run --maxWorkers=2
```

An HTTPS-hosted preview may block insecure local WebSockets or local-network access. Run the dashboard locally over HTTP for offline Pi testing; the Python server is not deployed by publishing the web app.

## Bench testing and isolation

Press **D**, or open **Bench**, to access the console with three tabs: **Controls**, **Recordings**, and **Inspector**. Theme selection and connection settings remain available. To change a simulated measurement, choose **Simulator** or **WS Loopback**, then check **Enable bench-testing overrides**.

- Overrides, fault injections, warning overrides, scenario changes, feed freeze, trip resets and custom injected frames are guarded in the provider, not just disabled in the UI.
- External WebSocket mode and Recorded Playback mode cannot enable simulator injection.
- **Recordings** tab loads bundled offline synthetic recordings or imported CSV/JSON files, with playback controls (play/pause, restart, loop, 0.5x–2x) and an interactive signal mapping editor (source ID, timestamp column/format, missing-value tokens, per-column unit conversion, and independent timestamp columns).
- **Inspector** tab lists every available measurement, its current value, unit, origin (`simulated` / `recorded` / `vehicle` / `unknown`), diagnostic classification (`OBD-II` / `FORD` / `CALC`), timestamp, age, and validity status, plus structured vehicle warning messages.
- Changing sources or disabling bench testing clears overrides, injected faults, warning overrides and feed freeze. Bench testing is never enabled automatically on reload.
- Warning overrides cycle **AUTO → ON → OFF → UNKNOWN → ON**. UNKNOWN produces null, not false.
- Feed freeze intentionally stops measurement freshness; the existing stale-data indicators appear without fabricated readings.
- **T** cycles Trip A / Trip B / fuel economy / odometer; **1–4** select themes; **R** replays the clearly decorative ignition/lamp-check sequence.

## Protocol and measurement integrity

Each frame must be a JSON object with a positive, safe-integer UTC epoch-millisecond `timestamp` and a nonnegative, safe-integer `sequence`. Backend providers must also supply explicit `dataOrigin` and `providerId`. The browser labels absent/unrecognised external origins **UNKNOWN**, never simulated.

```json
{
  "timestamp": 1795885200000,
  "sequence": 42,
  "dataOrigin": "simulated",
  "providerId": "simulated-focus-mk35-ecoboost",
  "speedMph": 48.2,
  "rpm": null,
  "gear": "4",
  "signalTimestamps": { "speedMph": 1795885199950, "rpm": 1795885200000, "gear": 1795885200000 },
  "signalValidity": { "speedMph": "valid", "rpm": "missing", "gear": "valid" },
  "warnings": { "checkEngine": false, "oilPressure": null },
  "warningTimestamps": { "checkEngine": 1795885199900, "oilPressure": 1795885200000 },
  "warningValidity": { "checkEngine": "valid", "oilPressure": "missing" },
  "trip": { "odometerMiles": null, "avgMpg": null }
}
```

This is a partial/unavailable-data example, not a complete healthy frame. Other omitted values remain unavailable. Backend-generated frames include all measurement metadata keys. The backend represents unavailable warning/trip containers as null and nullable individual fields as null.

### Timestamp and validity rules

- Numeric/gear keys use `signalTimestamps` / `signalValidity`; all 13 warning keys use `warningTimestamps` / `warningValidity`; the seven trip fields use `tripTimestamps` / `tripValidity`.
- Timestamp entries are positive safe integers no later than the frame timestamp. Value validity is `valid`, `invalid`, or `missing`. A provider may mark a populated value invalid or unavailable; it cannot mark null valid in the backend schema.
- Legacy/flat frames without a metadata map timestamp all supplied samples at the frame timestamp. Once a timestamp map is supplied, omitted/invalid timestamps are untrustworthy and those samples are invalid. Missing validity entries defer to runtime value validation.
- Receipt time **never** makes an old sample current. Older per-sample timestamps are ignored; repeated timestamps retain their age. A changed value at the same sample timestamp is invalid.
- Explicitly missing/null values clear the reading immediately rather than carrying forward a prior measurement. Repeated null/omitted values never gain fabricated values.
- Duplicate/decreasing sequences, decreasing frame timestamps, malformed containers, missing ordering fields and timestamps over **1 second into the future** are rejected without updating last accepted frame time or measurements. Rejection counts/reasons are available in the console. Keep backend and browser clocks aligned.
- Sequence ordering resets only when a new WebSocket connection opens. This permits a restarted provider to begin at sequence 1 while old measurements retain their age until a new valid sample arrives.
- Warnings accept only literal booleans or null at runtime: `true` is active, `false` is confirmed inactive, and missing/null/invalid/stale is **unknown**. Unknown lamps show an amber `?`, never an off-state confirmation. The lamp-check animation temporarily illuminates telltales for visual bench inspection, not fault confirmation.
- All trip fields are nullable, validated and expire. Non-simulated data has **no odometer or economy defaults**; zero is a valid measurement and unavailable trip values display dashes.

| Measurement | Range / Values | Freshness window | Diagnostic classification | Reference / Notes |
| --- | --- | --- | --- | --- |
| Speed (`speedMph`) | 0–160 MPH | 1500 ms | Standard diagnostic (OBD-II) | SAE J1979 PID `0x0D` (km/h → mph) |
| Engine RPM (`rpm`) | 0–8000 RPM | 1500 ms | Standard diagnostic (OBD-II) | SAE J1979 PID `0x0C` |
| Intake MAP (`intakeMapKpa`) | 10–300 kPa | 1500 ms | Standard diagnostic (OBD-II) | SAE J1979 PID `0x0B` |
| Atmospheric pressure (`barometricPressureKpa`) | 50–120 kPa | 10000 ms | Standard diagnostic (OBD-II) | SAE J1979 PID `0x33` |
| Engine load (`engineLoadPct`) | 0–100 % | 1500 ms | Standard diagnostic (OBD-II) | SAE J1979 PID `0x04` |
| Throttle position (`throttlePositionPct`) | 0–100 % | 1500 ms | Standard diagnostic (OBD-II) | SAE J1979 PID `0x11` |
| Coolant temperature (`coolantTempC`) | −40–150 °C | 5000 ms | Standard diagnostic (OBD-II) | SAE J1979 PID `0x05` |
| Fuel tank level (`fuelLevelPct`) | 0–100 % | 5000 ms | Standard diagnostic (OBD-II) | SAE J1979 PID `0x2F` |
| Control module voltage (`controlModuleVoltageV`) | 6–18 V | 5000 ms | Standard diagnostic (OBD-II) | SAE J1979 PID `0x42` |
| Outside air temperature (`outsideTempC`) | −40–65 °C | 10000 ms | Standard diagnostic (OBD-II) | SAE J1979 PID `0x46` |
| Check engine MIL (`warnings.checkEngine`) | true / false / null | 1500 ms | Standard diagnostic (OBD-II) | SAE J1979 PID `0x01` MIL bit |
| Gear (`gear`) & shift hint (`shiftHint`) | P/R/N/1–6; up/down/none | 1500 ms | Manufacturer-specific (Ford) | HS-CAN PCM/IPC gear state |
| Ignition status (`ignitionStatus`) | off/accessory/on/crank | 1500 ms | Manufacturer-specific (Ford) | BCM/IPC ignition switch state |
| Headlight status (`headlightStatus`) | off/sidelights/dipped/auto/mainBeam | 5000 ms | Manufacturer-specific (Ford) | MS-CAN BCM lighting switch |
| Cruise control (`cruiseControlStatus`) | off/standby/active/limiter | 5000 ms | Manufacturer-specific (Ford) | HS-CAN PCM/IPC cruise state |
| Auto start-stop (`autoStartStopStatus`) | off/ready/active/inhibited | 5000 ms | Manufacturer-specific (Ford) | PCM start-stop supervisor |
| Safety & body warnings (18 lamps: oil, battery, coolant, ABS, ESC, TPMS, seatbelt, park brake, low fuel, high beam, front/rear fog, left/right turn, airbag, brake system, power steering, powertrain wrench) | true / false / null | 1500 ms | Manufacturer-specific (Ford) | Ford IPC/BCM/ABS/RCM/PSCM/PCM telltales |
| Door & boot status (`doors.*`) | true (open) / false / null | 5000 ms | Manufacturer-specific (Ford) | MS-CAN BCM door & tailgate latches |
| Odometer (`trip.odometerMiles`) | 0–9,999,999 mi | 10000 ms | Manufacturer-specific (Ford) | IPC non-volatile odometer |
| Structured warning messages (`messages`) | list of `{id, code, severity, title, detail, active, timestamp}` | 5000 ms | Manufacturer-specific (Ford) | IPC driver information message queue |
| Turbo boost (`boostPsi`) | −15–25 PSI | 1500 ms | Calculated estimate | Derived from `MAP − Barometric` (or Ford extended PID) |
| Estimated range (`rangeMiles`) | 0–999 mi | 5000 ms | Calculated estimate | Derived from tank capacity, fuel %, and rolling avg MPG |
| Trip A/B, avg/instant MPG, avg speed, drive time | 0–max | 10000 ms | Calculated estimate | Integrated from speed, fuel flow, and ignition-on time |

A 250 ms external-feed watchdog expires measurements even while disconnected. Overall pipeline health accounts for numeric, gear, warning and trip validity; an active, trustworthy warning is a vehicle telltale, not a broken telemetry pipeline.

### Reconnection behavior

Connection attempts time out after **5 seconds**; accepted-frame silence for **10 seconds** closes and retries a stalled stream. Invalid or duplicate frames cannot keep it alive. Retry intervals grow from **1.5 seconds** by a factor of 1.4, capped at **8 seconds**. A valid accepted frame resets backoff. Disposing the client clears timers and old socket handlers. Invalid endpoint configuration stops retries until corrected or **Reconnect** is selected.

## Backend safety and configuration

The default bind address is **127.0.0.1**, port **8765**. One worker enforces a default **4-connection** cap. A dedicated receive task detects disconnects and promptly releases slots, including cancellation and provider failure.

| Environment variable | Default |
| --- | --- |
| `TELEMETRY_HOST` | `127.0.0.1` |
| `TELEMETRY_PORT` | `8765` |
| `TELEMETRY_MAX_CONNECTIONS` | `4` |
| `TELEMETRY_ALLOWED_ORIGINS` | Exact HTTP localhost/127.0.0.1 origins on 8080, 5173, 4173 |

WebSocket origins are checked explicitly (CORS alone is insufficient). Missing, `null`, foreign or lookalike origins are denied. Restrict the origin list to the actual kiosk origin in deployment; do not use `*`. Origins are a browser safety boundary, **not authentication against other local processes**. Do not expose this prototype on a public network.

All inbound messages—including malformed JSON, binary messages, or proposed commands—are rejected with policy close **1008**. No client-to-server command protocol exists. Connection-cap denial uses **1013**; provider errors or invalid frame ordering close **1011** and log an error. Production Uvicorn settings limit inbound messages to **4096 bytes**, queue length **4**, and use ping/timeout **20 seconds**. Run exactly one worker; increasing workers would require a shared connection limiter.

## Reproducible offline Raspberry Pi 5 deployment

### A. Prepare a release while connected

Use **64-bit Raspberry Pi OS Bookworm**, Python **3.11**, systemd, Chromium, curl, and the Pi's graphical desktop. Install OS packages before disconnecting:

```bash
sudo apt update
sudo apt install python3 python3-venv chromium curl
```

Bun and development tools are required only on the build machine. Exact JavaScript resolutions are committed in `bun.lock`; direct and transitive backend runtime pins are in `backend/requirements.txt`, with test pins in `requirements-test.txt`. Record the OS image, architecture, Python/Bun versions and git revision with each release. System package versions depend on the chosen OS image; retain that image or its package archive for fully repeatable re-imaging.

On a connected build machine with the project source:

```bash
bun install --frozen-lockfile
bun run build
```

Prerendering is enabled for `/`. Locate the emitted static directory containing **both `index.html` and its assets** (the build reports its location). Depending on the build environment it can be `dist/client`, `.output/client`, or `.output/public`. Do not copy the worker/server bundle or serve a directory without `index.html`. Verify the selected artifact before transfer:

```bash
STATIC_DIR=dist/client # replace with the actual directory reported by your build
# Stop if prerender did not emit the document; do not substitute the repository index.
test -f "$STATIC_DIR/index.html"
mkdir -p release/frontend
cp -a "$STATIC_DIR"/. release/frontend/
cp -a backend deploy recordings release/
# Keep virtual environments and caches out of the release.
rm -rf release/backend/.venv release/backend/.pytest_cache release/backend/app/__pycache__ release/backend/tests/__pycache__ release/backend/app/providers/__pycache__
```

Create the **Python ARM64 wheelhouse on a connected Pi with the same OS/Python version as the target**, not an x86 laptop:

```bash
python3 -m venv /tmp/focus-wheel-builder
/tmp/focus-wheel-builder/bin/python -m pip download --only-binary=:all: \
  --dest release/wheelhouse -r backend/requirements.txt
(cd release && sha256sum wheelhouse/* > WHEELHOUSE.sha256)
```

All fonts are bundled locally (Exo 2 and IBM Plex Mono); there are no remote font/CDN requests. The static frontend runs without Bun, Node, or a cloud runtime. Once prepared, transfer `release/` via USB. Frontend build performance and the exact OS/ARM64 combination still require validation on your actual display and Pi; the web preview cannot measure Pi frame rate.

### B. Install on the offline Pi

```bash
sudo useradd --system --user-group --home-dir /opt/focus-cluster --no-create-home focus
sudo mkdir -p /opt/focus-cluster
sudo cp -a release/. /opt/focus-cluster/
(cd /opt/focus-cluster && sha256sum --check WHEELHOUSE.sha256)
sudo python3 -m venv /opt/focus-cluster/backend/.venv
sudo /opt/focus-cluster/backend/.venv/bin/python -m pip install --no-index \
  --find-links=/opt/focus-cluster/wheelhouse -r /opt/focus-cluster/backend/requirements.txt
sudo chmod +x /opt/focus-cluster/deploy/launch-kiosk.sh
sudo chmod -R a+rX /opt/focus-cluster
sudo cp /opt/focus-cluster/deploy/systemd/focus-telemetry.service /etc/systemd/system/
sudo cp /opt/focus-cluster/deploy/systemd/focus-frontend.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now focus-telemetry.service focus-frontend.service
curl --fail http://127.0.0.1:8765/health
curl --fail http://127.0.0.1:4173/ >/dev/null
```

The static server binds to 127.0.0.1 and fails visibly if its artifact is missing. Both services restart after failures with a 2-second delay. The service account needs no desktop login and the release files can remain root-owned/read-only.

### C. Automatic Chromium startup

As the **actual desktop user**, not root or the `focus` service account:

```bash
mkdir -p ~/.config/systemd/user
cp /opt/focus-cluster/deploy/systemd/focus-kiosk.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable focus-kiosk.service
# Import the current graphical session's display variables, then test startup:
systemctl --user import-environment DISPLAY WAYLAND_DISPLAY XAUTHORITY XDG_RUNTIME_DIR
systemctl --user start focus-kiosk.service
```

Enable desktop autologin on the Pi if unattended boot is needed. The desktop must start `graphical-session.target` and import display variables into the user manager. If your desktop does not, add this to its autostart configuration (for example `~/.config/autostart/focus-cluster.desktop`):

```ini
[Desktop Entry]
Type=Application
Name=Focus Bench Display
Exec=sh -c 'systemctl --user import-environment DISPLAY WAYLAND_DISPLAY XAUTHORITY XDG_RUNTIME_DIR; systemctl --user start focus-kiosk.service'
X-GNOME-Autostart-enabled=true
```

The launcher waits only for the frontend, then opens the local dashboard with explicit `source=websocket` and loopback `ws` parameters in 1920 × 720 kiosk mode. It **does not wait for a healthy backend**: the clean Ford startup screen remains until the first accepted frame. Later backend failures leave disconnected/stale/missing readings visible rather than hiding the problem behind a startup screen. A persistent dedicated Chromium profile saves bench preferences, but the launch endpoint overrides an old saved endpoint; do not use incognito. Chromium restarts after exit/crash with a 3-second delay. Configure display resolution and desktop power-saving on the Pi separately. All launch services use only loopback; no cloud runtime or vehicle hardware is needed.

### D. Simulated/recorded mode and clean shutdown on Raspberry Pi OS

The service defaults to simulated telemetry. For recorded mode, copy recordings into `/opt/focus-cluster/recordings` (included in the release above), then create a service override:

```bash
sudo mkdir -p /etc/systemd/system/focus-telemetry.service.d
printf '[Service]\nEnvironment=TELEMETRY_RECORDING=focus-bench-synthetic.csv\n' | \
  sudo tee /etc/systemd/system/focus-telemetry.service.d/recording.conf
sudo systemctl daemon-reload
sudo systemctl restart focus-telemetry
curl --fail http://127.0.0.1:8765/health
# Expect dataOrigin="recorded"; streaming keeps original source intervals and missing values.

# Return to simulated mode (remove only this recording override):
sudo rm /etc/systemd/system/focus-telemetry.service.d/recording.conf
sudo systemctl daemon-reload
sudo systemctl restart focus-telemetry
```

For 0.5x/2x playback during a bench session, change the endpoint in the Bench console to `ws://127.0.0.1:8765/ws/telemetry?recording=focus-bench-synthetic.csv&rate=2&loop=true`; the next kiosk launch resets to its explicit default local endpoint. Recordings are synthetic/offline only, never live vehicle data.

**Alt+F4 alone is not a permanent Pi exit** because systemd deliberately restarts the kiosk. Use another terminal or a desktop terminal on the Pi, as the actual desktop user:

```bash
# Stop prevents Restart=always from reopening the browser:
systemctl --user stop focus-kiosk.service
sudo systemctl stop focus-frontend.service focus-telemetry.service
# Optional, only after stopping the bench session:
sudo systemctl poweroff
```

To restart without a reboot: `sudo systemctl start focus-telemetry focus-frontend`, then `systemctl --user start focus-kiosk`. Services remain enabled for the next boot/sign-in. Never cut power as the normal exit method.

### E. Recovery and acceptance checklist

```bash
sudo systemctl status focus-telemetry focus-frontend
journalctl -u focus-telemetry -u focus-frontend -n 100 --no-pager
journalctl --user -u focus-kiosk -n 100 --no-pager
sudo systemctl restart focus-telemetry focus-frontend
systemctl --user restart focus-kiosk
```

1. Disconnect all networking and reboot: services and the kiosk should open from local files.
2. Confirm **SIMULATED**, correct gauges, and healthy telemetry when the local provider is available.
3. Stop the backend with `sudo systemctl stop focus-telemetry`: connection state becomes disconnected; fast readings/warnings become stale within their windows; trip values expire at 10 seconds. No simulator fallback occurs.
4. Start it again: automatic reconnection accepts sequence 1 on the new socket and restores validated values.
5. Test automatic process recovery with `sudo systemctl kill --signal=SIGKILL focus-telemetry`; systemd restarts it. Repeat for the frontend and `systemctl --user kill --signal=SIGKILL focus-kiosk`.
6. Validate 1920 × 720 framing, no overlapping text, legibility, gauge animation and sustained CPU/thermal behavior on the actual Pi. The prototype targets smooth 60 FPS, but hardware performance is not certified.

## Automated tests

```bash
bunx vitest run --maxWorkers=2
backend/.venv/bin/python -m pip install -r backend/requirements-test.txt
backend/.venv/bin/python -m pytest backend/tests deploy/tests -q
```

Tests cover unavailable/zero/out-of-range values, per-sample timestamps/validity, warning tri-state/type/freshness, nullable trip data, malformed/duplicate/out-of-order frames, simulator isolation, external-source persistence, connection timeouts, retry backoff/cancellation, crash/reconnection, origin denial, connection limits, disconnect slot cleanup and provider failure. For fully offline test runs also pre-download `requirements-test.txt` into the ARM64 wheelhouse and cache the JavaScript dev dependencies before disconnecting.

See `docs/INSTRUMENT_CLUSTER.md` for design notes. The bench prototype is neither production vehicle software nor a substitute for a certified physical instrument cluster.

## DigiCluster offline CAN decoding and replay

The supplied `can0_hs.json` and `can1_ms.json` are preserved unchanged under `backend/app/can/mappings/`. **They are ST/RS definitions, not validated Zetec mappings.** The separate `backend/app/can/compatibility.json` allowlist records software-tested extraction conventions, unit corrections and exclusions. See [the complete mapping audit](docs/CAN_MAPPING_AUDIT.md) for all 180 definitions, source networks, telemetry associations, statuses, ambiguity and checksums.

No hardware adapter, live vehicle connection, CAN transmission, diagnostic request/polling, outgoing IPC message, module control or mileage writing is implemented. The factory IPC must remain functional; this is a supplementary offline bench display. Existing simulator, CSV/JSON recordings, WebSocket and browser JSON-loopback modes are unchanged. Existing boost support remains, but the CAN provider never populates it.

### Recording format and explicit selection

Place CAN recordings in the existing root `recordings/` directory. This new provider accepts **only** versioned JSON offline event recordings, not vendor mapping dictionaries or CSV telemetry files:

```json
{
  "format": "focus-offline-can-recording",
  "version": 1,
  "sourceId": "my-offline-bench-log",
  "frames": [
    { "timestampMs": 0, "network": "can0", "id": "0x90", "data": "00 00 CA 00 A1 F4 00 00" },
    { "timestampMs": 30, "network": "can1", "id": "0x728", "data": "04 62 61 B1 4B 00 00 00" }
  ]
}
```

`timestampMs` is finite nonnegative source milliseconds; intervals are preserved, with the first timestamp normalized to zero. `network` is explicitly `can0` or `can1`; IDs may be hexadecimal strings or integers; `data` may be a hex byte string or an integer byte array. A `valid: false` record explicitly invalidates matched measurements. Missing/truncated data is never zero-filled. All diagnostic records include the full classic CAN PCI/service/PID payload. Only matching recorded positive single-frame responses are decoded; no polling or ISO-TP flow control occurs. Unknown/unverified definitions remain null; malformed rows are counted, and an unusable recording fails without simulator fallback.

Start the existing backend normally and select:

```text
ws://127.0.0.1:8765/ws/telemetry?provider=can-replay&recording=focus-can-comprehensive-120s.json&rate=1&loop=true
```

Available offline synthetic CAN recordings in `recordings/` (all strictly synthetic; Zetec vehicle compatibility remains unverified):

- `focus-can-comprehensive-120s.json` — 120-second comprehensive synthetic drive exercising all 33 software-tested definitions (startup/prove-out, acceleration, 60 MPH cruise, deceleration/braking, stop/idle, fuel/range, coolant, ambient temp, doors/boot, turn indicators, high beam, cruise control, supported warnings, and prerecorded steering-wheel navigation) with refresh intervals kept below staleness thresholds.
- `focus-can-synthetic.json` — original 4-second synthetic recording preserved for regression testing.
- `focus-can-missing-synthetic.json` — deliberate missing-data, unverified-definition, and invalid-record test scenario.
- `focus-can-stale-synthetic.json` — deliberate stale-data scenario where RPM and speed stop refreshing after 2 seconds while coolant, fuel, range, and ignition continue refreshing through 8 seconds.

Common prerecorded CAN log formats are also supported offline under `recordings/` with `provider=can-replay`:

- Native JSON (`focus-offline-can-recording` v1, `.json`)
- SocketCAN `candump -L` (`.log`)
- Vector ASC (`.asc`, channels `1` → `can0`, `2` → `can1`)
- PCAN-View trace v1.1 / v2.0 (`.trc`)
- Tabular CAN CSV (`.csv`, e.g. SavvyCAN or generic `timestamp_ms,network,id,data` logs; ordinary FORScan telemetry CSVs remain rejected by `can-replay` and continue using the default CSV provider)

`.gitattributes` pins LF line endings for `backend/app/can/mappings/*.json` so Windows checkouts preserve the original mapping files' SHA-256 checksums.

`provider=can-replay` is explicit; ordinary `?recording=...csv/json` retains its previous behavior. `rate` supports 0.25–4, including 0.5/1/2; `loop=false` holds final samples with their original ages so they become stale. Read-only policy, origin validation, four-connection cap, filename traversal protection and localhost binding are unchanged. `/health` reports the default environment-selected provider, not a separate WebSocket client's query-selected provider.

### Windows PowerShell commands

From the repository root, after the existing one-time dependency preparation:

```powershell
# Execute all backend and deployment tests, including CAN tests:
backend\.venv\Scripts\python.exe -m pytest backend\tests deploy\tests -q
bunx vitest run --maxWorkers=2

# Select recorded CAN as the default backend provider:
$env:TELEMETRY_PROVIDER = "can-replay"
$env:TELEMETRY_RECORDING = "focus-can-comprehensive-120s.json"
backend\.venv\Scripts\python.exe backend\run.py

# In a second PowerShell window:
Invoke-RestMethod http://127.0.0.1:8765/health
# In the existing Bench console, set the WebSocket URL to the explicit URL above.
# Inspector shows mapping review; Recordings shows backend playback progress.
```

For the existing single-command production kiosk launcher, after preparing the production static frontend:

```powershell
$env:TELEMETRY_PROVIDER = "can-replay"
powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy\start-windows.ps1 -Recording focus-can-comprehensive-120s.json -Rate 1
# Clean stop from another PowerShell window:
powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy\start-windows.ps1 -Stop
# Remove the new default when returning to standard simulated/CSV modes:
Remove-Item Env:TELEMETRY_PROVIDER -ErrorAction SilentlyContinue
Remove-Item Env:TELEMETRY_RECORDING -ErrorAction SilentlyContinue
```

The supervisor passes the environment to its owned backend; no launcher rewrite is needed. An invalid CAN default recording fails visibly rather than silently becoming simulated. Query selection and the environment configuration are read-only file selection, not vehicle commands.

### Raspberry Pi OS offline release

The existing `cp -a backend deploy recordings release/` includes both vendor mapping files, separate policy and synthetic CAN recording. Do not copy only Python files: the JSON mapping/policy files are runtime dependencies. No new Python dependency is needed; retain the existing pinned wheelhouse.

For the existing service, create a default-provider override:

```bash
sudo mkdir -p /etc/systemd/system/focus-telemetry.service.d
printf '[Service]\nEnvironment=TELEMETRY_PROVIDER=can-replay\nEnvironment=TELEMETRY_RECORDING=focus-can-synthetic.json\n' | \
  sudo tee /etc/systemd/system/focus-telemetry.service.d/can-replay.conf
sudo systemctl daemon-reload
sudo systemctl restart focus-telemetry
curl --fail http://127.0.0.1:8765/health
# Return to the previous default mode:
sudo rm /etc/systemd/system/focus-telemetry.service.d/can-replay.conf
sudo systemctl daemon-reload
sudo systemctl restart focus-telemetry
```

The kiosk remains on the existing local WebSocket endpoint, which now uses the configured recorded CAN default. Retain existing clean-stop instructions and validate display performance on the actual Pi.

### Diagnostics, validity and UI navigation

Use **Bench → Inspector** for searchable/filterable CAN definitions, format/version/files, provider/origin, software validation statuses, raw decoded values/units, canonical missing/invalid/stale states, independent measurement timestamps, rejected-record count and playback progress. Unsupported or unverified entries never become accepted telemetry. **Bench → Recordings** also shows backend elapsed/total/rate; its existing Play/Pause/CSV mapping controls operate on browser recordings, not the remote read-only backend.

Raw RPM/speed/coolant, odometer, active-low doors/boot, power mode, reviewed lamps, limited cruise states and recorded smoothed fuel/range responses populate existing nullable schema fields. Headlamp/fog ambiguity, subzero ambient broadcast, missing warnings, gear/shift, trip/fuel economy and performance definitions remain unavailable. No plausible substitutes or warning-off defaults are generated. Outside temperature may be decoded from the reviewed recorded diagnostic response.

Arrow keys / Enter navigate the existing custom trip views only. **Prerecorded UI navigation** in Inspector explicitly opts into edge-triggered recorded steering-button actions; it is off by default and requires a local recorded CAN replay endpoint. This opt-in is separate from telemetry override mode. It neither sends WebSocket messages nor changes the original IPC's settings. Held button responses are not executed repeatedly; crossed events are queued, loops reset replay state, and event identity prevents duplicate UI actions.

Playback uses monotonic deltas, consumes every crossed network event, and stores each sample's source-derived timestamp once. Faster playback compresses source intervals but never refreshes held measurements on emission. Diagnostics are capped and normally sent twice per second; the dashboard's design and existing smooth needle rendering are unchanged.

**Outstanding:** software-test success does not establish Zetec compatibility. Real-vehicle definitions, Windows desktop behavior, Pi kiosk performance and a complete target production-static release still require independent validation. Headlamp/fog/subzero/multiplexed/placeholder definitions remain intentionally unresolved; no hardware communication is added to resolve them.
