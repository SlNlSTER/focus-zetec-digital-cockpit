"""Offline event clocks, sparse ages, schema and restricted WebSocket regressions."""
from pathlib import Path
import sys
import json
import pytest
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from app.main import create_app, create_provider
from app.models import TelemetryFrame
from app.providers.can_replay import CanReplayTelemetryProvider

ROOT=Path(__file__).resolve().parents[2]
NOW=1700000000000
ORIGIN={'origin':'http://127.0.0.1:4173'}
def row(t, id='0x90', data='00 00 CA 00 A1 F4 00 00', network='can0'):
    return {'timestampMs':t,'network':network,'id':id,'data':data}

@pytest.mark.parametrize('rate,seconds', [(0.5,172),(1.0,86),(2.0,43)])
def test_86_second_original_timeline(rate,seconds):
    p=CanReplayTelemetryProvider([row(0),row(86000,data='00 00 CA 00 03 E8 00 00')],playback_rate=rate,loop=False)
    assert p.sample(0,NOW).rpm==1000
    assert p.sample(seconds-0.01,NOW+round((seconds-0.01)*1000)).rpm==1000
    assert p.sample(0.01,NOW+seconds*1000).rpm==2000
    assert p.duration==86000


def test_sparse_measurements_retain_source_timestamps_and_missing_warning_data():
    p=CanReplayTelemetryProvider([row(0),row(5000,'0x1A8','00 01 00 00 00 00 00 00','can1')],loop=False)
    f=p.sample(0,NOW)
    assert f.warnings is None and f.boostPsi is None and f.gear is None
    f=p.sample(5,NOW+5000)
    assert f.rpm==1000 and f.signalTimestamps['rpm']==NOW
    assert f.warnings.highBeam is True and f.warnings.abs is None
    assert f.warningValidity['abs']=='missing'
    last=p.sample(2,NOW+7000)
    assert last.signalTimestamps['rpm']==NOW
    assert last.warningTimestamps['highBeam']==NOW+5000


def test_sort_duplicates_process_all_crossed_events_and_loop_reset():
    p=CanReplayTelemetryProvider([row(1000,'0x1A8','00 01 00 00 00 00 00 00','can1'),row(0),row(0,'0x130','00 00 00 00 00 00 13 88')])
    f=p.sample(0,NOW)
    assert f.rpm==1000 and f.speedMph==pytest.approx(31.06855)
    f=p.sample(1,NOW+1000); assert f.warnings.highBeam is True
    f=p.sample((p.cycle-1000)/1000,NOW+round(p.cycle))
    assert f.warnings is None  # Late-loop cached high beam does not survive restart.
    assert f.signalTimestamps['rpm']==NOW+round(p.cycle)
    assert f.sequence==3


def test_malformed_rows_reported_and_never_fall_back():
    p=CanReplayTelemetryProvider([{},row(0),row(1,data='00')],loop=False)
    assert p.sample(0,NOW).canDiagnostics.malformedRecords==1
    f=p.sample(.001,NOW+1)
    assert f.rpm is None and f.signalValidity['rpm']=='invalid' and f.dataOrigin=='recorded'
    with pytest.raises(ValueError): CanReplayTelemetryProvider([{}])


def test_fixture_schema_and_payload_limit():
    p=CanReplayTelemetryProvider.from_file(ROOT/'recordings/focus-can-synthetic.json')
    f=p.sample(0,NOW)
    assert f.dataOrigin=='recorded' and f.rpm==1000 and f.fuelLevelPct==75
    assert f.trip.odometerMiles==pytest.approx(62137.1)
    assert f.headlightStatus is None and f.outsideTempC==15
    assert len(f.model_dump_json()) < 65536
    assert TelemetryFrame.model_validate_json(f.model_dump_json()).rpm==1000


def test_prerecorded_control_edges_crossed_once_and_not_repeated():
    p=CanReplayTelemetryProvider([row(0),row(100,'0x728','04 62 41 2C 10 00 00 00','can1'),row(150,'0x728','04 62 41 2C 10 00 00 00','can1'),row(200,'0x728','04 62 41 2C 00 00 00 00','can1'),row(250,'0x728','04 62 41 2C 08 00 00 00','can1')],loop=False)
    p.sample(0,NOW)
    f=p.sample(.25,NOW+250)
    assert [e.action for e in f.canDiagnostics.events]==['up','down']
    f=p.sample(.01,NOW+260)
    assert f.canDiagnostics is None


