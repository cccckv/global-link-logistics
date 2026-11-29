import { LifecycleError } from '../lifecycle-policy';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { WaybillV2Service, CreateWaybillInput, type UpdateWaybillInput } from './waybill.service';
import { getCustomerWaybillMarks, sanitizeWaybillForCustomer } from './customer-waybill-projection';
import { waybillExportService, WaybillExportOptions } from './waybill-export.service';
import { ShipmentType, WaybillStatus, type Prisma } from '@prisma/client';
import { authorize } from '../../../lib/auth';
import { JWTPayload } from '../../../lib/jwt';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const waybillService = new WaybillV2Service();
const INTERNAL_ROLES = ['ADMIN', 'SALES', 'FINANCE'];

function subscriptionActor(actor: JWTPayload): string | undefined {
  return actor.userRole === 'ADMIN' || actor.userRole === 'SALES' ? actor.userId : undefined;
}

export async function waybillV2Routes(fastify: FastifyInstance) {
  // List waybills with filters & customer isolation
  fastify.get<{
    Querystring: {
      orderType?: ShipmentType;
      status?: WaybillStatus;
      search?: string;
      containerId?: string;
      containerNo?: string;
      userMark?: string;
      originWarehouse?: string;
      destinationCountry?: string;
      destinationPort?: string;
      forwarderChannel?: string;
      customsType?: string;
      unassignedOnly?: boolean | string;
      overseasKeyword?: string;
      dateType?: 'createdAt' | 'inboundDate' | 'loadingDate' | 'sailingDate' | 'eta' | 'signedDate';
      startDate?: string;
      endDate?: string;
      page?: number;
      limit?: number;
    };
  }>(
    '/',
    {
      preHandler: [fastify.authenticate],
    },
    async (request, reply) => {
      try {
        const user = request.user as JWTPayload;
        const queryParams: any = { ...request.query };

        // 普通用户数据隔离拦截
        if (user && user.userRole === 'USER') {
          const allowedMarks = await getCustomerWaybillMarks(prisma, user.userId);
          if (allowedMarks.length === 0) {
            return reply.send({
              success: true,
              data: [],
              pagination: { total: 0, page: 1, limit: Number(queryParams.limit) || 20, totalPages: 0 },
              counts: { ALL: 0, DRAFT: 0, INBOUND: 0, LOADED: 0, IN_TRANSIT: 0, CUSTOMS: 0, DISPATCHING: 0, DELIVERED: 0 },
            });
          }

          // 强制限定在用户绑定的唛头列表中
          queryParams.userMarks = allowedMarks;
        }

        const res = await waybillService.getWaybills(queryParams);

        // 如果是普通用户，对列表结果进行脱敏过滤 (移除同行渠道、应付成本等)
        if (user && user.userRole === 'USER') {
          const sanitizedData = res.data.map(sanitizeWaybillForCustomer);

          return reply.send({
            success: true,
            data: sanitizedData,
            pagination: res.pagination,
            counts: res.counts,
          });
        }

        return reply.send({ success: true, ...res });
      } catch (err: any) {
        return reply.code(500).send({ success: false, error: err.message });
      }
    }
  );

  // Get waybill details (with customer data isolation and desensitization)
  fastify.get<{
    Params: { id: string };
  }>(
    '/:id',
    {
      preHandler: [fastify.authenticate],
    },
    async (request, reply) => {
      try {
        const user = request.user as JWTPayload;
        const waybill = await waybillService.getWaybillById(request.params.id);
        if (!waybill) {
          return reply.code(404).send({ success: false, error: '运单未找到' });
        }

        // 普通用户唛头归属校验与脱敏
        if (user && user.userRole === 'USER') {
          const allowedMarks = await getCustomerWaybillMarks(prisma, user.userId);
          if (!allowedMarks.includes(waybill.userMark)) {
            return reply.code(403).send({ success: false, error: '权限不足：无权查看该运单' });
          }
          return reply.send({ success: true, data: sanitizeWaybillForCustomer(waybill) });
        }

        return reply.send({ success: true, data: waybill });
      } catch (err: any) {
        return reply.code(500).send({ success: false, error: err.message });
      }
    }
  );

  // Create new waybill (Internal only)
  fastify.post<{
    Body: CreateWaybillInput;
  }>(
    '/',
    {
      preHandler: [fastify.authenticate, authorize(INTERNAL_ROLES)],
    },
    async (request, reply) => {
      try {
        const waybill = await waybillService.createWaybill(request.body);
        return reply.code(201).send({ success: true, data: waybill });
      } catch (err: any) {
        return reply.code(500).send({ success: false, error: err.message });
      }
    }
  );

  // Update waybill (Internal only)
  const updateWaybillHandler = async (request: FastifyRequest<{
    Params: { id: string }; Body: UpdateWaybillInput;
  }>, reply: FastifyReply) => {
    try {
      const body = request.body;
      if (!body || ['containerTransportVersionId', 'containerTransportVersion', 'containerMaster'].some(key => Object.hasOwn(body, key)) ||
        (body.containerId !== undefined && body.containerId !== null && (typeof body.containerId !== 'string' || !body.containerId.trim()))) {
        return reply.code(400).send({ success: false, error: 'Invalid container assignment fields' });
      }
      const updated = await waybillService.updateWaybill(request.params.id, body, { subscriptionActorId: subscriptionActor(request.user as JWTPayload), role: (request.user as JWTPayload).userRole });
      return reply.send({ success: true, data: updated });
    } catch (err: any) {
      if (err instanceof LifecycleError) return reply.code(err.statusCode).send({ success: false, code: err.code, error: err.message });
      return reply.code(500).send({ success: false, error: err.message });
    }
  };

  const updatePreHandler = { preHandler: [fastify.authenticate, authorize(INTERNAL_ROLES)] };

  const updateRoute = {
    Params: { id: '' }, Body: {} as UpdateWaybillInput,
  };
  fastify.patch<typeof updateRoute>('/:id', updatePreHandler, updateWaybillHandler);
  fastify.put<typeof updateRoute>('/:id', updatePreHandler, updateWaybillHandler);
  fastify.post<typeof updateRoute>('/:id/update', updatePreHandler, updateWaybillHandler);
  fastify.post<typeof updateRoute>('/:id', updatePreHandler, updateWaybillHandler);

  fastify.post<{
    Params: { id: string };
    Body: { containerId?: string; containerNo?: string; blNumber?: string; carrier?: string; loadingDate?: string; inboundDate?: string; status?: WaybillStatus; expressNo?: string; items?: Array<Prisma.WaybillItemUncheckedCreateWithoutWaybillInput>; originPort?: string; destinationPort?: string };
  }>('/:id/assign-fcl-container', { preHandler: [fastify.authenticate, authorize(INTERNAL_ROLES)] }, async (request, reply) => {
    try {
      const data = request.body;
      if (!data.containerId && !data.containerNo?.trim()) return reply.code(400).send({ success: false, error: 'containerNo is required when creating a container' });
      if (data.carrier !== undefined && typeof data.carrier !== 'string') return reply.code(400).send({ success: false, error: 'carrier must be a string' });
      const actor = request.user as JWTPayload;
      const updated = await waybillService.createAndBindFclContainer({ ...data, waybillId: request.params.id, actorId: actor.userId, authorizedActorId: subscriptionActor(actor), containerNo: data.containerNo || '' });
      return reply.send({ success: true, data: updated });
    } catch (err: any) {
      if (err instanceof LifecycleError) return reply.code(err.statusCode).send({ success: false, code: err.code, error: err.message });
      return reply.code(400).send({ success: false, error: err.message });
    }
  });

  // Batch assign container (Internal only)
  fastify.post<{
    Body: {
      waybillIds: string[];
      containerId: string;
      loadingDate?: string;
      status?: WaybillStatus;
    };
  }>(
    '/batch-assign-container',
    {
      preHandler: [fastify.authenticate, authorize(INTERNAL_ROLES)],
    },
    async (request, reply) => {
      try {
        const { waybillIds, containerId, loadingDate, status } = request.body;
        const res = await waybillService.batchAssignContainer({ waybillIds, containerId, loadingDate, status, authorizedActorId: subscriptionActor(request.user as JWTPayload) });
        return reply.send({ success: true, updatedCount: res.count });
      } catch (err: any) {
        if (err instanceof LifecycleError) return reply.code(err.statusCode).send({ success: false, code: err.code, error: err.message });
        return reply.code(500).send({ success: false, error: err.message });
      }
    }
  );

  // Delete waybill (Internal only)
  fastify.delete<{
    Params: { id: string };
  }>(
    '/:id',
    {
      preHandler: [fastify.authenticate, authorize(INTERNAL_ROLES)],
    },
    async (request, reply) => {
      try {
        await waybillService.deleteWaybill(request.params.id);
        return reply.send({ success: true, message: 'Waybill deleted' });
      } catch (err: any) {
        return reply.code(500).send({ success: false, error: err.message });
      }
    }
  );

  // Export waybills to Excel with item breakdown & column selection
  fastify.post<{
    Body: WaybillExportOptions;
  }>(
    '/export',
    {
      preHandler: [fastify.authenticate],
    },
    async (request, reply) => {
      try {
        const user = request.user as JWTPayload;
        const body: WaybillExportOptions = { ...request.body };

        // 普通用户数据隔离拦截
        if (user && user.userRole === 'USER') {
          const allowedMarks = await getCustomerWaybillMarks(prisma, user.userId);
          if (allowedMarks.length === 0) {
            return reply.code(400).send({ success: false, error: '您暂未绑定任何客户唛头，无法导出运单' });
          }
        }

        const { buffer, count, filename } = await waybillExportService.exportWaybillsToExcel(body, user);
        const encodedFilename = encodeURIComponent(filename);

        return reply
          .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
          .header('Content-Disposition', `attachment; filename*=UTF-8''${encodedFilename}`)
          .header('X-Export-Count', String(count))
          .send(buffer);
      } catch (err: any) {
        fastify.log.error(err);
        return reply.code(400).send({ success: false, error: err.message || '导出运单失败' });
      }
    }
  );
}
