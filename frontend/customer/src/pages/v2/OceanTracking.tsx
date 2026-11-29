import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, Plus, RefreshCw, Search } from 'lucide-react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { oceanTrackingApi, oceanTrackingTypes } from '../../lib/ocean-tracking-api';
import type { OceanTrackingRecord } from '../../lib/ocean-tracking-api';
import { BatchTrackingImport } from './ocean-tracking/BatchTrackingImport';
import { CreateTracking } from './ocean-tracking/CreateTracking';
import { ManualContainerLink } from './ocean-tracking/ManualContainerLink';
import { trackingAccess } from './ocean-tracking/tracking-access';
import { TrackingDetail } from './ocean-tracking/TrackingDetail';
import { buttonClass, detailPending, fieldClass, primaryClass, subscriptionStates, useTrackingRead } from './ocean-tracking/tracking-ui';
import type { ContainerContext } from './ocean-tracking/tracking-ui';

function hasPendingDetails(data: { readonly rows: readonly OceanTrackingRecord[] }) {
  return data.rows.some(detailPending);
}

export default function OceanTracking() {
  const [params] = useSearchParams();
  const next = new URLSearchParams(params);
  next.set('view', params.has('containerId') && !params.has('subscriptionId') ? 'containers' : 'subscriptions');
  return <Navigate replace to={`/v2/containers?${next}`} />;
}

export function SubscriptionWorkspace({ container = null, unlinked = false, initialPanel = null, initialId = null, onContainerChange }: {
  readonly container?: ContainerContext | null;
  readonly unlinked?: boolean;
  readonly initialPanel?: 'create' | 'import' | null;
  readonly onContainerChange?: () => void;
  readonly initialId?: string | null;
}) {
  const access = trackingAccess();
  const [selectedId, selectRecord] = useState<string | null>(initialId);
  const [number, setNumber] = useState('');
  const [containerNo, setContainerNo] = useState('');
  const [filters, setFilters] = useState({ number: '', containerNo: '', page: 1 });
  const [panel, setPanel] = useState<'create' | 'import' | null>(initialPanel);
  const canWrite = access?.mode === 'write';
  const storageKey = access?.mode === 'write' ? access.storageKey : null;
  const directory = useTrackingRead(oceanTrackingApi.carriers, canWrite && panel !== null);
  const loadRecords = useCallback((signal: AbortSignal) => oceanTrackingApi.orders({
    ...filters, containerId: container?.id, unlinked: unlinked || undefined,
  }, signal), [filters, container?.id, unlinked]);
  const records = useTrackingRead(loadRecords, !panel && (!!container || !selectedId), hasPendingDetails);
  const total = records.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / (records.data?.limit ?? 20)));

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilters({ number: number.trim(), containerNo: containerNo.trim(), page: 1 });
  }

  function resetSearch() {
    setNumber('');
    setContainerNo('');
    setFilters({ number: '', containerNo: '', page: 1 });
  }

  function onCreated(record: OceanTrackingRecord) {
    setPanel(null);
    resetSearch();
    selectRecord(record.id);
    onContainerChange?.();
  }

  function onReconciled() {
    records.refresh();
    onContainerChange?.();
  }

  const activeRecord = records.data?.rows.find(row => row.id === selectedId) ?? records.data?.rows[0];
  return (
    <section className="space-y-4 text-slate-900">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-bold">{container ? '本柜海运动态' : unlinked ? '待关联订阅' : '海运订阅'}</h2>
        {container && canWrite && !panel && records.data?.total === 0 && (
          <button type="button" className={buttonClass} onClick={() => setPanel('create')}>
            <Plus className="size-4" aria-hidden="true" /> 订阅本柜
          </button>
        )}
      </header>

      {panel === 'create' && canWrite ? (
        <CreateTracking container={container} directory={directory} onClose={() => setPanel(null)} onCreated={onCreated} />
      ) : panel === 'import' && canWrite ? (
        <BatchTrackingImport directory={directory} storageKey={storageKey} onClose={() => setPanel(null)} onSuccess={resetSearch} />
      ) : container ? (
        <>
          {records.pending && !records.data && <p role="status">正在读取本柜动态…</p>}
          {records.error && <p role="alert">{records.error} <button className={buttonClass} onClick={records.refresh}>重试</button></p>}
          {records.data && (activeRecord ? <>
            {records.data.rows.length > 1 && <label className="block max-w-sm text-sm">跟踪订阅
              <select className={fieldClass} value={activeRecord.id}
                onChange={event => selectRecord(event.target.value)}>
                {records.data.rows.map(row => <option key={row.id} value={row.id}>{row.number} · {row.carrier}</option>)}
              </select>
            </label>}
            <TrackingDetail key={activeRecord.id} id={activeRecord.id}
              canWrite={canWrite} preferredContainer={container.number} onReconciled={onReconciled}
              routeContext={{ id: container.id, number: container.number, originPort: container.originPort,
                destinationPort: container.destinationPort, status: container.status }} />
          </> : <p className="rounded-lg border border-dashed bg-white p-4 text-sm text-slate-600">本柜暂无关联订阅。</p>)}
        </>
      ) : selectedId ? (
        <>
          <button type="button" className={buttonClass} onClick={() => selectRecord(null)}>
            <ArrowLeft className="size-4" aria-hidden="true" /> 返回订阅列表
          </button>
          <TrackingDetail key={selectedId} id={selectedId} canWrite={canWrite}
            onReconciled={onReconciled} />
        </>
      ) : (
        <section aria-label="海运运单列表" className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <form onSubmit={submitSearch} className="flex flex-wrap items-end gap-3 border-b border-slate-200 p-4">
            <label className="min-w-0 flex-1 basis-48 space-y-1 text-sm font-medium">
              <span>订阅号</span>
              <input type="search" className={fieldClass} maxLength={100} value={number}
                placeholder="提单号、订舱号或柜号" onChange={event => setNumber(event.target.value)} />
            </label>
            <label className="min-w-0 flex-1 basis-40 space-y-1 text-sm font-medium">
              <span>柜号</span>
              <input type="search" className={fieldClass} maxLength={100} value={containerNo}
                onChange={event => setContainerNo(event.target.value)} />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={primaryClass}><Search className="size-4" aria-hidden="true" /> 查询</button>
              <button type="button" className={buttonClass} onClick={resetSearch}>重置</button>
              <button type="button" className={buttonClass} disabled={records.pending} onClick={records.refresh}>
                <RefreshCw className="size-4" aria-hidden="true" /> 刷新
              </button>
            </div>
          </form>
          {records.pending && !records.data && <p role="status" className="px-4 py-3 text-sm text-slate-600">正在读取运单…</p>}
          {records.error && <p role="alert" className="px-4 py-3 text-sm text-red-700">{records.error}{records.data && ' 正在显示上次读取的运单。'}</p>}
          {records.data && <>
            {records.data.rows.length ? <OrderTable rows={records.data.rows} selectRecord={selectRecord} unlinked={unlinked} canWrite={canWrite} onLinked={onReconciled} /> :
              <p className="px-4 py-10 text-center text-sm text-slate-600">{filters.number || filters.containerNo ? '没有符合查询条件的海运运单。' : unlinked ? '暂无待关联订阅。' : '暂无订阅。'}</p>}
            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-sm text-slate-600">
              <span className="tabular-nums">共 {total} 条 · 第 {filters.page} / {pageCount} 页</span>
              <div className="flex gap-2">
                <button type="button" className={buttonClass} disabled={records.pending || filters.page <= 1}
                  onClick={() => setFilters({ ...filters, page: filters.page - 1 })}>上一页</button>
                <button type="button" className={buttonClass} disabled={records.pending || filters.page >= pageCount}
                  onClick={() => setFilters({ ...filters, page: filters.page + 1 })}>下一页</button>
              </div>
            </footer>
          </>}
        </section>
      )}
    </section>
  );
}

