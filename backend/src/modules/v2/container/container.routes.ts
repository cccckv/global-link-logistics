import { FastifyInstance } from 'fastify';
import { ContainerV2Service, CreateContainerInput } from './container.service';
import { LifecycleError } from '../lifecycle-policy';
import { ContainerStatus, ContainerFeeSubject, ContainerReturnStatus, FeeDirection, CurrencyType, Prisma } from '@prisma/client';
import { authorize } from '../../../lib/auth';
import { JWTPayload } from '../../../lib/jwt';
import { UserRoleEnum } from '@prisma/client';

const containerService = new ContainerV2Service();
const INTERNAL_ROLES = ['ADMIN', 'SALES', 'FINANCE'];

const returnFields = {
  returnStatus: (value: unknown) => Object.values(ContainerReturnStatus).some(status => status === value),
  hasExtraCharge: (value: unknown) => typeof value === 'boolean',
  extraChargeReason: isNullableString,
  extraChargeProofUrl: isNullableString,
  returnAppointmentDate: isNullableReturnDate,
  actualReturnDate: isNullableReturnDate,
};

function isNullableString(value: unknown): boolean {
  return value === null || typeof value === 'string';
}

function isNullableReturnDate(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(value)) return false;
  const day = value.slice(0, 10);
  const utcDay = new Date(day);
  return Number.isFinite(Date.parse(value)) && Number.isFinite(utcDay.getTime()) && utcDay.toISOString().startsWith(day);
}

