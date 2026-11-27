import { useCallback } from 'react';
import { CircleMarker, MapContainer, TileLayer } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { oceanTrackingApi } from '../../../lib/ocean-tracking-api';
import type { OceanTrackingRecord } from '../../../lib/ocean-tracking-api';
import { buttonClass, useTrackingRead } from './tracking-ui';

export function TrackingPosition({ record, visible }: {
  readonly record: OceanTrackingRecord;
  readonly visible: boolean;
}) {
  const read = useCallback((signal: AbortSignal) => oceanTrackingApi.position(record.id, signal), [record.id]);
  const position = useTrackingRead(read, visible && record.confirmed);
  if (!visible) return null;
  const point = position.data ? position.data.point : record.position;
  const stale = Boolean(point && (position.error || position.data?.stale || !position.data));

  return (
    <section className="space-y-3" aria-label="船舶位置">
      <p className="text-sm text-slate-600">整票关联船舶的位置。切换货柜时，船位保持一致。</p>
      {record.confirmed ? (
        <button type="button" className={buttonClass} disabled={position.pending} onClick={position.refresh}>刷新船位</button>
      ) : (
        <p className="text-sm text-slate-600">订阅确认后可查询船位。</p>
      )}
      {position.pending && <p role="status" className="text-sm text-slate-600">正在查询船位…</p>}
      {position.error && <p role="alert" className="text-sm text-red-700">{position.error}</p>}
      {stale && <p role="status" className="text-sm font-medium text-amber-800">当前显示上次采集的位置。</p>}
      {point ? (
        <>
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2 [overflow-wrap:anywhere]">
            <div><dt className="text-slate-600">船名</dt><dd className="font-semibold">{point.vessel ?? '未提供'}</dd></div>
            <div><dt className="text-slate-600">采集时间</dt><dd><time dateTime={point.time.replace(' ', 'T')}>{point.time}</time></dd></div>
            <div><dt className="text-slate-600">纬度 / 经度</dt><dd className="font-mono">{point.lat.toFixed(4)}°, {point.lng.toFixed(4)}°</dd></div>
          </dl>
          <div className="relative isolate overflow-hidden rounded-lg border border-slate-200" role="region" aria-label="整票关联船舶最后上报位置地图">
            <MapContainer key={`${point.lat},${point.lng}`} className="h-64 w-full sm:h-80" center={[point.lat, point.lng]} zoom={7} scrollWheelZoom={false}>
              <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
              <CircleMarker center={[point.lat, point.lng]} radius={7} fillOpacity={1} />
            </MapContainer>
          </div>
        </>
      ) : !position.pending && !position.error && record.confirmed ? (
        <p className="text-sm text-slate-600">暂无有效船位坐标。</p>
      ) : null}
    </section>
  );
}
