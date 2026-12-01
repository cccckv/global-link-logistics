import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import Fastify from 'fastify';
import type { LightMyRequestResponse } from 'fastify';
import jwt from '@fastify/jwt';
import multipart from '@fastify/multipart';
import ExcelJS from 'exceljs';
import { PrismaClient } from '@prisma/client';
import { oceanTrackingRoutes } from './routes';
import { OceanTrackingService } from './service';
import type { OceanClient } from './service';
import { OceanProviderError } from './provider';
import type { BatchSubscriptionResult, SubscriptionInput } from './provider';

test('routes enforce roles, durable idempotency and authenticated push snapshots in PostgreSQL', async () => {
  const url = process.env.OCEAN_TRACKING_TEST_DATABASE_URL;
  assert.ok(url, 'Set OCEAN_TRACKING_TEST_DATABASE_URL to an isolated migrated database');
  assert.match(new URL(url).searchParams.get('schema') ?? '', /qa|test/);
  const db = new PrismaClient({ datasourceUrl: url });
  const key = randomUUID();
  const billId = `test-${key}`;
  let subscriptions = 0;
  let reads = 0;
  let updated = '2026-11-26 10:00:00';
  let positionReads = 0;
  const provider: OceanClient = {
    async listCarriers() { return testCarriers; },
    async subscribeBatch() { assert.fail('Unexpected batch subscription'); },
    async subscribe(input) {
      subscriptions++;
      if (input.number.startsWith('TIMEOUT-')) throw new OceanProviderError('unknown');
      if (input.number.startsWith('DUPLICATE-')) {
        return { localKey: input.localKey, kind: 'duplicate', billId: `confirmed-${key}` };
      }
      return { localKey: input.localKey, kind: 'success', billId };
    },
    async detail() { reads++; return { billId, updated, vessel: 'SHIP', voyage: 'V1', originPort: 'XIAMEN', originPortCode: 'CNXMN', destinationPort: 'MANILA NORTH HARBOUR', destinationPortCode: 'PHMNN', eta: null, ata: null, upstream: {}, containers: [
      { number: 'BOX-A', events: [{ id: 'e1', code: 'LOAD', time: updated, timeKind: 'actual', updated, label: 'Loaded', location: 'PORT', vessel: 'SHIP', voyage: 'V1' }] },
      { number: 'BOX-B', events: [] },
    ] }; },
    async position() { positionReads++; return { vessel: 'SHIP', lat: 20, lng: 30, time: updated, upstream: {} }; },
  };
  const service = new OceanTrackingService(db, provider);
  const app = Fastify();
  await app.register(jwt, { secret: randomUUID() });
  app.decorate('authenticate', async request => { await request.jwtVerify(); });
  const pushToken = randomUUID();
  await app.register(oceanTrackingRoutes, { service, pushToken });
  const push = (payload: object[], token: string | null = pushToken) => app.inject({
    method: 'POST', url: '/api/integrations/ocean-tracking/events',
    headers: token === null ? {} : { 'x-ocean-tracking-push-token': token }, payload,
  });
  const headers = (userRole: string) => ({ authorization: `Bearer ${app.jwt.sign({ userRole })}` });
  const base = '/api/v2/ocean-tracking/subscriptions';
  const input = { shipmentKey: key, type: 'BL', number: `BILL-${key.toUpperCase()}`, carrier: 'TEST' };
  try {
    assert.equal((await app.inject({ url: base })).statusCode, 401);
    assert.equal((await app.inject({ url: base, headers: headers('USER') })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: base, headers: headers('FINANCE'), payload: input })).statusCode, 403);
    const created = await Promise.all([1, 2].map(() => app.inject({ method: 'POST', url: base, headers: headers('ADMIN'), payload: input })));
    assert.deepEqual(created.map(r => r.statusCode), [200, 200]);
    assert.equal(subscriptions, 1);
    const row = await db.oceanTrackingSubscription.findUniqueOrThrow({ where: { shipmentKey: key } });
    assert.equal(row.state, 'ACTIVE');
    assert.equal((await app.inject({ method: 'POST', url: base, headers: headers('ADMIN'), payload: { ...input, number: 'OTHER' } })).statusCode, 409);
    const readsAfterCreate = reads;
    const incomplete = { id: billId, vesselName: 'INCOMPLETE' };
    assert.equal((await push([incomplete], null)).statusCode, 401);
    assert.equal((await push([incomplete], randomUUID())).statusCode, 401);
    assert.equal(await db.oceanTrackingNotice.count({ where: { billId } }), 0);
    const callback = await push([incomplete]);
    assert.equal(callback.json().code, 200);
    assert.equal(await db.oceanTrackingNotice.count({ where: { billId } }), 1);
    assert.deepEqual((await service.get(row.id)).detail, row.detail);
    assert.equal(reads, readsAfterCreate);
    assert.equal((await db.oceanTrackingNotice.findFirstOrThrow({ where: { billId } })).appliedAt, null);
    const detailResponse = await app.inject({ url: `${base}/${row.id}`, headers: headers('FINANCE') });
    assert.equal(detailResponse.json().data.detail.vessel, 'SHIP');
    assert.equal(detailResponse.json().data.detail.originPortCode, 'CNXMN');
    assert.equal(detailResponse.json().data.detail.destinationPortCode, 'PHMNN');
    for (const search of ['ship', 'v1']) {
      const result = await app.inject({ url: `${base}?search=${search}`, headers: headers('FINANCE') });
      assert.equal(result.statusCode, 200);
      assert.ok(result.json().data.some((match: { id: string }) => match.id === row.id));
    }
    assert.deepEqual(detailResponse.json().data.detail.containers.map((c: { number: string }) => c.number), ['BOX-A', 'BOX-B']);
    const ordersUrl = '/api/v2/ocean-tracking/orders';
    const query = `${ordersUrl}?number=${input.number}&containerNo=box-a&page=1`;
    assert.equal((await app.inject({ url: query, headers: headers('USER') })).statusCode, 403);
    const orders = await app.inject({ url: query, headers: headers('ADMIN') });
    assert.equal(orders.statusCode, 200);
    assert.equal(orders.json().data.total, 1);
    assert.equal(orders.json().data.rows[0]?.id, row.id);
    const secondPage = await app.inject({ url: query.replace('page=1', 'page=2'), headers: headers('ADMIN') });
    assert.equal(secondPage.statusCode, 200);
    assert.equal(secondPage.json().data.total, 1);
    assert.deepEqual(secondPage.json().data.rows, []);
    const partialContainer = await app.inject({ url: query.replace('box-a', 'box'), headers: headers('ADMIN') });
    assert.equal(partialContainer.statusCode, 200);
    assert.equal(partialContainer.json().data.total, 0);
    updated = '2026-11-25 10:00:00';
    await db.oceanTrackingSubscription.update({ where: { id: row.id }, data: { reconcileAfter: null } });
    assert.equal((await app.inject({ method: 'POST', url: `${base}/${row.id}/reconcile`, headers: headers('SALES') })).statusCode, 200);
    assert.equal((await service.get(row.id)).sourceUpdated, '2026-11-25 10:00:00');
    const full = { id: billId, vesselName: 'PUSH SHIP', voyage: 'V2', dataUpdateTime: '2026-11-24 10:00:00',
      polCd: 'CNXMN', pol: 'XIAMEN', podCd: 'PHMNN', pod: 'MANILA NORTH HARBOUR', pldCd: 'IGNORE',
      etd: '2026-11-23 10:00:00', eta: '2026-11-24 10:00:00', ata: '2026-11-24 10:00:00',
      ctnrInfos: [{ ctnrNo: 'BOX-A', ctnrStatus: [{ statusCd: 'BDAR', eventTime: '2026-11-24 10:00:00', isEstimate: false }] }] };
    const boxNo = `PUSH-${key}`;
    full.ctnrInfos[0].ctnrNo = boxNo;
    const container = await db.containerMaster.create({ data: { containerNo: boxNo, blNumber: input.number } });
    const unrelated = await db.containerMaster.create({ data: { containerNo: `OTHER-${boxNo}`, blNumber: input.number } });
    const beforePushReads = reads;
    assert.equal((await push([full, { ...full, id: `unknown-${billId}` }])).json().code, 200);
    const pushed = await service.get(row.id);
    assert.equal(pushed.sourceUpdated, full.dataUpdateTime);
    assert.deepEqual(pushed.detail && (pushed.detail as { upstream?: unknown }).upstream, full);
    assert.equal((pushed.detail as { destinationPortCode?: string }).destinationPortCode, full.podCd);
    const synced = await db.containerMaster.findUniqueOrThrow({ where: { id: container.id } });
    assert.equal(synced.actualArrivalDate?.toISOString(), '2026-11-24T10:00:00.000Z');
    assert.equal(synced.sailingDate?.toISOString(), '2026-11-23T10:00:00.000Z');
    assert.ok(synced.destinationPort);
    assert.equal((await db.containerMaster.findUniqueOrThrow({ where: { id: unrelated.id } })).actualArrivalDate, null);
    const overlapping = { ...input, shipmentKey: `${key}-covered`, specifiedContainer: boxNo };
    const batchRows = [{ rowNumber: 2, fields: { type: 'BL' as const, number: input.number, carrier: 'TEST', specifiedContainer: boxNo.toUpperCase() } }];
    const [reused, imported] = await Promise.all([service.create(overlapping), service.subscriptions.submit(batchRows)]);
    assert.equal(reused.id, row.id);
    assert.equal(imported[0]?.status, 'duplicate');
    assert.equal(imported[0]?.id, row.id);
    assert.equal(subscriptions, 1);
    const empty = { ...full, vesselName: '', dataUpdateTime: '', eta: '', etd: '', ata: '', ctnrInfos: [] };
    const duplicatePush = await Promise.all([empty, empty].map(item => push([item])));
    assert.deepEqual(duplicatePush.map(response => response.statusCode), [200, 200]);
    assert.equal((await push([full])).statusCode, 200); // Retry must not put the old snapshot back.
    const emptied = await service.get(row.id);
    assert.equal(emptied.sourceUpdated, null);
    assert.deepEqual(emptied.detail && (emptied.detail as { containers?: unknown }).containers, []);
    assert.equal(reads, beforePushReads);
    assert.equal(await db.oceanTrackingNotice.count({ where: { billId } }), 3);
    assert.equal((await app.inject({ url: `${base}/${row.id}/position`, headers: headers('FINANCE') })).statusCode, 503);
    assert.equal(positionReads, 0);
    const timeout = { ...input, shipmentKey: `${key}-timeout`, number: `TIMEOUT-${key.toUpperCase()}` };
    for (let i = 0; i < 2; i++) assert.equal((await app.inject({ method: 'POST', url: base, headers: headers('ADMIN'), payload: timeout })).json().data.state, 'UNKNOWN');
    assert.equal(subscriptions, 2);
    const duplicate = { ...input, shipmentKey: `${key}-duplicate`, number: `DUPLICATE-${key.toUpperCase()}` };
    for (let i = 0; i < 2; i++) {
      const response = await app.inject({ method: 'POST', url: base, headers: headers('ADMIN'), payload: duplicate });
      assert.equal(response.statusCode, 200);
      assert.equal(response.json().data.state, 'ACTIVE');
    }
    const confirmed = await db.oceanTrackingSubscription.findUniqueOrThrow({ where: { shipmentKey: duplicate.shipmentKey } });
    assert.equal(confirmed.billId, `confirmed-${key}`);
    assert.equal(subscriptions, 3);
    assert.equal((await push([{ id: 123 }])).statusCode, 400);
  } finally {
    await app.close();
    await db.oceanTrackingNotice.deleteMany({ where: { billId: { in: [billId, `unknown-${billId}`] } } });
    await db.oceanTrackingSubscription.deleteMany({ where: { shipmentKey: { in: [key, `${key}-timeout`, `${key}-duplicate`, `${key}-covered`] } } });
    await db.containerMaster.deleteMany({ where: { containerNo: { in: [`PUSH-${key}`, `OTHER-PUSH-${key}`] } } });
    await db.$disconnect();
  }
});



