import { isOceanTrackingType } from '../../../lib/ocean-tracking-api';
import type { OceanImportResult, OceanImportRow } from '../../../lib/ocean-tracking-api';

export const importBatchSize = 30;

type RecoverableRow = {
  readonly workbookNumber: number;
  readonly status: 'not_sent' | 'checking' | 'pending';
  readonly input: OceanImportRow;
  readonly message?: string;
};

export type ImportEntry = RecoverableRow | {
  readonly workbookNumber: number;
  readonly status: 'success' | 'duplicate' | 'failed';
  readonly rowNumber: number;
  readonly message?: string;
};

export type ImportBatch = {
  readonly workbookNumber: number;
  readonly rows: readonly OceanImportRow[];
};

class InvalidImportSessionError extends Error {
  readonly name = 'InvalidImportSessionError';

  constructor() {
    super('Invalid import session');
  }
}

export function entryNumber(entry: ImportEntry) {
  return 'input' in entry ? entry.input.rowNumber : entry.rowNumber;
}

export function entryKey(entry: ImportEntry) {
  return `${entry.workbookNumber}:${entryNumber(entry)}`;
}

export function entriesWithStatus(entries: readonly ImportEntry[], status: RecoverableRow['status']) {
  return entries.filter((entry): entry is RecoverableRow => entry.status === status);
}

export function* importBatches(entries: readonly RecoverableRow[]): Generator<ImportBatch> {
  const workbooks = new Map<number, OceanImportRow[]>();
  for (const entry of entries) {
    const rows = workbooks.get(entry.workbookNumber);
    if (rows) rows.push(entry.input);
    else workbooks.set(entry.workbookNumber, [entry.input]);
  }
  for (const [workbookNumber, rows] of workbooks) {
    for (let offset = 0; offset < rows.length; offset += importBatchSize) {
      yield { workbookNumber, rows: rows.slice(offset, offset + importBatchSize) };
    }
  }
}

export function markImportBatch(entries: readonly ImportEntry[], batch: ImportBatch): ImportEntry[] {
  const numbers = new Set(batch.rows.map(row => row.rowNumber));
  return entries.map(entry => entry.status === 'not_sent' && entry.workbookNumber === batch.workbookNumber && numbers.has(entry.input.rowNumber)
    ? { ...entry, status: 'checking', message: undefined } : entry);
}

export function recordImportResults(entries: readonly ImportEntry[], workbookNumber: number, results: readonly OceanImportResult[]): ImportEntry[] {
  const byRow = new Map(results.map(row => [row.rowNumber, row]));
  return entries.map(entry => {
    if (entry.workbookNumber !== workbookNumber || (entry.status !== 'checking' && entry.status !== 'pending')) return entry;
    const result = byRow.get(entry.input.rowNumber);
    if (!result) return entry;
    const { rowNumber, status, message } = result;
    if (status === 'pending') return { ...entry, status, message };
    if (status === 'not_sent') {
      return entry.status === 'pending'
        ? { ...entry, message: '此行曾提交但暂未查到结果，请交管理员核对。' }
        : { ...entry, status, message };
    }
    return { workbookNumber, rowNumber, status, message };
  });
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new InvalidImportSessionError();
  return { ...value };
}

function readEntry(value: unknown): ImportEntry {
  const { rowNumber, status, input, workbookNumber = 1 } = record(value);
  if (typeof workbookNumber !== 'number' || !Number.isSafeInteger(workbookNumber) || workbookNumber < 1) {
    throw new InvalidImportSessionError();
  }
  if (status === 'success' || status === 'duplicate' || status === 'failed') {
    if (typeof rowNumber !== 'number' || !Number.isSafeInteger(rowNumber) || rowNumber < 2) throw new InvalidImportSessionError();
    return { workbookNumber, rowNumber, status };
  }
  if (status !== 'not_sent' && status !== 'checking' && status !== 'pending') throw new InvalidImportSessionError();
  const row = record(input);
  if (typeof row.rowNumber !== 'number' || !Number.isSafeInteger(row.rowNumber) || row.rowNumber < 2 ||
      !isOceanTrackingType(row.type) || typeof row.number !== 'string' || typeof row.carrier !== 'string' ||
      !(row.specifiedContainer === undefined || typeof row.specifiedContainer === 'string') ||
      !(row.includeHistory === undefined || typeof row.includeHistory === 'boolean')) throw new InvalidImportSessionError();
  return { workbookNumber, status, input: {
    rowNumber: row.rowNumber, type: row.type, number: row.number, carrier: row.carrier,
    specifiedContainer: row.specifiedContainer, includeHistory: row.includeHistory,
  } };
}

export function loadImportSession(key: string) {
  const raw = sessionStorage.getItem(key);
  if (raw === null) return null;
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || !parsed.length) throw new InvalidImportSessionError();
  const entries = parsed.map(readEntry);
  const byWorkbook = new Map<number, Set<number>>();
  for (const entry of entries) {
    const number = entryNumber(entry);
    const seen = byWorkbook.get(entry.workbookNumber);
    if (seen) {
      if (seen.has(number) || seen.size >= 150) throw new InvalidImportSessionError();
      seen.add(number);
    } else {
      byWorkbook.set(entry.workbookNumber, new Set([number]));
    }
  }
  if (entriesWithStatus(entries, 'checking').length > importBatchSize) {
    throw new InvalidImportSessionError();
  }
  return entries;
}

export function hasImportSession(key: string | null) {
  try {
    return key !== null && sessionStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

export function saveImportSession(key: string, entries: readonly ImportEntry[]) {
  if (!entries.some(entry => 'input' in entry)) {
    sessionStorage.removeItem(key);
    return;
  }
  // Only unresolved rows need their lookup/submit fields. Keep row numbers and statuses for the progress summary.
  const recovery = entries.map(entry => 'input' in entry
    ? { workbookNumber: entry.workbookNumber, status: entry.status, input: entry.input }
    : { workbookNumber: entry.workbookNumber, status: entry.status, rowNumber: entry.rowNumber });
  sessionStorage.setItem(key, JSON.stringify(recovery));
}
