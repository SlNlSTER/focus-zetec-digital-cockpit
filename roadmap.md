# Offline telemetry development platform
- [x] Expand Python and TypeScript telemetry schemas (powertrain, safety warnings, doors/boot, lighting, cruise, start-stop, structured messages, 3 data origins).
- [x] Add recorded telemetry provider (CSV/JSON) with signal mapping, unit conversion, independent timestamps, and missing-value handling.
- [x] Add synthetic offline recordings for comprehensive bench testing.
- [x] Add Telemetry Inspector and expand Developer Console for all new signals, indicators, and warning messages.
- [x] Preserve cluster design while surfacing new Focus Mk3.5 indicators/messages cleanly.
- [x] Document standard OBD-II vs manufacturer-specific vs calculated signals in README and cluster docs.
- [x] Run backend pytest, frontend Vitest, and live browser verification.

On-device acceptance (external): validate ARM64 wheel installation, desktop autostart, and sustained display performance on the actual Raspberry Pi.
