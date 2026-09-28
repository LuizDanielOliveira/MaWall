import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import {
  DeliveryLegacyRunsInventory,
  type LegacyRunsReport,
} from './legacy-runs-inventory';
import {
  DeliveryLegacyRunsMaterializer,
  LEGACY_MATERIALIZE_DEFAULT_GROUPS,
  LEGACY_MATERIALIZE_MAX_GROUPS,
  type LegacyMaterializeReport,
} from './legacy-runs-materialize';

/**
 * CLI DO LEGADO DA CORRIDA (Entregas V3: inventario no 5.0, materializacao no
 * 5.8).
 *
 *   pnpm --filter api delivery:legacy-runs --tenant=<id> [--dry-run] [--max=<n>]
 *   pnpm --filter api delivery:legacy-runs --tenant=<id> \
 *       --apply --confirm-tenant=<id> [--max=<n>]
 *
 * DRY-RUN E O PADRAO, e e SO LEITURA: o inventario do 5.0 (aberto, ambiguo,
 * fechado, por filial) e, junto, o PLANO da materializacao — os grupos que o
 * `--apply` criaria e os ambiguos que ele deixaria de fora. Nenhuma transacao,
 * nenhuma trava.
 *
 * `--apply` materializa (`legacy-runs-materialize.ts`): uma `DeliveryRun` por
 * grupo aberto e nao ambiguo, grupo a grupo, sob trava. Exige
 * `--confirm-tenant` IGUAL a `--tenant` (o tenant nomeado duas vezes, como no
 * reparo da conclusao fisica) e imprime, depois, o inventario de novo — o
 * numero que a regra de retirada do adaptador acompanha. Rodar o dry-run
 * antes, e nunca contra producao sem autorizacao por escrito.
 *
 * O ESCOPO E O DO TENANT: o trabalho roda sob `runWithTenant` e o guard
 * continua exigindo `tenantId = <tenant>` em toda consulta, inclusive no SQL
 * cru. Nada atravessa tenants.
 *
 * O relatorio sai em JSON no stdout, sem dado pessoal: ids, contagens e a
 * saida de cada grupo. Com grupo que falhou, o processo termina com codigo 1
 * depois de imprimir o relatorio inteiro.
 */
export type LegacyRunsCliArguments = {
  tenantId: string;
  mode: 'dry-run' | 'apply';
  confirmTenant: string | null;
  max: number;
};

/** Dry-run: o inventario do 5.0 com o plano da materializacao junto. */
export type LegacyRunsDryRunReport = LegacyRunsReport & {
  materialization: LegacyMaterializeReport;
};

/** Apply: o que foi materializado e o inventario DEPOIS. */
export type LegacyRunsApplyReport = {
  mode: 'apply';
  tenantId: string;
  materialization: LegacyMaterializeReport;
  after: LegacyRunsReport;
};

export type LegacyRunsCliReport =
  LegacyRunsDryRunReport | LegacyRunsApplyReport;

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
      const flag = raw.slice(2);
      if (flags.has(flag)) throw new Error(`Argumento duplicado: --${flag}`);
      flags.add(flag);
      continue;
    }
    const key = raw.slice(2, separator);
    const value = raw.slice(separator + 1).trim();
    if (!key || !value) throw new Error(`Argumento invalido: ${raw}`);
    if (values.has(key)) throw new Error(`Argumento duplicado: --${key}`);
    values.set(key, value);
  }
  for (const flag of flags) {
    if (flag !== 'dry-run' && flag !== 'apply') {
      throw new Error(`Opcao desconhecida: --${flag}`);
    }
  }
  for (const key of values.keys()) {
    if (!['tenant', 'confirm-tenant', 'max'].includes(key)) {
      throw new Error(`Opcao desconhecida: --${key}`);
    }
  }
  if (flags.has('apply') && flags.has('dry-run')) {
    throw new Error('Escolha --apply OU --dry-run, nunca os dois.');
  }
  const tenantId = values.get('tenant');
  if (!tenantId) throw new Error('--tenant=<id> e obrigatorio.');
  const mode = flags.has('apply') ? 'apply' : 'dry-run';
  const confirmTenant = values.get('confirm-tenant') ?? null;
  if (mode === 'apply' && confirmTenant !== tenantId) {
    throw new Error(
      '--apply exige --confirm-tenant=<id> igual a --tenant (a materializacao nomeia o tenant duas vezes).',
    );
  }
  if (mode === 'dry-run' && confirmTenant !== null) {
    throw new Error('--confirm-tenant so faz sentido com --apply.');
  }
  const rawMax = values.get('max');
  const max =
    rawMax === undefined ? LEGACY_MATERIALIZE_DEFAULT_GROUPS : Number(rawMax);
  if (
    !Number.isSafeInteger(max) ||
    max < 1 ||
    max > LEGACY_MATERIALIZE_MAX_GROUPS
  ) {
    throw new Error(
      `--max precisa ser um inteiro de 1 a ${LEGACY_MATERIALIZE_MAX_GROUPS}.`,
    );
  }
  return { tenantId, mode, confirmTenant, max };
}

export interface LegacyRunsInfra {
  inventory: Pick<DeliveryLegacyRunsInventory, 'run'>;
  materializer: Pick<DeliveryLegacyRunsMaterializer, 'run'>;
  tenantContext: Pick<TenantContextService, 'runWithTenant'>;
  close(): Promise<void>;
}

export async function runLegacyRunsCli(
  argv: readonly string[],
  createInfra: () => Promise<LegacyRunsInfra> = createLegacyRunsInfra,
): Promise<LegacyRunsCliReport> {
  const options = parseLegacyRunsArguments(argv);
  const infra = await createInfra();
  try {
    const report = await infra.tenantContext.runWithTenant(
      options.tenantId,
      async (): Promise<LegacyRunsCliReport> => {
        if (options.mode === 'dry-run') {
          const inventory = await infra.inventory.run({
            tenantId: options.tenantId,
          });
          const materialization = await infra.materializer.run(options);
          return { ...inventory, materialization };
        }
        const materialization = await infra.materializer.run(options);
        const after = await infra.inventory.run({ tenantId: options.tenantId });
        return {
          mode: 'apply',
          tenantId: options.tenantId,
          materialization,
          after,
        };
      },
    );
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.stderr.write(
      options.mode === 'dry-run'
        ? '[delivery-legacy-runs] DRY-RUN: so leitura, nada foi gravado. Para materializar: --apply --confirm-tenant=<id>.\n'
        : `[delivery-legacy-runs] APPLY: ${report.materialization.totals.materialize} grupo(s) materializado(s), ${report.materialization.totals.failed} falha(s).\n`,
    );
    if (report.materialization.totals.failed > 0) process.exitCode = 1;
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
    materializer: new DeliveryLegacyRunsMaterializer(prisma),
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
        : 'Erro desconhecido no legado da corrida';
    process.stderr.write(`[delivery-legacy-runs] ${message}\n`);
    process.exitCode = 1;
  });
}