test('customers only receive their own sea containers and their latest actual location', async () => {
  const url = process.env.OCEAN_TRACKING_TEST_DATABASE_URL;
  assert.ok(url, 'Set OCEAN_TRACKING_TEST_DATABASE_URL to an isolated migrated database');
  assert.match(new URL(url).searchParams.get('schema') ?? '', /qa|test/);
  const db = new PrismaClient({ datasourceUrl: url });
  const key = randomUUID();
  const bill = `BL-${key.toUpperCase()}`;
  const own = `OWN-${key.toUpperCase()}`;
  const other = `OTHER-${key}`;
  const mark = `MARK-${key}`;
  const userId = randomUUID();
  const unboundId = randomUUID();
  const offline = async () => { throw new Error('Customer lookup must not call the provider'); };
  const app = Fastify();
  await app.register(jwt, { secret: randomUUID() });
  app.decorate('authenticate', async request => { await request.jwtVerify(); });
  await app.register(oceanTrackingRoutes, {
    service: new OceanTrackingService(db, { listCarriers: offline, subscribeBatch: offline, subscribe: offline, detail: offline, position: offline }),
  });
  const lookup = (id: string, user?: { readonly userId: string; readonly userRole: string }) => app.inject({
    url: `/api/v2/ocean-tracking/customer/waybills/${encodeURIComponent(id)}/container`,
    headers: user ? { authorization: `Bearer ${app.jwt.sign(user)}` } : {},
  });
  const timeline = (id: string, user?: { readonly userId: string; readonly userRole: string }) => app.inject({
    url: `/api/v2/ocean-tracking/customer/waybills/${encodeURIComponent(id)}/timeline`,
    headers: user ? { authorization: `Bearer ${app.jwt.sign(user)}` } : {},
  });
    const customer = { userId, userRole: 'USER' };
    const actual = { code: 'BDAR', label: '已到港', location: '马尼拉', time: '2026-11-20 10:00:00', timeKind: 'actual' };
    const customerStatus = '抵达卸货港';
  try {
    await db.user.createMany({ data: [
      { id: userId, phone: userId, name: 'QA', passwordHash: 'unused', shippingMarks: [mark] },
      { id: unboundId, phone: unboundId, name: 'QA', passwordHash: 'unused' },
    ] });
    for (const [containerNo, userMark] of [[own, mark], [other, `OTHER-${mark}`]]) {
      await db.containerMaster.create({ data: {
        containerNo, blNumber: bill, waybills: { create: {
          waybillNo: containerNo, userMark, orderType: 'SEA_FCL', destinationCountry: 'PH',
        } },
      } });
    }
    const subscription = await db.oceanTrackingSubscription.create({ data: {
      shipmentKey: key, billId: key, type: 'BL', number: bill, carrier: 'INTERNAL', state: 'ACTIVE',
      detail: { internal: 'secret', containers: [
        { number: own, events: [{ ...actual, time: '2026-11-24 10:00:00', location: '预计地点', timeKind: 'estimated' }, actual] },
        { number: other, events: [{ ...actual, time: '2026-11-25 12:00:00', location: '其他客户地点' }] },
      ] },
    } });
    const mine = await db.waybill.findUniqueOrThrow({ where: { waybillNo: own } });
    const theirs = await db.waybill.findUniqueOrThrow({ where: { waybillNo: other } });
    assert.ok(mine.containerId);
    assert.equal((await lookup(mine.id)).statusCode, 401);
    assert.equal((await lookup(mine.id, { ...customer, userRole: 'ADMIN' })).statusCode, 403);
    const missing = await lookup(randomUUID(), customer);
    assert.equal(missing.statusCode, 404);
    for (const denied of [await lookup(theirs.id, customer), await lookup(mine.id, { ...customer, userId: unboundId })]) {
      assert.equal(denied.statusCode, 404);
      assert.deepEqual(denied.json(), missing.json());
    }
    assert.equal((await app.inject({ url: `/api/v2/ocean-tracking/customer/containers?type=BL&number=${bill}`,
      headers: { authorization: `Bearer ${app.jwt.sign(customer)}` } })).statusCode, 404);
    assert.deepEqual((await lookup(mine.id, customer)).json(), { data: { containerNo: own, latest: null } });
    const identity = { actualContainerNo: own, carrierCode: 'INTERNAL', billOfLading: bill };
    const version = await db.containerTransportVersion.create({ data: { ...identity, containerId: mine.containerId, version: 1, identitySealedAt: new Date() } });
    await db.waybill.update({ where: { id: mine.id }, data: { containerTransportVersionId: version.id } });
    const claim = await db.containerAutoSubscriptionClaim.create({ data: { ...identity, transportVersionId: version.id,
      authorizedSource: 'WAYBILL_BIND', authorizedRole: 'SALES', authorizedById: `qa-sales-${key}` } });
    await db.containerAutoSubscriptionClaim.update({ where: { id: claim.id }, data: { state: 'SUBMITTING' } });
    await db.containerAutoSubscriptionClaim.update({ where: { id: claim.id }, data: { state: 'SUBSCRIBED', subscriptionId: subscription.id } });
    const response = await lookup(mine.id, customer);
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['cache-control'], 'private, no-store');
     assert.deepEqual(response.json(), { data: { containerNo: own, latest: { status: customerStatus, location: actual.location, time: actual.time, timeKind: actual.timeKind } } });
    const timelineResponse = await timeline(mine.id, customer);
    assert.equal(timelineResponse.statusCode, 200);
    assert.equal(timelineResponse.headers['cache-control'], 'private, no-store');
     assert.deepEqual(timelineResponse.json(), { data: { events: [{ status: customerStatus, time: actual.time, timeKind: actual.timeKind }] } });
    assert.equal(JSON.stringify(timelineResponse.json()).includes('马尼拉'), false);
  } finally {
    await app.close();
    // Sealed history is immutable; the disposable QA schema owns these fixtures.
    await db.$disconnect();
  }
});

