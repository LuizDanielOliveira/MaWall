import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import {
  DeliveryV3RollbackCensus,
  type RollbackCensusReport,
} from './rollback-census';

/**
 * CLI DO CENSO ANTES DO ROLLBACK DE CODIGO DA V3 (Entregas V3, V3-MIG04).
 *
 *   pnpm --filter api delivery:rollback-census --tenant=<id>
 *
 * SO LEITURA, sempre: nao ha `--apply`. O relatorio sai em JSON no stdout,
 * sem dado pessoal (ids de filial e contagens). O codigo de saida e o
 * veredito, para o procedimento poder encadear: 0 = GO (nenhum estado que so
 * a V3 entende), 2 = NO_GO (o relatorio diz quais e onde), 1 = erro.
 *
 * O escopo e o do tenant pedido, como no inventario do legado: o trabalho
 * roda sob `runWithTenant` e o guard exige `tenantId = <tenant>` em toda
 * consulta, inclusive no SQL cru. Um tenant por vez; o procedimento do
 * rollback manda rodar para cada tenant com entregas.
 */
export type RollbackCensusCliArguments = { tenantId: string };

export function parseRollbackCensusArguments(
  argv: readonly string[],
): RollbackCensusCliArguments {
  const values = new Map<string, string>();
  for (const raw of argv) {
    const separator = raw.indexOf('=');
    if (!raw.startsWith('--') || separator === -1) {
      throw new Error(`Argumento invalido: ${raw}`);
    }
    const key = raw.slice(2, separator);
    const value = raw.slice(separator + 1).trim();
    if (key !== 'tenant') throw new Error(`Opcao desconhecida: --${key}`);
    if (!value) throw new Error(`Argumento invalido: ${raw}`);
    if (values.has(key)) throw new Error(`Argumento duplicado: --${key}`);
    values.set(key, value);
  }
  const tenantId = values.get('tenant');
  if (!tenantId) throw new Error('--tenant=<id> e obrigatorio.');
  return { tenantId };
}

export interface RollbackCensusInfra {
  census: Pick<DeliveryV3RollbackCensus, 'run'>;
  tenantContext: Pick<TenantContextService, 'runWithTenant'>;
  close(): Promise<void>;
}

/** Saida do processo para NO_GO: nao e erro, e a resposta "ainda nao". */
export const ROLLBACK_CENSUS_NO_GO_EXIT = 2;

export async function runRollbackCensusCli(
  argv: readonly string[],
  createInfra: () => Promise<RollbackCensusInfra> = createRollbackCensusInfra,
): Promise<RollbackCensusReport> {
  const options = parseRollbackCensusArguments(argv);
  const infra = await createInfra();
  try {
    const report = await infra.tenantContext.runWithTenant(
      options.tenantId,
      () => infra.census.run({ tenantId: options.tenantId }),
    );
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.stderr.write(
      report.verdict === 'GO'
        ? '[delivery-rollback-census] GO: nenhum estado que so a V3 entende. O rollback de codigo pode seguir o procedimento.\n'
        : `[delivery-rollback-census] NO_GO: ${report.blocking.join(', ')}. Drene com a V3 no ar e rode de novo.\n`,
    );
    if (report.verdict !== 'GO') process.exitCode = ROLLBACK_CENSUS_NO_GO_EXIT;
    return report;
  } finally {
    await infra.close();
  }
}

async function createRollbackCensusInfra(): Promise<RollbackCensusInfra> {
  const config = new ConfigService(process.env);
  const tenantContext = new TenantContextService(config);
  const prisma = new PrismaService(config, tenantContext);
  await prisma.onModuleInit();
  return {
    census: new DeliveryV3RollbackCensus(prisma),
    tenantContext,
    close: () => prisma.onModuleDestroy(),
  };
}

/* istanbul ignore next -- entrada de processo; specs chamam as funcoes exportadas */
if (require.main === module) {
  runRollbackCensusCli(process.argv.slice(2)).catch((error: unknown) => {
    const message =
      error instanceof Error
        ? error.message
        : 'Erro desconhecido no censo do rollback';
    process.stderr.write(`[delivery-rollback-census] ${message}\n`);
    process.exitCode = 1;
  });
}
