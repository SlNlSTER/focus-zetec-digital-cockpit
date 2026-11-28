# Focus Mk3.5 instrument cluster design and bench notes

The three-pod **1920 × 720** design, black automotive finish, Exo 2/IBM Plex Mono typography, SVG gauges, four themes and 2.6-second startup animation remain unchanged. Fonts are packaged locally for offline use.

## Rendering boundaries

- Telemetry processing is separate from SVG rendering; gauges consume validated `SignalValue<T>` values.
- Fast measurements (speed, RPM, boost, gear, ignition, MAP, engine load, throttle, and all 19 warning/fog telltales) expire at 1500 ms; coolant, fuel, range, voltage, lighting, cruise, auto start-stop, doors/boot, and structured messages expire at 5000 ms; barometric pressure, outside temperature, and trip metrics expire at 10000 ms.
- Stale, missing and invalid readings render as dashes or dimmed inactive arcs, never invented measurements.
- Warning telltales distinguish active, confirmed inactive and unknown. Unknown warnings use an amber `?` in the existing strip. The startup lamp check is decorative bench inspection, not a measurement.
- The center status line strictly distinguishes `SIMULATED`, `RECORDED`, `VEHICLE`, and `UNKNOWN` origins; simulated and recorded data are never labelled as live vehicle data.
- Trip metrics are nullable and render dashes when unavailable. Only simulator providers contain invented trip/economy starting values.

## Bench controls

**D** opens the console (**Controls**, **Recordings**, and **Inspector** tabs), **T** cycles trip views, **1–4** switch themes, and **R** replays startup. Enable the explicit bench-testing checkbox to use simulator scenarios, overrides (including powertrain, lighting, cruise, start-stop, doors/boot, and structured warning messages), fault injection, feed freeze and trip resets. External WebSocket and Recorded modes block simulator mutations in the provider as well as in the UI. Switching sources or disabling bench mode clears injected settings.

## Signal classification

- **Standard diagnostic (OBD-II / SAE J1979):** Speed, RPM, Intake MAP, Barometric Pressure, Engine Load, Throttle Position, Coolant Temperature, Fuel Level, Control Module Voltage, Outside Air Temperature, and Check Engine (MIL).
- **Manufacturer-specific (Ford HS-CAN / MS-CAN / IPC):** Ignition Status, Gear & Shift Hint, Headlight Status, Cruise Control, Auto Start-Stop, all non-MIL warning/fog/turn lamps (Airbag, Brake System, Power Steering, Powertrain Malfunction, ABS, ESC, TPMS, Oil, Battery, Seatbelt, Park Brake, Fog Lights), Door & Boot Status, Odometer, and Structured Warning Messages.
- **Calculated estimates:** Turbo Boost PSI (when derived from MAP − Barometric), Estimated Range, Trip A/B Distance, Average & Instant MPG, Average Speed, and Drive Time.
## Local deployment and recovery

The Python telemetry process is separate from the web hosting environment and serves only simulated read-only frames. It defaults to loopback, validates browser origins, bounds concurrent connections, rejects all inbound messages and releases slots when clients disconnect or a provider fails.

The dashboard is prerendered to a static document; deploy that document with all its assets, not a Node/worker server bundle. `deploy/serve_frontend.py` serves it on loopback, and the systemd units restart the backend, frontend and Chromium independently. A backend outage remains visibly disconnected; reconnect never silently enables simulation. Test the real Pi's display, desktop startup integration and sustained frame rate before relying on an unattended bench.

The canonical schema, exact timestamp/ordering/unknown-state rules, pinned requirements, offline ARM64 wheelhouse preparation, kiosk autostart, failure-recovery commands and acceptance tests are documented in [README.md](../README.md). No OBD-II/CAN communication or vehicle control is implemented.