const trackingPath = '/api/v2/ocean-tracking';
const testCarriers = [{ code: 'TEST', name: 'Mock line', nameEn: null }, { code: 'SINO', name: 'Mock SINO', nameEn: null }];
type BatchReply = { readonly rowNumber: number; readonly status: string; readonly id?: string };

async function withBatchRoutes(run: (fixture: {
  db: PrismaClient; app: ReturnType<typeof Fastify>; key: string;
  service: OceanTrackingService;
  headers: (role?: string) => Record<string, string>;
  calls: SubscriptionInput[][];
  upstream: { batch: OceanClient['subscribeBatch']; detail: OceanClient['detail']; directoryDown: boolean };
}) => Promise<void>) {
  const url = process.env.OCEAN_TRACKING_TEST_DATABASE_URL;
  assert.ok(url, 'Set OCEAN_TRACKING_TEST_DATABASE_URL to an isolated migrated database');
  assert.match(new URL(url).searchParams.get('schema') ?? '', /qa|test/);
  const db = new PrismaClient({ datasourceUrl: url });
  const key = randomUUID().toUpperCase();
  const calls: SubscriptionInput[][] = [];
  const success = ({ localKey, number }: SubscriptionInput): BatchSubscriptionResult => ({ localKey, kind: 'success', billId: `mock-${number}` });
  const offlineRead = async () => { throw new Error('Unexpected upstream tracking read'); };
  const upstream: { batch: OceanClient['subscribeBatch']; detail: OceanClient['detail']; directoryDown: boolean } = {
    batch: async rows => rows.map(success).reverse(), detail: offlineRead, directoryDown: false,
  };
  const app = Fastify();
  await app.register(jwt, { secret: randomUUID() });
  await app.register(multipart);
  app.decorate('authenticate', async request => { await request.jwtVerify(); });
  const service = new OceanTrackingService(db, {
    listCarriers: async () => {
      if (upstream.directoryDown) throw new OceanProviderError('unavailable');
      return testCarriers;
    },
    subscribe: async input => { calls.push([input]); return { localKey: input.localKey, kind: 'success', billId: `mock-${input.number}` }; },
    subscribeBatch: async rows => { calls.push([...rows]); return upstream.batch(rows); },
    detail: id => upstream.detail(id), position: offlineRead,
  });
  await app.register(oceanTrackingRoutes, { service });
  const headers = (role?: string): Record<string, string> => role ? { authorization: `Bearer ${app.jwt.sign({ userRole: role })}` } : {};
  try {
    await run({ db, app, key, service, calls, headers, upstream });
  } finally {
    await app.close();
    await db.oceanTrackingSubscription.deleteMany({ where: { number: { contains: key, mode: 'insensitive' } } });
    await db.$disconnect();
  }
}

