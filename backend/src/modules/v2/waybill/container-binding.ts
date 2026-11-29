import { ShipmentType, type Prisma } from '@prisma/client';
import { lockTransportContainer } from '../../ocean-tracking/transport-storage';

export type BindingOrder = { readonly id?: string; readonly orderType: ShipmentType };

export class ContainerBindingError extends Error {
  readonly statusCode: number;

  constructor(readonly code: 'CONTAINER_NOT_FOUND' | 'FCL_CONTAINER_OCCUPIED') {
    super(code === 'CONTAINER_NOT_FOUND' ? 'Container does not exist' : '整柜 (FCL) 必须一票一柜，不能与其他运单共柜');
    this.name = 'ContainerBindingError';
    this.statusCode = code === 'CONTAINER_NOT_FOUND' ? 404 : 409;
  }
}

/** In a Read Committed transaction, lock the target before version or binding writes. */
export async function assertContainerBinding(
  tx: Prisma.TransactionClient,
  { containerId, incoming }: { readonly containerId: string; readonly incoming: readonly BindingOrder[] },
): Promise<void> {
  if (!await lockTransportContainer(tx, containerId)) throw new ContainerBindingError('CONTAINER_NOT_FOUND');

  const incomingIds = incoming.flatMap(order => order.id === undefined ? [] : [order.id]);
  const remaining = await tx.waybill.findMany({
    where: { containerId, id: { notIn: incomingIds } },
    select: { orderType: true },
  });
  const orders = [...remaining, ...incoming];
  if (orders.length > 1 && orders.some(order => order.orderType === ShipmentType.SEA_FCL)) {
    throw new ContainerBindingError('FCL_CONTAINER_OCCUPIED');
  }
}


/** Lock containers in sorted order before updating any waybills in a multi-container request. */
export async function assertContainerBindings(
  tx: Prisma.TransactionClient,
  assignments: readonly { readonly containerId: string; readonly incoming: readonly BindingOrder[] }[],
): Promise<void> {
  const containers = new Map<string, BindingOrder[]>();
  for (const assignment of assignments) {
    containers.set(assignment.containerId, [...(containers.get(assignment.containerId) ?? []), ...assignment.incoming]);
  }
  for (const [containerId, incoming] of [...containers.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    await assertContainerBinding(tx, { containerId, incoming });
  }
}
