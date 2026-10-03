import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import {
  TenantContextService,
  type SystemScopeRequest,
} from '../../database/tenant-context.service';
import { safeErrorDescriptor } from '../../observability/safe-log';
import { StoreCustomerAccountService } from './store-customer-account.service';
import { StoreCustomerInactivityNoticeService } from './store-customer-inactivity-notice.service';
import { StoreCustomerWalletService } from './store-customer-wallet.service';

/**
 * O nome do job, como o inventario de retencao o cita
 * (`retention-policy.spec.ts`: "job store-customer.anonymize, diario").
 */
export const STORE_CUSTOMER_ANONYMIZE_JOB = 'store-customer.anonymize';

/**
 * Escopo de sistema do relogio — a descoberta de tenants atravessa TODOS por
 * natureza (o prazo de guarda e obrigacao da plataforma). O NOME e o mesmo do
 * relogio de retencao, porque e o mesmo assunto; o DONO e proprio, para que a
 * auditoria de escopo distinga "o relogio de purga passou" de "o relogio de
 * anonimizacao da conta do cliente passou". O par esta em
 * `SYSTEM_SCOPE_ALLOWLIST` (`tenant-context.service.ts`).
 */
export const STORE_CUSTOMER_ANONYMIZE_SYSTEM_SCOPE = {
  name: 'data-retention-administration',
  owner: 'StoreCustomerAnonymizeMonitor.tick',
  reason:
    'Anonimizar a conta do cliente da loja parada ha 730 dias (retencao store-customer-account) em todos os tenants',
} as const satisfies SystemScopeRequest;

/** Uma vez por dia — a politica conta em dias. */
const DEFAULT_INTERVAL_MS = 24 * 60 * 60 * 1_000;
/** A primeira passagem e no boot (licao LGPD-01 do relogio de retencao), com atraso e jitter. */
const DEFAULT_BOOT_DELAY_MS = 60_000;
const DEFAULT_BOOT_JITTER_MS = 60_000;
/**
 * Contas por lote e lotes por tenant numa passagem: 10 × 200 drena um backlog
 * em dias sem segurar o banco (uma transacao por conta, ver o servico).
 */
const ANONYMIZE_BATCH = 200;
const MAX_BATCHES_PER_TENANT = 10;

export type StoreCustomerAnonymizeReport = {
  tenants: number;
  scanned: number;
  anonymized: number;
  failures: number;
};

/**
 * O RELOGIO DA ANONIMIZACAO DA CONTA DO CLIENTE (job `store-customer.anonymize`).
 *
 * POR QUE UM RELOGIO PROPRIO e nao uma entrada em `BACKGROUND_JOB_DEFINITIONS`:
 * o registro de jobs BullMQ exige chave de intervalo e de habilitacao no
 * `env.schema.ts`, um `case` em dois `switch` do `BackgroundJobProcessor` e
 * a lista de topologia — cinco arquivos fora desta frente para um trabalho
 * que roda uma vez por dia e ja tem um precedente na casa com o desenho
 * certo: `RetentionMonitor` (`data-retention/retention.monitor.ts`), o
 * relogio da purga. Este segue o mesmo desenho, pelas mesmas razoes escritas
 * la: primeira varredura no boot com jitter, reentrancia protegida, um tenant
 * que falha nao para os outros, e nenhuma trava de lider global — a
 * serializacao mora na transacao por conta (`erasedAt: null` no CAS).
 *
 * DEFAULT LIGADO. A retencao que depende de alguem lembrar de ligar nao e
 * retencao (a auditoria LGPD-01). `STORE_CUSTOMER_ANONYMIZE_ENABLED=false`
 * desliga; `STORE_CUSTOMER_ANONYMIZE_INTERVAL_MS` muda o passo.
 */
