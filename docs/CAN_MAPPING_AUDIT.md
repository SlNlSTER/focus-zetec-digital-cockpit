# DigiCluster offline CAN mapping audit

## Scope and compatibility

Both original files are preserved byte-for-byte. They describe **Ford Focus ST/RS Mk3/3.5**, not proven Zetec definitions. This software is a supplementary offline bench display. The original IPC retains odometer accumulation, multimedia gateway, mileage sharing and all factory responsibilities. Nothing here replaces, emulates or bypasses it. No bus devices, sockets, CAN transmission, polling, requests, sessions, module control or mileage writes exist.

`software_verified` means a reviewed extraction interpretation tested against synthetic bytes; it is **not vehicle verification**. `unverified` means no accepted interpretation, `unsupported` means deliberately excluded performance scope, and `disabled` preserves vendor-disabled entries. These definition statuses are separate from runtime `valid` / `invalid` / `missing`; only the frontend computes `stale`.

## Inventory

- can0: 27 broadcast, 24 Mode 01 response and 70 Mode 22 response definitions (121).
- can1: 56 broadcast and 3 recorded-response definitions (59).
- Total: **180 definitions**. Five non-signal metadata/note entries include the two meta objects, two HS notes and the MS airbag note; none is decoded as a signal.
- JSON parsing audit found no duplicate object keys. Shared geometry and semantic aliases are listed separately below.

## Interpretation decisions

No global DBC interpretation is assumed. An allowlist in `backend/app/can/compatibility.json` selects a convention per definition; the original `endian` strings are preserved.

- `msb_linear`: start counts from the first payload MSB. RPM start 36 means byte 4's **lower nibble** plus byte 5: `((b4 & 15) * 256 + b5) * 2`. Speed start 48 means bytes 6–7 big-endian, scale 0.01 km/h. Coolant is byte 5 minus 60.
- `lsb_linear`: conventional increasing LSB indices; used for the explicitly described individual lamp bits, active-low door nibble and power-mode nibble, even where the vendor says `bigEndian`.
- `motorola_sawtooth`: explicit MSB bit index, descending within a byte then advancing to the next byte's MSB. Used only with comment-backed formulas: airbag start 23 is byte 2, oil start 14 extracts `(b1 >> 3) & 15`, MIL start 5 extracts `(b0 >> 3) & 7`, lateral acceleration uses byte 2's low two bits plus byte 3.
- `response_be`: full 8-byte classic CAN **recorded positive single-frame responses including PCI**. Validate network, response ID, service 0x41/0x62, PID/DID and PCI data length. No request records, negative response interpretation, ISO-TP multi-frame reassembly, flow control or polling. Vendor request IDs, sessions and pollRate are inert metadata.
- Missing `dataLength` on smoothed fuel/steering is explicitly interpreted as one byte in separate policy, based on their comments. No missing identifiers are invented.
- Engine load/throttle Mode 01 use exact `A*100/255` from the comments, overriding rounded numerical scales **only in separate policy**. This prevents a valid maximum from decoding just above 100%. No other implicit numerical correction or bounds clamping occurs.
- Kilometer conversions reuse the existing `0.621371` factor. RPM/range are rounded to the schema's integer representation; range limits are validated after conversion, never clamped.
- Shared target source policy: newest replay event wins; equal-time broadcast definitions have priority 10 over diagnostic priority 0. Within equal priority, file order is stable and last event wins. Conflicting equal-time values increment the diagnostics conflict count. HS alternative parking-brake is decoded-only; MS parking brake populates the lamp. This policy is explicit, not vehicle compatibility evidence.
- Door bits are active-low. Boot alone comes from the documented hood/trunk enum: 0/2 open, 1/3 closed. Unknown high-nibble values are invalid; no bonnet signal is added.
- Power modes 0–3 map to off, 4 accessory, 6/7 on, 9 crank; PostIgnition 5 remains unavailable. Cruise 2/3 off, 14/15 standby, 7 active; paused/transitional states have no exact schema equivalent and remain invalid/unavailable. Limited states do not assert a speed limiter.
- MIL false only for states 1/4, true for 5/6; oil lamp false only for 1/10, true for 11. Airbag occupancy 0x40 and normal 0x80 are false; documented bulb-check states 0xC0/0xD0 are true. Other values are invalid, never assumed false.

## Quarantined and excluded definitions

- Headlamp switch contradicts itself (bits 6–7 versus high-nibble examples); `headlightStatus` remains null.
- `ambientTemp` has no representation for negative Celsius; it remains unverified. Canonical outside temperature is available from the reviewed recorded Mode 22 ambient response instead. No negative-temperature offset is invented.
- Fog definition does not distinguish front from rear and mixes byte numbering; neither fog warning is populated.
- Seatbelt is multiplexed without a supplied selector; generic CEL states are unknown. Battery SED bit geometry is uncorroborated. Six airbag-zone definitions explicitly must not be OR-ed with passenger occupancy into the lamp.
- Accelerator's `little` metadata contradicts its explicit nibble formula and a pedal value is not throttle. HSA high-nibble numbering differs between definitions; status/chime locations say TBD.
- Steering empirical scale/offset differ from the stated center formula. AC pressure mixes units/formulas and signed comments without signed metadata. Several enhanced charge-air/sensor/VCT entries omit their described signedness. O2/AFR/auxiliary-byte interpretations are not generic concatenated integers.
- Four disabled tire-pressure diagnostic definitions stay disabled. Tire pressures are not TPMS-fault booleans.
- Repeated TBD PIDs, zero-bit placeholders, assumed engine-load/duty/OAR definitions remain unavailable. Duplicate AFR/lambda DID F434 interpretations are one observation with different units, not independent evidence.
- Boost/turbo/TIP, wastegate, AWD, PTU/RDU, RS modes/confirmation/buttons/launch/suspension are excluded. Existing boost/gear/simulator schema is untouched; this provider leaves boost, gear, shift hints, trips, fuel economy and unspecified warnings unavailable.

## Architecture, clocks and deployment

