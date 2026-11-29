import { ContainerStatus, type ContainerMaster, type Prisma, type UserRoleEnum, type WaybillStatus } from '@prisma/client';
import { lockTransportContainer } from '../ocean-tracking/transport-storage';
import { containerStage, LifecycleError, seaOrder, transitionDirection, validateClearance, validateForward, waybillStage } from './lifecycle-policy';

export async function lockLifecycleContainers(tx: Prisma.TransactionClient, ids: readonly (string | null | undefined)[]) {
  const containerIds = [...new Set(ids.filter(id => typeof id === 'string'))].sort();
  for (const id of containerIds) {
    if (!await lockTransportContainer(tx, id)) throw new LifecycleError('CONTAINER_NOT_FOUND', 'Container not found', 404);
  }
}

export async function lockLifecycleWaybill(tx: Prisma.TransactionClient, input: { id: string; targetContainerId?: string | null }) {
  const before = await tx.waybill.findUnique({ where: { id: input.id }, select: { containerId: true } });
  if (!before) throw new LifecycleError('WAYBILL_NOT_FOUND', 'Waybill not found', 404);
  await lockLifecycleContainers(tx, [before.containerId, input.targetContainerId]);
  await tx.$queryRaw`SELECT "id" FROM "Waybill" WHERE "id" = ${input.id} FOR UPDATE`;
  const current = await tx.waybill.findUnique({ where: { id: input.id }, include: { items: true, fees: true } });
  if (!current || current.containerId !== before.containerId) {
    throw new LifecycleError('LIFECYCLE_CONFLICT', 'Waybill changed during the operation, refresh and retry', 409);
  }
  return current;
}

export async function truncateWaybills(tx: Prisma.TransactionClient, input: {
  ids: string[]; target: WaybillStatus; isSea: boolean;
}) {
  const { target, ids, isSea } = input;
  if (!ids.length) return;
  const stage = waybillStage[target];
  const where = { id: { in: ids } };
  const data: Prisma.WaybillUncheckedUpdateManyInput = { status: target, signedDate: null };
  if (stage < 5 && (isSea || stage < 4)) data.clearanceDate = null;
  if (stage < 4) Object.assign(data, { sailingDate: null, eta: null, voyageNumber: null });
  if (stage < 3) Object.assign(data, { loadingDate: null, containerId: null, containerTransportVersionId: null });
  if (stage < 2) {
    Object.assign(data, { inboundDate: null, expressNo: null, totalPayableCbm: null, totalReceivableCbm: null, totalWeightKg: null });
    await tx.waybillItem.updateMany({
      where: { waybillId: { in: ids } },
      data: { length: null, width: null, height: null, payableVolume: null, receivableVolume: null, unitWeight: null, totalWeight: null },
    });
  }
  await tx.waybillAttachment.deleteMany({
    where: { waybillId: { in: ids }, attachmentType: { in: stage < 5 && (isSea || stage < 4) ? ['SIGN_IMAGE', 'CUSTOMS_SLIP'] : ['SIGN_IMAGE'] } },
  });
  await tx.waybill.updateMany({ where, data });
}

export const rollbackContainerTarget = { LOADED: 'LOADING', IN_TRANSIT: 'SAILING', DISPATCHING: 'DISPATCHING' } satisfies Partial<Record<WaybillStatus, ContainerStatus>>;

export function containerWaterfall(target: keyof typeof rollbackContainerTarget): Prisma.ContainerMasterUncheckedUpdateInput {
  const data: Prisma.ContainerMasterUncheckedUpdateInput = { status: rollbackContainerTarget[target] };
  if (target !== 'DISPATCHING') Object.assign(data, {
    clearanceDate: null, driverName: null, driverPhone: null, truckPlateNo: null, truckingDate: null, destArrivedDate: null, totalShippingDays: null,
  });
  if (target === 'LOADED') Object.assign(data, { sailingDate: null, eta: null, vesselVoyage: null });
  return data;
}

export async function rollbackWaybill(tx: Prisma.TransactionClient, input: {
  waybill: Pick<Prisma.WaybillGetPayload<object>, 'id' | 'containerId' | 'orderType'>; target: WaybillStatus; confirmSharedRollback?: boolean;
}) {
  const { waybill, target } = input;
  const ids = [waybill.id];
  if (waybill.containerId && (target === 'LOADED' || target === 'IN_TRANSIT' || target === 'DISPATCHING')) {
    if (waybill.orderType === 'SEA_LCL') {
      if (input.confirmSharedRollback !== true) throw new LifecycleError('SHARED_ROLLBACK_CONFIRMATION_REQUIRED', 'Confirm the shared LCL container rollback', 409);
      const siblings = await tx.waybill.findMany({
        where: { containerId: waybill.containerId, orderType: 'SEA_LCL', id: { not: waybill.id } }, select: { id: true, status: true },
      });
      ids.push(...siblings.filter(sibling => waybillStage[sibling.status] > waybillStage[target] || (sibling.status === 'CUSTOMS' && target === 'IN_TRANSIT')).map(sibling => sibling.id));
    }
    if (seaOrder(waybill.orderType)) await tx.containerMaster.update({ where: { id: waybill.containerId }, data: containerWaterfall(target) });
  }
  await truncateWaybills(tx, { ids, target, isSea: seaOrder(waybill.orderType) });
}

