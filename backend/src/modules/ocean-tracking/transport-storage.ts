import { prepareContainerBlSubscription } from './container-bl-subscription';
import { createHash } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import type {
  AutoSubscriptionClaimState,
  AutoSubscriptionSource,
  ContainerAutoSubscriptionClaim,
  ContainerMaster,
  ContainerTransportVersion,
  OceanTrackingSubscription,
  UserRoleEnum,
} from '@prisma/client';

type TransportIdentity = {
  readonly actualContainerNo: string;
  readonly carrierCode: string;
  readonly billOfLading: string;
};

type CreateTransportVersionInput = {
  readonly containerId: string;
  readonly actualContainerNo?: string | null;
  readonly carrierCode?: string | null;
  readonly billOfLading?: string | null;
};

type ClaimOutcome =
  | { readonly kind: 'subscribed'; readonly subscriptionId: string }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'rejected' };

type TransportStorageErrorCode =
  | 'CONTAINER_NOT_FOUND'
  | 'TRANSPORT_VERSION_NOT_FOUND'
  | 'TRANSPORT_IDENTITY_INCOMPLETE'
  | 'TRANSPORT_IDENTITY_IMMUTABLE'
  | 'CLAIM_ACTOR_NOT_AUTHORIZED'
  | 'CLAIM_IDENTITY_NOT_SEALED';

export class TransportStorageError extends Error {
  readonly code: TransportStorageErrorCode;

  constructor(code: TransportStorageErrorCode, message: string) {
    super(message);
    this.name = 'TransportStorageError';
    this.code = code;
  }
}

function normalizeIdentifier(value: string | null | undefined): string | null {
  const normalized = value == null ? null : normalizeOceanIdentifier(value);
  return normalized || null;
}

function isCompleteIdentity(identity: {
  readonly actualContainerNo: string | null;
  readonly carrierCode: string | null;
  readonly billOfLading: string | null;
}): identity is TransportIdentity {
  return identity.actualContainerNo !== null && identity.carrierCode !== null && identity.billOfLading !== null;
}

function inTransportTransaction<T>(db: PrismaClient | Prisma.TransactionClient, work: (tx: Prisma.TransactionClient) => Promise<T>) {
  return '$transaction' in db ? db.$transaction(work) : work(db);
}

