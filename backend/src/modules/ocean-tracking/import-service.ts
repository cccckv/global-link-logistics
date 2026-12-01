import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { OceanTrackingSubscription, PrismaClient } from '@prisma/client';
import { OceanProviderError } from './provider';
import type { BatchSubscriptionResult, OceanTrackingProvider, SubscriptionInput } from './provider';
import { coversContainer, findOceanBlOverlap, foldOceanIdentifier as folded, lockOceanSubscriptionScopes,
  normalizeOceanIdentifier as normalize } from './transport-storage';

export class OceanTrackingError extends Error {
  constructor(readonly statusCode: number, message: string) { super(message); }
}

export type OceanClient = Pick<OceanTrackingProvider, 'subscribe' | 'subscribeBatch' | 'listCarriers' | 'detail' | 'position'>;
export type ConfirmedSubscriptionHandler = (id: string) => Promise<void>;

type Fields = Omit<SubscriptionInput, 'localKey'>;
type ImportRow = { readonly rowNumber: number } & ({ readonly fields: Fields } | { readonly message: string });
type ImportResult = {
  readonly rowNumber: number;
  readonly status: 'success' | 'duplicate' | 'failed' | 'pending' | 'not_sent';
  readonly message?: string;
  readonly id?: string;
};

const batchKeyPrefix = 'ocean-import:v1:';
const batchFields = new Set(['rowNumber', 'type', 'number', 'carrier', 'specifiedContainer', 'includeHistory']);
const singleFields = new Set(['shipmentKey', 'containerId', 'type', 'number', 'carrier', 'specifiedContainer']);
const invalidRequest = '请求参数不正确';
const invalidCarrier = '请选择有效的船司代码，当前不支持 AUTO';
const notSent = '尚未发送，可以继续提交';
const uncertain = '订阅结果待核对，请勿重复提交';
const duplicate = '已存在订阅，不会重复提交';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && !value.includes('\0');
}

function parseFields(row: Record<string, unknown>): Fields | string {
  const { type, number, carrier, specifiedContainer, includeHistory } = row;
  if (type !== 'BL' && type !== 'BK' && type !== 'CN') return '请选择有效的订阅类型';
  if (!validText(number, 100) || !number.trim() || number.trimStart().startsWith('=')) return '请填写有效的订阅号';
  const code = validText(carrier, 50) ? normalize(carrier) : '';
  if (!code || code === 'AUTO') return invalidCarrier;
  if (specifiedContainer !== undefined && (!validText(specifiedContainer, 100) || specifiedContainer.trimStart().startsWith('='))) {
    return '请填写有效的指定柜号';
  }
  if (includeHistory !== undefined && typeof includeHistory !== 'boolean') return '历史数据标记必须为布尔值';
  const specified = type === 'CN' ? undefined : specifiedContainer && normalize(specifiedContainer);
  if (type === 'BL' && code === 'SINO' && !specified) return 'SINO 提单订阅须填写指定柜号';
  return {
    type, number: normalize(number), carrier: code,
    ...(specified ? { specifiedContainer: specified } : {}),
    ...(type === 'CN' && includeHistory === true ? { includeHistory: true } : {}),
  };
}

export function parseImportRows(body: unknown): readonly ImportRow[] {
  if (!isRecord(body) || !Array.isArray(body.rows) || body.rows.length < 1 || body.rows.length > 30) {
    throw new OceanTrackingError(400, '每次请求须包含 1–30 行');
  }
  const entries: readonly unknown[] = body.rows;
  const seen = new Set<number>();
  return entries.map(row => {
    if (!isRecord(row) || typeof row.rowNumber !== 'number' || !Number.isSafeInteger(row.rowNumber) ||
        row.rowNumber < 1 || seen.has(row.rowNumber)) {
      throw new OceanTrackingError(400, '表格行号无效或重复');
    }
    const { rowNumber } = row;
    seen.add(rowNumber);
    const fields = Object.keys(row).every(field => batchFields.has(field)) ? parseFields(row) : '包含不支持的订阅字段';
    return typeof fields === 'string' ? { rowNumber, message: fields } : { rowNumber, fields };
  });
}

