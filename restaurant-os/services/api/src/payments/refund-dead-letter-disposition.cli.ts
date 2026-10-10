import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { ConfigService } from '@nestjs/config';
import { AuditLogService } from '../audit/audit.service';
import { BillsService } from '../bills/bills.service';
import { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { CircuitBreakerHttpTransport } from '../integrations/adapters/circuit-breaker-http.transport';
import { FetchHttpTransport } from '../integrations/adapters/fetch-http.transport';
import type { IntegrationHttpTransport } from '../integrations/contracts/integration-adapter';
import { StockService } from '../inventory/stock.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { SettingsService } from '../settings/settings.service';
import { MercadoPagoProviderRegistry } from './mercadopago-provider.registry';
import { PagSeguroClient } from './pagseguro.client';
import {
  RefundDeadLetterDisposition,
  type OwnerStatement,
  type RefundDispositionOptions,
  type RefundDispositionReport,
} from './refund-dead-letter-disposition';
import { RefundIntentService } from './refund-intent.service';
import {
  RefundPaymentVerification,
  type PaymentVerificationReport,
} from './refund-payment-verification';

/**
 * CLI DA DISPOSICAO DOS ESTORNOS MORTOS — runbook:
 * docs/runbooks/refund-dead-letter-disposition.md
 *
 *   # LEITURA (padrao): classifica todos os RefundIntent em DEAD_LETTER
 *   pnpm --filter api refunds:dead-letter-disposition [--tenant=<id>] \
 *     [--output=disposicao.json]
 *
 *   # CONCILIAR intents escolhidos (so NEVER_CHARGED/ALREADY_REFUNDED_AT_PSP)
 *   pnpm --filter api refunds:dead-letter-disposition --apply \
 *     --intent=<id>[,<id>] --actor=<quem> --reason="<motivo>" \
 *     --confirm-db=<nome do banco da DATABASE_URL>
 *
 *   # ENCERRAR pela declaracao do dono (so quando o PSP e ilegivel na conta
 *   # que recebeu e o banco prova que nada foi capturado)
 *   ... o mesmo --apply ... --owner-statement-file=<declaracao assinada>
 *
 *   # VERIFICAR um pagamento devolvido conhecido (somente leitura)
 *   pnpm --filter api refunds:dead-letter-disposition \
 *     --verify-payment=<id do pagamento no Mercado Pago>
 *
 * O PROVEDOR E SO LIDO. O transporte HTTP desta CLI recusa qualquer metodo
 * que nao seja GET antes de sair do processo, e o registry e montado SEM o
 * renovador de token: nem devolucao, nem cobranca, nem renovacao de OAuth
 * podem partir daqui, mesmo com um defeito no codigo de cima.
 *
 * DRY-RUN E O PADRAO e nao escreve nada. `--apply` exige a lista explicita de
 * intents (nao existe "aplicar em todos"), ator, motivo e `--confirm-db`
 * igual ao banco conectado — a prova de que o alvo digitado e o alvo real.
 * NOT_REFUNDED e UNKNOWN nunca sao alterados: saem no relatorio para o dono.
 *
 * O relatorio sai em JSON no stdout: ids, valores, estados e codigos, sem dado
 * de cliente. Os ids do provedor aparecem crus porque o dono precisa deles
 * para conferir no painel; nao versione a saida sem trocar ids por SHA-256.
 */
export type RefundDispositionCliArguments = RefundDispositionOptions & {
  confirmDb: string | null;
  /** Arquivo do relatorio. Sem ele o JSON sai no stdout, junto dos logs. */
  outputPath: string | null;
  /** Declaracao assinada do dono (`OWNER_ATTESTED_NO_CHARGE`). */
  ownerStatementPath: string | null;
  /** Modo verificacao: id de UM pagamento do PSP, somente leitura. */
  verifyPaymentId: string | null;
};

/** Tamanho maximo da declaracao: texto curto, assinado, nao um anexo. */
const OWNER_STATEMENT_MAX_BYTES = 64 * 1024;

const VALUE_OPTIONS = [
  'intent',
  'tenant',
  'actor',
  'reason',
  'confirm-db',
  'output',
  'owner-statement-file',
  'verify-payment',
];

export function parseRefundDispositionArguments(
  argv: readonly string[],
  databaseUrl: string | undefined,
): RefundDispositionCliArguments {
  const flags = new Set<string>();
  const values = new Map<string, string>();
  for (const raw of argv) {
    if (!raw.startsWith('--')) throw new Error(`Argumento invalido: ${raw}`);
    const separator = raw.indexOf('=');
    if (separator === -1) {
      flags.add(raw.slice(2));
      continue;
    }
    const key = raw.slice(2, separator);
    const value = raw.slice(separator + 1).trim();
    if (!key || !value) throw new Error(`Argumento invalido: ${raw}`);
    if (values.has(key)) throw new Error(`Argumento duplicado: --${key}`);
    if (!VALUE_OPTIONS.includes(key)) {
      throw new Error(`Opcao desconhecida: --${key}`);
    }
    values.set(key, value);
  }
  for (const flag of flags) {
    if (flag !== 'apply' && flag !== 'dry-run') {
      throw new Error(`Opcao desconhecida: --${flag}`);
    }
  }
  if (flags.has('apply') && flags.has('dry-run')) {
    throw new Error('Escolha --apply OU --dry-run, nunca os dois.');
  }
  const mode = flags.has('apply') ? 'apply' : 'dry-run';
  const intentIds = values.has('intent')
    ? [
        ...new Set(
          (values.get('intent') ?? '')
            .split(',')
            .map((id) => id.trim().toLowerCase())
            .filter(Boolean),
        ),
      ]
    : null;
  const operator = values.get('actor') ?? '';
  const reason = values.get('reason') ?? '';
  const confirmDb = values.get('confirm-db') ?? null;
  const ownerStatementPath = values.get('owner-statement-file') ?? null;
  const verifyPaymentId = values.get('verify-payment') ?? null;

  if (verifyPaymentId !== null) {
    if (!/^[1-9]\d{0,19}$/.test(verifyPaymentId)) {
      throw new Error('--verify-payment precisa do id numerico do pagamento.');
    }
    if (mode === 'apply' || intentIds || ownerStatementPath) {
      throw new Error(
        '--verify-payment so le: nao combina com --apply, --intent ou --owner-statement-file.',
      );
    }
  }

  if (mode === 'apply') {
    if (!intentIds?.length) {
      throw new Error(
        '--apply exige --intent=<id>[,<id>]: a conciliacao nomeia cada estorno.',
      );
    }
    if (!operator) throw new Error('--apply exige --actor=<quem decidiu>.');
    if (reason.length < 8 || reason.length > 200) {
      throw new Error('--apply exige --reason com 8 a 200 caracteres.');
    }
    const database = databaseName(databaseUrl);
    if (!confirmDb || confirmDb !== database) {
      throw new Error(
        `--apply exige --confirm-db=${database ?? '<banco>'} (o banco da DATABASE_URL).`,
      );
    }
  }
  return {
    mode,
    intentIds,
    tenantId: values.get('tenant') ?? null,
    operator: operator || 'cli-dry-run',
    reason: reason || 'leitura de disposicao',
    confirmDb,
    outputPath: values.get('output') ?? null,
    ownerStatementPath,
    verifyPaymentId,
  };
}

/**
 * A DECLARACAO DO DONO, lida uma vez e identificada pelo SHA-256 dos bytes.
 * O hash vai para a auditoria de cada estorno encerrado com ela; o texto so
 * serve para conferir que ela NOMEIA cada estorno, e nao e gravado.
 */
export function readOwnerStatement(path: string): OwnerStatement {
  const info = statSync(path);
  if (!info.isFile()) {
    throw new Error('--owner-statement-file precisa apontar para um arquivo.');
  }
  if (info.size === 0 || info.size > OWNER_STATEMENT_MAX_BYTES) {
    throw new Error(
      `--owner-statement-file precisa ter entre 1 e ${OWNER_STATEMENT_MAX_BYTES} bytes.`,
    );
  }
  const bytes = readFileSync(path);
  return {
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.length,
    text: bytes.toString('utf8'),
  };
}

function databaseName(databaseUrl: string | undefined): string | null {
  if (!databaseUrl) return null;
  try {
    return (
      decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, '')) ||
      null
    );
  } catch {
    return null;
  }
}

