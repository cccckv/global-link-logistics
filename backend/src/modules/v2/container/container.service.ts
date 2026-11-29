import { LifecycleError } from '../lifecycle-policy';
import { applyContainerTransition, truncateWaybills } from '../lifecycle-storage';
import { PrismaClient, ContainerStatus, ContainerFeeSubject, FeeDirection, CurrencyType } from '@prisma/client';
import { parseNullableDate } from '../waybill/waybill.service';
import { saveTransportVersion, lockTransportContainer, matchesTransportIdentity, savedTransportIdentity } from '../../ocean-tracking/transport-storage';
import type { UserRoleEnum } from '@prisma/client';

const prisma = new PrismaClient();

export interface CreateContainerInput {
  containerNo: string;
  containerType?: string;
  blNumber?: string;
  carrier?: string;
  vesselVoyage?: string;
  mmsi?: string;
  imo?: string;
  originPort?: string;
  destinationPort?: string;
  bookingChannel?: string;
  customsChannel?: string;
  clearanceChannel?: string;
  truckingChannel?: string;
  truckPlateNo?: string;
  driverName?: string;
  driverPhone?: string;
  truckingDate?: Date | string;
  destArrivedDate?: Date | string;
  loadingDate?: Date | string;
  sailingDate?: Date | string;
  eta?: Date | string;
  clearanceDate?: Date | string;
  inspectStatus?: string;
  note?: string;
}

export class ContainerV2Service {
  async createContainer(data: CreateContainerInput, actor?: { id: string; role: UserRoleEnum }) {
    const createData: any = { ...data, status: 'LOADING' };
    delete createData.waybills;
    if ('loadingDate' in data) createData.loadingDate = parseNullableDate(data.loadingDate) || undefined;
    if ('sailingDate' in data) createData.sailingDate = parseNullableDate(data.sailingDate) || undefined;
    if ('eta' in data) createData.eta = parseNullableDate(data.eta) || undefined;
    if ('clearanceDate' in data) createData.clearanceDate = parseNullableDate(data.clearanceDate) || undefined;
    if ('truckingDate' in data) createData.truckingDate = parseNullableDate(data.truckingDate) || undefined;
    if ('destArrivedDate' in data) createData.destArrivedDate = parseNullableDate(data.destArrivedDate) || undefined;

    return prisma.$transaction(async tx => {
      const container = await tx.containerMaster.create({ data: createData });
      await saveTransportVersion(tx, container, { source: 'CONTAINER_SAVE', actorId: actor && ['ADMIN', 'SALES'].includes(actor.role) ? actor.id : undefined });
      return container;
    });
  }

