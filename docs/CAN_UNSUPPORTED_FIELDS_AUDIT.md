# DigiCluster CAN Mapping Audit: Remaining Unsupported Dashboard Fields

This report audits the 21 dashboard telemetry signals that were absent from decoded CAN playback during the 120-second comprehensive synthetic recording (`recordings/focus-can-comprehensive-120s.json`), out of 48 total fields in `SIGNAL_CATALOG` (27 decoded from software-verified CAN definitions).

> **Safety & Compatibility Boundary:** All findings are based strictly on static inspection of the unmodified vendor mapping files (`backend/app/can/mappings/can0_hs.json` and `backend/app/can/mappings/can1_ms.json`). These files originate from Focus ST/RS documentation and **do not establish actual 2017 Ford Focus Mk3.5 Zetec compatibility**, which remains unverified until independently validated. No unavailable warning lamp is assumed `false`, no fuel economy is fabricated, and no live vehicle communication, polling, or CAN transmission is introduced.

---

## Summary by Category

| Category | Count | Fields |
| --- | ---: | --- |
| **Calculated offline (from valid recorded speed & timestamps)** | 4 | `trip.tripAMiles`, `trip.tripBMiles`, `trip.avgSpeedMph`, `trip.driveTimeSec` |
| **Intentionally excluded by project policy / factory display** | 2 | `boostPsi`, `gear` |
| **Incomplete / placeholder definitions in DigiCluster files** | 3 | `warnings.tpms`, `warnings.brakeSystem`, `intakeMapKpa` (polled-only, unverified) |
| **Ambiguous / contradictory / multiplexed definitions** | 5 | `headlightStatus`, `warnings.battery`, `warnings.seatbelt`, `warnings.frontFog`, `warnings.rearFog` |
| **Entirely absent from DigiCluster mapping files** | 7 | `autoStartStopStatus`, `warnings.coolantTemp`, `warnings.lowFuel`, `warnings.powerSteering`, `warnings.powertrainMalfunction`, `trip.avgMpg`, `trip.instantMpg` |
| **Total audited** | **21** | |

---

## Detailed Field-by-Field Audit

### 1. Calculated Offline (4 fields — now derived from valid recorded telemetry)

These four trip-computer fields are **entirely absent** from both `can0_hs.json` and `can1_ms.json`, and are now calculated offline from valid recorded `speedMph` and recording timestamps (never wall-clock time) with independent Trip A and Trip B counters. They are labelled `CALCULATED` in the Telemetry Inspector to distinguish them from `DECODED CAN` signals.

| Dashboard Field | Status in DigiCluster Files | Offline Handling |
| --- | --- | --- |
| `trip.tripAMiles` | Absent | Trapezoidal speed integration over recording timestamps; independent Trip A reset; resets on restart/loop; pauses across missing/stale speed gaps (>1500 ms). |
| `trip.tripBMiles` | Absent | Independent Trip B counter using the same recording-timestamp integral; resets independently of Trip A. |
| `trip.avgSpeedMph` | Absent | Derived from calculated trip distance divided by calculated drive time (0 when drive time is 0; missing when no valid speed exists). |
| `trip.driveTimeSec` | Absent | Accumulated from valid recording timestamp intervals while ignition is not `"off"`. |

### 2. Intentionally Excluded (2 fields)

| Dashboard Field | Status in DigiCluster Files | Reason Excluded |
| --- | --- | --- |
| `boostPsi` | `can0.broadcastSignals.boost_pressure` (`0x0F8`, comment notes *"Does NOT work"*), `can0.polledSignalsMode01.turbo_boost_01` (`PID 0x6F`, multi-byte), `can0.polledSignalsMode22.tip_*` | Explicitly excluded by project requirement (*keep turbo boost excluded*; performance / ST-RS feature). |
| `gear` | Only `can0.broadcastSignals.reverse_status` (`0x080`) and `can1.broadcastSignals.reverseSwitch` (`0x03A`) exist; no forward-gear selector definition | Excluded from main cluster per factory Focus Zetec display preference; forward gear definitions are absent from the mapping files. |

### 3. Incomplete / Placeholder / Polled-Only Definitions (3 fields)

| Dashboard Field | Related DigiCluster Definition(s) | Classification | Findings & Why Not Enabled |
| --- | --- | --- | --- |
| `intakeMapKpa` | `can0.polledSignalsMode01.map_01` (`PID 0x0B`), `can0.polledSignalsMode22.map_22` (`DID 0xF40B`) | Incomplete (unverified polled-only) | Not present as a broadcast signal; only Mode 01/22 diagnostic response definitions exist and neither has been added to the verified allowlist. No diagnostic polling is performed. |
| `warnings.tpms` | `can1.broadcastSignals.tpms` (`canId: 0xTBD`), `can1.broadcastSignals.tire_pressure_{lf,rf,lr,rr}` (`0x340`), `_disabled_tire_pressure_*` (`DID 0x2813–0x2816`) | Incomplete (placeholder) | `tpms` warning definition has `0xTBD` ID and placeholder bit positions. Raw PSI broadcast signals on `0x340` are unverified and do not represent Ford's TPMS/DDS fault telltale (never substitute pressure thresholds for a genuine Ford warning). |
| `warnings.brakeSystem` | `can1.broadcastSignals.brakeFault` (`canId: 0xTBD`), `can1.broadcastSignals.brakeFluidLow` (`0x290`, byte 0 bit 4, inverted) | Incomplete (placeholder + partial) | `brakeFault` is a `0xTBD` placeholder. `brakeFluidLow` (`0x290`) only covers fluid level, not the full ABS/EBD/brake-system warning state, and remains unverified. |