`mapping_loader -> OfflineCanDecoder -> SignalAdapter -> CanReplayTelemetryProvider -> existing FastAPI /ws/telemetry -> existing validator / cluster / Inspector`.

Replay consumes **all crossed events**, sorted stably by timestamp and keyed by network plus ID. The recorded provider's timeline builder supplies the same loop-tail convention (mean positive gap constrained to 30–1000 ms); it does not supply row-level telemetry timestamp rewriting. A monotonic `dt_sec` clock advances source milliseconds at the configured rate. Original absolute/relative recording base is normalized to zero. Each event gets an epoch measurement timestamp `start + (cycle + source offset)/rate`, stored once. Held values never get a new timestamp just because a frame is emitted, including after EOF. Thus freshness measures elapsed real replay time: faster playback compresses source-age intervals. Wall-clock changes do not advance playback. Loops reset all caches before decoding the current cycle; if a sampling gap crosses entire cycles only the active cycle is reconstructed, not historical UI actions. Duplicate timestamps preserve file order.

Malformed individual records are counted and skipped; malformed/truncated payloads for matched definitions invalidate their targets. All-invalid recordings fail explicitly, never fall back to simulation. Sparse absent warnings remain null. A definition with no reviewed interpretation never populates canonical telemetry. Optional diagnostics snapshots are bounded to 180 entries and sent at most twice a second except new control events; ordinary measurement frames remain small. Control events are edge-triggered, queued in batches of up to 64, and never sent from browser to server.

Mappings and policy are normal source files under `backend/app/can/`; the existing recursive `backend/` release copy includes them. Preserve that directory and `recordings/` in Windows/Pi releases. No new runtime dependency or hosted-server code is added. See README for PowerShell, service configuration and test commands.

Keyboard arrow/Enter actions navigate only the existing custom trip views. Prerecorded steering response actions require the **Prerecorded UI navigation** opt-in in Inspector and a local recorded CAN replay endpoint. They cannot alter telemetry, factory IPC settings or vehicle functions. Repeated actions are deduplicated separately from transport sequence; reconnects/loops use new replay timestamps.

## Checksums and definition inventory

- `can0_hs.json` SHA-256: `1a7d479689fca5b8a1a780dd4ca7e63bab094778407d7a62bf236970f1097e51`
- `can1_ms.json` SHA-256: `ad7c886124c123d829e117b35d590d72d7e86e18b0fc3400c32bb0d45ea9f2f4`

Current status counts: **software_verified: 33**, **unverified: 124**, **unsupported: 19**, **disabled: 4**.