test('container bill binding preserves transport identity and the retired bill-writing route is absent', async () => {
  await withBatchRoutes(async ({ db, app, key, headers, calls }) => {
    const ids: string[] = [];
    try {
      for (const currentBill of [null, `CURRENT-${key}`]) {
        const container = await db.containerMaster.create({ data: {
          containerNo: `BOX-${key}-${ids.length}`, blNumber: currentBill,
        } });
        ids.push(container.id);
        const url = `/api/v2/ocean-tracking/containers/${container.id}`;
        const retired = await app.inject({ method: 'POST', url: `${url}/bind-current-bill`,
          headers: headers('ADMIN'), payload: { bill: `UNMATCHED-${key}` } });
        assert.equal(retired.statusCode, 404);
        const subscription = await db.oceanTrackingSubscription.create({ data: {
          shipmentKey: `local-${container.id}`, type: 'BL', number: `HISTORICAL-${key}-${ids.length}`,
          specified: container.containerNo, carrier: 'TEST', state: 'ACTIVE', billId: `bill-${container.id}`,
        } });
        const path = `${url}/bill-candidates/${subscription.id}/bind`;
        for (const role of [undefined, 'CUSTOMER']) {
          const denied = await app.inject({ method: 'POST', url: path, headers: headers(role) });
          assert.equal(denied.statusCode, role ? 403 : 401);
        }
        const bound = await app.inject({ method: 'POST', url: path, headers: headers('ADMIN') });
        assert.equal(bound.statusCode, 200);
        assert.equal((await db.oceanTrackingSubscription.findUniqueOrThrow({ where: { id: subscription.id } })).containerId, container.id);
        assert.equal((await db.containerMaster.findUniqueOrThrow({ where: { id: container.id } })).blNumber, currentBill);
      }
      assert.equal(calls.length, 0);
    } finally {
      await db.oceanTrackingSubscription.deleteMany({ where: { number: { contains: key } } });
      await db.containerMaster.deleteMany({ where: { id: { in: ids } } });
    }
  });
});

function batchRows(response: { statusCode: number; json<T>(): T }): readonly BatchReply[] {
  assert.equal(response.statusCode, 200);
  return response.json<{ data: { rows: BatchReply[] } }>().data.rows;
}

function subscriptionRow(rowNumber: number, number: string) {
  return { rowNumber, type: 'BL', number, carrier: 'TEST' };
}

test('batch details start concurrently without blocking submit; historical subscriptions accept complete pushes without fetching', { timeout: 10_000 }, async () => {
  await withBatchRoutes(async ({ db, app, key, service, calls, headers, upstream }) => {
    const oldBillId = `old-${key}`;
    const updated = '2026-11-26 12:00:00';
    const legacy = await db.oceanTrackingSubscription.create({ data: {
      number: `OLD-${key}`, type: 'BL', carrier: 'TEST',
      shipmentKey: `old-${key}`, billId: oldBillId, state: 'ACTIVE', detail: { importDuplicate: true },
    } });
    await db.oceanTrackingSubscription.create({ data: {
      shipmentKey: `unconfirmed-${key}`, number: `UNCONFIRMED-${key}`, type: 'BL', carrier: 'TEST', state: 'ACTIVE',
    } });
    const reads: string[] = [];
    const snapshot = (billId: string) => ({ billId, updated, vessel: 'QA SHIP', voyage: 'Q1', originPort: 'XIAMEN', originPortCode: 'CNXMN', destinationPort: 'MANILA NORTH HARBOUR', destinationPortCode: 'PHMNN', eta: null, ata: null, upstream: {}, containers: [{
      number: 'MSCU1234567', events: [{ code: 'DLPT', label: 'Departed', time: updated, timeKind: 'actual',
        id: null, updated, location: 'QA PORT', vessel: 'QA SHIP', voyage: 'Q1' }],
    }] });
    const number = `NEW-${key}`;
    const secondNumber = `OTHER-${key}`;
    let release!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const confirmedCounts: number[] = [];
    upstream.detail = async billId => {
      confirmedCounts.push(await db.oceanTrackingSubscription.count({
        where: { number: { in: [number.toUpperCase(), secondNumber.toUpperCase()] }, state: 'ACTIVE', billId: { not: null } },
      }));
      reads.push(billId);
      await blocked;
      return { ...snapshot(billId), containers: [] };
    };
    let importedId: string | undefined;
    let secondId: string | undefined;
    try {
      const [imported, second] = await Promise.race([
        app.inject({ method: 'POST', url: `${trackingPath}/import/submit`, headers: headers('ADMIN'),
          payload: { rows: [subscriptionRow(1, number), subscriptionRow(2, secondNumber)] } }).then(batchRows),
        delay(3_000, undefined, { ref: false }).then(() => assert.fail('Submit waited for blocked detail reads')),
      ]);
      importedId = imported?.id;
      secondId = second?.id;
      assert.ok(importedId && secondId);
      for (let attempt = 0; reads.length < 2 && attempt < 100; attempt++) await delay(20);
      assert.equal(reads.length, 2);
      assert.deepEqual(confirmedCounts, [2, 2]);
    } finally {
      release();
      await service.subscriptions.waitForBatchDetails();
    }
    const fresh = await service.get(importedId);
    const second = await service.get(secondId);
    assert.ok(fresh.billId);
    assert.deepEqual(fresh.detail, { ...snapshot(fresh.billId!), containers: [] });
    assert.deepEqual(new Set(reads), new Set([fresh.billId, second.billId]));
    upstream.detail = async billId => { reads.push(billId); return snapshot(billId); };
    const payload = { id: oldBillId, dataUpdateTime: updated, vesselName: 'QA SHIP', voyage: 'Q1',
      polCd: 'CNXMN', pol: 'XIAMEN', podCd: 'PHMNN', pod: 'MANILA NORTH HARBOUR', etd: '', eta: '', ata: '', ctnrInfos: [] };
    await service.receive([{ id: oldBillId, payload }]);
    assert.equal(reads.length, 2);
    assert.deepEqual((await service.get(legacy.id)).detail, {
      ...snapshot(oldBillId), containers: [], upstream: payload, importDuplicate: true,
    });
    await db.oceanTrackingNotice.deleteMany({ where: { billId: oldBillId } });
    assert.deepEqual((await service.get(fresh.id)).detail, { ...snapshot(fresh.billId!), containers: [] });
    upstream.detail = async billId => ({ ...snapshot(billId), updated: '2026-11-26 13:00:00', containers: [] });
    await db.oceanTrackingSubscription.update({ where: { id: fresh.id }, data: { reconcileAfter: new Date(Date.now() - 2 * 60_000) } });
    assert.deepEqual((await service.reconcile(fresh.id)).detail, {
      ...snapshot(fresh.billId!), updated: '2026-11-26 13:00:00', containers: [],
    });
    assert.equal(calls.length, 1);
  });
});