### 4. Ambiguous / Contradictory / Multiplexed Definitions (5 fields)

| Dashboard Field | Related DigiCluster Definition(s) | Classification | Findings & Why Not Enabled |
| --- | --- | --- | --- |
| `headlightStatus` | `can1.broadcastSignals.headlampSwitch` (`0x1B0`, byte 5), `can1.broadcastSignals.lowBeamOn` (`0x080`, byte 1 bit 7), `can1.broadcastSignals.stalkLampsOn` (`0x1E0`, byte 0 bit 7) | Ambiguous / Contradictory | `headlampSwitch` comment contradicts itself (*bits 6–7* vs high-nibble values `0x0_/0x4_/0x8_/0xC_`). `lowBeamOn` and `stalkLampsOn` are unverified single bits and cannot populate the 5-state `HeadlightStatus` enum without guessing. |
| `warnings.battery` | `can1.broadcastSignals.batteryIndicator` (`0x300`, 4-bit `startBit: 10`, unit `SED`) | Ambiguous | Four-bit `startBit: 10` lacks an independently corroborated extraction convention and complete State Encoded Data mapping. Never inferred from battery voltage. |
| `warnings.seatbelt` | `can1.broadcastSignals.seatbeltWarning` (`0x060`, byte 0 bit 5) | Ambiguous (multiplexed) | Comment explicitly states signal is multiplexed with the buckle sensor (`0xDC=OFF`, `0xEC=ON`), but no multiplexer discriminator byte/bit is supplied in the mapping file. |
| `warnings.frontFog` | `can1.broadcastSignals.fogLightOn` (`0x1B0`, byte 2 bit 4) | Ambiguous | Single boolean `fogLightOn` does not identify whether it represents front fog, rear fog, or either lamp. Neither lamp is inferred. |
| `warnings.rearFog` | `can1.broadcastSignals.fogLightOn` (`0x1B0`, byte 2 bit 4) | Ambiguous | Same ambiguity as `warnings.frontFog`; no separate rear fog definition exists in `can0_hs.json` or `can1_ms.json`. |

### 5. Entirely Absent from DigiCluster Mapping Files (7 fields)

| Dashboard Field | Classification | Findings & Safety Rule |
| --- | --- | --- |
| `autoStartStopStatus` | Entirely absent | No start-stop supervisor signal exists in `can0_hs.json` or `can1_ms.json`. |
| `warnings.coolantTemp` | Entirely absent | Only numeric `coolant_temp` / `coolant_temp_01` exists; no IPC thermal overtemp warning lamp definition is present. Never synthesize a Ford warning lamp from coolant temperature. |
| `warnings.lowFuel` | Entirely absent | Only numeric `fuel_level_01` / `fuel_level_22` exists; no IPC low-fuel telltale definition is present. Never synthesize a Ford warning lamp from fuel percentage. |
| `warnings.powerSteering` | Entirely absent | Only `steering_angle` (`0x0B0`, unverified sensor angle) exists; no PSCM/EPAS fault telltale definition is present. |
| `warnings.powertrainMalfunction` | Entirely absent | No Ford powertrain wrench telltale exists (`celGenericWarning` on `0x2A0` has unknown SED values and is CEL-related, not powertrain wrench). |
| `trip.avgMpg` | Entirely absent | No fuel flow, injector pulse width, or IPC economy signal is available in verified CAN mappings. Never fabricate fuel economy without reliable fuel consumption data. |
| `trip.instantMpg` | Entirely absent | Same as `trip.avgMpg`; remains `null` (`missing`) until reliable fuel consumption telemetry is available. |

---

## Root Cause of Refreshed Timestamps on Missing Measurements (Resolved)

Prior to this fix, missing measurements in the Telemetry Inspector displayed newly refreshed timestamps and near-zero ages on every incoming frame due to two coupled behaviours:

1. **Backend (`backend/app/models.py`):** `TelemetryFrame.measurement_metadata` unconditionally ran `timestamps.setdefault(key, self.timestamp)` for every key in `signalTimestamps`, `warningTimestamps`, `doorTimestamps`, and `tripTimestamps` — including unavailable (`None` / `"missing"`) fields.
2. **Frontend (`src/telemetry/validator.ts` and `src/telemetry/recording-mapper.ts`):** `applyMetadata()` overwrote `updatedAt` with `sampleTime` (`frameTime`) even when `signal.status === "missing"`, and `recording-mapper.ts` backfilled missing keys with `frameTime`.

Both layers now omit/clear timestamps for missing measurements (`updatedAt: 0`, `ageMs: Infinity`, displayed as `ts: --` / `age: --`), while retaining strict timestamp validation for present (`valid` or `invalid`) signals and rejecting malformed or future explicitly supplied timestamps.