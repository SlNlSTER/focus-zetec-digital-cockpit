# Focus Mk3.5 instrument cluster design and bench notes

The three-pod **1920 × 720** design, black automotive finish, Exo 2/IBM Plex Mono typography, SVG gauges, four themes and 2.6-second startup animation remain unchanged. Fonts are packaged locally for offline use.

## Rendering boundaries

- Telemetry processing is separate from SVG rendering; gauges consume validated `SignalValue<T>` values.
- Fast measurements expire at 1500 ms, coolant/fuel/range at 5000 ms, outside temperature/trip at 10000 ms; warning values expire at 1500 ms.
- Stale, missing and invalid readings render as dashes or dimmed inactive arcs, never invented measurements.
- Warning telltales distinguish active, confirmed inactive and unknown. Unknown warnings use an amber `?` in the existing strip. The startup lamp check is decorative bench inspection, not a measurement.
- The existing center status line labels simulated versus vehicle/unknown origins; the testing console additionally identifies the provider and rejected frames.
- Trip metrics are nullable and render dashes when unavailable. Only simulator providers contain invented trip/economy starting values.

## Bench controls

**D** opens the console, **T** cycles trip views, **1–4** switch themes, and **R** replays startup. Enable the explicit bench-testing checkbox to use simulator scenarios, overrides, fault injection, feed freeze and trip resets. External WebSocket mode blocks these mutations in the provider as well as in the UI. Switching sources or disabling bench mode clears injected settings.

## Local deployment and recovery

The Python telemetry process is separate from the web hosting environment and serves only simulated read-only frames. It defaults to loopback, validates browser origins, bounds concurrent connections, rejects all inbound messages and releases slots when clients disconnect or a provider fails.

The dashboard is prerendered to a static document; deploy that document with all its assets, not a Node/worker server bundle. `deploy/serve_frontend.py` serves it on loopback, and the systemd units restart the backend, frontend and Chromium independently. A backend outage remains visibly disconnected; reconnect never silently enables simulation. Test the real Pi's display, desktop startup integration and sustained frame rate before relying on an unattended bench.

The canonical schema, exact timestamp/ordering/unknown-state rules, pinned requirements, offline ARM64 wheelhouse preparation, kiosk autostart, failure-recovery commands and acceptance tests are documented in [README.md](../README.md). No OBD-II/CAN communication or vehicle control is implemented.
