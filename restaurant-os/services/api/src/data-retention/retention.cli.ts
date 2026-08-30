import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  TenantContextService,
  type SystemScopeRequest,
} from '../database/tenant-context.service';
import {
  decodeRetentionArchiveKey,
  verifyRetentionArchive,
} from './retention-archive';
import {
  isRetentionDataClass,
  RETENTION_DATA_CLASSES,
} from './retention-policy';
import {
  retentionPurgeConfirmation,
  RetentionService,
} from './retention.service';

type ParsedArguments = {
  command: string;
  options: Map<string, string>;
};

/**
 * TEN-01 — o CLI de retencao roda fora de requisicao HTTP e, com o tenant
 * guard em enforce, nenhuma consulta anda sem TenantScope/SystemScope ativo.
 * A ferramenta e deliberadamente administrativa (estimativas via pg_class,
 * RetentionRun, legal hold), entao ela entra num SystemScope EXPLICITO e
 * allowlisted: nome, dono e motivo vao para o log estruturado de auditoria a
 * cada execucao, e o subject registra QUAL comando rodou.
 */
/**
 * O que se digita em `--tenant` para falar da plataforma, e nao de um cliente.
 *
 * Nao e um id: e uma palavra que nao pode ser um uuid. Um tenant de verdade
 * jamais casa com ela, entao nao ha como pedir a purga global achando que se
 * pede a de uma conta.
 */
export const PLATFORM_TENANT_ARGUMENT = '@platform';

export const RETENTION_CLI_SYSTEM_SCOPE = {
  name: 'data-retention-administration',
  owner: 'RetentionCli.main',
  reason:
    'Executar retencao/LGPD administrativa (relatorio, arquivo, purga e legal hold) via CLI operado por humano',
} as const satisfies SystemScopeRequest;

export type RetentionCliDependencies = {
  tenantContext: TenantContextService;
  prisma: Pick<PrismaService, 'onModuleInit' | 'onModuleDestroy'>;
  service: Pick<
    RetentionService,
    'dryRun' | 'archive' | 'purge' | 'createLegalHold' | 'releaseLegalHold'
  >;
};

function productionDependencies(): RetentionCliDependencies {
  const config = new ConfigService(process.env);
  // O MESMO TenantContextService entra no PrismaService e no escopo do CLI:
  // o guard de runtime decide com exatamente o escopo que o CLI declarou.
  const tenantContext = new TenantContextService(config);
  const prisma = new PrismaService(config, tenantContext);
  return { tenantContext, prisma, service: new RetentionService(prisma) };
}

export async function runRetentionCli(
  argv: readonly string[],
  createDependencies: () => RetentionCliDependencies = productionDependencies,
): Promise<void> {
  const args = parseArguments([...argv]);

  if (args.command === 'archive:verify') {
    const manifestPath = required(args, 'manifest');
    const key = decodeRetentionArchiveKey(
      process.env.RETENTION_ARCHIVE_KEY_BASE64,
    );
    try {
      const result = await verifyRetentionArchive(manifestPath, key);
      print({
        verified: true,
        archivePath: result.archivePath,
        rows: result.verifiedRows,
        sha256: result.manifest.sha256,
        header: result.manifest.header,
      });
    } finally {
      key.fill(0);
    }
    return;
  }

  /*
   * `--tenant @platform` E O ESCOPO SEM CONTA — 30/08/2026.
   *
   * O valor e escrito por extenso, e nao inferido de um `--tenant` ausente: a
   * omissao de um argumento obrigatorio nunca deve virar uma operacao MAIOR do
   * que a pedida. `@platform` nao e um uuid, entao nenhum tenant real pode ser
   * confundido com ele nem por engano de copiar e colar.
   *
   * A partir daqui o escopo de plataforma e `tenantId: null`, que e o que o
   * servico entende — a string vive so na fronteira digitada por humano.
   */
  const rawTenant = required(args, 'tenant');
  const platform = rawTenant === PLATFORM_TENANT_ARGUMENT;
  if (platform && optional(args, 'branch')) {
    throw new Error(
      `--tenant ${PLATFORM_TENANT_ARGUMENT} cannot be combined with --branch: the platform scope has no branch`,
    );
  }
  const actor = {
    tenantId: platform ? null : rawTenant,
    branchId: platform ? null : optional(args, 'branch'),
    requestedBy: required(args, 'requested-by'),
  };

  if (args.command === 'confirmation') {
    const dataClass = requiredDataClass(args);
    print({
      confirmation: retentionPurgeConfirmation(
        { tenantId: actor.tenantId, branchId: actor.branchId },
        dataClass,
      ),
    });
    return;
  }

  const { tenantContext, prisma, service } = createDependencies();
  await prisma.onModuleInit();
  try {
    // Todo comando que toca o banco roda DENTRO do escopo nomeado — inclusive
    // as consultas administrativas de pg_class do estimador de tabelas, que
    // nao tem (nem podem ter) predicado de tenant.
    await tenantContext.runWithSystemScope(
      { ...RETENTION_CLI_SYSTEM_SCOPE, subject: args.command },
      () => runDatabaseCommand(args, actor, service),
    );
  } finally {
    await prisma.onModuleDestroy();
  }
}

