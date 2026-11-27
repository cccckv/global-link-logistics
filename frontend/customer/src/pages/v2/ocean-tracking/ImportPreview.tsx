import { useId, useState } from 'react';
import { isOceanTrackingType, oceanTrackingTypes } from '../../../lib/ocean-tracking-api';
import type { OceanCarrier, OceanImportIssue, OceanImportPreviewRow } from '../../../lib/ocean-tracking-api';
import { CarrierPicker } from './CarrierPicker';
import { editImportRow, evaluateImportRow } from './import-preview';
import { buttonClass, fieldClass } from './tracking-ui';

type Checked = ReturnType<typeof evaluateImportRow>;
const pageSize = 20;
const inputClass = `${fieldClass} min-h-11 disabled:bg-slate-50`;

function typeOptions() {
  return Object.entries(oceanTrackingTypes).map(([code, name]) => <option key={code} value={code}>{name}</option>);
}

function PreviewRow({ row, checked, carriers, selected, onSelect, onEdit }: {
  readonly row: OceanImportPreviewRow;
  readonly checked: Checked;
  readonly carriers: readonly OceanCarrier[];
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly onEdit: (row: OceanImportPreviewRow) => void;
}) {
  const id = useId();
  const issuesId = checked.issues.length ? `${id}-issues` : undefined;
  const invalid = (field: OceanImportIssue['field']) => checked.issues.some(issue => issue.field === field && issue.severity === 'error');

  return (
    <li className="space-y-2 py-3" aria-labelledby={`${id}-row`}>
      <div className="grid min-w-0 gap-x-3 gap-y-2 sm:grid-cols-2 xl:grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1.4fr)_minmax(0,1fr)]">
        <label className="flex min-h-11 items-center gap-2 font-semibold sm:col-span-2 xl:col-span-1 xl:self-end">
          <input type="checkbox" checked={selected} onChange={onSelect} className="size-4 accent-indigo-600" />
          <span id={`${id}-row`} className="tabular-nums">第 {row.rowNumber} 行</span>
        </label>
        <label className="block min-w-0 space-y-1 font-medium">
          <span>订阅类型</span>
          <select className={inputClass} required aria-invalid={invalid('type')} aria-describedby={issuesId}
            value={row.type ?? ''} onChange={event => {
              const type = event.target.value;
              onEdit(editImportRow(row, { type: isOceanTrackingType(type) ? type : null }));
            }}>
            <option value="">请选择</option>
            {typeOptions()}
          </select>
        </label>
        <label className="block min-w-0 space-y-1 font-medium">
          <span>订阅号</span>
          <input type="text" className={inputClass} required maxLength={100} aria-invalid={invalid('number')}
            aria-describedby={issuesId} value={row.number}
            onChange={event => onEdit(editImportRow(row, { number: event.target.value }))} />
        </label>
        <CarrierPicker label="船司（必填）" carriers={carriers} disabled={!carriers.length}
          value={row.carrier} onChange={carrier => onEdit(editImportRow(row, { carrier }))}
          invalid={invalid('carrier')} describedBy={issuesId} />
        <label className="block min-w-0 space-y-1 font-medium">
          <span>指定柜号{row.type === 'BL' && row.carrier === 'SINO' ? '（必填）' : ''}</span>
          <input type="text" className={inputClass} disabled={row.type === 'CN' && !invalid('specifiedContainer')}
            required={row.type === 'BL' && row.carrier === 'SINO'} maxLength={100} aria-invalid={invalid('specifiedContainer')}
            aria-describedby={issuesId} value={row.specifiedContainer ?? ''}
            onChange={event => onEdit(editImportRow(row, { specifiedContainer: event.target.value }))} />
        </label>
      </div>
      {row.type === 'CN' && (
        <label className="inline-flex min-h-11 items-center gap-2 text-slate-700">
          <input type="checkbox" checked={row.includeHistory} className="size-4 accent-indigo-600"
            aria-invalid={invalid('includeHistory')} aria-describedby={issuesId}
            onChange={event => onEdit(editImportRow(row, { includeHistory: event.target.checked }))} />
          包含历史数据
        </label>
      )}
      {issuesId && (
        <ul id={issuesId} className="flex flex-wrap gap-x-4 gap-y-1 text-xs [overflow-wrap:anywhere]">
          {checked.issues.map((issue, index) => <li key={`${issue.code}-${index}`}
            className={issue.severity === 'error' ? 'font-medium text-red-700' : 'text-amber-800'}>
            {issue.severity === 'error' ? '需修正：' : '提示：'}{issue.message}
          </li>)}
        </ul>
      )}
    </li>
  );
}

export function ImportPreview({ rows, checked, carriers, onChange }: {
  readonly rows: readonly OceanImportPreviewRow[];
  readonly checked: readonly Checked[];
  readonly carriers: readonly OceanCarrier[];
  readonly onChange: (rows: readonly OceanImportPreviewRow[]) => void;
}) {
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set());
  const [type, setType] = useState('');
  const allSelected = selected.size === rows.length;
  const pageCount = Math.ceil(rows.length / pageSize);
  const start = page * pageSize;

  function selectRow(rowNumber: number) {
    const next = new Set(selected);
    if (next.has(rowNumber)) next.delete(rowNumber);
    else next.add(rowNumber);
    setSelected(next);
  }

  function applyType() {
    if (!isOceanTrackingType(type)) return;
    onChange(rows.map(row => selected.has(row.rowNumber) ? editImportRow(row, { type }) : row));
    setSelected(new Set());
  }

  return (
    <div className="text-sm">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2 rounded-lg bg-slate-50 px-3 py-2">
        <label className="inline-flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={allSelected} className="size-4 accent-indigo-600"
            onChange={event => setSelected(new Set(event.target.checked ? rows.map(row => row.rowNumber) : []))} />
          全选（{selected.size} / {rows.length}）
        </label>
        <label className="flex flex-wrap items-center gap-2 font-medium">
          批量设置订阅类型
          <select className={`${inputClass} w-auto`} value={type} onChange={event => setType(event.target.value)}>
            <option value="">请选择</option>
            {typeOptions()}
          </select>
        </label>
        <button type="button" className={`${buttonClass} min-h-11`} onClick={applyType} disabled={!selected.size || !type}>
          应用到所选行
        </button>
      </div>
      <ul className="divide-y divide-slate-200" aria-label="工作簿预览行">
        {rows.slice(start, start + pageSize).map((row, index) => (
          <PreviewRow key={row.rowNumber} row={row} checked={checked[start + index]} carriers={carriers}
            selected={selected.has(row.rowNumber)} onSelect={() => selectRow(row.rowNumber)}
            onEdit={edited => onChange(rows.map(current => current.rowNumber === edited.rowNumber ? edited : current))} />
        ))}
      </ul>
      {pageCount > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
          <span className="tabular-nums text-slate-600" role="status">预览第 {page + 1} / {pageCount} 页</span>
          <div className="flex gap-2">
            <button type="button" className={`${buttonClass} min-h-11`} disabled={!page} onClick={() => setPage(page - 1)}>上一页</button>
            <button type="button" className={`${buttonClass} min-h-11`} disabled={page + 1 === pageCount} onClick={() => setPage(page + 1)}>下一页</button>
          </div>
        </div>
      )}
    </div>
  );
}