function parseSingle(input: unknown) {
  if (!isRecord(input) || !Object.keys(input).every(field => singleFields.has(field))) {
    throw new OceanTrackingError(400, invalidRequest);
  }
  const { shipmentKey, containerId, type, number, carrier, specifiedContainer } = input;
  if (!validText(shipmentKey, 200) || !shipmentKey.trim() ||
      (containerId !== undefined && (!validText(containerId, 100) || !containerId.trim()))) {
    throw new OceanTrackingError(400, invalidRequest);
  }
  const fields = parseFields({ type, number, carrier, specifiedContainer });
  if (typeof fields === 'string') throw new OceanTrackingError(400, fields);
  return { shipmentKey, containerId, fields };
}

function identityKey(fields: Fields): string {
  return JSON.stringify([fields.carrier, fields.type, fields.number, fields.specifiedContainer ?? '']);
}

function storedKey(row: OceanTrackingSubscription): string {
  const type = normalize(row.type);
  return JSON.stringify([normalize(row.carrier), type, normalize(row.number), type === 'CN' ? '' : normalize(row.specified ?? '')]);
}

function batchKey(key: string, fields: Fields): string {
  return batchKeyPrefix + createHash('sha256').update(`${key}:${fields.includeHistory === true}`).digest('hex');
}

async function classifyBlOverlap(db: Prisma.TransactionClient, fields: Fields) {
  if (fields.type !== 'BL') return { blocked: false };
  const overlap = await findOceanBlOverlap(db, fields.carrier, fields.number, fields.specifiedContainer);
  // A whole-bill subscription can serve a specified-container request only if
  // its confirmed snapshot actually names that container.
  const box = fields.specifiedContainer;
  const existing = box ? overlap.subscriptions.find(row => coversContainer(row, box)) : undefined;
  return { existing, blocked: Boolean(overlap.automatic || overlap.subscriptions.length) };
}

async function findIdentities(db: Prisma.TransactionClient, fields: ReadonlyMap<string, Fields>) {
  if (!fields.size) return [];
  const matches = [...fields.values()].map(row => Prisma.sql`(
    ${folded(Prisma.sql`"carrier"`)} = ${row.carrier} AND ${folded(Prisma.sql`"type"`)} = ${row.type}
    AND ${folded(Prisma.sql`"number"`)} = ${row.number}
    ${row.type === 'CN' ? Prisma.empty : Prisma.sql`
      AND ${folded(Prisma.sql`coalesce("specified", '')`)} = ${row.specifiedContainer ?? ''}`}
  )`);
  return db.$queryRaw<OceanTrackingSubscription[]>`SELECT * FROM "OceanTrackingSubscription"
    WHERE ${Prisma.join(matches, ' OR ')} ORDER BY "createdAt", "id"`;
}

function uniqueFields(rows: readonly ImportRow[]) {
  const fields = new Map<string, Fields>();
  for (const row of rows) {
    if (!('fields' in row)) continue;
    const key = identityKey(row.fields);
    if (!fields.has(key)) fields.set(key, row.fields);
  }
  return fields;
}

function reusable(records: readonly OceanTrackingSubscription[]) {
  return records.find(row => row.state === 'ACTIVE') ?? records.find(row =>
    row.state !== 'REJECTED' && !(row.state === 'DUPLICATE' && isRecord(row.detail) && row.detail.shipmentAlias === true));
}

