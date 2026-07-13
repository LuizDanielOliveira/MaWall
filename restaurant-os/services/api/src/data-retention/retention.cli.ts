import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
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

async function main(): Promise<void> {
  const args = parseArguments(process.argv.slice(2));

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

  const tenantId = required(args, 'tenant');
  const branchId = optional(args, 'branch');
  const requestedBy = required(args, 'requested-by');

  if (args.command === 'confirmation') {
    const dataClass = requiredDataClass(args);
    print({
      confirmation: retentionPurgeConfirmation(
        { tenantId, branchId },
        dataClass,
      ),
    });
    return;
  }

  const prisma = new PrismaService(new ConfigService(process.env));
  await prisma.onModuleInit();
  const service = new RetentionService(prisma);
  try {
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
  } finally {
    await prisma.onModuleDestroy();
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

main().catch((error: unknown) => {
  const message =
    error instanceof Error ? error.message : 'Unknown retention error';
  process.stderr.write(`[retention] ${message}\n`);
  process.exitCode = 1;
});