/**
 * O TRANSPORTE QUE SO LE. Recusa POST/PUT/PATCH/DELETE ANTES da rede: a
 * garantia "esta CLI nunca move dinheiro no provedor" nao depende de nenhum
 * caminho acima dela estar certo.
 */
export function readOnlyProviderTransport(
  inner: IntegrationHttpTransport,
): IntegrationHttpTransport {
  return {
    request(request) {
      if (request.method !== 'GET') {
        return Promise.reject(
          new Error(
            `READ_ONLY_PROVIDER_TRANSPORT: ${request.method} recusado; esta CLI so le o provedor.`,
          ),
        );
      }
      return inner.request(request);
    },
  };
}

export interface RefundDispositionInfra {
  disposition: RefundDeadLetterDisposition;
  verifier?: RefundPaymentVerification;
  close(): Promise<void>;
}

export async function runRefundDispositionCli(
  argv: readonly string[],
  createInfra: () => Promise<RefundDispositionInfra> = createRefundDispositionInfra,
  output: { write(chunk: string): unknown } = process.stdout,
  diagnostics: { write(chunk: string): unknown } = process.stderr,
): Promise<RefundDispositionReport | PaymentVerificationReport> {
  const options = parseRefundDispositionArguments(
    argv,
    process.env.DATABASE_URL,
  );
  // A declaracao e lida ANTES de abrir o banco: arquivo errado nao conecta.
  const ownerStatement = options.ownerStatementPath
    ? readOwnerStatement(options.ownerStatementPath)
    : null;
  const infra = await createInfra();
  const emit = (report: unknown) => {
    const json = `${JSON.stringify(report, null, 2)}\n`;
    if (options.outputPath) {
      // So o relatorio, sem os logs do processo; legivel so pelo dono.
      writeFileSync(options.outputPath, json, { mode: 0o600 });
      diagnostics.write(
        `[refund-disposition] relatorio gravado em ${options.outputPath}.\n`,
      );
    } else {
      output.write(json);
    }
  };
  try {
    if (options.verifyPaymentId) {
      if (!infra.verifier) {
        throw new Error(
          'Verificacao de pagamento indisponivel nesta montagem.',
        );
      }
      const verification = await infra.verifier.verify(options.verifyPaymentId);
      emit(verification);
      diagnostics.write(
        `[refund-disposition] verificacao somente leitura: ${verification.verdict} (${verification.reason}).\n`,
      );
      if (verification.verdict !== 'CONFIRMED_REFUNDED_ONCE') {
        process.exitCode = 1;
      }
      return verification;
    }
    const report = await infra.disposition.run({ ...options, ownerStatement });
    emit(report);
    if (ownerStatement) {
      diagnostics.write(
        `[refund-disposition] declaracao do dono sha256=${ownerStatement.sha256}.\n`,
      );
    }
    if (report.mode === 'dry-run') {
      diagnostics.write(
        '[refund-disposition] DRY-RUN: nada foi gravado e o provedor so foi lido (GET).\n',
      );
    }
    const pending = report.summary.NOT_REFUNDED + report.summary.UNKNOWN;
    if (pending > 0) {
      diagnostics.write(
        `[refund-disposition] ${pending} estorno(s) NOT_REFUNDED/UNKNOWN exigem decisao do dono; nenhum foi alterado.\n`,
      );
    }
    if (report.applyFailed > 0) {
      diagnostics.write(
        `[refund-disposition] ${report.applyFailed} conciliacao(oes) FALHARAM (applyError no relatorio). Saida com codigo 1.\n`,
      );
      process.exitCode = 1;
    }
    return report;
  } finally {
    await infra.close();
  }
}

