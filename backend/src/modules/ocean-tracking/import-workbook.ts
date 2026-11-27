import ExcelJS from 'exceljs';
import type { CellValue, Row, Worksheet } from 'exceljs';

export const OCEAN_TRACKING_WORKBOOK_MAX_BYTES = 5 * 1024 * 1024;
const MAX_DATA_ROWS = 150;
const MAX_SHEET_ROWS = 1_000;
const MAX_SHEET_COLUMNS = 28;

type WorkbookField = 'number' | 'type' | 'carrier' | 'specifiedContainer' | 'serviceType' | 'includeHistory';
const fields: ReadonlyMap<string, WorkbookField> = new Map([
  ['订阅号', 'number'], ['单号', 'number'], ['订阅类型', 'type'], ['单号类型', 'type'],
  ['船东代码', 'carrier'], ['船司代码', 'carrier'], ['箱号', 'specifiedContainer'], ['指定柜号', 'specifiedContainer'],
  ['服务类型', 'serviceType'], ['历史数据', 'includeHistory'],
]);
const unusedHeaders: ReadonlySet<string> = new Set([
  '交货单号', '需货单号', '起运港代码', '起运港名称', '卸货港代码', '卸货港名称', '发货地代码', '发货地名称',
  '本地关键字', '客户', '条款', '预计派送时间', '实际派送时间', '客户要求交期', '清关状态', '货物照片是否提供',
  '签单是否返回', '商服姓名', '箱属', '通知邮箱', '客户邮箱', '备注',
]);
const labels: Readonly<Record<WorkbookField, string>> = {
  number: '订阅号', type: '订阅类型', carrier: '船司代码', specifiedContainer: '指定柜号',
  serviceType: '服务类型', includeHistory: '历史数据',
};

type SubscriptionType = 'BL' | 'BK' | 'CN';
const subscriptionTypes: ReadonlyMap<string, SubscriptionType> = new Map([
  ['提单号', 'BL'], ['BL', 'BL'], ['订舱号', 'BK'], ['BK', 'BK'], ['箱号', 'CN'], ['CN', 'CN'],
]);

type IssueCode = 'required' | 'invalid_value' | 'formula_not_allowed' | 'numeric_identifier' | 'type_required'
  | 'unsupported_type' | 'invalid_type' | 'unsupported_carrier' | 'specified_container_required'
  | 'unsupported_service' | 'invalid_history' | 'history_not_applicable' | 'unused_column';

export type OceanTrackingWorkbookIssue = {
  readonly severity: 'error' | 'warning';
  readonly code: IssueCode;
  readonly field: WorkbookField | null;
  readonly message: string;
  readonly header?: string;
};

export type OceanTrackingWorkbookRow = {
  readonly rowNumber: number;
  readonly type: SubscriptionType | null;
  readonly number: string;
  readonly carrier: string;
  readonly specifiedContainer?: string;
  readonly serviceType: 'C' | null;
  readonly includeHistory: boolean;
  readonly issues: readonly OceanTrackingWorkbookIssue[];
};

export type OceanTrackingWorkbookPreview = { readonly rows: readonly OceanTrackingWorkbookRow[] };

export class OceanTrackingWorkbookError extends Error {
  readonly name = 'OceanTrackingWorkbookError';

  constructor(readonly statusCode: 400 | 413, message: string, options?: ErrorOptions) {
    super(message, options);
  }
}

type Columns = {
  readonly mapped: ReadonlyMap<WorkbookField, number>;
  readonly unused: ReadonlyMap<number, string>;
};

function cellText(value: CellValue): string | undefined {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'richText' in value) {
    return value.richText.map(({ text }) => text).join('');
  }
  return undefined;
}

function hasValue(value: CellValue): boolean {
  return value != null && cellText(value)?.trim() !== '';
}

function readColumns(sheet: Worksheet): Columns {
  const mapped = new Map<WorkbookField, number>();
  const unused = new Map<number, string>();
  sheet.getRow(1).eachCell((cell, column) => {
    const original = cellText(cell.value);
    if (!original) return;
    const heading = original.trim().replace(/[*＊]$/u, '').trim();
    const field = fields.get(heading);
    if (field) {
      if (mapped.has(field)) {
        throw new OceanTrackingWorkbookError(400, `表头重复：${labels[field]}`);
      }
      mapped.set(field, column);
    } else if (unusedHeaders.has(heading)) {
      unused.set(column, original);
    }
  });
  if (!mapped.has('number') || !mapped.has('carrier')) {
    throw new OceanTrackingWorkbookError(400, '首个工作表缺少订阅号或船司代码列');
  }
  return { mapped, unused };
}

