import { createHmac, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Prisma } from '@prisma/client';
import { CarrierDirectory, parseCarriers } from './carrier-directory';
import type { LocalCarriers } from './local-carriers';
import type { OceanCarrier } from './carrier-directory';

export type { OceanCarrier } from './carrier-directory';

export type SubscriptionInput = {
  readonly localKey: string;
  readonly type: 'BL' | 'BK' | 'CN';
  readonly number: string;
  readonly carrier: string;
  readonly specifiedContainer?: string;
  readonly includeHistory?: boolean;
};

export type BatchSubscriptionResult = { readonly localKey: string } & (
  | { readonly kind: 'success'; readonly billId: string }
  | { readonly kind: 'duplicate'; readonly billId: string | null }
  | { readonly kind: 'rejected'; readonly errorCode: '4101' | '4103' | '4104' | 'invalid_carrier' | 'missing_specified_container' }
  | { readonly kind: 'unknown' }
);

export class OceanProviderError extends Error {
  constructor(readonly kind: 'unavailable' | 'rejected' | 'unknown') {
    super(kind);
  }
}

type Config = {
  readonly companyCode: string;
  readonly secret: string;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
};

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value)) : {};
}

function rows(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function validTime(value: unknown): string | null {
  const raw = text(value);
  if (!raw || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)) return null;
  const time = raw.replace(' ', 'T');
  const parsed = new Date(`${time}Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 19) === time ? raw : null;
}

// A notification without the snapshot fields is only a signal to fetch detail.
// Empty strings and empty arrays are legitimate in a full snapshot.
export function parseOceanPushSnapshot(billId: string, data: Record<string, unknown>) {
  const fields = ['dataUpdateTime', 'vesselName', 'voyage', 'polCd', 'pol', 'podCd', 'pod', 'eta', 'ata', 'etd'];
  const times = ['dataUpdateTime', 'eta', 'ata', 'etd'];
  if (!fields.every(key => typeof data[key] === 'string') ||
      !times.every(key => data[key] === '' || !!validTime(data[key])) || !Array.isArray(data.ctnrInfos) ||
      !data.ctnrInfos.every(raw => {
        const container = record(raw);
        return !!text(container.ctnrNo) && Array.isArray(container.ctnrStatus) &&
          container.ctnrStatus.every(event => !!text(record(event).statusCd) && !!validTime(record(event).eventTime));
      })) return null;
  return normalizeOceanDetail(billId, data);
}

function subscriptionPayload(input: SubscriptionInput) {
  const specified = input.type === 'CN' ? undefined : input.specifiedContainer;
  const sino = input.carrier === 'SINO' && input.type === 'BL';
  if (sino && !specified) return null;
  return {
    localKey: input.localKey, referenceNo: input.number, blType: input.type, carrierCd: input.carrier,
    ...(specified ? {
      ctnrNo: specified,
      extendNo: { ctnrTrackId: 'Y', ...(sino ? { ctnrNo: specified } : {}) },
    } : input.type === 'CN' && input.includeHistory === true ? { extendNo: { includeHistoryId: 'Y' } } : {}),
  };
}

type SubscriptionPayload = NonNullable<ReturnType<typeof subscriptionPayload>>;

function subscriptionResult(localKey: string, code: number, item: Record<string, unknown>): BatchSubscriptionResult {
  const billId = text(item.id);
  if (item.resultTypeCd === 'error') {
    const errorCode = typeof item.error === 'number' ? String(item.error) : text(item.error);
    if (errorCode === '4102') return { localKey, kind: 'duplicate', billId };
    if (errorCode === '4101' || errorCode === '4103' || errorCode === '4104') return { localKey, kind: 'rejected', errorCode };
  }
  if ((code === 200 || code === 300) && item.resultTypeCd === 'success' && billId) return { localKey, kind: 'success', billId };
  return { localKey, kind: 'unknown' };
}

export class OceanTrackingProvider {
  private readonly carriers = new CarrierDirectory(() => this.read('/api/baseCarrier/getYDBaseCarrier', { type: '1' }));
  private cached?: { readonly token: string; readonly expiresAt: number };
  private pendingToken?: Promise<string>;

  constructor(private readonly config: Config, private readonly local?: LocalCarriers) {}

  async refreshCarrierDirectory() {
    await this.local?.refreshIfDue(async () => {
      const reply = await this.read('/api/baseCarrier/getYDBaseCarrier', { type: '1' });
      const rows = reply.code === 200 ? parseCarriers(reply.result) : null;
      if (!rows?.length) throw new OceanProviderError('unavailable');
      return rows;
    });
  }

  private async request(path: string, query: Record<string, string>, body?: unknown) {
    const url = new URL(path, this.config.baseUrl ?? 'https://api.trackingeyes.com');
    url.search = new URLSearchParams(query).toString();
    const response = await fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 12_000),
      ...(body === undefined ? {} : {
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      }),
    });
    if (response.status === 401) return { code: 401, result: undefined };
    if (!response.ok) throw new OceanProviderError('unavailable');
    const raw: unknown = await response.json();
    const data = record(raw);
    return { code: Number(data.code), result: data.result };
  }

  private async issueToken(): Promise<string> {
    const { companyCode, secret } = this.config;
    if (!companyCode || !secret) throw new OceanProviderError('unavailable');
    const timestamp = Date.now();
    const nonce = randomUUID();
    const sign = createHmac('sha256', secret).update(`${companyCode}\n${timestamp}\n${nonce}`).digest('base64');
    const data = await this.request('/api/auth/authorization', {}, { companyCode, timestamp, nonce, sign });
    const token = text(data.result);
    if (data.code !== 200 || !token) throw new OceanProviderError('unavailable');
    this.cached = { token, expiresAt: timestamp + 119 * 60_000 };
    return token;
  }

  private async token(): Promise<string> {
    if (this.cached && this.cached.expiresAt > Date.now()) return this.cached.token;
    this.pendingToken ??= this.issueToken().catch(() => {
      throw new OceanProviderError('unavailable');
    }).finally(() => { this.pendingToken = undefined; });
    return this.pendingToken;
  }

  async listCarriers(): Promise<readonly OceanCarrier[]> {
    const carriers = this.local ? await this.local.list() : await this.carriers.list();
    if (!carriers || (this.local && !carriers.length)) throw new OceanProviderError('unavailable');
    return carriers;
  }

  async subscribeBatch(inputs: readonly SubscriptionInput[]): Promise<readonly BatchSubscriptionResult[]> {
    if (inputs.length < 1 || inputs.length > 30 || inputs.some(({ localKey }) => !localKey.trim()) ||
      new Set(inputs.map(({ localKey }) => localKey)).size !== inputs.length) {
      throw new OceanProviderError('rejected');
    }
    const allowed = new Set((await this.listCarriers()).map(({ code }) => code));
    const payload: SubscriptionPayload[] = [];
    const results = new Map<string, BatchSubscriptionResult>();
    for (const input of inputs) {
      const { localKey } = input;
      const carrier = input.carrier.trim().toUpperCase();
      if (!allowed.has(carrier)) {
        results.set(localKey, { localKey, kind: 'rejected', errorCode: 'invalid_carrier' });
        continue;
      }
      const item = subscriptionPayload({
        ...input, carrier,
        ...(input.specifiedContainer ? { specifiedContainer: input.specifiedContainer.trim() } : {}),
      });
      if (item) payload.push(item);
      else results.set(localKey, { localKey, kind: 'rejected', errorCode: 'missing_specified_container' });
    }
    if (payload.length) {
      const data = await this.writeSubscriptions(payload).catch((error: unknown) => {
        if (error instanceof OceanProviderError && error.kind === 'unknown') return null;
        throw error;
      });
      if (data) {
        const sentKeys = new Set(payload.map(({ localKey }) => localKey));
        for (const raw of rows(data.result)) {
          const item = record(raw);
          const { localKey } = item;
          if (typeof localKey !== 'string' || !sentKeys.has(localKey)) continue;
          const result = subscriptionResult(localKey, data.code, item);
          const prior = results.get(localKey);
          results.set(localKey, prior && !isDeepStrictEqual(prior, result) ? { localKey, kind: 'unknown' } : result);
        }
      }
    }
    return inputs.map(({ localKey }) => results.get(localKey) ?? { localKey, kind: 'unknown' });
  }

  async subscribe(input: SubscriptionInput): Promise<BatchSubscriptionResult> {
    const payload = subscriptionPayload(input);
    if (!payload) throw new OceanProviderError('rejected');
    const data = await this.writeSubscriptions([payload]);
    const entries = rows(data.result);
    const item = record(entries[0]);
    if (entries.length !== 1 || item.localKey !== input.localKey) throw new OceanProviderError('unknown');
    const result = subscriptionResult(input.localKey, data.code, item);
    switch (result.kind) {
      case 'success': return result;
      case 'rejected': throw new OceanProviderError('rejected');
      case 'duplicate':
        if (result.billId) return result;
        throw new OceanProviderError('unknown');
      case 'unknown': throw new OceanProviderError('unknown');
      default:
        result satisfies never;
        throw new OceanProviderError('unknown');
    }
  }

  private async writeSubscriptions(payload: readonly SubscriptionPayload[]) {
    const token = await this.token();
    const data = await this.request('/api/oceanbill/batchOceanBill', { companyCode: this.config.companyCode, token }, payload)
      .catch((error: unknown) => {
        if (error instanceof Error) throw new OceanProviderError('unknown');
        throw error;
      });
    if (data.code === 401) {
      if (this.cached?.token === token) this.cached = undefined;
      throw new OceanProviderError('unavailable');
    }
    return data;
  }

  private async read(path: string, query: Record<string, string>) {
    const token = await this.token();
    const authenticated = { ...query, companyCode: this.config.companyCode, token };
    const data = await this.request(path, authenticated);
    if (data.code !== 401) return data;
    if (this.cached?.token === token) this.cached = undefined;
    return this.request(path, { ...authenticated, token: await this.token() });
  }

  private async lookup(path: string, billId: string): Promise<Record<string, unknown>> {
    try {
      const data = await this.read(path, { billId });
      if (data.code !== 200 || typeof data.result !== 'object' || data.result === null || Array.isArray(data.result)) {
        throw new OceanProviderError('unavailable');
      }
      return record(data.result);
    } catch {
      throw new OceanProviderError('unavailable');
    }
  }

  async detail(billId: string) {
    const data = await this.lookup('/api/oceanbill/oceanBill', billId);
    if (data.id !== billId) throw new OceanProviderError('unavailable');
    return normalizeOceanDetail(billId, data);
  }

  async position(billId: string) {
    const data = await this.lookup('/api/shipPosition/getShipPositionByBlno', billId);
    const vessel = text(data.vslName);
    let latest: { readonly vessel: string | null; readonly lat: number; readonly lng: number; readonly time: string } | null = null;
    for (const raw of rows(data.trajectoryList)) {
      const { latitude: lat, longitude: lng, statusTime } = record(raw);
      const time = validTime(statusTime);
      if (!time || typeof lat !== 'number' || !Number.isFinite(lat) || Math.abs(lat) > 90 ||
        typeof lng !== 'number' || !Number.isFinite(lng) || Math.abs(lng) > 180) continue;
      if (!latest || time > latest.time) latest = { vessel, lat, lng, time };
    }
    return latest
      ? { ...latest, upstream: data as Prisma.InputJsonValue }
      : { vessel, upstream: data as Prisma.InputJsonValue };
  }
}

function normalizeOceanDetail(billId: string, data: Record<string, unknown>) {
  const etd = validTime(data.etd);
  return {
    upstream: data as Prisma.InputJsonValue,
    billId, updated: validTime(data.dataUpdateTime), vessel: text(data.vesselName), voyage: text(data.voyage),
    originPort: text(data.pol), ...(text(data.polCd) ? { originPortCode: text(data.polCd) } : {}),
    destinationPort: text(data.pod), ...(text(data.podCd) ? { destinationPortCode: text(data.podCd) } : {}),
    eta: validTime(data.eta), ata: validTime(data.ata), ...(etd ? { etd } : {}),
    containers: rows(data.ctnrInfos).flatMap((raw) => {
      const container = record(raw);
      const number = text(container.ctnrNo);
      if (!number) return [];
      const events = rows(container.ctnrStatus).flatMap((eventRaw) => {
        const event = record(eventRaw);
        const code = text(event.statusCd);
        const time = validTime(event.eventTime);
        if (!code || !time) return [];
        const timeKind = event.isEstimate === true ? 'estimated' : event.isEstimate === false ? 'actual' : 'unknown';
        return [{ id: text(event.id), code, time, timeKind, updated: validTime(event.dateUpdateTime),
          label: text(event.statusDesc) ?? text(event.statusDescEn) ?? code,
          location: text(event.place), vessel: text(event.vesselName), voyage: text(event.voyage) }];
      });
      return [{ number, events }];
    }),
  };
}