export async function lockTransportContainer(tx: Prisma.TransactionClient, containerId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "ContainerMaster" WHERE "id" = ${containerId} FOR UPDATE`;
  return rows.length !== 0;
}

export async function createTransportVersion(
  db: PrismaClient | Prisma.TransactionClient,
  input: CreateTransportVersionInput,
): Promise<ContainerTransportVersion> {
  return inTransportTransaction(db, async (tx) => {
    if (!await lockTransportContainer(tx, input.containerId)) {
      throw new TransportStorageError('CONTAINER_NOT_FOUND', 'Container does not exist');
    }

    const latest = await tx.containerTransportVersion.aggregate({
      where: { containerId: input.containerId },
      _max: { version: true },
    });
    const actualContainerNo = normalizeIdentifier(input.actualContainerNo);
    const carrierCode = normalizeIdentifier(input.carrierCode);
    const billOfLading = normalizeIdentifier(input.billOfLading);
    const identity = { actualContainerNo, carrierCode, billOfLading };

    return tx.containerTransportVersion.create({
      data: {
        containerId: input.containerId,
        version: (latest._max.version ?? 0) + 1,
        ...identity,
        identitySealedAt: isCompleteIdentity(identity) ? new Date() : null,
      },
    });
  });
}

export async function sealTransportVersionIdentity(
  db: PrismaClient | Prisma.TransactionClient,
  transportVersionId: string,
  identityInput: TransportIdentity,
): Promise<ContainerTransportVersion> {
  const identity = {
    actualContainerNo: normalizeIdentifier(identityInput.actualContainerNo),
    carrierCode: normalizeIdentifier(identityInput.carrierCode),
    billOfLading: normalizeIdentifier(identityInput.billOfLading),
  };
  if (!isCompleteIdentity(identity)) {
    throw new TransportStorageError('TRANSPORT_IDENTITY_INCOMPLETE', 'A complete transport identity is required');
  }

  return inTransportTransaction(db, async (tx) => {
    const current = await tx.containerTransportVersion.findUnique({ where: { id: transportVersionId } });
    if (!current) {
      throw new TransportStorageError('TRANSPORT_VERSION_NOT_FOUND', 'Container transport version does not exist');
    }
    if (current.identitySealedAt) {
      const matches = current.actualContainerNo === identity.actualContainerNo &&
        current.carrierCode === identity.carrierCode && current.billOfLading === identity.billOfLading;
      if (!matches) {
        throw new TransportStorageError('TRANSPORT_IDENTITY_IMMUTABLE', 'Sealed transport identity cannot change');
      }
      return current;
    }

    return tx.containerTransportVersion.update({
      where: { id: transportVersionId },
      data: { ...identity, identitySealedAt: new Date() },
    });
  });
}

export type TransportContainer = Pick<ContainerMaster, 'id' | 'containerNo' | 'blNumber' | 'carrier'>;

export function savedTransportIdentity(container: TransportContainer) {
  return {
    actualContainerNo: normalizeIdentifier(container.containerNo),
    carrierCode: normalizeIdentifier(container.carrier),
    billOfLading: normalizeIdentifier(container.blNumber),
  };
}

export function matchesTransportIdentity(version: ReturnType<typeof savedTransportIdentity>, container: TransportContainer) {
  const current = savedTransportIdentity(container);
  return version.actualContainerNo === current.actualContainerNo && version.carrierCode === current.carrierCode &&
    version.billOfLading === current.billOfLading;
}

export async function readLockedTransportContainer(tx: Prisma.TransactionClient, containerId: string): Promise<TransportContainer> {
  if (!await lockTransportContainer(tx, containerId)) {
    throw new TransportStorageError('CONTAINER_NOT_FOUND', 'Container does not exist');
  }
  return tx.containerMaster.findUniqueOrThrow({
    where: { id: containerId }, select: { id: true, containerNo: true, carrier: true, blNumber: true },
  });
}

/** Called in the business transaction, with the container row locked before reading its identity. */
export async function saveTransportVersion(
  tx: Prisma.TransactionClient,
  container: TransportContainer,
  operation: { source: AutoSubscriptionSource; actorId?: string },
): Promise<ContainerTransportVersion> {
  const identity = savedTransportIdentity(container);
  const latest = await tx.containerTransportVersion.findFirst({
    where: { containerId: container.id }, orderBy: { version: 'desc' },
  });
  let version = latest;
  if (!latest || !matchesTransportIdentity(latest, container)) {
    const existing = isCompleteIdentity(identity) ? await tx.containerTransportVersion.findUnique({
      where: { carrierCode_billOfLading_actualContainerNo: identity },
    }) : null;
    if (existing && existing.containerId !== container.id) {
      throw new TransportStorageError('TRANSPORT_IDENTITY_IMMUTABLE', 'Transport identity belongs to a different container');
    }
    if (existing) {
      version = existing;
    } else if (latest && !latest.identitySealedAt &&
      (['actualContainerNo', 'carrierCode', 'billOfLading'] as const).every(key =>
        latest[key] === null || latest[key] === identity[key])) {
      version = await tx.containerTransportVersion.update({
        where: { id: latest.id }, data: { ...identity, identitySealedAt: isCompleteIdentity(identity) ? new Date() : null },
      });
    } else {
      version = await createTransportVersion(tx, { containerId: container.id, ...identity });
    }
  }
  if (!version) throw new Error('Transport version was not persisted');

  await tx.containerAutoSubscriptionClaim.updateMany({
    where: { transportVersion: { containerId: container.id }, transportVersionId: { not: version.id }, state: 'PENDING' },
    data: { state: 'CANCELLED' },
  });
  if (!operation.actorId || !version.identitySealedAt || !prepareContainerBlSubscription(container, identity.carrierCode)) return version;

  const actor = await tx.user.findFirst({
    where: { id: operation.actorId, deletedAt: null, userRole: { in: ['ADMIN', 'SALES'] } },
    select: { id: true, userRole: true },
  });
  if (actor && !await tx.containerAutoSubscriptionClaim.findFirst({ where: { transportVersionId: version.id }, select: { id: true } })) {
    await createAutoSubscriptionClaim(tx, {
      transportVersionId: version.id, source: operation.source, authorizedById: actor.id, authorizedRole: actor.userRole,
    });
  }
  return version;
}

export async function bindWaybillToTransportVersion(
  tx: Prisma.TransactionClient,
  waybillId: string,
  transportVersionId: string,
): Promise<void> {
  const version = await tx.containerTransportVersion.findUnique({
    where: { id: transportVersionId },
    select: { id: true, containerId: true },
  });
  if (!version) {
    throw new TransportStorageError('TRANSPORT_VERSION_NOT_FOUND', 'Container transport version does not exist');
  }
  await tx.waybill.update({
    where: { id: waybillId },
    data: { containerId: version.containerId, containerTransportVersionId: version.id },
  });
}

export async function createAutoSubscriptionClaim(
  db: Prisma.TransactionClient,
  input: {
    readonly transportVersionId: string;
    readonly source: AutoSubscriptionSource;
    readonly authorizedById: string;
    readonly authorizedRole: UserRoleEnum;
  },
): Promise<ContainerAutoSubscriptionClaim> {
  const authorizedById = input.authorizedById.trim();
  if (!authorizedById || (input.authorizedRole !== 'ADMIN' && input.authorizedRole !== 'SALES')) {
    throw new TransportStorageError('CLAIM_ACTOR_NOT_AUTHORIZED', 'An authorized staff actor is required');
  }

  const version = await db.containerTransportVersion.findUnique({ where: { id: input.transportVersionId } });
  if (!version || !version.identitySealedAt || !version.actualContainerNo || !version.carrierCode || !version.billOfLading) {
    throw new TransportStorageError('CLAIM_IDENTITY_NOT_SEALED', 'A sealed transport identity is required for a claim');
  }

  return db.containerAutoSubscriptionClaim.create({
    data: {
      transportVersionId: version.id,
      carrierCode: version.carrierCode,
      billOfLading: version.billOfLading,
      actualContainerNo: version.actualContainerNo,
      authorizedSource: input.source,
      authorizedById,
      authorizedRole: input.authorizedRole,
    },
  });
}

/** The caller must commit this Read Committed transaction before sending to the provider. */
export async function beginAutoSubscriptionClaim(tx: Prisma.TransactionClient, claimId: string): Promise<boolean> {
  const claim = await tx.containerAutoSubscriptionClaim.findUnique({ where: { id: claimId } });
  if (claim?.state !== 'PENDING') return false;

  await lockOceanSubscriptionScope(tx, claim.carrierCode, claim.billOfLading);
  const overlap = await findOceanBlOverlap(tx, claim.carrierCode, claim.billOfLading, claim.actualContainerNo);
  const confirmed = overlap.subscriptions.find(row => coversContainer(row, claim.actualContainerNo));
  if (!confirmed && (overlap.automatic || overlap.subscriptions.length)) return false;

  const result = await tx.containerAutoSubscriptionClaim.updateMany({
    where: { id: claimId, state: 'PENDING' },
    data: { state: 'SUBMITTING' },
  });
  if (result.count !== 1) return false;
  if (!confirmed) return true;

  // Both legal transitions commit together; reuse never grants a send permit.
  await recordAutoSubscriptionOutcome(tx, claimId, { kind: 'subscribed', subscriptionId: confirmed.id });
  return false;
}

export function coversContainer(row: OceanTrackingSubscription, containerNo: string): boolean {
  if (row.state !== 'ACTIVE' || !row.billId) return false;
  if (row.specified?.trim()) return normalizeOceanIdentifier(row.specified) === containerNo;
  const detail = row.detail;
  return detail !== null && typeof detail === 'object' && !Array.isArray(detail) &&
    Array.isArray(detail.containers) && detail.containers.some(box => box !== null && typeof box === 'object' &&
      !Array.isArray(box) && typeof box.number === 'string' && normalizeOceanIdentifier(box.number) === containerNo);
}

export async function recordAutoSubscriptionOutcome(
  db: Prisma.TransactionClient,
  claimId: string,
  outcome: ClaimOutcome,
): Promise<boolean> {
  const eligibleStates: AutoSubscriptionClaimState[] = outcome.kind === 'subscribed'
    ? ['SUBMITTING', 'UNKNOWN']
    : ['SUBMITTING'];
  if (outcome.kind === 'subscribed' && !outcome.subscriptionId.trim()) {
    throw new TypeError('A confirmed subscription id is required');
  }

  const data: Prisma.ContainerAutoSubscriptionClaimUncheckedUpdateManyInput = outcome.kind === 'subscribed'
    ? { state: 'SUBSCRIBED', subscriptionId: outcome.subscriptionId }
    : { state: outcome.kind === 'unknown' ? 'UNKNOWN' : 'REJECTED' };
  const result = await db.containerAutoSubscriptionClaim.updateMany({
    where: { id: claimId, state: { in: eligibleStates } },
    data,
  });
  return result.count === 1;
}

export function normalizeOceanIdentifier(value: string): string {
  return value.trim().replace(/[a-z]/g, letter => letter.toUpperCase());
}

// Use one lock for every BL scope; BK/CN retain their original exact-identity locks.
export async function lockOceanSubscriptionScopes(
  tx: Prisma.TransactionClient,
  scopes: Iterable<{ carrier: string; type: string; number: string; specifiedContainer?: string }>,
  shipmentKey?: string,
): Promise<void> {
  if ('$transaction' in tx) throw new TypeError('Subscription arbitration requires an interactive transaction');
  const names = Array.from(scopes, ({ carrier, type, number, specifiedContainer }) => {
    const kind = normalizeOceanIdentifier(type);
    const key = [normalizeOceanIdentifier(carrier), kind, normalizeOceanIdentifier(number),
      kind === 'BL' ? '' : normalizeOceanIdentifier(specifiedContainer ?? '')];
    return `ocean-identity:${JSON.stringify(key)}`;
  });
  if (shipmentKey !== undefined) names.push(`ocean-shipment:${shipmentKey}`);
  const locks = new Set(names.map(name => createHash('sha256').update(name).digest().readBigInt64BE()));
  for (const lock of [...locks].sort((a, b) => a < b ? -1 : a > b ? 1 : 0)) {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${lock})`;
  }
}

