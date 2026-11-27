import { FileUp, RefreshCw } from 'lucide-react';
import { entriesWithStatus, entryKey, entryNumber } from './import-session';
import type { ImportEntry } from './import-session';
import { buttonClass, primaryClass } from './tracking-ui';

const labels = {
  success: '已订阅', duplicate: '重复 · 沿用已有订阅', failed: '未受理',
  pending: '已提交 · 待核对', checking: '发送结果未确认', not_sent: '未发送',
} as const satisfies Record<ImportEntry['status'], string>;

export function ImportResults({ entries, busy, message, canStart, onCheck, onContinue, onNewWorkbook }: {
  readonly entries: readonly ImportEntry[];
  readonly busy: 'submit' | 'results' | null;
  readonly message?: string;
  readonly canStart: boolean;
  readonly onCheck: () => void;
  readonly onContinue: () => void;
  readonly onNewWorkbook: () => void;
}) {
  const unsent = entriesWithStatus(entries, 'not_sent').length;
  const checking = entriesWithStatus(entries, 'checking').length;
  const pending = entriesWithStatus(entries, 'pending').length;
  const success = entries.filter(row => row.status === 'success').length;
  const failed = entries.filter(row => row.status === 'failed').length;
  const duplicate = entries.length - unsent - checking - pending - success - failed;
  const progress = entries.length - unsent - checking;
  const paused = busy === null && checking > 0;
  const showWorkbook = entries.some(entry => entry.workbookNumber !== entries[0]?.workbookNumber);

  return (
    <div className="space-y-3 text-sm">
      <div role="status" className="space-y-1 rounded-lg bg-slate-50 px-3 py-2 text-slate-700">
        <p className="font-semibold text-slate-900">{busy === 'submit' ? '正在提交…' : busy === 'results' ? '正在查询发送结果…' : '逐行提交结果'}</p>
        <p className="tabular-nums">已回报 {progress} / {entries.length} 行 · 已订阅 {success} · 重复 {duplicate} · 未受理 {failed} · 待核对 {pending} · 未发送 {unsent}</p>
        {busy === 'submit' && <progress className="block w-full accent-indigo-600" value={progress} max={entries.length} aria-label="批量提交进度" />}
      </div>
      {paused && <p role="alert" className="text-amber-900">上批结果未确认。请先查询发送结果，再继续未发送行。</p>}
      {message && <p role="status" className="text-amber-900">{message}</p>}
      {pending > 0 && <p className="text-amber-900">待核对的行不会重发。若仍未确认，请交管理员核对。</p>}
      <table className="w-full table-fixed text-left" aria-label="逐行提交结果">
        <thead className="border-b border-slate-200 bg-slate-50 text-slate-700">
          <tr>
            <th scope="col" className="w-20 px-2 py-2 sm:w-24">表格行号</th>
            <th scope="col" className="px-2 py-2">结果</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {entries.map(entry => (
            <tr key={entryKey(entry)} className="align-top">
              <th scope="row" className="px-2 py-2 font-medium tabular-nums">
                <span>第 {entryNumber(entry)} 行</span>
                {showWorkbook && <span className="block text-xs font-normal text-slate-600 [overflow-wrap:anywhere]">工作簿 {entry.workbookNumber}</span>}
              </th>
              <td className="px-2 py-2 [overflow-wrap:anywhere]">
                <span className={entry.status === 'success' ? 'font-medium text-emerald-700' :
                  entry.status === 'failed' ? 'font-medium text-red-700' : 'font-medium text-slate-800'}>{labels[entry.status]}</span>
                {entry.message && <span className="block text-slate-600 sm:inline sm:pl-2">{entry.message}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${canStart ? primaryClass : buttonClass} min-h-11`} disabled={!canStart} onClick={onNewWorkbook}>
          <FileUp className="size-4" aria-hidden="true" /> 上传修正工作簿
        </button>
        {(checking > 0 || pending > 0) && <button type="button" className={`${paused ? primaryClass : buttonClass} min-h-11`}
          disabled={busy !== null} onClick={onCheck}>
          <RefreshCw className="size-4" aria-hidden="true" /> 查询发送结果
        </button>}
        {unsent > 0 && <button type="button" className={`${primaryClass} min-h-11`}
          disabled={busy !== null || paused} onClick={onContinue}>继续提交未发送行（{unsent}）</button>}
      </div>
    </div>
  );
}
