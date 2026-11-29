export type OceanCarrier = {
  readonly code: string;
  readonly name: string;
  readonly nameEn: string | null;
};

type DirectoryReply = { readonly code: number; readonly result: unknown };
type DirectorySnapshot = { readonly fetchedAt: number; readonly carriers: readonly OceanCarrier[] };

const freshForMs = 15 * 60_000;
const fallbackForMs = 24 * 60 * 60_000;

export function parseCarriers(result: unknown): readonly OceanCarrier[] | null {
  if (!Array.isArray(result)) return null;
  const entries: readonly unknown[] = result;
  const carriers = new Map<string, OceanCarrier>();
  for (const entry of entries) {
    if (typeof entry !== 'object' || entry === null || !('carrierCode' in entry) || typeof entry.carrierCode !== 'string') continue;
    const code = entry.carrierCode.trim().toUpperCase();
    if (!code || code === 'AUTO' || carriers.has(code)) continue;
    const nameEn = 'carrierNameEn' in entry && typeof entry.carrierNameEn === 'string' ? entry.carrierNameEn.trim() || null : null;
    const name = 'carrierName' in entry && typeof entry.carrierName === 'string' ? entry.carrierName.trim() : '';
    carriers.set(code, { code, name: name || nameEn || code, nameEn });
  }
  return [...carriers.values()];
}

export class CarrierDirectory {
  private snapshot?: DirectorySnapshot;
  private pending?: Promise<readonly OceanCarrier[] | null>;

  constructor(private readonly fetchDirectory: () => Promise<DirectoryReply>) {}

  async list(): Promise<readonly OceanCarrier[] | null> {
    if (this.snapshot && Date.now() - this.snapshot.fetchedAt < freshForMs) return this.snapshot.carriers;
    this.pending ??= this.refresh().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async refresh(): Promise<readonly OceanCarrier[] | null> {
    const reply = await this.fetchDirectory().catch((error: unknown) => {
      if (error instanceof Error) return null;
      throw error;
    });
    const carriers = reply?.code === 200 ? parseCarriers(reply.result) : null;
    if (carriers !== null) {
      this.snapshot = { fetchedAt: Date.now(), carriers };
      return carriers;
    }
    return this.snapshot && Date.now() - this.snapshot.fetchedAt <= fallbackForMs ? this.snapshot.carriers : null;
  }
}
