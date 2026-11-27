import type {
  OceanCarrier, OceanImportIssue, OceanImportPreviewRow, OceanImportRow,
} from '../../../lib/ocean-tracking-api';

type Editable = Pick<OceanImportPreviewRow, 'type' | 'number' | 'carrier' | 'specifiedContainer' | 'includeHistory'>;

export function editImportRow(row: OceanImportPreviewRow, change: Partial<Editable>): OceanImportPreviewRow {
  return {
    ...row,
    ...change,
    issues: row.issues.filter(issue => issue.field === null || !Object.hasOwn(change, issue.field)),
  };
}

export function evaluateImportRow(row: OceanImportPreviewRow, carriers: ReadonlyMap<string, OceanCarrier>, isPending: (row: OceanImportRow) => boolean) {
  const { type, rowNumber } = row;
  const number = row.number.trim();
  const carrier = row.carrier.trim().toUpperCase();
  const specifiedContainer = row.specifiedContainer?.trim().toUpperCase() ?? '';
  const issues = row.issues.filter(issue =>
    issue.code !== 'specified_container_required' && issue.code !== 'history_not_applicable');
  const error = (field: OceanImportIssue['field'], message: string) => {
    if (!issues.some(issue => issue.severity === 'error' && issue.field === field)) {
      issues.push({ field, severity: 'error', code: 'invalid_preview', message });
    }
  };

  if (!type) error('type', '请选择订阅类型');
  if (!number || number.length > 100 || number.startsWith('=')) error('number', '请填写 1–100 字的文本订阅号，不可使用公式');
  if (carrier === 'AUTO' || !carriers.has(carrier)) error('carrier', '请选择清单中的具体船司，不支持 AUTO');
  if (specifiedContainer.length > 100 || specifiedContainer.startsWith('=')) {
    error('specifiedContainer', '指定柜号须为不超过 100 字的文本，不可使用公式');
  }
  if (type === 'BL' && carrier === 'SINO' && !specifiedContainer) {
    error('specifiedContainer', 'SINO 提单订阅须填写指定柜号');
  }
  if (row.serviceType !== 'C') error('serviceType', '服务类型仅支持船东。请修改工作簿后重新预览');
  if (row.includeHistory && type && type !== 'CN') {
    issues.push({ field: 'includeHistory', severity: 'warning', code: 'history_not_applicable', message: '历史数据仅适用于柜号订阅' });
  }

  const input: OceanImportRow | null = type && !issues.some(issue => issue.severity === 'error') ? {
    rowNumber, type, number, carrier,
    ...(type !== 'CN' && specifiedContainer ? { specifiedContainer } : {}),
    ...(type === 'CN' && row.includeHistory ? { includeHistory: true } : {}),
  } : null;
  if (input && isPending(input)) {
    error(null, '此订阅仍待核对，不能重复提交');
    return { input: null, issues };
  }
  return { input, issues };
}