| Definition / network | Kind / ID | Telemetry target | Data type | Units | Status / interpretation | Limitations |
|---|---|---|---|---|---|---|
| can0.broadcastSignals.rpm | broadcast 0x90 | rpm | unsigned 12 bit | rpm | software_verified / msb_linear | Comment-backed offline interpretation; Zetec not verified |
| can0.broadcastSignals.speedKph | broadcast 0x130 | speedMph | unsigned 16 bit | kph | software_verified / msb_linear | Comment-backed offline interpretation; Zetec not verified |
| can0.broadcastSignals.coolant_temp | broadcast 0x2F0 | coolantTempC | unsigned 8 bit | C | software_verified / msb_linear | Comment-backed offline interpretation; Zetec not verified |
| can0.broadcastSignals.baro_pressure | broadcast 0x90 | barometricPressureKpa | unsigned 8 bit | kPa | software_verified / msb_linear | Comment-backed offline interpretation; Zetec not verified |
| can0.broadcastSignals.oil_temp | broadcast 0xF8 | — (unavailable) | unsigned 8 bit | C | unverified / none | No independently tested interpretation; unavailable |
| can0.broadcastSignals.boost_pressure | broadcast 0xF8 | — (unavailable) | unsigned 8 bit | kPa | unsupported / none | Excluded performance / ST-RS feature |
| can0.broadcastSignals.accel_pedal_position | broadcast 0x80 | — (unavailable) | unsigned 10 bit | % | unverified / none | little metadata conflicts with explicit big-endian nibble formula; pedal is not throttle |
| can0.broadcastSignals.brake_pedal_status | broadcast 0x80 | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can0.broadcastSignals.reverse_status | broadcast 0x80 | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can0.broadcastSignals.gauge_brightness | broadcast 0xC8 | — (unavailable) | unsigned 5 bit | level | unverified / none | No independently tested interpretation; unavailable |
| can0.broadcastSignals.ebrake_status | broadcast 0xC8 | — | unsigned 1 bit | bool | software_verified / lsb_linear | Comment-backed offline interpretation; Zetec not verified |
| can0.broadcastSignals.hillStartAssistHs | broadcast 0xC8 | — (unavailable) | unsigned 4 bit enum | bool | unverified / none | No independently tested interpretation; unavailable |
| can0.broadcastSignals.hillStartAssistStatus | broadcast 0x1C0 | — (unavailable) | unsigned 8 bit enum | enum | unverified / none | Placeholder / location TBD |
| can0.broadcastSignals.hillStartAssistChime | broadcast 0x1C0 | — (unavailable) | unsigned 8 bit enum | enum | unverified / none | Placeholder / location TBD |
| can0.broadcastSignals.absIndicator | broadcast 0x1C0 | warnings.abs | unsigned 1 bit | bool | software_verified / lsb_linear | Comment-backed offline interpretation; Zetec not verified |
| can0.broadcastSignals.tcsIndicator | broadcast 0x1C0 | warnings.tractionControl | unsigned 1 bit | bool | software_verified / lsb_linear | Comment-backed offline interpretation; Zetec not verified |
| can0.broadcastSignals.absIndicatorActive | broadcast 0x1C0 | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can0.broadcastSignals.hsaMessageStatus | broadcast 0x1C0 | — (unavailable) | unsigned 4 bit enum | enum | unverified / none | No independently tested interpretation; unavailable |
| can0.broadcastSignals.cruise_on_btn | broadcast 0x30 | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can0.broadcastSignals.cruise_off_btn | broadcast 0x30 | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can0.broadcastSignals.cruise_set_plus_btn | broadcast 0x30 | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can0.broadcastSignals.cruise_set_minus_btn | broadcast 0x30 | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can0.broadcastSignals.cruise_res_btn | broadcast 0x30 | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can0.broadcastSignals.cruise_can_btn | broadcast 0x30 | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can0.broadcastSignals.lateral_accel | broadcast 0x180 | — | unsigned 10 bit | g | software_verified / motorola_sawtooth | Comment-backed offline interpretation; Zetec not verified |
| can0.broadcastSignals.longitudinal_accel | broadcast 0x160 | — | unsigned 10 bit | g | software_verified / motorola_sawtooth | Comment-backed offline interpretation; Zetec not verified |
| can0.broadcastSignals.steering_angle | broadcast 0x0B0 | — (unavailable) | unsigned 16 bit | deg | unverified / none | Offset -1454.9 differs from -32768*0.0444=-1454.8992; empirical scale uncertain |
| can0.polledSignalsMode01.coolant_temp_01 | recorded diagnostic response 0x7E8 / 0x01:0x05 | coolantTempC | unsigned 1 byte | C | software_verified / response_be | Comment-backed offline interpretation; Zetec not verified |
| can0.polledSignalsMode01.map_01 | recorded diagnostic response 0x7E8 / 0x01:0x0B | — (unavailable) | unsigned 1 byte | kPa | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode01.iat_01 | recorded diagnostic response 0x7E8 / 0x01:0x0F | — (unavailable) | unsigned 1 byte | C | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode01.throttle_position_01 | recorded diagnostic response 0x7E8 / 0x01:0x11 | throttlePositionPct | unsigned 1 byte | % | software_verified / response_be | Exact comment formula A*100/255 overrides rounded vendor scale in separate policy |
| can0.polledSignalsMode01.baro_pressure_01 | recorded diagnostic response 0x7E8 / 0x01:0x33 | barometricPressureKpa | unsigned 1 byte | kPa | software_verified / response_be | Comment-backed offline interpretation; Zetec not verified |
| can0.polledSignalsMode01.turbo_boost_01 | recorded diagnostic response 0x7E8 / 0x01:0x6F | — (unavailable) | unsigned 3 byte | kPa | unsupported / none | Excluded performance / ST-RS feature |
| can0.polledSignalsMode01.load_actual_01 | recorded diagnostic response 0x7E8 / 0x01:0x04 | engineLoadPct | unsigned 1 byte | % | software_verified / response_be | Exact comment formula A*100/255 overrides rounded vendor scale in separate policy |
| can0.polledSignalsMode01.absolute_load_01 | recorded diagnostic response 0x7E8 / 0x01:0x43 | — (unavailable) | unsigned 2 byte | % | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode01.stft_bank1_01 | recorded diagnostic response 0x7E8 / 0x01:0x06 | — (unavailable) | unsigned 1 byte | % | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode01.ltft_bank1_01 | recorded diagnostic response 0x7E8 / 0x01:0x07 | — (unavailable) | unsigned 1 byte | % | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode01.stft_bank2_01 | recorded diagnostic response 0x7E8 / 0x01:0x08 | — (unavailable) | unsigned 1 byte | % | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode01.ltft_bank2_01 | recorded diagnostic response 0x7E8 / 0x01:0x09 | — (unavailable) | unsigned 1 byte | % | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode01.fuel_pressure_01 | recorded diagnostic response 0x7E8 / 0x01:0x0A | — (unavailable) | unsigned 1 byte | kPa | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode01.engine_speed_01 | recorded diagnostic response 0x7E8 / 0x01:0x0C | rpm | unsigned 2 byte | rpm | software_verified / response_be | Comment-backed offline interpretation; Zetec not verified |
| can0.polledSignalsMode01.vehicle_speed_01 | recorded diagnostic response 0x7E8 / 0x01:0x0D | speedMph | unsigned 1 byte | km/h | software_verified / response_be | Comment-backed offline interpretation; Zetec not verified |
| can0.polledSignalsMode01.timing_advance_01 | recorded diagnostic response 0x7E8 / 0x01:0x0E | — (unavailable) | unsigned 1 byte | deg | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode01.maf_01 | recorded diagnostic response 0x7E8 / 0x01:0x10 | — (unavailable) | unsigned 2 byte | g/s | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode01.o2_sensor2_v_01 | recorded diagnostic response 0x7E8 / 0x01:0x15 | — (unavailable) | unsigned 2 byte | V | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode01.fuel_rail_pressure_01 | recorded diagnostic response 0x7E8 / 0x01:0x22 | — (unavailable) | unsigned 2 byte | kPa | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode01.afr_actual_01 | recorded diagnostic response 0x7E8 / 0x01:0x34 | — (unavailable) | unsigned 4 byte | :1 | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode01.battery_voltage_01 | recorded diagnostic response 0x7E8 / 0x01:0x42 | controlModuleVoltageV | unsigned 2 byte | V | software_verified / response_be | Comment-backed offline interpretation; Zetec not verified |
| can0.polledSignalsMode01.commanded_afr_01 | recorded diagnostic response 0x7E8 / 0x01:0x44 | — (unavailable) | unsigned 2 byte | :1 | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode01.accel_pedal_01 | recorded diagnostic response 0x7E8 / 0x01:0x5A | — (unavailable) | unsigned 1 byte | % | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode01.oil_temp_01 | recorded diagnostic response 0x7E8 / 0x01:0x5C | — (unavailable) | unsigned 1 byte | C | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.aat_sens_v_22 | recorded diagnostic response 0x7E8 / 0x22:0x03BA | — (unavailable) | unsigned 2 byte | V | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.ac_press_sens_v_22 | recorded diagnostic response 0x7E8 / 0x22:0x9800 | — (unavailable) | unsigned 2 byte | V | unverified / none | No independently tested interpretation; unavailable; AC pressure sensor voltage, 16-bit signed big-endian at bytes 4-5. Formula: ((signed(A)*256)+B)/1024. Request 0x7E0 [03 22 98 00], response 0x7E8 [05 62 98 00 XX XX]. Example: 0x0505 = 1285 / 1024 = 1.255V |
| can0.polledSignalsMode22.ac_pressure_22 | recorded diagnostic response 0x7E8 / 0x22:0x0393 | — (unavailable) | unsigned 2 byte | kPa | unverified / none | Scale 2 kPa conflicts with signed comment/PSI formula; signed flag absent |
| can0.polledSignalsMode22.afr_actual_22 | recorded diagnostic response 0x7E8 / 0x22:0xF434 | — (unavailable) | unsigned 2 byte | :1 | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.afr_desired_22 | recorded diagnostic response 0x7E8 / 0x22:0xF444 | — (unavailable) | unsigned 1 byte | :1 | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.airflow_mass_22 | recorded diagnostic response 0x7E8 / 0x22:0xTBD | — (unavailable) | unsigned 2 byte | g/s | unverified / none | Unknown/placeholder identifier |
| can0.polledSignalsMode22.airflow_mass_desired_22 | recorded diagnostic response 0x7E8 / 0x22:0xTBD | — (unavailable) | unsigned 2 byte | g/s | unverified / none | Unknown/placeholder identifier |
| can0.polledSignalsMode22.ambient_temp_22 | recorded diagnostic response 0x7E8 / 0x22:0x057D | outsideTempC | unsigned 1 byte | C | software_verified / response_be | Comment-backed offline interpretation; Zetec not verified |
| can0.polledSignalsMode22.baro_press_sens_v_22 | recorded diagnostic response 0x7E8 / 0x22:0x035A | — (unavailable) | unsigned 2 byte | V | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.battery_v_22 | recorded diagnostic response 0x72E / 0x22:0x402A | — (unavailable) | unsigned 1 byte | V | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.battery_charging_v_desired_22 | recorded diagnostic response 0x72E / 0x22:0x411D | — (unavailable) | unsigned 1 byte | V | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.cat_temp_22 | recorded diagnostic response 0x7E8 / 0x22:0xF43C | — (unavailable) | unsigned 2 byte | C | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.charge_air_temp_22 | recorded diagnostic response 0x7E8 / 0x22:0x0461 | — (unavailable) | unsigned 2 byte | C | unverified / none | No independently tested interpretation; unavailable; Charge air temperature, 16-bit signed big-endian at bytes 4-5. Formula: (signed(A)*256+B)/64. Request 0x7E0 [03 22 04 61], response 0x7E8 [05 62 04 61 XX XX] |
| can0.polledSignalsMode22.charge_air_temp_rs_22 | recorded diagnostic response 0x7E8 / 0x22:0x03CA | — (unavailable) | unsigned 1 byte | C | unsupported / none | Excluded performance / ST-RS feature |
| can0.polledSignalsMode22.distance_since_dtc_clear_22 | recorded diagnostic response 0x7E8 / 0x22:0xF431 | — (unavailable) | unsigned 2 byte | km | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.distance_with_mil_22 | recorded diagnostic response 0x7E8 / 0x22:0xF421 | — (unavailable) | unsigned 2 byte | km | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.etc_angle_actual_22 | recorded diagnostic response 0x7E8 / 0x22:0x093C | — (unavailable) | unsigned 2 byte | deg | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.etc_angle_desired_22 | recorded diagnostic response 0x7E8 / 0x22:0x091A | — (unavailable) | unsigned 2 byte | deg | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.fuel_level_22 | recorded diagnostic response 0x7E8 / 0x22:0xF42F | — (unavailable) | unsigned 1 byte | % | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.fuel_rail_pressure_actual_22 | recorded diagnostic response 0x7E8 / 0x22:0xF423 | — (unavailable) | unsigned 2 byte | kPa | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.fuel_rail_pressure_desired_22 | recorded diagnostic response 0x7E8 / 0x22:0x03DC | — (unavailable) | unsigned 2 byte | kPa | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.iat_22 | recorded diagnostic response 0x7E8 / 0x22:0xF40F | — (unavailable) | unsigned 1 byte | C | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.iat_sens_v_22 | recorded diagnostic response 0x7E8 / 0x22:0x1279 | — (unavailable) | unsigned 2 byte | V | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.ign_corr_cyl1_22 | recorded diagnostic response 0x7E8 / 0x22:0x03EC | — (unavailable) | unsigned 2 byte | deg | unverified / none | No independently tested interpretation; unavailable; Ignition correction cylinder 1, 16-bit signed big-endian at bytes 4-5. Formula: (signed(A)*256+B)/-512. Request 0x7E0 [03 22 03 EC], response 0x7E8 [05 62 03 EC XX XX]. NOTE: Formula accuracy uncertain, needs testing |
| can0.polledSignalsMode22.ign_corr_cyl2_22 | recorded diagnostic response 0x7E8 / 0x22:0xTBD | — (unavailable) | unsigned 2 byte | deg | unverified / none | Unknown/placeholder identifier |
| can0.polledSignalsMode22.ign_corr_cyl3_22 | recorded diagnostic response 0x7E8 / 0x22:0xTBD | — (unavailable) | unsigned 2 byte | deg | unverified / none | Unknown/placeholder identifier |
| can0.polledSignalsMode22.ign_corr_cyl4_22 | recorded diagnostic response 0x7E8 / 0x22:0xTBD | — (unavailable) | unsigned 2 byte | deg | unverified / none | Unknown/placeholder identifier |
| can0.polledSignalsMode22.ign_corr_global_22 | recorded diagnostic response 0x7E8 / 0x22:0xTBD | — (unavailable) | unsigned 2 byte | deg | unverified / none | Unknown/placeholder identifier |
| can0.polledSignalsMode22.lambda_eq_ratio_22 | recorded diagnostic response 0x7E8 / 0x22:0xF434 | — (unavailable) | unsigned 2 byte | lambda | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.lateral_acceleration_22 | recorded diagnostic response 0x768 / 0x22:0x2B0C | — | signed 2 byte | G | software_verified / response_be | Comment-backed offline interpretation; Zetec not verified |
| can0.polledSignalsMode22.load_actual_22 | recorded diagnostic response 0x7E8 / 0x22:0xF443 | — (unavailable) | unsigned 2 byte | % | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.load_desired_22 | recorded diagnostic response 0x7E8 / 0x22:0xTBD | — (unavailable) | unsigned 2 byte | % | unverified / none | Unknown/placeholder identifier |
| can0.polledSignalsMode22.ltft_22 | recorded diagnostic response 0x7E8 / 0x22:0xF407 | — (unavailable) | unsigned 1 byte | % | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.map_22 | recorded diagnostic response 0x7E8 / 0x22:0xF40B | — (unavailable) | unsigned 1 byte | kPa | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.map_sens_v_22 | recorded diagnostic response 0x7E8 / 0x22:0x0301 | — (unavailable) | unsigned 2 byte | V | unverified / none | No independently tested interpretation; unavailable; MAP sensor voltage, 16-bit signed big-endian at bytes 4-5. Formula: (signed(A)*256+B)/1024. Request 0x7E0 [03 22 03 01], response 0x7E8 [05 62 03 01 XX XX] |
| can0.polledSignalsMode22.lp_fuel_duty_22 | recorded diagnostic response 0x7E8 / 0x22:0x0307 | — (unavailable) | unsigned 1 byte | % | unverified / none | Placeholder / location TBD |
| can0.polledSignalsMode22.engine_load_22 | recorded diagnostic response 0x7E8 / 0x22:0xF404 | — (unavailable) | unsigned 1 byte | % | unverified / none | Placeholder / location TBD |
| can0.polledSignalsMode22.misfire_count_22 | recorded diagnostic response 0x7E8 / 0x22:0xTBD | — (unavailable) | unsigned 2 byte | count | unverified / none | Unknown/placeholder identifier |
| can0.polledSignalsMode22.oar_22 | recorded diagnostic response 0x7E8 / 0x22:0x03E8 | — (unavailable) | unsigned 2 byte |  | unverified / none | Placeholder / location TBD |
| can0.polledSignalsMode22.oil_life_22 | recorded diagnostic response 0x7E8 / 0x22:0x054B | — (unavailable) | unsigned 1 byte | % | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.oil_pressure_22 | recorded diagnostic response 0x7E8 / 0x22:0xTBD | — (unavailable) | unsigned 2 byte | kPa | unverified / none | Unknown/placeholder identifier |
| can0.polledSignalsMode22.ptu_fluid_temp_22 | recorded diagnostic response 0x7E8 / 0x22:0x070D | — (unavailable) | signed 2 byte | C | unsupported / none | Excluded performance / ST-RS feature |
| can0.polledSignalsMode22.rdu_diff_fluid_temp_22 | recorded diagnostic response 0x70B / 0x22:0x1E8A | — (unavailable) | unsigned 1 byte | C | unsupported / none | Excluded performance / ST-RS feature |
| can0.polledSignalsMode22.rdu_sump_fluid_temp_22 | recorded diagnostic response 0x70B / 0x22:0x1E3F | — (unavailable) | signed 2 byte | C | unsupported / none | Excluded performance / ST-RS feature |
| can0.polledSignalsMode22.spark_advance_22 | recorded diagnostic response 0x7E8 / 0x22:0x116B | — (unavailable) | unsigned 2 byte | ° | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.spark_source_22 | recorded diagnostic response 0x7E8 / 0x22:0xTBD | — (unavailable) | unsigned 2 byte |  | unverified / none | Unknown/placeholder identifier |
| can0.polledSignalsMode22.stft_22 | recorded diagnostic response 0x7E8 / 0x22:0xF406 | — (unavailable) | unsigned 1 byte | % | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.tip_actual_abs_22 | recorded diagnostic response 0x7E8 / 0x22:0x033E | — (unavailable) | unsigned 2 byte | kPa | unsupported / none | Excluded performance / ST-RS feature |
| can0.polledSignalsMode22.tip_desired_abs_22 | recorded diagnostic response 0x7E8 / 0x22:0x0466 | — (unavailable) | unsigned 2 byte | kPa | unsupported / none | Excluded performance / ST-RS feature |
| can0.polledSignalsMode22._disabled_tire_pressure_lf | recorded diagnostic response 0x72E / 0x22:0x2813 | — (unavailable) | unsigned 2 byte | kPa | disabled / none | Disabled in vendor file |
| can0.polledSignalsMode22._disabled_tire_pressure_rf | recorded diagnostic response 0x72E / 0x22:0x2814 | — (unavailable) | unsigned 2 byte | kPa | disabled / none | Disabled in vendor file |
| can0.polledSignalsMode22._disabled_tire_pressure_lr | recorded diagnostic response 0x72E / 0x22:0x2816 | — (unavailable) | unsigned 2 byte | kPa | disabled / none | Disabled in vendor file |
| can0.polledSignalsMode22._disabled_tire_pressure_rr | recorded diagnostic response 0x72E / 0x22:0x2815 | — (unavailable) | unsigned 2 byte | kPa | disabled / none | Disabled in vendor file |
| can0.polledSignalsMode22.turbo_mfract_est_22 | recorded diagnostic response 0x7E8 / 0x22:0xTBD | — (unavailable) | unsigned 2 byte |  | unsupported / none | Excluded performance / ST-RS feature |
| can0.polledSignalsMode22.turbo_mfract_desired_22 | recorded diagnostic response 0x7E8 / 0x22:0xTBD | — (unavailable) | unsigned 2 byte |  | unsupported / none | Excluded performance / ST-RS feature |
| can0.polledSignalsMode22.turbo_turbine_flow_est_22 | recorded diagnostic response 0x7E8 / 0x22:0xTBD | — (unavailable) | unsigned 2 byte |  | unsupported / none | Excluded performance / ST-RS feature |
| can0.polledSignalsMode22.vct_e_angle_actual_22 | recorded diagnostic response 0x7E8 / 0x22:0x0319 | — (unavailable) | unsigned 2 byte | deg | unverified / none | No independently tested interpretation; unavailable; VCT-E angle actual, 16-bit signed big-endian at bytes 4-5. Formula: (signed(A)*256+B)/16. Request 0x7E0 [03 22 03 19], response 0x7E8 [05 62 03 19 XX XX] |
| can0.polledSignalsMode22.vct_e_angle_desired_22 | recorded diagnostic response 0x7E8 / 0x22:0x03BB | — (unavailable) | unsigned 2 byte | deg | unverified / none | No independently tested interpretation; unavailable; VCT-E angle desired, 16-bit signed big-endian at bytes 4-5. Formula: (signed(A)*256+B)/16. Request 0x7E0 [03 22 03 BB], response 0x7E8 [05 62 03 BB XX XX] |
| can0.polledSignalsMode22.vct_e_angle_error_22 | recorded diagnostic response 0x7E8 / 0x22:0x031B | — (unavailable) | unsigned 2 byte | deg | unverified / none | No independently tested interpretation; unavailable; VCT-E angle error, 16-bit signed big-endian at bytes 4-5. Formula: (signed(A)*256+B)/16. Request 0x7E0 [03 22 03 1B], response 0x7E8 [05 62 03 1B XX XX] |
| can0.polledSignalsMode22.vct_e_duty_cycle_22 | recorded diagnostic response 0x7E8 / 0x22:0x0317 | — (unavailable) | unsigned 2 byte | % | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.vct_i_angle_actual_22 | recorded diagnostic response 0x7E8 / 0x22:0x0318 | — (unavailable) | unsigned 2 byte | deg | unverified / none | No independently tested interpretation; unavailable; VCT-I angle actual, 16-bit signed big-endian at bytes 4-5. Formula: (signed(A)*256+B)/16. Request 0x7E0 [03 22 03 18], response 0x7E8 [05 62 03 18 XX XX] |
| can0.polledSignalsMode22.vct_i_angle_desired_22 | recorded diagnostic response 0x7E8 / 0x22:0x03BC | — (unavailable) | unsigned 2 byte | deg | unverified / none | No independently tested interpretation; unavailable; VCT-I angle desired, 16-bit signed big-endian at bytes 4-5. Formula: (signed(A)*256+B)/16. Request 0x7E0 [03 22 03 BC], response 0x7E8 [05 62 03 BC XX XX] |
| can0.polledSignalsMode22.vct_i_angle_error_22 | recorded diagnostic response 0x7E8 / 0x22:0x031A | — (unavailable) | unsigned 2 byte | deg | unverified / none | No independently tested interpretation; unavailable; VCT-I angle error, 16-bit signed big-endian at bytes 4-5. Formula: (signed(A)*256+B)/16. Request 0x7E0 [03 22 03 1A], response 0x7E8 [05 62 03 1A XX XX] |
| can0.polledSignalsMode22.vct_i_duty_cycle_22 | recorded diagnostic response 0x7E8 / 0x22:0x0316 | — (unavailable) | unsigned 2 byte | % | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.vss_front_left_22 | recorded diagnostic response 0x768 / 0x22:0x2B06 | — (unavailable) | unsigned 1 byte | km/h | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.vss_front_right_22 | recorded diagnostic response 0x768 / 0x22:0x2B07 | — (unavailable) | unsigned 1 byte | km/h | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.vss_rear_left_22 | recorded diagnostic response 0x768 / 0x22:0x2B08 | — (unavailable) | unsigned 1 byte | km/h | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.vss_rear_right_22 | recorded diagnostic response 0x768 / 0x22:0x2B09 | — (unavailable) | unsigned 1 byte | km/h | unverified / none | No independently tested interpretation; unavailable |
| can0.polledSignalsMode22.wgdc_actual_22 | recorded diagnostic response 0x7E8 / 0x22:0xTBD | — (unavailable) | unsigned 2 byte | % | unsupported / none | Excluded performance / ST-RS feature |
| can0.polledSignalsMode22.wgdc_desired_22 | recorded diagnostic response 0x7E8 / 0x22:0x0462 | — (unavailable) | unsigned 2 byte | % | unsupported / none | Excluded performance / ST-RS feature |
| can1.broadcastSignals.powerModeSupervisor | broadcast 0x80 | ignitionStatus | unsigned 4 bit enum |  | software_verified / lsb_linear | Comment-backed offline interpretation; Zetec not verified |
| can1.broadcastSignals.odometer | broadcast 0x2C0 | trip.odometerMiles | unsigned 24 bit | km | software_verified / msb_linear | Comment-backed offline interpretation; Zetec not verified |
| can1.broadcastSignals.rainLight | broadcast 0x2C0 | — (unavailable) | unsigned 4 bit enum | bool | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.ambientLight | broadcast 0x2C0 | — (unavailable) | unsigned 4 bit enum | bool | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.autoHeadlampDelay | broadcast 0x2C0 | — (unavailable) | unsigned 8 bit enum |  | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.clockHour | broadcast 0x230 | — (unavailable) | unsigned 8 bit | hour | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.clockMinute | broadcast 0x230 | — (unavailable) | unsigned 8 bit | minute | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.ambientTemp | broadcast 0x1A4 | — (unavailable) | unsigned 8 bit | C | unverified / none | Unsigned definition cannot represent subzero temperatures; defer canonical acceptance pending cold-weather validation |
| can1.broadcastSignals.tire_pressure_lf | broadcast 0x340 | — (unavailable) | unsigned 8 bit | psi | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.tire_pressure_rf | broadcast 0x340 | — (unavailable) | unsigned 8 bit | psi | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.tire_pressure_lr | broadcast 0x340 | — (unavailable) | unsigned 8 bit | psi | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.tire_pressure_rr | broadcast 0x340 | — (unavailable) | unsigned 8 bit | psi | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.hillStartAssist | broadcast 0x0A0 | — (unavailable) | unsigned 4 bit enum | bool | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.hillStartAssistAbs | broadcast 0x110 | — (unavailable) | unsigned 4 bit enum | bool | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.doorStatus | broadcast 0x80 | doors (4 active-low bits) | unsigned 4 bit enum bitmask | bitmask | software_verified / lsb_linear | Comment-backed offline interpretation; Zetec not verified |
| can1.broadcastSignals.hoodTrunkStatus | broadcast 0x80 | doors.boot | unsigned 4 bit enum bitmask | bitmask | software_verified / lsb_linear | Trunk-only interpretation from explicit enum; hood not added to schema |
| can1.broadcastSignals.parkingBrakeOn | broadcast 0x240 | warnings.parkingBrake | unsigned 1 bit | bool | software_verified / lsb_linear | Comment-backed offline interpretation; Zetec not verified |
| can1.broadcastSignals.awdFaultFlag | broadcast 0x240 | — (unavailable) | unsigned 2 bit |  | unsupported / none | Excluded performance / ST-RS feature |
| can1.broadcastSignals.ccStatus | broadcast 0x20 | cruiseControlStatus | unsigned 8 bit enum |  | software_verified / lsb_linear | Paused/transitional have no exact schema equivalent: invalid/unavailable, not invented |
| can1.broadcastSignals.ccSetSpeedKph | broadcast 0x3A | — (unavailable) | unsigned 8 bit | kph | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.ccSetSpeedHighBit | broadcast 0x3A | — (unavailable) | unsigned 1 bit | bit | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.leftTurnSignal | broadcast 0x3A | warnings.turnLeft | unsigned 1 bit | bool | software_verified / lsb_linear | Comment-backed offline interpretation; Zetec not verified |
| can1.broadcastSignals.rightTurnSignal | broadcast 0x3A | warnings.turnRight | unsigned 1 bit | bool | software_verified / lsb_linear | Comment-backed offline interpretation; Zetec not verified |
| can1.broadcastSignals.reverseSwitch | broadcast 0x3A | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.keyNotInVehicle | broadcast 0x100 | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.keyFobBatteryLow | broadcast 0x80 | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.brakeFluidLow | broadcast 0x290 | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.lowBeamOn | broadcast 0x80 | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.highBeamOn | broadcast 0x1A8 | warnings.highBeam | unsigned 1 bit | bool | software_verified / lsb_linear | Comment-backed offline interpretation; Zetec not verified |
| can1.broadcastSignals.headlampSwitch | broadcast 0x1B0 | — (unavailable) | unsigned 8 bit | enum | unverified / none | Comment contradicts itself: bits 6-7 versus high-nibble values 0x4_/0x8_/0xC_; excluded |
| can1.broadcastSignals.stalkLampsOn | broadcast 0x1E0 | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.fogLightOn | broadcast 0x1B0 | — (unavailable) | unsigned 1 bit | bool | unverified / none | Front/rear identity not supplied; neither lamp inferred |
| can1.broadcastSignals.batteryIndicator | broadcast 0x300 | — (unavailable) | unsigned 4 bit enum | SED | unverified / none | Four-bit start 10 lacks independently corroborated extraction convention |
| can1.broadcastSignals.airbagIndicatorRequest | broadcast 0x040 | warnings.airbag | unsigned 8 bit enum | enum | software_verified / motorola_sawtooth | Comment-backed offline interpretation; Zetec not verified |
| can1.broadcastSignals.passengerOccupant | broadcast 0x040 | — (unavailable) | unsigned 8 bit enum | enum | unverified / none | No independently tested interpretation; unavailable; MS-CAN: 0x040 byte 2 passenger occupancy. 0x80=empty, 0x40=occupied, 0xC0=bulb-check. Decoded/available; not yet consumed by a QML property. |
| can1.broadcastSignals.airbagDriverSteering | broadcast 0x435 | — (unavailable) | unsigned 3 bit enum | SED | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.airbagDriverSeat | broadcast 0x435 | — (unavailable) | unsigned 3 bit enum | SED | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.airbagDriverCurtain | broadcast 0x435 | — (unavailable) | unsigned 3 bit enum | SED | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.airbagPassFront | broadcast 0x435 | — (unavailable) | unsigned 3 bit enum | SED | unverified / none | No independently tested interpretation; unavailable; MS-CAN: Passenger front airbag status (tracks occupancy by design - suppression) |
| can1.broadcastSignals.airbagPassSeat | broadcast 0x435 | — (unavailable) | unsigned 3 bit enum | SED | unverified / none | No independently tested interpretation; unavailable; MS-CAN: Passenger seat airbag status (tracks occupancy by design - suppression) |
| can1.broadcastSignals.airbagPassCurtain | broadcast 0x435 | — (unavailable) | unsigned 3 bit enum | SED | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.seatbeltWarning | broadcast 0x60 | — (unavailable) | unsigned 1 bit | bool | unverified / none | Multiplexed buckle signal; discriminator not supplied |
| can1.broadcastSignals.oilPressure | broadcast 0xTBD | — (unavailable) | unsigned 0 bit | psi | unverified / none | Unknown/placeholder identifier |
| can1.broadcastSignals.oilPressureWarning | broadcast 0x250 | warnings.oilPressure | unsigned 4 bit enum | SED | software_verified / motorola_sawtooth | Comment-backed offline interpretation; Zetec not verified |
| can1.broadcastSignals.milRequest | broadcast 0x250 | warnings.checkEngine | unsigned 3 bit enum | SED | software_verified / motorola_sawtooth | Comment-backed offline interpretation; Zetec not verified |
| can1.broadcastSignals.celGenericWarning | broadcast 0x2A0 | — (unavailable) | unsigned 8 bit | SED | unverified / none | No independently tested interpretation; unavailable; MS-CAN: CEL generic warning (values unknown - monitor candump) |
| can1.broadcastSignals.brakeFault | broadcast 0xTBD | — (unavailable) | unsigned 0 bit | psi | unverified / none | Unknown/placeholder identifier |
| can1.broadcastSignals.tcsLamp | broadcast 0x70 | — (unavailable) | unsigned 1 bit | bool | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.tcsStatus | broadcast 0x70 | — (unavailable) | unsigned 16 bit enum |  | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.tcsButtonPressed | broadcast 0x265 | — (unavailable) | unsigned 8 bit enum |  | unverified / none | No independently tested interpretation; unavailable |
| can1.broadcastSignals.rsDriveMode | broadcast 0x345 | — (unavailable) | unsigned 16 bit enum |  | unsupported / none | Excluded performance / ST-RS feature |
| can1.broadcastSignals.rsDriveConfirm | broadcast 0x415 | — (unavailable) | unsigned 24 bit |  | unsupported / none | Excluded performance / ST-RS feature |
| can1.broadcastSignals.rsDriveModeButton | broadcast 0x1B0 | — (unavailable) | unsigned 8 bit enum |  | unsupported / none | Excluded performance / ST-RS feature |
| can1.broadcastSignals.rsSuspensionButtonPressed | broadcast 0x70 | — (unavailable) | unsigned 1 bit enum | bool | unsupported / none | Excluded performance / ST-RS feature |
| can1.broadcastSignals.rsLaunchControl | broadcast 0x225 | — (unavailable) | unsigned 1 bit enum | bool | unsupported / none | Excluded performance / ST-RS feature |
| can1.broadcastSignals.tpms | broadcast 0xTBD | — (unavailable) | unsigned 0 bit | psi | unverified / none | Unknown/placeholder identifier |
| can1.polledSignals.steering_wheel_controls | recorded diagnostic response 0x728 / 0x22:0x412C | UI event only | unsigned 1 byte | button | software_verified / response_be | Comment-backed offline interpretation; Zetec not verified |
| can1.polledSignals.fuelPercentSmoothed | recorded diagnostic response 0x728 / 0x22:0x61B1 | fuelLevelPct | unsigned 1 byte | % | software_verified / response_be | Comment-backed offline interpretation; Zetec not verified |
| can1.polledSignals.distanceToEmpty | recorded diagnostic response 0x728 / 0x22:0xDCAA | rangeMiles | unsigned 2 byte | km | software_verified / response_be | Comment-backed offline interpretation; Zetec not verified |

