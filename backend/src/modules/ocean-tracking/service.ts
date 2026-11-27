import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import { OceanProviderError } from './provider';
import { OceanSubscriptionWriter, OceanTrackingError, upstreamDuplicate } from './import-service';
import type { OceanClient } from './import-service';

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
const initialDetailBatchSize = 5;

function reconcileDue(now: Date, initialOnly: boolean): Prisma.OceanTrackingSubscriptionWhereInput {
  const cutoff = new Date(now.getTime() - (initialOnly ? initialDetailRetryMs - reconcileCooldownMs : 0));
  return { OR: [{ reconcileAfter: null }, { reconcileAfter: { lte: cutoff } }] };
}

export class OceanTrackingService {
  readonly subscriptions: OceanSubscriptionWriter;

  constructor(readonly db: PrismaClient, private readonly provider: OceanClient) {
    this.subscriptions = new OceanSubscriptionWriter(db, provider);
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

  async listOrders(filters: { readonly number?: string; readonly containerNo?: string; readonly containerId?: string; readonly page: number }) {
    const number = filters.number?.trim();
    const containerNo = filters.containerNo?.trim().toUpperCase();
    const where: Prisma.OceanTrackingSubscriptionWhereInput = {
      state: { not: 'DUPLICATE' },
      containerId: filters.containerId,
      ...(number ? { number: { contains: number, mode: 'insensitive' } } : {}),
      ...(containerNo ? { OR: [
        { type: 'CN', number: { equals: containerNo, mode: 'insensitive' } },
        { specified: { equals: containerNo, mode: 'insensitive' } },
        { detail: { path: ['containers'], array_contains: [{ number: containerNo }] } },
      ] } : {}),
    };
    const limit = 20;
    const [rows, total] = await this.db.$transaction([
      this.db.oceanTrackingSubscription.findMany({
        where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (filters.page - 1) * limit, take: limit,
      }),
      this.db.oceanTrackingSubscription.count({ where }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return { rows, total, limit };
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
    if (detail.containers.length && detail.updated) {
      await this.db.oceanTrackingSubscription.updateMany({
        where: { id: canonicalId, billId: row.billId, OR: [
          { sourceUpdated: null }, { sourceUpdated: { lt: detail.updated } },
          { AND: [{ sourceUpdated: detail.updated }, missingDetail] },
        ] },
        data: { detail: snapshot, sourceUpdated: detail.updated, state: 'ACTIVE' },
      });
    } else if (detail.containers.length) {
      await this.db.oceanTrackingSubscription.updateMany({
        where: { id: canonicalId, billId: row.billId, sourceUpdated: null, AND: [missingDetail] },
        data: { detail: snapshot },
      });
    }
    await this.db.oceanTrackingNotice.updateMany({
      where: { billId: row.billId, receivedAt: { lte: now }, appliedAt: null }, data: { appliedAt: new Date() },
    });
    return this.get(id);
  }

  async processInitialDetails() {
    const rows = await this.db.oceanTrackingSubscription.findMany({
      where: { AND: [activeUpstream, missingDetail, reconcileDue(new Date(), true)] },
      select: { id: true }, take: initialDetailBatchSize,
      orderBy: [{ reconcileAfter: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    for (const row of rows) {
      try { await this.reconcile(row.id, true); } catch (error) {
        if (error instanceof OceanProviderError || (error instanceof OceanTrackingError && [404, 409].includes(error.statusCode))) continue;
        throw error;
      }
    }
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

  async receive(items: readonly { readonly id: string }[]) {
    // Persist only an untrusted notification, never callback-supplied business fields.
    await this.db.$transaction(items.map(item => {
      const key = createHash('sha256').update(item.id).digest('hex');
      return this.db.oceanTrackingNotice.upsert({ where: { key },
        create: { key, billId: item.id }, update: { receivedAt: new Date(), appliedAt: null },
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


