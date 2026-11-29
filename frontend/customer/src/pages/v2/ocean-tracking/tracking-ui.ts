import { useEffect, useState } from 'react';
import { oceanTrackingErrorMessage } from '../../../lib/ocean-tracking-api';
import type { OceanTrackingRecord } from '../../../lib/ocean-tracking-api';
import type { ContainerStatus } from '../../../lib/v2-api';

export const fieldClass = 'w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600';
export const buttonClass = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-60';
export const primaryClass = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-60';

export const subscriptionStates = {
  PENDING: '订阅处理中',
  ACTIVE: '跟踪中',
  REJECTED: '订阅未受理',
  UNKNOWN: '订阅结果待核对',
} as const satisfies Record<OceanTrackingRecord['state'], string>;

export type ContainerContext = {
  readonly id: string;
  readonly number: string;
  readonly blNumber: string;
  readonly carrier: string;
  readonly vesselVoyage: string;
  readonly originPort: string;
  readonly destinationPort: string;
  readonly status?: ContainerStatus;
};

type Read<T> = (signal: AbortSignal) => Promise<T>;

type ReadState<T> = {
  readonly read: Read<T>;
  readonly revision: number;
  readonly data: T | undefined;
  readonly error?: string;
};

export function detailPending(record: OceanTrackingRecord) {
  return record.state === 'ACTIVE' && record.confirmed && !record.detail?.containers.length;
}

export function useTrackingRead<T>(read: Read<T>, enabled = true, pollWhile?: (data: T) => boolean, pausePolling = false) {
  const [revision, setRevision] = useState(0);
  const [settled, setSettled] = useState<ReadState<T>>();

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void read(controller.signal).then(
      data => {
        if (!controller.signal.aborted) setSettled({ read, revision, data });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setSettled(previous => ({
          read, revision, error: oceanTrackingErrorMessage(error),
          data: previous?.read === read ? previous.data : undefined,
        }));
      },
    );
    return () => controller.abort();
  }, [enabled, read, revision]);

  const current = settled?.read === read ? settled : undefined;
  useEffect(() => {
    if (!enabled || pausePolling || current?.revision !== revision || current.data === undefined || !pollWhile?.(current.data)) return;
    const timer = window.setTimeout(() => {
      if (document.visibilityState === 'visible') setRevision(value => value + 1);
    }, 10_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') setRevision(value => value + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [current, enabled, pausePolling, pollWhile, revision]);
  return {
    data: current?.data,
    pending: enabled && current?.revision !== revision,
    error: current?.revision === revision ? current.error : undefined,
    refresh: () => setRevision(value => value + 1),
    replace: (data: T) => setSettled({ read, revision, data }),
  };
}
