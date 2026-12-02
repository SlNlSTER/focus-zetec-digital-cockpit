"""Independent hand-computed byte vectors; do not use decoder-generated encodings."""
from pathlib import Path
import sys
from dataclasses import replace
import pytest
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.can.decoder import CanRecord, OfflineCanDecoder, extract_bits
from app.can.mapping_loader import MappingSet, load_mappings
from app.can.signal_adapter import SignalAdapter

@pytest.fixture
def decoder(): return OfflineCanDecoder(load_mappings())

def record(net, id, data, t=0): return CanRecord.parse({'timestampMs': t, 'network': net, 'id': id, 'data': data})
def named(decoded, name): return next(d for d in decoded if d.definition.name == name)

def test_rpm_uses_lower_nibble_and_speed_is_big_endian(decoder):
    assert named(decoder.decode(record('can0','0x90','00 00 CA 00 A1 F4 00 00')),'rpm').value == 1000
    speed = named(decoder.decode(record('can0','0x130','00 00 00 00 00 00 12 34')),'speedKph')
    assert speed.value == pytest.approx(46.6)
    adapter = SignalAdapter(); adapter.accept(speed, 1000)
    assert adapter.frame_fields()['speedMph'] == pytest.approx(28.9558886)
    coolant = named(decoder.decode(record('can0','0x2F0','00 00 00 00 00 96 00 00')),'coolant_temp')
    assert coolant.value == 90

@pytest.mark.parametrize('convention,data,start,length,expected', [
    ('msb_linear',b'\x12\x34',0,16,4660),
    ('lsb_linear',b'\x12\x34',0,16,13330),
    ('motorola_sawtooth',b'\x58',6,4,11),
])
def test_explicit_byte_conventions(convention,data,start,length,expected):
    assert extract_bits(data,start,length,convention) == expected

def test_signed_twos_complement_scaling_and_offset(decoder):
    result = named(decoder.decode(record('can0','0x768','05 62 2B 0C FF FE 00 00')),'lateral_acceleration_22')
    assert result.raw == -2 and result.value == -0.01
    assert extract_bits(b'\xff\xfe',0,16,'msb_linear',True) == -2
    assert extract_bits(b'\xfe\xff',0,16,'lsb_linear',True) == -2


def test_network_separation_and_active_low_doors(decoder):
    assert named(decoder.decode(record('can0','0x80','00 00 07 3E 00 00 00 00')),'accel_pedal_position').value is None
    assert not any(d.definition.name == 'doorStatus' for d in decoder.decode(record('can0','0x80','00 00 07 3E 00 00 00 00')))
    items = decoder.decode(record('can1','0x80','00 00 07 3E 00 00 00 00'))
    adapter = SignalAdapter()
    for d in items: adapter.accept(d, 1000)
    assert adapter.frame_fields()['doors'] == {'driver':True,'passenger':False,'rearLeft':False,'rearRight':False,'boot':False}
    assert adapter.frame_fields()['ignitionStatus'] == 'on'

@pytest.mark.parametrize('byte,expected', [('40',False),('80',False),('C0',True),('D0',True)])
def test_airbag_occupancy_never_false_triggers(decoder,byte,expected):
    result = named(decoder.decode(record('can1','0x40',f'00 00 {byte} 00 00 00 00 00')),'airbagIndicatorRequest')
    adapter = SignalAdapter(); adapter.accept(result,1000)
    assert adapter.frame_fields()['warnings']['airbag'] is expected


def test_enum_unknown_is_invalid_not_false(decoder):
    result = named(decoder.decode(record('can1','0x250','00 00 00 00 00 00 00 00')),'milRequest')
    adapter = SignalAdapter(); adapter.accept(result,1000)
    assert adapter.frame_fields()['warnings']['checkEngine'] is None
    assert adapter.frame_fields()['warningValidity']['checkEngine'] == 'invalid'


def test_truncated_invalid_unknown_and_sentinels(decoder):
    assert named(decoder.decode(record('can0','0x90','00 00')),'rpm').validity == 'invalid'
    assert decoder.decode(record('can1','0x777','00 00 00 00 00 00 00 00')) == []
    assert named(decoder.decode(record('can0','0x180','00 00 03 FF 00 00 00 00')),'lateral_accel').validity == 'invalid'
    d = next(d for d in decoder.mappings.definitions if d.name == 'rpm')
    unavailable = replace(d, policy={**d.policy,'unavailableRaw':[500]})
    dec = OfflineCanDecoder(MappingSet([unavailable],[],{},[],[]))
    assert dec.decode(record('can0','0x90','00 00 CA 00 A1 F4 00 00'))[0].validity == 'missing'


