import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { LocalCarriers } from './local-carriers';
import { authorize } from '../../lib/auth';
import { getUserFromRequest } from '../../lib/jwt';
import { lookupCustomerWaybillContainer, lookupCustomerWaybillTimeline } from './customer-lookup';
import { parseImportRows } from './import-service';
import { buildOceanTrackingImportTemplate, OCEAN_TRACKING_WORKBOOK_MAX_BYTES, OceanTrackingWorkbookError,
  parseOceanTrackingWorkbook } from './import-workbook';
import { OceanProviderError, OceanTrackingProvider } from './provider';
import { OceanTrackingError, OceanTrackingService } from './service';

const trackingPath = '/api/v2/ocean-tracking';
const previewPath = `${trackingPath}/import/preview`;

type OceanTrackingPushItem = {
  readonly id: string;
  readonly [key: string]: unknown;
};

async function readWorkbook(request: FastifyRequest): Promise<Buffer> {
  const contentType = request.headers['content-type'];
  if (!Buffer.isBuffer(request.body) || !contentType) throw new OceanTrackingError(400, '请上传 .xlsx 文件');
  let form: FormData;
  try {
    form = await new Response(Uint8Array.from(request.body), { headers: { 'content-type': contentType } }).formData();
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new OceanTrackingError(400, '文件上传格式不正确');
  }
  const uploads = [...form];
  if (uploads.length > 1) throw new OceanTrackingError(413, '每次只能上传一个 Excel 文件');
  const file = form.get('file');
  if (!file || typeof file === 'string' || !/\.xlsx$/i.test(file.name)) throw new OceanTrackingError(400, '请上传 .xlsx 文件');
  if (file.size > OCEAN_TRACKING_WORKBOOK_MAX_BYTES) throw new OceanTrackingError(413, 'Excel 文件不能超过 5 MiB');
  return Buffer.from(await file.arrayBuffer());
}