function matchBatch(records: readonly OceanTrackingSubscription[]) {
  const byIdentity = new Map<string, OceanTrackingSubscription[]>();
  const attempts = new Map<string, OceanTrackingSubscription>();
  for (const row of records) {
    attempts.set(row.shipmentKey, row);
    const key = storedKey(row);
    const matches = byIdentity.get(key);
    if (matches) matches.push(row);
    else byIdentity.set(key, [row]);
  }
  const reusableByIdentity = new Map<string, OceanTrackingSubscription>();
  for (const [key, candidates] of byIdentity) {
    const match = reusable(candidates);
    if (match) reusableByIdentity.set(key, match);
  }
  return { attempts, reusableByIdentity };
}

function linkId(row: OceanTrackingSubscription): string | undefined {
  return row.state === 'DUPLICATE' && isRecord(row.detail) && typeof row.detail.duplicateOf === 'string'
    ? row.detail.duplicateOf : undefined;
}

export function upstreamDuplicate(row: OceanTrackingSubscription): boolean {
  return isRecord(row.detail) && row.detail.importDuplicate === true;
}

function resultRows(rows: readonly ImportRow[], matches: ReturnType<typeof matchBatch>,
  rejected?: ReadonlySet<string>, blocked?: ReadonlySet<string>): readonly ImportResult[] {
  const seen = new Set<string>();
  return rows.map((input): ImportResult => {
    const { rowNumber } = input;
    if ('message' in input) return { rowNumber, status: 'failed', message: input.message };
    const key = identityKey(input.fields);
    const attempt = batchKey(key, input.fields);
    const prior = seen.has(attempt);
    seen.add(attempt);
    const row = matches.attempts.get(attempt) ?? matches.reusableByIdentity.get(key);
    if (!row) {
      if (blocked?.has(key)) return { rowNumber, status: 'pending', message: uncertain };
      return rejected?.has(key) ? { rowNumber, status: 'failed', message: invalidCarrier }
        : { rowNumber, status: 'not_sent', message: notSent };
    }
    switch (row.state) {
      case 'DUPLICATE': return { rowNumber, status: 'duplicate', message: duplicate, id: linkId(row) ?? row.id };
      case 'ACTIVE': return prior || row.shipmentKey !== attempt || upstreamDuplicate(row)
        ? { rowNumber, status: 'duplicate', message: duplicate, id: row.id }
        : { rowNumber, status: 'success', id: row.id };
      case 'REJECTED': return { rowNumber, status: 'failed', message: '订阅未受理，请核对订阅字段', id: row.id };
      default: return { rowNumber, status: 'pending', message: uncertain, id: row.id };
    }
  });
}

const maxWaiting = 8;
const queueTimeoutMs = 12_000;

class SubscriptionQueue {
  private running = false;
  private readonly waiting = new Set<() => void>();

  run<T>(work: () => Promise<T>, onBusy: () => Promise<T>): Promise<T> {
    if (this.waiting.size >= maxWaiting) return onBusy();
    return new Promise<T>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const start = () => {
        clearTimeout(timer);
        this.running = true;
        void work().finally(() => {
          this.running = false;
          const next = this.waiting.values().next().value;
          if (next) { this.waiting.delete(next); next(); }
        }).then(resolve, reject);
      };
      if (!this.running) start();
      else {
        this.waiting.add(start);
        timer = setTimeout(() => {
          this.waiting.delete(start);
          void onBusy().then(resolve, reject);
        }, queueTimeoutMs);
      }
    });
  }
}

const queue = new SubscriptionQueue();
const transactionOptions = { isolationLevel: 'ReadCommitted' } as const;
const batchDetailConcurrency = 4;

export class OceanSubscriptionWriter {
  private readonly pendingBatchDetails = new Set<OceanTrackingSubscription>();
  private batchDetailWork?: Promise<void>;

  constructor(private readonly db: PrismaClient, private readonly provider: OceanClient,
    private readonly onConfirmed?: ConfirmedSubscriptionHandler) {}

  private async syncConfirmed(row: OceanTrackingSubscription) {
    if (row.state !== 'ACTIVE' || !row.billId || !this.onConfirmed) return;
    try {
      await this.onConfirmed(row.id);
    } catch {
      // A detail-read failure must not turn a confirmed subscription into a failed creation.
    }
  }

