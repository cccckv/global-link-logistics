import { isAxiosError } from 'axios';
import type { DictionaryRoutePort, DictionaryRoutePorts } from './ocean-route/model';
import { v2Api } from './v2-api';

const subscriptions = '/ocean-tracking/subscriptions';
const imports = '/ocean-tracking/import';

export const oceanTrackingTypes = {
  BL: '提单号',
  BK: '订舱号',
  CN: '柜号',
} as const;

export type OceanTrackingType = keyof typeof oceanTrackingTypes;

const transportIdentityFields = ['carrierCode', 'billOfLading', 'actualContainerNo'] as const;
const autoSubscriptionStates = ['NOT_REGISTERED', 'PENDING', 'SUBMITTING', 'UNKNOWN', 'REJECTED', 'CANCELLED', 'DETAIL_PENDING'] as const;

function summaryEvent(value: unknown) {
  if (value === null) return null;
  const event = object(value);
  return { status: requiredText(event.status), time: requiredText(event.time), location: text(event.location) };
}

function autoSubscriptionSummary(value: unknown) {
  if (value === null) return null;
  const summary = object(value);
  if (summary.status === 'MISSING_FIELDS') {
    const missingFields = array(summary.missingFields).map(value => {
      const field = transportIdentityFields.find(field => field === value);
      if (!field) throw new OceanTrackingResponseError();
      return field;
    });
    if (!missingFields.length) throw new OceanTrackingResponseError();
    return { status: summary.status, missingFields } as const;
  }
  if (summary.status === 'READY') return { status: summary.status, latest: summaryEvent(summary.latest) } as const;
  const status = autoSubscriptionStates.find(status => status === summary.status);
  if (!status) throw new OceanTrackingResponseError();
  return { status } as const;
}

export type StaffAutoSubscription = NonNullable<ReturnType<typeof autoSubscriptionSummary>>;

export type OceanCarrier = { readonly code: string; readonly name: string };

type WorkbookField = 'type' | 'number' | 'carrier' | 'specifiedContainer' | 'serviceType' | 'includeHistory';

export type OceanImportIssue = {
  readonly severity: 'error' | 'warning';
  readonly code: string;
  readonly field: WorkbookField | null;
  readonly message: string;
};

export type OceanImportRow = {
  readonly rowNumber: number;
  readonly type: OceanTrackingType;
  readonly number: string;
  readonly carrier: string;
  readonly specifiedContainer?: string;
  readonly includeHistory?: boolean;
};

export type OceanImportPreviewRow = Omit<OceanImportRow, 'type' | 'includeHistory'> & {
  readonly type: OceanTrackingType | null;
  readonly serviceType: 'C' | null;
  readonly includeHistory: boolean;
  readonly issues: readonly OceanImportIssue[];
};

export type OceanImportResult = {
  readonly rowNumber: number;
  readonly status: 'success' | 'duplicate' | 'failed' | 'pending' | 'not_sent';
  readonly message?: string;
  readonly id?: string;
};

export type CreateOceanTracking = {
  readonly shipmentKey: string;
  readonly type: OceanTrackingType;
  readonly number: string;
  readonly carrier: string;
  readonly containerId?: string;
  readonly specifiedContainer?: string;
};

export type CustomerWaybillContainer = {
  readonly containerNo: string;
  readonly latest: {
    readonly status: string;
    readonly location: string;
    readonly time: string;
    readonly timeKind: 'actual' | 'unknown';
  } | null;
};

export type CustomerWaybillTimeline = {
  readonly events: readonly { readonly status: string; readonly time: string; readonly timeKind: 'actual' | 'estimated' | 'unknown' }[];
};

export type OceanTrackingPosition = {
  readonly vessel: string | null;
  readonly lat: number;
  readonly lng: number;
  readonly time: string;
};

type OceanTrackingEvent = {
  readonly id: string | null;
  readonly code: string;
  readonly label: string;
  readonly time: string;
  readonly timeKind: 'actual' | 'estimated' | 'unknown';
  readonly location: string | null;
  readonly vessel: string | null;
  readonly voyage: string | null;
};

type OceanTrackingContainer = {
  readonly number: string;
  readonly events: readonly OceanTrackingEvent[];
};

type OceanTrackingDetail = {
  readonly originPort: string | null;
  readonly originPortCode: string | null;
  readonly originPortFallback: string | null;
  readonly destinationPort: string | null;
  readonly destinationPortCode: string | null;
  readonly destinationPortFallback: string | null;
  readonly vessel: string | null;
  readonly voyage: string | null;
  readonly containers: readonly OceanTrackingContainer[];
};

