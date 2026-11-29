import type { PrismaClient } from '@prisma/client';
import type { OceanCarrier } from './carrier-directory';

export class LocalCarriers {
  constructor(private readonly db: PrismaClient) {}

  list() {
    return this.db.oceanCarrierEntry.findMany({ where: { active: true }, orderBy: { code: 'asc' },
      select: { code: true, name: true, nameEn: true } });
  }

  async refreshIfDue(load: () => Promise<readonly OceanCarrier[]>) {
    const last = await this.db.oceanCarrierEntry.findFirst({ where: { active: true }, orderBy: { syncedAt: 'desc' }, select: { syncedAt: true } });
    if (last && Date.now() - last.syncedAt.getTime() < 86_400_000) return;
    const rows = await load();
    if (!rows.length) throw new Error('Empty upstream carrier directory');
    const syncedAt = new Date();
    await this.db.$transaction([
      ...rows.map(row => this.db.oceanCarrierEntry.upsert({ where: { code: row.code },
        create: { ...row, syncedAt }, update: { ...row, active: true, syncedAt } })),
      this.db.oceanCarrierEntry.updateMany({ where: { active: true, code: { notIn: rows.map(row => row.code) } }, data: { active: false } }),
    ]);
  }
}