export async function applyContainerTransition(tx: Prisma.TransactionClient, input: {
  current: ContainerMaster; proposed: ContainerMaster; requested: unknown; confirmSharedRollback?: boolean; role?: UserRoleEnum;
}): Promise<Prisma.ContainerMasterUncheckedUpdateInput> {
  const { current, proposed, requested } = input;
  const target = Object.values(ContainerStatus).find(status => status === requested);
  if (!target) throw new LifecycleError('INVALID_LIFECYCLE_STATUS', 'Unknown container status', 400);
  const ordinary = { status: target };
  if (target === current.status) return ordinary;

  const currentStage = containerStage[current.status];
  const nextStage = containerStage[target];
  const members = await tx.waybill.findMany({ where: { containerId: current.id }, include: { items: true } });
  if (nextStage < currentStage || (target === 'SAILING' && (current.status === 'ARRIVED' || current.status === 'CUSTOMS'))) {
    const rollback = target === 'LOADING' ? 'LOADED' : target === 'SAILING' ? 'IN_TRANSIT' : target === 'DISPATCHING' ? 'DISPATCHING' : undefined;
    if (!rollback) throw new LifecycleError('INVALID_LIFECYCLE_TRANSITION', 'Select a canonical container rollback stage', 409);
    if (input.role !== 'ADMIN' && input.role !== 'SALES') {
      throw new LifecycleError('LIFECYCLE_ROLLBACK_FORBIDDEN', 'Only administrators and sales may roll back a container', 403);
    }
    if (members.some(member => member.orderType === 'SEA_LCL') && input.confirmSharedRollback !== true) {
      throw new LifecycleError('SHARED_ROLLBACK_CONFIRMATION_REQUIRED', 'Confirm the shared LCL container rollback', 409);
    }
    const affected = members.filter(member => seaOrder(member.orderType) && (waybillStage[member.status] > waybillStage[rollback] || (member.status === 'CUSTOMS' && rollback === 'IN_TRANSIT')));
    await truncateWaybills(tx, { ids: affected.map(member => member.id), target: rollback, isSea: true });
    return containerWaterfall(rollback);
  }
  if (nextStage > currentStage + 1 || (nextStage === currentStage && (target === 'SAILING' || (current.status === 'CUSTOMS' && target === 'ARRIVED')))) {
    throw new LifecycleError('INVALID_LIFECYCLE_TRANSITION', `Cannot move directly from ${current.status} to ${target}`, 409);
  }
  if (target === 'COMPLETED') {
    if (!members.length || members.some(member => member.status !== 'DELIVERED')) {
      throw new LifecycleError('WAYBILLS_NOT_DELIVERED', 'Every bound waybill must be delivered before completing a container', 409);
    }
    return ordinary;
  }
  if (!proposed.sailingDate) throw new LifecycleError('MISSING_SAILING_DATE', 'Record the actual sailing date');
  if (target === 'DISPATCHING') await validateClearance(tx, proposed);

  const orderTarget = target === 'SAILING' ? 'IN_TRANSIT' : target === 'CUSTOMS' ? 'CUSTOMS' : target === 'DISPATCHING' ? 'DISPATCHING' : undefined;
  if (orderTarget) {
    const orderStage = waybillStage[orderTarget];
    for (const waybill of members) {
      if (!seaOrder(waybill.orderType) || waybillStage[waybill.status] === 0 || waybillStage[waybill.status] > orderStage || waybill.status === orderTarget) continue;
      if (orderTarget === 'IN_TRANSIT' && waybill.status === 'CUSTOMS') continue;
      if (waybillStage[waybill.status] < orderStage - 1 || transitionDirection(waybill.status, orderTarget) !== 'forward') {
        throw new LifecycleError('INVALID_LIFECYCLE_TRANSITION', `Move ${waybill.waybillNo} through the previous lifecycle stage first`, 409);
      }
      await validateForward(tx, orderTarget, { waybill, container: proposed, sharedClearance: orderTarget === 'DISPATCHING' ? { hasSlip: true } : undefined });
      const dates = orderTarget === 'DISPATCHING' ? { clearanceDate: proposed.clearanceDate } : { sailingDate: proposed.sailingDate };
      await tx.waybill.update({ where: { id: waybill.id }, data: { status: orderTarget, ...dates } });
    }
  }
  return ordinary;
}
