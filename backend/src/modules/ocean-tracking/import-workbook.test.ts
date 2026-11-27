import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import type { CellValue } from 'exceljs';
import { makeOfficialImportWorkbook, officialHeaders } from './import-workbook.fixture';
import {
  buildOceanTrackingImportTemplate,
  OCEAN_TRACKING_WORKBOOK_MAX_BYTES,
  OceanTrackingWorkbookError,
  parseOceanTrackingWorkbook,
} from './import-workbook';

const simpleHeaders = ['单号', '单号类型', '船司代码', '指定柜号'] as const;

async function pack(workbook: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function sheetWithHeaders(headers: readonly string[] = simpleHeaders) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('数据');
  sheet.addRow([...headers]);
  return { workbook, sheet };
}

test('previews all 149 rows in the official 28-column layout with rich-text stars', async () => {
  const workbook = makeOfficialImportWorkbook();
  const reference = workbook.addWorksheet('参考');
  reference.addRow(['单号', '单号类型', '船司代码']);
  reference.addRow(['REFERENCE-ONLY', 'BL', 'TEST']);
  const { rows } = await parseOceanTrackingWorkbook(await pack(workbook));

  assert.equal(rows.length, 149);
  assert.deepEqual(rows.map((row) => row.rowNumber), Array.from({ length: 149 }, (_, index) => index + 2));
  assert.equal(rows.filter((row) => row.carrier === 'SINO').length, 52);
  for (const row of rows) {
    assert.equal(row.number, String(row.rowNumber - 1).padStart(9, '0'));
    assert.equal(row.type, null);
    assert.equal(row.serviceType, 'C');
    assert.equal(row.includeHistory, true);
    assert.equal(row.specifiedContainer, undefined);
    assert.deepEqual(row.issues.map(({ severity, code, field }) => [severity, code, field]), [
      ['error', 'type_required', 'type'], ['warning', 'history_not_applicable', 'includeHistory'],
    ]);
  }
});

test('reports all 22 nonempty unused official columns by their original heading', async () => {
  const { workbook, sheet } = sheetWithHeaders(officialHeaders);
  const used = new Map<number, string>([[0, '00007'], [1, '箱号'], [2, 'TEST'], [3, '船东'], [6, ''], [7, '是']]);
  const ignored = officialHeaders.filter((_, index) => !used.has(index));
  sheet.addRow(officialHeaders.map((_, index) => used.get(index) ?? (index === 4 ? 0 : `synthetic-${index}`)));
  sheet.addRow(['00008', 'CN', 'TEST', null, '   ']);
  const { rows: [filled, blank] } = await parseOceanTrackingWorkbook(await pack(workbook));

  assert.ok(filled && blank);
  assert.equal(filled.includeHistory, true);
  assert.deepEqual(filled.issues.map(({ severity, code, header }) => [severity, code, header]),
    ignored.map((header) => ['warning', 'unused_column', header]));
  assert.ok(filled.issues.every(({ header, message }) => header && message.includes(header) && message.includes('未导入')));
  assert.equal(Object.hasOwn(filled, 'localKey'), false);
  assert.equal(JSON.stringify(filled).includes('synthetic-14'), false);
  assert.deepEqual(blank.issues, []);
});

test('matches trimmed whole aliases, retains row numbers and preserves text identifiers', async () => {
  const { workbook, sheet } = sheetWithHeaders([' 船司代码＊ ', ' 单号 * ', '指定柜号', '单号类型']);
  sheet.addRow([' sino ', ' 00Foo7 ', ' synu0000001 ', ' 提单号 ']);
  sheet.addRow(['  ', '', '', '']);
  sheet.getRow(8).values = ['test', '00901', null, 'bk'];
  const { rows } = await parseOceanTrackingWorkbook(await pack(workbook));

  assert.deepEqual(rows.map(({ rowNumber, number, type, carrier, specifiedContainer, issues }) =>
    [rowNumber, number, type, carrier, specifiedContainer, issues]), [
    [2, '00Foo7', 'BL', 'SINO', 'SYNU0000001', []],
    [8, '00901', 'BK', 'TEST', undefined, []],
  ]);
});