const boundary = 'mock-ocean-workbook';

function workbookUpload(buffer: Buffer, ...filenames: readonly string[]) {
  return {
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      ...(filenames.length ? filenames : ['preview.xlsx']).flatMap(filename => [
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n\r\n`),
        buffer, Buffer.from('\r\n'),
      ]),
      Buffer.from(`--${boundary}--\r\n`),
    ]),
  };
}

function deferred<T>() {
  let resolve = (_value: T): void => assert.fail('Deferred promise was not initialized');
  const promise = new Promise<T>(settle => { resolve = settle; });
  return { promise, resolve };
}

test('carrier and import routes enforce roles; preview preserves Excel rows without writing subscriptions', { timeout: 10_000 }, async () => {
  await withBatchRoutes(async ({ db, app, key, headers, calls, upstream }) => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Official');
    sheet.addRow(['订阅号*', '订阅类型', '船东代码*', '服务类型*', '备注']);
    sheet.getRow(3).values = [`00${key}`, '提单号', ' test ', '船东', 'unused'];
    sheet.getRow(6).values = [`${key}-SINO`, 'BL', 'SINO'];
    sheet.getRow(7).values = [`${key}-BAD`, 'BL', 'NOT-IN-DIRECTORY'];
    const workbookBytes = Buffer.from(await workbook.xlsx.writeBuffer());
    const file = workbookUpload(workbookBytes);
    const rows = [subscriptionRow(3, `00${key}`)];
    for (const request of [
      { method: 'GET', url: `${trackingPath}/carriers` },
      { method: 'GET', url: `${trackingPath}/import/template` },
      { method: 'POST', url: `${trackingPath}/import/preview`, ...file },
      { method: 'POST', url: `${trackingPath}/import/submit`, payload: { rows } },
      { method: 'POST', url: `${trackingPath}/import/results`, payload: { rows } },
    ] as const) {
      for (const role of [undefined, 'FINANCE', 'USER']) {
        assert.equal((await app.inject({ ...request, headers: { ...('headers' in request ? request.headers : {}), ...headers(role) } })).statusCode,
          role ? 403 : 401, `${request.url}: ${role ?? 'anonymous'}`);
      }
    }
    const carriers = await app.inject({ url: `${trackingPath}/carriers`, headers: headers('SALES') });
    assert.equal(carriers.statusCode, 200);
    assert.deepEqual(carriers.json(), { data: testCarriers });
    const template = await app.inject({ url: `${trackingPath}/import/template`, headers: headers('ADMIN') });
    assert.equal(template.statusCode, 200);
    assert.match(String(template.headers['content-disposition']), /attachment;.*\.xlsx/);
    const generated = new ExcelJS.Workbook();
    await generated.xlsx.load(Uint8Array.from(template.rawPayload).buffer);
    assert.equal(generated.worksheets[1]?.getCell('A2').value, 'TEST');
    const preview: LightMyRequestResponse = await app.inject({ method: 'POST', url: `${trackingPath}/import/preview`, ...file,
      headers: { ...file.headers, ...headers('SALES') } });
    assert.equal(preview.statusCode, 200);
    const data = preview.json<{ data: { rows: Array<{ rowNumber: number; number: string; carrier: string; issues: Array<{ code: string }> }> } }>().data;
    assert.deepEqual(data.rows.map(row => [row.rowNumber, row.number, row.carrier, row.issues.map(issue => issue.code)]), [
      [3, `00${key}`, 'TEST', ['unused_column']], [6, `${key}-SINO`, 'SINO', ['specified_container_required']],
      [7, `${key}-BAD`, 'NOT-IN-DIRECTORY', ['unsupported_carrier']],
    ]);
    for (const [upload, expected] of [
      [{ ...file, payload: file.payload.subarray(0, -Buffer.byteLength(`--${boundary}--\r\n`)) }, 400],
      [{ ...file, headers: { 'content-type': 'multipart/form-data' } }, 400],
      [workbookUpload(Buffer.alloc(5 * 1024 * 1024 + 1)), 413],
      [workbookUpload(Buffer.alloc(6 * 1024 * 1024)), 413],
      [workbookUpload(workbookBytes, 'preview.xls'), 400],
      [workbookUpload(workbookBytes, 'first.xlsx', 'second.xlsx'), 413],
      [workbookUpload(Buffer.from('not a workbook')), 400],
    ] as const) {
      assert.equal((await app.inject({ method: 'POST', url: `${trackingPath}/import/preview`, ...upload,
        headers: { ...upload.headers, ...headers('SALES') } })).statusCode, expected);
    }
    upstream.directoryDown = true;
    assert.equal((await app.inject({ url: `${trackingPath}/carriers`, headers: headers('SALES') })).statusCode, 503);
    assert.equal(calls.length, 0);
    assert.equal(await db.oceanTrackingSubscription.count({ where: { number: { contains: key } } }), 0);
  });
});

test('batch rejects 31 at once, accepts 30+1, and strictly skips malformed fields in input order', async () => {
  await withBatchRoutes(async ({ db, app, key, headers, calls }) => {
    const rows = Array.from({ length: 31 }, (_, i) => subscriptionRow(i + 2, `${key}-${i}`));
    const post = (body: unknown[]) => app.inject({ method: 'POST', url: `${trackingPath}/import/submit`, headers: headers('SALES'), payload: { rows: body } });
    assert.equal((await post(rows)).statusCode, 400);
    assert.equal((await post([rows[0], rows[0]])).statusCode, 400);
    const single = { shipmentKey: key, type: 'BL', carrier: 'TEST', number: key };
    for (const invalid of [{ number: 123 }, { carrier: 'AUTO' }, { carrier: 'MISSING' }, { carrier: 'SINO' }, { type: 'CB' }, { serviceType: 'E' }]) {
      const response = await app.inject({ method: 'POST', url: `${trackingPath}/subscriptions`, headers: headers('SALES'),
        payload: { ...single, ...invalid } });
      assert.equal(response.statusCode, 400);
    }
    assert.equal(calls.length, 0);
    const first = batchRows(await post(rows.slice(0, 30)));
    const second = batchRows(await post([...rows.slice(30),
      { ...subscriptionRow(33, `${key}-bad-type`), type: 'CB' }, { ...subscriptionRow(34, `${key}-auto`), carrier: 'AUTO' },
      { ...subscriptionRow(35, `${key}-sino`), carrier: 'SINO' }, { ...subscriptionRow(36, `${key}-history`), includeHistory: 'false' },
      { ...subscriptionRow(37, `${key}-numeric`), number: 123 }, { ...subscriptionRow(38, `${key}-service`), serviceType: 'E' },
      { ...subscriptionRow(39, `${key}-container`), specifiedContainer: 456 },
      { ...subscriptionRow(40, `${key}-unknown`), carrier: 'MISSING' },
    ]));
    assert.deepEqual(first.map(row => [row.rowNumber, row.status]), rows.slice(0, 30).map(row => [row.rowNumber, 'success']));
    assert.deepEqual(second.map(row => row.status), ['success', ...Array.from({ length: 8 }, () => 'failed')]);
    assert.deepEqual(calls.map(call => call.length), [30, 1]);
    assert.equal(await db.oceanTrackingSubscription.count({ where: { number: { contains: key }, state: 'ACTIVE' } }), 31);
    assert.deepEqual(batchRows(await post(rows.slice(0, 30))), first);
    assert.deepEqual(calls.map(call => call.length), [30, 1]);
  });
});

test('normalized legacy subscriptions are reused even offline and remain discoverable by custom shipment key', async () => {
  await withBatchRoutes(async ({ db, app, key, headers, calls, upstream }) => {
    const [active, pending, unknown] = await Promise.all((['ACTIVE', 'PENDING', 'UNKNOWN'] as const).map(state =>
      db.oceanTrackingSubscription.create({ data: {
        shipmentKey: `${key}-legacy-${state}`, number: `\t00${key.toLowerCase()}-${state.toLowerCase()}\u00a0`,
        carrier: ' test ', type: 'BL', specified: ' box-a ', state,
        ...(state === 'ACTIVE' ? { billId: `legacy-${key}` } : {}),
      } })));
    const rows = [active, pending, unknown].map((record, i) => ({
      ...subscriptionRow(i + 2, record.number.trim().toUpperCase()), specifiedContainer: 'BOX-A',
    }));
    upstream.directoryDown = true;
    const importResults = (action: 'submit' | 'results') => app.inject({ method: 'POST', url: `${trackingPath}/import/${action}`,
      headers: headers('SALES'), payload: { rows } });
    const result = batchRows(await importResults('submit'));
    assert.deepEqual(result.map(({ status, id }) => [status, id]), [['duplicate', active.id], ['pending', pending.id], ['pending', unknown.id]]);
    assert.deepEqual(batchRows(await importResults('results')), result);
    const single = await app.inject({ method: 'POST', url: `${trackingPath}/subscriptions`, headers: headers('ADMIN'),
      payload: { shipmentKey: `${key}-custom`, type: 'BL', number: pending.number, carrier: ' Test ', specifiedContainer: 'Box-a' } });
    assert.equal(single.statusCode, 200);
    assert.equal(single.json().data.id, pending.id);
    const lookup = (role: string) => app.inject({ url: `${trackingPath}/subscriptions?search=${key}-custom`, headers: headers(role) });
    const found = await lookup('FINANCE');
    assert.deepEqual(found.json().data.map(({ shipmentKey, id, state }: { shipmentKey: string; id: string; state: string }) =>
      [shipmentKey, id, state]), [[`${key}-custom`, pending.id, 'PENDING']]);
    await db.oceanTrackingSubscription.update({ where: { id: pending.id }, data: { state: 'ACTIVE', billId: `confirmed-${key}` } });
    assert.equal((await lookup('FINANCE')).json().data[0]?.state, 'ACTIVE');
    assert.equal(calls.length, 0);
  });
});

test('simultaneous batch and single CN requests share the reservation and make only one upstream write', { timeout: 10_000 }, async () => {
  await withBatchRoutes(async ({ db, app, key, headers, calls, upstream }) => {
    const batchRow = { ...subscriptionRow(6, key), type: 'CN', includeHistory: true, specifiedContainer: 'IGNORED' };
    const entered = deferred<void>();
    const respond = deferred<void>();
    upstream.batch = async rows => {
      entered.resolve();
      await respond.promise;
      return rows.map(({ localKey }) => ({ localKey, kind: 'success', billId: `concurrent-${key}` }));
    };
    const batch = Promise.resolve(app.inject({ method: 'POST', url: `${trackingPath}/import/submit`, headers: headers('SALES'),
      payload: { rows: [batchRow] } }));
    try {
      await withDeadline(entered.promise);
      const reserved = await db.oceanTrackingSubscription.findFirstOrThrow({ where: { number: key, state: 'PENDING' } });
      const single = Promise.resolve(app.inject({ method: 'POST', url: `${trackingPath}/subscriptions`, headers: headers('ADMIN'),
        payload: { shipmentKey: `${key}-single`, type: 'CN', number: ` ${key.toLowerCase()} `, carrier: 'test', specifiedContainer: 'OTHER' } }));
      const recovery = batchRows(await app.inject({ method: 'POST', url: `${trackingPath}/import/results`, headers: headers('ADMIN'),
        payload: { rows: [{ ...batchRow, includeHistory: false }] } }));
      assert.deepEqual(recovery.map(({ status, id }) => [status, id]), [['pending', reserved.id]]);
      assert.equal(calls.length, 1);
      respond.resolve();
      assert.deepEqual(batchRows(await batch), [{ rowNumber: 6, status: 'success', id: reserved.id }]);
      const reused = await single;
      assert.equal(reused.statusCode, 200);
      assert.equal(reused.json().data.id, reserved.id);
      assert.equal(reused.json().data.shipmentKey, `${key}-single`);
      assert.equal(calls.length, 1);
      assert.equal(await db.oceanTrackingSubscription.count({ where: { number: key, state: 'ACTIVE' } }), 1);
    } finally {
      respond.resolve();
      await batch;
    }
  });
});

test('subscription queue capacity and deadline leave excess and expired rows unsent and retryable', { timeout: 10_000 }, async t => {
  await withBatchRoutes(async ({ db, app, key, headers, calls, upstream }) => {
    const active = subscriptionRow(2, `${key}-RUNNING`);
    const excess = subscriptionRow(3, `${key}-WAITING`);
    const single = { shipmentKey: key, number: `${key}-SINGLE`, carrier: 'TEST', type: 'BL' };
    const entered = deferred<void>();
    const release = deferred<void>();
    upstream.batch = async rows => {
      entered.resolve();
      await release.promise;
      return rows.map(({ localKey, number }) => ({ localKey, kind: 'success', billId: `mock-${number}` }));
    };
    const postBatch = (row: typeof active) => Promise.resolve(app.inject({ method: 'POST', url: `${trackingPath}/import/submit`,
      headers: headers('SALES'), payload: { rows: [row] } }));
    const postSingle = () => app.inject({ method: 'POST', url: `${trackingPath}/subscriptions`, headers: headers('SALES'), payload: single });
    const running = postBatch(active);
    const waiting: Promise<LightMyRequestResponse>[] = [];
    try {
      await withDeadline(entered.promise);
      t.mock.timers.enable({ apis: ['setTimeout'] });
      waiting.push(...Array.from({ length: 9 }, () => postBatch(excess)));
      const busy = batchRows(await withDeadline(Promise.race(waiting)));
      assert.equal(busy[0]?.status, 'not_sent');
      assert.equal((await postSingle()).statusCode, 429);
      t.mock.timers.tick(12_000);
      assert.ok((await withDeadline(Promise.all(waiting))).every(response => batchRows(response)[0]?.status === 'not_sent'));
      assert.equal(await db.oceanTrackingSubscription.count({ where: { number: { in: [excess.number, single.number] } } }), 0);
      assert.equal(calls.length, 1);
      t.mock.timers.reset();
      release.resolve();
      assert.equal(batchRows(await running)[0]?.status, 'success');
      assert.equal(batchRows(await postBatch(excess))[0]?.status, 'success');
      assert.equal((await postSingle()).statusCode, 200);
      assert.deepEqual(calls.map(call => call[0]?.number), [active.number, excess.number, single.number]);
    } finally {
      t.mock.timers.reset();
      release.resolve();
      await Promise.allSettled([running, ...waiting]);
    }
  });
});

test('single and batch wait on the same PostgreSQL identity lock before claiming a row', { timeout: 15_000 }, async () => {
  await withBatchRoutes(async ({ db, app, key, headers, calls }) => {
    for (const flow of ['subscriptions', 'import/submit'] as const) {
      const number = `${key}-${flow === 'subscriptions' ? 'S' : 'B'}`;
      const row = { ...subscriptionRow(3, ` ${number.toLowerCase()} `), type: 'CN', carrier: ' test ', specifiedContainer: 'IGNORED' };
      const identity = JSON.stringify(['TEST', 'CN', number, '']);
      const lockId = createHash('sha256').update(`ocean-identity:${identity}`).digest().readBigInt64BE();
      const { reserved, request } = await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${lockId})`;
        const request = Promise.resolve(app.inject({ method: 'POST', url: `${trackingPath}/${flow}`, headers: headers('ADMIN'),
          payload: flow === 'subscriptions' ? {
            shipmentKey: `${number}-single`, type: row.type, number: row.number, carrier: row.carrier, specifiedContainer: row.specifiedContainer,
          } : { rows: [row] } }));
        const started = Date.now();
        let blocked = false;
        while (!blocked && Date.now() - started < 2_500) {
          const [state] = await tx.$queryRaw<{ blocked: boolean }[]>`SELECT EXISTS (
            SELECT 1 FROM pg_locks holder JOIN pg_locks waiter USING (locktype, database, classid, objid, objsubid)
            WHERE holder.pid = pg_backend_pid() AND holder.locktype = 'advisory' AND holder.granted AND NOT waiter.granted
          ) AS blocked`;
          blocked = state?.blocked === true;
          if (!blocked) await delay(20);
        }
        assert.equal(blocked, true, `${flow} must wait on the database identity lock`);
        assert.equal(calls.length, 0);
        const reserved = await tx.oceanTrackingSubscription.create({ data: {
          shipmentKey: `${number}-other-writer`, number, type: 'CN', carrier: 'TEST', state: 'PENDING',
        } });
        return { reserved, request };
      });
      const response = await request;
      assert.equal(response.statusCode, 200);
      if (flow === 'subscriptions') {
        const { id, state } = response.json().data;
        assert.deepEqual([id, state], [reserved.id, 'PENDING']);
      } else {
        assert.deepEqual(batchRows(response).map(({ id, status }) => [id, status]), [[reserved.id, 'pending']]);
      }
      assert.equal(calls.length, 0);
    }
  });
});