export type OceanTrackingRecord = {
  readonly id: string;
  readonly shipmentKey: string;
  readonly type: OceanTrackingType;
  readonly number: string;
  readonly carrier: string;
  readonly containerId: string | null;
  readonly state: 'PENDING' | 'ACTIVE' | 'REJECTED' | 'UNKNOWN';
  readonly confirmed: boolean;
  readonly detail: OceanTrackingDetail | null;
  readonly routePorts?: DictionaryRoutePorts;
  readonly sourceUpdated: string | null;
  readonly createdAt: string | null;
  readonly specified: string | null;
  readonly position: OceanTrackingPosition | null;
};

export class OceanTrackingResponseError extends Error {
  readonly name = 'OceanTrackingResponseError';

  constructor() {
    super('海运跟踪响应格式不正确，请重新加载。');
  }
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new OceanTrackingResponseError();
  }
  return { ...value };
}

function array(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) throw new OceanTrackingResponseError();
  return value;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function requiredText(value: unknown): string {
  const parsed = text(value);
  if (parsed === null) throw new OceanTrackingResponseError();
  return parsed;
}

export function isOceanTrackingType(value: unknown): value is OceanTrackingType {
  return value === 'BL' || value === 'BK' || value === 'CN';
}

function rowNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 2) throw new OceanTrackingResponseError();
  return value;
}

function exactString(value: unknown): string {
  if (typeof value !== 'string') throw new OceanTrackingResponseError();
  return value;
}

function importIssue(value: unknown): OceanImportIssue {
  const { severity, code, field, message } = object(value);
  if ((severity !== 'error' && severity !== 'warning') ||
      (field !== null && field !== 'type' && field !== 'number' && field !== 'carrier' &&
       field !== 'specifiedContainer' && field !== 'serviceType' && field !== 'includeHistory')) {
    throw new OceanTrackingResponseError();
  }
  return { severity, code: requiredText(code), field, message: requiredText(message) };
}

function previewRow(value: unknown): OceanImportPreviewRow {
  const row = object(value);
  const { type, serviceType, includeHistory, specifiedContainer } = row;
  if ((type !== null && !isOceanTrackingType(type)) || (serviceType !== null && serviceType !== 'C') ||
      typeof includeHistory !== 'boolean') throw new OceanTrackingResponseError();
  return {
    rowNumber: rowNumber(row.rowNumber), type, serviceType, includeHistory,
    number: exactString(row.number), carrier: exactString(row.carrier),
    specifiedContainer: specifiedContainer === undefined ? undefined : exactString(specifiedContainer),
    issues: array(row.issues).map(importIssue),
  };
}

function importResult(value: unknown): OceanImportResult {
  const { rowNumber: index, status, message, id } = object(value);
  if (status !== 'success' && status !== 'duplicate' && status !== 'failed' && status !== 'pending' && status !== 'not_sent') {
    throw new OceanTrackingResponseError();
  }
  return {
    rowNumber: rowNumber(index), status,
    message: message === undefined ? undefined : exactString(message),
    id: id === undefined ? undefined : exactString(id),
  };
}

function importRows(value: unknown) {
  return array(object(object(value).data).rows);
}

async function postImport(action: 'submit' | 'results', rows: readonly OceanImportRow[], signal: AbortSignal) {
  const { data } = await v2Api.post<unknown>(`${imports}/${action}`, { rows }, { signal });
  const results = importRows(data).map(importResult);
  const expected = new Set(rows.map(row => row.rowNumber));
  for (const result of results) {
    if (!expected.delete(result.rowNumber)) throw new OceanTrackingResponseError();
  }
  if (expected.size) throw new OceanTrackingResponseError();
  return results;
}

function shipPoint(value: unknown): OceanTrackingPosition | null {
  if (value === null) return null;
  const { lat, lng, time, vessel } = object(value);
  if (typeof lat !== 'number' || !Number.isFinite(lat) || Math.abs(lat) > 90 ||
      typeof lng !== 'number' || !Number.isFinite(lng) || Math.abs(lng) > 180 ||
      typeof time !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(time)) return null;
  const timestamp = new Date(`${time.replace(' ', 'T')}Z`);
  if (!Number.isFinite(timestamp.getTime()) || timestamp.toISOString().slice(0, 19) !== time.replace(' ', 'T')) return null;
  return { lat, lng, time, vessel: text(vessel) };
}

function trackingEvent(value: unknown): OceanTrackingEvent {
  const event = object(value);
  const { timeKind } = event;
  return {
    id: text(event.id), code: requiredText(event.code), label: requiredText(event.label),
    time: requiredText(event.time), timeKind: timeKind === 'actual' || timeKind === 'estimated' ? timeKind : 'unknown',
    location: text(event.location), vessel: text(event.vessel), voyage: text(event.voyage),
  };
}

