import { Prisma } from '@prisma/client';
import type { AutoSubscriptionClaimState, OceanTrackingSubscription, PrismaClient } from '@prisma/client';

export type StaffOrderFilters = {
  readonly number?: string;
  readonly containerNo?: string;
  readonly containerId?: string;
  readonly unlinked?: boolean;
  readonly page: number;
};

type LatestEvent = {
  readonly status: string;
  readonly location: string;
  readonly time: string;
  readonly timeKind: 'actual' | 'unknown';
};

const whiteSpace = '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
const normalize = (value: string) => value.trim().replace(/[a-z]/g, letter => letter.toUpperCase());
const folded = (value: Prisma.Sql) => Prisma.sql`upper(btrim(coalesce(${value}, ''), ${whiteSpace}) COLLATE "C")`;
const visible = Prisma.sql`sub."state" <> 'DUPLICATE'`;
const kind = folded(Prisma.sql`sub."type"`);
const number = folded(Prisma.sql`sub."number"`);
const specified = folded(Prisma.sql`sub."specified"`);
const detail = Prisma.sql`sub."detail" -> 'containers'`;
const detailNumbers = Prisma.sql`
  SELECT ${folded(Prisma.sql`box.value ->> 'number'`)} AS number
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${detail}) = 'array' THEN ${detail} ELSE '[]'::jsonb END) box(value)
  WHERE jsonb_typeof(box.value -> 'number') = 'string'`;

function includesBox(box: Prisma.Sql) {
  return Prisma.sql`(${specified} = ${box} OR ${box} IN (${detailNumbers}))`;
}

// Both reads use the same predicate against current master data. An ID alone is not a historical identity.
const localBox = folded(Prisma.sql`cm."containerNo"`);
const localBill = folded(Prisma.sql`cm."blNumber"`);
const exactBill = Prisma.sql`(${localBill} <> '' AND ${localBill} = ${number})`;
const explicit = Prisma.sql`sub."containerId" = cm."id"`;
const boxEvidence = includesBox(localBox);
const boxCompatible = Prisma.sql`(${boxEvidence} OR (${specified} = '' AND NOT EXISTS (
  SELECT 1 FROM (${detailNumbers}) known WHERE known.number <> ''
)))`;
const association = Prisma.sql`(
  ${localBox} <> '' AND (
    (${kind} = 'CN' AND ${explicit} AND ${number} = ${localBox})
    OR (${kind} = 'BK' AND ${explicit} AND ${number} <> '' AND ${boxCompatible})
    OR (${kind} = 'BL' AND ${number} <> '' AND (
      (${explicit} AND (${exactBill} OR ${localBill} = '') AND ${boxCompatible})
      OR (${exactBill} AND ${boxEvidence} AND NOT EXISTS (
        SELECT 1 FROM "ContainerMaster" other WHERE other."id" <> cm."id"
          AND ${folded(Prisma.sql`other."blNumber"`)} = ${localBill}
          AND ${folded(Prisma.sql`other."containerNo"`)} = ${localBox}
      ))
    ))
  )
)`;

export async function listStaffOrders(db: PrismaClient, filters: StaffOrderFilters) {
  const limit = 20;
  if (filters.containerId !== undefined && filters.unlinked) return { rows: [], total: 0, limit };
  const term = filters.number?.trim();
  const box = normalize(filters.containerNo ?? '');
  const clauses = [visible];
  if (term) clauses.push(Prisma.sql`sub."number" ILIKE ${`%${term.replace(/[\\%_]/g, '\\$&')}%`}`);
  if (box) clauses.push(Prisma.sql`((${kind} = 'CN' AND ${number} = ${box}) OR ${includesBox(Prisma.sql`${box}`)})`);
  if (filters.containerId !== undefined) {
    clauses.push(Prisma.sql`EXISTS (SELECT 1 FROM "ContainerMaster" cm WHERE cm."id" = ${filters.containerId} AND ${association})`);
  } else if (filters.unlinked) {
    clauses.push(Prisma.sql`NOT EXISTS (SELECT 1 FROM "ContainerMaster" cm WHERE ${association})`);
  }
  const where = Prisma.join(clauses, ' AND ');
  const offset = (filters.page - 1) * limit;
  const [rows, totals] = await db.$transaction([
    db.$queryRaw<OceanTrackingSubscription[]>`SELECT sub.* FROM "OceanTrackingSubscription" sub WHERE ${where}
      ORDER BY sub."createdAt" DESC, sub."id" DESC LIMIT ${limit} OFFSET ${offset}`,
    db.$queryRaw<{ readonly total: bigint }[]>`SELECT count(*) AS total FROM "OceanTrackingSubscription" sub WHERE ${where}`,
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  return { rows, total: Number(totals[0]?.total ?? 0), limit };
}

function object(value: Prisma.JsonValue | undefined): Prisma.JsonObject | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function latestForBox(detail: Prisma.JsonValue, box: string, previous: LatestEvent | null): LatestEvent | null {
  const containers = object(detail)?.containers;
  if (!Array.isArray(containers)) return previous;
  let latest = previous;
  for (const entry of containers) {
    const container = object(entry);
    if (typeof container?.number !== 'string' || normalize(container.number) !== box || !Array.isArray(container.events)) continue;
    for (const item of container.events) {
      const event = object(item);
      if (!event) continue;
      const { label, location, time, timeKind } = event;
      if (typeof label !== 'string' || !label.trim() || typeof location !== 'string' || !location.trim() ||
        typeof time !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(time) ||
        (timeKind !== 'actual' && timeKind !== 'unknown')) continue;
      const iso = time.replace(' ', 'T');
      const parsed = new Date(`${iso}Z`);
      if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 19) !== iso) continue;
      if (!latest || (timeKind === 'actual' && latest.timeKind === 'unknown') ||
        (timeKind === latest.timeKind && time > latest.time)) latest = { status: label, location, time, timeKind };
    }
  }
  return latest;
}