test('bill-ID collisions preserve the original row and a definitive rejection can be corrected without replaying it', async () => {
  await withBatchRoutes(async ({ db, app, key, headers, calls, upstream }) => {
    const canonical = await db.oceanTrackingSubscription.create({ data: {
      shipmentKey: `${key}-original`, type: 'BL', number: `${key}-original`, carrier: 'TEST',
      billId: `shared-${key}`, state: 'ACTIVE', detail: { vessel: 'ORIGINAL' },
    } });
    const collision = subscriptionRow(9, `${key}-COLLISION`);
    const rejected = { ...subscriptionRow(4, `${key}-REJECTED`), type: 'CN' };
    const corrected = { ...rejected, includeHistory: true };
    const duplicateWithoutLocalRow = subscriptionRow(5, `${key}-PROVIDER-DUPLICATE`);
    upstream.batch = async rows => rows.map(row => row.number === collision.number ?
      { localKey: row.localKey, kind: 'success', billId: `shared-${key}` }
      : row.number === duplicateWithoutLocalRow.number ? { localKey: row.localKey, kind: 'duplicate', billId: `untracked-${key}` }
      : row.includeHistory ? { localKey: row.localKey, kind: 'success', billId: `corrected-${key}` }
      : { localKey: row.localKey, kind: 'rejected', errorCode: '4104' });
    const importRows = async (action: 'submit' | 'results', rows: readonly unknown[]) => batchRows(await app.inject({
      method: 'POST', url: `${trackingPath}/import/${action}`, headers: headers('SALES'), payload: { rows },
    }));
    const original = [collision, rejected, duplicateWithoutLocalRow];
    const first = await importRows('submit', original);
    assert.deepEqual(first.map(({ rowNumber, status }) => [rowNumber, status]), [[9, 'duplicate'], [4, 'failed'], [5, 'duplicate']]);
    assert.equal(first[0]?.id, canonical.id);
    assert.deepEqual(await db.oceanTrackingSubscription.findUnique({ where: { billId: `shared-${key}` } }), canonical);
    assert.deepEqual(await importRows('results', original), first);
    const next = await importRows('submit', [corrected]);
    assert.equal(next[0]?.status, 'success');
    assert.notEqual(next[0]?.id, first[1]?.id);
    assert.deepEqual(await importRows('results', [corrected]), next);
    assert.deepEqual(await importRows('submit', original), first);
    assert.deepEqual(calls.map(call => call.map(row => row.number)), [
      [collision.number, rejected.number, duplicateWithoutLocalRow.number], [rejected.number],
    ]);
  });
});

