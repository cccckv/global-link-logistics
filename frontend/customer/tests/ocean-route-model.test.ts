import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOceanRouteModel } from '../src/lib/ocean-route/model';

const xiamen = { code: 'CNXMN', name: '厦门港', coordinates: { latitude: 24.45, longitude: 118.066667 } };
const manilaNorth = { code: 'PHMNN', name: '马尼拉北港', coordinates: { latitude: 14.617778, longitude: 120.943889 } };
const manila = { code: 'PHMNL', name: '马尼拉', coordinates: { latitude: 14.583333, longitude: 120.966667 } };

test('uses dictionary coordinates instead of newest-first event ordering for route endpoints', () => {
  const model = buildOceanRouteModel({
    selectedContainerNumber: 'PI2640SMN3501',
    record: {
      containerId: 'subscription-1',
      routePorts: { origin: xiamen, destination: manilaNorth },
      detail: {
        originPort: 'XIAMEN',
        destinationPort: 'MANILA NORTH HARBOUR',
        originPortCode: 'CNXMN',
        destinationPortCode: 'PHMNN',
        containers: [{
          number: 'PI2640SMN3501',
          events: [
            { code: 'BDAR', time: '2026-01-20 08:00:00', location: 'WRONG EVENT LOCATION' },
          ],
        }],
      },
    },
  });

  assert.equal(model.kind, 'complete');
  if (model.kind !== 'complete') return;
  assert.equal(model.origin.name, '厦门港');
  assert.equal(model.destination.name, '马尼拉北港');
});

test('prefers the official port code to a conflicting display name', () => {
  const model = buildOceanRouteModel({ record: { routePorts: { origin: xiamen, destination: manila }, detail: {
    originPortCode: 'CNXMN', originPort: '清迈',
    destinationPortCode: 'PHMNL', destinationPort: 'MANILA NORTH HARBOUR', containers: [],
  } } });

  assert.equal(model.kind, 'complete');
  if (model.kind !== 'complete') return;
  assert.equal(model.origin.name, '厦门港');
  assert.equal(model.destination.name, '马尼拉');
  assert.ok(model.geometry.arc);
});

test('reports known code without coordinates and does not use a stored fallback', () => {
  const model = buildOceanRouteModel({ record: {
    routePorts: { origin: xiamen, destination: { ...manila, coordinates: null } },
    detail: { originPortCode: 'CNXMN', destinationPortCode: 'PHMNL', destinationPortFallback: '马尼拉南港' },
  } });
  assert.equal(model.kind, 'partial');
  assert.equal(model.destinationLabel, '马尼拉');
  assert.equal(model.geometry.arc, null);
  assert.deepEqual(model.portWarnings, ['目的港坐标待核实：PHMNL']);
});

test('uses fixed local ports when official codes are missing', () => {
  const model = buildOceanRouteModel({ record: { detail: { originPortFallback: '厦门港', destinationPortFallback: '马尼拉南港' } } });
  assert.equal(model.kind, 'complete');
  assert.ok(model.geometry.arc);
});

test('does not use an official display name to invent coordinates for an unknown code', () => {
  const model = buildOceanRouteModel({
    selectedContainerNumber: 'BOX-1',
    routeContext: { id: 'container-1', number: 'BOX-1', originPort: '厦门', destinationPort: '马尼拉' },
    record: { containerId: 'container-1', detail: {
      originPortCode: 'UNKNOWN', originPort: 'XIAMEN', destinationPortCode: 'UNKNOWN', destinationPort: 'MANILA', containers: [],
    } },
  });

  assert.equal(model.kind, 'empty');
  assert.equal(model.origin, null);
  assert.equal(model.destination, null);
  assert.equal(model.destinationLabel, 'MANILA');
  assert.deepEqual(model.portWarnings, [
    '官方起运港代码未核实：UNKNOWN',
    '官方目的港代码未核实：UNKNOWN',
  ]);
});

test('does not use local fallback when the official code is unknown', () => {
  const model = buildOceanRouteModel({ record: { detail: {
    originPortCode: 'UNKNOWN-POL', originPort: 'UPSTREAM NAME', originPortFallback: '厦门港',
    destinationPortCode: 'UNKNOWN-POD', destinationPort: 'UPSTREAM DESTINATION', destinationPortFallback: '马尼拉南港', containers: [],
  } } });

  assert.equal(model.kind, 'empty');
  assert.deepEqual(model.portWarnings, [
    '官方起运港代码未核实：UNKNOWN-POL',
    '官方目的港代码未核实：UNKNOWN-POD',
  ]);
});
