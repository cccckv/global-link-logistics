import { Prisma } from '@prisma/client';
import { OceanTrackingError, type OceanTrackingService } from './service';

type CustomerEvent = { readonly status: string; readonly location: string | null; readonly time: string; readonly timeKind: 'actual' | 'estimated' | 'unknown'; readonly code: string };

// Customer-facing labels are deliberately owned by the official status code,
// rather than by free text from the upstream snapshot.
const CUSTOMER_STATUS_LABELS: Readonly<Record<string, string>> = {
  BKCF: '订舱', STSP: '提空箱', FDLB: '支线装船', FDDP: '支线开航', FDBA: '支线抵港', FDDC: '支线卸船',
  CGGI: '装箱', CLOD: '封箱', ERDP: '铁运发车', ERAR: '铁运到达', FCGI: '重箱返场/入货', CYTC: '集港',
  GITM: '起运港进场', PASS: '海关放行', CUIP: '查验', SUOT: '退关', TMPS: '码头放行', TMCL: '码头取消放行',
  TMUT: '退载', LOBD: '装船', DLPT: '离港/开航', TSBA: '中转抵港', TSDC: '中转卸船', TRDP: '卡车离开',
  TRAR: '卡车抵达', TSLB: '中转装船', TSDP: '中转开航', BDAR: '抵达卸货港', DSCH: '卸货港卸船',
  DGOT: '卸货港码头出场', DCRL: '末段海关放行', IRLB: '进口铁运装箱', IRDP: '进口铁运发车', IRAR: '进口铁运到站',
  IRDS: '进口铁运卸箱', PDAR: '抵达目的地', PDDS: '目的地卸箱', PDRC: '目的地收货', CGRL: '船东放货',
  CTUP: '集装箱拆箱', STCS: '货主提柜/货', RCVE: '还空箱',
};

const normalizeIdentity = (value: string | null | undefined) => value?.trim().replace(/[a-z]/g, letter => letter.toUpperCase()) ?? '';

function validTime(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return false;
  const iso = value.replace(' ', 'T');
  const parsed = new Date(`${iso}Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 19) === iso;
}

function eventsForClaimedBox(detail: Prisma.JsonValue | null, box: string): CustomerEvent[] {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail) || !('containers' in detail) || !Array.isArray(detail.containers)) return [];
  const events: CustomerEvent[] = [];
  for (const candidate of detail.containers) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate) ||
      typeof candidate.number !== 'string' || normalizeIdentity(candidate.number) !== box || !Array.isArray(candidate.events)) continue;
    for (const entry of candidate.events) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const { code, label, time, timeKind } = entry;
      if (typeof code !== 'string' || !code.trim() || typeof label !== 'string' || !label.trim() ||
        !validTime(time) || (timeKind !== 'actual' && timeKind !== 'estimated' && timeKind !== 'unknown')) continue;
      events.push({ code: code.trim().toUpperCase(), status: CUSTOMER_STATUS_LABELS[code.trim().toUpperCase()] ?? '物流更新', location: typeof entry.location === 'string' ? entry.location.trim() || null : null, time, timeKind });
    }
  }
  return events;
}

function latestForClaimedBox(detail: Prisma.JsonValue | null, box: string): CustomerEvent | null {
  const events = eventsForClaimedBox(detail, box).filter(event => event.timeKind !== 'estimated' && event.location);
  if (!detail || typeof detail !== 'object' || Array.isArray(detail) || !('containers' in detail) || !Array.isArray(detail.containers)) return null;
  let latest: CustomerEvent | null = null;
  for (const event of events) {
    if (!latest || (event.timeKind === 'actual' && latest.timeKind === 'unknown') ||
      (event.timeKind === latest.timeKind && event.time > latest.time)) latest = event;
  }
  return latest;
}

function timelineEvents(events: readonly CustomerEvent[]): CustomerEvent[] {
  const selected = new Map<string, CustomerEvent>();
  for (const event of events) {
    const current = selected.get(event.code);
    if (!current || (event.timeKind === 'actual' && current.timeKind !== 'actual') ||
      (event.timeKind === current.timeKind && event.time > current.time)) selected.set(event.code, event);
  }
  return [...selected.values()].sort((left, right) => left.time.localeCompare(right.time) || left.code.localeCompare(right.code));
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
    latest: latest ? { status: latest.status, location: latest.location!, time: latest.time, timeKind: latest.timeKind } : null,
  };
}

export async function lookupCustomerWaybillTimeline(service: OceanTrackingService, userId: string, waybillId: string) {
  const notFound = () => new OceanTrackingError(404, '运单未找到或无权访问');
  if (!userId) throw notFound();
  const user = await service.db.user.findFirst({
    where: { id: userId, userRole: 'USER', deletedAt: null }, select: { shippingMarks: true },
  });
  if (!user?.shippingMarks.length) throw notFound();
  const waybill = await service.db.waybill.findFirst({
    where: { id: waybillId, userMark: { in: user.shippingMarks } },
    select: { orderType: true, status: true, containerId: true,
      containerTransportVersion: { select: { id: true, actualContainerNo: true, carrierCode: true, billOfLading: true, identitySealedAt: true } },
      containerMaster: { select: { id: true, containerNo: true } } },
  });
  if (!waybill) throw notFound();
  const container = waybill.containerMaster;
  if (!container || waybill.status === 'CANCELLED' || (waybill.orderType !== 'SEA_LCL' && waybill.orderType !== 'SEA_FCL')) return null;
  const version = waybill.containerTransportVersion;
  if (!waybill.containerId || !version?.identitySealedAt || !version.actualContainerNo || !version.carrierCode || !version.billOfLading ||
    normalizeIdentity(version.actualContainerNo) !== normalizeIdentity(container.containerNo)) return { events: [] };
  const claim = await service.db.containerAutoSubscriptionClaim.findUnique({
    where: { transportVersionId_carrierCode_billOfLading_actualContainerNo: {
      transportVersionId: version.id, carrierCode: version.carrierCode, billOfLading: version.billOfLading, actualContainerNo: version.actualContainerNo,
    } },
    select: { state: true, carrierCode: true, billOfLading: true, actualContainerNo: true,
      subscription: { select: { type: true, number: true, carrier: true, state: true, billId: true, specified: true, detail: true } } },
  });
  const subscription = claim?.subscription;
  const validClaim = claim?.state === 'SUBSCRIBED' && claim.carrierCode === version.carrierCode && claim.billOfLading === version.billOfLading &&
    normalizeIdentity(claim.actualContainerNo) === normalizeIdentity(container.containerNo) && subscription?.state === 'ACTIVE' && subscription.billId?.trim() &&
    normalizeIdentity(subscription.carrier) === version.carrierCode && normalizeIdentity(subscription.type) === 'BL' &&
    normalizeIdentity(subscription.number) === version.billOfLading && (!subscription.specified || normalizeIdentity(subscription.specified) === normalizeIdentity(container.containerNo));
  if (!validClaim || !subscription) return { events: [] };
  const events = eventsForClaimedBox(subscription.detail, normalizeIdentity(container.containerNo));
  return { events: timelineEvents(events).map(({ status, time, timeKind }) => ({ status, time, timeKind })) };
}
