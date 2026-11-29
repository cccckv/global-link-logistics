import type { ContainerMaster, PrismaClient, Waybill, WaybillAttachment, WaybillFee, WaybillItem } from '@prisma/client';

export async function getCustomerWaybillMarks(db: Pick<PrismaClient, 'user'>, userId: string): Promise<string[]> {
  if (typeof userId !== 'string' || !userId.trim()) return [];
  const user = await db.user.findFirst({
    where: { id: userId, userRole: 'USER', deletedAt: null },
    select: { shippingMarks: true },
  });
  return user?.shippingMarks.filter(mark => mark.trim().length > 0) ?? [];
}

function projectWaybillItem(item: WaybillItem) {
  return {
    id: item.id,
    itemIndex: item.itemIndex,
    trackingNumber: item.trackingNumber,
    productName: item.productName,
    quantity: item.quantity,
    estimatedQuantity: item.estimatedQuantity,
    estimatedLength: item.estimatedLength,
    estimatedWidth: item.estimatedWidth,
    estimatedHeight: item.estimatedHeight,
    estimatedWeight: item.estimatedWeight,
    estimatedVolume: item.estimatedVolume,
    length: item.length,
    width: item.width,
    height: item.height,
    receivableVolume: item.receivableVolume,
    unitWeight: item.unitWeight,
    totalWeight: item.totalWeight,
    receivableCurrency: item.receivableCurrency,
    receivableUnitPrice: item.receivableUnitPrice,
  };
}

function projectWaybillFee(fee: WaybillFee) {
  return {
    id: fee.id,
    feeDirection: fee.feeDirection,
    feeName: fee.feeName,
    amount: fee.amount,
    currency: fee.currency,
    amountInCny: fee.amountInCny,
    isPaid: fee.isPaid,
    paidAt: fee.paidAt,
  };
}

function projectWaybillAttachment(attachment: WaybillAttachment) {
  return {
    id: attachment.id,
    attachmentType: attachment.attachmentType,
    fileUrl: attachment.fileUrl,
    fileName: attachment.fileName,
    fileSize: attachment.fileSize,
    fileType: attachment.fileType,
    uploadedAt: attachment.uploadedAt,
  };
}

function projectContainerMaster(container: ContainerMaster) {
  return {
    containerNo: container.containerNo,
    containerType: container.containerType,
    originPort: container.originPort,
    destinationPort: container.destinationPort,
    loadingDate: container.loadingDate,
    sailingDate: container.sailingDate,
    eta: container.eta,
    clearanceDate: container.clearanceDate,
    status: container.status,
  };
}

type CustomerWaybillSource = Waybill & {
  readonly items?: readonly WaybillItem[];
  readonly fees?: readonly WaybillFee[];
  readonly attachments?: readonly WaybillAttachment[];
  readonly containerMaster?: ContainerMaster | null;
  readonly baseReceivable?: number;
};

export function sanitizeWaybillForCustomer(waybill: CustomerWaybillSource) {
  return {
    id: waybill.id,
    waybillNo: waybill.waybillNo,
    orderType: waybill.orderType,
    status: waybill.status,
    userMark: waybill.userMark,
    originWarehouse: waybill.originWarehouse,
    destinationCountry: waybill.destinationCountry,
    destinationPort: waybill.destinationPort,
    expressNo: waybill.expressNo,
    voyageNumber: waybill.voyageNumber,
    airWaybillNo: waybill.airWaybillNo,
    recipientName: waybill.recipientName,
    recipientPhone: waybill.recipientPhone,
    recipientCompany: waybill.recipientCompany,
    recipientAddress: waybill.recipientAddress,
    recipientRegion: waybill.recipientRegion,
    overseasName: waybill.overseasName,
    overseasPhone: waybill.overseasPhone,
    overseasCompany: waybill.overseasCompany,
    overseasAddress: waybill.overseasAddress,
    overseasRegion: waybill.overseasRegion,
    inboundDate: waybill.inboundDate,
    loadingDate: waybill.loadingDate,
    sailingDate: waybill.sailingDate,
    eta: waybill.eta,
    clearanceDate: waybill.clearanceDate,
    signedDate: waybill.signedDate,
    totalPieces: waybill.totalPieces,
    totalReceivableCbm: waybill.totalReceivableCbm,
    totalWeightKg: waybill.totalWeightKg,
    receivableAmount: waybill.receivableAmount,
    settlementCurrency: waybill.settlementCurrency,
    rawReceivableAmount: waybill.rawReceivableAmount,
    isFixedPrice: waybill.isFixedPrice,
    fixedPriceAmount: waybill.fixedPriceAmount,
    isFreightSettled: waybill.isFreightSettled,
    createdAt: waybill.createdAt,
    updatedAt: waybill.updatedAt,
    baseReceivable: waybill.baseReceivable,
    items: waybill.items?.map(projectWaybillItem),
    fees: waybill.fees?.filter(fee => fee.feeDirection === 'RECEIVABLE').map(projectWaybillFee),
    attachments: waybill.attachments?.map(projectWaybillAttachment),
    containerMaster: waybill.containerMaster ? projectContainerMaster(waybill.containerMaster) : waybill.containerMaster,
  };
}
