import { useId } from 'react';
import { Ship } from 'lucide-react';
import {
  LAND_ASSET, LAND_FRAME, PHASE_ICON_DISCLAIMER, PHASE_LABELS, ROUTE_DISCLAIMER, ROUTE_EMPTY_MESSAGE,
} from '../../../lib/ocean-route';
import type { OceanRouteModel } from '../../../lib/ocean-route';

const endpoints = {
  origin: { label: '起运港', color: '#4338ca', dot: 'border-2 border-indigo-700 bg-white' },
  destination: { label: '目的港', color: '#0f766e', dot: 'bg-teal-700' },
} as const;

export function OceanRouteCard({ model }: { readonly model: OceanRouteModel }) {
  const titleId = useId();
  const { geometry, phase, phasePoint } = model;
  const { frame, viewBox, landOffsets, markers, arc } = geometry;
  const unit = frame.width / 360;

  return (
    <section aria-labelledby={titleId} className="w-full min-w-0 max-w-md space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 [@container_ocean-detail_(min-width:48rem)]:max-w-none">
      <div className="space-y-0.5">
        <h3 id={titleId} className="text-sm font-semibold text-slate-900">海运航线</h3>
        <p className="flex items-start gap-1.5 text-xs leading-5 text-slate-700">
          <Ship aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-indigo-700" />
          <span>本柜业务阶段：<strong className="font-semibold text-slate-900">{PHASE_LABELS[phase]}</strong>{phase === 'arrived' && '（仅海运段）'}</span>
        </p>
      </div>
      {model.portWarnings.length > 0 && (
        <div role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs leading-5 text-amber-800">
          {model.portWarnings.map(warning => <p key={warning}>{warning}</p>)}
        </div>
      )}

      <svg aria-hidden="true" viewBox={viewBox} className="block aspect-[2/1] w-full rounded-lg bg-sky-100 ring-1 ring-inset ring-sky-200/70">
        {landOffsets.map(x => (
          <image key={x} href={`${import.meta.env.BASE_URL}${LAND_ASSET}`} x={x} y={LAND_FRAME.y} width={LAND_FRAME.width} height={LAND_FRAME.height} />
        ))}
        {arc && <path d={arc.path} fill="none" stroke="#4338ca" strokeWidth="2" strokeDasharray="5 4" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
        {markers.map(({ endpoint, point, labelAnchor }) => {
          const { label, color } = endpoints[endpoint];
          const fromLeft = point.x < frame.x + frame.width / 2;
          return (
            <g key={endpoint}>
              <line x1={point.x} y1={point.y} x2={labelAnchor.x} y2={labelAnchor.y} stroke={color} strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <text x={labelAnchor.x + (fromLeft ? 3 : -3) * unit} y={labelAnchor.y} fill={color}
                textAnchor={fromLeft ? 'start' : 'end'} dominantBaseline="central" fontSize={15 * unit} fontWeight="700"
                stroke="#f8fafc" strokeWidth="3" paintOrder="stroke" strokeLinejoin="round" vectorEffect="non-scaling-stroke">{label}</text>
            </g>
          );
        })}
        {markers.map(({ endpoint, point }) => (
          <circle key={endpoint} cx={point.x} cy={point.y} r={(endpoint === 'origin' ? 5 : 3.5) * unit}
            fill={endpoint === 'origin' ? 'white' : endpoints.destination.color}
            stroke={endpoint === 'origin' ? endpoints.origin.color : 'white'} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        ))}
        {phasePoint && (
          <g transform={`translate(${phasePoint.x} ${phasePoint.y}) scale(${unit})`}>
            {phase === 'sailing'
              ? <><circle r="11" fill="#4338ca" stroke="white" strokeWidth="1.5" /><Ship x={-7} y={-7} width={14} height={14} color="white" /></>
              : <circle r="9" fill="none" stroke="#4338ca" strokeWidth="1.5" strokeDasharray="2 2" />}
          </g>
        )}
      </svg>

      {model.kind === 'empty' ? (
        <div className="space-y-2">
          <p className="text-sm font-medium text-slate-700">{ROUTE_EMPTY_MESSAGE}</p>
          <dl className="grid grid-cols-2 gap-x-3">
            {(['origin', 'destination'] as const).map(endpoint => (
              <div key={endpoint} className="min-w-0 space-y-0.5">
                <dt className="text-xs leading-5 text-slate-600">{endpoints[endpoint].label}</dt>
                <dd className="text-sm font-medium leading-5 text-slate-900 [overflow-wrap:anywhere]">{model[`${endpoint}Label`] ?? '未提供'}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : (
        <dl className="grid grid-cols-2 gap-x-3">
          {(['origin', 'destination'] as const).map(endpoint => (
            <div key={endpoint} className="min-w-0 space-y-0.5">
              <dt className="flex items-center gap-1.5 text-xs leading-5 text-slate-600">
                <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${endpoints[endpoint].dot}`} />
                {endpoints[endpoint].label}
              </dt>
              <dd className="text-sm font-medium leading-5 text-slate-900 [overflow-wrap:anywhere]">{model[`${endpoint}Label`] ?? '未核实'}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="space-y-0.5 border-t border-slate-200 pt-2 text-xs leading-5 text-slate-600">
        <p className="font-semibold text-slate-700">{ROUTE_DISCLAIMER}</p>
        <p>{PHASE_ICON_DISCLAIMER} · 底图 Natural Earth</p>
        {phase === 'arrived' && <p>到达仅指海运段，不代表订单完成或已还柜。</p>}
      </div>
    </section>
  );
}
