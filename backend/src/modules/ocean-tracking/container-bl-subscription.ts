import type { BatchSubscriptionResult, OceanTrackingProvider, SubscriptionInput } from './provider';

type ContainerFields = {
  readonly id: string;
  readonly containerNo?: string | null;
  readonly blNumber?: string | null;
};

type SpecifiedContainerBlInput = SubscriptionInput & {
  readonly type: 'BL';
  readonly specifiedContainer: string;
};

export function prepareContainerBlSubscription(
  container: ContainerFields,
  carrierCode: string | null | undefined,
): SpecifiedContainerBlInput | null {
  const containerNo = container.containerNo?.trim();
  const blNumber = container.blNumber?.trim();
  const carrier = carrierCode?.trim().toUpperCase();
  if (!container.id.trim() || !blNumber || !containerNo || !/^[A-Za-z]{4}[0-9]{7}$/.test(containerNo) || !carrier) {
    return null;
  }
  // The official SINO example does not verify the combined specified-container payload.
  if (carrier === 'SINO' || carrier === 'AUTO') return null;

  return {
    localKey: container.id,
    type: 'BL',
    number: blNumber,
    carrier,
    specifiedContainer: containerNo.toUpperCase(),
  };
}

export async function submitContainerBlSubscription(
  provider: Pick<OceanTrackingProvider, 'listCarriers' | 'subscribe'>,
  container: ContainerFields,
  carrierCode: string | null | undefined,
): Promise<BatchSubscriptionResult | null> {
  const input = prepareContainerBlSubscription(container, carrierCode);
  if (!input) return null;

  const carriers = await provider.listCarriers();
  if (!carriers.some(({ code }) => code === input.carrier)) return null;

  return provider.subscribe(input);
}