  async getContainers(params?: {
    status?: ContainerStatus;
    search?: string;
    originPort?: string;
    destinationPort?: string;
    missingBookingFee?: string;
    returnStatus?: string;
    hasExtraCharge?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, Number(params?.page) || 1);
    const limit = Math.max(1, Number(params?.limit) || 20);
    const skip = (page - 1) * limit;

    const where: any = {};
    if (params?.status) where.status = params.status;
    if (params?.originPort) where.originPort = params.originPort;
    if (params?.destinationPort) where.destinationPort = params.destinationPort;
    if (params?.returnStatus) where.returnStatus = params.returnStatus;
    if (params?.hasExtraCharge === 'true') where.hasExtraCharge = true;
    if (params?.hasExtraCharge === 'false') where.hasExtraCharge = false;

    if (params?.missingBookingFee === 'true') {
      where.fees = {
        none: {
          feeSubject: 'BOOKING_FEE',
          amount: { gt: 0 },
        },
      };
    } else if (params?.missingBookingFee === 'false') {
      where.fees = {
        some: {
          feeSubject: 'BOOKING_FEE',
          amount: { gt: 0 },
        },
      };
    }

    if (params?.search) {
      const q = params.search;
      where.OR = [
        { containerNo: { contains: q, mode: 'insensitive' } },
        { blNumber: { contains: q, mode: 'insensitive' } },
        { carrier: { contains: q, mode: 'insensitive' } },
        { vesselVoyage: { contains: q, mode: 'insensitive' } },
        { bookingChannel: { contains: q, mode: 'insensitive' } },
        { clearanceChannel: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [data, total, statusCounts, missingBookingFeeCount] = await Promise.all([
      prisma.containerMaster.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          fees: true,
          attachments: true,
          _count: { select: { waybills: true } },
          waybills: {
            select: {
              id: true,
              waybillNo: true,
              userMark: true,
              totalPieces: true,
              totalPayableCbm: true,
              totalReceivableCbm: true,
              receivableAmount: true,
              status: true,
            },
          },
        },
      }),
      prisma.containerMaster.count({ where }),
      prisma.containerMaster.groupBy({
        by: ['status'],
        _count: { id: true },
      }),
      prisma.containerMaster.count({
        where: {
          fees: {
            none: {
              feeSubject: 'BOOKING_FEE',
              amount: { gt: 0 },
            },
          },
        },
      }),
    ]);

    const countsMap = statusCounts.reduce((acc, curr) => {
      acc[curr.status] = curr._count.id;
      return acc;
    }, {} as Record<string, number>);

    return {
      data,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
      counts: {
        ...countsMap,
        missingBookingFee: missingBookingFeeCount,
      },
    };
  }

  async getContainerById(id: string) {
    return prisma.containerMaster.findUnique({
      where: { id },
      include: {
        fees: { orderBy: { createdAt: 'asc' } },
        attachments: { orderBy: { uploadedAt: 'desc' } },
        waybills: {
          include: {
            items: true,
            fees: true,
          },
        },
      },
    });
  }

  async updateContainer(id: string, data: Partial<CreateContainerInput> & {
    status?: ContainerStatus;
    confirmSharedRollback?: boolean;
  }, actor?: { id: string; role: UserRoleEnum }) {
    const { status, confirmSharedRollback, ...fields } = data;
    const updateData: any = { ...fields };
    delete updateData.waybills;
    if ('loadingDate' in data) updateData.loadingDate = parseNullableDate(data.loadingDate);
    if ('sailingDate' in data) updateData.sailingDate = parseNullableDate(data.sailingDate);
    if ('eta' in data) updateData.eta = parseNullableDate(data.eta);
    if ('clearanceDate' in data) updateData.clearanceDate = parseNullableDate(data.clearanceDate);
    if ('truckingDate' in data) updateData.truckingDate = parseNullableDate(data.truckingDate);
    if ('destArrivedDate' in data) updateData.destArrivedDate = parseNullableDate(data.destArrivedDate);

    return prisma.$transaction(async tx => {
      if (!await lockTransportContainer(tx, id)) throw new LifecycleError('CONTAINER_NOT_FOUND', 'Container not found', 404);
      // Compute totalShippingDays if both dates exist
      const current = await tx.containerMaster.findUniqueOrThrow({ where: { id } });
      const lDate = updateData.loadingDate === undefined ? current.loadingDate : updateData.loadingDate;
      const cDate = updateData.clearanceDate === undefined ? current.clearanceDate : updateData.clearanceDate;
      if (lDate && cDate) {
        const diffTime = Math.abs(new Date(cDate).getTime() - new Date(lDate).getTime());
        updateData.totalShippingDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      }

      if (status !== undefined) Object.assign(updateData, await applyContainerTransition(tx, {
        current, proposed: { ...current, ...updateData }, requested: status, confirmSharedRollback, role: actor?.role,
      }));

      const saved = await tx.containerMaster.update({ where: { id }, data: updateData, include: { fees: true, waybills: true } });
      if (!matchesTransportIdentity(savedTransportIdentity(current), saved)) {
        await saveTransportVersion(tx, saved, {
          source: 'CONTAINER_SAVE', actorId: actor && ['ADMIN', 'SALES'].includes(actor.role) ? actor.id : undefined,
        });
      }

      return saved;
    });
  }