export async function oceanTrackingRoutes(app: FastifyInstance, options: {
  service?: OceanTrackingService; pushToken?: string;
}) {
  const db = options.service ? undefined : new PrismaClient();
  const provider = new OceanTrackingProvider({
    companyCode: process.env.OCEAN_TRACKING_COMPANY_CODE ?? '', secret: process.env.OCEAN_TRACKING_SECRET ?? '',
  }, db ? new LocalCarriers(db) : undefined);
  let refreshing: Promise<void> | undefined;
  const refresh = () => refreshing ??= provider.refreshCarrierDirectory().catch(() => {
    app.log.warn('Carrier directory synchronization failed; keeping last successful list');
  }).finally(() => { refreshing = undefined; });
  const syncEnabled = db && process.env.OCEAN_TRACKING_COMPANY_CODE && process.env.OCEAN_TRACKING_SECRET;
  if (syncEnabled) app.addHook('onReady', async () => { await refresh(); });
  const carrierTimer = syncEnabled ? setInterval(refresh, 5 * 60_000) : undefined;
  carrierTimer?.unref();
  const service = options.service ?? new OceanTrackingService(db ?? new PrismaClient(), provider);
  const pushToken = options.pushToken ?? process.env.OCEAN_TRACKING_PUSH_TOKEN;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  const pushTokenDigest = pushToken && pushToken.length >= 32 ? digest(pushToken) : undefined;
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof OceanTrackingError || error instanceof OceanTrackingWorkbookError) {
      return reply.code(error.statusCode).send({ error: error.message });
    }
    if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE' && request.routeOptions.url === previewPath) {
      return reply.code(413).send({ error: 'Excel 文件不能超过 5 MiB' });
    }
    if (error instanceof OceanProviderError) return reply.code(503).send({ error: '海运数据暂不可用，请稍后重试' });
    if (error.validation) return reply.code(400).send({ error: '请求参数不正确' });
    return reply.code(error.statusCode ?? 500).send({ error: error.statusCode === 401 ? '请先登录' : '请求处理失败' });
  });
  const read = [app.authenticate, authorize(['ADMIN', 'SALES', 'FINANCE'])];
  const write = [app.authenticate, authorize(['ADMIN', 'SALES'])];
  app.get(`${trackingPath}/carriers`, { onRequest: write }, async () => ({ data: await service.listCarriers() }));
  app.get(`${trackingPath}/import/template`, { onRequest: write }, async (_request, reply) => {
    const workbook = await buildOceanTrackingImportTemplate(await service.listCarriers());
    return reply.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', 'attachment; filename="ocean-tracking-import.xlsx"').send(workbook);
  });
  app.register(async preview => {
    // The streaming multipart parser can emit an unhandled file error on a truncated body.
    preview.removeContentTypeParser('multipart/form-data');
    preview.addContentTypeParser('multipart/form-data', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
    preview.post(previewPath, { onRequest: write, bodyLimit: OCEAN_TRACKING_WORKBOOK_MAX_BYTES + 64 * 1024 }, async request => {
      const workbook = await parseOceanTrackingWorkbook(await readWorkbook(request));
      if (!workbook.rows.length) return { data: workbook };
      const codes = new Set((await service.listCarriers()).map(carrier => carrier.code));
      return { data: { rows: workbook.rows.map(row => {
        if (!row.carrier || row.carrier === 'AUTO' || codes.has(row.carrier)) return row;
        return { ...row, issues: [...row.issues, {
          severity: 'error', code: 'unsupported_carrier', field: 'carrier', message: '船司代码不在支持清单中',
        }] };
      }) } };
    });
  });
  app.post(`${trackingPath}/import/submit`, { onRequest: write }, async request => ({
    data: { rows: await service.subscriptions.submit(parseImportRows(request.body)) },
  }));
  app.post(`${trackingPath}/import/results`, { onRequest: write }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { data: { rows: await service.subscriptions.results(parseImportRows(request.body)) } };
  });
  app.get<{ Params: { id: string } }>(`${trackingPath}/customer/waybills/:id/container`, {
    preHandler: [app.authenticate, authorize(['USER'])],
    schema: { params: { type: 'object', required: ['id'], properties: {
      id: { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' },
    } } },
  }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { data: await lookupCustomerWaybillContainer(service, getUserFromRequest(request).userId, request.params.id) };
  });
  app.get<{ Params: { id: string } }>(`${trackingPath}/customer/waybills/:id/timeline`, {
    preHandler: [app.authenticate, authorize(['USER'])],
    schema: { params: { type: 'object', required: ['id'], properties: {
      id: { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' },
    } } },
  }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { data: await lookupCustomerWaybillTimeline(service, getUserFromRequest(request).userId, request.params.id) };
  });
  app.get<{ Querystring: { number?: string; containerNo?: string; containerId?: string; unlinked?: boolean; page?: number } }>(
    '/api/v2/ocean-tracking/orders', {
      preHandler: read,
      schema: { querystring: { type: 'object', properties: {
        number: { type: 'string', maxLength: 100 },
        containerNo: { type: 'string', maxLength: 100 },
        containerId: { type: 'string', maxLength: 100 },
        unlinked: { type: 'boolean' },
        page: { type: 'integer', minimum: 1, maximum: 1000000 },
      } } },
    }, async request => ({ data: await service.listOrders({
      ...request.query, page: Math.max(1, Math.trunc(Number(request.query.page) || 1)),
    }) }),
  );
  app.post<{ Body: { readonly containerIds: readonly string[] } }>(`${trackingPath}/containers/summary`, {
    onRequest: read,
    schema: { body: { type: 'object', required: ['containerIds'], properties: {
      containerIds: { type: 'array', maxItems: 100, items: { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' } },
    } } },
  }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { data: await service.summarizeContainers(request.body.containerIds) };
  });
  const base = '/api/v2/ocean-tracking/subscriptions';
  const candidates = `${trackingPath}/containers/:id/bill-candidates`;
  app.get<{ Params: { id: string } }>(candidates, { onRequest: write }, async request => ({ data: await service.subscriptions.billCandidates(request.params.id) }));
  app.post<{ Params: { id: string; subscriptionId: string } }>(`${candidates}/:subscriptionId/bind`, { onRequest: write }, async request => ({ data: await service.subscriptions.bindCandidate(request.params.id, request.params.subscriptionId) }));
  app.get<{ Querystring: { search?: string } }>(base, { preHandler: read,
    schema: { querystring: { type: 'object', properties: { search: { type: 'string', maxLength: 200 } } } },
  }, async request => ({ data: await service.list(request.query.search) }));
  app.post(base, { preHandler: write }, async request => ({ data: await service.create(request.body) }));
  app.get<{ Params: { id: string } }>(`${base}/:id`, { preHandler: read }, async request => ({ data: await service.get(request.params.id) }));
  app.post<{ Params: { id: string } }>(`${base}/:id/reconcile`, { preHandler: write }, async request => ({ data: await service.reconcile(request.params.id) }));
  app.get(`${base}/:id/position`, { preHandler: read }, async (_request, reply) =>
    reply.code(503).send({ error: '船位查询暂未开放' }));
  app.post<{ Body: OceanTrackingPushItem[] }>('/api/integrations/ocean-tracking/events', {
    bodyLimit: 1024 * 1024,
    onRequest: async (request, reply) => {
      const token = request.headers['x-ocean-tracking-push-token'];
      if (!pushTokenDigest) return reply.code(503).send({ error: '推送鉴权未配置' });
      if (typeof token !== 'string' || !timingSafeEqual(pushTokenDigest, digest(token))) {
        return reply.code(401).send({ error: '推送鉴权失败' });
      }
    },
    preValidation: async (request, reply) => {
      const body: unknown = request.body;
      if (!Array.isArray(body) || body.length < 1 || body.length > 100 || body.some(item =>
        typeof item !== 'object' || item === null || Array.isArray(item) ||
        typeof (item as Record<string, unknown>).id !== 'string')) {
        return reply.code(400).send({ error: '回调参数不正确' });
      }
    },
    schema: { body: { type: 'array', minItems: 1, maxItems: 100,
      items: { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 1, maxLength: 128, pattern: '^\\S+$' } } },
    } },
  }, async request => {
    await service.receive(request.body.map(item => ({ id: item.id, payload: item })));
    return { code: 200, type: 'S', message: null, time: new Date().toISOString().slice(0, 19).replace('T', ' ') };
  });
  app.addHook('onClose', async () => {
    if (carrierTimer) clearInterval(carrierTimer);
    await refreshing;
    await service.subscriptions.waitForBatchDetails();
    await db?.$disconnect();
  });
}
