import { PrismaClient, FeeDirection, CurrencyType, AttachmentType, ContainerFeeSubject, Prisma } from '@prisma/client';
import { calculateWaybillFinancials } from '../waybill/waybill.service';
import { editFeePrice, priceFee } from './effective-financials';
import { FinanceWorkbenchQueryParams, readFinanceWorkbench } from './finance-workbench';
export type { FinanceWorkbenchQueryParams } from './finance-workbench';

const prisma = new PrismaClient();

function feePriceSnapshot(fee: { amount: Prisma.Decimal; currency: CurrencyType; exchangeRate: Prisma.Decimal; amountInCny: Prisma.Decimal }) {
  return {
    amount: Number(fee.amount),
    currency: fee.currency,
    exchangeRate: Number(fee.exchangeRate),
    amountInCny: Number(fee.amountInCny),
  };
}

async function findFee(tx: Prisma.TransactionClient, feeId: string) {
  const where = { id: feeId };
  const [waybillFee, containerFee] = await Promise.all([
    tx.waybillFee.findUnique({ where, include: { waybill: { select: { orderType: true, containerId: true, usdRate: true, phpRate: true } } } }),
    tx.containerFee.findUnique({ where }),
  ]);
  const mirrored = waybillFee?.waybill.orderType === 'SEA_FCL'
    && waybillFee.waybill.containerId === containerFee?.containerId
    && waybillFee.feeDirection === 'PAYABLE' && containerFee?.feeDirection === 'PAYABLE';
  if (containerFee && (!waybillFee || mirrored)) {
    return { kind: 'container' as const, fee: containerFee, mirror: mirrored ? waybillFee : null };
  }
  if (waybillFee) return { kind: 'waybill' as const, fee: waybillFee };
  return null;
}

