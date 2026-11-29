import { useCallback, useEffect, useRef, useState } from 'react';
import { buildOceanRouteModel } from '../../../lib/ocean-route';
import { oceanTrackingApi, oceanTrackingErrorMessage, oceanTrackingTypes } from '../../../lib/ocean-tracking-api';
import type { OceanTrackingRecord } from '../../../lib/ocean-tracking-api';
import { OceanRouteCard } from './OceanRouteCard';
import { buttonClass, detailPending, fieldClass, subscriptionStates, useTrackingRead } from './tracking-ui';
import type { ContainerContext } from './tracking-ui';

type TrackingEvent = NonNullable<OceanTrackingRecord['detail']>['containers'][number]['events'][number];

const eventTimes = {
  actual: '实际时间',
  estimated: '预计时间',
  unknown: '时间类型未知',
} as const satisfies Record<TrackingEvent['timeKind'], string>;

const emptyTimeline = {
  PENDING: '订阅确认后可查看货柜动态。',
  ACTIVE: '等待首条货柜动态。',
  REJECTED: '本次订阅未受理，暂无货柜动态。',
  UNKNOWN: '订阅结果待核对，请勿重复发起。',
} as const satisfies Record<OceanTrackingRecord['state'], string>;

export function TrackingDetail({ id, canWrite, preferredContainer, routeContext, onReconciled }: {
  readonly id: string;
  readonly canWrite: boolean;
  readonly preferredContainer?: string;
  readonly routeContext?: Pick<ContainerContext, 'id' | 'number' | 'originPort' | 'destinationPort' | 'status'>;
  readonly onReconciled: () => void;
}) {
  const read = useCallback((signal: AbortSignal) => oceanTrackingApi.detail(id, signal), [id]);
  const [selectedNumber, setSelectedNumber] = useState('');
  const [reconciling, setReconciling] = useState(false);
  const { data: record, pending, error, refresh, replace } = useTrackingRead(read, true, detailPending, reconciling);
  const [reconcileError, setReconcileError] = useState<string>();
  const reconcileRequest = useRef<AbortController | null>(null);

  useEffect(() => () => reconcileRequest.current?.abort(), []);

  async function reconcile() {
    if (!canWrite || !record?.confirmed || pending || reconcileRequest.current) return;
    const controller = new AbortController();
    reconcileRequest.current = controller;
    setReconcileError(undefined);
    setReconciling(true);
    try {
      const updated = await oceanTrackingApi.reconcile(id, controller.signal);
      if (controller.signal.aborted) return;
      replace(updated);
      onReconciled();
    } catch (error: unknown) {
      if (!controller.signal.aborted) setReconcileError(oceanTrackingErrorMessage(error));
    } finally {
      reconcileRequest.current = null;
      if (!controller.signal.aborted) setReconciling(false);
    }
  }

  const containers = (record?.detail?.containers ?? []).filter(item => !preferredContainer || item.number.toUpperCase() === preferredContainer.toUpperCase());
  const preferredNumber = preferredContainer?.toUpperCase() ?? (record?.type === 'CN' ? record.number.toUpperCase() : undefined);
  const container = containers.find(item => item.number === selectedNumber) ??
    containers.find(item => item.number.toUpperCase() === preferredNumber) ?? containers[0];
  const failure = reconcileError ?? error;

  return (
    <section aria-labelledby="ocean-tracking-detail" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="ocean-tracking-detail" className="font-bold">
            {record ? `${oceanTrackingTypes[record.type]} ${record.number}` : '跟踪详情'}
          </h2>
          {record && <p className="mt-1 text-sm text-slate-600">{record.carrier} · {subscriptionStates[record.state]}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} disabled={pending || reconciling} onClick={() => {
            setReconcileError(undefined);
            refresh();
          }}>刷新详情</button>
          {canWrite && record?.confirmed && (
            <button type="button" className={buttonClass} disabled={pending || reconciling} onClick={reconcile}>
              {reconciling ? '正在补查…' : '补查动态'}
            </button>
          )}
        </div>
      </div>
      {pending && !record && <p role="status" className="text-sm text-slate-600">正在读取跟踪详情…</p>}
      {reconciling && <p role="status" className="sr-only">正在补查动态…</p>}
      {failure && <p role="alert" className="text-sm text-red-700">{failure}{record && ' 正在显示上次读取的详情。'}</p>}
      {record && (
        <div className="min-w-0 space-y-4 [container:ocean-detail/inline-size]">
          <p className="text-sm text-slate-600">
            来源更新时间 {record.sourceUpdated
              ? <time dateTime={record.sourceUpdated.replace(' ', 'T')}>{record.sourceUpdated}</time>
              : '未提供'}
          </p>
          <div className="grid items-start gap-4 [@container_ocean-detail_(min-width:48rem)]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <section aria-label="货柜动态" className="min-w-0 space-y-4">
              {container ? (
                <>
                  {!preferredContainer && <label className="block max-w-xs space-y-2 text-sm font-medium">
                    <span>选择货柜</span>
                    <select className={fieldClass} value={container.number} onChange={event => setSelectedNumber(event.target.value)}>
                      {containers.map(item => <option key={item.number} value={item.number}>{item.number}</option>)}
                    </select>
                  </label>}
                  <ContainerTimeline events={container.events} />
                </>
              ) : <p role="status" className="text-sm text-slate-600">{preferredContainer && record.detail?.containers.length ? '暂无本柜动态。' : detailPending(record) ? '详情待同步' : emptyTimeline[record.state]}</p>}
            </section>
            <OceanRouteCard model={buildOceanRouteModel({ routeContext, record, selectedContainerNumber: container?.number })} />
          </div>
        </div>
      )}
    </section>
  );
}

function ContainerTimeline({ events }: { readonly events: readonly TrackingEvent[] }) {
  if (!events.length) return <p className="text-sm text-slate-600">此货柜暂无动态。</p>;
  const sortedEvents = [...events].sort((left, right) => left.time.localeCompare(right.time));
  return (
    <ol aria-label="货柜时间线" className="space-y-4 border-l border-slate-200 pl-4">
      {sortedEvents.map((event, index) => (
        <li key={`${event.id ?? event.code}-${event.time}-${index}`} className="relative space-y-1 before:absolute before:-left-5 before:top-2 before:size-2 before:rounded-full before:bg-indigo-600">
          <p className="text-sm font-semibold text-slate-900">{event.label}</p>
          <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-slate-600">
            <span className="font-medium">{eventTimes[event.timeKind]}</span>
            <time dateTime={event.time.replace(' ', 'T')}>{event.time}</time>
          </p>
          {event.location && <p className="text-sm text-slate-600">{event.location}</p>}
          {(event.vessel || event.voyage) && (
            <p className="text-sm text-slate-600">{[event.vessel, event.voyage].filter(Boolean).join(' / ')}</p>
          )}
        </li>
      ))}
    </ol>
  );
}
