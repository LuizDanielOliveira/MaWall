import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { SecretResolverService } from './secret-resolver.service';
import { drainGateFailure, SecretRewrapService } from './secret-rewrap.service';

/**
 * CLI de rotacao do cofre — runbook: promover N+1 -> rewrap -> validar ->
 * revogar N.
 *
 *   pnpm --filter api secrets:rewrap report [--tenant=...]
 *   pnpm --filter api secrets:rewrap rewrap --requested-by=<operador> \
 *     [--tenant=...] [--batch-size=100] [--assert-drained]
 *
 * `report` nunca escreve; `rewrap` re-sela refs N-1 -> N em lotes idempotentes
 * e grava trilha de auditoria por tenant. `--assert-drained` e o gate que o
 * runbook roda antes de remover SECRETS_MASTER_KEY_PREVIOUS do ambiente: sai
 * com codigo 1 se restou QUALQUER ref na versao anterior em QUALQUER tenant.
 * Como a chave e um env GLOBAL, o veredito nunca vem de uma fatia: com
 * `--tenant`, o gate roda uma segunda passada read-only SEM filtro. E um
 * "drenado" com SECRETS_MASTER_KEY_PREVIOUS ausente do ambiente e vacuo
 * (refs remanescentes viram versao desconhecida), entao tambem sai 1 — o
 * gate so vale ANTES da revogacao, nunca como dupla checagem depois dela.
 * Nenhum caminho deste arquivo imprime valor de segredo: o relatorio e feito
 * de contagens por versao.
 */

type ParsedArguments = {
  command: string;
  options: Map<string, string>;
  flags: Set<string>;
};

async function main(): Promise<void> {
  const args = parseArguments(process.argv.slice(2));
  if (args.command !== 'report' && args.command !== 'rewrap') {
    throw new Error(`Unknown command ${args.command}. Use report or rewrap.`);
  }
  const execute = args.command === 'rewrap';
  const requestedBy = execute
    ? required(args, 'requested-by')
    : (optional(args, 'requested-by') ?? 'cli-report');

  const config = new ConfigService(process.env);
  const tenantContext = new TenantContextService(config);
  const prisma = new PrismaService(config, tenantContext);
  await prisma.onModuleInit();
  try {
    const service = new SecretRewrapService(
      prisma,
      new SecretResolverService(secretsConfig()),
      new AuditLogService(prisma),
      tenantContext,
    );
    const tenantId = optional(args, 'tenant');
    const report = await service.run({
      execute,
      requestedBy,
      tenantId,
      batchSize: parseBatchSize(optional(args, 'batch-size')),
    });
    print(report);
    if (args.flags.has('assert-drained')) {
      // O exit code deste gate autoriza remover um env GLOBAL. Com --tenant o
      // run acima varreu so uma fatia, entao o veredito vem de uma segunda
      // passada read-only SEM filtro — senao `rewrap --tenant=X
      // --assert-drained` sairia 0 com refs N-1 vivas nos outros tenants.
      const gateReport = tenantId
        ? await service.run({ execute: false, requestedBy, tenantId: null })
        : report;
      if (tenantId) {
        process.stderr.write(
          '[secret-rewrap] --assert-drained ignora --tenant no veredito: a drenagem foi reavaliada sobre TODOS os tenants.\n',
        );
      }
      const failure = drainGateFailure(gateReport);
      if (failure) {
        process.stderr.write(`[secret-rewrap] ${failure}\n`);
        process.exitCode = 1;
      }
    }
  } finally {
    await prisma.onModuleDestroy();
  }
}

/**
 * O resolver compara versoes numericamente; vindo de process.env cru elas sao
 * strings. Coage aqui — o runtime da API faz o mesmo via validateEnv/zod.
 */
function secretsConfig(): ConfigService {
  const environment: Record<string, unknown> = { ...process.env };
  environment.SECRETS_MASTER_KEY_VERSION = coerceVersion(
    'SECRETS_MASTER_KEY_VERSION',
    process.env.SECRETS_MASTER_KEY_VERSION ?? '1',
  );
  if (process.env.SECRETS_MASTER_KEY_PREVIOUS_VERSION !== undefined) {
    environment.SECRETS_MASTER_KEY_PREVIOUS_VERSION = coerceVersion(
      'SECRETS_MASTER_KEY_PREVIOUS_VERSION',
      process.env.SECRETS_MASTER_KEY_PREVIOUS_VERSION,
    );
  }
  return new ConfigService(environment);
}

function coerceVersion(name: string, value: string): number {
  const numeric = Number(value);
  if (!Number.isInteger(numeric) || numeric <= 0) {
    throw new Error(`${name} must be a positive integer, received ${value}`);
  }
  return numeric;
}

function parseArguments(values: string[]): ParsedArguments {
  const command = values[0]?.startsWith('--')
    ? 'report'
    : (values.shift() ?? 'report');
  const options = new Map<string, string>();
  const flags = new Set<string>();
  for (const value of values) {
    if (!value.startsWith('--')) {
      throw new Error(`Arguments must use --name=value syntax: ${value}`);
    }
    if (!value.includes('=')) {
      flags.add(value.slice(2));
      continue;
    }
    const separator = value.indexOf('=');
    const key = value.slice(2, separator);
    const optionValue = value.slice(separator + 1);
    if (!key || !optionValue) throw new Error(`Invalid argument: ${value}`);
    if (options.has(key)) throw new Error(`Duplicate argument: --${key}`);
    options.set(key, optionValue);
  }
  return { command, options, flags };
}

function required(args: ParsedArguments, key: string): string {
  const value = args.options.get(key)?.trim();
  if (!value) throw new Error(`--${key}=... is required`);
  return value;
}

function optional(args: ParsedArguments, key: string): string | null {
  return args.options.get(key)?.trim() || null;
}

function parseBatchSize(value: string | null): number | undefined {
  if (value === null) return undefined;
  if (!/^\d+$/.test(value)) {
    throw new Error(`Expected an integer batch size, received ${value}`);
  }
  return Number(value);
}

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error ? error.message : 'Unknown secret-rewrap error';
  process.stderr.write(`[secret-rewrap] ${message}\n`);
  process.exitCode = 1;
});
