import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import { OceanProviderError } from './provider';
import { OceanSubscriptionWriter, OceanTrackingError, upstreamDuplicate } from './import-service';
import type { OceanClient } from './import-service';
import { listStaffOrders, summarizeStaffContainers } from './staff-orders';
import type { StaffOrderFilters } from './staff-orders';
import { foldOceanIdentifier, normalizeOceanIdentifier } from './transport-storage';

export { OceanTrackingError } from './import-service';
export type { OceanClient } from './import-service';

const missingDetail: Prisma.OceanTrackingSubscriptionWhereInput = { OR: [
  { detail: { equals: Prisma.DbNull } },
  { detail: { equals: { importDuplicate: true } } },
  { detail: { path: ['containers'], equals: [] } },
] };
const activeUpstream: Prisma.OceanTrackingSubscriptionWhereInput = { state: 'ACTIVE', billId: { not: null, notIn: [''] } };
const reconcileCooldownMs = 60_000;
const initialDetailRetryMs = 5 * 60_000;

type OceanTrackingNoticeInput = {
  readonly id: string;
  readonly payload?: unknown;
};

function jsonInput(value: unknown): Prisma.InputJsonValue {
  const serialized = JSON.stringify(value);
  return JSON.parse(serialized === undefined ? '{}' : serialized) as Prisma.InputJsonValue;
}

function reconcileDue(now: Date, initialOnly: boolean): Prisma.OceanTrackingSubscriptionWhereInput {
  const cutoff = new Date(now.getTime() - (initialOnly ? initialDetailRetryMs - reconcileCooldownMs : 0));
  return { OR: [{ reconcileAfter: null }, { reconcileAfter: { lte: cutoff } }] };
}

async function syncOfficialArrivalDates(db: PrismaClient, subscription: { type: string; number: string }, detail: Awaited<ReturnType<OceanClient['detail']>>) {
  const bill = normalizeOceanIdentifier(subscription.number);
  if (normalizeOceanIdentifier(subscription.type) !== 'BL' || !bill || (!detail.eta && !detail.ata)) return;
  const officialNumbers = new Set(detail.containers.map(({ number }) => normalizeOceanIdentifier(number)));
  if (!officialNumbers.size) return;
  const matched = await db.$queryRaw<{ id: string; containerNo: string; blNumber: string }[]>`
    SELECT "id", "containerNo", "blNumber" FROM "ContainerMaster"
    WHERE ${foldOceanIdentifier(Prisma.sql`"blNumber"`)} = ${bill}
      AND ${foldOceanIdentifier(Prisma.sql`"containerNo"`)} IN (${Prisma.join([...officialNumbers])})`;
  const data: Prisma.ContainerMasterUpdateManyMutationInput = {
    ...(detail.eta ? { eta: new Date(`${detail.eta.replace(' ', 'T')}Z`) } : {}),
    ...(detail.ata ? { actualArrivalDate: new Date(`${detail.ata.replace(' ', 'T')}Z`) } : {}),
  };
  for (const container of matched) {
    if (officialNumbers.has(normalizeOceanIdentifier(container.containerNo))) {
      await db.containerMaster.updateMany({ where: { id: container.id, containerNo: container.containerNo, blNumber: container.blNumber }, data });
    }
  }
}

async function syncOfficialPorts(db: PrismaClient, subscription: { type: string; number: string }, detail: Awaited<ReturnType<OceanClient['detail']>>) {
  const bill = normalizeOceanIdentifier(subscription.number);
  if (normalizeOceanIdentifier(subscription.type) !== 'BL' || !bill || (!detail.originPort && !detail.destinationPort)) return;
  const officialNumbers = new Set(detail.containers.map(({ number }) => normalizeOceanIdentifier(number)));
  if (!officialNumbers.size) return;
  const matched = await db.$queryRaw<{ id: string; containerNo: string; blNumber: string }[]>`
    SELECT "id", "containerNo", "blNumber" FROM "ContainerMaster"
    WHERE ${foldOceanIdentifier(Prisma.sql`"blNumber"`)} = ${bill}
      AND ${foldOceanIdentifier(Prisma.sql`"containerNo"`)} IN (${Prisma.join([...officialNumbers])})`;
  for (const container of matched) {
    if (!officialNumbers.has(normalizeOceanIdentifier(container.containerNo))) continue;
    await db.containerMaster.updateMany({
      where: { id: container.id, containerNo: container.containerNo, blNumber: container.blNumber },
      data: {
        ...(detail.originPort ? { originPort: detail.originPort } : {}),
        ...(detail.destinationPort ? { destinationPort: detail.destinationPort } : {}),
      },
    });
  }
}

export class OceanTrackingService {
  readonly subscriptions: OceanSubscriptionWriter;

  constructor(readonly db: PrismaClient, private readonly provider: OceanClient) {
    this.subscriptions = new OceanSubscriptionWriter(db, provider, id => this.reconcile(id, true).then(() => undefined));
  }

  listCarriers() { return this.provider.listCarriers(); }

  create(input: unknown) { return this.subscriptions.create(input); }

  async get(id: string) {
    const row = await this.db.oceanTrackingSubscription.findUnique({ where: { id } });
    if (!row) throw new OceanTrackingError(404, '订阅不存在');
    return this.subscriptions.resolveSingle(row);
  }