function latestActual(record: OceanTrackingRecord) {
  const events = record.detail?.containers.flatMap(container => container.events) ?? [];
  return events.reduce<(typeof events)[number] | undefined>((latest, event) =>
    event.timeKind === 'actual' && (!latest || event.time > latest.time) ? event : latest, undefined);
}

const orderDateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });

function OrderTable({ rows, selectRecord, unlinked, canWrite, onLinked }: {
  readonly rows: readonly OceanTrackingRecord[];
  readonly selectRecord: (id: string) => void;
  readonly unlinked: boolean;
  readonly canWrite: boolean;
  readonly onLinked: () => void;
}) {
  return (
    <div className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-indigo-600" tabIndex={0} role="region" aria-label="运单表格">
      <table className="w-full min-w-[52rem] text-left text-sm">
        <thead className="bg-slate-50 text-slate-700">
          <tr>{['订阅号', '订阅状态', '船司', '货柜', '最近实际动态', '创建时间', '操作'].map(label =>
            <th key={label} scope="col" className="px-4 py-3 font-semibold">{label}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map(record => {
            const latest = latestActual(record);
            const boxes = record.detail?.containers.map(box => box.number) ?? [];
            if (!boxes.length && (record.type === 'CN' || record.specified)) boxes.push(record.specified ?? record.number);
            const creation = record.createdAt ? new Date(record.createdAt) : null;
            return (
              <tr key={record.id} className="align-top hover:bg-slate-50">
                <td className="max-w-52 break-all px-4 py-3">
                  <button type="button" className="block min-h-10 rounded text-left font-semibold text-indigo-700 hover:underline focus-visible:outline-2 focus-visible:outline-indigo-600"
                    onClick={() => selectRecord(record.id)}>{record.number}</button>
                  <span className="text-xs text-slate-600">{oceanTrackingTypes[record.type]}</span>
                </td>
                <td className="whitespace-nowrap px-4 py-3">
                  {subscriptionStates[record.state]}
                  {detailPending(record) && <span className="block text-xs text-slate-600">详情待同步</span>}
                </td>
                <td className="px-4 py-3">{record.carrier}</td>
                <td className="px-4 py-3">{boxes.slice(0, 2).join('、') || '—'}{boxes.length > 2 && ` 等 ${boxes.length} 柜`}</td>
                <td className="max-w-64 px-4 py-3 [overflow-wrap:anywhere]">
                  {latest ? <><span className="font-medium">{latest.label}</span>{latest.location && ` · ${latest.location}`}<span className="block text-xs tabular-nums text-slate-600">{latest.time}</span></> : '—'}
                </td>
                <td className="whitespace-nowrap px-4 py-3 tabular-nums">{creation && Number.isFinite(creation.getTime()) ? orderDateFormat.format(creation) : '—'}</td>
                <td className="px-4 py-3"><div className="flex flex-wrap items-start gap-2">
                  <button type="button" className={buttonClass} onClick={() => selectRecord(record.id)}>详情</button>
                  {unlinked && canWrite && <ManualContainerLink record={record} onLinked={onLinked} />}
                </div></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
