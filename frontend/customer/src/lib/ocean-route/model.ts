import { buildRouteGeometry } from './geometry';
import type { GeoPoint, MapPoint, RouteGeometry } from './geometry';
import { resolvePort } from './ports';

export type DictionaryRoutePort = { readonly code: string; readonly name: string; readonly coordinates: GeoPoint | null };
export type DictionaryRoutePorts = { readonly origin: DictionaryRoutePort | null; readonly destination: DictionaryRoutePort | null };
type RouteEndpoint = { readonly name: string; readonly coordinates: GeoPoint };

export type OceanRouteContext = {
  readonly id: string;
  readonly number: string;
  readonly originPort?: string | null;
  readonly destinationPort?: string | null;
  readonly status?: string | null;
};

export type OceanRouteInput = {
  readonly routeContext?: OceanRouteContext | null;
  readonly record?: {
    readonly containerId?: string | null;
    readonly routePorts?: DictionaryRoutePorts;
    readonly detail?: {
      readonly containers?: readonly {
        readonly number: string;
        readonly events: readonly { readonly code?: string | null; readonly location?: string | null; readonly time?: string | null }[];
        readonly originPort?: string | null;
        readonly originPortCode?: string | null;
        readonly destinationPort?: string | null;
        readonly destinationPortCode?: string | null;
      }[];
      readonly originPort?: string | null;
      readonly originPortCode?: string | null;
      readonly originPortFallback?: string | null;
      readonly destinationPort?: string | null;
      readonly destinationPortCode?: string | null;
      readonly destinationPortFallback?: string | null;
    } | null;
  } | null;
  readonly selectedContainerNumber?: string | null;
};

export type OceanPhase = 'origin' | 'sailing' | 'arrived' | 'unknown';

export const ROUTE_DISCLAIMER = '航线示意 · 非实时定位 · 非实际航路';
export const ROUTE_EMPTY_MESSAGE = '航线信息待完善';
export const PHASE_LABELS = { origin: '起点', sailing: '运输中', arrived: '到达', unknown: '未知' } as const;
export const PHASE_ICON_DISCLAIMER = '图标仅表示阶段';

export type OceanRouteModel = {
  readonly phase: OceanPhase;
  readonly phasePoint: MapPoint | null;
  readonly geometry: RouteGeometry;
  readonly originLabel: string | null;
  readonly destinationLabel: string | null;
  readonly portWarnings: readonly string[];
} & (
  | { readonly kind: 'empty'; readonly origin: null; readonly destination: null }
  | { readonly kind: 'partial'; readonly origin: RouteEndpoint; readonly destination: null }
  | { readonly kind: 'partial'; readonly origin: null; readonly destination: RouteEndpoint }
  | { readonly kind: 'complete'; readonly origin: RouteEndpoint; readonly destination: RouteEndpoint }
);

function containerNumber(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function subscriptionPorts(record: OceanRouteInput['record']): {
  readonly originCode: string | null;
  readonly originName: string | null;
  readonly originFallback: string | null;
  readonly destinationCode: string | null;
  readonly destinationName: string | null;
  readonly destinationFallback: string | null;
} {
  return {
    originCode: containerNumber(record?.detail?.originPortCode) || null,
    originName: record?.detail?.originPort ?? null,
    originFallback: record?.detail?.originPortFallback ?? null,
    destinationCode: containerNumber(record?.detail?.destinationPortCode) || null,
    destinationName: record?.detail?.destinationPort ?? null,
    destinationFallback: record?.detail?.destinationPortFallback ?? null,
  };
}

function resolvePreferredPort(code: string | null, dictionary: DictionaryRoutePort | null | undefined,
  localFallback: string | null, contextFallback: string | null | undefined): RouteEndpoint | null {
  if (code) return dictionary?.code === code && dictionary.coordinates
    ? { name: dictionary.name, coordinates: dictionary.coordinates } : null;
  for (const candidate of [localFallback, contextFallback]) {
    const resolved = resolvePort(candidate);
    if (resolved.kind === 'verified') return resolved.port;
  }
  return null;
}

export function phaseForStatus(value: unknown): OceanPhase {
  switch (value) {
    case 'LOADING': return 'origin';
    case 'SAILING': return 'sailing';
    case 'ARRIVED':
    case 'CUSTOMS':
    case 'DISPATCHING':
    case 'COMPLETED': return 'arrived';
    default: return 'unknown';
  }
}

export function buildOceanRouteModel({ routeContext, record, selectedContainerNumber }: OceanRouteInput): OceanRouteModel {
  const selected = containerNumber(selectedContainerNumber);
  const context = routeContext && typeof routeContext.id === 'string' && routeContext.id.trim() &&
    routeContext.id === record?.containerId && selected && selected === containerNumber(routeContext.number)
    ? routeContext : null;
  const returned = subscriptionPorts(record);
  const originEntry = record?.routePorts?.origin?.code === returned.originCode ? record?.routePorts?.origin : null;
  const destinationEntry = record?.routePorts?.destination?.code === returned.destinationCode ? record?.routePorts?.destination : null;
  const origin = resolvePreferredPort(returned.originCode, originEntry, returned.originFallback, context?.originPort);
  const destination = resolvePreferredPort(returned.destinationCode, destinationEntry, returned.destinationFallback, context?.destinationPort);
  const originLabel = origin?.name ?? originEntry?.name ?? returned.originName ?? (returned.originCode ? null : context?.originPort) ?? null;
  const destinationLabel = destination?.name ?? destinationEntry?.name ?? returned.destinationName ?? (returned.destinationCode ? null : context?.destinationPort) ?? null;
  const portWarnings = [
    returned.originCode && !origin ? `${originEntry ? '起运港坐标待核实' : '官方起运港代码未核实'}：${returned.originCode}` : null,
    returned.destinationCode && !destination ? `${destinationEntry ? '目的港坐标待核实' : '官方目的港代码未核实'}：${returned.destinationCode}` : null,
  ].filter((value): value is string => !!value);
  const geometry = buildRouteGeometry(origin?.coordinates, destination?.coordinates);

  const phase = phaseForStatus(context?.status);
  const phasePoint = phase === 'sailing' ? geometry.arc?.midpoint ?? null
    : phase === 'unknown' ? null
    : geometry.markers.find(({ endpoint }) => endpoint === (phase === 'origin' ? 'origin' : 'destination'))?.point ?? null;
  const shared = { phase, phasePoint, geometry, originLabel, destinationLabel, portWarnings };
  if (origin && destination) return { ...shared, kind: 'complete', origin, destination };
  if (origin) return { ...shared, kind: 'partial', origin, destination: null };
  if (destination) return { ...shared, kind: 'partial', origin: null, destination };
  return {
    ...shared, kind: 'empty', origin: null, destination: null,
    phase: 'unknown', phasePoint: null,
  };
}