function trackingDetail(value: unknown): OceanTrackingDetail | null {
  if (value === null) return null;
  const detail = object(value);
  return {
    originPort: text(detail.originPort), originPortCode: text(detail.originPortCode),
    originPortFallback: text(detail.originPortFallback),
    destinationPort: text(detail.destinationPort), destinationPortCode: text(detail.destinationPortCode),
    destinationPortFallback: text(detail.destinationPortFallback),
    vessel: text(detail.vessel), voyage: text(detail.voyage),
    containers: array(detail.containers).map(value => {
      const container = object(value);
      return { number: requiredText(container.number), events: array(container.events).map(trackingEvent) };
    }),
  };
}

function routePort(value: unknown): DictionaryRoutePort | null {
  if (value === null || value === undefined) return null;
  const entry = object(value);
  const code = requiredText(entry.code);
  const name = requiredText(entry.name);
  const { latitude, longitude } = entry.coordinates == null ? {} : object(entry.coordinates);
  const coordinates = typeof latitude === 'number' && Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
    typeof longitude === 'number' && Number.isFinite(longitude) && Math.abs(longitude) <= 180
    ? { latitude, longitude } : null;
  return { code, name, coordinates };
}

function trackingRecord(value: unknown): OceanTrackingRecord {
  const record = object(value);
  const { type, state } = record;
  const routePorts = record.routePorts == null ? undefined : object(record.routePorts);
  if (!isOceanTrackingType(type)) throw new OceanTrackingResponseError();
  if (state !== 'PENDING' && state !== 'ACTIVE' && state !== 'REJECTED' && state !== 'UNKNOWN') {
    throw new OceanTrackingResponseError();
  }
  return {
    id: requiredText(record.id), shipmentKey: requiredText(record.shipmentKey),
    type, state, number: requiredText(record.number), carrier: requiredText(record.carrier),
    containerId: text(record.containerId), confirmed: text(record.billId) !== null,
    detail: trackingDetail(record.detail), sourceUpdated: text(record.sourceUpdated), position: shipPoint(record.position),
    ...(routePorts ? { routePorts: { origin: routePort(routePorts.origin), destination: routePort(routePorts.destination) } } : {}),
    createdAt: text(record.createdAt), specified: text(record.specified),
  };
}

export function oceanTrackingErrorMessage(error: unknown): string {
  if (error instanceof OceanTrackingResponseError) return error.message;
  if (isAxiosError(error)) {
    switch (error.response?.status) {
      case 401: return '登录已失效，请重新登录。';
      case 403: return '当前账号没有此操作权限。';
      case 404: return '找不到该跟踪记录。';
      case 503: return '海运数据暂不可用，请稍后重试。';
    }
    if (!error.response) return '网络请求失败，请检查连接后重试。';
  }
  return '请求失败，请稍后重试。';
}

export function oceanImportErrorMessage(error: unknown): string {
  if (isAxiosError<unknown>(error)) {
    const response = error.response;
    if (response?.status === 400 && typeof response.data === 'object' && response.data !== null && 'error' in response.data) {
      const message = text(response.data.error);
      if (message) return message;
    }
    if (response?.status === 413) return '工作簿超过文件大小、工作表或数据行上限。';
  }
  return oceanTrackingErrorMessage(error);
}

