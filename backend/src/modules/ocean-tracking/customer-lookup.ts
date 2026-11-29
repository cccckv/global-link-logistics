import { Prisma } from '@prisma/client';
import { OceanTrackingError, type OceanTrackingService } from './service';

type CustomerEvent = { readonly status: string; readonly location: string; readonly time: string; readonly timeKind: 'actual' | 'unknown' };

const normalizeIdentity = (value: string | null | undefined) => value?.trim().replace(/[a-z]/g, letter => letter.toUpperCase()) ?? '';

function latestForClaimedBox(detail: Prisma.JsonValue | null, box: string): CustomerEvent | null {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail) || !('containers' in detail) || !Array.isArray(detail.containers)) return null;
  let latest: CustomerEvent | null = null;
  for (const candidate of detail.containers) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate) ||
      typeof candidate.number !== 'string' || normalizeIdentity(candidate.number) !== box || !Array.isArray(candidate.events)) continue;
    for (const entry of candidate.events) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const { label, location, time, timeKind } = entry;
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

export async function lookupCustomerWaybillContainer(service: OceanTrackingService, userId: string, waybillId: string) {
  const notFound = () => new OceanTrackingError(404, '运单未找到或无权访问');
  if (!userId) throw notFound();
  const user = await service.db.user.findFirst({
    where: { id: userId, userRole: 'USER', deletedAt: null },
    select: { shippingMarks: true },
  });
  if (!user?.shippingMarks.length) throw notFound();

  const waybill = await service.db.waybill.findFirst({
    where: { id: waybillId, userMark: { in: user.shippingMarks } },
    select: { orderType: true, status: true, containerId: true, containerTransportVersion: { select: { id: true, actualContainerNo: true, carrierCode: true, billOfLading: true, identitySealedAt: true } }, containerMaster: { select: { id: true, containerNo: true } } },
  });
  if (!waybill) throw notFound();
  const { containerMaster: container, orderType, status } = waybill;
  if (!container || status === 'CANCELLED' || (orderType !== 'SEA_LCL' && orderType !== 'SEA_FCL')) return null;

  const cabinetNumber = container.containerNo;
  const version = waybill.containerTransportVersion;
  let latest: CustomerEvent | null = null;
  if (waybill.containerId === container.id && version?.identitySealedAt && version.actualContainerNo && version.carrierCode && version.billOfLading &&
    normalizeIdentity(version.actualContainerNo) === normalizeIdentity(cabinetNumber)) {
    const claim = await service.db.containerAutoSubscriptionClaim.findUnique({
      where: { transportVersionId_carrierCode_billOfLading_actualContainerNo: {
        transportVersionId: version.id, carrierCode: version.carrierCode, billOfLading: version.billOfLading, actualContainerNo: version.actualContainerNo,
      } },
      select: { state: true, carrierCode: true, billOfLading: true, actualContainerNo: true, subscription: { select: { type: true, number: true, carrier: true, state: true, billId: true, specified: true, detail: true } } },
    });
    const subscription = claim?.subscription;
    if (claim?.state === 'SUBSCRIBED' && claim.carrierCode === version.carrierCode && claim.billOfLading === version.billOfLading &&
      normalizeIdentity(claim.actualContainerNo) === normalizeIdentity(cabinetNumber) && subscription?.state === 'ACTIVE' && subscription.billId?.trim() &&
      normalizeIdentity(subscription.carrier) === version.carrierCode && normalizeIdentity(subscription.type) === 'BL' &&
      normalizeIdentity(subscription.number) === version.billOfLading &&
      (!subscription.specified || normalizeIdentity(subscription.specified) === normalizeIdentity(cabinetNumber))) {
      latest = latestForClaimedBox(subscription.detail, normalizeIdentity(cabinetNumber));
    }
  }
  return {
    containerNo: cabinetNumber,
    latest: latest ? { status: latest.status, location: latest.location, time: latest.time, timeKind: latest.timeKind } : null,
  };
}
