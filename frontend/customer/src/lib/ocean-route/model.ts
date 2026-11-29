import { buildRouteGeometry } from './geometry';
import type { MapPoint, RouteGeometry } from './geometry';
import { resolvePort } from './ports';
import type { VerifiedPort } from './ports';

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
    readonly detail?: {
      readonly containers?: readonly {
        readonly number: string;
        readonly events: readonly { readonly code?: string | null; readonly location?: string | null; readonly time?: string | null }[];
        readonly originPort?: string | null;
        readonly destinationPort?: string | null;
      }[];
      readonly originPort?: string | null;
      readonly destinationPort?: string | null;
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
} & (
  | { readonly kind: 'empty'; readonly origin: null; readonly destination: null }
  | { readonly kind: 'partial'; readonly origin: VerifiedPort; readonly destination: null }
  | { readonly kind: 'partial'; readonly origin: null; readonly destination: VerifiedPort }
  | { readonly kind: 'complete'; readonly origin: VerifiedPort; readonly destination: VerifiedPort }
);

function containerNumber(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function subscriptionPorts(record: OceanRouteInput['record']): {
  readonly origin: string | null;
  readonly destination: string | null;
} {
  return { origin: record?.detail?.originPort ?? null, destination: record?.detail?.destinationPort ?? null };
}

function resolvePreferredPort(primary: string | null, fallback: string | null | undefined) {
  const preferred = resolvePort(primary);
  if (preferred.kind === 'verified') return preferred;
  return resolvePort(fallback);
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
  const start = resolvePreferredPort(returned.origin, context?.originPort);
  const end = resolvePreferredPort(returned.destination, context?.destinationPort);
  const origin = start.kind === 'verified' ? start.port : null;
  const destination = end.kind === 'verified' ? end.port : null;
  const geometry = buildRouteGeometry(origin?.coordinates, destination?.coordinates);

  const phase = phaseForStatus(context?.status);
  const phasePoint = phase === 'sailing' ? geometry.arc?.midpoint ?? null
    : phase === 'unknown' ? null
    : geometry.markers.find(({ endpoint }) => endpoint === (phase === 'origin' ? 'origin' : 'destination'))?.point ?? null;
  const shared = { phase, phasePoint, geometry };
  if (origin && destination) return { ...shared, kind: 'complete', origin, destination };
  if (origin) return { ...shared, kind: 'partial', origin, destination: null };
  if (destination) return { ...shared, kind: 'partial', origin: null, destination };
  return { kind: 'empty', origin: null, destination: null, geometry, phase: 'unknown', phasePoint: null };
}
