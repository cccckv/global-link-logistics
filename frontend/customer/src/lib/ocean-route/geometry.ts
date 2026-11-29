export type GeoPoint = { readonly longitude: number; readonly latitude: number };
export type MapPoint = { readonly x: number; readonly y: number };
export type MapFrame = MapPoint & { readonly width: number; readonly height: number };
export type Endpoint = 'origin' | 'destination';
export type MapMarker = {
  readonly endpoint: Endpoint;
  readonly point: MapPoint;
  readonly labelAnchor: MapPoint;
};
export type RouteArc = {
  readonly path: string;
  readonly midpoint: MapPoint;
};
export type RouteGeometry = {
  readonly frame: MapFrame;
  readonly viewBox: string;
  readonly landOffsets: readonly number[];
  readonly markers: readonly MapMarker[];
  readonly arc: RouteArc | null;
};

export const LAND_ASSET = 'maps/ne-50m-land.svg';
export const LAND_FRAME = { x: 0, y: 0, width: 720, height: 360 } as const;

function isGeoPoint(value: unknown): value is GeoPoint {
  return typeof value === 'object' && value !== null &&
    'longitude' in value && typeof value.longitude === 'number' && Math.abs(value.longitude) <= 180 &&
    'latitude' in value && typeof value.latitude === 'number' && Math.abs(value.latitude) <= 90;
}

export function projectPoint(value: unknown): MapPoint | null {
  if (!isGeoPoint(value)) return null;
  return {
    x: (value.longitude + 180) * LAND_FRAME.width / 360,
    y: (90 - value.latitude) * LAND_FRAME.height / 180,
  };
}

function nearestWorld(point: MapPoint, reference: MapPoint): MapPoint {
  const delta = point.x - reference.x;
  if (Math.abs(delta) <= LAND_FRAME.width / 2) return point;
  return { ...point, x: point.x - Math.sign(delta) * LAND_FRAME.width };
}

function frameFor(a: MapPoint, b: MapPoint): MapFrame {
  const width = Math.min(LAND_FRAME.width, Math.max(28, Math.abs(a.x - b.x) / 0.72, 2 * Math.abs(a.y - b.y) / 0.72));
  const height = width / 2;
  return {
    x: (a.x + b.x - width) / 2,
    y: Math.max(0, Math.min(LAND_FRAME.height - height, (a.y + b.y - height) / 2)),
    width,
    height,
  };
}

function arcBetween(a: MapPoint, b: MapPoint, frame: MapFrame): RouteArc | null {
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  if (distance === 0) return null;
  const control = {
    x: (a.x + b.x) / 2,
    y: Math.max(frame.y, (a.y + b.y) / 2 - Math.min(distance * 0.24, frame.height * 0.23)),
  };
  return {
    path: `M${a.x},${a.y} Q${control.x},${control.y} ${b.x},${b.y}`,
    midpoint: { x: control.x, y: (a.y + 2 * control.y + b.y) / 4 },
  };
}

export function buildRouteGeometry(origin?: unknown, destination?: unknown): RouteGeometry {
  const a = projectPoint(origin);
  const projectedDestination = projectPoint(destination);
  const b = a && projectedDestination ? nearestWorld(projectedDestination, a) : projectedDestination;
  const first = a ?? b;
  const last = b ?? a;
  const polar = [a, b].some((point) => point && (point.y < 10 || point.y > 350));
  const frame = first && last
    ? polar ? { ...LAND_FRAME, x: (first.x + last.x - LAND_FRAME.width) / 2 } : frameFor(first, last)
    : LAND_FRAME;
  const landOffsets: number[] = [];
  for (let offset = Math.floor(frame.x / LAND_FRAME.width) * LAND_FRAME.width;
    offset < frame.x + frame.width; offset += LAND_FRAME.width) landOffsets.push(offset);

  const close = Boolean(a && b && Math.abs(a.x - b.x) < frame.width * 0.18 && Math.abs(a.y - b.y) < frame.height * 0.2);
  const marker = (endpoint: Endpoint, point: MapPoint): MapMarker => {
    const horizontal = point.x < frame.x + frame.width / 2 ? 1 : -1;
    const vertical = close && endpoint === 'destination' ? 1 : -1;
    const margin = frame.height * 0.06;
    return {
      endpoint,
      point,
      labelAnchor: {
        x: point.x + horizontal * frame.width * 0.05,
        y: Math.max(frame.y + margin, Math.min(frame.y + frame.height - margin, point.y + vertical * frame.height * 0.16)),
      },
    };
  };
  return {
    frame,
    viewBox: `${frame.x} ${frame.y} ${frame.width} ${frame.height}`,
    landOffsets,
    markers: [...(a ? [marker('origin', a)] : []), ...(b ? [marker('destination', b)] : [])],
    arc: a && b ? arcBetween(a, b, frame) : null,
  };
}
