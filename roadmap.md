# Offline telemetry development platform
- [x] Add a single Windows offline launcher with owned-process restart and clean shutdown.
- [x] Add explicit local endpoint startup and a telemetry-waiting screen without hiding later disconnects.
- [x] Update Raspberry Pi offline deployment, recorded-mode and shutdown documentation.
- [x] Execute frontend/backend/deployment tests and browser recovery checks (72 frontend; 44 backend + 14 deployment tests passed). Windows desktop/PowerShell, Pi systemd/kiosk, and complete static release acceptance require target machines/artifact.
- [x] Remove main-display gear/shift UI, rebalance the centre, exclude hidden gear from health counts, and run frontend verification (69 tests passed; widescreen and preview-size browser checks passed).
- [x] Expand Python and TypeScript telemetry schemas (powertrain, safety warnings, doors/boot, lighting, cruise, start-stop, structured messages, 3 data origins).
- [x] Add recorded telemetry provider (CSV/JSON) with signal mapping, unit conversion, independent timestamps, and missing-value handling.
- [x] Add synthetic offline recordings for comprehensive bench testing.
- [x] Add Telemetry Inspector and expand Developer Console for all new signals, indicators, and warning messages.
- [x] Preserve cluster design while surfacing new Focus Mk3.5 indicators/messages cleanly.
- [x] Document standard OBD-II vs manufacturer-specific vs calculated signals in README and cluster docs.
- [x] Run backend pytest, frontend Vitest, and live browser verification.

On-device acceptance (external): validate ARM64 wheel installation, desktop autostart, and sustained display performance on the actual Raspberry Pi.

# Offline DigiCluster CAN integration
- [x] Audit unchanged mappings and add conservative decoding/configuration.
- [x] Add timestamp-driven recorded CAN provider and restricted WebSocket selection.
- [x] Extend existing bench diagnostics and offline navigation without dashboard changes.
- [x] Add synthetic fixtures, execute regressions and end-to-end stream checks.
- [x] Document configuration, audit, deployment and remaining compatibility limits.
