import { isAxiosError } from 'axios';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { oceanTrackingApi, oceanTrackingErrorMessage, oceanTrackingTypes } from '../../../lib/ocean-tracking-api';
import type { OceanTrackingRecord, OceanTrackingType } from '../../../lib/ocean-tracking-api';
import { CarrierDirectoryNotice, CarrierPicker } from './CarrierPicker';
import type { CarrierDirectory } from './CarrierPicker';
import { buttonClass, fieldClass, primaryClass } from './tracking-ui';
import type { ContainerContext } from './tracking-ui';

const carrierCodePattern = '[A-Za-z0-9][A-Za-z0-9._-]*';
const carrierCode = new RegExp(`^${carrierCodePattern}$`);

function prefillCarrier(value: string) {
  if (carrierCode.test(value)) return value.toUpperCase();
  return value.match(new RegExp(`[（(](${carrierCodePattern})[）)]\\s*$`))?.[1]?.toUpperCase() ?? '';
}

export function CreateTracking({ container, directory, onClose, onCreated }: {
  readonly container: ContainerContext | null;
  readonly directory: CarrierDirectory;
  readonly onClose: () => void;
  readonly onCreated: (record: OceanTrackingRecord) => void;
}) {
  const [type, setType] = useState<OceanTrackingType>(container && !container.blNumber ? 'CN' : 'BL');
  const [numbers, setNumbers] = useState<Readonly<Record<OceanTrackingType, string>>>(() => ({
    BL: container?.blNumber ?? '', BK: '', CN: container?.number ?? '',
  }));
  const [chosenCarrier, setChosenCarrier] = useState<string>();
  const [shipmentKey] = useState(() => {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  });
  const [specified, setSpecified] = useState<string>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  const [uncertainKey, setUncertainKey] = useState<string>();
  const request = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const carriers = directory.pending || directory.error ? [] : directory.data ?? [];
  const candidate = chosenCarrier ?? prefillCarrier(container?.carrier ?? '');
  const carrier = carriers.find(option => option.code === candidate)?.code ?? '';
  const requiresSpecified = type === 'BL' && carrier === 'SINO';
  const specifiedNumber = specified ?? (requiresSpecified ? container?.number : undefined) ?? '';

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
    const number = numbers[type].trim();
    const box = specifiedNumber.trim();
    if (!number || !carrier || (requiresSpecified && !box)) {
      setMessage('请填写有效的订阅号、船司代码及必填柜号。');
      return;
    }
    runRequest(async signal => {
      try {
        const created = await oceanTrackingApi.create({
          shipmentKey: key, type, number, carrier,
          ...(container ? { containerId: container.id } : {}),
          ...(type !== 'CN' && box ? { specifiedContainer: box } : {}),
        }, signal);
        if (!signal.aborted) onCreated(created);
      } catch (error) {
        if (signal.aborted) return;
        const status = isAxiosError(error) ? error.response?.status : undefined;
        if (status === 409) {
          setMessage('此运输任务标识已用于其他查询。请先在跟踪记录中按原标识查询。');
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
      <h2 className="font-bold" id="create-ocean-tracking" ref={heading} tabIndex={-1}>新增运单</h2>
      <CarrierDirectoryNotice directory={directory} />
      <form onSubmit={submit} className="space-y-4">
        <fieldset disabled={pending || Boolean(uncertainKey)} className="grid min-w-0 gap-4 sm:grid-cols-2">
          <label className="block space-y-1 text-sm font-medium">
            <span>订阅类型</span>
            <select className={fieldClass} value={type} onChange={event => {
              const next = event.target.value;
              if (next === 'BL' || next === 'BK' || next === 'CN') setType(next);
            }}>
              <option value="BL">提单号 (BL)</option>
              <option value="BK">订舱号 (BK)</option>
              <option value="CN">柜号 (CN)</option>
            </select>
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>{oceanTrackingTypes[type]} （必填）</span>
            <input className={fieldClass} required maxLength={100} value={numbers[type]} onChange={event => setNumbers({ ...numbers, [type]: event.target.value })} />
          </label>
          <CarrierPicker label="船司（必填）" value={carrier} carriers={carriers} onChange={setChosenCarrier}
            disabled={pending || Boolean(uncertainKey) || !carriers.length} />
          {type !== 'CN' && (
            <label className="block space-y-1 text-sm font-medium">
              <span>指定柜号 {requiresSpecified ? '（必填）' : '（选填）'}</span>
              <input className={fieldClass} required={requiresSpecified} maxLength={100} value={specifiedNumber} onChange={event => setSpecified(event.target.value)} />
              {!requiresSpecified && <span className="block text-xs font-normal text-slate-600">留空可跟踪整票下的货柜。</span>}
            </label>
          )}
        </fieldset>
        {uncertainKey && <p role="status" className="text-sm text-amber-800">提交结果待核对。请查询原运输任务，避免重复发起订阅。</p>}
        {message && <p role="alert" className="text-sm text-red-700">{message}</p>}
        <div className="flex flex-wrap gap-2">
          {uncertainKey ? (
            <button type="button" className={primaryClass} disabled={pending} onClick={() => runRequest(signal => findCreated(uncertainKey, signal))}>
              {pending ? '正在查询…' : '查询该运输任务'}
            </button>
          ) : (
            <button type="submit" className={primaryClass} disabled={pending || !carrier}>{pending ? '正在提交…' : '提交运单'}</button>
          )}
          <button type="button" className={buttonClass} disabled={pending} onClick={onClose}>{uncertainKey ? '关闭' : '取消'}</button>
        </div>
      </form>
    </section>
  );
}
