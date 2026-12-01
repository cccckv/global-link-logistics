import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { OceanTrackingSubscription, PrismaClient } from '@prisma/client';
import { OceanProviderError, parseOceanPushSnapshot } from './provider';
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
  readonly payload?: Record<string, unknown>;
};

function jsonInput(value: unknown): Prisma.InputJsonValue {
  const serialized = JSON.stringify(value);
  return JSON.parse(serialized === undefined ? '{}' : serialized) as Prisma.InputJsonValue;
}

function jsonRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
}

function textField(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalized(value: unknown): string {
  return typeof value === 'string' ? normalizeOceanIdentifier(value) : '';
}

type PushSubscriptionIdentity = {
  readonly type: string;
  readonly number: string;
  readonly carrier: string;
  readonly containers: readonly string[];
};

function pushSubscriptionIdentity(payload: Record<string, unknown>, detail: ReturnType<typeof parseOceanPushSnapshot>): PushSubscriptionIdentity | null {
  if (!detail) return null;
  const type = normalized(payload.blType || payload.type);
  const carrier = normalized(payload.carrierCd || payload.carrier);
  const number = normalized(type === 'CN'
    ? payload.referenceNo || payload.ctnrNo
    : type === 'BK' ? payload.bkgNo || payload.referenceNo : payload.blNo);
  const containers = detail.containers.map(container => normalized(container.number)).filter(Boolean);
  if (!['BL', 'BK', 'CN'].includes(type) || !number || !carrier || !containers.length) return null;
  return { type, number, carrier, containers };
}

function subscriptionContainers(row: OceanTrackingSubscription): Set<string> {
  const values = new Set<string>();
  if (row.specified) values.add(normalized(row.specified));
  const detail = jsonRecord(row.detail);
  if (Array.isArray(detail.containers)) {
    for (const container of detail.containers) {
      const number = normalized(jsonRecord(container).number);
      if (number) values.add(number);
    }
  }
  return values;
}

function pushShipmentKey(payload: Record<string, unknown>, billId: string): string {
  const localKey = textField(payload.localKey);
  if (localKey) return localKey;
  return `ocean-push:${createHash('sha256').update(billId).digest('hex')}`;
}

async function findPushSubscription(
  tx: Prisma.TransactionClient,
  identity: PushSubscriptionIdentity,
): Promise<OceanTrackingSubscription | null> {
  const candidates = await tx.oceanTrackingSubscription.findMany({
    where: { state: { notIn: ['REJECTED', 'DUPLICATE'] } },
    orderBy: [{ state: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  const boxes = new Set(identity.containers);
  return candidates.find(row => normalized(row.carrier) === identity.carrier &&
    [...subscriptionContainers(row)].some(container => boxes.has(container)) &&
    (normalized(row.number) === identity.number || identity.type === 'CN')) ?? null;
}

async function applyPushSubscription(
  tx: Prisma.TransactionClient,
  payload: Record<string, unknown>,
  billId: string,
  detail: NonNullable<ReturnType<typeof parseOceanPushSnapshot>>,
): Promise<OceanTrackingSubscription | null> {
  const identity = pushSubscriptionIdentity(payload, detail);
  if (!identity) return null;
  const existing = await tx.oceanTrackingSubscription.findUnique({ where: { billId } });
  const canonical = existing ?? await findPushSubscription(tx, identity);
  const data = {
    state: 'ACTIVE',
    billId,
    detail: jsonInput(detail),
    sourceUpdated: detail.updated,
  };
  if (canonical) {
    const updated = await tx.oceanTrackingSubscription.update({ where: { id: canonical.id }, data });
    const duplicates = await tx.oceanTrackingSubscription.findMany({
      where: { id: { not: canonical.id }, state: { notIn: ['REJECTED', 'DUPLICATE'] } },
    });
    const boxes = new Set(identity.containers);
    for (const duplicate of duplicates) {
      const sameNumber = normalized(duplicate.number) === normalized(canonical.number) ||
        (identity.type === 'CN' && duplicate.type === 'CN' && normalized(duplicate.number) === identity.number);
      if (!sameNumber || normalized(duplicate.carrier) !== identity.carrier ||
          ![...subscriptionContainers(duplicate)].some(container => boxes.has(container))) continue;
      await tx.oceanTrackingSubscription.update({ where: { id: duplicate.id }, data: {
        state: 'DUPLICATE', detail: { duplicateOf: canonical.id, shipmentAlias: true },
      } });
    }
    return updated;
  }
  const preferredShipmentKey = pushShipmentKey(payload, billId);
  const shipmentKey = await tx.oceanTrackingSubscription.findUnique({ where: { shipmentKey: preferredShipmentKey } })
    ? `ocean-push:${createHash('sha256').update(`${billId}:shipment`).digest('hex')}`
    : preferredShipmentKey;
  return tx.oceanTrackingSubscription.create({ data: {
    shipmentKey,
    type: identity.type,
    number: identity.number,
    carrier: identity.carrier,
    ...data,
  } });
}

type LocalRoutePorts = {
  readonly originPort: string | null;
  readonly destinationPort: string | null;
};

function consistentPort(values: readonly (string | null | undefined)[]): string | null {
  const ports = [...new Set(values.map(value => value?.trim()).filter((value): value is string => !!value))];
  return ports.length === 1 ? ports[0] : null;
}

async function localRoutePorts(db: PrismaClient, row: OceanTrackingSubscription): Promise<LocalRoutePorts> {
  const bill = normalizeOceanIdentifier(row.number);
  if (normalizeOceanIdentifier(row.type) !== 'BL' || !bill) return { originPort: null, destinationPort: null };
  const detail = jsonRecord(row.detail);
  const detailContainers = Array.isArray(detail.containers) ? detail.containers
    .map(value => jsonRecord(value).number)
    .map(value => normalized(value))
    .filter(Boolean) : [];
  const requested = new Set([normalized(row.specified), ...detailContainers].filter(Boolean));
  const matched = await db.$queryRaw<{ id: string; containerNo: string; originPort: string | null; destinationPort: string | null }[]>`
    SELECT "id", "containerNo", "originPort", "destinationPort" FROM "ContainerMaster"
    WHERE ${foldOceanIdentifier(Prisma.sql`"blNumber"`)} = ${bill}`;
  const preferred = row.containerId
    ? matched.filter(container => container.id === row.containerId)
    : matched.filter(container => requested.has(normalized(container.containerNo)));
  const candidates = preferred.length ? preferred : matched;
  return {
    originPort: consistentPort(candidates.map(container => container.originPort)),
    destinationPort: consistentPort(candidates.map(container => container.destinationPort)),
  };
}

async function withLocalRoutePorts(db: PrismaClient, row: OceanTrackingSubscription): Promise<OceanTrackingSubscription> {
  const detail = jsonRecord(row.detail);
  const needsOrigin = !normalized(detail.originPortCode);
  const needsDestination = !normalized(detail.destinationPortCode);
  if (!needsOrigin && !needsDestination) return row;
  const local = await localRoutePorts(db, row);
  const originPortFallback = needsOrigin ? local.originPort : null;
  const destinationPortFallback = needsDestination ? local.destinationPort : null;
  if (!originPortFallback && !destinationPortFallback) return row;
  return {
    ...row,
    detail: jsonInput({
      ...detail,
      containers: Array.isArray(detail.containers) ? detail.containers : [],
      ...(originPortFallback ? { originPortFallback } : {}),
      ...(destinationPortFallback ? { destinationPortFallback } : {}),
    }) as Prisma.JsonValue,
  };
}

async function dictionaryRoutePorts(db: PrismaClient, detail: Prisma.JsonValue | null) {
  const fields = jsonRecord(detail);
  const originCode = normalized(fields.originPortCode);
  const destinationCode = normalized(fields.destinationPortCode);
  const codes = [...new Set([originCode, destinationCode].filter(Boolean))];
  const ports = codes.length ? await db.oceanPort.findMany({
    where: { portCode: { in: codes } },
    select: { portCode: true, portName: true, portNameEn: true, latitude: true, longitude: true },
  }) : [];
  const resolve = (code: string) => {
    const port = ports.find(item => item.portCode === code);
    if (!port) return null;
    const name = port.portName || port.portNameEn;
    return {
      code,
      name: name.split(/[,，]/, 1)[0]?.trim() || name,
      coordinates: port.latitude === null || port.longitude === null ? null : {
        latitude: port.latitude, longitude: port.longitude,
      },
    };
  };
  return { origin: resolve(originCode), destination: resolve(destinationCode) };
}

function reconcileDue(now: Date, initialOnly: boolean): Prisma.OceanTrackingSubscriptionWhereInput {
  const cutoff = new Date(now.getTime() - (initialOnly ? initialDetailRetryMs - reconcileCooldownMs : 0));
  return { OR: [{ reconcileAfter: null }, { reconcileAfter: { lte: cutoff } }] };
}

async function syncOfficialArrivalDates(db: Prisma.TransactionClient, subscription: { type: string; number: string }, detail: Awaited<ReturnType<OceanClient['detail']>>) {
  const bill = normalizeOceanIdentifier(subscription.number);
  if (normalizeOceanIdentifier(subscription.type) !== 'BL' || !bill || (!detail.etd && !detail.eta && !detail.ata)) return;
  const officialNumbers = new Set(detail.containers.map(({ number }) => normalizeOceanIdentifier(number)));
  if (!officialNumbers.size) return;
  const matched = await db.$queryRaw<{ id: string; containerNo: string; blNumber: string }[]>`
    SELECT "id", "containerNo", "blNumber" FROM "ContainerMaster"
    WHERE ${foldOceanIdentifier(Prisma.sql`"blNumber"`)} = ${bill}
      AND ${foldOceanIdentifier(Prisma.sql`"containerNo"`)} IN (${Prisma.join([...officialNumbers])}) ORDER BY "id"`;
  const data: Prisma.ContainerMasterUpdateManyMutationInput = {
    ...(detail.etd ? { sailingDate: new Date(`${detail.etd.replace(' ', 'T')}Z`) } : {}),
    ...(detail.eta ? { eta: new Date(`${detail.eta.replace(' ', 'T')}Z`) } : {}),
    ...(detail.ata ? { actualArrivalDate: new Date(`${detail.ata.replace(' ', 'T')}Z`) } : {}),
  };
  for (const container of matched) {
    if (officialNumbers.has(normalizeOceanIdentifier(container.containerNo))) {
      await db.containerMaster.updateMany({ where: { id: container.id, containerNo: container.containerNo, blNumber: container.blNumber }, data });
    }
  }
}

async function syncOfficialPorts(db: Prisma.TransactionClient, subscription: { type: string; number: string }, detail: Awaited<ReturnType<OceanClient['detail']>>) {
  const bill = normalizeOceanIdentifier(subscription.number);
  if (normalizeOceanIdentifier(subscription.type) !== 'BL' || !bill ||
      (!detail.originPort && !detail.destinationPort && !detail.originPortCode && !detail.destinationPortCode)) return;
  const officialNumbers = new Set(detail.containers.map(({ number }) => normalizeOceanIdentifier(number)));
  if (!officialNumbers.size) return;
  const portCodes = [detail.originPortCode, detail.destinationPortCode].filter((code): code is string => !!code);
  const officialPorts = portCodes.length
    ? await db.oceanPort.findMany({ where: { portCode: { in: portCodes } } })
    : [];
  const portName = (code: string | null | undefined, fallback: string | null | undefined) => {
    const port = code ? officialPorts.find(item => item.portCode === code) : undefined;
    return port ? port.portName ?? port.portNameEn : fallback;
  };
  const matched = await db.$queryRaw<{ id: string; containerNo: string; blNumber: string }[]>`
    SELECT "id", "containerNo", "blNumber" FROM "ContainerMaster"
    WHERE ${foldOceanIdentifier(Prisma.sql`"blNumber"`)} = ${bill}
      AND ${foldOceanIdentifier(Prisma.sql`"containerNo"`)} IN (${Prisma.join([...officialNumbers])}) ORDER BY "id"`;
  for (const container of matched) {
    if (!officialNumbers.has(normalizeOceanIdentifier(container.containerNo))) continue;
    await db.containerMaster.updateMany({
      where: { id: container.id, containerNo: container.containerNo, blNumber: container.blNumber },
      data: {
        ...(detail.originPort || detail.originPortCode ? { originPort: portName(detail.originPortCode, detail.originPort) } : {}),
        ...(detail.destinationPort || detail.destinationPortCode ? { destinationPort: portName(detail.destinationPortCode, detail.destinationPort) } : {}),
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
    const resolved = await this.subscriptions.resolveSingle(row);
    const [record, routePorts] = await Promise.all([
      withLocalRoutePorts(this.db, resolved), dictionaryRoutePorts(this.db, resolved.detail),
    ]);
    return { ...record, routePorts };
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
    // A successful authenticated response is authoritative for the snapshot.
    // Local code must not reject it because fields are empty or older.
    await this.db.oceanTrackingSubscription.update({
      where: { id: canonicalId },
      data: {
        detail: jsonInput(snapshot),
        sourceUpdated: detail.updated,
        state: 'ACTIVE',
      },
    });
    await syncOfficialArrivalDates(this.db, row, detail);
    await syncOfficialPorts(this.db, row, detail);
    return this.get(id);
  }

  async position(id: string) {
    const row = await this.get(id);
    if (!row.billId) return { data: null };
    if (row.positionChecked && Date.now() - row.positionChecked.getTime() < 60_000) return { data: row.position };
    try {
      const position = await this.provider.position(row.billId);
      if (position && (!('time' in position) || !position.time || !row.positionTime || position.time >= row.positionTime)) {
        await this.db.oceanTrackingSubscription.updateMany({
          where: { id, ...('time' in position && position.time ? {
            OR: [{ positionTime: null }, { positionTime: { lte: position.time } }],
          } : {}) },
          data: {
            position: jsonInput(position), positionChecked: new Date(),
            ...('time' in position && position.time ? { positionTime: position.time } : {}),
          },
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
    for (const item of items) {
      const input = item.payload ?? { id: item.id };
      const key = 'push:' + createHash('sha256').update(JSON.stringify([item.id, input])).digest('hex');
      const payload = jsonInput(input);
      const detail = parseOceanPushSnapshot(item.id, input);
      await this.db.$transaction(async tx => {
        const inserted = await tx.oceanTrackingNotice.createMany({
          data: { key, billId: item.id, payload }, skipDuplicates: true,
        });
        if (!inserted.count) return;
        const row = await tx.oceanTrackingSubscription.findUnique({ where: { billId: item.id } });
        // Archive-only notices remain unapplied; no worker polls them or fetches detail.
        if (!detail) return;
        if (row?.state === 'ACTIVE') {
          const snapshot = upstreamDuplicate(row) ? { ...detail, importDuplicate: true } : detail;
          await tx.oceanTrackingSubscription.update({ where: { id: row.id }, data: {
            detail: jsonInput(snapshot), sourceUpdated: detail.updated,
          } });
          await syncOfficialArrivalDates(tx, row, detail);
          await syncOfficialPorts(tx, row, detail);
          await tx.oceanTrackingNotice.update({ where: { key }, data: { appliedAt: new Date() } });
          return;
        }
        const applied = await applyPushSubscription(tx, jsonRecord(payload), item.id, detail);
        if (!applied) return;
        await syncOfficialArrivalDates(tx, applied, detail);
        await syncOfficialPorts(tx, applied, detail);
        await tx.oceanTrackingNotice.update({ where: { key }, data: { appliedAt: new Date() } });
      });
    }
  }

}