  async list(search = '') {
    const term = search.trim();
    const visible = { state: { not: 'DUPLICATE' } };
    const rows = await this.db.oceanTrackingSubscription.findMany({
      where: term ? { OR: [{ shipmentKey: term }, { ...visible, OR: [
        { number: { contains: term, mode: 'insensitive' } },
        { specified: { contains: term, mode: 'insensitive' } },
        { detail: { path: ['vessel'], string_contains: term, mode: 'insensitive' } },
        { detail: { path: ['voyage'], string_contains: term, mode: 'insensitive' } },
      ] }] } : visible,
      orderBy: { createdAt: 'desc' }, take: 100,
    });
    return Promise.all(rows.map(row => this.subscriptions.resolveSingle(row)));
  }

  listOrders(filters: StaffOrderFilters) {
    return listStaffOrders(this.db, filters);
  }

  summarizeContainers(containerIds: readonly string[]) {
    return summarizeStaffContainers(this.db, containerIds);
  }

  async reconcile(id: string, initialOnly = false) {
    const row = await this.get(id);
    if (!row.billId) throw new OceanTrackingError(409, '订阅结果待核对，不能自动重复订阅');
    const canonicalId = row.id;
    const now = new Date();
    const claim = await this.db.oceanTrackingSubscription.updateMany({
      where: { id: canonicalId, billId: row.billId, AND: [
        reconcileDue(now, initialOnly), ...(initialOnly ? [activeUpstream, missingDetail] : []),
      ] },
      data: { reconcileAfter: new Date(now.getTime() + reconcileCooldownMs) },
    });
    if (!claim.count) return row;
    const detail = await this.provider.detail(row.billId);
    const snapshot = upstreamDuplicate(row) ? { ...detail, importDuplicate: true } : detail;
    // Only authenticated upstream reads can update the snapshot; source ordering prevents regression.
    let snapshotAccepted = false;
    if (detail.containers.length && detail.updated) {
      const saved = await this.db.oceanTrackingSubscription.updateMany({
        where: { id: canonicalId, billId: row.billId, OR: [
          { sourceUpdated: null }, { sourceUpdated: { lt: detail.updated } },
          { AND: [{ sourceUpdated: detail.updated }, missingDetail] },
        ] },
        data: { detail: snapshot, sourceUpdated: detail.updated, state: 'ACTIVE' },
      });
      snapshotAccepted = saved.count === 1;
    } else if (detail.containers.length) {
      const saved = await this.db.oceanTrackingSubscription.updateMany({
        where: { id: canonicalId, billId: row.billId, sourceUpdated: null, AND: [missingDetail] },
        data: { detail: snapshot },
      });
      snapshotAccepted = saved.count === 1;
    }
    if (snapshotAccepted) {
      await syncOfficialArrivalDates(this.db, row, detail);
      await syncOfficialPorts(this.db, row, detail);
    }
    await this.db.oceanTrackingNotice.updateMany({
      where: { billId: row.billId, receivedAt: { lte: now }, appliedAt: null }, data: { appliedAt: new Date() },
    });
    return this.get(id);
  }

  async position(id: string) {
    const row = await this.get(id);
    if (!row.billId) return { data: null };
    if (row.positionChecked && Date.now() - row.positionChecked.getTime() < 60_000) return { data: row.position };
    try {
      const position = await this.provider.position(row.billId);
      if (position && (!row.positionTime || position.time >= row.positionTime)) {
        await this.db.oceanTrackingSubscription.updateMany({
          where: { id, OR: [{ positionTime: null }, { positionTime: { lte: position.time } }] },
          data: { position, positionTime: position.time, positionChecked: new Date() },
        });
        return { data: (await this.get(id)).position };
      }
      return { data: row.position, ...(row.position ? { stale: true } : {}) };
    } catch (error) {
      if (!(error instanceof OceanProviderError)) throw error;
      if (row.position) return { data: row.position, stale: true };
      throw error;
    }
  }

  async receive(items: readonly OceanTrackingNoticeInput[]) {
    // Keep the official callback for audit/replay, but only its bill id can trigger an authenticated detail read.
    await this.db.$transaction(items.map(item => {
      const key = createHash('sha256').update(item.id).digest('hex');
      const payload = jsonInput(item.payload ?? { id: item.id });
      return this.db.oceanTrackingNotice.upsert({ where: { key },
        create: { key, billId: item.id, payload },
        update: { billId: item.id, payload, receivedAt: new Date(), appliedAt: null },
      });
    }));
  }

  async processNotices() {
    let cursor: { readonly key: string } | undefined;
    while (true) {
      const notices = await this.db.oceanTrackingNotice.findMany({
        where: { appliedAt: null }, take: 100,
        orderBy: { key: 'asc' },
        ...(cursor ? { cursor, skip: 1 } : {}),
      });
      const last = notices.at(-1);
      if (!last) return;
      for (const notice of notices) {
        const row = await this.db.oceanTrackingSubscription.findUnique({ where: { billId: notice.billId } });
        if (!row) continue;
        try { await this.reconcile(row.id); } catch (error) {
          if (!(error instanceof OceanProviderError)) throw error;
        }
      }
      if (notices.length < 100) return;
      cursor = { key: last.key };
    }
  }
}
