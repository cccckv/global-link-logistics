import { WaybillStatus } from '@prisma/client';
import type { Prisma, ShipmentType } from '@prisma/client';
import { effectiveWaybillFinancials, roundCny } from './effective-financials';

export interface FinanceWorkbenchQueryParams {
  status?: string;
  settlementFilter?: 'ALL' | 'UNSETTLED_RECEIVABLE' | 'UNSETTLED_PAYABLE' | 'ALL_SETTLED' | 'HAS_UNSETTLED';
  orderType?: ShipmentType | 'ALL';
  search?: string;
  startDate?: string;
  endDate?: string;
  dateType?: 'signedDate' | 'inboundDate' | 'loadingDate' | 'createdAt';
  page?: number | string;
  limit?: number | string;
}

const feeFields = { id: true, feeDirection: true, amountInCny: true, isPaid: true } satisfies Prisma.WaybillFeeSelect;
const workbenchSelect = {
  id: true,
  orderType: true,
  receivableAmount: true,
  payableAmount: true,
  rawReceivableAmount: true,
  settlementCurrency: true,
  isFreightSettled: true,
  fees: { select: feeFields },
  containerMaster: { select: { fees: { select: feeFields } } },
} satisfies Prisma.WaybillSelect;

type WorkbenchSummary = Prisma.WaybillGetPayload<{ select: typeof workbenchSelect }>;

function summarize(waybill: WorkbenchSummary) {
  const { payables, mirroredFeeIds, ...amounts } = effectiveWaybillFinancials(waybill);
  const receivables = waybill.fees.filter(fee => fee.feeDirection === 'RECEIVABLE');
  const baseReceivable = roundCny(amounts.receivableAmount - receivables.reduce((sum, fee) => sum + Number(fee.amountInCny), 0));
  const hasFreight = baseReceivable > 0 || Number(waybill.rawReceivableAmount) > 0;
  const unpaidFreight = hasFreight && !waybill.isFreightSettled;
  const unpaidReceivables = receivables.filter(fee => !fee.isPaid);
  const unpaidPayables = payables.filter(fee => !fee.isPaid);
  const receivable = {
    totalItems: receivables.length + Number(hasFreight),
    settledItems: receivables.length - unpaidReceivables.length + Number(hasFreight && waybill.isFreightSettled),
    isComplete: !unpaidFreight && unpaidReceivables.length === 0,
    uncollectedCny: roundCny(unpaidReceivables.reduce((sum, fee) => sum + Number(fee.amountInCny), unpaidFreight ? Math.max(0, baseReceivable) : 0)),
  };
  const payable = {
    totalItems: payables.length,
    settledItems: payables.length - unpaidPayables.length,
    isComplete: unpaidPayables.length === 0,
    unpaidCny: roundCny(unpaidPayables.reduce((sum, fee) => sum + Number(fee.amountInCny), 0)),
  };
  return { ...amounts, mirroredFeeIds, financialProgress: { receivable, payable, isAllSettled: receivable.isComplete && payable.isComplete } };
}

type Progress = ReturnType<typeof summarize>['financialProgress'];

function matchesSettlement(progress: Progress, filter: FinanceWorkbenchQueryParams['settlementFilter']) {
  switch (filter) {
    case undefined:
    case 'ALL': return true;
    case 'UNSETTLED_RECEIVABLE': return !progress.receivable.isComplete;
    case 'UNSETTLED_PAYABLE': return !progress.payable.isComplete;
    case 'ALL_SETTLED': return progress.isAllSettled;
    case 'HAS_UNSETTLED': return !progress.isAllSettled;
  }
}