function parseRow(row: Row, columns: Columns): OceanTrackingWorkbookRow {
  const issues: OceanTrackingWorkbookIssue[] = [];
  const addError = (field: WorkbookField, code: IssueCode, message: string) => {
    issues.push({ severity: 'error', code, field, message });
  };
  const read = (field: WorkbookField): string | null => {
    const column = columns.mapped.get(field);
    if (column === undefined) return '';
    const cell = row.getCell(column);
    const value = cell.value;
    const text = cellText(value)?.trim();
    const label = labels[field];
    if (cell.type === ExcelJS.ValueType.Formula || text?.startsWith('=')) {
      addError(field, 'formula_not_allowed', `${label}不能使用公式，请填写文本`);
      return null;
    }
    if (value == null) return '';
    if (text !== undefined && cell.type !== ExcelJS.ValueType.Merge) return text;
    if ((field === 'number' || field === 'specifiedContainer') && cell.type === ExcelJS.ValueType.Number &&
        typeof value === 'number' && Number.isSafeInteger(value)) {
      issues.push({ severity: 'warning', code: 'numeric_identifier', field,
        message: `${label}已从数字转为文本，请核对是否丢失前导零` });
      return String(value);
    }
    addError(field, 'invalid_value', `${label}格式无效，请填写文本`);
    return null;
  };

  const number = read('number');
  if (number === '') addError('number', 'required', '请填写订阅号');
  const typeText = read('type')?.toUpperCase();
  const type = subscriptionTypes.get(typeText ?? '') ?? null;
  if (typeText === '') {
    addError('type', 'type_required', '请选择订阅类型');
  } else if (typeText === 'CB' || typeText === '关单号') {
    addError('type', 'unsupported_type', '当前导入不支持关单号');
  } else if (typeText && type === null) {
    addError('type', 'invalid_type', '订阅类型须为提单号、订舱号或箱号');
  }
  const carrier = read('carrier')?.toUpperCase();
  if (carrier === '') addError('carrier', 'required', '请填写船司代码');
  if (carrier === 'AUTO') addError('carrier', 'unsupported_carrier', '请选择具体船司，当前导入不支持 AUTO');
  const specifiedContainer = read('specifiedContainer')?.toUpperCase();
  if (type === 'BL' && carrier === 'SINO' && specifiedContainer === '') {
    addError('specifiedContainer', 'specified_container_required', 'SINO 提单订阅须填写指定柜号');
  }
  const service = read('serviceType');
  const serviceType = service === '' || service === '船东' ? 'C' : null;
  if (service !== null && serviceType === null) {
    addError('serviceType', 'unsupported_service', '服务类型仅支持船东，留空默认船东');
  }
  const history = read('includeHistory');
  if (history && history !== '是' && history !== '否') {
    addError('includeHistory', 'invalid_history', '历史数据须填写是、否或留空');
  }
  if (history === '是' && type !== 'CN') {
    issues.push({ severity: 'warning', code: 'history_not_applicable', field: 'includeHistory',
      message: '历史数据仅适用于箱号订阅' });
  }
  for (const [column, header] of columns.unused) {
    if (hasValue(row.getCell(column).value)) {
      issues.push({ severity: 'warning', code: 'unused_column', field: null, header, message: `${header}未导入` });
    }
  }

  return {
    rowNumber: row.number, type, number: number ?? '', carrier: carrier ?? '', serviceType,
    ...(specifiedContainer ? { specifiedContainer } : {}), includeHistory: history === '是', issues,
  };
}

export async function parseOceanTrackingWorkbook(buffer: Buffer): Promise<OceanTrackingWorkbookPreview> {
  if (buffer.length > OCEAN_TRACKING_WORKBOOK_MAX_BYTES) {
    throw new OceanTrackingWorkbookError(413, 'Excel 文件不能超过 5 MiB');
  }
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
  } catch (cause) {
    throw new OceanTrackingWorkbookError(400, '无法读取 Excel 文件，请上传有效的 .xlsx 文件', { cause });
  }
  const [sheet] = workbook.worksheets;
  if (!sheet) throw new OceanTrackingWorkbookError(400, 'Excel 文件没有工作表');
  if (sheet.rowCount > MAX_SHEET_ROWS || sheet.columnCount > MAX_SHEET_COLUMNS) {
    throw new OceanTrackingWorkbookError(413, `首个工作表不能超过 ${MAX_SHEET_ROWS} 行或 ${MAX_SHEET_COLUMNS} 列`);
  }
  const columns = readColumns(sheet);
  const rows: OceanTrackingWorkbookRow[] = [];
  sheet.eachRow((row) => {
    if (row.number === 1) return;
    let populated = false;
    row.eachCell((cell) => { populated ||= hasValue(cell.value); });
    if (!populated) return;
    if (rows.length >= MAX_DATA_ROWS) {
      throw new OceanTrackingWorkbookError(413, `Excel 文件最多可导入 ${MAX_DATA_ROWS} 条数据行`);
    }
    rows.push(parseRow(row, columns));
  });
  return { rows };
}

export async function buildOceanTrackingImportTemplate(
  carriers: readonly { readonly code: string; readonly name: string }[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const data = workbook.addWorksheet('海运跟踪导入', { views: [{ state: 'frozen', ySplit: 1 }] });
  data.columns = [
    { header: '单号*', width: 24, style: { numFmt: '@' } },
    { header: '单号类型', width: 16 },
    { header: '船司代码*', width: 16, style: { numFmt: '@' } },
    { header: '指定柜号', width: 20, style: { numFmt: '@' } },
  ];
  const reference = workbook.addWorksheet('船司参考');
  reference.columns = [{ header: '船司代码', width: 16 }, { header: '船司名称', width: 32 }];
  for (const { code, name } of carriers) reference.addRow([code, name]);
  if (carriers.length > 0) {
    workbook.definedNames.add(`'${reference.name}'!$A$2:$A$${carriers.length + 1}`, 'OceanCarrierCodes');
  }
  for (let row = 2; row <= MAX_DATA_ROWS + 1; row += 1) {
    data.getCell(`B${row}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"提单号,订舱号,箱号"'] };
    if (carriers.length > 0) {
      data.getCell(`C${row}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['OceanCarrierCodes'] };
    }
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