@Injectable()
export class StoreCustomerAnonymizeMonitor
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(StoreCustomerAnonymizeMonitor.name);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private running = false;
  private intervalMs = DEFAULT_INTERVAL_MS;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly accounts: StoreCustomerAccountService,
    @Optional() private readonly wallet?: StoreCustomerWalletService,
    /*
     * Onda R1 (aviso de privacidade 2026-10-02): o aviso por e-mail 30 dias
     * antes de apagar a conta com senha parada. Opcional e por ultimo, pela
     * regra dos specs por posicao; sem ele nao ha aviso, e a conta com e-mail
     * confirmado so sai na carencia longa (60 dias apos o prazo).
     */
    @Optional()
    private readonly notices?: StoreCustomerInactivityNoticeService,
  ) {}

  onModuleInit() {
    if (!this.habilitado()) {
      this.logger.log(
        `Relogio ${STORE_CUSTOMER_ANONYMIZE_JOB} desabilitado (flag)`,
      );
      return;
    }
    this.intervalMs = this.lerInteiro(
      'STORE_CUSTOMER_ANONYMIZE_INTERVAL_MS',
      DEFAULT_INTERVAL_MS,
    );
    this.active = true;
    const primeiraEmMs =
      this.lerInteiroNaoNegativo(
        'STORE_CUSTOMER_ANONYMIZE_BOOT_DELAY_MS',
        DEFAULT_BOOT_DELAY_MS,
      ) +
      Math.floor(
        Math.random() *
          (this.lerInteiroNaoNegativo(
            'STORE_CUSTOMER_ANONYMIZE_BOOT_JITTER_MS',
            DEFAULT_BOOT_JITTER_MS,
          ) +
            1),
      );
    this.scheduleNext(primeiraEmMs);
    this.logger.log(
      `Relogio ${STORE_CUSTOMER_ANONYMIZE_JOB} ativo (primeira varredura em ${primeiraEmMs}ms, intervalo=${this.intervalMs}ms)`,
    );
  }

  onModuleDestroy() {
    this.active = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async tick(now: Date = new Date()): Promise<StoreCustomerAnonymizeReport> {
    const vazio: StoreCustomerAnonymizeReport = {
      tenants: 0,
      scanned: 0,
      anonymized: 0,
      failures: 0,
    };
    if (this.running) return vazio;
    if (!this.habilitado()) return vazio;
    this.running = true;
    try {
      const relatorio = await this.varrer(now);
      if (relatorio.anonymized > 0 || relatorio.failures > 0) {
        this.logger.log(
          JSON.stringify({
            event: 'store_customer_anonymize_sweep',
            ...relatorio,
          }),
        );
      }
      return relatorio;
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'store_customer_anonymize_sweep_failed',
          ...safeErrorDescriptor(error),
        }),
      );
      return { ...vazio, failures: 1 };
    } finally {
      this.running = false;
    }
  }

  private async varrer(now: Date): Promise<StoreCustomerAnonymizeReport> {
    const relatorio: StoreCustomerAnonymizeReport = {
      tenants: 0,
      scanned: 0,
      anonymized: 0,
      failures: 0,
    };
    const tenantIds = await this.tenantContext.runWithSystemScope(
      { ...STORE_CUSTOMER_ANONYMIZE_SYSTEM_SCOPE, subject: 'sweep.discovery' },
      async () => {
        const linhas = await this.prisma.tenant.findMany({
          select: { id: true },
          orderBy: { id: 'asc' },
        });
        return linhas.map((linha) => linha.id);
      },
    );
    relatorio.tenants = tenantIds.length;

    for (const tenantId of tenantIds) {
      // UM TENANT QUE FALHA NAO PARA OS OUTROS (mesma regra do relogio de
      // purga): o `try` esta por tenant, e o tenant nao vai para o log.
      try {
        for (let batch = 0; batch < MAX_BATCHES_PER_TENANT; batch += 1) {
          const cleared = await this.tenantContext.runWithTenant(tenantId, () =>
            this.accounts.clearExpiredRotationSecrets(tenantId, now),
          );
          if (cleared < 1000) break;
        }
        if (this.wallet) {
          const wallet = this.wallet;
          const cleanup = await this.tenantContext.runWithTenant(tenantId, () =>
            wallet.purgeErasedProfiles(tenantId),
          );
          relatorio.failures += cleanup.pending;
        }
        for (let lote = 0; lote < MAX_BATCHES_PER_TENANT; lote += 1) {
          const resultado = await this.tenantContext.runWithTenant(
            tenantId,
            () =>
              this.accounts.anonymizeInactiveAccounts({
                tenantId,
                now,
                batchSize: ANONYMIZE_BATCH,
              }),
          );
          relatorio.scanned += resultado.scanned;
          relatorio.anonymized += resultado.anonymized;
          relatorio.failures += resultado.failures;
          // Lote menor que o pedido: o tenant esta drenado. Um lote CHEIO pede
          // outro — ate o teto de lotes por passagem; o resto fica para amanha.
          if (resultado.scanned < ANONYMIZE_BATCH) break;
        }
        /*
         * A CONTA COM SENHA (onda R1): primeiro o AVISO de quem entra na
         * janela de 30 dias, depois a lapide de quem passou do prazo. Os dois
         * paginados por id (`afterId`), pela razao escrita no servico.
         */
        if (this.notices) {
          const notices = this.notices;
          let afterId: string | null = null;
          for (let lote = 0; lote < MAX_BATCHES_PER_TENANT; lote += 1) {
            const cursor: string | null = afterId;
            const aviso: { failures: number; nextAfterId: string | null } =
              await this.tenantContext.runWithTenant(tenantId, () =>
                notices.notifyInactivePasswordAccounts({
                  tenantId,
                  now,
                  afterId: cursor,
                }),
              );
            relatorio.failures += aviso.failures;
            afterId = aviso.nextAfterId;
            if (!afterId) break;
          }
        }
        let afterId: string | null = null;
        for (let lote = 0; lote < MAX_BATCHES_PER_TENANT; lote += 1) {
          const cursor: string | null = afterId;
          const resultado: {
            scanned: number;
            anonymized: number;
            failures: number;
            nextAfterId: string | null;
          } = await this.tenantContext.runWithTenant(tenantId, () =>
            this.accounts.anonymizeInactivePasswordAccounts({
              tenantId,
              now,
              batchSize: ANONYMIZE_BATCH,
              afterId: cursor,
            }),
          );
          relatorio.scanned += resultado.scanned;
          relatorio.anonymized += resultado.anonymized;
          relatorio.failures += resultado.failures;
          afterId = resultado.nextAfterId;
          if (!afterId) break;
        }
      } catch (error) {
        relatorio.failures += 1;
        this.logger.warn(
          JSON.stringify({
            event: 'store_customer_anonymize_tenant_failed',
            ...safeErrorDescriptor(error),
          }),
        );
      }
    }
    return relatorio;
  }

  private habilitado(): boolean {
    return (
      this.config.get<string>('STORE_CUSTOMER_ANONYMIZE_ENABLED', 'true') !==
      'false'
    );
  }

  private lerInteiro(chave: string, padrao: number): number {
    const bruto = Number(this.config.get<string | number>(chave, padrao));
    return Number.isFinite(bruto) && bruto > 0 ? Math.trunc(bruto) : padrao;
  }

  private lerInteiroNaoNegativo(chave: string, padrao: number): number {
    const bruto = Number(this.config.get<string | number>(chave, padrao));
    return Number.isFinite(bruto) && bruto >= 0 ? Math.trunc(bruto) : padrao;
  }

  private scheduleNext(delayMs: number = this.intervalMs) {
    if (!this.active) return;
    this.timer = setTimeout(() => {
      void this.tick().finally(() => this.scheduleNext());
    }, delayMs);
    // `unref` para o timer nao segurar o processo no encerramento.
    this.timer.unref?.();
  }
}