type Snapshot = {
  readonly containerId: string;
  readonly containerNo: string;
  readonly manualSubscriptionId: string | null;
  readonly transportVersionId: string | null;
  readonly detail: Prisma.JsonValue;
  readonly carrierCode: string | null;
  readonly billOfLading: string | null;
  readonly actualContainerNo: string | null;
  readonly claimState: AutoSubscriptionClaimState | null;
  readonly claimDetail: Prisma.JsonValue;
};

const identityFields = ['carrierCode', 'billOfLading', 'actualContainerNo'] as const;
type AutoSubscriptionStatus =
  | { readonly status: 'MISSING_FIELDS'; readonly missingFields: readonly (typeof identityFields)[number][] }
  | { readonly status: 'NOT_REGISTERED' | Exclude<AutoSubscriptionClaimState, 'SUBSCRIBED'> | 'DETAIL_PENDING' }
  | { readonly status: 'READY'; readonly latest: LatestEvent | null };

function autoSubscriptionStatus(snapshot: Snapshot): AutoSubscriptionStatus | null {
  if (snapshot.transportVersionId === null) return null;
  const missingFields = identityFields.filter(field => !snapshot[field]?.trim());
  if (missingFields.length) return { status: 'MISSING_FIELDS', missingFields };
  if (snapshot.claimState === null) return { status: 'NOT_REGISTERED' };
  if (snapshot.claimState !== 'SUBSCRIBED') return { status: snapshot.claimState };

  const box = normalize(snapshot.actualContainerNo ?? '');
  const containers = object(snapshot.claimDetail)?.containers;
  const hasOwnDetail = Array.isArray(containers) && containers.some(entry => {
    const number = object(entry)?.number;
    return typeof number === 'string' && normalize(number) === box;
  });
  return hasOwnDetail
    ? { status: 'READY', latest: latestForBox(snapshot.claimDetail, box, null) }
    : { status: 'DETAIL_PENDING' };
}

type ContainerSummary = {
  readonly containerId: string;
  readonly hasSubscription: boolean;
  readonly latest: LatestEvent | null;
  readonly autoSubscription: AutoSubscriptionStatus | null;
};

export async function summarizeStaffContainers(db: PrismaClient, containerIds: readonly string[]) {
  const ids = [...new Set(containerIds)];
  if (!ids.length) return [];
  const snapshots = await db.$queryRaw<Snapshot[]>`
    SELECT cm."id" AS "containerId", ${localBox} AS "containerNo", sub."id" AS "manualSubscriptionId",
      CASE WHEN sub."state" = 'ACTIVE' THEN sub."detail" END AS detail,
      transport."id" AS "transportVersionId",
      transport."carrierCode", transport."billOfLading", transport."actualContainerNo",
      claim."state" AS "claimState", confirmed."detail" AS "claimDetail"
    FROM "ContainerMaster" cm
    LEFT JOIN LATERAL (
      SELECT version.* FROM "ContainerTransportVersion" version
      WHERE version."containerId" = cm."id"
      ORDER BY version."version" DESC LIMIT 1
    ) transport ON true
    LEFT JOIN "ContainerAutoSubscriptionClaim" claim
      ON (claim."transportVersionId", claim."carrierCode", claim."billOfLading", claim."actualContainerNo") =
         (transport."id", transport."carrierCode", transport."billOfLading", transport."actualContainerNo")
    LEFT JOIN "OceanTrackingSubscription" confirmed
      ON confirmed."id" = claim."subscriptionId" AND claim."state" = 'SUBSCRIBED' AND confirmed."state" = 'ACTIVE'
    LEFT JOIN "OceanTrackingSubscription" sub ON ${visible} AND ${association}
    WHERE cm."id" IN (${Prisma.join(ids)})
    ORDER BY sub."createdAt" DESC, sub."id" DESC`;
  const summaries = new Map<string, ContainerSummary>();
  for (const snapshot of snapshots) {
    const previous = summaries.get(snapshot.containerId);
    summaries.set(snapshot.containerId, {
      containerId: snapshot.containerId,
      hasSubscription: snapshot.manualSubscriptionId !== null,
      latest: latestForBox(snapshot.detail, snapshot.containerNo, previous?.latest ?? null),
      autoSubscription: previous?.autoSubscription ?? autoSubscriptionStatus(snapshot),
    });
  }
  return ids.map(containerId => summaries.get(containerId) ?? {
    containerId, hasSubscription: false, latest: null, autoSubscription: null,
  });
}
