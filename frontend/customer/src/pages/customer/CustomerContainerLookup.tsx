import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { v2Api } from '../../lib/v2-api';

type Result = {
  readonly containerNo: string;
  readonly latest: {
    readonly status: string;
    readonly location: string;
    readonly time: string;
    readonly timeKind: 'actual' | 'unknown';
  } | null;
};

type LookupState =
  | { readonly kind: 'idle' | 'loading' | 'error' }
  | { readonly kind: 'done'; readonly rows: readonly Result[] };

const field = 'h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600';

export default function CustomerContainerLookup() {
  const [type, setType] = useState<'BL' | 'CN'>('BL');
  const [number, setNumber] = useState('');
  const [state, setState] = useState<LookupState>({ kind: 'idle' });
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = number.trim();
    if (!value || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setState({ kind: 'loading' });
    try {
      const response = await v2Api.get<{ readonly data: readonly Result[] }>('/ocean-tracking/customer/containers', {
        params: { type, number: value }, signal: controller.signal,
      });
      if (!controller.signal.aborted) setState({ kind: 'done', rows: response.data.data });
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      setState({ kind: 'error' });
      if (!(error instanceof Error)) throw error;
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
      <h1 className="text-2xl font-bold text-slate-900">货柜位置查询</h1>
      <form onSubmit={submit} className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <fieldset disabled={state.kind === 'loading'} className="grid items-end gap-4 sm:grid-cols-[9rem_minmax(0,1fr)_auto]">
          <label className="grid gap-2 text-sm font-medium text-slate-800">
            查询方式
            <select className={field} value={type} onChange={event => {
              setType(event.target.value === 'CN' ? 'CN' : 'BL');
              setNumber('');
              setState({ kind: 'idle' });
            }}>
              <option value="BL">提单号</option>
              <option value="CN">货柜号</option>
            </select>
          </label>
          <label className="grid gap-2 text-sm font-medium text-slate-800">
            {type === 'BL' ? '提单号' : '货柜号'}
            <input className={field} value={number} onChange={event => {
              setNumber(event.target.value);
              setState({ kind: 'idle' });
            }} required maxLength={100} autoComplete="off" spellCheck={false} />
          </label>
          <button type="submit" disabled={!number.trim()} className="h-11 rounded-lg bg-indigo-600 px-5 font-medium text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-60">查询</button>
        </fieldset>
      </form>
      <section aria-label="查询结果" aria-live="polite">
        {state.kind === 'loading' && <p role="status">正在查询货柜位置…</p>}
        {state.kind === 'error' && <p role="alert" className="text-red-700">查询暂不可用，请稍后重试。</p>}
        {state.kind === 'done' && (state.rows.length === 0 ? (
          <p className="text-slate-600">未查到可查看的货柜，请核对单号。</p>
        ) : (
          <ul className="space-y-3">
            {state.rows.map(row => (
              <li key={row.containerNo} className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 [overflow-wrap:anywhere]">
                <h2 className="font-semibold text-slate-900">{row.containerNo}</h2>
                {row.latest ? (
                  <dl className="grid gap-2 text-sm text-slate-700">
                    <div><dt className="inline font-medium">最近记录地点 </dt><dd className="inline">{row.latest.location}</dd></div>
                    <div><dt className="inline font-medium">货柜动态 </dt><dd className="inline">{row.latest.status}</dd></div>
                    <div><dt className="inline font-medium">{row.latest.timeKind === 'actual' ? '实际时间 ' : '记录时间（类型未确认） '}</dt><dd className="inline"><time dateTime={row.latest.time.replace(' ', 'T')}>{row.latest.time}</time></dd></div>
                  </dl>
                ) : <p className="text-sm text-slate-600">暂无货柜位置记录。</p>}
              </li>
            ))}
          </ul>
        ))}
      </section>
    </main>
  );
}