export async function lockOceanSubscriptionScope(
  tx: Prisma.TransactionClient,
  carrierCode: string,
  billOfLading: string,
): Promise<void> {
  await lockOceanSubscriptionScopes(tx, [{ carrier: carrierCode, type: 'BL', number: billOfLading }]);
}

const whiteSpace = '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
export function foldOceanIdentifier(column: Prisma.Sql) {
  return Prisma.sql`upper(btrim(${column}, ${whiteSpace}) COLLATE "C")`;
}

/** Read after taking the scope lock before making a send decision. Inputs are canonical. */
export async function findOceanBlOverlap(
  tx: Prisma.TransactionClient,
  carrier: string,
  number: string,
  specified?: string,
) {
  // PENDING automatic work is queued, not a send reservation. Only begin() can reserve spend.
  const automatic = await tx.containerAutoSubscriptionClaim.findFirst({
    where: { carrierCode: carrier, billOfLading: number, actualContainerNo: specified,
      state: { in: ['SUBMITTING', 'UNKNOWN', 'SUBSCRIBED'] } },
    select: { id: true },
  });
  const subscriptions = await tx.$queryRaw<OceanTrackingSubscription[]>`SELECT * FROM "OceanTrackingSubscription"
    WHERE ${foldOceanIdentifier(Prisma.sql`"type"`)} = 'BL'
      AND ${foldOceanIdentifier(Prisma.sql`"carrier"`)} = ${carrier}
      AND ${foldOceanIdentifier(Prisma.sql`"number"`)} = ${number}
      AND "state" <> 'REJECTED'
      AND NOT ("state" = 'DUPLICATE' AND ("detail"->'shipmentAlias') IS NOT DISTINCT FROM 'true'::jsonb)
      ${specified === undefined ? Prisma.empty : Prisma.sql`
        AND ${foldOceanIdentifier(Prisma.sql`coalesce("specified", '')`)} IN ('', ${specified})`}
    ORDER BY "createdAt", "id"`;
  return { automatic, subscriptions };
}
