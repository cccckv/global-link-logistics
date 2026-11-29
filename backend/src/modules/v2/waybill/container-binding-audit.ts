import { PrismaClient } from '@prisma/client';

const mode = process.argv[2];
const url = mode === '--isolated' ? process.env.TODO3_TEST_DATABASE_URL
  : mode === '--requested' ? process.env.CONTAINER_BINDING_AUDIT_DATABASE_URL : undefined;
if (!url) throw new Error('Specify --isolated with TODO3_TEST_DATABASE_URL or --requested with CONTAINER_BINDING_AUDIT_DATABASE_URL');
if (mode === '--isolated') {
  const target = new URL(url);
  if (target.hostname !== '127.0.0.1' || target.pathname !== '/todo3_qa' ||
    !/^todo3_test_[a-f0-9]{32}$/.test(target.searchParams.get('schema') ?? '')) {
    throw new Error('Expected a disposable Todo 3 database and test schema');
  }
}

const db = new PrismaClient({ datasourceUrl: url });
async function main() {
  const report = await db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const [setting] = await tx.$queryRaw<{ readOnly: string }[]>`SELECT current_setting('transaction_read_only') AS "readOnly"`;
    const containers = await tx.$queryRaw<{
      containerId: string; containerNo: string; waybillIds: string[];
      duplicateFcl: boolean; mixedFcl: boolean; unversionedWaybillIds: string[];
    }[]>`
      WITH bindings AS (
        SELECT "containerId", array_agg(id ORDER BY id) AS "waybillIds",
          count(*) FILTER (WHERE "orderType" = 'SEA_FCL') > 1 AS "duplicateFcl",
          bool_or("orderType" = 'SEA_FCL') AND bool_or("orderType" <> 'SEA_FCL') AS "mixedFcl",
          coalesce(array_agg(id ORDER BY id) FILTER (WHERE "containerTransportVersionId" IS NULL), ARRAY[]::text[]) AS "unversionedWaybillIds"
        FROM "Waybill" WHERE "containerId" IS NOT NULL GROUP BY "containerId"
      )
      SELECT b.*, c."containerNo" FROM bindings b JOIN "ContainerMaster" c ON c.id = b."containerId"
      WHERE "duplicateFcl" OR "mixedFcl" OR cardinality("unversionedWaybillIds") > 0
      ORDER BY b."containerId"`;
    return { mode: mode.slice(2), readOnly: setting.readOnly === 'on', containers };
  });
  console.log(JSON.stringify(report, null, 2));
}
void main().catch(() => {
  console.error('Container binding audit failed');
  process.exitCode = 1;
}).finally(() => db.$disconnect());