def test_recorded_diagnostics_pid_and_pci_checks(decoder):
    result = named(decoder.decode(record('can1','0x728','05 62 DC AA 13 88 00 00')),'distanceToEmpty')
    assert result.value == 500
    adapter = SignalAdapter(); adapter.accept(result,1000)
    assert adapter.frame_fields()['rangeMiles'] == 311
    assert decoder.decode(record('can1','0x728','05 62 DC AB 13 88 00 00')) == []
    assert decoder.decode(record('can1','0x728','03 22 DC AA 00 00 00 00')) == []
    assert named(decoder.decode(record('can1','0x728','04 62 DC AA 13 88 00 00')),'distanceToEmpty').validity == 'invalid'
    assert named(decoder.decode(record('can1','0x728','10 62 DC AA 13 88 00 00')),'distanceToEmpty').validity == 'invalid'


def test_out_of_schema_values_not_clamped(decoder):
    result = named(decoder.decode(record('can1','0x728','04 62 61 B1 FF 00 00 00')),'fuelPercentSmoothed')
    adapter=SignalAdapter(); adapter.accept(result,1000)
    assert adapter.frame_fields()['fuelLevelPct'] is None
    assert adapter.frame_fields()['signalValidity']['fuelLevelPct'] == 'invalid'
    assert named(decoder.decode(record('can0','0x7E8','03 41 04 FF 00 00 00 00')),'load_actual_01').value == 100

@pytest.mark.parametrize('row', [
    {'timestampMs':-1,'network':'can0','id':'0x90','data':'00'},
    {'timestampMs':0,'network':'vehicle','id':'0x90','data':'00'},
    {'timestampMs':0,'network':'can0','id':'0xTBD','data':'00'},
    {'timestampMs':0,'network':'can0','id':'0x90','data':[256]},
])
def test_malformed_records_rejected(row):
    with pytest.raises(ValueError): CanRecord.parse(row)

@pytest.mark.parametrize('net,id,data,name,expected', [
    ('can0','0x90','00 00 CA 00 A1 F4 00 00','baro_pressure',101),
    ('can0','0x1C0','00 A0 00 00 00 00 00 00','absIndicator',1),
    ('can0','0x1C0','00 A0 00 00 00 00 00 00','tcsIndicator',1),
    ('can0','0xC8','00 00 00 40 00 00 00 00','ebrake_status',1),
    ('can0','0x180','00 00 02 00 00 00 00 00','lateral_accel',0),
    ('can0','0x160','00 00 00 00 00 00 02 00','longitudinal_accel',0),
    ('can1','0x2C0','00 00 00 00 00 01 86 A0','odometer',100000),
    ('can1','0x80','00 00 04 2E 00 00 00 00','powerModeSupervisor',4),
    ('can1','0x80','00 00 04 2E 00 00 00 00','doorStatus',14),
    ('can1','0x80','00 00 04 2E 00 00 00 00','hoodTrunkStatus',2),
    ('can1','0x3A','00 0C 00 00 00 00 00 00','leftTurnSignal',1),
    ('can1','0x3A','00 0C 00 00 00 00 00 00','rightTurnSignal',1),
    ('can1','0x1A8','00 01 00 00 00 00 00 00','highBeamOn',1),
    ('can1','0x240','00 00 00 C0 00 00 00 00','parkingBrakeOn',1),
    ('can1','0x20','07 00 00 00 00 00 00 00','ccStatus',7),
    ('can1','0x250','28 58 00 00 00 00 00 00','milRequest',5),
    ('can1','0x250','28 58 00 00 00 00 00 00','oilPressureWarning',11),
    ('can0','0x7E8','03 41 05 7E 00 00 00 00','coolant_temp_01',86),
    ('can0','0x7E8','04 41 0C 1F 40 00 00 00','engine_speed_01',2000),
    ('can0','0x7E8','03 41 0D 64 00 00 00 00','vehicle_speed_01',100),
    ('can0','0x7E8','03 41 33 65 00 00 00 00','baro_pressure_01',101),
    ('can0','0x7E8','03 41 04 99 00 00 00 00','load_actual_01',60),
    ('can0','0x7E8','03 41 11 33 00 00 00 00','throttle_position_01',20),
    ('can0','0x7E8','04 41 42 36 B0 00 00 00','battery_voltage_01',14),
    ('can0','0x7E8','04 62 05 7D 6E 00 00 00','ambient_temp_22',15),
    ('can1','0x728','04 62 61 B1 4B 00 00 00','fuelPercentSmoothed',75),
    ('can1','0x728','04 62 41 2C 80 00 00 00','steering_wheel_controls',128),
])
def test_all_remaining_allowlisted_comment_vectors(decoder,net,id,data,name,expected):
    decoded = named(decoder.decode(record(net,id,data)),name)
    assert decoded.validity == 'valid'
    assert decoded.value == pytest.approx(expected)
