import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOceanRouteModel } from '../src/lib/ocean-route/model';

test('uses official event codes instead of newest-first event ordering for route endpoints', () => {
  const model = buildOceanRouteModel({
    selectedContainerNumber: 'PI2640SMN3501',
    record: {
      containerId: 'subscription-1',
      detail: {
        originPort: 'XIAMEN',
        destinationPort: 'MANILA NORTH HARBOUR',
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