  private enqueueBatchDetails(rows: readonly OceanTrackingSubscription[]) {
    for (const row of rows) this.pendingBatchDetails.add(row);
    if (!this.pendingBatchDetails.size || this.batchDetailWork) return;
    const consume = async () => {
      while (this.pendingBatchDetails.size) {
        const row = this.pendingBatchDetails.values().next().value;
        if (!row) return;
        this.pendingBatchDetails.delete(row);
        await this.syncConfirmed(row);
      }
    };
    this.batchDetailWork = Promise.resolve().then(async () => {
      while (this.pendingBatchDetails.size) {
        await Promise.all(Array.from({ length: batchDetailConcurrency }, consume));
      }
      this.batchDetailWork = undefined;
    });
  }

  async waitForBatchDetails() {
    while (this.batchDetailWork) await this.batchDetailWork;
  }

  async billCandidates(containerId: string) {
    const container = await this.db.containerMaster.findUnique({ where: { id: containerId } });
    if (!container) throw new OceanTrackingError(404, '货柜不存在');
    const box = normalize(container.containerNo);
    if (!box) return [];
    return this.db.$queryRaw<{ id: string; number: string; carrier: string; bound: boolean }[]>`
      SELECT "id", "number", "carrier", ("containerId" IS NOT NULL) AS bound FROM "OceanTrackingSubscription"
      WHERE "type" = 'BL' AND "state" = 'ACTIVE' AND btrim("billId") <> '' AND btrim("number") <> ''
        AND ("containerId" IS NULL OR "containerId" = ${containerId}) AND (
          ${folded(Prisma.sql`"specified"`)} = ${box} OR (coalesce(btrim("specified"), '') = '' AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof("detail"->'containers') = 'array' THEN "detail"->'containers' ELSE '[]'::jsonb END) AS item
            WHERE ${folded(Prisma.sql`item->>'number'`)} = ${box}))) ORDER BY "createdAt" DESC, "id"`;
  }

  async bindCandidate(containerId: string, id: string) {
    return this.db.$transaction(async tx => {
      const container = await tx.containerMaster.findUnique({ where: { id: containerId } });
      const row = await tx.oceanTrackingSubscription.findUnique({ where: { id } });
      if (!container || !row || row.type !== 'BL' || !row.billId?.trim() || !row.number.trim() || !container.containerNo.trim() || !coversContainer(row, normalize(container.containerNo)) || (row.containerId && row.containerId !== containerId)) {
        throw new OceanTrackingError(409, '提单与货柜不匹配或已关联其他货柜，请刷新');
      }
      if (!row.containerId) await tx.oceanTrackingSubscription.update({ where: { id }, data: { containerId } });
      return { id };
    }, { isolationLevel: 'Serializable' });
  }

  async resolveSingle(row: OceanTrackingSubscription): Promise<OceanTrackingSubscription> {
    if (row.state !== 'DUPLICATE') return row;
    const id = linkId(row);
    const existing = id && await this.db.oceanTrackingSubscription.findUnique({ where: { id } });
    return existing ? { ...existing, shipmentKey: row.shipmentKey, containerId: row.containerId ?? existing.containerId }
      : { ...row, state: 'UNKNOWN', detail: null };
  }

