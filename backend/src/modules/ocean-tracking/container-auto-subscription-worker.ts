import type { FastifyInstance } from 'fastify';
import { LocalCarriers } from './local-carriers';
import { Prisma, PrismaClient, type ContainerAutoSubscriptionClaim } from '@prisma/client';
import { submitContainerBlSubscription } from './container-bl-subscription';
import { OceanProviderError, OceanTrackingProvider, type BatchSubscriptionResult } from './provider';
import { OceanTrackingService } from './service';
import {
  beginAutoSubscriptionClaim, coversContainer, findOceanBlOverlap, lockOceanSubscriptionScope,
  lockTransportContainer, matchesTransportIdentity, recordAutoSubscriptionOutcome,
} from './transport-storage';

const readCommitted = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted };
const staleSubmissionMs = 5 * 60_000;
const batchSize = 10;

type AutoProvider = Pick<OceanTrackingProvider, 'listCarriers' | 'subscribe'>;

export class ContainerAutoSubscriptionWorker {
  constructor(
    private readonly db: PrismaClient,
    private readonly provider: AutoProvider,
    private readonly reconcile: (id: string) => Promise<unknown>,
  ) {}

  async process(reportFailure: (error: unknown) => void) {
    await this.db.containerAutoSubscriptionClaim.updateMany({
      where: { state: 'SUBMITTING', updatedAt: { lt: new Date(Date.now() - staleSubmissionMs) } },
      data: { state: 'UNKNOWN' },
    });
    const claims = await this.db.containerAutoSubscriptionClaim.findMany({
      where: { state: { in: ['PENDING', 'UNKNOWN'] } }, orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }], take: batchSize,
    });
    for (const claim of claims) {
      try {
        const subscriptionId = claim.state === 'UNKNOWN' ? await this.reconcileUnknown(claim) : await this.deliver(claim);
        if (subscriptionId) await this.reconcile(subscriptionId);
      } catch (error) {
        reportFailure(error);
      }
    }
  }

  private async reconcileUnknown(claim: ContainerAutoSubscriptionClaim): Promise<string | undefined> {
    return this.db.$transaction(async tx => {
      await lockOceanSubscriptionScope(tx, claim.carrierCode, claim.billOfLading);
      const { subscriptions } = await findOceanBlOverlap(tx, claim.carrierCode, claim.billOfLading, claim.actualContainerNo);
      const confirmed = subscriptions.find(row => coversContainer(row, claim.actualContainerNo));
      if (confirmed && await recordAutoSubscriptionOutcome(tx, claim.id, { kind: 'subscribed', subscriptionId: confirmed.id })) {
        return confirmed.id;
      }
      await tx.containerAutoSubscriptionClaim.updateMany({ where: { id: claim.id, state: 'UNKNOWN' }, data: { updatedAt: new Date() } });
      return undefined;
    }, readCommitted);
  }

  private async reserve(claim: ContainerAutoSubscriptionClaim): Promise<{ containerId: string; subscriptionId?: string } | undefined> {
    return this.db.$transaction(async tx => {
      const version = await tx.containerTransportVersion.findUniqueOrThrow({ where: { id: claim.transportVersionId } });
      await lockTransportContainer(tx, version.containerId);
      const container = await tx.containerMaster.findUniqueOrThrow({ where: { id: version.containerId } });
      if (!matchesTransportIdentity(claim, container)) {
        await tx.containerAutoSubscriptionClaim.updateMany({
          where: { id: claim.id, state: 'PENDING' }, data: { state: 'CANCELLED' },
        });
        return undefined;
      }
      if (await beginAutoSubscriptionClaim(tx, claim.id)) return { containerId: version.containerId };
      const resolved = await tx.containerAutoSubscriptionClaim.findUniqueOrThrow({ where: { id: claim.id } });
      if (resolved.state === 'SUBSCRIBED' && resolved.subscriptionId) {
        return { containerId: version.containerId, subscriptionId: resolved.subscriptionId };
      }
      // Rotate blocked claims so one unresolved overlap cannot starve the queue.
      await tx.containerAutoSubscriptionClaim.updateMany({ where: { id: claim.id, state: 'PENDING' }, data: { updatedAt: new Date() } });
      return undefined;
    }, readCommitted);
  }

  private async submit(claim: ContainerAutoSubscriptionClaim): Promise<BatchSubscriptionResult | null> {
    try {
      return await submitContainerBlSubscription(this.provider, {
        id: claim.id, containerNo: claim.actualContainerNo, blNumber: claim.billOfLading,
      }, claim.carrierCode);
    } catch (error) {
      if (error instanceof OceanProviderError && error.kind === 'rejected') return null;
      return { localKey: claim.id, kind: 'unknown' };
    }
  }

  private async deliver(claim: ContainerAutoSubscriptionClaim): Promise<string | undefined> {
    const reservation = await this.reserve(claim);
    if (!reservation) return undefined;
    if (reservation.subscriptionId) return reservation.subscriptionId;
    const containerId = reservation.containerId;
    // reserve() has committed; all provider input below comes from the immutable claim.
    const result = await this.submit(claim);
    if (!result || (result.localKey === claim.id && result.kind === 'rejected')) {
      await recordAutoSubscriptionOutcome(this.db, claim.id, { kind: 'rejected' });
      return undefined;
    }
    if (result.localKey === claim.id && result.kind === 'success' && result.billId.trim()) {
      return this.persistSuccess(claim, containerId, result.billId);
    }
    // A provider duplicate alone does not prove this specific container is covered.
    await recordAutoSubscriptionOutcome(this.db, claim.id, { kind: 'unknown' });
    return undefined;
  }

  private async persistSuccess(claim: ContainerAutoSubscriptionClaim, containerId: string, billId: string): Promise<string | undefined> {
    try {
      return await this.db.$transaction(async tx => {
        await lockOceanSubscriptionScope(tx, claim.carrierCode, claim.billOfLading);
        const existing = await tx.oceanTrackingSubscription.findUnique({ where: { billId } });
        const { subscriptions } = await findOceanBlOverlap(tx, claim.carrierCode, claim.billOfLading, claim.actualContainerNo);
        if (existing && !subscriptions.some(row => row.id === existing.id && coversContainer(row, claim.actualContainerNo))) {
          await recordAutoSubscriptionOutcome(tx, claim.id, { kind: 'unknown' });
          return undefined;
        }
        const subscription = existing ?? await tx.oceanTrackingSubscription.create({ data: {
          shipmentKey: `auto-container:${claim.id}`, containerId, type: 'BL', number: claim.billOfLading,
          carrier: claim.carrierCode, specified: claim.actualContainerNo, billId, state: 'ACTIVE',
        } });
        if (await recordAutoSubscriptionOutcome(tx, claim.id, { kind: 'subscribed', subscriptionId: subscription.id })) {
          return subscription.id;
        }
        // Another worker already reconciled it; do not leave an unlinked subscription.
        if (!existing) throw new Error('Automatic claim no longer accepts its subscription');
        return undefined;
      }, readCommitted);
    } catch (error) {
      await recordAutoSubscriptionOutcome(this.db, claim.id, { kind: 'unknown' });
      throw error;
    }
  }
}