export class FinanceV2Service {
  async getFinanceWorkbenchData(params: FinanceWorkbenchQueryParams) {
    return prisma.$transaction(tx => readFinanceWorkbench(tx, params), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  }

  /**
   * 附加杂费与整柜干线成本条目结清 / 反结清切换
   */
  async toggleFeeSettlement(
    feeId: string,
    data: {
      isPaid: boolean;
      paidBy?: string;
      paymentMethod?: string;
      paymentNote?: string;
    }
  ) {
    const target = await findFee(prisma, feeId);
    if (!target) throw new Error('费用条目不存在');
    const update = {
      isPaid: data.isPaid,
      paidAt: data.isPaid ? new Date() : null,
      paidBy: data.isPaid ? data.paidBy || '财务' : null,
      paymentMethod: data.isPaid ? data.paymentMethod || target.fee.paymentMethod : null,
      paymentNote: data.paymentNote,
    };
    const where = { id: feeId };
    if (target.kind === 'container') return prisma.containerFee.update({ where, data: update });
    return prisma.waybillFee.update({ where, data: update });
  }

  /**
   * 主运费 / 包干款结清 / 反结清切换
   */
  async toggleFreightSettlement(
    waybillId: string,
    data: {
      isSettled: boolean;
      settledBy?: string;
      paymentMethod?: string;
      paymentNote?: string;
    }
  ) {
    const waybill = await prisma.waybill.findUnique({ where: { id: waybillId } });
    if (!waybill) throw new Error('运单不存在');

    const updated = await prisma.waybill.update({
      where: { id: waybillId },
      data: {
        isFreightSettled: data.isSettled,
        freightSettledAt: data.isSettled ? new Date() : null,
        freightSettledBy: data.isSettled ? data.settledBy || '财务' : null,
        freightPaymentMethod: data.isSettled ? data.paymentMethod || waybill.freightPaymentMethod : null,
        freightPaymentNote: data.paymentNote,
      },
    });

    return updated;
  }

  /**
   * 财务修改款项 (仅未结清条目允许编辑，保存后自动触发重算)
   */
  async updateWaybillFee(
    feeId: string,
    data: {
      feeName?: string;
      amount?: number;
      currency?: CurrencyType;
      exchangeRate?: number;
      note?: string;
    }
  ) {
    return prisma.$transaction(async tx => {
      const target = await findFee(tx, feeId);
      if (!target) throw new Error('费用条目不存在');
      const { fee } = target;
      if (fee.isPaid) throw new Error('已结清条目已被锁定，如需修改请先撤销结清');
      const note = data.note ?? fee.note;
      const where = { id: feeId };
      if (target.kind === 'container') {
        const rates = await tx.waybill.findFirst({
          where: { containerId: target.fee.containerId, orderType: 'SEA_FCL' },
          orderBy: { id: 'asc' },
          select: { usdRate: true, phpRate: true },
        });
        const pricing = editFeePrice(feePriceSnapshot(fee), data, rates);
        return tx.containerFee.update({ where, data: { ...pricing, note } });
      }
      const pricing = editFeePrice(feePriceSnapshot(fee), data, target.fee.waybill);
      const updated = await tx.waybillFee.update({ where, data: { ...pricing, note, feeName: data.feeName || target.fee.feeName } });
      await this.recalculateWaybillTotals(tx, target.fee.waybillId);
      return updated;
    });
  }

  async addWaybillFee(
    waybillId: string,
    data: {
      feeName: string;
      feeDirection: FeeDirection;
      amount: number;
      currency?: CurrencyType;
      exchangeRate?: number;
      note?: string;
      containerFeeSubject?: ContainerFeeSubject;
    }
  ) {
    const waybill = await prisma.waybill.findUnique({
      where: { id: waybillId },
      select: { usdRate: true, phpRate: true, orderType: true, containerId: true },
    });

    const pricing = priceFee({ amount: data.amount, currency: data.currency ?? 'CNY', exchangeRate: data.exchangeRate }, waybill);

    // FCL fulfillment charges have a single authoritative ContainerFee row.
    if (waybill?.orderType === 'SEA_FCL' && waybill.containerId && data.containerFeeSubject) {
      const cFee = await prisma.containerFee.create({
        data: {
          containerId: waybill.containerId,
          feeSubject: data.containerFeeSubject,
          feeDirection: data.feeDirection || 'PAYABLE',
          ...pricing,
          note: data.note,
        },
      });
      return cFee;
    }

    return prisma.$transaction(async tx => {
      const fee = await tx.waybillFee.create({
        data: { waybillId, feeName: data.feeName, feeDirection: data.feeDirection, ...pricing, note: data.note },
      });
      await this.recalculateWaybillTotals(tx, waybillId);
      return fee;
    });
  }

  async deleteWaybillFee(feeId: string) {
    return prisma.$transaction(async tx => {
      const target = await findFee(tx, feeId);
      if (!target) return null;
      if (target.fee.isPaid) throw new Error('已结清条目已被锁定，严禁直接删除');
      const where = { id: feeId };
      if (target.kind === 'container') {
        await tx.containerFee.delete({ where });
        if (target.mirror) {
          await tx.waybillFee.delete({ where });
          await this.recalculateWaybillTotals(tx, target.mirror.waybillId);
        }
      } else {
        await tx.waybillFee.delete({ where });
        await this.recalculateWaybillTotals(tx, target.fee.waybillId);
      }
      return true;
    });
  }

  async addWaybillAttachment(
    waybillId: string,
    data: {
      attachmentType: AttachmentType;
      fileUrl: string;
      fileName?: string;
      fileSize?: number;
      fileType?: string;
    }
  ) {
    return prisma.waybillAttachment.create({
      data: {
        waybillId,
        attachmentType: data.attachmentType || 'OTHER',
        fileUrl: data.fileUrl,
        fileName: data.fileName,
        fileSize: data.fileSize,
        fileType: data.fileType,
      },
    });
  }

  async deleteWaybillAttachment(attachmentId: string) {
    return prisma.waybillAttachment.delete({ where: { id: attachmentId } });
  }

  private async recalculateWaybillTotals(tx: Prisma.TransactionClient, waybillId: string) {
    const waybill = await tx.waybill.findUnique({
      where: { id: waybillId },
      include: { items: true, fees: true },
    });
    if (!waybill) return;

    const financials = calculateWaybillFinancials({
      orderType: waybill.orderType,
      isFixedPrice: waybill.isFixedPrice,
      fixedPriceAmount: waybill.fixedPriceAmount ? Number(waybill.fixedPriceAmount) : undefined,
      settlementCurrency: waybill.settlementCurrency,
      currentReceivableAmount: waybill.receivableAmount ? Number(waybill.receivableAmount) : undefined,
      usdRate: waybill.usdRate ? Number(waybill.usdRate) : undefined,
      phpRate: waybill.phpRate ? Number(waybill.phpRate) : undefined,
      items: waybill.items as any,
      fees: waybill.fees as any,
    });

    await tx.waybill.update({
      where: { id: waybillId },
      data: {
        receivableAmount: financials.receivableAmount,
        payableAmount: financials.payableAmount,
        profitAmount: financials.profitAmount,
        rawReceivableAmount: financials.rawReceivableAmount,
      },
    });
  }
}
