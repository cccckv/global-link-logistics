import { useEffect, useRef, useState } from 'react';
import { oceanTrackingApi, oceanTrackingErrorMessage } from '../../../lib/ocean-tracking-api';
import type { OceanImportResult, OceanImportRow } from '../../../lib/ocean-tracking-api';
import { entriesWithStatus, importBatches, loadImportSession, markImportBatch, recordImportResults, saveImportSession } from './import-session';
import type { ImportEntry } from './import-session';

type Session = { readonly entries: readonly ImportEntry[] | null; readonly error?: string };

function importIdentity({ carrier, type, number, specifiedContainer }: OceanImportRow) {
  const normalize = (value: string) => value.trim().replace(/[a-z]/g, char => char.toUpperCase());
  return JSON.stringify([normalize(carrier), type, normalize(number), type === 'CN' ? '' : normalize(specifiedContainer ?? '')]);
}

function restore(key: string | null): Session {
  if (!key) return { entries: null, error: '当前账号无法保存导入恢复记录。请重新登录。' };
  try {
    return { entries: loadImportSession(key) };
  } catch {
    return { entries: null, error: '无法读取此标签页的导入恢复记录。请先到运单列表核对是否已提交。' };
  }
}

export function useImportSubmission(key: string | null, onSuccess: () => void) {
  const [session, setSession] = useState(() => restore(key));
  const [busy, setBusy] = useState<'submit' | 'results' | null>(null);
  const [message, setMessage] = useState<string>();
  const request = useRef<AbortController>(null);
  const canStart = busy === null && !session.error && !session.entries?.some(
    entry => entry.status === 'checking' || entry.status === 'not_sent',
  );
  const pending = entriesWithStatus(session.entries ?? [], 'pending');
  const pendingIdentities = new Set(pending.map(entry => importIdentity(entry.input)));
  const isPending = (input: OceanImportRow) => pendingIdentities.has(importIdentity(input));

  useEffect(() => () => request.current?.abort(), []);

  function persist(entries: readonly ImportEntry[]) {
    if (!key) return false;
    try {
      saveImportSession(key, entries);
      return true;
    } catch {
      setMessage('无法保存此标签页的恢复记录，已暂停发送。');
      return false;
    }
  }

  function settle(entries: readonly ImportEntry[], workbookNumber: number, results: readonly OceanImportResult[]) {
    const next = recordImportResults(entries, workbookNumber, results);
    const saved = persist(next);
    setSession({ entries: next });
    if (results.some(result => result.status === 'success')) onSuccess();
    return saved ? next : null;
  }

  async function check(entries: readonly ImportEntry[], signal: AbortSignal) {
    const interrupted = entriesWithStatus(entries, 'checking');
    const queries = interrupted.length ? interrupted : entriesWithStatus(entries, 'pending');
    let current = entries;
    for (const batch of importBatches(queries)) {
      try {
        const results = await oceanTrackingApi.importResults(batch.rows, signal);
        if (signal.aborted) return;
        const next = settle(current, batch.workbookNumber, results);
        if (!next) return;
        current = next;
      } catch (error) {
        if (!signal.aborted) setMessage(`查询结果失败，未自动重发。${oceanTrackingErrorMessage(error)}`);
        return;
      }
    }
    setMessage(interrupted.length ? '已查询中断批次的状态。' : undefined);
  }

  async function send(entries: readonly ImportEntry[], signal: AbortSignal) {
    if (entriesWithStatus(entries, 'checking').length) return;
    let current = entries;
    for (const batch of importBatches(entriesWithStatus(entries, 'not_sent'))) {
      const marked = markImportBatch(current, batch);
      if (!persist(marked)) return;
      setSession({ entries: marked });
      let results: readonly OceanImportResult[];
      try {
        results = await oceanTrackingApi.submitImport(batch.rows, signal);
      } catch {
        if (signal.aborted) return;
        setBusy('results');
        setMessage('本批响应未确认，已暂停后续提交。');
        await check(marked, signal);
        return;
      }
      if (signal.aborted) return;
      const next = settle(marked, batch.workbookNumber, results);
      if (!next) return;
      current = next;
      if (results.some(result => result.status === 'not_sent')) {
        setMessage('本批包含未发送行，已暂停后续提交。');
        return;
      }
    }
  }

  function run(kind: 'submit' | 'results', entries: readonly ImportEntry[]) {
    if (request.current || session.error) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(kind);
    setMessage(undefined);
    const action = kind === 'submit' ? send : check;
    void action(entries, controller.signal).finally(() => {
      if (!controller.signal.aborted) {
        request.current = null;
        setBusy(null);
      }
    });
  }

  function start(rows: readonly OceanImportRow[]) {
    if (!canStart || request.current || !rows.length || rows.some(isPending)) return false;
    const previous = session.entries ?? [];
    const workbookNumber = previous.reduce((latest, entry) => Math.max(latest, entry.workbookNumber), 0) + 1;
    const entries: readonly ImportEntry[] = [
      ...previous,
      ...rows.map(input => ({ workbookNumber, status: 'not_sent' as const, input })),
    ];
    if (!persist(entries)) return false;
    setSession({ entries });
    run('submit', entries);
    return true;
  }

  return {
    ...session, busy, message, canStart, isPending, start,
    clearMessage: () => setMessage(undefined),
    continueImport: () => { if (session.entries) run('submit', session.entries); },
    checkResults: () => { if (session.entries) run('results', session.entries); },
  };
}
