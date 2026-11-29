import { ShipmentType, WaybillStatus, type ContainerMaster, type ContainerStatus, type Prisma, type Waybill } from '@prisma/client';

export class LifecycleError extends Error {
  constructor(readonly code: string, message: string, readonly statusCode: 400 | 403 | 404 | 409 | 422 = 422) {
    super(message);
  }
}

export const waybillStage = {
  DRAFT: 1, INBOUND: 2, LOADED: 3, IN_TRANSIT: 4, CUSTOMS: 4, DISPATCHING: 5, DELIVERED: 6, CANCELLED: 0,
} satisfies Record<WaybillStatus, number>;

export const containerStage = {
  LOADING: 3, SAILING: 4, ARRIVED: 4, CUSTOMS: 4, DISPATCHING: 5, COMPLETED: 6,
} satisfies Record<ContainerStatus, number>;

export const seaOrder = (type: ShipmentType) => type === 'SEA_LCL' || type === 'SEA_FCL';

export function lifecycleStatus(value: unknown): WaybillStatus {
  if (typeof value !== 'string' || !Object.hasOwn(WaybillStatus, value)) {
    throw new LifecycleError('INVALID_LIFECYCLE_STATUS', 'Unknown waybill status', 400);
  }
  for (const status of Object.values(WaybillStatus)) if (status === value) return status;
  throw new LifecycleError('INVALID_LIFECYCLE_STATUS', 'Unknown waybill status', 400);
}

export function transitionDirection(current: WaybillStatus, target: WaybillStatus) {
  if (current === target) return 'same';
  if (current !== 'CANCELLED' && target !== 'CANCELLED') {
    if (target !== 'CUSTOMS' && (waybillStage[target] < waybillStage[current] || (current === 'CUSTOMS' && target === 'IN_TRANSIT'))) return 'backward';
    if (waybillStage[target] === waybillStage[current] + 1 && target !== 'CUSTOMS') return 'forward';
    if (current === 'IN_TRANSIT' && target === 'CUSTOMS') return 'forward';
  }
  throw new LifecycleError('INVALID_LIFECYCLE_TRANSITION', `Cannot move directly from ${current} to ${target}`, 409);
}

type LifecycleWaybill = Pick<Waybill, 'id' | 'orderType' | 'userMark' | 'destinationCountry' | 'expressNo' | 'sailingDate' | 'clearanceDate' | 'signedDate'> & {
  readonly items: readonly Pick<Prisma.WaybillItemGetPayload<object>, 'productName' | 'quantity' | 'payableVolume' | 'unitWeight' | 'totalWeight'>[];
};

function requireData(condition: unknown, code: string, message: string): asserts condition {
  if (!condition) throw new LifecycleError(code, message);
}

export async function validateForward(tx: Prisma.TransactionClient, target: WaybillStatus, input: {
  waybill: LifecycleWaybill;
  container: ContainerMaster | null;
  sharedClearance?: { readonly hasSlip: boolean };
}) {
  const { waybill, container } = input;
  const isSea = seaOrder(waybill.orderType);
  switch (target) {
    case 'INBOUND':
      requireData(waybill.userMark.trim() && waybill.destinationCountry.trim(), 'MISSING_BOOKING_DETAILS', 'Complete the shipping mark and destination');
      return;
    case 'LOADED':
      switch (waybill.orderType) {
        case 'SEA_FCL':
          requireData(container?.containerNo.trim(), 'MISSING_CONTAINER', 'Bind a container with a container number');
          requireData(waybill.items.some(item => item.productName?.trim() && item.quantity > 0 && (Number(item.payableVolume) > 0 || Number(item.totalWeight) > 0 || Number(item.unitWeight) > 0)), 'MISSING_PACKING_LIST', 'Record the actual packing list');
          return;
        case 'SEA_LCL':
          requireData(waybill.items.some(item => Number(item.payableVolume) > 0), 'MISSING_MEASURED_VOLUME', 'Record a positive measured cargo volume');
          requireData(container?.containerNo.trim(), 'MISSING_CONTAINER', 'Bind a container with a container number');
          return;
        case 'AIR':
          requireData(waybill.items.some(item => Number(item.totalWeight) > 0 || Number(item.unitWeight) > 0), 'MISSING_MEASURED_WEIGHT', 'Record a positive measured cargo weight');
          break;
        case 'LAND':
          break;
      }
      requireData(waybill.expressNo?.trim(), 'MISSING_DISPATCH_NUMBER', 'Record the dispatch waybill number');
      return;
    case 'IN_TRANSIT':
    case 'CUSTOMS':
      if (isSea) {
        requireData(container, 'MISSING_CONTAINER', 'Bind a container before departure');
        requireData(container.sailingDate ?? waybill.sailingDate, 'MISSING_SAILING_DATE', 'Record the actual sailing date');
      } else {
        requireData(waybill.expressNo?.trim(), 'MISSING_DISPATCH_NUMBER', 'Record the dispatch waybill number');
        requireData(target !== 'CUSTOMS', 'INVALID_TRANSPORT_STAGE', 'This transport type does not use the sea customs status');
      }
      return;
    case 'DISPATCHING':
      if (!isSea) {
        requireData(waybill.clearanceDate, 'MISSING_OVERSEAS_ARRIVAL', 'Record arrival at the overseas warehouse');
        return;
      }
      requireData(container, 'MISSING_CONTAINER', 'Bind a container before clearance');
      requireData(container.sailingDate ?? waybill.sailingDate, 'MISSING_SAILING_DATE', 'Record the actual sailing date');
      await validateClearance(tx, container, input.sharedClearance);
      return;
    case 'DELIVERED':
      if (isSea) {
        requireData(container, 'MISSING_CONTAINER', 'Bind a container before delivery');
        requireData(container.clearanceDate ?? waybill.clearanceDate, 'MISSING_CLEARANCE_DATE', 'Record the customs release date');
        requireData(container.destArrivedDate, 'MISSING_DESTINATION_DELIVERY', 'Record the destination truck delivery date');
      }
      requireData(waybill.signedDate, 'MISSING_SIGNED_DATE', 'Record the customer signature date');
      return;
    case 'DRAFT':
    case 'CANCELLED':
      throw new LifecycleError('INVALID_LIFECYCLE_TRANSITION', `Cannot advance to ${target}`, 409);
  }
}

export async function validateClearance(tx: Prisma.TransactionClient, container: ContainerMaster, known?: { readonly hasSlip: boolean }) {
  requireData(container.clearanceDate, 'MISSING_CLEARANCE_DATE', 'Record the customs release date');
  requireData(container.driverName?.trim() && container.driverPhone?.trim() && container.truckPlateNo?.trim() && container.destArrivedDate, 'MISSING_DESTINATION_TRUCKING', 'Record driver, phone, truck plate and destination delivery date');
  const proof = known?.hasSlip ?? Boolean(await tx.waybillAttachment.findFirst({
    where: { attachmentType: 'CUSTOMS_SLIP', waybill: { containerId: container.id } }, select: { id: true },
  }));
  requireData(proof, 'MISSING_CUSTOMS_SLIP', 'Upload the customs tax slip');
}