/**
 * Monta o nucleo real sem subir a API. Sem socket: `RealtimeService` sem
 * namespace vira no-op. O PagBank entra desligado (token vazio): a CLI nao
 * le nem escreve nele.
 */
export async function createRefundDispositionInfra(): Promise<RefundDispositionInfra> {
  const config = new ConfigService(process.env);
  const tenantContext = new TenantContextService(config);
  const prisma = new PrismaService(config, tenantContext);
  await prisma.onModuleInit();
  const transport = readOnlyProviderTransport(
    new CircuitBreakerHttpTransport(new FetchHttpTransport()),
  );
  // SEM renovador: renovar token e escrita no provedor e no cofre.
  const providers = new MercadoPagoProviderRegistry(
    prisma,
    new SecretResolverService(config),
    config,
    transport,
  );
  const audit = new AuditLogService(prisma);
  const realtime = new RealtimeService(prisma);
  const settings = new SettingsService(prisma, audit, realtime);
  const stock = new StockService(prisma, audit, realtime, settings);
  const bills = new BillsService(
    prisma,
    audit,
    realtime,
    settings,
    stock,
    new CashWalletService(prisma, audit, realtime),
    new DomainEventsService(prisma, config),
    new IdempotencyService(prisma),
    config,
  );
  const refunds = new RefundIntentService(
    prisma,
    new PagSeguroClient(new ConfigService({ PAGSEGURO_TOKEN: '' }), transport),
    bills,
    tenantContext,
    providers,
  );
  return {
    disposition: new RefundDeadLetterDisposition(
      prisma,
      tenantContext,
      refunds,
      providers,
    ),
    verifier: new RefundPaymentVerification(prisma, tenantContext, providers),
    close: () => prisma.onModuleDestroy(),
  };
}
