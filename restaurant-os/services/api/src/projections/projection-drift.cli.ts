import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { ProjectionDriftService } from './projection-drift.service';

/** Explicit read-only operator process; no HTTP server or schedulers. */
async function main() {
  const [tenantId, branchId, output, pageSizeText = '500'] =
    process.argv.slice(2);
  if (!tenantId || !branchId || !output)
    throw new Error(
      'Usage: projection-drift.cli.ts TENANT_ID BRANCH_ID OUTPUT_JSON [PAGE_SIZE_1_TO_500]',
    );
  const config = new ConfigService(process.env);
  const context = new TenantContextService(config);
  const prisma = new PrismaService(config, context);
  try {
    const result = await context.runWithTenant(tenantId, async () => {
      const branch = await prisma.branch.findFirst({
        where: { tenantId, id: branchId },
        select: { id: true },
      });
      if (!branch)
        throw new Error('Branch does not belong to requested tenant');
      return new ProjectionDriftService(prisma).inspectPaged(
        { tenantId, branchId },
        Number(pageSizeText),
      );
    });
    // No report is written when snapshot/query/transaction budget fails.
    writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`);
    console.log(
      JSON.stringify({
        status: result.status,
        diagnostics: result.diagnostics,
      }),
    );
    if (result.status !== 'CONSISTENT') process.exitCode = 2;
  } finally {
    await prisma.onModuleDestroy();
  }
}
void main().catch((error: unknown) => {
  console.error(
    error instanceof Error
      ? error.message
      : 'Projection drift inspection failed',
  );
  process.exitCode = 1;
});