export async function containerV2Routes(fastify: FastifyInstance) {
  // List containers (Internal only)
  fastify.get<{
    Querystring: {
      status?: ContainerStatus;
      search?: string;
      originPort?: string;
      destinationPort?: string;
      missingBookingFee?: string;
      page?: number;
      limit?: number;
    };
  }>(
    '/',
    {
      preHandler: [fastify.authenticate, authorize(INTERNAL_ROLES)],
    },
    async (request, reply) => {
      try {
        const res = await containerService.getContainers(request.query);
        return reply.send({ success: true, ...res });
      } catch (err: any) {
        return reply.code(500).send({ success: false, error: err.message });
      }
    }
  );

  // Get container details (Internal only)
  fastify.get<{
    Params: { id: string };
  }>(
    '/:id',
    {
      preHandler: [fastify.authenticate, authorize(INTERNAL_ROLES)],
    },
    async (request, reply) => {
      try {
        const container = await containerService.getContainerById(request.params.id);
        if (!container) {
          return reply.code(404).send({ success: false, error: 'Container not found' });
        }
        return reply.send({ success: true, data: container });
      } catch (err: any) {
        return reply.code(500).send({ success: false, error: err.message });
      }
    }
  );

  // Create container (Internal only)
  fastify.post<{
    Body: CreateContainerInput;
  }>(
    '/',
    {
      preHandler: [fastify.authenticate, authorize(INTERNAL_ROLES)],
    },
    async (request, reply) => {
      try {
        const created = await containerService.createContainer(request.body, { id: (request.user as JWTPayload).userId, role: (request.user as JWTPayload).userRole as UserRoleEnum });
        return reply.code(201).send({ success: true, data: created });
      } catch (err: any) {
        if (err.code === 'P2002') {
          return reply.code(400).send({ success: false, error: '柜号已存在' });
        }
        return reply.code(500).send({ success: false, error: err.message });
      }
    }
  );

  // Update container (Support PATCH, PUT and POST for proxy compatibility) (Internal only)
  const updateContainerHandler = async (request: any, reply: any) => {
    try {
      const updated = await containerService.updateContainer(request.params.id, request.body as any, { id: request.user.userId, role: request.user.userRole });
      return reply.send({ success: true, data: updated });
    } catch (err: any) {
      if (err instanceof LifecycleError) return reply.code(err.statusCode).send({ success: false, code: err.code, error: err.message });
      return reply.code(500).send({ success: false, error: err.message });
    }
  };

  const internalHandler = { preHandler: [fastify.authenticate, authorize(INTERNAL_ROLES)] };

  fastify.patch('/:id', internalHandler, updateContainerHandler);
  fastify.put('/:id', internalHandler, updateContainerHandler);
  fastify.post('/:id/update', internalHandler, updateContainerHandler);
  fastify.post('/:id', internalHandler, updateContainerHandler);

  // Add container fee (Internal only)
  fastify.post<{
    Params: { id: string };
    Body: {
      feeSubject: ContainerFeeSubject;
      amount: number;
      currency?: CurrencyType;
      exchangeRate?: number;
      feeDirection?: FeeDirection;
      note?: string;
    };
  }>(
    '/:id/fees',
    internalHandler,
    async (request, reply) => {
      try {
        const fee = await containerService.addContainerFee(request.params.id, request.body);
        return reply.code(201).send({ success: true, data: fee });
      } catch (err: any) {
        return reply.code(500).send({ success: false, error: err.message });
      }
    }
  );

  // Delete container fee (Internal only)
  fastify.delete<{
    Params: { feeId: string };
  }>(
    '/fees/:feeId',
    internalHandler,
    async (request, reply) => {
      try {
        await containerService.deleteContainerFee(request.params.feeId);
        return reply.send({ success: true, message: 'Fee deleted' });
      } catch (err: any) {
        return reply.code(500).send({ success: false, error: err.message });
      }
    }
  );

  // Settle container fee (Internal only)
  fastify.post<{
    Params: { feeId: string };
    Body: {
      paymentMethod: string;
      paymentNote?: string;
      paidBy?: string;
    };
  }>(
    '/fees/:feeId/settle',
    internalHandler,
    async (request, reply) => {
      try {
        const fee = await containerService.settleContainerFee(request.params.feeId, request.body);
        return reply.send({ success: true, data: fee });
      } catch (err: any) {
        return reply.code(500).send({ success: false, error: err.message });
      }
    }
  );

  // Unsettle container fee (Internal only)
  fastify.post<{
    Params: { feeId: string };
  }>(
    '/fees/:feeId/unsettle',
    internalHandler,
    async (request, reply) => {
      try {
        const fee = await containerService.unsettleContainerFee(request.params.feeId);
        return reply.send({ success: true, data: fee });
      } catch (err: any) {
        return reply.code(500).send({ success: false, error: err.message });
      }
    }
  );

  // Delete container (Internal only)
  fastify.delete<{
    Params: { id: string };
  }>(
    '/:id',
    internalHandler,
    async (request, reply) => {
      try {
        const outcome = await containerService.deleteContainer(request.params.id);
        if (outcome === 'has-history') return reply.code(409).send({ success: false, error: 'Container has transport history and cannot be deleted' });
        if (outcome === 'not-found') return reply.code(404).send({ success: false, error: 'Container not found' });
        return reply.send({ success: true, message: 'Container deleted' });
      } catch (err: any) {
        return reply.code(500).send({ success: false, error: err.message });
      }
    }
  );

  fastify.patch<{ Params: { id: string }; Body: unknown }>(
    '/:id/return-status',
    internalHandler,
    async (request, reply) => {
      const { body } = request;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return reply.code(400).send({ success: false, error: 'Invalid return payload' });
      }
      const fields = Object.entries(body);
      if (!fields.length || fields.some(([key, value]) => !Object.hasOwn(returnFields, key) ||
        !returnFields[key as keyof typeof returnFields](value))) {
        return reply.code(400).send({ success: false, error: 'Invalid return fields' });
      }
      try {
        const updated = await containerService.updateReturnInfo(request.params.id, body);
        return reply.send({ success: true, data: updated });
      } catch (err) {
        if (err instanceof LifecycleError) return reply.code(err.statusCode).send({ success: false, code: err.code, error: err.message });
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
          return reply.code(404).send({ success: false, error: 'Container not found' });
        }
        throw err;
      }
    }
  );
}
