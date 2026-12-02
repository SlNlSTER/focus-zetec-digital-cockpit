# Offline DigiCluster integration plan
1. Audit both unchanged supplied mappings. Store extraction interpretations, compatibility statuses and exclusions separately; ambiguous definitions never populate telemetry.
2. Add `backend/app/can/{__init__,mapping_loader,decoder,signal_adapter,validation}.py`, `compatibility.json`, unchanged `mappings/{can0_hs,can1_ms}.json`, and `backend/app/providers/can_replay.py`. Decode only file/synthetic frames; reuse recorded timeline construction, preserve independent source age and recorded origin.
3. Modify `backend/app/{models,main}.py` and provider exports for explicit CAN replay through the existing restricted WebSocket. Add optional diagnostics, not new gauge fields.
4. Modify frontend telemetry types/validator and existing Inspector, DeveloperPanel and RecordingPanel as needed for searchable/filterable diagnostics and offline-only navigation; preserve dashboard styling and existing modes.
5. Create `recordings/focus-can-synthetic.json`, `backend/tests/test_can_{mapping,decoder,replay}.py`, frontend CAN compatibility tests and `docs/CAN_MAPPING_AUDIT.md`. Update README, AGENTS and roadmap.
6. Execute Python/frontend regression suites and local WebSocket-to-dashboard checks. Report exact results, modified files and unverified Zetec/Windows/Pi compatibility.
