import type { CurrencyType, FeeDirection, Prisma, ShipmentType } from '@prisma/client';
import { convertAmountToCny, DEFAULT_EXCHANGE_RATES } from '../import/dictionary-validator.service';

type Money = Prisma.Decimal | number | string;

type Fee = {
  readonly id: string;
  readonly feeDirection: FeeDirection;
  readonly amountInCny: Money;
  readonly isPaid: boolean;
};

type WaybillCosts = {
  readonly orderType: ShipmentType;
  readonly receivableAmount: Money | null;
  readonly payableAmount: Money | null;
  readonly fees: readonly Fee[];
  readonly containerMaster: { readonly fees: readonly Fee[] } | null;
};

export const roundCny = (amount: number) => Math.round(amount * 100) / 100;

export function effectiveWaybillFinancials(waybill: WaybillCosts) {
  const containerPayables = waybill.orderType === 'SEA_FCL'
    ? (waybill.containerMaster?.fees ?? []).filter(fee => fee.feeDirection === 'PAYABLE')
    : [];
  const containerFeeIds = new Set(containerPayables.map(fee => fee.id));
  // A shared persisted ID identifies a mirror. Equal amounts do not identify the same charge.
  const waybillPayables = waybill.fees.filter(fee => fee.feeDirection === 'PAYABLE');
  const mirrored = waybillPayables.filter(fee => containerFeeIds.has(fee.id));
  const payables = [...waybillPayables.filter(fee => !containerFeeIds.has(fee.id)), ...containerPayables];

  // The persisted waybill subtotal already includes its own fees. Replace only identified mirrors.
  const payableAmount = roundCny(Number(waybill.payableAmount)
    - mirrored.reduce((sum, fee) => sum + Number(fee.amountInCny), 0)
    + containerPayables.reduce((sum, fee) => sum + Number(fee.amountInCny), 0));
  const receivableAmount = Number(waybill.receivableAmount);
  return { receivableAmount, payableAmount, profitAmount: roundCny(receivableAmount - payableAmount), payables, mirroredFeeIds: new Set(mirrored.map(fee => fee.id)) };
}

export function withEffectiveWaybillFinancials<T extends WaybillCosts>(waybill: T) {
  const { receivableAmount, payableAmount, profitAmount } = effectiveWaybillFinancials(waybill);
  return { ...waybill, receivableAmount, payableAmount, profitAmount };
}

type FeePricing = {
  readonly amount: number;
  readonly currency: CurrencyType;
  readonly exchangeRate?: number;
};

type OrderRates = { readonly usdRate: Money | null; readonly phpRate: Money | null };

export function priceFee(pricing: FeePricing, orderRates: OrderRates | null = null) {
  const { amount, currency, exchangeRate } = pricing;
  if (currency === 'CNY') {
    return { amount, currency, exchangeRate: 1, amountInCny: roundCny(amount) };
  }
  const snapshot = Number(currency === 'PHP' ? orderRates?.phpRate : orderRates?.usdRate);
  const rate = exchangeRate && exchangeRate > 0 ? exchangeRate
    : snapshot > 0 ? snapshot
      : DEFAULT_EXCHANGE_RATES[currency];
  const { amountInCny } = convertAmountToCny(amount, currency, rate);
  return { amount, currency, exchangeRate: rate, amountInCny };
}

export function editFeePrice(fee: FeePricing & { readonly amountInCny: number }, edit: Partial<FeePricing>, orderRates: OrderRates | null) {
  const currency = edit.currency ?? fee.currency;
  if (edit.amount === undefined && edit.exchangeRate === undefined && currency === fee.currency) {
    return fee;
  }
  return priceFee({
    amount: edit.amount ?? fee.amount,
    currency,
    exchangeRate: edit.exchangeRate ?? (currency === fee.currency ? fee.exchangeRate : undefined),
  }, orderRates);
}