test('converts safe integers with a leading-zero warning and rejects lossy or formula identifiers', async () => {
  const { workbook, sheet } = sheetWithHeaders();
  const invalidNumbers: readonly CellValue[] = [12.5, Number.MAX_SAFE_INTEGER + 1, new Date('2026-01-01T00:00:00Z')];
  sheet.addRow([12345, 'CN', 'TEST', 67890]).getCell(1).numFmt = '00000000';
  for (const number of invalidNumbers) sheet.addRow([number, 'CN', 'TEST']);
  const formula = sheet.addRow([{ formula: '"00017"', result: '00017' }, 'BL', 'TEST']);
  sheet.addRow([{ sharedFormula: formula.getCell(1).address, result: '00018' }, 'BL', 'TEST']);
  sheet.addRow(['=A2', 'BL', 'TEST']);
  sheet.addRow(['00019', 'BL', { formula: '"TEST"', result: 'TEST' }, { formula: '"BOX"', result: 'BOX' }]);
  const { rows: [converted, ...rejected] } = await parseOceanTrackingWorkbook(await pack(workbook));

  assert.ok(converted);
  assert.equal(converted.number, '12345');
  assert.equal(converted.specifiedContainer, '67890');
  assert.deepEqual(converted.issues.map(({ severity, code, field }) => [severity, code, field]), [
    ['warning', 'numeric_identifier', 'number'], ['warning', 'numeric_identifier', 'specifiedContainer'],
  ]);
  assert.ok(converted.issues.every(({ message }) => message.includes('前导零')));
  assert.deepEqual(rejected.map((row) => row.number), ['', '', '', '', '', '', '00019']);
  assert.deepEqual(rejected.map((row) => row.issues.map(({ severity, code, field }) => [severity, code, field])), [
    ...invalidNumbers.map(() => [['error', 'invalid_value', 'number']]),
    ...[1, 2, 3].map(() => [['error', 'formula_not_allowed', 'number']]),
    [['error', 'formula_not_allowed', 'carrier'], ['error', 'formula_not_allowed', 'specifiedContainer']],
  ]);
});

test('returns per-row type, service, history and SINO decisions alongside valid rows', async () => {
  const { workbook, sheet } = sheetWithHeaders([...simpleHeaders, '服务类型', '历史数据']);
  const scenarios = [
    { input: ['001', 'BK', 'TEST', null, '船东', '否'], type: 'BK', service: 'C', history: false, issues: [] },
    { input: ['002', '订舱号', 'TEST', null, null, '是'], type: 'BK', service: 'C', history: true,
      issues: [['warning', 'history_not_applicable', 'includeHistory']] },
    { input: ['003', 'BL', 'SINO', null, null, null], type: 'BL', service: 'C', history: false,
      issues: [['error', 'specified_container_required', 'specifiedContainer']] },
    { input: ['004', 'CN', 'SINO', null, null, '是'], type: 'CN', service: 'C', history: true, issues: [] },
    { input: ['005', '关单号', 'TEST', null, '综合接口', null], type: null, service: null, history: false,
      issues: [['error', 'unsupported_type', 'type'], ['error', 'unsupported_service', 'serviceType']] },
    { input: ['006', 'cb', 'TEST', null, '增强版综合接口', null], type: null, service: null, history: false,
      issues: [['error', 'unsupported_type', 'type'], ['error', 'unsupported_service', 'serviceType']] },
    { input: ['007', '未知', 'TEST', null, null, 'Y'], type: null, service: 'C', history: false,
      issues: [['error', 'invalid_type', 'type'], ['error', 'invalid_history', 'includeHistory']] },
    { input: [null, 'BL', 'auto', null, null, null], type: 'BL', service: 'C', history: false,
      issues: [['error', 'required', 'number'], ['error', 'unsupported_carrier', 'carrier']] },
    { input: ['008', 'BL', null, null, null, null], type: 'BL', service: 'C', history: false,
      issues: [['error', 'required', 'carrier']] },
  ] as const;
  for (const scenario of scenarios) sheet.addRow([...scenario.input]);
  const { rows } = await parseOceanTrackingWorkbook(await pack(workbook));

  assert.deepEqual(rows.map((row) => [row.type, row.serviceType, row.includeHistory,
    row.issues.map(({ severity, code, field }) => [severity, code, field])]),
  scenarios.map(({ type, service, history, issues }) => [type, service, history, issues]));
});