async function runDatabaseCommand(
  args: ParsedArguments,
  actor: {
    tenantId: string | null;
    branchId: string | null;
    requestedBy: string;
  },
  service: RetentionCliDependencies['service'],
): Promise<void> {
  const { tenantId, branchId, requestedBy } = actor;
  switch (args.command) {
    case 'report': {
      const rawClass = optional(args, 'data-class');
      const dataClass = rawClass ? parseDataClass(rawClass) : null;
      print(
        await service.dryRun({
          tenantId,
          branchId,
          requestedBy,
          dataClass,
        }),
      );
      break;
    }
    case 'archive': {
      const dataClass = requiredDataClass(args);
      const key = decodeRetentionArchiveKey(
        process.env.RETENTION_ARCHIVE_KEY_BASE64,
      );
      const result = await service.archive({
        tenantId,
        branchId,
        requestedBy,
        dataClass,
        outputDirectory: required(args, 'output-dir'),
        encryptionKey: key,
        keyVersion: process.env.RETENTION_ARCHIVE_KEY_VERSION?.trim() || '1',
      });
      print({
        report: result.report,
        archive: {
          archivePath: result.archivePath,
          manifestPath: result.manifestPath,
          sha256: result.manifest.sha256,
          rows: result.manifest.rowCount,
        },
      });
      break;
    }
    case 'purge': {
      const dataClass = requiredDataClass(args);
      print(
        await service.purge({
          tenantId,
          branchId,
          requestedBy,
          dataClass,
          batchSize: parseInteger(optional(args, 'batch-size') ?? '500'),
          purgeEnabled: process.env.RETENTION_PURGE_ENABLED === 'true',
          confirmation: required(args, 'confirm'),
        }),
      );
      break;
    }
    case 'hold:create': {
      const rawClass = optional(args, 'data-class');
      const expiresAt = optional(args, 'expires-at');
      print(
        await service.createLegalHold({
          tenantId,
          branchId,
          requestedBy,
          dataClass: rawClass ? parseDataClass(rawClass) : null,
          reason: required(args, 'reason'),
          legalReference: optional(args, 'legal-reference'),
          expiresAt: expiresAt ? parseDate(expiresAt) : null,
        }),
      );
      break;
    }
    case 'hold:release': {
      print(
        await service.releaseLegalHold({
          tenantId,
          branchId,
          requestedBy,
          holdId: required(args, 'hold-id'),
          reason: required(args, 'reason'),
        }),
      );
      break;
    }
    default:
      throw new Error(
        `Unknown command ${args.command}. Use report, archive, archive:verify, confirmation, purge, hold:create or hold:release.`,
      );
  }
}

function parseArguments(values: string[]): ParsedArguments {
  const command = values[0]?.startsWith('--')
    ? 'report'
    : (values.shift() ?? 'report');
  const options = new Map<string, string>();
  for (const value of values) {
    if (!value.startsWith('--') || !value.includes('=')) {
      throw new Error(`Arguments must use --name=value syntax: ${value}`);
    }
    const separator = value.indexOf('=');
    const key = value.slice(2, separator);
    const optionValue = value.slice(separator + 1);
    if (!key || !optionValue) throw new Error(`Invalid argument: ${value}`);
    if (options.has(key)) throw new Error(`Duplicate argument: --${key}`);
    options.set(key, optionValue);
  }
  return { command, options };
}

function required(args: ParsedArguments, key: string): string {
  const value = args.options.get(key)?.trim();
  if (!value) throw new Error(`--${key}=... is required`);
  return value;
}

function optional(args: ParsedArguments, key: string): string | null {
  return args.options.get(key)?.trim() || null;
}

function requiredDataClass(args: ParsedArguments) {
  return parseDataClass(required(args, 'data-class'));
}

function parseDataClass(value: string) {
  const normalized = value.toUpperCase();
  if (!isRetentionDataClass(normalized)) {
    throw new Error(
      `Unknown data class ${value}; expected one of ${RETENTION_DATA_CLASSES.join(', ')}`,
    );
  }
  return normalized;
}

function parseInteger(value: string): number {
  if (!/^\d+$/.test(value))
    throw new Error(`Expected an integer, received ${value}`);
  return Number(value);
}

function parseDate(value: string): Date {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new Error(`Invalid date: ${value}`);
  return parsed;
}

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

/* istanbul ignore next -- entrada de processo; specs chamam runRetentionCli */
if (require.main === module) {
  runRetentionCli(process.argv.slice(2)).catch((error: unknown) => {
    const message =
      error instanceof Error ? error.message : 'Unknown retention error';
    process.stderr.write(`[retention] ${message}\n`);
    process.exitCode = 1;
  });
}
