"""Print the coordinate seed as JSON; takes a local WPI GeoService JSON export."""
import collections
import json
import math
from pathlib import Path
import re
import sys


SOURCE = 'NGA World Port Index (UN OCHA November 2025 mirror)'
SEEDS = Path(__file__).with_name('seed-data')


def name_key(country, name):
    if not country or not name:
        return None
    # Strip only an explicit country suffix; keep terminal/directional qualifiers.
    name = re.sub(r',\s*' + re.escape(country) + r'\s*$', '', name, flags=re.I)
    return country.upper(), ' '.join(name.upper().split())


with open(sys.argv[1], encoding='utf-8') as f:
    wpi = json.load(f)
if wpi.get('exceededTransferLimit') or not wpi.get('features'):
    raise ValueError('Expected a complete WPI export')
ports = json.loads((SEEDS / 'ocean-ports.json').read_text(encoding='utf-8'))
verified = json.loads((SEEDS / 'ocean-port-coordinate-overrides.json').read_text(encoding='utf-8'))
wpi_names = collections.defaultdict(list)
for feature in wpi['features']:
    entry = feature['attributes']
    key = name_key(entry['country'], entry['port_name'])
    if key:
        wpi_names[key].append(entry)
keys = [name_key(port['countryCd'], port['portNameEn']) for port in ports]
counts = collections.Counter(keys)
result = {entry['portCode']: entry for entry in verified}
for port, key in zip(ports, keys):
    code = port['portCode']
    matches = wpi_names.get(key, [])
    if code in result or counts[key] != 1 or len(matches) != 1:
        continue
    entry = matches[0]
    lat, lng = entry['latitude'], entry['longitude']
    if not (isinstance(lat, (int, float)) and isinstance(lng, (int, float))
            and math.isfinite(lat) and math.isfinite(lng) and abs(lat) <= 90 and abs(lng) <= 180
            and (lat, lng) != (0, 0)):
        continue
    result[code] = dict(portCode=code, latitude=lat, longitude=lng,
                        coordinateSource=f"{SOURCE}, {entry['index_no']} {entry['port_name']}")
print('[\n' + ',\n'.join('  ' + json.dumps(result[code], ensure_ascii=False, separators=(',', ':'))
                       for code in sorted(result)) + '\n]')
