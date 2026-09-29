import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { DeliveryPhysicalCompletion } from './physical-completion';
import {
  DeliveryPhysicalRepairRunner,
  type RepairOptions,
  type RepairReport,
} from './physical-completion-repair.runner';

/**
 * CLI DO REPARO DO LEGADO DA CONCLUSAO FISICA (Entregas V3, V3-PHY08).
 *
 *   pnpm --filter api delivery:physical-repair --tenant=<id>
 *       [--delivered-before=<ISO>] [--max=<n>]              (dry-run, padrao)
 *   pnpm --filter api delivery:physical-repair --tenant=<id> \
 *       --apply --confirm-tenant=<id> [--delivered-before=<ISO>] [--max=<n>]
 *
 * DRY-RUN E O PADRAO: sem `--apply` nada fica gravado (o nucleo roda numa
 * transacao desfeita e o relatorio diz o que faria). `--apply` exige
 * `--confirm-tenant` IGUAL a `--tenant`: um reparo aplicado e sempre sobre um
 * tenant nomeado duas vezes. `--delivered-before` vale por padrao agora menos
 * dez minutos, para nao disputar com uma entrega que esta acontecendo.
 *
 * O ESCOPO E O DO TENANT, e nao um SystemScope: o reparo nunca atravessa
 * tenants, e com o TenantScope ativo o guard continua exigindo
 * `tenantId = <tenant>` em toda consulta (inclusive no SQL cru) — o menor
 * privilegio que o trabalho precisa.
 *
 * O relatorio sai em JSON no stdout, sem dado pessoal: ids, codigo da
 * entrega, contagens e o plano de cada linha. Uma entrega que falha vira a
 * linha `FAILED_<codigo>` e nao interrompe as outras; com qualquer falha o
 * processo termina com codigo 1, depois de imprimir o relatorio inteiro.
 */
export type RepairCliArguments = RepairOptions;

export function parseRepairArguments(
  argv: readonly string[],
  now: Date = new Date(),
): RepairCliArguments {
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
  for (const flag of flags) {
    if (flag !== 'apply' && flag !== 'dry-run') {
      throw new Error(`Opcao desconhecida: --${flag}`);
    }
  }
  for (const key of values.keys()) {
    if (
      !['tenant', 'confirm-tenant', 'delivered-before', 'max'].includes(key)
    ) {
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
      '--apply exige --confirm-tenant=<id> igual a --tenant (o reparo aplicado nomeia o tenant duas vezes).',
    );
  }
  const beforeRaw = values.get('delivered-before');
  const deliveredBefore = beforeRaw
    ? new Date(beforeRaw)
    : new Date(now.getTime() - 10 * 60_000);
  if (Number.isNaN(deliveredBefore.getTime())) {
    throw new Error('--delivered-before precisa ser uma data ISO valida.');
  }
  const maxRaw = values.get('max') ?? '200';
  if (!/^\d+$/.test(maxRaw) || Number(maxRaw) < 1) {
    throw new Error('--max precisa ser um inteiro positivo.');
  }
  return {
    mode,
    tenantId,
    confirmTenant,
    deliveredBefore,
    max: Number(maxRaw),
  };
}

export async function runRepairCli(
  argv: readonly string[],
  createInfra: () => Promise<RepairInfra> = createRepairInfra,
): Promise<RepairReport> {
  const options = parseRepairArguments(argv);
  const infra = await createInfra();
  try {
    const report = await infra.tenantContext.runWithTenant(
      options.tenantId,
      () => infra.runner.run(options),
    );
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (report.mode === 'dry-run') {
      process.stderr.write(
        '[delivery-physical-repair] DRY-RUN: nada foi gravado. Para aplicar: ' +
          '--apply --confirm-tenant=<id>.\n',
      );
    }
    /*
     * LINHA QUE FALHOU NAO E SUCESSO. O relatorio ja saiu inteiro (as outras
     * linhas seguiram), mas quem roda o reparo num script ou num agendador
     * precisa saber sem ler o JSON: codigo de saida 1, e o aviso diz onde
     * olhar. `exitCode`, e nao `process.exit`, para o `finally` fechar o pool.
     */
    if (report.failed > 0) {
      process.stderr.write(
        `[delivery-physical-repair] ${report.failed} entrega(s) FALHARAM ` +
          '(plano FAILED_* no relatorio acima); o resto seguiu. Saida com codigo 1.\n',
      );
      process.exitCode = 1;
    }
    return report;
  } finally {
    await infra.close();
  }
}

export interface RepairInfra {
  runner: DeliveryPhysicalRepairRunner;
  tenantContext: TenantContextService;
  close(): Promise<void>;
}

/**
 * Monta o nucleo REAL sem subir a API: o mesmo `DeliveryPhysicalCompletion`
 * que o portal, a baixa e o recolhimento usam, com estoque, eventos e alertas
 * de verdade. Sem socket (`RealtimeService` sem namespace): os avisos do
 * reparo sao no-op, e as telas convergem no proximo refetch.
 */
async function createRepairInfra(): Promise<RepairInfra> {
  const config = new ConfigService(process.env);
  const tenantContext = new TenantContextService(config);
  const prisma = new PrismaService(config, tenantContext);
  await prisma.onModuleInit();
  const audit = new AuditLogService(prisma);
  const realtime = new RealtimeService(prisma);
  const settings = new SettingsService(prisma, audit, realtime);
  const stock = new StockService(prisma, audit, realtime, settings);
  const domainEvents = new DomainEventsService(prisma, config);
  const alerts = new OperationalAlertsService(
    prisma,
    audit,
    realtime,
    settings,
  );
  const physical = new DeliveryPhysicalCompletion(
    prisma,
    domainEvents,
    realtime,
    stock,
    alerts,
  );
  return {
    runner: new DeliveryPhysicalRepairRunner(prisma, physical),
    tenantContext,
    close: () => prisma.onModuleDestroy(),
  };
}

/* istanbul ignore next -- entrada de processo; specs chamam as funcoes exportadas */
if (require.main === module) {
  runRepairCli(process.argv.slice(2)).catch((error: unknown) => {
    const message =
      error instanceof Error ? error.message : 'Erro desconhecido no reparo';
    process.stderr.write(`[delivery-physical-repair] ${message}\n`);
    process.exitCode = 1;
  });
}