def test_factory_explicit_selection_and_existing_modes(monkeypatch):
    assert create_provider().data_origin=='simulated'
    assert create_provider(recording='focus-bench-synthetic.csv').data_origin=='recorded'
    assert create_provider(recording='focus-can-synthetic.json',provider='can-replay').provider_id.startswith('recorded:can-replay:')
    monkeypatch.setenv('TELEMETRY_PROVIDER','can-replay')
    monkeypatch.setenv('TELEMETRY_RECORDING','focus-can-synthetic.json')
    assert create_provider().data_origin=='recorded'
    with pytest.raises(ValueError): create_provider(recording='../can.json')
    with pytest.raises(ValueError): create_provider(recording='focus-bench-synthetic.csv')


def test_can_websocket_reconnect_security_and_compatibility():
    app=create_app(max_connections=1)
    url='/ws/telemetry?provider=can-replay&recording=focus-can-synthetic.json&rate=2&loop=false'
    with TestClient(app) as client:
        for _ in range(2):
            with client.websocket_connect(url,headers=ORIGIN) as ws:
                f=TelemetryFrame.model_validate(ws.receive_json())
                assert f.dataOrigin=='recorded' and f.sequence==1 and f.rpm==1000
                ws.send_text('command')
                with pytest.raises(WebSocketDisconnect) as exc:
                    while True: ws.receive_json()
                assert exc.value.code==1008
            assert app.state.active_connections==0
        with pytest.raises(WebSocketDisconnect) as exc:
            with client.websocket_connect(url,headers={'origin':'http://foreign.invalid'}): pass
        assert exc.value.code==1008


def test_explicit_invalid_record_and_forged_vehicle_origin(tmp_path):
    source=ROOT/'recordings/focus-can-synthetic.json'
    payload=json.loads(source.read_text())
    payload['dataOrigin']='vehicle'
    path=tmp_path/'forged.json'; path.write_text(json.dumps(payload))
    p=CanReplayTelemetryProvider.from_file(path)
    assert p.sample(0,NOW).dataOrigin=='recorded'
    invalid={**row(0),'valid':False}
    assert CanReplayTelemetryProvider([invalid]).sample(0,NOW).signalValidity['rpm']=='invalid'
    with pytest.raises(ValueError): CanReplayTelemetryProvider([row(0)],playback_rate=True)


def test_navigation_queue_does_not_drop_crossed_events():
    rows=[row(0)]
    for i in range(70):
        rows.append(row(2*i+1,'0x728','04 62 41 2C 10 00 00 00','can1'))
        rows.append(row(2*i+2,'0x728','04 62 41 2C 00 00 00 00','can1'))
    p=CanReplayTelemetryProvider(rows,loop=False)
    p.sample(0,NOW)
    first=p.sample(.14,NOW+140)
    second=p.sample(.01,NOW+150)
    assert len(first.canDiagnostics.events)==64
    assert len(second.canDiagnostics.events)==6
    assert len({e.id for e in first.canDiagnostics.events+second.canDiagnostics.events})==70


def test_monotonic_clock_ignores_wall_clock_jump_and_equal_time_source_conflict():
    p=CanReplayTelemetryProvider([row(0),row(1000,data='00 00 CA 00 03 E8 00 00')],loop=False)
    p.sample(0,NOW)
    assert p.sample(.1,NOW+20000).rpm==1000  # Receipt wall time cannot advance source clock.
    assert p.elapsed==100
    from app.can.decoder import OfflineCanDecoder,CanRecord
    from app.can.mapping_loader import load_mappings
    from app.can.signal_adapter import SignalAdapter
    decoder=OfflineCanDecoder(load_mappings()); adapter=SignalAdapter()
    for definition in decoder.decode(CanRecord.parse(row(0))): adapter.accept(definition,NOW)
    diagnostic=row(0,'0x7E8','04 41 0C 1F 40 00 00 00')
    for definition in decoder.decode(CanRecord.parse(diagnostic)): adapter.accept(definition,NOW)
    assert adapter.frame_fields()['rpm']==1000  # Broadcast priority wins an equal-time conflict.
    assert adapter.conflicts==1