export const oceanTrackingApi = {
  async customerWaybillContainer(id: string, signal: AbortSignal): Promise<CustomerWaybillContainer | null> {
    const { data } = await v2Api.get<unknown>(`/ocean-tracking/customer/waybills/${encodeURIComponent(id)}/container`, { signal });
    const value = object(data).data;
    if (value === null) return null;
    const { containerNo, latest } = object(value);
    if (latest === null) return { containerNo: requiredText(containerNo), latest: null };
    const { status, location, time, timeKind } = object(latest);
    if (timeKind !== 'actual' && timeKind !== 'unknown') throw new OceanTrackingResponseError();
    return { containerNo: requiredText(containerNo), latest: {
      status: requiredText(status), location: requiredText(location), time: requiredText(time), timeKind,
    } };
  },
  async customerWaybillTimeline(id: string, signal: AbortSignal): Promise<CustomerWaybillTimeline | null> {
    const { data } = await v2Api.get<unknown>(`/ocean-tracking/customer/waybills/${encodeURIComponent(id)}/timeline`, { signal });
    const value = object(data).data;
    if (value === null) return null;
    const events = array(object(value).events).map(entry => {
      const { status, time, timeKind } = object(entry);
      if (timeKind !== 'actual' && timeKind !== 'estimated' && timeKind !== 'unknown') throw new OceanTrackingResponseError();
      return { status: requiredText(status), time: requiredText(time), timeKind: timeKind as 'actual' | 'estimated' | 'unknown' };
    });
    return { events };
  },
  async carriers(signal: AbortSignal): Promise<readonly OceanCarrier[]> {
    const { data } = await v2Api.get<unknown>('/ocean-tracking/carriers', { signal });
    const carriers = new Map<string, OceanCarrier>();
    for (const entry of array(object(data).data)) {
      const { code, name } = object(entry);
      const normalized = requiredText(code).toUpperCase();
      if (normalized !== 'AUTO') carriers.set(normalized, { code: normalized, name: requiredText(name) });
    }
    return [...carriers.values()];
  },
  async importTemplate(signal: AbortSignal) {
    const { data } = await v2Api.get<Blob>(`${imports}/template`, { responseType: 'blob', signal });
    if (!(data instanceof Blob) || !data.size) throw new OceanTrackingResponseError();
    return data;
  },
  async importPreview(file: File, signal: AbortSignal): Promise<readonly OceanImportPreviewRow[]> {
    const form = new FormData();
    form.append('file', file);
    const { data } = await v2Api.post<unknown>(`${imports}/preview`, form, {
      headers: { 'Content-Type': 'multipart/form-data' }, signal,
    });
    const rows = importRows(data).map(previewRow);
    if (rows.length > 150 || new Set(rows.map(row => row.rowNumber)).size !== rows.length) {
      throw new OceanTrackingResponseError();
    }
    return rows;
  },
  submitImport: (rows: readonly OceanImportRow[], signal: AbortSignal) => postImport('submit', rows, signal),
  importResults: (rows: readonly OceanImportRow[], signal: AbortSignal) => postImport('results', rows, signal),
  async containerSummaries(containerIds: string[], signal: AbortSignal) {
    const { data } = await v2Api.post<unknown>('/ocean-tracking/containers/summary', { containerIds }, { signal });
    return new Map(array(object(data).data).map(value => {
      const row = object(value);
      if (typeof row.hasSubscription !== 'boolean') throw new OceanTrackingResponseError();
      return [requiredText(row.containerId), {
        hasSubscription: row.hasSubscription,
        latest: summaryEvent(row.latest),
        autoSubscription: autoSubscriptionSummary(row.autoSubscription),
      }] as const;
    }));
  },
  async orders(filters: { readonly number: string; readonly containerNo: string; readonly page: number; readonly unlinked?: boolean; readonly containerId?: string }, signal: AbortSignal) {
    const { data } = await v2Api.get<unknown>('/ocean-tracking/orders', { params: filters, signal });
    const result = object(object(data).data);
    if (typeof result.total !== 'number' || typeof result.limit !== 'number' || result.limit < 1) {
      throw new OceanTrackingResponseError();
    }
    return { rows: array(result.rows).map(trackingRecord), total: result.total, limit: result.limit };
  },
  async list(search: string, signal: AbortSignal): Promise<readonly OceanTrackingRecord[]> {
    const { data } = await v2Api.get<unknown>(subscriptions, { params: search ? { search } : undefined, signal });
    return array(object(data).data).map(trackingRecord);
  },
  async create(input: CreateOceanTracking, signal: AbortSignal): Promise<OceanTrackingRecord> {
    const { data } = await v2Api.post<unknown>(subscriptions, input, { signal });
    return trackingRecord(object(data).data);
  },
  async billCandidates(id: string, signal: AbortSignal) {
    const { data } = await v2Api.get<{data: { id: string; number: string; carrier: string; bound: boolean }[]}>(`/ocean-tracking/containers/${encodeURIComponent(id)}/bill-candidates`, { signal });
    return data.data;
  },
  async bindCandidate(id: string, subscriptionId: string) {
    await v2Api.post(`/ocean-tracking/containers/${encodeURIComponent(id)}/bill-candidates/${encodeURIComponent(subscriptionId)}/bind`);
  },
  async detail(id: string, signal: AbortSignal): Promise<OceanTrackingRecord> {
    const { data } = await v2Api.get<unknown>(`${subscriptions}/${encodeURIComponent(id)}`, { signal });
    return trackingRecord(object(data).data);
  },
  async reconcile(id: string, signal: AbortSignal): Promise<OceanTrackingRecord> {
    const { data } = await v2Api.post<unknown>(`${subscriptions}/${encodeURIComponent(id)}/reconcile`, {}, { signal });
    return trackingRecord(object(data).data);
  },
  async position(id: string, signal: AbortSignal) {
    const { data } = await v2Api.get<unknown>(`${subscriptions}/${encodeURIComponent(id)}/position`, { signal });
    const response = object(data);
    return { point: shipPoint(response.data), stale: response.stale === true };
  },
};