type WorkerTimer = ReturnType<typeof setInterval>;
type WorkerInstallerDependencies = {
  readonly db?: PrismaClient;
  readonly provider?: OceanTrackingProvider;
  readonly reconcile?: (id: string) => Promise<unknown>;
  readonly schedule?: (callback: () => void, delayMs: number) => WorkerTimer;
  readonly cancel?: (timer: WorkerTimer | undefined) => void;
};

export function installContainerAutoSubscriptionWorker(app: FastifyInstance, dependencies: WorkerInstallerDependencies = {}) {
  if (process.env.OCEAN_TRACKING_AUTO_SUBSCRIBE_ENABLED !== 'true') return;
  const companyCode = process.env.OCEAN_TRACKING_COMPANY_CODE;
  const secret = process.env.OCEAN_TRACKING_SECRET;
  if (!companyCode || !secret) return;
  const db = dependencies.db ?? new PrismaClient();
  const provider = dependencies.provider ?? new OceanTrackingProvider({ companyCode, secret }, new LocalCarriers(db));
  const reconcile = dependencies.reconcile ?? ((id: string) => new OceanTrackingService(db, provider).reconcile(id, true));
  const worker = new ContainerAutoSubscriptionWorker(db, provider, reconcile);
  const reportFailure = () => app.log.error('Container automatic ocean subscription processing failed');
  let running: Promise<void> | undefined;
  let timer: WorkerTimer | undefined;
  app.addHook('onReady', async () => {
    timer = (dependencies.schedule ?? setInterval)(() => {
      if (!running) running = worker.process(reportFailure).catch(reportFailure).finally(() => { running = undefined; });
    }, 5_000);
    timer.unref();
  });
  app.addHook('onClose', async () => {
    (dependencies.cancel ?? clearInterval)(timer);
    await running;
    if (!dependencies.db) await db.$disconnect();
  });
}