## Shared/overlapping candidate definitions

These are conservative geometry overlaps, not proof of identical semantics. TBD diagnostic placeholders are excluded from overlap identity.

- `can0.broadcastSignals.accel_pedal_position` / `can0.broadcastSignals.brake_pedal_status`
- `can0.broadcastSignals.accel_pedal_position` / `can0.broadcastSignals.reverse_status`
- `can0.broadcastSignals.hillStartAssistStatus` / `can0.broadcastSignals.hillStartAssistChime`
- `can0.polledSignalsMode22.afr_actual_22` / `can0.polledSignalsMode22.lambda_eq_ratio_22`
- `can1.broadcastSignals.rainLight` / `can1.broadcastSignals.ambientLight`
- `can1.broadcastSignals.airbagIndicatorRequest` / `can1.broadcastSignals.passengerOccupant`

## Test execution and outstanding validation

The synthetic fixture is independently selected raw bytes, not output from an encoder paired with the decoder. Tests cover loader inventory/checksums/format, network separation, multiple extraction conventions, signed values, scales/offsets, enums/active-low masks, invalid and truncated payloads, diagnostic service matching, missing warnings, 86s at 1x / 43s at 2x / 172s at 0.5x, loops/EOF/sparse source age, recorded origins, WebSocket read-only/origin/reconnect behavior, and existing CSV/JSON/simulator/deployment regressions. Actual final execution results are recorded in the implementation summary below.

