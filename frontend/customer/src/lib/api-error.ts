import { isAxiosError } from 'axios';

export function getApiErrorField(error: unknown, field: 'error' | 'message'): string | undefined {
  if (!isAxiosError<Partial<Record<'error' | 'message', unknown>>>(error)) return undefined;
  const value = error.response?.data?.[field];
  return typeof value === 'string' ? value : undefined;
}