  async create(input: unknown) {
    const { shipmentKey, containerId, fields } = parseSingle(input);
    const key = identityKey(fields);
    const identity = new Map([[key, fields]]);
    const replay = async (db: Prisma.TransactionClient) => {
      const row = await db.oceanTrackingSubscription.findUnique({ where: { shipmentKey } });
      if (row && (storedKey(row) !== key || row.containerId !== (containerId ?? null))) {
        throw new OceanTrackingError(409, '运输任务标识已用于其他查询');
      }
      return row;
    };
    return queue.run(async () => {
      const exact = await replay(this.db);
      if (exact) return this.resolveSingle(exact);
      if (shipmentKey.startsWith(batchKeyPrefix)) throw new OceanTrackingError(400, invalidRequest);
      if (containerId && !await this.db.containerMaster.findUnique({ where: { id: containerId } })) {
        throw new OceanTrackingError(400, '绑定货柜不存在');
      }
      const beforeLock = reusable(await findIdentities(this.db, identity)) ?? (await classifyBlOverlap(this.db, fields)).existing;
      const allowed = beforeLock ? undefined : (await this.provider.listCarriers()).some(carrier => carrier.code === fields.carrier);
      const claim = await this.db.$transaction(async tx => {
        await lockOceanSubscriptionScopes(tx, identity.values(), shipmentKey);
        const exact = await replay(tx);
        if (exact) return { row: exact, send: false };
        const exactIdentity = reusable(await findIdentities(tx, identity));
        const overlap = exactIdentity ? undefined : await classifyBlOverlap(tx, fields);
        const existing = exactIdentity ?? overlap?.existing;
        if (!existing && overlap?.blocked) throw new OceanTrackingError(409, uncertain);
        if (!existing && allowed === undefined) throw new OceanTrackingError(429, '订阅状态已变化，尚未发送，请重试');
        if (!existing && !allowed) throw new OceanTrackingError(400, invalidCarrier);
        const data = { shipmentKey, containerId, carrier: fields.carrier, type: fields.type, number: fields.number,
          specified: fields.specifiedContainer };
        const row = await tx.oceanTrackingSubscription.create({ data: {
          ...data, ...(existing ? { state: 'DUPLICATE', detail: { duplicateOf: linkId(existing) ?? existing.id, shipmentAlias: true } }
            : { state: 'PENDING' }),
        } });
        return { row, send: !existing };
      }, transactionOptions);
      const { row } = claim;
      if (!claim.send) return this.resolveSingle(row);
      let result: BatchSubscriptionResult;
      try { result = await this.provider.subscribe({ ...fields, localKey: row.id }); }
      catch (error) {
        const failed = await this.setState(row.id, error instanceof OceanProviderError && error.kind === 'rejected' ? 'REJECTED' : 'UNKNOWN');
        if (!(error instanceof OceanProviderError)) throw error;
        return failed;
      }
      const finished = await this.finish(row.id, result);
      await this.syncConfirmed(finished);
      return this.resolveSingle(finished);
    }, async () => {
      const exact = await replay(this.db);
      if (exact) return this.resolveSingle(exact);
      throw new OceanTrackingError(429, '订阅繁忙，尚未发送，请稍后重试');
    });
  }

  async results(rows: readonly ImportRow[]) {
    const identities = uniqueFields(rows);
    const matches = matchBatch(await findIdentities(this.db, identities));
    const blocked = new Set<string>();
    for (const [key, fields] of identities) {
      if (matches.reusableByIdentity.has(key)) continue;
      const overlap = await classifyBlOverlap(this.db, fields);
      if (overlap.existing) matches.reusableByIdentity.set(key, overlap.existing);
      else if (overlap.blocked) blocked.add(key);
    }
    return resultRows(rows, matches, undefined, blocked);
  }

