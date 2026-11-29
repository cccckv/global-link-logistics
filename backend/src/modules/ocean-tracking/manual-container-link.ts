import { Prisma, PrismaClient } from '@prisma/client';
import type { OceanTrackingSubscription } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { authorize } from '../../lib/auth';

const whiteSpace = '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
const normalize = (value: string | null) => value?.trim().replace(/[a-z]/g, letter => letter.toUpperCase()) ?? '';
const folded = (column: Prisma.Sql) => Prisma.sql`upper(btrim(coalesce(${column}, ''), ${whiteSpace}) COLLATE "C")`;
const isContainerNumber = (value: string) => /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(value);

function containerEvidence(row: Pick<OceanTrackingSubscription, 'type' | 'number' | 'specified' | 'detail'>) {
  if (row.type !== 'BL' && row.type !== 'BK' && row.type !== 'CN') return null;
  const numbers = new Set<string>();
  const explicit = normalize(row.type === 'CN' ? row.number : row.specified);
  if (explicit) numbers.add(explicit);

  const detail = row.detail;
  if (detail && typeof detail === 'object' && !Array.isArray(detail) && 'containers' in detail) {
    if (!Array.isArray(detail.containers)) return null;
    for (const box of detail.containers) {
      if (!box || typeof box !== 'object' || Array.isArray(box) || typeof box.number !== 'string') return null;
      numbers.add(normalize(box.number));
    }
  }
  return [...numbers].every(isContainerNumber) ? numbers : null;
}

type LocalContainer = { readonly id: string; readonly containerNo: string; readonly blNumber: string | null };
type LinkCheck = { readonly kind: 'ready'; readonly container: LocalContainer } |
  { readonly kind: 'blocked'; readonly status: 404 | 409; readonly error: string };

const conflict = (error: string): LinkCheck => ({ kind: 'blocked', status: 409, error });

async function checkLink(tx: Prisma.TransactionClient, id: string): Promise<LinkCheck> {
  const row = await tx.oceanTrackingSubscription.findUnique({ where: { id } });
  if (!row) return { kind: 'blocked', status: 404, error: '订阅不存在' };
  if (row.containerId !== null) return conflict('订阅已关联货柜，不能覆盖已有绑定');
  if (row.state !== 'ACTIVE' || !row.billId?.trim()) return conflict('订阅尚未确认，不能绑定');

  const evidence = containerEvidence(row);
  const number = evidence?.size === 1 ? [...evidence][0] : undefined;
  if (!number || !normalize(row.number)) return conflict('订阅没有明确且一致的单柜号，不能绑定');

  const containers = await tx.$queryRaw<LocalContainer[]>`
    SELECT "id", "containerNo", "blNumber" FROM "ContainerMaster"
    WHERE ${folded(Prisma.sql`"containerNo"`)} = ${number} LIMIT 2`;
  if (!containers.length) return conflict('本地没有该柜号的货柜，请先核对货柜主档');
  const [container] = containers;
  if (containers.length !== 1 || !container) return conflict('本地存在多个相同柜号，不能绑定');

  const localBill = normalize(container.blNumber);
  if (row.type === 'BL' && localBill && localBill !== normalize(row.number)) {
    return conflict('本地提单号与订阅提单号不一致，不能绑定');
  }

  if (row.type !== 'CN') {
    const ticket = normalize(row.number);
    const siblings = await tx.$queryRaw<Pick<OceanTrackingSubscription, 'type' | 'number' | 'specified' | 'detail'>[]>`
      SELECT "type", "number", "specified", "detail" FROM "OceanTrackingSubscription"
      WHERE "id" <> ${id} AND "type" = ${row.type} AND "state" NOT IN ('REJECTED', 'DUPLICATE')
        AND ${folded(Prisma.sql`"number"`)} = ${ticket}`;
    if (siblings.some(sibling => {
      const boxes = containerEvidence(sibling);
      return !boxes?.size || [...boxes].some(box => box !== number);
    })) return conflict('同票订阅涉及不同柜号或柜号不明确，不能绑定');

    const bill = row.type === 'BL' ? ticket : localBill;
    if (bill) {
      const sameBill = await tx.$queryRaw<{ readonly id: string }[]>`
        SELECT "id" FROM "ContainerMaster" WHERE "id" <> ${container.id}
          AND ${folded(Prisma.sql`"blNumber"`)} = ${bill} LIMIT 1`;
      if (sameBill.length) return conflict('本地提单对应多个货柜，不能绑定');
    }
  }

  const occupied = await tx.oceanTrackingSubscription.findFirst({
    where: { containerId: container.id }, select: { id: true },
  });
  return occupied ? conflict('目标货柜已有订阅绑定，不能覆盖') : { kind: 'ready', container };
}

const path = '/api/v2/ocean-tracking/subscriptions/:id/manual-link';
const idSchema = { type: 'string', minLength: 1, maxLength: 100 } as const;
const params = { type: 'object', required: ['id'], properties: { id: idSchema } } as const;
const body = { type: 'object', required: ['containerId'], properties: { containerId: idSchema } } as const;

export async function manualContainerLinkRoutes(app: FastifyInstance, options: { readonly db?: PrismaClient }) {
  const db = options.db ?? new PrismaClient();
  if (!options.db) app.addHook('onClose', () => db.$disconnect());
  const onRequest = [app.authenticate, authorize(['ADMIN', 'SALES'])];
  app.get<{ Params: { readonly id: string } }>(path, { onRequest, schema: { params } }, async (request, reply) => {
    const check = await db.$transaction(tx => checkLink(tx, request.params.id), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
    if (check.kind === 'blocked') return reply.code(check.status).send({ error: check.error });
    return { data: check.container };
  });
  app.post<{ Params: { readonly id: string }; Body: { readonly containerId: string } }>(path, {
    onRequest, schema: { params, body },
  }, async (request, reply) => {
    const { id } = request.params;
    try {
      const result = await db.$transaction(async tx => {
        const check = await checkLink(tx, id);
        if (check.kind === 'blocked') return check;
        if (check.container.id !== request.body.containerId) return conflict('匹配货柜已变更，请重新核对');
        const updated = await tx.oceanTrackingSubscription.updateMany({
          where: { id, containerId: null }, data: { containerId: check.container.id },
        });
        return updated.count === 1 ? check : conflict('订阅已发生变更，请重新核对');
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      if (result.kind === 'blocked') return reply.code(result.status).send({ error: result.error });
      return { data: { containerId: result.container.id } };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        return reply.code(409).send({ error: '订阅或货柜已发生并发变更，请重新核对' });
      }
      throw error;
    }
  });
}
