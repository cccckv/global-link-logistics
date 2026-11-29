import { isAxiosError } from 'axios';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { oceanTrackingApi, oceanTrackingErrorMessage } from '../../../lib/ocean-tracking-api';
import type { OceanTrackingRecord } from '../../../lib/ocean-tracking-api';
import { CarrierDirectoryNotice, CarrierPicker } from './CarrierPicker';
import type { CarrierDirectory } from './CarrierPicker';
import { buttonClass, fieldClass, primaryClass } from './tracking-ui';

export function CreateTracking({ directory, onClose, onCreated }: {
  readonly directory: CarrierDirectory;
  readonly onClose: () => void;
  readonly onCreated: (record: OceanTrackingRecord) => void;
}) {
  const [billNumber, setBillNumber] = useState('');
  const [containerNumber, setContainerNumber] = useState('');
  const [chosenCarrier, setChosenCarrier] = useState<string>();
  const [shipmentKey] = useState(() => {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  });
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  const [uncertainKey, setUncertainKey] = useState<string>();
  const request = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const carriers = directory.pending || directory.error ? [] : directory.data ?? [];
  const carrier = carriers.find(option => option.code === chosenCarrier)?.code ?? '';

  useEffect(() => {
    heading.current?.focus();
    return () => request.current?.abort();
  }, []);

  function runRequest(action: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setMessage(undefined);
    void action(controller.signal).finally(() => {
      if (!controller.signal.aborted) {
        request.current = null;
        setPending(false);
      }
    });
  }

  async function findCreated(key: string, signal: AbortSignal) {
    try {
      const records = await oceanTrackingApi.list(key, signal);
      if (signal.aborted) return;
      const created = records.find(record => record.shipmentKey === key);
      if (created) {
        onCreated(created);
        return;
      }
      setMessage('暂未查到该运输任务的记录。请稍后按原标识再次查询。');
    } catch (error) {
      if (!signal.aborted) setMessage(oceanTrackingErrorMessage(error));
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || uncertainKey) return;
    const key = shipmentKey;
    const number = billNumber.trim();
    const box = containerNumber.trim();
    if (!number || !box || !carrier) {
      setMessage('请填写提单号和柜号，并选择船司。');
      return;
    }
    runRequest(async signal => {
      try {
        const created = await oceanTrackingApi.create({
          shipmentKey: key, type: 'BL', number, specifiedContainer: box, carrier,
        }, signal);
        if (!signal.aborted) onCreated(created);
      } catch (error) {
        if (signal.aborted) return;
        const status = isAxiosError(error) ? error.response?.status : undefined;
        if (status === 409) {
          setMessage(isAxiosError(error) && typeof error.response?.data?.error === 'string' ? error.response.data.error : '订阅存在冲突，请核对。');
        } else if (status === 400 || status === 401 || status === 403) {
          setMessage(oceanTrackingErrorMessage(error));
        } else {
          setUncertainKey(key);
          await findCreated(key, signal);
        }
      }
    });
  }

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="create-ocean-tracking">
      <h2 className="font-bold" id="create-ocean-tracking" ref={heading} tabIndex={-1}>新增订阅</h2>
      <CarrierDirectoryNotice directory={directory} />
      <form onSubmit={submit} className="space-y-4">
        <fieldset disabled={pending || Boolean(uncertainKey)} className="grid min-w-0 gap-4 sm:grid-cols-2">
          <label className="block space-y-1 text-sm font-medium">
            <span>提单号（必填）</span>
            <input className={fieldClass} required maxLength={100} value={billNumber} onChange={event => setBillNumber(event.target.value)} />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>柜号（必填）</span>
            <input className={fieldClass} required maxLength={100} value={containerNumber} onChange={event => setContainerNumber(event.target.value)} />
          </label>
          <CarrierPicker label="船司（必填）" value={carrier} carriers={carriers} onChange={setChosenCarrier}
            disabled={pending || Boolean(uncertainKey) || !carriers.length} />
        </fieldset>
        {uncertainKey && <p role="status" className="text-sm text-amber-800">提交结果待核对。请查询原运输任务，避免重复发起订阅。</p>}
        {message && <p role="alert" className="text-sm text-red-700">{message}</p>}
        <div className="flex flex-wrap gap-2">
          {uncertainKey ? (
            <button type="button" className={primaryClass} disabled={pending} onClick={() => runRequest(signal => findCreated(uncertainKey, signal))}>
              {pending ? '正在查询…' : '查询该运输任务'}
            </button>
          ) : (
            <button type="submit" className={primaryClass} disabled={pending || !carrier}>{pending ? '正在提交…' : '提交订阅'}</button>
          )}
          <button type="button" className={buttonClass} disabled={pending} onClick={onClose}>{uncertainKey ? '关闭' : '取消'}</button>
        </div>
      </form>
    </section>
  );
}
