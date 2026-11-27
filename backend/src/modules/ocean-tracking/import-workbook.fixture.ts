import ExcelJS from 'exceljs';
import type { CellRichTextValue } from 'exceljs';

export const officialHeaders = [
  '订阅号*', '订阅类型', '船东代码*', '服务类型*', '交货单号', '需货单号', '箱号', '历史数据',
  '起运港代码', '起运港名称', '卸货港代码', '卸货港名称', '发货地代码', '发货地名称', '本地关键字',
  '客户', '条款', '预计派送时间', '实际派送时间', '客户要求交期', '清关状态', '货物照片是否提供',
  '签单是否返回', '商服姓名', '箱属', '通知邮箱', '客户邮箱', '备注',
] as const;

export function makeOfficialImportWorkbook(): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Sheet1');
  // WPS stores the red required-field stars as separate rich-text runs.
  sheet.addRow(officialHeaders.map((heading): string | CellRichTextValue => heading.endsWith('*') ? {
    richText: [{ text: heading.slice(0, -1) }, { text: '*', font: { color: { argb: 'FFFF0000' } } }],
  } : heading));
  for (let index = 1; index <= 149; index += 1) {
    sheet.addRow([String(index).padStart(9, '0'), null, index <= 52 ? 'SINO' : 'TEST', null,
      null, null, null, '是']);
  }
  return workbook;
}