function workbenchWhere(params: FinanceWorkbenchQueryParams): Prisma.WaybillWhereInput {
  const where: Prisma.WaybillWhereInput = {};
  if (params.status !== 'ALL') {
    const status = Object.values(WaybillStatus).find(value => value === (params.status || 'DELIVERED'));
    if (!status) throw new Error('Invalid waybill status');
    where.status = status;
  }
  if (params.orderType && params.orderType !== 'ALL') where.orderType = params.orderType;
  const query = params.search?.trim();
  if (query) {
    const contains = { contains: query, mode: 'insensitive' } satisfies Prisma.StringFilter;
    where.OR = [
      { waybillNo: contains },
      { userMark: contains },
      { expressNo: contains },
      { containerMaster: { containerNo: contains } },
    ];
  }
  if (params.startDate || params.endDate) {
    const end = params.endDate ? new Date(params.endDate) : undefined;
    end?.setHours(23, 59, 59, 999);
    where[params.dateType || 'signedDate'] = { gte: params.startDate ? new Date(params.startDate) : undefined, lte: end };
  }
  return where;
}

export async function readFinanceWorkbench(tx: Prisma.TransactionClient, params: FinanceWorkbenchQueryParams) {
  const page = Math.max(1, Math.trunc(Number(params.page)) || 1);
  const limit = Math.max(1, Math.trunc(Number(params.limit)) || 15);
  const summaries = await tx.waybill.findMany({
    where: workbenchWhere(params),
    orderBy: [{ signedDate: 'desc' }, { id: 'asc' }],
    select: workbenchSelect,
  });
  const matching = summaries.map(waybill => ({ waybill, ...summarize(waybill) }))
    .filter(row => matchesSettlement(row.financialProgress, params.settlementFilter));
  const pageRows = matching.slice((page - 1) * limit, page * limit);
  const rows = await tx.waybill.findMany({
    where: { id: { in: pageRows.map(row => row.waybill.id) } },
    include: {
      items: true,
      fees: { orderBy: { createdAt: 'asc' } },
      attachments: true,
      containerMaster: { include: { fees: { orderBy: { createdAt: 'asc' } } } },
      customer: { select: { name: true, phone: true } },
    },
  });
  const pageById = new Map(rows.map(row => [row.id, row]));
  const totals = {
    totalReceivableCny: 0,
    totalPayableCny: 0,
    totalProfitCny: 0,
    uncollectedReceivableCny: 0,
    unpaidPayableCny: 0,
    rawReceivablePhp: 0,
    rawReceivableUsd: 0,
  };
  for (const row of matching) {
    totals.totalReceivableCny += row.receivableAmount;
    totals.totalPayableCny += row.payableAmount;
    totals.totalProfitCny += row.profitAmount;
    totals.uncollectedReceivableCny += row.financialProgress.receivable.uncollectedCny;
    totals.unpaidPayableCny += row.financialProgress.payable.unpaidCny;
    if (row.waybill.settlementCurrency === 'PHP') totals.rawReceivablePhp += Number(row.waybill.rawReceivableAmount);
    if (row.waybill.settlementCurrency === 'USD') totals.rawReceivableUsd += Number(row.waybill.rawReceivableAmount);
  }
  return {
    success: true,
    data: pageRows.flatMap(({ waybill, payableAmount, profitAmount, mirroredFeeIds, financialProgress }) => {
      const row = pageById.get(waybill.id);
      if (!row) return [];
      return [{ ...row, fees: row.fees.filter(fee => !mirroredFeeIds.has(fee.id)), payableAmount, profitAmount, financialProgress }];
    }),
    pagination: { total: matching.length, page, limit, totalPages: Math.ceil(matching.length / limit) },
    kpi: {
      totalReceivableCny: roundCny(totals.totalReceivableCny),
      totalPayableCny: roundCny(totals.totalPayableCny),
      totalProfitCny: roundCny(totals.totalProfitCny),
      uncollectedReceivableCny: roundCny(totals.uncollectedReceivableCny),
      unpaidPayableCny: roundCny(totals.unpaidPayableCny),
      rawReceivablePhp: roundCny(totals.rawReceivablePhp),
      rawReceivableUsd: roundCny(totals.rawReceivableUsd),
      profitMargin: totals.totalReceivableCny > 0 ? roundCny(totals.totalProfitCny / totals.totalReceivableCny * 100) : 0,
      totalOrdersCount: matching.length,
    },
  };
}
