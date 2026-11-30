import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { OceanProviderError, OceanTrackingProvider } from './provider';

test('official ocean protocol through HTTP: signing, string IDs, retry boundaries and per-container data', async () => {
  const billId = '2047136085763059712';
  let auth = 0;
  let timedOutPosts = 0;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const send = (code: number, result?: unknown) => res.end(JSON.stringify({ code, result }));
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks).toString();
    if (url.pathname === '/api/auth/authorization') {
      const { companyCode, timestamp, nonce, sign } = JSON.parse(body);
      const expected = createHmac('sha256', 'offline-secret').update([companyCode, timestamp, nonce].join('\n')).digest('base64');
      return companyCode === 'offline' && expected === sign && typeof timestamp === 'number' && typeof nonce === 'string'
        ? send(200, `token-${++auth}`) : send(403);
    }
    if (url.searchParams.get('companyCode') !== 'offline' || url.searchParams.get('token') !== `token-${auth}`) return send(403);
    if (url.pathname === '/api/oceanbill/batchOceanBill' && req.method === 'POST') {
      const [item] = JSON.parse(body);
      if (item.referenceNo === 'DUPLICATE' || item.referenceNo === 'UNCONFIRMED') {
        return send(300, [{ localKey: item.localKey, resultTypeCd: 'error', error: '4102',
          id: item.referenceNo === 'DUPLICATE' ? '000002' : 2047136085763059700 }]);
      }
      if (item.referenceNo === 'TIMEOUT') {
        timedOutPosts++;
        return res.destroy();
      }
      const expectedTypes: Record<string, string> = { BILL: 'BL', BOOKING: 'BK', CONTAINER: 'CN' };
      const accepted = item.carrierCd === 'MSC' && item.blType === expectedTypes[item.referenceNo] && !('serviceType' in item);
      return send(accepted ? 200 : 300, [{ localKey: item.localKey, id: accepted ? billId : '',
        resultTypeCd: accepted ? 'success' : 'error', error: accepted ? '' : '4101' }]);
    }
    if (url.searchParams.get('billId') !== billId) return send(403);
    if (url.pathname === '/api/oceanbill/oceanBill') {
      if (auth === 1) return send(401);
      return send(200, { id: billId, polCd: 'CNXMN', pol: 'XIAMEN', podCd: 'PHMNN', pod: 'MANILA NORTH HARBOUR', ctnrInfos: [
        { ctnrNo: 'FIRST', ctnrStatus: [{ statusCd: 'DLPT', eventTime: '2026-01-01 10:11:12', isEstimate: false }] },
        { ctnrNo: 'SECOND', ctnrStatus: [{ statusCd: 'DSCH', eventTime: '2026-01-04 04:05:06', isEstimate: true }] },
      ] });
    }
    if (url.pathname === '/api/shipPosition/getShipPositionByBlno') return send(200, { vslName: 'DEMO', trajectoryList: [
      { latitude: 91, longitude: 16, statusTime: '2026-01-04 15:00:00' },
      { latitude: 12, longitude: 14, statusTime: '2026-01-02 15:00:00' },
      { latitude: 11, longitude: 13, statusTime: '2026-01-01 15:00:00' },
      { latitude: 10, longitude: 12, statusTime: '' },
    ] });
    return send(404);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const provider = new OceanTrackingProvider({ baseUrl: `http://127.0.0.1:${address.port}`, companyCode: 'offline', secret: 'offline-secret' });
    const input = { localKey: 'offline-shipment', carrier: 'MSC', type: 'BL' } as const;
    for (const [type, number] of [['BL', 'BILL'], ['BK', 'BOOKING'], ['CN', 'CONTAINER']] as const) {
      assert.deepEqual(await provider.subscribe({ ...input, type, number }), { localKey: input.localKey, kind: 'success', billId });
    }
    assert.equal(auth, 1);
    await assert.rejects(provider.subscribe({ ...input, number: 'BAD' }), { name: 'Error', kind: 'rejected' });
    assert.deepEqual(await provider.subscribe({ ...input, number: 'DUPLICATE' }), {
      localKey: input.localKey, kind: 'duplicate', billId: '000002',
    });
    await assert.rejects(provider.subscribe({ ...input, number: 'UNCONFIRMED' }), { kind: 'unknown' });
    await assert.rejects(provider.subscribe({ ...input, number: 'TIMEOUT' }), (error) => error instanceof OceanProviderError && error.kind === 'unknown');
    assert.equal(timedOutPosts, 1);
    const detail = await provider.detail(billId);
    assert.deepEqual(detail.upstream, {
      id: billId, polCd: 'CNXMN', pol: 'XIAMEN', podCd: 'PHMNN', pod: 'MANILA NORTH HARBOUR', ctnrInfos: [
        { ctnrNo: 'FIRST', ctnrStatus: [{ statusCd: 'DLPT', eventTime: '2026-01-01 10:11:12', isEstimate: false }] },
        { ctnrNo: 'SECOND', ctnrStatus: [{ statusCd: 'DSCH', eventTime: '2026-01-04 04:05:06', isEstimate: true }] },
      ],
    });
    assert.equal(detail.originPort, 'XIAMEN');
    assert.equal(detail.originPortCode, 'CNXMN');
    assert.equal(detail.destinationPort, 'MANILA NORTH HARBOUR');
    assert.equal(detail.destinationPortCode, 'PHMNN');
    assert.deepEqual(detail.containers.map(({ number, events }) => [number, events.map(({ code, timeKind }) => [code, timeKind])]),
      [['FIRST', [['DLPT', 'actual']]], ['SECOND', [['DSCH', 'estimated']]]]);
    assert.equal(auth, 2);
    assert.deepEqual(await provider.position(billId), {
      vessel: 'DEMO', lat: 12, lng: 14, time: '2026-01-02 15:00:00',
      upstream: {
        vslName: 'DEMO', trajectoryList: [
          { latitude: 91, longitude: 16, statusTime: '2026-01-04 15:00:00' },
          { latitude: 12, longitude: 14, statusTime: '2026-01-02 15:00:00' },
          { latitude: 11, longitude: 13, statusTime: '2026-01-01 15:00:00' },
          { latitude: 10, longitude: 12, statusTime: '' },
        ],
      },
    });
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

type MockOceanRequest = { readonly url: URL; readonly method: string | undefined; readonly body: unknown };
type MockOceanReply = (code: number, result?: unknown) => void;

async function mockProvider(
  t: TestContext,
  handle: (request: MockOceanRequest, reply: MockOceanReply) => void,
  timeoutMs?: number,
): Promise<OceanTrackingProvider> {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const reply: MockOceanReply = (code, result) => { res.end(JSON.stringify({ code, result })); };
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    if (req.method === 'POST' && url.pathname === '/api/auth/authorization') return reply(200, 'test-token');
    if (url.searchParams.get('companyCode') !== 'offline' || url.searchParams.get('token') !== 'test-token') return reply(401);
    const body: unknown = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
    handle({ url, method: req.method, body }, reply);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return new OceanTrackingProvider({ baseUrl: `http://127.0.0.1:${address.port}`, companyCode: 'offline', secret: 'offline-secret', timeoutMs });
}

const seaDirectory = '/api/baseCarrier/getYDBaseCarrier';
const batchEndpoint = '/api/oceanbill/batchOceanBill';
const seaCarriers = [{ carrierCode: 'MSC', carrierName: '地中海航运', carrierNameEn: 'Mediterranean Shipping Company' }] as const;
const batchInput = { carrier: 'MSC', type: 'BL' } as const;

test('sea carrier directory uses type=1, coalesces refreshes and bounds stale fallback at 24 hours', async (t) => {
  const start = Date.now();
  let now = start;
  let directoryRequests = 0;
  let writes = 0;
  let directoryStatus: 'available' | 'failed' | 'empty' = 'available';
  t.mock.method(Date, 'now', () => now);
  const provider = await mockProvider(t, ({ url, method }, reply) => {
    if (method === 'POST' && url.pathname === batchEndpoint) {
      writes++;
      return reply(200, [{ localKey: 'cached', resultTypeCd: 'success', id: '000001' }]);
    }
    if (method !== 'GET' || url.pathname !== seaDirectory || url.searchParams.get('type') !== '1' || url.searchParams.has('carrier')) return reply(404);
    directoryRequests++;
    reply(directoryStatus === 'failed' ? 500 : 200, directoryStatus === 'empty' ? [] : [
      ...seaCarriers, { carrierCode: ' msc ', carrierName: 'Duplicate name' },
      { carrierCode: 'SINO', carrierName: '中外运' }, { carrierCode: 'AUTO', carrierName: '自动识别' },
    ]);
  });
  const directory = [
    { code: 'MSC', name: '地中海航运', nameEn: 'Mediterranean Shipping Company' },
    { code: 'SINO', name: '中外运', nameEn: null },
  ];
  assert.deepEqual(await Promise.all([provider.listCarriers(), provider.listCarriers()]), [directory, directory]);
  assert.equal(directoryRequests, 1);
  directoryStatus = 'failed';
  now = start + 15 * 60_000 - 1;
  assert.deepEqual(await provider.listCarriers(), directory);
  assert.equal(directoryRequests, 1);
  now++;
  assert.deepEqual(await provider.listCarriers(), directory);
  assert.equal(directoryRequests, 2);
  const inputs = [{ ...batchInput, localKey: 'cached', number: 'CACHED-BILL' }];
  now = start + 24 * 60 * 60_000;
  assert.deepEqual(await provider.subscribeBatch(inputs), [{ localKey: 'cached', kind: 'success', billId: '000001' }]);
  now++;
  await assert.rejects(provider.listCarriers(), { kind: 'unavailable' });
  await assert.rejects(provider.subscribeBatch(inputs), { kind: 'unavailable' });
  directoryStatus = 'empty';
  assert.deepEqual(await provider.subscribeBatch(inputs), [{ localKey: 'cached', kind: 'rejected', errorCode: 'invalid_carrier' }]);
  assert.equal(directoryRequests, 6);
  assert.equal(writes, 1);
});

test('batch rechecks carriers and maps mixed, shuffled and ambiguous replies by localKey', async (t) => {
  const start = Date.now();
  let now = start;
  t.mock.method(Date, 'now', () => now);
  const posts: unknown[] = [];
  const provider = await mockProvider(t, ({ url, method, body }, reply) => {
    if (url.pathname === seaDirectory && method === 'GET') return reply(200, [
      ...seaCarriers, { carrierCode: 'SINO', carrierName: '中外运' },
      ...(now === start ? [{ carrierCode: 'RETIRED', carrierName: 'Retired carrier' }] : []),
    ]);
    if (url.pathname !== batchEndpoint || method !== 'POST') return reply(404);
    posts.push(body);
    reply(300, [
      { localKey: 'ambiguous', resultTypeCd: 'success', id: '111' }, { localKey: 'ambiguous', resultTypeCd: 'success', id: '222' },
      { localKey: 'internal', resultTypeCd: 'error', error: '5101' }, { localKey: 'pending', resultTypeCd: 'booking' },
      { localKey: 'bad-carrier', resultTypeCd: 'error', error: '4104' }, { localKey: 'bad-port', resultTypeCd: 'error', error: 4103 },
      { localKey: 'required', resultTypeCd: 'error', error: '4101' },
      { localKey: 'duplicate-without-id', resultTypeCd: 'error', error: '4102', id: 2047136085763059700 },
      { localKey: 'duplicate-with-id', resultTypeCd: 'error', error: '4102', id: '000002' },
      { localKey: 'extra', resultTypeCd: 'success', id: 'unrelated' },
      { localKey: 'first', resultTypeCd: 'success', id: '2047136085763059712' },
      { localKey: 'first', resultTypeCd: 'success', id: '2047136085763059712' },
    ]);
  });
  assert.equal((await provider.listCarriers()).some(carrier => carrier.code === 'RETIRED'), true);
  now += 15 * 60_000;
  const sentKeys = ['first', 'duplicate-with-id', 'duplicate-without-id', 'required', 'bad-port', 'bad-carrier', 'pending', 'internal', 'ambiguous', 'missing'];
  const results = await provider.subscribeBatch([
    ...sentKeys.map(localKey => ({ ...batchInput, localKey, number: localKey })),
    { ...batchInput, localKey: 'retired', number: 'OCEAN-OLD', carrier: 'RETIRED' },
    { ...batchInput, localKey: 'auto', number: 'OCEAN-AUTO', carrier: 'AUTO' },
    { ...batchInput, localKey: 'sino', number: 'OCEAN-SINO', carrier: 'SINO', specifiedContainer: ' ' },
  ]);
  assert.deepEqual(posts, [sentKeys.map(localKey => ({ localKey, referenceNo: localKey, carrierCd: 'MSC', blType: 'BL' }))]);
  assert.deepEqual(results, [
    { localKey: 'first', kind: 'success', billId: '2047136085763059712' },
    { localKey: 'duplicate-with-id', kind: 'duplicate', billId: '000002' },
    { localKey: 'duplicate-without-id', kind: 'duplicate', billId: null },
    { localKey: 'required', kind: 'rejected', errorCode: '4101' },
    { localKey: 'bad-port', kind: 'rejected', errorCode: '4103' },
    { localKey: 'bad-carrier', kind: 'rejected', errorCode: '4104' },
    ...['pending', 'internal', 'ambiguous', 'missing'].map(localKey => ({ localKey, kind: 'unknown' })),
    { localKey: 'retired', kind: 'rejected', errorCode: 'invalid_carrier' },
    { localKey: 'auto', kind: 'rejected', errorCode: 'invalid_carrier' },
    { localKey: 'sino', kind: 'rejected', errorCode: 'missing_specified_container' },
  ]);
});

test('batch sends exactly 30 rows with the official historical-container and specified-container extensions', async (t) => {
  const container = 'TEST1234567';
  const regular = Array.from({ length: 25 }, (_, row) => ({
    ...batchInput, localKey: `row-${row}`, number: `BILL-${row}`,
    ...(row === 0 ? { includeHistory: true } : {}),
  }));
  const posts: unknown[] = [];
  const provider = await mockProvider(t, ({ url, method, body }, reply) => {
    if (url.pathname === seaDirectory && method === 'GET') return reply(200, [...seaCarriers, { carrierCode: 'SINO' }]);
    if (url.pathname !== batchEndpoint || method !== 'POST') return reply(404);
    posts.push(body);
    reply(200, [{ localKey: 'history', resultTypeCd: 'success', id: '000001' }]);
  });
  const results = await provider.subscribeBatch([
    { carrier: ' msc ', localKey: 'history', number: container, type: 'CN', includeHistory: true, specifiedContainer: 'IGNORED' },
    { carrier: 'MSC', localKey: 'current', number: container, type: 'CN', includeHistory: false },
    { carrier: 'MSC', localKey: 'default', number: container, type: 'CN' },
    { ...batchInput, localKey: 'specified', number: 'SPECIFIED', type: 'BK', specifiedContainer: container, includeHistory: true },
    { ...batchInput, localKey: 'sino', number: 'SINO-BILL', carrier: 'SINO', specifiedContainer: container },
    ...regular,
  ]);
  assert.deepEqual(posts, [[
    { localKey: 'history', referenceNo: container, blType: 'CN', carrierCd: 'MSC', extendNo: { includeHistoryId: 'Y' } },
    { localKey: 'current', referenceNo: container, blType: 'CN', carrierCd: 'MSC' },
    { localKey: 'default', referenceNo: container, blType: 'CN', carrierCd: 'MSC' },
    { localKey: 'specified', referenceNo: 'SPECIFIED', blType: 'BK', carrierCd: 'MSC', ctnrNo: container, extendNo: { ctnrTrackId: 'Y' } },
    { localKey: 'sino', referenceNo: 'SINO-BILL', blType: 'BL', carrierCd: 'SINO', ctnrNo: container, extendNo: { ctnrTrackId: 'Y', ctnrNo: container } },
    ...regular.map(({ localKey, number }) => ({ localKey, referenceNo: number, blType: 'BL', carrierCd: 'MSC' })),
  ]]);
  assert.equal(results.length, 30);
  assert.deepEqual(results[0], { localKey: 'history', kind: 'success', billId: '000001' });
});

test('batch rejects out-of-range sizes and non-unique or blank local keys before any carrier lookup or write', async (t) => {
  let requests = 0;
  const provider = await mockProvider(t, (_request, reply) => { requests++; reply(200, seaCarriers); });
  const item = { ...batchInput, localKey: 'row', number: 'BILL' };
  for (const invalid of [[], Array.from({ length: 31 }, (_, row) => ({ ...item, localKey: `row-${row}` })),
    [item, { ...item, number: 'OTHER' }], [{ ...item, localKey: ' ' }]]) {
    await assert.rejects(provider.subscribeBatch(invalid), { kind: 'rejected' });
  }
  assert.equal(requests, 0);
});

test('batch leaves timed-out submissions unknown without retrying the write', async (t) => {
  const posts: unknown[] = [];
  const provider = await mockProvider(t, ({ url, method, body }, reply) => {
    if (url.pathname === seaDirectory && method === 'GET') return reply(200, seaCarriers);
    if (url.pathname !== batchEndpoint || method !== 'POST') return reply(404);
    posts.push(body);
  }, 300);
  const localKeys = ['timeout-1', 'timeout-2'];
  assert.deepEqual(await provider.subscribeBatch(localKeys.map(localKey => ({ ...batchInput, localKey, number: localKey }))),
    localKeys.map(localKey => ({ localKey, kind: 'unknown' })));
  assert.deepEqual(posts, [localKeys.map(localKey => ({ localKey, referenceNo: localKey, blType: 'BL', carrierCd: 'MSC' }))]);
});
