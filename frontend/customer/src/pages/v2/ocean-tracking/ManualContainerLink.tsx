import { isAxiosError } from 'axios';
import { useEffect, useRef, useState } from 'react';
import type { OceanTrackingRecord } from '../../../lib/ocean-tracking-api';
import { oceanTrackingErrorMessage } from '../../../lib/ocean-tracking-api';
import { v2Api } from '../../../lib/v2-api';
import { buttonClass, primaryClass } from './tracking-ui';

type Candidate = { readonly id: string; readonly containerNo: string; readonly blNumber: string | null };
type LinkState = { readonly kind: 'idle' | 'checking' | 'done' } |
  { readonly kind: 'ready' | 'saving'; readonly candidate: Candidate } |
  { readonly kind: 'error'; readonly message: string };

function candidateFromResponse(value: unknown): Candidate | null {
  if (!value || typeof value !== 'object' || !('data' in value)) return null;
  const data = value.data;
  if (!data || typeof data !== 'object' || !('id' in data) || typeof data.id !== 'string' ||
      !('containerNo' in data) || typeof data.containerNo !== 'string' ||
      !('blNumber' in data) || (data.blNumber !== null && typeof data.blNumber !== 'string')) return null;
  return { id: data.id, containerNo: data.containerNo, blNumber: data.blNumber };
}

function linkError(error: unknown) {
  if (isAxiosError<unknown>(error)) {
    const data = error.response?.data;
    if (error.response?.status === 409 && data && typeof data === 'object' && 'error' in data && typeof data.error === 'string') {
      return data.error;
    }
  }
  return oceanTrackingErrorMessage(error);
}

function canCheckManualLink(record: OceanTrackingRecord) {
  if (record.containerId !== null || record.state !== 'ACTIVE' || !record.confirmed) return false;
  const explicit = record.type === 'CN' ? record.number : record.specified;
  const numbers = new Set([...(explicit ? [explicit] : []), ...(record.detail?.containers.map(box => box.number) ?? [])]
    .map(number => number.trim().replace(/[a-z]/g, letter => letter.toUpperCase())));
  return numbers.size === 1 && [...numbers].every(number => /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(number));
}

export function ManualContainerLink({ record, onLinked }: { readonly record: OceanTrackingRecord; readonly onLinked: () => void }) {
  return canCheckManualLink(record) ? <LinkAction key={record.id} id={record.id} onLinked={onLinked} /> : null;
}

function LinkAction({ id, onLinked }: { readonly id: string; readonly onLinked: () => void }) {
  const [state, setState] = useState<LinkState>({ kind: 'idle' });
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const path = `/ocean-tracking/subscriptions/${encodeURIComponent(id)}/manual-link`;

  async function check() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setState({ kind: 'checking' });
    try {
      const { data } = await v2Api.get<unknown>(path, { signal: controller.signal, timeout: 10_000 });
      const candidate = candidateFromResponse(data);
      if (!controller.signal.aborted) setState(candidate ? { kind: 'ready', candidate } :
        { kind: 'error', message: '无法读取匹配货柜，请重新核对。' });
    } catch (error) { // Request boundary: show the check failure next to its action.
      if (!controller.signal.aborted) setState({ kind: 'error', message: linkError(error) });
    } finally {
      pending.current = null;
    }
  }

  async function confirm(candidate: Candidate) {
    if (pending.current || state.kind !== 'ready') return;
    const controller = new AbortController();
    pending.current = controller;
    setState({ kind: 'saving', candidate });
    try {
      await v2Api.post(path, { containerId: candidate.id }, { signal: controller.signal, timeout: 10_000 });
    } catch (error) { // A lost response does not prove the write failed; refresh before another confirmation.
      if (!controller.signal.aborted) {
        const uncertain = isAxiosError(error) && (!error.response || error.response.status >= 500);
        setState({ kind: 'error', message: uncertain ? '未能确认绑定结果，正在刷新列表；请核对后再试。' : linkError(error) });
        if (uncertain) onLinked();
      }
      return;
    } finally {
      pending.current = null;
    }
    if (!controller.signal.aborted) {
      setState({ kind: 'done' });
      onLinked();
    }
  }

  if (state.kind === 'done') return <span role="status" className="text-sm text-green-700">已绑定</span>;
  if (state.kind === 'ready' || state.kind === 'saving') {
    const { candidate } = state;
    const saving = state.kind === 'saving';
    return <div className="w-48 space-y-2">
      <p className="break-words text-xs text-slate-700">绑定到货柜 <strong>{candidate.containerNo}</strong><br />
        {candidate.blNumber ? `本地提单：${candidate.blNumber}` : '无本地提单，仅按柜号关联'}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryClass} disabled={saving} onClick={() => void confirm(candidate)}>
          {saving ? '绑定中…' : '确认绑定'}
        </button>
        <button type="button" className={buttonClass} disabled={saving} onClick={() => setState({ kind: 'idle' })}>取消</button>
      </div>
    </div>;
  }
  return <div className="space-y-2">
    {state.kind === 'error' && <p role="alert" className="max-w-48 text-xs text-red-700">{state.message}</p>}
    <button type="button" className={`${buttonClass} whitespace-nowrap`} disabled={state.kind === 'checking'} onClick={() => void check()}>
      {state.kind === 'checking' ? '核对中…' : state.kind === 'error' ? '重新核对' : '核对绑定'}
    </button>
  </div>;
}
