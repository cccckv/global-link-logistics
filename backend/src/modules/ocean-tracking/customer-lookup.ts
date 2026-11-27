import type { Prisma, PrismaClient } from '@prisma/client';

export type ContainerLookup = {
  readonly type: 'BL' | 'CN';
  readonly number: string;
};

type ContainerLocation = {
  readonly status: string;
  readonly location: string;
  readonly time: string;
  readonly timeKind: 'actual' | 'unknown';
};

function object(value: Prisma.JsonValue | undefined): Prisma.JsonObject | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function latestLocation(detail: Prisma.JsonValue, containerNo: string): ContainerLocation | null {
  const containers = object(detail)?.containers;
  if (!Array.isArray(containers)) return null;
  let latest: ContainerLocation | null = null;
  for (const entry of containers) {
    const container = object(entry);
    if (typeof container?.number !== 'string' || container.number.toUpperCase() !== containerNo.toUpperCase() ||
      !Array.isArray(container.events)) continue;
    for (const item of container.events) {
      const event = object(item);
      if (!event) continue;
      const { label, location, time, timeKind } = event;
      if (typeof label !== 'string' || typeof location !== 'string' || !location.trim() ||
        typeof time !== 'string' || (timeKind !== 'actual' && timeKind !== 'unknown')) continue;
      if (!latest || (timeKind === 'actual' && latest.timeKind === 'unknown') ||
        (timeKind === latest.timeKind && time > latest.time)) {
        latest = { status: label, location, time, timeKind };
      }
    }
  }
  return latest;
}

export async function lookupCustomerContainers(db: PrismaClient, userId: string, input: ContainerLookup) {
  const user = await db.user.findFirst({
    where: { id: userId, userRole: 'USER', deletedAt: null },
    select: { shippingMarks: true },
  });
  if (!user?.shippingMarks.length) return [];

  const match = { equals: input.number.trim(), mode: 'insensitive' } as const;
  const containers = await db.containerMaster.findMany({
    where: {
      ...(input.type === 'BL' ? { blNumber: match } : { containerNo: match }),
      waybills: { some: { userMark: { in: user.shippingMarks }, orderType: { in: ['SEA_LCL', 'SEA_FCL'] }, status: { not: 'CANCELLED' } } },
    },
    select: { id: true, containerNo: true, blNumber: true },
    orderBy: { containerNo: 'asc' },
  });
  if (!containers.length) return [];

  const billNumbers = containers.flatMap(container => container.blNumber ? [container.blNumber] : []);
  const containerIds = containers.map(container => container.id);
  const snapshots = await db.oceanTrackingSubscription.findMany({
    where: {
      state: 'ACTIVE',
      OR: [
        { type: 'BL', number: { in: billNumbers, mode: 'insensitive' } },
        { type: 'CN', containerId: { in: containerIds } },
      ],
    },
    select: { type: true, number: true, containerId: true, detail: true },
  });
  return containers.map(container => {
    let latest: ContainerLocation | null = null;
    for (const snapshot of snapshots) {
      if (snapshot.type === 'CN' && snapshot.containerId !== container.id) continue;
      const expected = snapshot.type === 'BL' ? container.blNumber : container.containerNo;
      if (snapshot.number.toUpperCase() !== expected?.toUpperCase()) continue;
      const event = latestLocation(snapshot.detail, container.containerNo);
      if (event && (!latest || (event.timeKind === 'actual' && latest.timeKind === 'unknown') ||
        (event.timeKind === latest.timeKind && event.time > latest.time))) latest = event;
    }
    return { containerNo: container.containerNo, latest };
  });
}