test('CN history variants retain their own outcomes and share one write per batch identity', async t => {
  await t.test('two fresh variants only claim one attempt', async () => withBatchRoutes(async ({ app, key, headers, calls, upstream }) => {
    const current = { ...subscriptionRow(2, key), type: 'CN' };
    const history = { ...current, rowNumber: 4, includeHistory: true };
    upstream.batch = async rows => rows.map(({ localKey }) => ({ localKey, kind: 'rejected', errorCode: '4104' }));
    const post = async (action: 'submit' | 'results') => batchRows(await app.inject({
      method: 'POST', url: `${trackingPath}/import/${action}`, headers: headers('SALES'), payload: { rows: [current, history] },
    }));
    const submitted = await post('submit');
    assert.deepEqual(submitted.map(({ rowNumber, status }) => [rowNumber, status]), [[2, 'failed'], [4, 'not_sent']]);
    assert.equal(submitted[1]?.id, undefined);
    assert.deepEqual(await post('results'), submitted);
    assert.deepEqual(calls.map(call => call.map(({ number, includeHistory }) => [number, includeHistory])), [[[key, undefined]]]);
  }));

  for (const order of ['rejected first', 'corrected first'] as const) {
    await t.test(order, async () => withBatchRoutes(async ({ db, app, key, headers, calls, upstream }) => {
      const rejected = { ...subscriptionRow(2, key), type: 'CN', includeHistory: false };
      const corrected = { ...rejected, rowNumber: 4, number: ` ${key.toLowerCase()} `, carrier: ' test ', includeHistory: true };
      const repeated = { ...corrected, rowNumber: 7 };
      const pair = order === 'rejected first' ? [rejected, corrected] : [corrected, rejected];
      const post = async (action: 'submit' | 'results', rows: readonly (typeof rejected)[]) =>
        batchRows(await app.inject({ method: 'POST', url: `${trackingPath}/import/${action}`,
          headers: headers('SALES'), payload: { rows } }));
      const outcomes = (rows: readonly BatchReply[]) => rows.map(({ rowNumber, status, id }) => [rowNumber, status, id]);
      upstream.batch = async rows => rows.map(({ localKey, includeHistory }) => includeHistory
        ? { localKey, kind: 'success', billId: `history-${key}` }
        : { localKey, kind: 'rejected', errorCode: '4104' });

      const rejection = await post('submit', [rejected]);
      const rejectedId = await db.oceanTrackingSubscription.findFirstOrThrow({ where: { number: key, state: 'REJECTED' } });
      assert.deepEqual(outcomes(rejection), [[2, 'failed', rejectedId.id]]);
      assert.deepEqual(outcomes(await post('results', [corrected])), [[4, 'not_sent', undefined]]);

      const submitted = await post('submit', [...pair, repeated]);
      assert.deepEqual(submitted.map(row => row.status), order === 'rejected first'
        ? ['failed', 'success', 'duplicate'] : ['success', 'failed', 'duplicate']);
      const active = await db.oceanTrackingSubscription.findUniqueOrThrow({ where: { billId: `history-${key}` } });
      const expected = (rows: readonly (typeof rejected)[]) => rows.map(({ rowNumber }) => rowNumber === 2
        ? [2, 'failed', rejectedId.id] : [rowNumber, rowNumber === 4 ? 'success' : 'duplicate', active.id]);
      assert.deepEqual(outcomes(submitted), expected([...pair, repeated]));
      assert.deepEqual(outcomes(await post('results', [...pair].reverse())), expected([...pair].reverse()));
      assert.deepEqual(await post('submit', [...pair, repeated]), submitted);
      assert.deepEqual(calls.map(call => call.map(({ number, includeHistory }) => [number, includeHistory])),
        [[[key, undefined]], [[key, true]]]);
    }));
  }
});