Outstanding: real Zetec captures/golden vectors and professional validation; headlamp/fog/subzero ambient/multiplexed/ambiguous definitions; Windows desktop and Raspberry Pi 5 kiosk/performance validation; full production static release validation on target systems. Software tests cannot prove vehicle safety or applicability. Raw text candump, ASC, BLF, CAN-FD and reassembled ISO-TP logs are not accepted formats in this phase; convert offline to the explicit JSON event format without inventing definitions.

## Implementation files and executed verification

Modified existing files:
- `backend/app/models.py`, `backend/app/main.py`, `backend/app/providers/__init__.py`.
- `src/telemetry/types.ts`, `src/telemetry/validator.ts`.
- `src/components/cluster/InstrumentCluster.tsx` (navigation only, no visual changes), `DeveloperPanel.tsx`, `TelemetryInspector.tsx`, `RecordingPanel.tsx`.
- `README.md`, `AGENTS.md`, `roadmap.md`.

Created files:
- `backend/app/can/__init__.py`, `mapping_loader.py`, `validation.py`, `decoder.py`, `signal_adapter.py`, `compatibility.json`.
- Unmodified vendor copies `backend/app/can/mappings/can0_hs.json`, `can1_ms.json`.
- `backend/app/providers/can_replay.py`.
- `backend/tests/test_can_mapping.py`, `test_can_decoder.py`, `test_can_replay.py`.
- `src/telemetry/can-diagnostics.ts`, `src/components/cluster/CanMappingDiagnostics.tsx`.
- `src/test/can-diagnostics.test.ts`, `src/test/can-navigation.test.tsx`.
- `recordings/focus-can-synthetic.json`, this audit, and a saved concise integration plan.

Final executed checks (Linux sandbox, Python 3.13): **121 Python tests passed** (`backend/tests` plus `deploy/tests`, including 63 new CAN tests); **80 frontend tests passed** across nine files. Preview compilation was checked and reported OK. Browser checks used real local FastAPI WebSocket replay: 1920×720 moving RPM/MPH needles (12 and 4 distinct rotation samples), explicit RECORDED centre label, independent stale RPM filtering, unavailable headlamp mappings, navigation opt-in, backend playback progress and a 991×861 console with no horizontal overflow. No browser JavaScript errors or external HTTP requests were observed. Mapping copies were byte-compared with the uploads; pinned hash assertions also passed.

A development backend initially occupied the ports needed by two deployment integration tests; that run failed. After stopping the development process and running the suite in isolation, all tests passed. No Windows/PowerShell or Pi hardware tests were executed; the production static artifact is not certified by these preview checks.