  async addContainerFee(containerId: string, feeData: {
    feeSubject: ContainerFeeSubject;
    feeDirection?: FeeDirection;
    amount: number;
    currency?: CurrencyType;
    exchangeRate?: number;
    note?: string;
  }) {
    const rate = feeData.exchangeRate || 1.0;
    const cny = feeData.amount * rate;
    return prisma.containerFee.create({
      data: {
        containerId,
        feeSubject: feeData.feeSubject,
        feeDirection: feeData.feeDirection || 'PAYABLE',
        amount: feeData.amount,
        currency: feeData.currency || 'CNY',
        exchangeRate: rate,
        amountInCny: cny,
        note: feeData.note,
      },
    });
  }

  async deleteContainerFee(feeId: string) {
    return prisma.containerFee.delete({ where: { id: feeId } });
  }

  async settleContainerFee(
    feeId: string,
    data: {
      paymentMethod: string;
      paymentNote?: string;
      paidBy?: string;
    }
  ) {
    return prisma.containerFee.update({
      where: { id: feeId },
      data: {
        isPaid: true,
        paidAt: new Date(),
        paymentMethod: data.paymentMethod,
        paymentNote: data.paymentNote,
        paidBy: data.paidBy || '财务',
      },
    });
  }

  async unsettleContainerFee(feeId: string) {
    return prisma.containerFee.update({
      where: { id: feeId },
      data: {
        isPaid: false,
        paidAt: null,
        paymentMethod: null,
        paymentNote: null,
        paidBy: null,
      },
    });
  }

  async deleteContainer(id: string): Promise<'deleted' | 'has-history' | 'not-found'> {
    return prisma.$transaction(async tx => {
      if (!await lockTransportContainer(tx, id)) return 'not-found';
      if (await tx.containerTransportVersion.count({ where: { containerId: id } })) return 'has-history';
      const attached = await tx.waybill.findMany({ where: { containerId: id }, select: { id: true, status: true } });
      const rollback = attached.filter(waybill => waybill.status !== 'DRAFT' && waybill.status !== 'CANCELLED');
      await truncateWaybills(tx, { ids: rollback.map(waybill => waybill.id), target: 'INBOUND', isSea: true });
      await tx.waybill.updateMany({ where: { containerId: id }, data: { containerId: null, containerTransportVersionId: null } });
      await tx.containerMaster.delete({ where: { id } });
      return 'deleted';
    });
  }

  async updateReturnInfo(id: string, data: any) {
    const current = await prisma.containerMaster.findUnique({ where: { id }, select: { status: true, returnStatus: true } });
    if (!current) throw new LifecycleError('CONTAINER_NOT_FOUND', 'Container not found', 404);
    if (data.returnStatus === 'PENDING' && current.status !== 'COMPLETED') {
      throw new LifecycleError('RETURN_PREREQUISITE_MISSING', 'Container must be completed before return', 409);
    }
    const updateData: any = {};
    if (data.returnStatus !== undefined) updateData.returnStatus = data.returnStatus;
    if (data.hasExtraCharge !== undefined) updateData.hasExtraCharge = data.hasExtraCharge;
    if (data.extraChargeReason !== undefined) updateData.extraChargeReason = data.extraChargeReason;
    if (data.extraChargeProofUrl !== undefined) updateData.extraChargeProofUrl = data.extraChargeProofUrl;
    if (data.returnAppointmentDate !== undefined) updateData.returnAppointmentDate = parseNullableDate(data.returnAppointmentDate);
    if (data.actualReturnDate !== undefined) updateData.actualReturnDate = parseNullableDate(data.actualReturnDate);

    return prisma.containerMaster.update({
      where: { id },
      data: updateData,
    });
  }
}