test('rejects duplicate mapped columns and does not guess at near-match headers', async () => {
  for (const headings of [['订阅号*', '船东代码', '单号'], ['运输单号', '船东代码']]) {
    const { workbook, sheet } = sheetWithHeaders(headings);
    sheet.addRow(['00010', 'TEST']);
    await assert.rejects(parseOceanTrackingWorkbook(await pack(workbook)), (error) =>
      error instanceof OceanTrackingWorkbookError && error.statusCode === 400);
  }
});

test('rejects oversized uploads before parsing and invalid XLSX with a client error', async () => {
  for (const { data, statusCode } of [
    { data: Buffer.alloc(OCEAN_TRACKING_WORKBOOK_MAX_BYTES + 1), statusCode: 413 },
    { data: Buffer.from('not an XLSX workbook'), statusCode: 400 },
  ]) {
    await assert.rejects(parseOceanTrackingWorkbook(data), (error) =>
      error instanceof OceanTrackingWorkbookError && error.statusCode === statusCode);
  }
});

test('accepts 150 populated rows with blanks and rejects row-count, height and width overflows', async () => {
  const { workbook, sheet } = sheetWithHeaders();
  for (let row = 2; row <= 152; row += 1) {
    if (row !== 50) sheet.getRow(row).values = [`SYN-${row}`, 'BK', 'TEST'];
  }
  const { rows } = await parseOceanTrackingWorkbook(await pack(workbook));
  assert.equal(rows.length, 150);
  assert.equal(rows.at(-1)?.rowNumber, 152);

  const tooWide = sheetWithHeaders();
  const tooTall = sheetWithHeaders();
  sheet.addRow(['EXTRA-151', 'BK', 'TEST']);
  tooWide.sheet.getCell('AC2').value = 'SYN-OUTSIDE-WIDTH';
  tooTall.sheet.getRow(10_000).values = ['SYN-FAR-ROW', 'BK', 'TEST'];
  for (const oversized of [workbook, tooWide.workbook, tooTall.workbook]) {
    await assert.rejects(parseOceanTrackingWorkbook(await pack(oversized)), (error) =>
      error instanceof OceanTrackingWorkbookError && error.statusCode === 413);
  }
});

test('round-trips the generated four-column text template with a separate carrier reference', async () => {
  const buffer = await buildOceanTrackingImportTemplate([
    { code: 'TEST', name: 'Synthetic Ocean Line' }, { code: 'SINO', name: 'Synthetic SINO Line' },
  ]);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
  const [data, reference] = workbook.worksheets;
  assert.equal(workbook.worksheets.length, 2);
  assert.ok(data && reference);
  assert.deepEqual(data.getRow(1).values, [, '单号*', '单号类型', '船司代码*', '指定柜号']);
  assert.equal(data.getCell('A2').numFmt, '@');
  assert.equal(data.getCell('D2').numFmt, '@');
  assert.deepEqual(data.getCell('B2').dataValidation.formulae, ['"提单号,订舱号,箱号"']);
  const [carrierRange] = data.getCell('C151').dataValidation.formulae;
  assert.ok(typeof carrierRange === 'string');
  assert.deepEqual(workbook.definedNames.getRanges(carrierRange).ranges, ['\'船司参考\'!$A$2:$A$3']);
  assert.deepEqual(reference.getRow(2).values, [, 'TEST', 'Synthetic Ocean Line']);
  assert.deepEqual(reference.getRow(3).values, [, 'SINO', 'Synthetic SINO Line']);
  data.getRow(2).values = ['00012345', '提单号', 'SINO', 'SYNU0000001'];
  const { rows } = await parseOceanTrackingWorkbook(await pack(workbook));

  assert.deepEqual(rows, [{ rowNumber: 2, type: 'BL', number: '00012345', carrier: 'SINO',
    specifiedContainer: 'SYNU0000001', serviceType: 'C', includeHistory: false, issues: [] }]);
});