  submit(rows: readonly ImportRow[]) {
    const identities = uniqueFields(rows);
    return queue.run(async () => {
      const preflight = matchBatch(await findIdentities(this.db, identities));
      if (rows.every(row => !('fields' in row) || preflight.reusableByIdentity.has(identityKey(row.fields)) ||
          preflight.attempts.has(batchKey(identityKey(row.fields), row.fields)))) return this.results(rows);
      let allowed: Set<string>;
      try { allowed = new Set((await this.provider.listCarriers()).map(carrier => carrier.code)); }
      catch (error) {
        if (!(error instanceof OceanProviderError) || error.kind !== 'unavailable') throw error;
        return this.results(rows);
      }
      const { matches, claimed, rejected, blocked } = await this.db.$transaction(async tx => {
        await lockOceanSubscriptionScopes(tx, identities.values());
        const matches = matchBatch(await findIdentities(tx, identities));
        const claimed = new Map<string, SubscriptionInput>();
        const rejected = new Set<string>();
        const blocked = new Set<string>();
        for (const input of rows) {
          if (!('fields' in input)) continue;
          const { fields } = input;
          const key = identityKey(fields);
          if (claimed.has(key) || blocked.has(key) || matches.reusableByIdentity.has(key) ||
              matches.attempts.has(batchKey(key, fields))) continue;
          const overlap = await classifyBlOverlap(tx, fields);
          if (overlap.existing) { matches.reusableByIdentity.set(key, overlap.existing); continue; }
          if (overlap.blocked) { blocked.add(key); continue; }
          if (!allowed.has(fields.carrier)) { rejected.add(key); continue; }
          const row = await tx.oceanTrackingSubscription.create({ data: {
            shipmentKey: batchKey(key, fields), state: 'PENDING', number: fields.number, type: fields.type,
            carrier: fields.carrier, specified: fields.specifiedContainer,
          } });
          claimed.set(key, { ...fields, localKey: row.id });
        }
        return { matches, claimed, rejected, blocked };
      }, transactionOptions);
      if (!claimed.size) return resultRows(rows, matches, rejected, blocked);
      let results: readonly BatchSubscriptionResult[];
      try { results = await this.provider.subscribeBatch([...claimed.values()]); }
      catch (error) {
        const where = { id: { in: [...claimed.values()].map(row => row.localKey) }, state: 'PENDING' };
        if (error instanceof OceanProviderError && error.kind === 'unavailable') {
          // The provider reports unavailable only before sending or on explicit authentication refusal.
          await this.db.oceanTrackingSubscription.deleteMany({ where });
        } else {
          await this.db.oceanTrackingSubscription.updateMany({ where, data: { state: 'UNKNOWN' } });
        }
        if (!(error instanceof OceanProviderError)) throw error;
        return resultRows(rows, matchBatch(await findIdentities(this.db, identities)), rejected, blocked);
      }
      const byKey = new Map(results.map(result => [result.localKey, result]));
      const confirmed: OceanTrackingSubscription[] = [];
      for (const [key, { localKey }] of claimed) {
        const row = await this.finish(localKey, byKey.get(localKey) ?? { localKey, kind: 'unknown' });
        if (row.state === 'ACTIVE' && row.billId) confirmed.push(row);
        matches.attempts.set(row.shipmentKey, row);
        if (row.state !== 'REJECTED') matches.reusableByIdentity.set(key, row);
      }
      this.enqueueBatchDetails(confirmed);
      return resultRows(rows, matches, rejected, blocked);
    }, () => this.results(rows));
  }

  private setState(id: string, state: 'REJECTED' | 'UNKNOWN') {
    return this.db.oceanTrackingSubscription.update({ where: { id }, data: { state } });
  }

  private async finish(id: string, result: BatchSubscriptionResult) {
    if (result.kind === 'rejected') return this.setState(id, 'REJECTED');
    if (result.kind === 'unknown' || !result.billId) return this.setState(id, 'UNKNOWN');
    const { billId } = result;
    try {
      return await this.db.oceanTrackingSubscription.update({ where: { id }, data: {
        billId, state: 'ACTIVE', ...(result.kind === 'duplicate' ? { detail: { importDuplicate: true } } : {}),
      } });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const existing = await this.db.oceanTrackingSubscription.findUnique({ where: { billId }, select: { id: true } });
      if (!existing) throw error;
      return this.db.oceanTrackingSubscription.update({ where: { id }, data: {
        state: 'DUPLICATE', detail: { duplicateOf: existing.id },
      } });
    }
  }
}