function withDeadline<T>(result: Promise<T>) {
  const signal = AbortSignal.timeout(5_000);
  return Promise.race([result, new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))]);
}

test('disconnect recovery distinguishes durable, uncertain and unsent rows without replaying writes', { timeout: 10_000 }, async () => {
  await withBatchRoutes(async ({ db, app, key, headers, calls, upstream }) => {
    const [original, unknown, untouched] = ['OK', 'TIMEOUT', 'LATER'].map((suffix, i) => subscriptionRow(i + 2, `${key}-${suffix}`));
    const rows = [original, unknown];
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const entered = deferred<void>();
    const respond = deferred<readonly BatchSubscriptionResult[]>();
    upstream.batch = async () => { entered.resolve(); return respond.promise; };
    const payload = JSON.stringify({ rows });
    const request = httpRequest(`${address}${trackingPath}/import/submit`, { method: 'POST', headers: {
      ...headers('SALES'), 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload),
    } });
    const disconnected = new Promise<void>(resolve => { request.once('close', resolve); });
    request.on('error', () => {});
    request.end(payload);
    const post = (action: 'submit' | 'results', selection: typeof rows) => app.inject({
      method: 'POST', url: `${trackingPath}/import/${action}`, headers: headers('SALES'), payload: { rows: selection },
    });
    try {
      await withDeadline(entered.promise);
      request.destroy();
      await disconnected;
      const pending = batchRows(await post('results', [...rows, untouched]));
      assert.deepEqual(pending.map(row => row.status), ['pending', 'pending', 'not_sent']);
      const [sent] = calls;
      assert.equal(sent.length, 2);
      respond.resolve([{ localKey: sent[1].localKey, kind: 'unknown' }, { localKey: sent[0].localKey, kind: 'success', billId: `confirmed-${key}` }]);
      const replay = batchRows(await post('submit', rows));
      const recovered = batchRows(await post('results', [...rows, untouched]));
      assert.deepEqual(recovered.slice(0, 2), replay);
      assert.deepEqual(recovered.map(row => row.status), ['success', 'pending', 'not_sent']);
      assert.equal(await db.oceanTrackingSubscription.count({ where: { number: unknown.number, state: 'UNKNOWN' } }), 1);
      assert.equal(calls.length, 1);
      upstream.directoryDown = true;
      assert.deepEqual(batchRows(await post('results', [...rows, untouched])), recovered);
      assert.deepEqual(batchRows(await post('submit', rows)), replay);
      upstream.directoryDown = false;
      upstream.batch = async received => received.map(({ localKey }) => ({ localKey, kind: 'success', billId: `continued-${key}` }));
      assert.equal(batchRows(await post('submit', [untouched]))[0]?.status, 'success');
      assert.deepEqual(calls.map(call => call.map(row => row.number)), [[original.number, unknown.number], [untouched.number]]);
    } finally {
      request.destroy();
      respond.resolve([]);
    }
  });
});
