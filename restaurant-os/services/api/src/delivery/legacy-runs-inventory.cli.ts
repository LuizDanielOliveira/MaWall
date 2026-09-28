import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import {
  DeliveryLegacyRunsInventory,
  type LegacyRunsReport,
} from './legacy-runs-inventory';

/**
 * CLI DO INVENTARIO DO LEGADO DA CORRIDA (Entregas V3, 5.0) — SO LEITURA.
 *
 *   pnpm --filter api delivery:legacy-runs --tenant=<id> [--dry-run]
 *
 * O ESCOPO E O DO TENANT, como no reparo da conclusao fisica: `--tenant` e
 * obrigatorio, o trabalho roda sob `runWithTenant` e o guard continua exigindo
 * `tenantId = <tenant>` em toda consulta, inclusive no SQL cru. Nada
 * atravessa tenants.
 *
 * `--apply` (a materializacao dos grupos em `DeliveryRun`) e o subpasso 5.8 e
 * e RECUSADO aqui com mensagem, nunca ignorado: quem pediu para aplicar
 * precisa saber que nada foi aplicado.
 *
 * O relatorio sai em JSON no stdout, sem dado pessoal: ids de filial,
 * contagens e a saida mais antiga do legado aberto.
 */
export type LegacyRunsCliArguments = { tenantId: string };

export function parseLegacyRunsArguments(
  argv: readonly string[],
): LegacyRunsCliArguments {
  const flags = new Set<string>();
  const values = new Map<string, string>();
  for (const raw of argv) {
    if (!raw.startsWith('--')) {
      throw new Error(`Argumento invalido: ${raw}`);
    }
    const separator = raw.indexOf('=');
    if (separator === -1) {
      flags.add(raw.slice(2));
      continue;
    }
    const key = raw.slice(2, separator);
    const value = raw.slice(separator + 1).trim();
    if (!key || !value) throw new Error(`Argumento invalido: ${raw}`);
    if (values.has(key)) throw new Error(`Argumento duplicado: --${key}`);
    values.set(key, value);
  }
  if (flags.has('apply')) {
    throw new Error(
      '--apply (materializar os grupos legados) ainda nao existe: e o subpasso 5.8. Este comando so conta (--dry-run).',
    );
  }
  for (const flag of flags) {
    if (flag !== 'dry-run') throw new Error(`Opcao desconhecida: --${flag}`);
  }
  for (const key of values.keys()) {
    if (key !== 'tenant') throw new Error(`Opcao desconhecida: --${key}`);
  }
  const tenantId = values.get('tenant');
  if (!tenantId) throw new Error('--tenant=<id> e obrigatorio.');
  return { tenantId };
}

export interface LegacyRunsInfra {
  inventory: Pick<DeliveryLegacyRunsInventory, 'run'>;
  tenantContext: Pick<TenantContextService, 'runWithTenant'>;
  close(): Promise<void>;
}

export async function runLegacyRunsCli(
  argv: readonly string[],
  createInfra: () => Promise<LegacyRunsInfra> = createLegacyRunsInfra,
): Promise<LegacyRunsReport> {
  const options = parseLegacyRunsArguments(argv);
  const infra = await createInfra();
  try {
    const report = await infra.tenantContext.runWithTenant(
      options.tenantId,
      () => infra.inventory.run({ tenantId: options.tenantId }),
    );
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.stderr.write(
      '[delivery-legacy-runs] DRY-RUN: so leitura, nada foi gravado.\n',
    );
    return report;
  } finally {
    await infra.close();
  }
}

async function createLegacyRunsInfra(): Promise<LegacyRunsInfra> {
  const config = new ConfigService(process.env);
  const tenantContext = new TenantContextService(config);
  const prisma = new PrismaService(config, tenantContext);
  await prisma.onModuleInit();
  return {
    inventory: new DeliveryLegacyRunsInventory(prisma),
    tenantContext,
    close: () => prisma.onModuleDestroy(),
  };
}

/* istanbul ignore next -- entrada de processo; specs chamam as funcoes exportadas */
if (require.main === module) {
  runLegacyRunsCli(process.argv.slice(2)).catch((error: unknown) => {
    const message =
      error instanceof Error
        ? error.message
        : 'Erro desconhecido no inventario';
    process.stderr.write(`[delivery-legacy-runs] ${message}\n`);
    process.exitCode = 1;
  });
}
