"""Vendor inventory and conservative offline-policy tests, not vehicle certification."""
import json
from pathlib import Path
import sys
import pytest
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.can.mapping_loader import load_mappings, ROOT


def test_original_mapping_inventory_and_hashes():
    mappings = load_mappings()
    assert len(mappings.definitions) == 180
    assert sum(d.network == 'can0' for d in mappings.definitions) == 121
    assert sum(d.network == 'can1' for d in mappings.definitions) == 59
    assert mappings.hashes == {
        'can0_hs.json': '1a7d479689fca5b8a1a780dd4ca7e63bab094778407d7a62bf236970f1097e51', 'can1_ms.json': 'ad7c886124c123d829e117b35d590d72d7e86e18b0fc3400c32bb0d45ea9f2f4',
    }
    assert len(mappings.notes) == 5
    assert any('airbagIndicatorRequest' in a and 'passengerOccupant' in b for a, b in mappings.overlaps)

@pytest.mark.parametrize('mutation', ['format', 'version', 'network'])
def test_reject_wrong_mapping_format(tmp_path, mutation):
    raw = json.loads((ROOT / 'mappings/can0_hs.json').read_text())
    raw['meta'][{'format':'format','version':'version','network':'bus'}[mutation]] = 'invalid'
    path = tmp_path / 'mapping.json'
    path.write_text(json.dumps(raw))
    with pytest.raises(ValueError): load_mappings([path])

def test_disabled_placeholder_and_performance_definitions_never_accepted():
    definitions = {d.name: d for d in load_mappings().definitions}
    assert definitions['_disabled_tire_pressure_lf'].status == 'disabled'
    assert definitions['oilPressure'].status == 'unverified'
    assert definitions['rsDriveMode'].status == 'unsupported'
    assert definitions['boost_pressure'].status == 'unsupported'
    assert definitions['headlampSwitch'].status == 'unverified'
    assert definitions['fogLightOn'].status == 'unverified'
    assert definitions['ambientTemp'].status == 'unverified'
    assert definitions['seatbeltWarning'].status == 'unverified'
