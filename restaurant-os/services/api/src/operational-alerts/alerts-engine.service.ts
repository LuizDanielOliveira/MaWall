import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import {
  AlertSeverity,
  AlertStatus,
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationReconciliationStatus,
  KitchenTicketStatus,
  OrderChannel,
  OrderOrigin,
  OrderStatus,
  Prisma,
  ProviderCommandStatus,
  PublicOrderTicketStatus,
  ReservationStatus,
  TableSessionStatus,
  TableStatus,
  WaitlistStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { BackgroundJobLeaseExecutionContext } from '../background-jobs/background-job-lease.service';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { shouldRunAlertsEngine } from '../config/runtime-flags';
import { PrismaService } from '../database/prisma.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import {
  opaqueOperationalRef,
  safeErrorDescriptor,
} from '../observability/safe-log';
import { SettingsService } from '../settings/settings.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  DELIVERY_INCIDENT_ROUTED_TYPES,
  paymentPendingAlertInput,
  paymentPendingIncidents,
  routedAlertInput,
  unattendedAlertInput,
} from '../delivery/delivery-incident-alerts';
import {
  ACTIVE_INCIDENT_STATUSES,
  DELIVERY_INCIDENT_RENOTIFY_AFTER_MS,
  DELIVERY_INCIDENT_UNSEEN_ALERT_AFTER_MS,
  PAYMENT_INCIDENT_KINDS,
} from '../delivery/delivery-incident';
import { emitIncidentNotices } from '../delivery/delivery-incident.service';
import {
  incidentNotice,
  INCIDENT_ROW_SELECT,
  type IncidentNotice,
} from '../delivery/delivery-incident-write';
import {
  findDoorPaymentConflicts,
  findPaidPaymentIncidents,
  openDoorConflictWithin,
  settlePaidPaymentIncidentWithin,
} from '../delivery/door-payment-conflicts';
import {
  CHANNEL_API_MISUSE,
  CHANNEL_API_MISUSE_WARNING,
  CHANNEL_GRANT_EXPIRED,
  CHANNEL_GRANT_EXPIRING,
  CHANNEL_ORDER_HELD,
  CHANNEL_ORDER_NO_KITCHEN,
  CHANNEL_POLLING_FAILING,
  CHANNEL_POLLING_SILENT,
  CHANNEL_TOKEN_REFRESH_FAILING,
  DELIVERY_INCIDENT_UNATTENDED,
  DELIVERY_PAYMENT_PENDING,
  DELIVERY_PHYSICAL_EFFECT_PENDING,
  PARTNER_STORE_CLOSED,
  PRINT_FEED_UNATTENDED,
  PUBLIC_LINK_DELIVERY_WITHOUT_RUN,
  PUBLIC_LINK_ORDER_WAITING_DECISION,
} from './alert.constants';
import {
  PARTNER_STORE_OPEN_GRACE_MS,
  partnerStoreReader,
  type PartnerStoreReading,
} from './partner-store-watch';
import {
  decideStoreOpen,
  type StoreOpenInput,
} from '../public-store/branch-opening-hours';
import { readStoreOpenInput } from '../public-store/branch-opening-hours.service';
import {
  PRINT_FEED_CRITICAL_PENDING,
  printFeedArrivalFloor,
} from '../edge-print/print-feed-watch';
import { PrintFeedWatchService } from '../edge-print/print-feed-watch.service';
import {
  describeIfoodMisuseViolation,
  describeIfoodMisuseWarning,
  ifoodApplicationRef,
  IFOOD_APPLICATION_REF_UNKNOWN,
  toIfoodUsageDailyRows,
  withInactivityFallback,
  type IfoodMisuseSnapshot,
  type IfoodMisuseWarning,
} from '../integrations/ifood-misuse-metrics';
import { CHANNEL_ORDER_WITHOUT_STATION_ISSUE } from '../integrations/channel-item-station';
import { ifoodApplicationMaterial } from '../integrations/ifood-application-identity';
import {
  ifoodConnectionIdentityKey,
  resolveIfoodConnectionIdentity,
  type IfoodConnectionIdentity,
} from '../integrations/ifood-connection-identity';
import {
  formatIfoodGrantDate,
  IFOOD_GRANT_WARNING_DAYS,
  ifoodGrantBand,
  ifoodGrantDaysLeft,
  ifoodGrantRowState,
  ifoodGrantSourceMismatch,
  type IfoodGrantRowState,
  type IfoodGrantSourceField,
} from '../integrations/ifood-production-grant-expiry';
import { IfoodProductionDenied } from '../integrations/ifood-production-policy';
import {
  channelPollingSilence,
  channelSyncIntervalSeconds,
  eventDeliveryMode,
  webhookFallbackIntervalSeconds,
  WEBHOOK_HEALTH_WINDOW_MS,
} from '../integrations/channel-polling-cadence';
import { channelPollingBlock } from '../integrations/channel-account-quiesce';
import { IfoodMisuseMetricsService } from '../integrations/ifood-misuse-metrics.service';
import { isSecretVaultError } from '../secrets/master-key.provider';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import {
  OperationalAlertsService,
  type AlertInput,
} from './operational-alerts.service';
import {
  PUBLIC_STOREFRONT_FLOOD,
  publicStorefrontFloodEntityId,
} from './public-storefront-flood.service';
import {
  findPendingPhysicalEffects,
  lockPhysicalPendingAlert,
  PHYSICAL_PENDING_MAX_ROWS,
  physicalPendingAlertInput,
} from '../delivery/physical-completion-selector';

/**
 * Janela operacional: além disso, uma reserva atrasada ou uma espera na fila
 * deixam de ser "problema atual" e viram pendência abandonada → o sistema
 * encerra o registro automaticamente (no-show / expirada) em vez de alertar
 * eternamente com minutos absurdos.
 */
const STALE_OPERATIONAL_MIN = 6 * 60;
/**
 * O iFood da cerca de 8 minutos para o restaurante confirmar um pedido antes
 * de cancelar sozinho. Avisar em 4 deixa metade da janela para alguem agir —
 * mais cedo seria ruido de um ciclo de rede, mais tarde seria luto.
 */
const CHANNEL_COMMAND_STUCK_MIN = 4;
/**
 * Por quanto tempo um item sem produto, visto num pedido do iFood, mantem o
 * alerta de pedido retido aberto. A pendencia e por PRODUTO e so ganha
 * `lastSeenAt` novo quando um pedido com aquele item chega; o pedido retido
 * nao volta a atualiza-la. 30 minutos cobrem os 8 do iFood com folga para o
 * agendado e para quem so viu o alerta depois; passado isso sem pedido novo, o
 * pedido ja foi cancelado la e o alerta sai sozinho (a pendencia continua na
 * tela da conexao, e o proximo pedido com o mesmo item reabre o alerta).
 */
const CHANNEL_ORDER_HELD_WINDOW_MIN = 30;
/** Quantos nomes de item o alerta cita; o resto vira "e mais N". */
const CHANNEL_ORDER_HELD_NAMES = 3;
/**
 * Amostra lida por conexao. Se ela vier cheia, o total sai de uma contagem:
 * o "e mais N" da mensagem e numero de verdade, nunca o tamanho da amostra.
 */
const CHANNEL_ORDER_HELD_SAMPLE = 20;
/**
 * O que fazer, literal nos dois alertas de grant: renovar mora no console da
 * plataforma (Pedidos do iFood), e nao em nenhuma tela do restaurante.
 */
const IFOOD_GRANT_RENEW_HINT =
  'Renove em Pedidos do iFood no console da plataforma.';
/**
 * E o que fazer quando o grant vivo ja nao descreve a fonte: ele nao se
 * renova, e substituido por um novo — na mesma tela do console.
 */
const IFOOD_GRANT_REISSUE_HINT =
  'Emita uma nova autorização em Pedidos do iFood no console da plataforma.';
/**
 * Quanto tempo uma identidade ILEGIVEL fica em cache antes de o motor voltar
 * ao cofre. Sucesso nao tem prazo (a chave do cache ja muda quando a fonte
 * muda); erro tem, porque um cofre indisponivel por um minuto nao pode virar
 * BLOCKED ate o proximo deploy — nem uma decriptacao por minuto por conexao.
 */
const IFOOD_IDENTITY_RETRY_MS = 5 * 60_000;
/** Como a mensagem nomeia cada campo do grant que deixou de bater. */
const IFOOD_GRANT_SOURCE_LABEL: Record<IfoodGrantSourceField, string> = {
  clientId: 'o aplicativo',
  merchantId: 'a loja',
  credential: 'a credencial',
  adapterVersion: 'a versão do adapter',
  executionRevision: 'a revisão da conexão',
};
/**
 * Erros de identidade que sao do PROCESSO, nao da conexao: a chave do grant
 * (`IFOOD_PRODUCTION_GRANT_KEY`) ou a chave-mestra do cofre ausente onde o
 * motor roda. Um CRITICAL por conexao viva — inclusive de madrugada, que o
 * silencio noturno nao engole CRITICAL — seria pagear a filial inteira por
 * uma var de deploy. Nesses casos o motor nao sabe julgar a identidade: loga
 * e fica no calendario (vencido/vencendo), como antes.
 */
const IFOOD_IDENTITY_PROCESS_ERRORS = new Set([
  'IFOOD_PRODUCTION_KEY_MISSING',
  'SECRET_KEY_UNAVAILABLE',
  'SECRET_KEY_UNKNOWN_VERSION',
]);
/**
 * Patamares da pressao de comandos ambiguos, em fracao do teto do tenant.
 *
 * 70% ainda cabe numa reconciliacao tranquila durante a semana; 90% ja e
 * urgente, porque a taxa de chegada nao cai sozinha e o teto e duro. Nao existe
 * patamar em 100% de proposito: la o alerta chegaria junto com o bloqueio, e
 * aviso que so aparece depois do dano nao e aviso, e laudo.
 */
const IDEMPOTENCY_PRESSURE_WARNING = 0.7;
const IDEMPOTENCY_PRESSURE_CRITICAL = 0.9;
const ALERTS_ENGINE_BOOT_DELAY_MS = 8_000;
const MAX_ALERTS_ENGINE_BACKOFF_MS = 10 * 60_000;

/**
 * Os codigos que o adapter do iFood lanca quando a credencial nao produz
 * token. Os dois ultimos nunca viram resposta HTTP — sao lançados ANTES do
 * POST /oauth/token —, entao o gravador de uso nao os enxerga e o unico
 * vestigio deles e o `lastErrorCode` da conexao.
 */
const IFOOD_AUTH_ERROR_CODES = new Set([
  'IFOOD_AUTH_FAILED',
  'IFOOD_AUTH_INVALID',
  'IFOOD_CREDENTIALS_DISABLED',
  'IFOOD_SECRET_INVALID',
]);

/**
 * ENXURRADA NO LINK PUBLICO — a metade que se mede lendo o banco.
 *
 * As recusas por teto nao existem no banco (recusar nao grava nada, de
 * proposito) e chegam empurradas por `PublicStorefrontFloodService`. O que a
 * varredura consegue medir sozinha e o outro sintoma do mesmo ataque: quanto
 * daquilo que ENTROU o operador esta jogando fora.
 *
 * O denominador sao as DECISOES (recusado + aceito), e nao os tickets criados.
 * Numa enxurrada a fila enche de `PENDING_REVIEW` que ninguem tocou ainda; se
 * eles entrassem na conta, a taxa despencaria exatamente quando o ataque esta
 * no auge. O que interessa e: do que o humano julgou, quanto era lixo.
 *
 * TRES CONDICOES, e as tres precisam valer:
 *
 *   1. amostra minima — 10 decisoes. Duas recusas em duas decisoes e 100% e nao
 *      quer dizer nada;
 *   2. piso absoluto — 40%. Abaixo disso e operacao normal em qualquer loja;
 *   3. acima do NORMAL DA PROPRIA FILIAL — o dobro da taxa dos 7 dias
 *      anteriores. Uma loja que sempre recusa 30% nao pode receber alerta todo
 *      dia; uma que nunca recusa precisa receber ao chegar em 40%.
 *
 * O teto de 90% existe para a filial cronicamente recusadora: com o dobro puro,
 * quem normalmente recusa 50% nunca dispararia (100% e inalcancavel), e uma
 * fila 100% falsa passaria despercebida justamente onde o operador ja esta
 * cansado de recusar.
 */
const PUBLIC_ORDER_REJECTION_MIN_DECISIONS = 10;
const PUBLIC_ORDER_REJECTION_FLOOR = 0.4;
const PUBLIC_ORDER_REJECTION_BASELINE_MULTIPLIER = 2;
const PUBLIC_ORDER_REJECTION_CEILING = 0.9;
const PUBLIC_ORDER_REJECTION_BASELINE_MS = 7 * 24 * 60 * 60_000;
const PUBLIC_ORDER_WINDOW_MS = 3_600_000;

/**
 * COMIDA SEM CORRIDA — a carencia e a janela da regra A1.
 *
 * DEZ MINUTOS porque o preparo minimo padrao da filial e vinte: o alerta chega
 * com metade da janela de cozinha sobrando, que e o tempo que o operador tem
 * para confirmar o endereco na Central antes de a comida ficar pronta e parada
 * no balcao. Avisar no primeiro minuto seria ruido — o operador aceita e vai
 * resolver a corrida em seguida, e um alerta que dispara na operacao normal e o
 * unico jeito de perder um alerta para sempre.
 *
 * DOZE HORAS DE JANELA porque depois disso o pedido nao e mais pendencia: e
 * historia. Um alerta perpetuo sobre a entrega de terca que ninguem despachou
 * treina o operador a ignorar a lista inteira, e a lista e a mesma onde ele ve
 * mesa atrasada e estoque zerado.
 */
const PUBLIC_LINK_DELIVERY_GRACE_MS = 10 * 60_000;
const PUBLIC_LINK_DELIVERY_LOOKBACK_MS = 12 * 3_600_000;
/** Teto de linhas por varredura: a lista existe para ser agida, nao lida. */
const PUBLIC_LINK_DELIVERY_MAX_ALERTS = 25;

/**
 * A3 — PEDIDO DO LINK SEM DECISAO: a carencia, a escalada e o teto.
 *
 * DEZ MINUTOS DE CARENCIA porque decidir e um clique, mas ninguem le a fila de
 * olho nela: o balcao a le em rajadas, entre uma comanda e outra. Avisar no
 * primeiro minuto acenderia na operacao NORMAL, e alerta que dispara no ritmo
 * normal e o jeito mais rapido de treinar o operador a ignorar a lista inteira
 * — a mesma onde ele ve mesa atrasada e estoque zerado. E o mesmo numero da
 * carencia da regra A1, e por escolha: as duas medem o intervalo em que o
 * operador ainda esta trabalhando o pedido que acabou de chegar.
 *
 * MEIA HORA PARA VIRAR CRITICAL porque ali a promessa da propria loja ja
 * quebrou: o preparo padrao da filial e de 20 a 40 min e a comida nem comecou.
 * Escalar na MESMA linha (e nao criar um segundo tipo, como cozinha e bar
 * fazem) e de proposito — sao o mesmo pedido e a mesma acao; dois tipos
 * deixariam duas linhas abertas sobre um cliente so. Ao escalar, `createOrUpdate`
 * ainda cancela o adiamento, entao quem apertou "depois" aos 12 min volta a ser
 * incomodado aos 30.
 *
 * NAO HA JANELA DE ESQUECIMENTO como a das 12 h da A1: `expiresAt` ja e o fim
 * da pendencia. Passou dele, o aceite recusa o ticket (o prazo vale no CAS,
 * nao so no job de expiracao), e alertar sobre uma linha que ninguem consegue
 * mais aceitar seria mandar o operador procurar um botao que nao funciona.
 */
const PUBLIC_LINK_WAITING_GRACE_MS = 10 * 60_000;
const PUBLIC_LINK_WAITING_CRITICAL_MS = 30 * 60_000;
const PUBLIC_LINK_WAITING_MAX_ALERTS = 25;
/**
 * Preparo maximo de uma filial sem configuracao — o MESMO default que a caixa
 * de entrada usa para promover o agendado (`PublicOrderInboxService`). Divergir
 * aqui faria o alerta acender para um pedido que ainda nao esta na tela de
 * ninguem, e o operador procuraria na fila um cartao que nao esta la.
 */
const PUBLIC_LINK_DEFAULT_PREP_MINUTES = 40;

/**
 * V3 — ENTREGA QUE ACONTECEU E NAO CONCLUIU POR DENTRO: a carencia, a janela e
 * o teto do detector.
 *
 * DOIS MINUTOS DE CARENCIA contados da hora FISICA: o nucleo conclui no mesmo
 * commit do "Entreguei", entao uma entrega ainda pendente dois minutos depois
 * nao e corrida de relogio — e lacuna. A pendencia de estoque que o proprio
 * nucleo grava ja nasce com alerta, sem esperar a carencia.
 *
 * TRINTA DIAS DE JANELA para ABRIR alerta: a varredura roda a cada minuto e
 * nao pode reler a historia inteira da filial. O legado mais velho que isso e
 * do reparo (`delivery:physical-repair`). A janela NUNCA fecha alerta: o que
 * ja esta aberto e reconferido pelo id, com qualquer idade, e so resolve quando
 * a pendencia some de verdade.
 */
const DELIVERY_PHYSICAL_PENDING_GRACE_MS = 2 * 60_000;
const DELIVERY_PHYSICAL_PENDING_LOOKBACK_MS = 30 * 24 * 3_600_000;
const DELIVERY_PHYSICAL_PENDING_MAX_ALERTS = 25;
// Pendencias de pagamento de entrega (Entregas V3 4.4): quantas ocorrencias uma
// passada mantem em alerta. O fechamento reconfere pelo id, entao o teto nunca
// fecha um alerta cuja ocorrencia continua aberta.
const DOOR_PAYMENT_PENDING_MAX_ALERTS = 50;

type BranchScanClaim = {
  tenantId: string;
  branchId: string;
  scheduledAt: Date;
  ownerToken: string;
  fence: bigint;
  leaseName: string;
  lockIdentity: string;
  execution?: BackgroundJobLeaseExecutionContext;
};

/**
 * O que o motor lembra da identidade de uma conexao entre varreduras. `key` e
 * `ifoodConnectionIdentityKey` no momento da leitura: se a conexao mudar de
 * segredo, loja, revisao ou adapter, a chave muda e a entrada e refeita.
 */
type IfoodIdentityCacheEntry = {
  key: string;
  identity: IfoodConnectionIdentity | null;
  /** `IfoodProductionDenied.code`, o codigo do cofre, ou SOURCE_INVALID. */
  error: string | null;
  /** So com erro: ate quando a resposta vale sem voltar ao cofre. */
  retryAtMs: number;
};

/** O que a checagem do grant precisa saber de uma conexao iFood viva. */
type IfoodGrantConnection = {
  id: string;
  displayName: string;
  secretRef: string | null;
  config: Prisma.JsonValue | null;
  adapterVersion: number;
  executionRevision: number;
};

class AlertsEngineFenceLostError extends Error {
  constructor() {
    super('Operational alerts scan fence was lost');
    this.name = 'AlertsEngineFenceLostError';
  }
}

export interface AlertsEngineScanResult {
  branches: number;
  checked: number;
  disabled: number;
  superseded: number;
  failed: number;
  skipped: boolean;
  /** Falha global de enumeracao ou indisponibilidade em todas as filiais. */
  systemicFailure?: boolean;
}

export class AlertsEngineScanError extends Error {
  constructor(readonly result: AlertsEngineScanResult) {
    super(`Operational alerts scan failed for ${result.failed} branch(es)`);
    this.name = 'AlertsEngineScanError';
  }
}

@Injectable()
export class AlertsEngineService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AlertsEngineService.name);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private running = false;
  private intervalMs = 60_000;
  private scheduledFailures = 0;
  private degradedSinceMs: number | null = null;
  /** `tenant:conexao` -> ultimo dia ja gravado no livro de uso do iFood. */
  private readonly ifoodUsageDayWritten = new Map<string, string>();
  /** `tenant:conexao` -> identidade efetiva lida por ultimo (ver o tipo). */
  private readonly ifoodIdentityCache = new Map<
    string,
    IfoodIdentityCacheEntry
  >();
  /**
   * `tenant:conexao` -> a loja do parceiro EM SUSPEITA de fechada no horario
   * (`checkPartnerStoreClosed`): o `fetchedAt` da primeira leitura "nao
   * aberta" valida, ou `null` quando so houve leitura de antes da carencia.
   * Em memoria do processo de proposito: se o worker reiniciar, a suspeita se
   * perde e o aviso custa um ciclo a mais (~60 s) para confirmar — nada abre
   * por engano, so mais tarde.
   */
  private readonly partnerStoreSuspicion = new Map<string, number | null>();

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly alerts: OperationalAlertsService,
    private readonly audit: AuditLogService,
    private readonly idempotency: IdempotencyService,
    // Opcional: o spec constroi o motor sem ele e a checagem do iFood e pulada.
    @Optional()
    private readonly ifoodMisuse?: IfoodMisuseMetricsService,
    // Opcional pelo mesmo motivo: sem o registro de vigia, a checagem de
    // impressao desassistida e pulada em vez de derrubar a varredura inteira.
    @Optional()
    private readonly printFeedWatch?: PrintFeedWatchService,
    // Opcional pelo mesmo motivo: sem a sala, a varredura dos conflitos da
    // porta abre a ocorrencia e o detector reemite o aviso depois (Entregas
    // V3 4.4). `RealtimeModule` e global; o Nest injeta o real.
    @Optional()
    private readonly realtime?: RealtimeService,
    // Opcional pelo mesmo motivo: sem o cofre, a checagem do grant do iFood
    // le so o calendario (vencido/vencendo) e nunca julga a identidade.
    // Fica DEPOIS da sala porque a ordem posicional e contrato dos specs que
    // constroem o motor sem o Nest (`delivery-incidents.integration.spec.ts`
    // passa a sala na 9a posicao desde a V3; o cofre entra na 10a).
    @Optional()
    private readonly secrets?: SecretResolverService,
  ) {}

  onModuleInit() {
    if (!shouldRunAlertsEngine(this.config)) {
      this.logger.log('Alerts engine inline desabilitado ou delegado a fila');
      return;
    }
    this.intervalMs = this.config.get<number>(
      'ALERTS_ENGINE_INTERVAL_MS',
      60_000,
    );
    this.active = true;
    // Primeira varredura logo apos o boot; recorrencia adaptativa depois.
    this.scheduleNext(ALERTS_ENGINE_BOOT_DELAY_MS);
  }

  onModuleDestroy() {
    this.active = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleNext(delayMs: number): void {
    if (!this.active) return;
    this.timer = setTimeout(() => {
      void this.runScheduledChecks();
    }, delayMs);
    this.timer.unref?.();
  }

  private async runScheduledChecks(): Promise<void> {
    try {
      const result = await this.runAllChecks();
      if (!result.skipped) {
        if (result.systemicFailure) this.recordScheduledFailure();
        else this.recordScheduledRecovery();
      }
    } catch (error) {
      // Barreira final: o callback do timer nunca pode produzir rejeicao nao
      // observada. O descritor seguro evita mensagem, stack, URL ou PII.
      this.logFailure('scheduler', error);
      this.recordScheduledFailure();
    } finally {
      this.scheduleNext(this.scheduledRetryDelayMs());
    }
  }

  private recordScheduledFailure(): void {
    if (this.scheduledFailures === 0) {
      this.degradedSinceMs = Date.now();
    }
    this.scheduledFailures += 1;
    this.logger.warn(
      JSON.stringify({
        event: 'operational_alerts_scheduler_backoff',
        consecutiveFailures: this.scheduledFailures,
        retryInMs: this.scheduledRetryDelayMs(),
      }),
    );
  }

  private recordScheduledRecovery(): void {
    if (this.scheduledFailures === 0) return;
    const recoveredAt = Date.now();
    this.logger.log(
      JSON.stringify({
        event: 'operational_alerts_scheduler_recovered',
        failedAttempts: this.scheduledFailures,
        degradedForMs: Math.max(
          0,
          recoveredAt - (this.degradedSinceMs ?? recoveredAt),
        ),
      }),
    );
    this.scheduledFailures = 0;
    this.degradedSinceMs = null;
  }

  private scheduledRetryDelayMs(): number {
    if (this.scheduledFailures === 0) return this.intervalMs;
    const exponent = Math.min(this.scheduledFailures - 1, 10);
    return Math.min(
      Math.max(this.intervalMs, MAX_ALERTS_ENGINE_BACKOFF_MS),
      this.intervalMs * 2 ** exponent,
    );
  }

  async runAllChecks(
    options: {
      throwOnFailure?: boolean;
      now?: Date;
      execution?: BackgroundJobLeaseExecutionContext;
    } = {},
  ): Promise<AlertsEngineScanResult> {
    options.execution?.signal.throwIfAborted();
    if (this.running) {
      return {
        branches: 0,
        checked: 0,
        disabled: 0,
        superseded: 0,
        failed: 0,
        skipped: true,
      };
    }
    this.running = true;
    const result: AlertsEngineScanResult = {
      branches: 0,
      checked: 0,
      disabled: 0,
      superseded: 0,
      failed: 0,
      skipped: false,
    };
    const now = options.now ?? new Date();
    let unavailableBranchFailures = 0;
    try {
      const branches = await this.prisma.branch.findMany({
        // `publicOrderingEnabled` entra no mesmo `select` porque e o portao da
        // regra de enxurrada: filial sem link publico nao paga nenhuma consulta
        // a mais por varredura, e a esmagadora maioria delas esta nesse caso.
        select: { id: true, tenantId: true, publicOrderingEnabled: true },
      });
      result.branches = branches.length;
      for (const branch of branches) {
        options.execution?.signal.throwIfAborted();
        let claim: BranchScanClaim | null = null;
        try {
          claim = await this.claimBranchScan(
            branch.tenantId,
            branch.id,
            now,
            options.execution,
          );
          if (!claim) {
            result.superseded += 1;
            continue;
          }
          const settings = await this.settingsService.ensureBranchSettings(
            branch.tenantId,
            branch.id,
            options.execution,
          );
          if (!settings.enableOperationalAlerts) {
            await this.completeBranchScan(claim);
            result.disabled += 1;
            continue;
          }
          const ctx = { tenantId: branch.tenantId, branchId: branch.id };
          await this.checkLateTickets(ctx, settings, now, claim);
          await this.checkTables(ctx, settings, now, claim);
          await this.checkLowStock(ctx, settings, claim);
          await this.checkReservations(ctx, settings, now, claim);
          await this.checkWaitlist(ctx, settings, now, claim);
          await this.checkChannelIntegration(ctx, now, claim);
          await this.checkChannelOrdersHeld(ctx, now, claim);
          await this.checkChannelOrdersWithoutKitchen(ctx, claim);
          const noGrant = await this.checkIfoodGrantExpiry(ctx, now, claim);
          await this.checkChannelPollingSilence(ctx, now, claim, noGrant);
          await this.checkPartnerStoreClosed(ctx, now, claim);
          await this.checkIfoodApiMisuse(ctx, now, claim);
          await this.checkIdempotencyPressure(ctx, claim);
          await this.checkPrintFeedUnattended(ctx, now, claim);
          await this.checkPublicStorefrontFlood(
            ctx,
            branch.publicOrderingEnabled,
            now,
            claim,
          );
          await this.checkPublicLinkDeliveryWithoutRun(
            ctx,
            branch.publicOrderingEnabled,
            now,
            claim,
          );
          await this.checkPublicLinkOrderWaitingDecision(
            ctx,
            settings,
            branch.publicOrderingEnabled,
            now,
            claim,
          );
          await this.checkDeliveryPhysicalEffectsPending(ctx, now, claim);
          await this.checkDoorPaymentConflicts(ctx, now, claim);
          await this.checkDeliveryIncidentsUnattended(ctx, now, claim);
          await this.completeBranchScan(claim);
          result.checked += 1;
        } catch (error) {
          options.execution?.signal.throwIfAborted();
          if (error instanceof AlertsEngineFenceLostError) {
            result.superseded += 1;
            continue;
          }
          result.failed += 1;
          if (isDatabaseUnavailable(error)) {
            unavailableBranchFailures += 1;
          }
          if (claim) {
            try {
              await this.abandonBranchScan(claim);
            } catch (abandonError) {
              this.logFailure('branch-abandon', abandonError, branch.id);
            }
          }
          this.logFailure('branch-scan', error, branch.id);
        }
      }
      if (
        result.branches > 0 &&
        unavailableBranchFailures === result.branches
      ) {
        result.systemicFailure = true;
      }
    } catch (error) {
      options.execution?.signal.throwIfAborted();
      result.failed += 1;
      result.systemicFailure = true;
      this.logFailure('branch-enumeration', error);
    } finally {
      this.running = false;
    }
    if (result.failed > 0 && options.throwOnFailure) {
      throw new AlertsEngineScanError(result);
    }
    return result;
  }

  /**
   * Avanca o relogio logico e troca owner/fence na mesma transacao. Um slot
   * igual nao entra enquanto seu owner estiver vivo; um slot mais novo sempre
   * preempta o anterior. Cada efeito revalida esse token sob a mesma trava.
   */
  private async claimBranchScan(
    tenantId: string,
    branchId: string,
    scheduledAt: Date,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<BranchScanClaim | null> {
    execution?.signal.throwIfAborted();
    const ownerToken = randomUUID();
    const leaseName = alertScanLeaseName(tenantId, branchId);
    const lockIdentity = alertScanLockIdentity(tenantId, branchId);
    const watermarkName = alertScanWatermarkName(tenantId, branchId);
    const ttlMs = this.scanFenceTtlMs();

    return this.prisma.$transaction(async (tx) => {
      await execution?.assertOwnedWithin(tx);
      execution?.signal.throwIfAborted();
      await this.lockBranchScan(tx, lockIdentity);
      const databaseNow = await this.databaseNow(tx, tenantId, branchId);
      const [watermark, currentLease] = await Promise.all([
        tx.backgroundJobWatermark.findUnique({
          where: { name: watermarkName },
        }),
        tx.backgroundJobLease.findUnique({ where: { name: leaseName } }),
      ]);

      if (
        watermark?.lastCompletedAt &&
        watermark.lastCompletedAt.getTime() >= scheduledAt.getTime()
      ) {
        return null;
      }
      if (
        watermark &&
        watermark.lastClaimedAt.getTime() > scheduledAt.getTime()
      ) {
        return null;
      }
      const sameSlotIsActive =
        watermark?.lastClaimedAt.getTime() === scheduledAt.getTime() &&
        currentLease !== null &&
        currentLease.leaseExpiresAt.getTime() > databaseNow.getTime();
      if (sameSlotIsActive) return null;

      const leaseExpiresAt = new Date(databaseNow.getTime() + ttlMs);
      const lease = await tx.backgroundJobLease.upsert({
        where: { name: leaseName },
        create: {
          name: leaseName,
          ownerToken,
          fence: 1n,
          heartbeatAt: databaseNow,
          leaseExpiresAt,
        },
        update: {
          ownerToken,
          fence: { increment: 1n },
          heartbeatAt: databaseNow,
          leaseExpiresAt,
        },
        select: { fence: true },
      });
      await tx.backgroundJobWatermark.upsert({
        where: { name: watermarkName },
        create: { name: watermarkName, lastClaimedAt: scheduledAt },
        update: { lastClaimedAt: scheduledAt },
      });

      return {
        tenantId,
        branchId,
        scheduledAt,
        ownerToken,
        fence: lease.fence,
        leaseName,
        lockIdentity,
        execution,
      };
    });
  }

  private async completeBranchScan(claim: BranchScanClaim): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await claim.execution?.assertOwnedWithin(tx);
      claim.execution?.signal.throwIfAborted();
      const databaseNow = await this.assertBranchScanClaim(tx, claim, false);
      const completed = await tx.backgroundJobWatermark.updateMany({
        where: {
          name: alertScanWatermarkName(claim.tenantId, claim.branchId),
          lastClaimedAt: claim.scheduledAt,
          OR: [
            { lastCompletedAt: null },
            { lastCompletedAt: { lt: claim.scheduledAt } },
          ],
        },
        data: { lastCompletedAt: claim.scheduledAt },
      });
      if (completed.count !== 1) throw new AlertsEngineFenceLostError();
      await tx.backgroundJobLease.updateMany({
        where: {
          name: claim.leaseName,
          ownerToken: claim.ownerToken,
          fence: claim.fence,
        },
        data: { heartbeatAt: databaseNow, leaseExpiresAt: databaseNow },
      });
    });
  }

  private async abandonBranchScan(claim: BranchScanClaim): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await claim.execution?.assertOwnedWithin(tx);
      claim.execution?.signal.throwIfAborted();
      await this.lockBranchScan(tx, claim.lockIdentity);
      const [watermark, lease, databaseNow] = await Promise.all([
        tx.backgroundJobWatermark.findUnique({
          where: {
            name: alertScanWatermarkName(claim.tenantId, claim.branchId),
          },
        }),
        tx.backgroundJobLease.findUnique({
          where: { name: claim.leaseName },
        }),
        this.databaseNow(tx, claim.tenantId, claim.branchId),
      ]);
      if (
        !watermark ||
        watermark.lastClaimedAt.getTime() !== claim.scheduledAt.getTime() ||
        !lease ||
        lease.ownerToken !== claim.ownerToken ||
        lease.fence !== claim.fence
      ) {
        return;
      }

      if (watermark.lastCompletedAt) {
        await tx.backgroundJobWatermark.update({
          where: { name: watermark.name },
          data: { lastClaimedAt: watermark.lastCompletedAt },
        });
      } else {
        await tx.backgroundJobWatermark.delete({
          where: { name: watermark.name },
        });
      }
      await tx.backgroundJobLease.updateMany({
        where: {
          name: claim.leaseName,
          ownerToken: claim.ownerToken,
          fence: claim.fence,
        },
        data: { heartbeatAt: databaseNow, leaseExpiresAt: databaseNow },
      });
    });
  }

  private async withBranchScanEffect<T>(
    claim: BranchScanClaim,
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
    /**
     * Uma trava de transacao a tomar ANTES de qualquer outra coisa — antes da
     * lease do job (`FOR UPDATE`) e da cerca da filial —, para quem precisa
     * se serializar com outro escritor sem segurar linha nenhuma enquanto
     * espera (ver `lockPhysicalPendingAlert`).
     */
    serialize?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        if (serialize) await serialize(tx);
        // O fence global da fila e o efeito operacional ficam no mesmo commit;
        // o fence por filial continua protegendo slots concorrentes.
        await claim.execution?.assertOwnedWithin(tx);
        claim.execution?.signal.throwIfAborted();
        await this.assertBranchScanClaim(tx, claim, true);
        return operation(tx);
      },
      { maxWait: 5_000, timeout: 30_000 },
    );
  }

  private async upsertAlert(
    claim: BranchScanClaim,
    input: AlertInput,
    serialize?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<void> {
    const alert = await this.withBranchScanEffect(
      claim,
      (tx) => this.alerts.createOrUpdate(input, tx, false),
      serialize,
    );
    claim.execution?.signal.throwIfAborted();
    this.alerts.publishUpsert(input, alert);
  }

  /** Fecha os alertas ativos de EXATAMENTE estas entidades (e so delas). */
  private async resolveReconfirmedAlerts(
    claim: BranchScanClaim,
    types: string[],
    entity: string,
    entityIds: readonly string[],
  ): Promise<void> {
    if (entityIds.length === 0) return;
    const resolved = await this.withBranchScanEffect(claim, (tx) =>
      this.alerts.resolveByReferences(
        claim.tenantId,
        claim.branchId,
        types,
        entity,
        entityIds,
        tx,
        false,
      ),
    );
    claim.execution?.signal.throwIfAborted();
    if (resolved > 0) {
      this.alerts.publishResolvedStale(claim.tenantId, claim.branchId, types);
    }
  }

  private async resolveStaleAlerts(
    claim: BranchScanClaim,
    types: string[],
    activeEntityIds: string[],
  ): Promise<void> {
    const resolved = await this.withBranchScanEffect(claim, (tx) =>
      this.alerts.resolveStale(
        claim.tenantId,
        claim.branchId,
        types,
        activeEntityIds,
        tx,
        false,
      ),
    );
    claim.execution?.signal.throwIfAborted();
    if (resolved > 0) {
      this.alerts.publishResolvedStale(claim.tenantId, claim.branchId, types);
    }
  }

  private async assertBranchScanClaim(
    tx: Prisma.TransactionClient,
    claim: BranchScanClaim,
    renew: boolean,
  ): Promise<Date> {
    await this.lockBranchScan(tx, claim.lockIdentity);
    const databaseNow = await this.databaseNow(
      tx,
      claim.tenantId,
      claim.branchId,
    );
    const [watermark, lease] = await Promise.all([
      tx.backgroundJobWatermark.findUnique({
        where: {
          name: alertScanWatermarkName(claim.tenantId, claim.branchId),
        },
      }),
      tx.backgroundJobLease.findUnique({
        where: { name: claim.leaseName },
      }),
    ]);
    if (
      !watermark ||
      watermark.lastClaimedAt.getTime() !== claim.scheduledAt.getTime() ||
      !lease ||
      lease.ownerToken !== claim.ownerToken ||
      lease.fence !== claim.fence ||
      lease.leaseExpiresAt.getTime() <= databaseNow.getTime()
    ) {
      throw new AlertsEngineFenceLostError();
    }

    if (renew) {
      const renewed = await tx.backgroundJobLease.updateMany({
        where: {
          name: claim.leaseName,
          ownerToken: claim.ownerToken,
          fence: claim.fence,
          leaseExpiresAt: { gt: databaseNow },
        },
        data: {
          heartbeatAt: databaseNow,
          leaseExpiresAt: new Date(
            databaseNow.getTime() + this.scanFenceTtlMs(),
          ),
        },
      });
      if (renewed.count !== 1) throw new AlertsEngineFenceLostError();
    }
    return databaseNow;
  }

  private lockBranchScan(
    tx: Prisma.TransactionClient,
    lockIdentity: string,
  ): Promise<unknown> {
    return tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
    );
  }

  private async databaseNow(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
  ): Promise<Date> {
    const rows = await tx.$queryRaw<Array<{ now: Date }>>`
      SELECT CURRENT_TIMESTAMP AS "now"
      FROM "Branch"
      WHERE "tenantId" = ${tenantId}
        AND "id" = ${branchId}
      LIMIT 1
    `;
    const now = rows[0]?.now;
    if (!(now instanceof Date)) throw new Error('Database clock unavailable');
    return now;
  }

  private scanFenceTtlMs(): number {
    const configured = Number(
      this.config.get<number>('BACKGROUND_JOBS_LEASE_TIMEOUT_MS', 300_000) ??
        300_000,
    );
    return Number.isFinite(configured) && configured > 0 ? configured : 300_000;
  }

  private logFailure(scope: string, error: unknown, branchId?: string): void {
    this.logger.error(
      JSON.stringify({
        event: 'operational_alerts_scan_failed',
        scope,
        ...(branchId ? { branchRef: opaqueOperationalRef(branchId) } : {}),
        ...safeErrorDescriptor(error),
      }),
    );
  }

  // ---- Cozinha / Bar atrasados ------------------------------------------

  private async checkLateTickets(
    ctx: Ctx,
    settings: {
      lateOrderThresholdMinutes: number;
      criticalOrderThresholdMinutes: number;
    },
    now: Date,
    claim: BranchScanClaim,
  ) {
    const tickets = await this.prisma.kitchenTicket.findMany({
      where: {
        ...ctx,
        status: {
          in: [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PREPARATION],
        },
        // Pronto pelo tempo (15/11/2026): a comanda que nasceu com prazo da
        // loja (`readyDeadlineAt`) e vigiada pelo prazo dela, no aviso
        // `ORDER_READY_OVERDUE` (vigia `kitchen.ready-overdue.scan`), e nao
        // pelos 20/35 min desde a criacao: sem este corte a Central gritaria
        // aos 20 min num pedido de 40 a 60. A mesa, o balcao fora do relogio e
        // a comanda de antes da coluna continuam aqui. O aviso antigo aberto
        // de uma comanda com prazo fecha sozinho no `resolveStaleAlerts`
        // abaixo, porque ela deixa de estar na lista de ativos.
        readyDeadlineAt: null,
      },
      select: {
        id: true,
        createdAt: true,
        kitchenStation: { select: { type: true } },
        order: {
          select: {
            session: {
              select: { table: { select: { code: true, name: true } } },
            },
          },
        },
      },
    });

    const kitchenLate: string[] = [];
    const kitchenCritical: string[] = [];
    const barLate: string[] = [];
    const barCritical: string[] = [];
    for (const ticket of tickets) {
      const minutes = minutesSince(ticket.createdAt, now);
      if (minutes < settings.lateOrderThresholdMinutes) continue;
      const critical = minutes >= settings.criticalOrderThresholdMinutes;
      const isBar = ticket.kitchenStation.type === 'BAR';
      const type = isBar
        ? critical
          ? 'BAR_TICKET_CRITICAL'
          : 'BAR_TICKET_LATE'
        : critical
          ? 'KITCHEN_TICKET_CRITICAL'
          : 'KITCHEN_TICKET_LATE';
      if (type === 'BAR_TICKET_CRITICAL') barCritical.push(ticket.id);
      else if (type === 'BAR_TICKET_LATE') barLate.push(ticket.id);
      else if (type === 'KITCHEN_TICKET_CRITICAL')
        kitchenCritical.push(ticket.id);
      else kitchenLate.push(ticket.id);
      const label = tableLabel(ticket.order?.session?.table);
      await this.upsertAlert(claim, {
        ...ctx,
        type,
        severity: critical ? AlertSeverity.CRITICAL : AlertSeverity.WARNING,
        title: critical
          ? `Pedido crítico ${isBar ? 'no bar' : 'na produção'}`
          : `Pedido atrasado ${isBar ? 'no bar' : 'na produção'}`,
        message: `${label} está há ${minutes} min ${isBar ? 'no bar' : 'em produção'}.`,
        entity: 'KitchenTicket',
        entityId: ticket.id,
        metadata: {
          elapsedMinutes: minutes,
          stationType: ticket.kitchenStation.type,
        },
      });
    }
    await this.resolveStaleAlerts(claim, ['KITCHEN_TICKET_LATE'], kitchenLate);
    await this.resolveStaleAlerts(
      claim,
      ['KITCHEN_TICKET_CRITICAL'],
      kitchenCritical,
    );
    await this.resolveStaleAlerts(claim, ['BAR_TICKET_LATE'], barLate);
    await this.resolveStaleAlerts(claim, ['BAR_TICKET_CRITICAL'], barCritical);
  }

  // ---- Mesas -------------------------------------------------------------

  private async checkTables(
    ctx: Ctx,
    settings: {
      occupiedTableAlertMinutes: number;
      waitingPaymentAlertMinutes: number;
      dirtyTableAlertMinutes: number;
    },
    now: Date,
    claim: BranchScanClaim,
  ) {
    const tables = await this.prisma.restaurantTable.findMany({
      where: { ...ctx },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        updatedAt: true,
        sessions: {
          where: { status: TableSessionStatus.OPEN },
          select: { openedAt: true },
          take: 1,
          orderBy: { openedAt: 'desc' },
        },
      },
    });

    const occupied: string[] = [];
    const waiting: string[] = [];
    const dirty: string[] = [];

    for (const table of tables) {
      const label = tableLabel(table);
      if (
        table.status === TableStatus.WAITING_PAYMENT &&
        settings.waitingPaymentAlertMinutes > 0 &&
        minutesSince(table.updatedAt, now) >=
          settings.waitingPaymentAlertMinutes
      ) {
        waiting.push(table.id);
        await this.upsertAlert(claim, {
          ...ctx,
          type: 'TABLE_WAITING_PAYMENT_TOO_LONG',
          severity: AlertSeverity.WARNING,
          title: 'Conta aguardando pagamento',
          message: `${label} está aguardando pagamento há ${minutesSince(table.updatedAt, now)} min.`,
          entity: 'RestaurantTable',
          entityId: table.id,
        });
      }

      if (
        table.status === TableStatus.DIRTY &&
        settings.dirtyTableAlertMinutes > 0 &&
        minutesSince(table.updatedAt, now) >= settings.dirtyTableAlertMinutes
      ) {
        dirty.push(table.id);
        await this.upsertAlert(claim, {
          ...ctx,
          type: 'TABLE_DIRTY_TOO_LONG',
          severity: AlertSeverity.INFO,
          title: 'Mesa suja',
          message: `${label} está suja há ${minutesSince(table.updatedAt, now)} min.`,
          entity: 'RestaurantTable',
          entityId: table.id,
        });
      }

      const openedAt = table.sessions[0]?.openedAt;
      if (
        openedAt &&
        settings.occupiedTableAlertMinutes > 0 &&
        minutesSince(openedAt, now) >= settings.occupiedTableAlertMinutes
      ) {
        occupied.push(table.id);
        await this.upsertAlert(claim, {
          ...ctx,
          type: 'TABLE_OCCUPIED_TOO_LONG',
          severity: AlertSeverity.INFO,
          title: 'Mesa ocupada há muito tempo',
          message: `${label} está ocupada há ${formatElapsed(minutesSince(openedAt, now))}.`,
          entity: 'RestaurantTable',
          entityId: table.id,
        });
      }
    }

    await this.resolveStaleAlerts(
      claim,
      ['TABLE_WAITING_PAYMENT_TOO_LONG'],
      waiting,
    );
    await this.resolveStaleAlerts(claim, ['TABLE_DIRTY_TOO_LONG'], dirty);
    await this.resolveStaleAlerts(claim, ['TABLE_OCCUPIED_TOO_LONG'], occupied);
  }

  // ---- Estoque -----------------------------------------------------------

  private async checkLowStock(
    ctx: Ctx,
    settings: { lowStockAlertEnabled: boolean },
    claim: BranchScanClaim,
  ) {
    if (!settings.lowStockAlertEnabled) {
      await this.resolveStaleAlerts(claim, ['LOW_STOCK', 'OUT_OF_STOCK'], []);
      return;
    }
    const ingredients = await this.prisma.ingredient.findMany({
      where: { ...ctx, isActive: true },
      select: {
        id: true,
        name: true,
        unit: true,
        currentStock: true,
        minimumStock: true,
      },
    });

    const low: string[] = [];
    const out: string[] = [];
    for (const ing of ingredients) {
      const current = Number(ing.currentStock);
      const min = Number(ing.minimumStock);
      if (current <= 0) {
        out.push(ing.id);
        await this.upsertAlert(claim, {
          ...ctx,
          type: 'OUT_OF_STOCK',
          severity: AlertSeverity.CRITICAL,
          title: 'Ingrediente zerado',
          message: `${ing.name} está sem estoque.`,
          entity: 'Ingredient',
          entityId: ing.id,
          metadata: { current, min },
        });
      } else if (current <= min) {
        low.push(ing.id);
        await this.upsertAlert(claim, {
          ...ctx,
          type: 'LOW_STOCK',
          severity: AlertSeverity.WARNING,
          title: 'Estoque baixo',
          message: `${ing.name} está abaixo do mínimo: ${current} ${ing.unit} (mín. ${min}).`,
          entity: 'Ingredient',
          entityId: ing.id,
          metadata: { current, min },
        });
      }
    }
    await this.resolveStaleAlerts(claim, ['OUT_OF_STOCK'], out);
    await this.resolveStaleAlerts(claim, ['LOW_STOCK'], low);
  }

  // ---- Canais de venda (iFood e afins) -----------------------------------

  /**
   * O que o lojista ve quando o marketplace para de receber pedido.
   *
   * Existe porque esse e o unico modo de falha caro que nao produz erro
   * nenhum na tela: o comando de aceite fica no diario esperando envio, o
   * pedido some do app do cliente por decurso e o salao so descobre quando o
   * faturamento do dia nao fecha.
   *
   * Duas condicoes distintas de proposito. A conexao DEGRADED e um AVISO — ela
   * continua drenando comandos, e um guard de paginacao degrada a conexao com
   * o parceiro perfeitamente vivo. O comando parado e o INCIDENTE: e o que
   * significa pedido expirando agora.
   */
  private async checkChannelIntegration(
    ctx: Ctx,
    now: Date,
    claim: BranchScanClaim,
  ) {
    const rows = await this.prisma.integrationConnection.findMany({
      where: {
        // tenantId/branchId LITERAIS, nao `...ctx`. O gate de escopo de tenant
        // le o TEXTO dos argumentos e nao enxerga spread — com o espalhamento a
        // consulta contava como "sem escopo" e derrubava o primeiro job do CI,
        // que roda antes do build. Escrever os dois nao e redundancia: e o que
        // deixa a catraca conseguir provar o que ja era verdade.
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        status: {
          in: [
            IntegrationConnectionStatus.ACTIVE,
            IntegrationConnectionStatus.DEGRADED,
          ],
        },
      },
      select: { id: true, displayName: true, brandId: true, status: true },
    });
    const connections = await this.withStoreName(ctx, rows);

    const degraded: string[] = [];
    for (const connection of connections) {
      if (connection.status !== IntegrationConnectionStatus.DEGRADED) continue;
      degraded.push(connection.id);
      await this.upsertAlert(claim, {
        ...ctx,
        type: 'CHANNEL_INTEGRATION_DEGRADED',
        severity: AlertSeverity.WARNING,
        title: 'Integração de canal instável',
        // A instrucao e literal porque nao ha outra saida: a API nao aceita
        // transicao manual de volta para ativa. So um teste com sucesso ou uma
        // sincronizacao bem-sucedida tiram a conexao deste estado.
        message: `${connection.displayName} está com a conexão degradada. Abra Integrações e clique em Testar conexão.`,
        entity: 'IntegrationConnection',
        entityId: connection.id,
      });
    }

    const stuck: string[] = [];
    if (connections.length > 0) {
      // Um groupBy por conexao em vez de uma consulta por conexao: a varredura
      // roda por filial a cada minuto e o diario cresce com o movimento.
      const backlog = await this.prisma.providerCommandJournal.groupBy({
        by: ['connectionId'],
        where: {
          // Mesma razao da consulta acima: literais para o gate enxergar.
          tenantId: ctx.tenantId,
          branchId: ctx.branchId,
          connectionId: { in: connections.map((item) => item.id) },
          // PENDING e JA DEVIDO. Um comando em backoff de retentativa nao esta
          // parado — esta esperando a hora — e alertar sobre ele transformaria
          // toda instabilidade passageira do provedor em alarme.
          status: ProviderCommandStatus.PENDING,
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
        },
        _min: { createdAt: true },
        _count: { _all: true },
      });

      const nameById = new Map(
        connections.map((item) => [item.id, item.displayName]),
      );
      for (const group of backlog) {
        const oldest = group._min.createdAt;
        if (!oldest) continue;
        const waitingMin = minutesSince(oldest, now);
        if (waitingMin < CHANNEL_COMMAND_STUCK_MIN) continue;
        stuck.push(group.connectionId);
        await this.upsertAlert(claim, {
          ...ctx,
          type: 'CHANNEL_COMMAND_STUCK',
          severity: AlertSeverity.CRITICAL,
          title: 'Canal não está recebendo as confirmações',
          message: `${nameById.get(group.connectionId) ?? 'Canal de venda'}: ${group._count._all} confirmação(ões) aguardando envio há ${formatElapsed(waitingMin)}. O pedido pode ser cancelado pelo aplicativo.`,
          entity: 'IntegrationConnection',
          entityId: group.connectionId,
          metadata: { pending: group._count._all, waitingMin },
        });
      }
    }

    await this.resolveStaleAlerts(
      claim,
      ['CHANNEL_INTEGRATION_DEGRADED'],
      degraded,
    );
    await this.resolveStaleAlerts(claim, ['CHANNEL_COMMAND_STUCK'], stuck);
  }

  // ---- Pedido do iFood retido por item sem produto -----------------------

  /**
   * PEDIDO RETIDO: o pedido chegou, mas um item nao tem produto daqui.
   *
   * O motor LE o estado, nao participa da sincronizacao: a fonte e a pendencia
   * `MAPPING_MISSING` de PRODUTO que o materializador abre
   * (`raiseProductMappingIssues`), aberta na revisao ATUAL da conexao e vista
   * na janela `CHANNEL_ORDER_HELD_WINDOW_MIN`. Um alerta por conexao; vincular
   * o item resolve a pendencia e o alerta sai no ciclo seguinte.
   */
  private async checkChannelOrdersHeld(
    ctx: Ctx,
    now: Date,
    claim: BranchScanClaim,
  ) {
    const rows = await this.prisma.integrationConnection.findMany({
      where: {
        // Literais (nao spread): a catraca de escopo de tenant le o texto.
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        provider: 'ifood',
        status: {
          in: [
            IntegrationConnectionStatus.ACTIVE,
            IntegrationConnectionStatus.DEGRADED,
          ],
        },
      },
      select: {
        id: true,
        displayName: true,
        brandId: true,
        executionRevision: true,
      },
    });
    const connections = await this.withStoreName(ctx, rows);
    const since = new Date(
      now.getTime() - CHANNEL_ORDER_HELD_WINDOW_MIN * 60_000,
    );
    const held: string[] = [];
    for (const connection of connections) {
      const issues = await this.prisma.integrationReconciliationIssue.findMany({
        where: {
          tenantId: ctx.tenantId,
          branchId: ctx.branchId,
          connectionId: connection.id,
          executionRevision: connection.executionRevision,
          issueType: 'MAPPING_MISSING',
          entityType: IntegrationEntityType.PRODUCT,
          status: {
            in: [
              IntegrationReconciliationStatus.OPEN,
              IntegrationReconciliationStatus.ACKNOWLEDGED,
            ],
          },
          lastSeenAt: { gte: since },
        },
        select: { expected: true, actual: true, lastSeenAt: true },
        orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }],
        take: CHANNEL_ORDER_HELD_SAMPLE,
      });
      if (issues.length === 0) continue;
      held.push(connection.id);
      const heldItems =
        issues.length < CHANNEL_ORDER_HELD_SAMPLE
          ? issues.length
          : await this.prisma.integrationReconciliationIssue.count({
              where: {
                tenantId: ctx.tenantId,
                branchId: ctx.branchId,
                connectionId: connection.id,
                executionRevision: connection.executionRevision,
                issueType: 'MAPPING_MISSING',
                entityType: IntegrationEntityType.PRODUCT,
                status: {
                  in: [
                    IntegrationReconciliationStatus.OPEN,
                    IntegrationReconciliationStatus.ACKNOWLEDGED,
                  ],
                },
                lastSeenAt: { gte: since },
              },
            });
      const names = [
        ...new Set(
          issues.map(
            (issue) => heldItemName(issue.expected) ?? 'item sem nome',
          ),
        ),
      ];
      const orders = [
        ...new Set(
          issues
            .map((issue) => heldOrderRef(issue.actual))
            .filter((ref): ref is string => Boolean(ref)),
        ),
      ];
      await this.upsertAlert(claim, {
        ...ctx,
        type: CHANNEL_ORDER_HELD,
        severity: AlertSeverity.CRITICAL,
        // O nome do item ja no titulo: e o que o turno le primeiro.
        title: `Pedido do iFood retido: “${names[0]}”${heldItems > 1 ? ` e mais ${heldItems - 1}` : ''}`,
        message: `${connection.displayName}: ${heldItemsPhrase(names, heldItems)} sem produto daqui. O pedido só entra na fila depois do vínculo, e o iFood cancela em 8 minutos. Vincule em Integrações › iFood › Preparar os pedidos reais.`,
        entity: 'IntegrationConnection',
        entityId: connection.id,
        metadata: {
          heldItems,
          items: names.slice(0, 10),
          orders: orders.slice(0, 10),
          lastSeenAt: issues[0].lastSeenAt.toISOString(),
        },
      });
    }
    await this.resolveStaleAlerts(claim, [CHANNEL_ORDER_HELD], held);
  }

  /**
   * PEDIDO SEM COMANDA: a filial nao tem praca ativa, e a cozinha nao recebeu.
   *
   * Mesma forma do retido: o motor LE a pendencia que o materializador abre, um
   * alerta por conexao. Na revisao ATUAL da conexao, como a Central mostra. Sem
   * pendencia aberta nao ha consulta de conexao: e o caminho de quase toda filial.
   */
  private async checkChannelOrdersWithoutKitchen(
    ctx: Ctx,
    claim: BranchScanClaim,
  ) {
    const issues = await this.prisma.integrationReconciliationIssue.findMany({
      where: {
        // Literais (nao spread): a catraca de escopo de tenant le o texto.
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        issueType: CHANNEL_ORDER_WITHOUT_STATION_ISSUE,
        status: {
          in: [
            IntegrationReconciliationStatus.OPEN,
            IntegrationReconciliationStatus.ACKNOWLEDGED,
          ],
        },
      },
      select: {
        connectionId: true,
        executionRevision: true,
        actual: true,
        lastSeenAt: true,
      },
    });
    const stranded: string[] = [];
    if (issues.length > 0) {
      const connections = await this.prisma.integrationConnection.findMany({
        where: {
          tenantId: ctx.tenantId,
          branchId: ctx.branchId,
          id: { in: issues.map((issue) => issue.connectionId) },
          status: {
            in: [
              IntegrationConnectionStatus.ACTIVE,
              IntegrationConnectionStatus.DEGRADED,
            ],
          },
        },
        select: { id: true, displayName: true, executionRevision: true },
      });
      for (const connection of connections) {
        const issue = issues.find(
          (row) =>
            row.connectionId === connection.id &&
            row.executionRevision === connection.executionRevision,
        );
        if (!issue) continue;
        stranded.push(connection.id);
        const evidence = noKitchenEvidence(issue.actual);
        const names = evidence.names.length
          ? evidence.names
          : ['item sem nome'];
        await this.upsertAlert(claim, {
          ...ctx,
          type: CHANNEL_ORDER_NO_KITCHEN,
          severity: AlertSeverity.CRITICAL,
          title: `Pedido do iFood sem comanda: “${names[0]}”${names.length > 1 ? ` e mais ${names.length - 1}` : ''}`,
          message: `${connection.displayName}: a filial não tem nenhuma praça ativa, e a cozinha não recebeu ${heldItemsPhrase(names, names.length)}. Ligue uma praça em Cardápio › Produção: a comanda abre sozinha.`,
          entity: 'IntegrationConnection',
          entityId: connection.id,
          metadata: {
            items: names.slice(0, 10),
            orders: evidence.orders.slice(0, 10),
            lastSeenAt: issue.lastSeenAt.toISOString(),
          },
        });
      }
    }
    await this.resolveStaleAlerts(claim, [CHANNEL_ORDER_NO_KITCHEN], stranded);
  }

  // ---- Autorizacao de producao do iFood vencendo ou vencida ---------------

  /**
   * O GRANT QUE VENCE SEM NINGUEM VER (26/09/2026).
   *
   * O grant de producao do iFood vale no maximo 30 dias. Vencido, o agendador
   * do polling apenas pula a conexao (`continue` em `enqueueDueConnections`):
   * nao ha erro, `CHANNEL_POLLING_FAILING` conta FALHA e nao ausencia, e o
   * unico aviso era o "Vence em breve" do console da plataforma — que so
   * aparece para quem abre a tela. A loja saia do ar no iFood em silencio.
   *
   * O motor LE o grant vivo mais recente da conexao e o poe numa faixa, com a
   * MESMA conta do console (`ifoodGrantBand`): vale, vence em ate cinco dias
   * (WARNING) ou nao ha grant vigente (CRITICAL — vencido, ou revogado sem
   * substituto). Um alerta por conexao e por faixa (`entityId` = conexao,
   * como os outros CHANNEL_*): a varredura de cada minuto atualiza a mesma
   * linha em vez de abrir outra, e quando o aviso vira vencimento o de aviso
   * se resolve e o vencido nasce — dois tipos, pela razao escrita em
   * `CHANNEL_API_MISUSE_WARNING`. Renovar resolve os dois no ciclo seguinte.
   *
   * SO EM PRODUCAO E COM O PILOTO LIGADO, pelo mesmo par de testes do
   * agendador: fora de producao o grant nao governa o polling (nem pode ser
   * emitido), e com `IFOOD_ORDERS_ENABLED` desligado o agendador sai antes de
   * olhar o grant — renovar nao devolveria o polling, e um alerta mandando
   * renovar seria mentira nos dois casos.
   *
   * O GRANT QUE NAO VALE MAIS SEM NINGUEM VER (D3, 26/09/2026).
   *
   * O calendario nao e a unica forma de perder o grant. Ele repete a fonte
   * (aplicativo da credencial selada, loja, impressao digital da credencial,
   * versao do adapter e revisao da conexao), e o agendador exige que TUDO
   * bata (`hasGrant`): mudou qualquer um, o grant vivo e ignorado e a conexao
   * e pulada — em silencio, exatamente como no vencimento. O console chama
   * isso de `stale`; ate aqui o motor so lia `expiresAt`.
   *
   * Agora, quando ha grant vivo e nao vencido, o motor le a identidade
   * efetiva da conexao com a MESMA funcao do console
   * (`resolveIfoodConnectionIdentity`) e poe a linha no MESMO estado
   * (`ifoodGrantRowState`): identidade ilegivel → BLOCKED, fonte diferente →
   * STALE, senao a faixa de dias. Os dois sobem no tipo VENCIDO com
   * `metadata.reason` proprio: o efeito operacional e o mesmo (polling
   * parado), a acao mora na mesma tela (emitir grant novo no console), e a
   * Central ja mostra titulo e mensagem do servidor. A ordem e a do console —
   * vencido vence sobre stale, stale vence sobre vencendo — para o quadro e a
   * Central nunca contarem verdades diferentes.
   *
   * SEM ABRIR O COFRE A CADA TICK: a identidade fica em cache por conexao,
   * com chave nas entradas dela (ver `ifoodConnectionIdentity`), e so e lida
   * quando o calendario ja nao decide sozinho — sem grant, ou vencido, o
   * alerta ja e CRITICAL e a identidade nao mudaria o veredito.
   */
  private async checkIfoodGrantExpiry(
    ctx: Ctx,
    now: Date,
    claim: BranchScanClaim,
  ) {
    if (!this.isProduction() || !this.ifoodOrdersEnabled()) return [];
    const rows = await this.prisma.integrationConnection.findMany({
      where: {
        // Literais (nao spread): a catraca de escopo de tenant le o texto.
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        provider: 'ifood',
        status: {
          in: [
            IntegrationConnectionStatus.ACTIVE,
            IntegrationConnectionStatus.DEGRADED,
          ],
        },
      },
      select: {
        id: true,
        displayName: true,
        brandId: true,
        secretRef: true,
        config: true,
        adapterVersion: true,
        executionRevision: true,
      },
    });
    const connections = await this.withStoreName(ctx, rows);
    const expiring: string[] = [];
    const expired: string[] = [];
    for (const connection of connections) {
      // O grant vivo que vence por ultimo. `issue` revoga os anteriores ao
      // substituir, entao normalmente ha um so; a ordem cobre o resto.
      const grant = await this.prisma.integrationProductionGrant.findFirst({
        where: {
          tenantId: ctx.tenantId,
          branchId: ctx.branchId,
          connectionId: connection.id,
          provider: 'ifood',
          module: 'ORDERS',
          revokedAt: null,
        },
        orderBy: [{ expiresAt: 'desc' }, { id: 'asc' }],
        select: {
          id: true,
          expiresAt: true,
          clientId: true,
          merchantId: true,
          credentialFingerprint: true,
          adapterVersion: true,
          executionRevision: true,
        },
      });
      const band = ifoodGrantBand(grant, now);
      if (!grant) {
        // Sem grant vivo: revogado sem substituto, ou nunca emitido. O ultimo
        // grant da conexao diz qual dos dois — e a data que o dono reconhece.
        const last = await this.prisma.integrationProductionGrant.findFirst({
          where: {
            tenantId: ctx.tenantId,
            branchId: ctx.branchId,
            connectionId: connection.id,
            provider: 'ifood',
            module: 'ORDERS',
          },
          orderBy: [{ grantedAt: 'desc' }, { id: 'asc' }],
          select: { id: true, expiresAt: true, revokedAt: true },
        });
        expired.push(connection.id);
        await this.upsertAlert(claim, {
          ...ctx,
          type: CHANNEL_GRANT_EXPIRED,
          severity: AlertSeverity.CRITICAL,
          title: last
            ? 'Autorização do iFood revogada sem substituta'
            : 'iFood sem autorização de produção',
          message: `${connection.displayName}: a conexão está ativa, mas ${
            last?.revokedAt
              ? `a autorização de produção do iFood foi revogada em ${formatIfoodGrantDate(last.revokedAt)} e nenhuma a substituiu`
              : 'não há autorização de produção do iFood'
          }. O polling não roda e nenhum pedido chega. ${IFOOD_GRANT_RENEW_HINT}`,
          entity: 'IntegrationConnection',
          entityId: connection.id,
          metadata: {
            reason: last ? 'REVOKED' : 'MISSING',
            grantId: last?.id ?? null,
            expiresAt: last?.expiresAt.toISOString() ?? null,
            revokedAt: last?.revokedAt?.toISOString() ?? null,
          },
        });
        continue;
      }
      const expiresOn = formatIfoodGrantDate(grant.expiresAt);
      if (band === 'EXPIRED') {
        expired.push(connection.id);
        await this.upsertAlert(claim, {
          ...ctx,
          type: CHANNEL_GRANT_EXPIRED,
          severity: AlertSeverity.CRITICAL,
          title: 'Autorização do iFood vencida',
          message: `${connection.displayName}: a autorização de produção do iFood venceu em ${expiresOn}. O polling não roda e nenhum pedido chega. ${IFOOD_GRANT_RENEW_HINT}`,
          entity: 'IntegrationConnection',
          entityId: connection.id,
          metadata: {
            reason: 'EXPIRED',
            grantId: grant.id,
            expiresAt: grant.expiresAt.toISOString(),
          },
        });
        continue;
      }
      // Grant vivo e nao vencido: so aqui a identidade muda o veredito
      // (VALID/EXPIRING podem virar STALE ou BLOCKED).
      let state: IfoodGrantRowState = band;
      if (this.secrets) {
        const read = await this.ifoodConnectionIdentity(
          ctx,
          connection,
          this.secrets,
          now,
        );
        // Erro do processo (chave ausente onde o motor roda): nao se sabe
        // julgar a identidade. Fica o calendario, e o log que o helper fez.
        if (!read.error || !IFOOD_IDENTITY_PROCESS_ERRORS.has(read.error))
          state = ifoodGrantRowState({
            identityError: read.error,
            identity: read.identity,
            grant,
            connection,
            now,
          });
        if (state === 'BLOCKED') {
          expired.push(connection.id);
          await this.upsertAlert(claim, {
            ...ctx,
            type: CHANNEL_GRANT_EXPIRED,
            severity: AlertSeverity.CRITICAL,
            title: 'Autorização do iFood sem identidade legível',
            message: `${connection.displayName}: a credencial selada ou a loja da conexão não pôde ser lida (${read.error ?? 'IFOOD_PRODUCTION_SOURCE_INVALID'}), então a autorização de produção do iFood não pode ser conferida. O polling não roda e nenhum pedido chega. Corrija a credencial ou a loja da conexão em Integrações. ${IFOOD_GRANT_REISSUE_HINT}`,
            entity: 'IntegrationConnection',
            entityId: connection.id,
            metadata: {
              reason: 'BLOCKED',
              identityError: read.error,
              grantId: grant.id,
              expiresAt: grant.expiresAt.toISOString(),
            },
          });
          continue;
        }
        if (state === 'STALE') {
          // STALE so sai de `ifoodGrantRowState` com identidade lida; a
          // lista existe para a mensagem e para a trilha, nunca o valor.
          const changed = read.identity
            ? ifoodGrantSourceMismatch(grant, read.identity, connection)
            : [];
          expired.push(connection.id);
          await this.upsertAlert(claim, {
            ...ctx,
            type: CHANNEL_GRANT_EXPIRED,
            severity: AlertSeverity.CRITICAL,
            title: 'Autorização do iFood não vale mais',
            message: `${connection.displayName}: a autorização de produção do iFood não vale mais — ${describeIfoodGrantSourceChange(changed)} desde que ela foi emitida. O polling não roda e nenhum pedido chega. ${IFOOD_GRANT_REISSUE_HINT}`,
            entity: 'IntegrationConnection',
            entityId: connection.id,
            metadata: {
              reason: 'STALE',
              grantId: grant.id,
              expiresAt: grant.expiresAt.toISOString(),
              changed,
              grantExecutionRevision: grant.executionRevision,
              connectionExecutionRevision: connection.executionRevision,
            },
          });
          continue;
        }
      }
      if (state === 'VALID') continue;
      const daysLeft = ifoodGrantDaysLeft(grant.expiresAt, now);
      const prazo =
        daysLeft === 0
          ? `hoje (${expiresOn})`
          : `em ${expiresOn} (${daysLeft} dia${daysLeft === 1 ? '' : 's'})`;
      expiring.push(connection.id);
      await this.upsertAlert(claim, {
        ...ctx,
        type: CHANNEL_GRANT_EXPIRING,
        severity: AlertSeverity.WARNING,
        title:
          daysLeft === 0
            ? 'Autorização do iFood vence hoje'
            : `Autorização do iFood vence em ${daysLeft} dia${daysLeft === 1 ? '' : 's'}`,
        message: `${connection.displayName}: a autorização de produção do iFood vence ${prazo}. Vencida, o polling para e a loja fica offline no iFood. ${IFOOD_GRANT_RENEW_HINT}`,
        entity: 'IntegrationConnection',
        entityId: connection.id,
        metadata: {
          grantId: grant.id,
          expiresAt: grant.expiresAt.toISOString(),
          daysLeft,
          warningDays: IFOOD_GRANT_WARNING_DAYS,
        },
      });
    }
    await this.resolveStaleAlerts(claim, [CHANNEL_GRANT_EXPIRING], expiring);
    await this.resolveStaleAlerts(claim, [CHANNEL_GRANT_EXPIRED], expired);
    return expired;
  }

  /**
   * A LOJA QUE PAROU DE SER LIDA SEM DAR ERRO (04/11/2026). Ver
   * `CHANNEL_POLLING_SILENT`.
   *
   * Fica de fora o silencio que ja tem explicacao: autorizacao vencida (o alerta
   * dela ja diz a causa; dois avisos para o mesmo problema so confundem) e conta
   * cortada, em que o polling parou de proposito.
   */
  private async checkChannelPollingSilence(
    ctx: Ctx,
    now: Date,
    claim: BranchScanClaim,
    withoutGrant: readonly string[],
  ) {
    const silent: string[] = [];
    const reading = this.isProduction()
      ? this.ifoodOrdersEnabled()
      : (this.config.get<string>('INTEGRATION_SYNC_ENABLED') ??
          process.env.INTEGRATION_SYNC_ENABLED) === 'true';
    const rows = reading
      ? await this.prisma.integrationConnection.findMany({
          where: {
            // Literais (nao spread): a catraca de escopo de tenant le o texto.
            tenantId: ctx.tenantId,
            branchId: ctx.branchId,
            provider: 'ifood',
            status: {
              in: [
                IntegrationConnectionStatus.ACTIVE,
                IntegrationConnectionStatus.DEGRADED,
              ],
            },
          },
          select: {
            id: true,
            displayName: true,
            brandId: true,
            config: true,
            webhookSecretRef: true,
          },
        })
      : [];
    const tenant =
      rows.length > 0
        ? await this.prisma.tenant.findUnique({
            where: { id: ctx.tenantId },
            select: { lifecycleStatus: true },
          })
        : null;
    if (!channelPollingBlock(tenant?.lifecycleStatus)) {
      for (const connection of await this.withStoreName(ctx, rows)) {
        if (withoutGrant.includes(connection.id)) continue;
        const [recent, grant, webhookAlive] = await Promise.all([
          // So conta execucao que chegou ao GET. Sem o filtro, a que morre antes
          // dele (plano sem a capacidade, por exemplo) parecia leitura recente
          // a cada 30 s, e o alerta nunca disparava.
          this.prisma.integrationSyncRun.findFirst({
            where: {
              tenantId: ctx.tenantId,
              branchId: ctx.branchId,
              connectionId: connection.id,
              stream: 'orders',
              lastPollAt: { not: null },
            },
            orderBy: { createdAt: 'desc' },
            select: { lastPollAt: true },
          }),
          this.isProduction()
            ? this.prisma.integrationProductionGrant.findFirst({
                where: {
                  tenantId: ctx.tenantId,
                  branchId: ctx.branchId,
                  connectionId: connection.id,
                  provider: 'ifood',
                  module: 'ORDERS',
                  revokedAt: null,
                },
                orderBy: [{ grantedAt: 'desc' }, { id: 'asc' }],
                select: { grantedAt: true },
              })
            : null,
          // A mesma conta do agendador: webhook mudo faz o polling voltar a 30 s.
          connection.webhookSecretRef &&
          eventDeliveryMode(connection.config) === 'WEBHOOK'
            ? this.prisma.integrationWebhookReceipt.findFirst({
                where: {
                  tenantId: ctx.tenantId,
                  connectionId: connection.id,
                  receivedAt: {
                    gte: new Date(now.getTime() - WEBHOOK_HEALTH_WINDOW_MS),
                  },
                },
                select: { id: true },
              })
            : null,
        ]);
        const silence = channelPollingSilence({
          lastPollAt: recent?.lastPollAt ?? null,
          liveSince: grant?.grantedAt ?? null,
          now,
          intervalSeconds: webhookAlive
            ? Math.max(
                channelSyncIntervalSeconds(),
                webhookFallbackIntervalSeconds(),
              )
            : channelSyncIntervalSeconds(),
        });
        if (!silence) continue;
        silent.push(connection.id);
        await this.upsertAlert(claim, {
          ...ctx,
          type: CHANNEL_POLLING_SILENT,
          severity: silence.critical
            ? AlertSeverity.CRITICAL
            : AlertSeverity.WARNING,
          // A marca no titulo: o sino so mostra o titulo, e com tres lojas o dono
          // precisa saber qual parou sem abrir nada.
          title: `iFood sem ler pedidos: ${connection.displayName}`,
          message: `${connection.displayName}: faz ${formatElapsed(
            Math.floor(silence.silentMs / 60_000),
          )} que os pedidos desta loja não são lidos. Pedidos novos não chegam e o iFood pode fechar a loja. Se continuar, acione o suporte.`,
          entity: 'IntegrationConnection',
          entityId: connection.id,
          metadata: { silentSeconds: Math.floor(silence.silentMs / 1_000) },
        });
      }
    }
    await this.resolveStaleAlerts(claim, [CHANNEL_POLLING_SILENT], silent);
  }

  /**
   * O nome que a mensagem usa para a loja (04/11/2026). Com marcas na filial, o
   * nome da conexao nao diz de qual loja ela e: o dono le "iFood Sorocaba" e nao
   * sabe qual das tres parou. Sem marcas, nada muda.
   */
  private async withStoreName<
    T extends { displayName: string; brandId?: string | null },
  >(ctx: Ctx, connections: T[]): Promise<T[]> {
    if (connections.length === 0) return connections;
    const brands = await this.prisma.brand.findMany({
      where: { tenantId: ctx.tenantId, branchId: ctx.branchId },
      select: { id: true, name: true },
    });
    if (brands.length === 0) return connections;
    const nameOf = new Map(brands.map((brand) => [brand.id, brand.name]));
    return connections.map((connection) => {
      const store = connection.brandId
        ? nameOf.get(connection.brandId)
        : 'Loja principal';
      return store
        ? {
            ...connection,
            displayName: `${store} · ${connection.displayName}`,
          }
        : connection;
    });
  }

  /**
   * A identidade efetiva da conexao (aplicativo, loja e impressao digital da
   * credencial), SEM abrir o cofre a cada tick.
   *
   * A chave do cache sao as ENTRADAS da identidade — ref do segredo,
   * configuracao lida, revisao e versao do adapter
   * (`ifoodConnectionIdentityKey`) — e nao `updatedAt`: o polling escreve na
   * conexao a cada 30 s e `updatedAt` invalidaria o cache a cada varredura.
   * Sucesso fica sem prazo (a chave muda quando a fonte muda); erro fica
   * `IFOOD_IDENTITY_RETRY_MS`, para um cofre indisponivel por um minuto nao
   * virar erro eterno nem uma decriptacao por minuto. O relogio e o `now` da
   * varredura, como o resto da checagem. Teto de memoria como o livro de uso:
   * perder o cache custa uma decriptacao por conexao, nunca um alerta errado.
   */
  private async ifoodConnectionIdentity(
    ctx: Ctx,
    connection: IfoodGrantConnection,
    secrets: Pick<SecretResolverService, 'resolve'>,
    now: Date,
  ): Promise<IfoodIdentityCacheEntry> {
    const memoKey = `${ctx.tenantId}:${connection.id}`;
    const key = ifoodConnectionIdentityKey(connection);
    const cached = this.ifoodIdentityCache.get(memoKey);
    if (
      cached &&
      cached.key === key &&
      (cached.identity !== null || cached.retryAtMs > now.getTime())
    ) {
      return cached;
    }
    if (this.ifoodIdentityCache.size > 5_000) this.ifoodIdentityCache.clear();
    const entry: IfoodIdentityCacheEntry = {
      key,
      identity: null,
      error: null,
      retryAtMs: 0,
    };
    try {
      entry.identity = await resolveIfoodConnectionIdentity(
        {
          tenantId: ctx.tenantId,
          branchId: ctx.branchId,
          provider: 'ifood',
          secretRef: connection.secretRef,
          config: connection.config,
        },
        secrets,
        this.config.get<string>('IFOOD_PRODUCTION_GRANT_KEY') ??
          process.env.IFOOD_PRODUCTION_GRANT_KEY ??
          '',
      );
    } catch (error) {
      // O codigo que o console mostraria na mesma linha (`identityError`): o
      // da politica do iFood, ou SOURCE_INVALID para tudo o que ela nao
      // nomeia — exceto os erros de CHAVE do cofre, que sao do processo.
      const denied = error instanceof IfoodProductionDenied;
      entry.error = denied
        ? error.code
        : isSecretVaultError(error) &&
            IFOOD_IDENTITY_PROCESS_ERRORS.has(error.code)
          ? error.code
          : 'IFOOD_PRODUCTION_SOURCE_INVALID';
      entry.retryAtMs = now.getTime() + IFOOD_IDENTITY_RETRY_MS;
      // Erro do processo, ou erro que a politica nao nomeia: vai para o log
      // com o descritor seguro — o alerta (quando ha) so diz SOURCE_INVALID,
      // e alguem precisa saber o que o cofre respondeu de fato.
      if (!denied || IFOOD_IDENTITY_PROCESS_ERRORS.has(entry.error))
        this.logFailure('ifood_grant_identity', error, ctx.branchId);
    }
    this.ifoodIdentityCache.set(memoKey, entry);
    return entry;
  }

  /**
   * OS MESMOS dois testes do agendador do polling (`IntegrationSyncService`,
   * `isProduction` e `productionEnabled`): e la que o grant decide se a
   * conexao roda, entao sao as mesmas perguntas que decidem se o vencimento
   * dele merece alerta. O agendador so chega a olhar o grant quando as duas
   * respondem sim.
   */
  private isProduction(): boolean {
    return (
      (this.config.get<string>('NODE_ENV') ?? process.env.NODE_ENV) ===
      'production'
    );
  }

  private ifoodOrdersEnabled(): boolean {
    return resolveReleaseCapabilitiesFrom(
      (key) => this.config.get(key) ?? process.env[key],
    ).IFOOD_ORDERS_ENABLED;
  }

  /**
   * A capacidade que libera a gestao da loja no parceiro (status, pausas) —
   * a mesma que guarda `ChannelMerchantController` para as duas plataformas.
   */
  private partnerManagementEnabled(): boolean {
    return resolveReleaseCapabilitiesFrom(
      (key) => this.config.get(key) ?? process.env[key],
    ).IFOOD_MANAGEMENT_ENABLED;
  }

  // ---- Loja fechada no parceiro no horario de abrir ----------------------

  /**
   * "iFood da Dom Vitorio fechou" (app do dono, S2, 20/11/2026; revisto em
   * 21/11/2026).
   *
   * O motor nao fala com o parceiro: pergunta ao vigia que o
   * `ChannelMerchantService` registrou no processo (`partner-store-watch.ts`).
   * A ordem e o que impede o aviso falso:
   *
   *   1. O HORARIO PRIMEIRO. Para cada conexao viva (ACTIVE/DEGRADED — pausada
   *      ou desconectada AQUI e decisao nossa, com tela propria), a loja
   *      precisa estar aberta pelo horario da filial AGORA e ja ha
   *      `PARTNER_STORE_OPEN_GRACE_MS` (a MESMA decisao da loja publica,
   *      `decideStoreOpen` sobre `readStoreOpenInput`, nos dois instantes). Essa
   *      leitura traz as pausas nossas da filial, da loja principal e da marca,
   *      e a marca desligada: com qualquer uma valendo, a loja nao "deveria
   *      estar aberta". So as que passam sao perguntadas ao parceiro; as outras
   *      nao custam chamada nenhuma e o aviso aberto delas fecha. Isso tambem
   *      corta toda chamada do vigia fora do horario.
   *   2. A LEITURA PRECISA SER DE DEPOIS DA CARENCIA: a que saiu do parceiro
   *      antes de a loja estar aberta ha 10 min (`fetchedAt`) e "nao sei
   *      ainda" — era ela, a CLOSED das 17:56 ainda fresca as 18:00:30, que
   *      abria um CRITICAL com push todo dia na hora de abrir.
   *   3. CONFIRMACAO: uma leitura "nao aberta" so poe a loja EM SUSPEITA; o
   *      aviso abre na SEGUNDA leitura distinta (outro `fetchedAt`) seguida que
   *      diz o mesmo. Em suspeita, o vigia rele a loja no ciclo seguinte
   *      (`recheckPublicIds`), sem esperar 5 min e sem furar o piso de falha.
   *      Aviso JA aberto segue aberto com uma leitura so e fecha com uma
   *      leitura aberta.
   *
   * Nao e anomalia, e o aviso fecha: OPEN, pausa NOSSA, ou CLOSED so pelo
   * horario do proprio parceiro (`closedByPartnerHours` — a marca que no iFood
   * abre mais tarde que a filial). O que NAO sabemos nao mexe em nada:
   * `UNKNOWN` (sem resposta, modulo nao liberado, erro, piso) nao abre e nao
   * fecha dentro do horario; fora dele o item 1 ja fecha. Sem vigia no
   * processo, a checagem inteira e pulada. Com a gestao da loja desligada no
   * release, o aberto fecha (nao ha mais como confirmar nem como agir).
   */
  private async checkPartnerStoreClosed(
    ctx: Ctx,
    now: Date,
    claim: BranchScanClaim,
  ) {
    const reader = partnerStoreReader();
    if (!reader) return;
    if (!this.partnerManagementEnabled()) {
      await this.resolveStaleAlerts(claim, [PARTNER_STORE_CLOSED], []);
      return;
    }
    const connections = await this.prisma.integrationConnection.findMany({
      where: {
        // Literais (nao spread): a catraca de escopo de tenant le o texto.
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        status: {
          in: [
            IntegrationConnectionStatus.ACTIVE,
            IntegrationConnectionStatus.DEGRADED,
          ],
        },
      },
      select: { id: true, publicId: true, provider: true, brandId: true },
      orderBy: [{ createdAt: 'asc' }],
    });
    if (connections.length === 0) {
      await this.resolveStaleAlerts(claim, [PARTNER_STORE_CLOSED], []);
      return;
    }

    // 1. O horario de cada loja (uma leitura por marca, nao por conexao).
    const brands = new Map<string, { name: string; isActive: boolean }>();
    if (connections.some((connection) => connection.brandId)) {
      const rows = await this.prisma.brand.findMany({
        where: { tenantId: ctx.tenantId, branchId: ctx.branchId },
        select: { id: true, name: true, isActive: true },
      });
      for (const row of rows) brands.set(row.id, row);
    }
    const inputByStore = new Map<string, StoreOpenInput>();
    const due: Array<{
      connection: (typeof connections)[number];
      brand: { name: string; isActive: boolean } | null;
      input: StoreOpenInput;
      suspicionKey: string;
    }> = [];
    for (const connection of connections) {
      const suspicionKey = `${ctx.tenantId}:${connection.id}`;
      const brand = connection.brandId
        ? (brands.get(connection.brandId) ?? null)
        : null;
      const storeKey = connection.brandId ?? '';
      let input = inputByStore.get(storeKey);
      if (!input) {
        input = await readStoreOpenInput(
          this.prisma,
          {
            tenantId: ctx.tenantId,
            branchId: ctx.branchId,
            brandId: connection.brandId,
            brandClosed: brand ? !brand.isActive : false,
          },
          now,
        );
        inputByStore.set(storeKey, input);
      }
      if (openSinceGrace(input, now.getTime())) {
        due.push({ connection, brand, input, suspicionKey });
      } else {
        // Fora do horario (ou dentro da carencia, ou com pausa nossa): nada a
        // cobrar, nenhuma chamada, e o aviso aberto fecha la embaixo.
        this.partnerStoreSuspicion.delete(suspicionKey);
      }
    }
    if (due.length === 0) {
      await this.resolveStaleAlerts(claim, [PARTNER_STORE_CLOSED], []);
      return;
    }

    let readings: PartnerStoreReading[];
    try {
      readings = await reader({
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        publicIds: due.map((item) => item.connection.publicId),
        recheckPublicIds: due
          .filter((item) => this.partnerStoreSuspicion.has(item.suspicionKey))
          .map((item) => item.connection.publicId),
      });
    } catch (error) {
      // O leitor nao deveria lancar (erro por loja vira UNKNOWN la dentro);
      // se lancar, e o mesmo "nao sabemos" para as lojas no horario — e as
      // fora dele fecham, porque isso nao depende do parceiro.
      this.logFailure('partner-store-read', error, ctx.branchId);
      await this.resolveStaleAlerts(
        claim,
        [PARTNER_STORE_CLOSED],
        due.map((item) => item.connection.id),
      );
      return;
    }
    const readingOf = new Map(
      readings.map((reading) => [reading.connectionPublicId, reading]),
    );

    // Os avisos ja abertos, lidos so quando alguma loja precisa de confirmacao.
    let alreadyOpen: Set<string> | null = null;
    const isAlreadyOpen = async (connectionId: string) => {
      if (!alreadyOpen) {
        const rows = await this.prisma.operationalAlert.findMany({
          where: {
            tenantId: ctx.tenantId,
            branchId: ctx.branchId,
            type: PARTNER_STORE_CLOSED,
            status: { in: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED] },
          },
          select: { entityId: true },
        });
        alreadyOpen = new Set(
          rows.flatMap((row) => (row.entityId ? [row.entityId] : [])),
        );
      }
      return alreadyOpen.has(connectionId);
    };

    const stillActive: string[] = [];
    for (const { connection, brand, input, suspicionKey } of due) {
      const reading = readingOf.get(connection.publicId);
      if (!reading || reading.state === 'UNKNOWN') {
        // Nao sabemos: o alerta que ja estiver aberto continua como esta.
        stillActive.push(connection.id);
        continue;
      }
      const notOpen =
        reading.state === 'CLOSED' ||
        (reading.state === 'PAUSED' && !reading.pausedByUs);
      // 2. Leitura de antes do fim da carencia: "nao sei ainda". Se ela dizia
      // nao aberta, a loja entra em suspeita para ser relida ja no proximo
      // ciclo, mas essa leitura nao conta como a primeira.
      if (
        reading.fetchedAt === null ||
        !openSinceGrace(input, reading.fetchedAt)
      ) {
        stillActive.push(connection.id);
        if (notOpen && !this.partnerStoreSuspicion.has(suspicionKey)) {
          this.partnerStoreSuspicion.set(suspicionKey, null);
        }
        continue;
      }
      if (!notOpen || reading.closedByPartnerHours) {
        // Aberta, pausa nossa, ou fechada so pelo horario do proprio
        // parceiro: nada a avisar, e o aberto fecha no `resolveStaleAlerts`.
        this.partnerStoreSuspicion.delete(suspicionKey);
        continue;
      }
      // 3. Confirmacao: sem aviso aberto, so a SEGUNDA leitura distinta abre.
      if (!(await isAlreadyOpen(connection.id))) {
        const first = this.partnerStoreSuspicion.get(suspicionKey);
        if (typeof first !== 'number' || first === reading.fetchedAt) {
          this.partnerStoreSuspicion.set(suspicionKey, reading.fetchedAt);
          continue;
        }
      }
      this.partnerStoreSuspicion.delete(suspicionKey);
      stillActive.push(connection.id);

      const provider = reading.provider ?? connection.provider;
      const { channel, article } = partnerChannelLabel(provider);
      const store = brand ? `${channel} da ${brand.name}` : channel;
      const paused = reading.state === 'PAUSED';
      const until = paused
        ? formatPauseUntil(reading.pausedUntil, input.timezone, now)
        : null;
      const why = reading.reason
        ? ` Motivo informado: ${reading.reason.slice(0, 140)}.`
        : '';
      await this.upsertAlert(claim, {
        ...ctx,
        type: PARTNER_STORE_CLOSED,
        severity: AlertSeverity.CRITICAL,
        // O titulo e o que o push mostra: curto, com a marca, sem abrir nada.
        title: paused ? `${store} está em pausa` : `${store} fechou`,
        message: paused
          ? `A loja foi pausada fora do MaWall${until ? ` até ${until}` : ''}, no horário em que deveria estar vendendo.${why} Pedidos novos não chegam por este canal.`
          : `${article} ${channel} fechou a loja no horário em que ela deveria estar vendendo.${why} Pedidos novos não chegam por este canal.`,
        entity: 'IntegrationConnection',
        entityId: connection.id,
        metadata: {
          brandId: connection.brandId ?? null,
          provider,
          publicId: connection.publicId,
          state: reading.state,
          reason: reading.reason,
          pausedUntil: reading.pausedUntil,
        },
      });
    }
    await this.resolveStaleAlerts(claim, [PARTNER_STORE_CLOSED], stillActive);
  }

  // ---- Uso indevido da API do iFood --------------------------------------

  /**
   * AVISA ANTES DE O PARCEIRO BLOQUEAR A INTEGRACAO.
   *
   * A politica de uso indevido do iFood mede nas ultimas 24 h: taxa de erro
   * por endpoint, ack de eventos abaixo de 95% (100 strikes = 5 min de
   * bloqueio), o mesmo pedido lido mais de 10 vezes, polling abaixo de 30 s e
   * 90 dias sem uso. Nenhuma dessas condicoes produz erro numa tela — o que
   * aparece e a loja parando de receber pedido.
   *
   * O retrato vem do gravador (`IfoodMisuseMetricsService`), que mescla o
   * que o worker do polling mediu com o que este processo mediu. Um alerta
   * por conexao, com o resumo das violacoes; some sozinho quando o retrato
   * volta a ficar limpo.
   */
  private async checkIfoodApiMisuse(
    ctx: Ctx,
    now: Date,
    claim: BranchScanClaim,
  ) {
    if (!this.ifoodMisuse) return;
    const rows = await this.prisma.integrationConnection.findMany({
      where: {
        // Literais (nao spread) pelo mesmo motivo de checkChannelIntegration:
        // a catraca de escopo de tenant le o texto dos argumentos.
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        provider: 'ifood',
        status: {
          in: [
            IntegrationConnectionStatus.ACTIVE,
            IntegrationConnectionStatus.DEGRADED,
          ],
        },
      },
      select: {
        id: true,
        displayName: true,
        brandId: true,
        lastSuccessfulSyncAt: true,
        lastErrorCode: true,
        config: true,
        secretRef: true,
      },
    });
    const connections = await this.withStoreName(ctx, rows);

    // AS CONEXOES DA MESMA APLICACAO, EM TODAS AS FILIAIS DO TENANT.
    //
    // O iFood soma por Client ID: se tres filiais compartilham a credencial,
    // cada uma pode aparecer em 0,8% enquanto o total que o parceiro mede
    // esta em 1,6% — e a tela ficaria verde no dia do bloqueio. Sem esta
    // segunda consulta a varredura so enxergaria a fatia da propria filial.
    //
    // Escopo de TENANT (nao global): o gate de escopo exige `tenantId` na
    // consulta e, alem disso, somar credenciais de contratantes diferentes
    // seria inventar uma taxa que nenhum aplicativo tem. Uma aplicacao
    // compartilhada entre TENANTS continua sendo medida em pedacos — limite
    // conhecido, escrito aqui de proposito.
    const applicationPeers = await this.prisma.integrationConnection.findMany({
      where: {
        tenantId: ctx.tenantId,
        provider: 'ifood',
        status: {
          in: [
            IntegrationConnectionStatus.ACTIVE,
            IntegrationConnectionStatus.DEGRADED,
          ],
        },
      },
      select: { id: true, config: true, secretRef: true },
    });
    const connectionsByApplication = new Map<string, string[]>();
    for (const peer of applicationPeers) {
      const ref = ifoodApplicationRef(ifoodApplicationMaterial(peer));
      if (ref === IFOOD_APPLICATION_REF_UNKNOWN) continue;
      const bucket = connectionsByApplication.get(ref) ?? [];
      bucket.push(peer.id);
      connectionsByApplication.set(ref, bucket);
    }

    const violating: string[] = [];
    const warned: string[] = [];
    const pollingFailing: string[] = [];
    const tokenFailing: string[] = [];
    const applicationsChecked = new Set<string>();
    for (const connection of connections) {
      const applicationRef = ifoodApplicationRef(
        ifoodApplicationMaterial(connection),
      );
      let report: IfoodMisuseSnapshot;
      try {
        report = withInactivityFallback(
          await this.ifoodMisuse.snapshot(connection.id, now.getTime()),
          connection.lastSuccessfulSyncAt?.getTime() ?? null,
        );
      } catch {
        // Retrato indisponivel nao e violacao; o alerta anterior, se houver,
        // e resolvido abaixo so quando a leitura volta limpa.
        continue;
      }
      await this.persistIfoodUsageDaily(
        claim,
        ctx,
        connection.id,
        applicationRef,
        report,
      );

      if (report.violations.length > 0) {
        violating.push(connection.id);
        // POLLING_TOO_FAST: o PRIMEIRO intervalo curto e WARNING (tolerancia
        // zero no gravador; um unico escorregao — restart de pod, clique
        // manual numa versao antiga — nao e bloqueio iminente); repetido vira
        // CRITICAL, porque ai e cadencia, e cadencia e o que o iFood pune.
        const critical = report.violations.some(
          (violation) =>
            violation.type === 'ACK_RATIO_LOW' ||
            (violation.type === 'POLLING_TOO_FAST' &&
              violation.fastIntervals > 1),
        );
        const summary = report.violations
          .map((violation) => describeIfoodMisuseViolation(violation))
          .join(' · ');
        await this.upsertAlert(claim, {
          ...ctx,
          type: CHANNEL_API_MISUSE,
          severity: critical ? AlertSeverity.CRITICAL : AlertSeverity.WARNING,
          title: 'Uso da API do iFood fora da política',
          message: `${connection.displayName}: ${summary}. O iFood pode bloquear a integração; abra Integrações > Saúde.`,
          entity: 'IntegrationConnection',
          entityId: connection.id,
          metadata: {
            violations: report.violations.map((violation) => violation.type),
            observedAt: new Date(report.observedAtMs).toISOString(),
          },
        });
      }

      await this.raiseIfoodWarnings(
        claim,
        ctx,
        connection,
        report.warnings,
        report.observedAtMs,
        { warned, pollingFailing, tokenFailing },
      );

      // O RETRATO DA APLICACAO. So quando ela tem mais de uma conexao: com
      // uma so, o agregado seria a copia do retrato acima e o operador
      // receberia o mesmo problema duas vezes, com dois nomes.
      const peers = connectionsByApplication.get(applicationRef) ?? [];
      if (peers.length < 2 || applicationsChecked.has(applicationRef)) continue;
      applicationsChecked.add(applicationRef);
      try {
        const application = await this.ifoodMisuse.snapshotApplication(
          applicationRef,
          peers,
          now.getTime(),
        );
        if (application.violations.length === 0) continue;
        violating.push(applicationRef);
        const summary = application.violations
          .map((violation) => describeIfoodMisuseViolation(violation))
          .join(' · ');
        await this.upsertAlert(claim, {
          ...ctx,
          type: CHANNEL_API_MISUSE,
          severity: AlertSeverity.CRITICAL,
          title: 'Uso da API do iFood fora da política (aplicativo inteiro)',
          message: `Somando as ${peers.length} conexões que compartilham este Client ID: ${summary}. O bloqueio do iFood atinge TODAS as lojas do aplicativo, não só esta.`,
          entity: 'IfoodApplication',
          entityId: applicationRef,
          metadata: {
            violations: application.violations.map(
              (violation) => violation.type,
            ),
            connections: peers.length,
            observedAt: new Date(application.observedAtMs).toISOString(),
          },
        });
      } catch {
        // Mesma regra do retrato por conexao: nao consegui ler nao e violar.
      }
    }
    await this.resolveStaleAlerts(claim, [CHANNEL_API_MISUSE], violating);
    await this.resolveStaleAlerts(claim, [CHANNEL_API_MISUSE_WARNING], warned);
    await this.resolveStaleAlerts(
      claim,
      [CHANNEL_POLLING_FAILING],
      pollingFailing,
    );
    await this.resolveStaleAlerts(
      claim,
      [CHANNEL_TOKEN_REFRESH_FAILING],
      tokenFailing,
    );
  }

  /**
   * A FAIXA DE AVISO E OS DOIS ALERTAS DO CRITERIO SHIPPING.
   *
   * Tres tipos distintos de propósito: "a taxa esta subindo" e uma coisa,
   * "o polling falhou seis vezes seguidas" e outra (a loja esta cega AGORA) e
   * "o token parou de renovar" e uma terceira (nada vai funcionar ate alguem
   * mexer na credencial). Colapsar os tres num alerta generico e exatamente o
   * defeito que este trecho veio corrigir.
   */
  private async raiseIfoodWarnings(
    claim: BranchScanClaim,
    ctx: Ctx,
    connection: {
      id: string;
      displayName: string;
      lastErrorCode: string | null;
    },
    warnings: readonly IfoodMisuseWarning[],
    observedAtMs: number,
    active: {
      warned: string[];
      pollingFailing: string[];
      tokenFailing: string[];
    },
  ) {
    const observedAt = new Date(observedAtMs).toISOString();
    const pollingStreak = warnings.find(
      (warning) => warning.type === 'POLLING_FAILURE_STREAK',
    );
    const tokenWarning = warnings.find(
      (warning) => warning.type === 'TOKEN_REFRESH_FAILING',
    );
    const nearLimit = warnings.filter(
      (warning) =>
        warning.type !== 'POLLING_FAILURE_STREAK' &&
        warning.type !== 'TOKEN_REFRESH_FAILING',
    );

    if (nearLimit.length > 0) {
      active.warned.push(connection.id);
      await this.upsertAlert(claim, {
        ...ctx,
        type: CHANNEL_API_MISUSE_WARNING,
        severity: AlertSeverity.WARNING,
        title: 'Uso da API do iFood se aproximando do limite',
        message: `${connection.displayName}: ${nearLimit
          .map((warning) => describeIfoodMisuseWarning(warning))
          .join(' · ')}. Ainda dentro da política — é a hora de corrigir.`,
        entity: 'IntegrationConnection',
        entityId: connection.id,
        metadata: {
          warnings: nearLimit.map((warning) => warning.type),
          observedAt,
        },
      });
    }

    if (pollingStreak && pollingStreak.type === 'POLLING_FAILURE_STREAK') {
      active.pollingFailing.push(connection.id);
      // Acima do DOBRO do limite ja e a loja cega ha uns cinco minutos (um
      // polling a cada 30 s): deixa de ser aviso e vira urgência.
      const critical =
        pollingStreak.consecutiveFailures > pollingStreak.limit * 2;
      await this.upsertAlert(claim, {
        ...ctx,
        type: CHANNEL_POLLING_FAILING,
        severity: critical ? AlertSeverity.CRITICAL : AlertSeverity.WARNING,
        title: 'Polling do iFood falhando seguidamente',
        message: `${connection.displayName}: ${describeIfoodMisuseWarning(pollingStreak)}. Enquanto isso durar, pedidos novos do iFood não chegam.`,
        entity: 'IntegrationConnection',
        entityId: connection.id,
        metadata: {
          consecutiveFailures: pollingStreak.consecutiveFailures,
          lastStatus: pollingStreak.lastStatus,
          observedAt,
        },
      });
    }

    // O ERRO DE CREDENCIAL QUE NUNCA CHEGA A VIRAR RESPOSTA HTTP.
    //
    // `IFOOD_CREDENTIALS_DISABLED` e `IFOOD_SECRET_INVALID` sao lançados
    // ANTES do POST de token, então o gravador nunca vê uma amostra deles: o
    // sintoma é a integração inteira parada em silêncio. O último código de
    // erro da conexão é o que cobre esse caso.
    const authErrorCode = IFOOD_AUTH_ERROR_CODES.has(
      connection.lastErrorCode ?? '',
    )
      ? connection.lastErrorCode
      : null;
    if (tokenWarning?.type === 'TOKEN_REFRESH_FAILING' || authErrorCode) {
      active.tokenFailing.push(connection.id);
      const detail =
        tokenWarning?.type === 'TOKEN_REFRESH_FAILING'
          ? describeIfoodMisuseWarning(tokenWarning)
          : `a última execução parou em ${authErrorCode}`;
      await this.upsertAlert(claim, {
        ...ctx,
        type: CHANNEL_TOKEN_REFRESH_FAILING,
        severity: AlertSeverity.CRITICAL,
        title: 'Token do iFood não está renovando',
        message: `${connection.displayName}: ${detail}. Sem token nenhuma chamada ao iFood funciona; confira Client ID e segredo em Integrações.`,
        entity: 'IntegrationConnection',
        entityId: connection.id,
        metadata: {
          lastErrorCode: authErrorCode,
          consecutiveFailures:
            tokenWarning?.type === 'TOKEN_REFRESH_FAILING'
              ? tokenWarning.consecutiveFailures
              : null,
          observedAt,
        },
      });
    }
  }

  /**
   * O LIVRO DIARIO: uma vez por dia, por conexao, a partir do retrato.
   *
   * A memoria + espelho Redis morrem em ~25 h e o flush SOBRESCREVE a chave
   * do processo — um deploy no meio do dia apagava as 24 h anteriores. Sem
   * isto, um e-mail do iFood sobre a taxa de ONTEM nao teria resposta
   * possivel do nosso lado.
   *
   * `day` e a data do INICIO da janela: a primeira varredura de cada dia
   * grava o retrato cuja janela rolante de 24 h cobre, quase exatamente, o
   * dia anterior. As varreduras seguintes do mesmo dia NAO reescrevem — a
   * linha deixaria de descrever o dia que nomeia. A guarda de memoria evita
   * a ida ao banco; o indice unico com `ON CONFLICT DO NOTHING` e quem de
   * fato garante a idempotencia entre replicas.
   */
  private async persistIfoodUsageDaily(
    claim: BranchScanClaim,
    ctx: Ctx,
    connectionId: string,
    applicationRef: string,
    report: IfoodMisuseSnapshot,
  ) {
    const rows = toIfoodUsageDailyRows(report, applicationRef, connectionId);
    if (rows.length === 0) return;
    const day = rows[0].day;
    const memoKey = `${ctx.tenantId}:${connectionId}`;
    if (this.ifoodUsageDayWritten.get(memoKey) === day) return;
    // Teto de memoria: a guarda e otimizacao, nao correcao — perde-la so
    // custa um INSERT que o indice unico descarta.
    if (this.ifoodUsageDayWritten.size > 5_000) {
      this.ifoodUsageDayWritten.clear();
    }
    try {
      await this.withBranchScanEffect(claim, (tx) =>
        tx.ifoodApiUsageDaily.createMany({
          data: rows.map((row) => ({
            tenantId: ctx.tenantId,
            branchId: ctx.branchId,
            day: row.day,
            applicationRef: row.applicationRef,
            connectionId: row.connectionId,
            family: row.family,
            windowStartAt: new Date(row.windowStartAtMs),
            windowEndAt: new Date(row.windowEndAtMs),
            requests: row.requests,
            successes: row.successes,
            status400: row.status400,
            status401: row.status401,
            status403: row.status403,
            status404: row.status404,
            status429: row.status429,
            errors4xx: row.errors4xx,
            errors5xx: row.errors5xx,
            transportFailures: row.transportFailures,
            eventsReceived: row.eventsReceived,
            eventsAcknowledged: row.eventsAcknowledged,
            redeliveredEvents: row.redeliveredEvents,
            orderDetailMaxReads: row.orderDetailMaxReads,
            pollingMinIntervalMs: row.pollingMinIntervalMs,
          })),
          skipDuplicates: true,
        }),
      );
      this.ifoodUsageDayWritten.set(memoKey, day);
    } catch (error) {
      // O livro nao pode derrubar a varredura: perder a linha de um dia e
      // ruim, perder os alertas do dia inteiro e pior.
      this.logFailure('ifood_usage_daily', error);
    }
  }

  // ---- Pressao de comandos ambiguos --------------------------------------

  /**
   * AVISA ANTES DE O RESTAURANTE PARAR DE RECEBER PAGAMENTO.
   *
   * `IdempotencyService` recusa QUALQUER comando idempotente novo do tenant
   * quando ele acumula 10.000 comandos com resultado desconhecido — e "qualquer"
   * inclui `bill.register-payment`. O 429 chega no caixa, no meio do expediente,
   * sem que nada antes tenha piscado.
   *
   * O desenho que produz esse acumulo esta CERTO: uma chave ambigua nao pode ser
   * reusada, porque ninguem sabe se o efeito aconteceu, e reusar duplicaria
   * recurso. O dreno tambem existe — `POST /idempotency/commands/:id/reconcile`,
   * com step-up e auditoria. O que faltava era alguem saber que precisa drenar:
   * o contador so sobe sozinho (a retencao nunca poda IN_PROGRESS/FAILED, por
   * decisao escrita em retention-policy.ts) e nao havia metrica, alerta nem
   * runbook. Medido em 09/08/2026 no banco local: 68 linhas nao-COMPLETED, todas
   * de escopo `http:`, nascidas de 4xx comuns.
   *
   * DOIS PATAMARES, e a distancia entre eles e proposital. Em 70% ainda da para
   * reconciliar com calma durante a semana; em 90% o assunto vira urgente,
   * porque a taxa de chegada nao cai sozinha. Nao existe patamar em 100%: la o
   * alerta chega junto com o bloqueio, e alerta que so avisa depois do dano nao
   * e alerta, e laudo.
   *
   * A CARGA E DO TENANT, o alerta e da filial. Nao ha contradicao, e ela merece
   * ficar escrita: o teto que bloqueia e cobrado sobre o tenant inteiro, entao
   * medir por filial daria um numero que nunca bate com o que recusa. O alerta
   * nasce na filial porque e la que existe gente para agir — e o texto diz que o
   * numero e da conta.
   */
  private async checkIdempotencyPressure(ctx: Ctx, claim: BranchScanClaim) {
    const load = await this.idempotency.ambiguousLoad(ctx.tenantId);
    const percentual = Math.round(load.ratio * 100);

    if (load.ratio < IDEMPOTENCY_PRESSURE_WARNING) {
      await this.resolveStaleAlerts(claim, ['IDEMPOTENCY_PRESSURE'], []);
      return;
    }

    const critico = load.ratio >= IDEMPOTENCY_PRESSURE_CRITICAL;
    await this.upsertAlert(claim, {
      ...ctx,
      type: 'IDEMPOTENCY_PRESSURE',
      severity: critico ? AlertSeverity.CRITICAL : AlertSeverity.WARNING,
      title: critico
        ? 'Comandos sem confirmação perto do limite da conta'
        : 'Comandos sem confirmação acumulando',
      message:
        `Esta conta tem ${load.count} de ${load.limit} comandos com resultado desconhecido (${percentual}%). ` +
        'Ao atingir o limite, o sistema passa a recusar comandos novos — inclusive registrar pagamento. ' +
        'Abra Configurações → Comandos pendentes e reconcilie os mais antigos.',
      // `entityId` fixo e de proposito: a pressao e UMA por conta, entao o
      // alerta precisa ser sempre a MESMA linha — senao cada varredura criaria
      // um alerta novo e a central viraria um carrossel do mesmo aviso.
      entity: 'IdempotencyKey',
      entityId: `tenant:${ctx.tenantId}`,
      metadata: {
        ambiguousCount: load.count,
        ambiguousLimit: load.limit,
        ambiguousRatio: Number(load.ratio.toFixed(4)),
      },
    });
  }

  // ---- Impressao automatica desassistida ----------------------------------

  /**
   * A COMANDA QUE NAO SAIU, E POR QUE SO O SERVIDOR PODE PERCEBER.
   *
   * Quem imprime a comanda automatica e o navegador do aparelho ligado na
   * impressora. Essa decisao e do dono e este check nao a discute — ele fecha o
   * buraco dela: quando a aba cai, o pedido continua chegando e a comanda para
   * de sair, sem erro em lugar nenhum. O aparelho que caiu nao consegue avisar
   * que caiu, entao a unica prova possivel e a AUSENCIA de batimento, medida
   * aqui.
   *
   * DUAS CONDICOES, e as duas importam. "Ninguem vigiando" sozinho e normal
   * (loja fechada, madrugada, salao sem pedido de canal) e alertaria todo dia
   * as tres da manha ate o operador aprender a ignorar. "Pedido chegando"
   * sozinho e o dia normal. O alerta e a INTERSECCAO: chegou comanda de canal
   * na janela em que ninguem estava consumindo o feed.
   *
   * NAO ALERTA QUANDO NAO SABE. Sem espelho configurado (dev, teste) ou com
   * leitura degradada, o retrato vale so para um processo — e "ninguem
   * imprimindo" seria uma conclusao inventada. Silencio e a resposta honesta:
   * um alerta falso de impressao parada manda o operador conferir a impressora
   * boa e ensina a ignorar o proximo, que sera verdadeiro.
   */
  private async checkPrintFeedUnattended(
    ctx: Ctx,
    now: Date,
    claim: BranchScanClaim,
  ) {
    if (!this.printFeedWatch) return;
    const status = await this.printFeedWatch.status(
      ctx.tenantId,
      ctx.branchId,
      now.getTime(),
    );
    if (!status.configured || status.error) return;
    if (status.attended) {
      await this.resolveStaleAlerts(claim, [PRINT_FEED_UNATTENDED], []);
      return;
    }

    const since = new Date(printFeedArrivalFloor(status, now.getTime()));
    const pending = await this.prisma.kitchenTicket.count({
      where: {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        createdAt: { gte: since },
        order: {
          is: {
            tenantId: ctx.tenantId,
            branchId: ctx.branchId,
            // A mesma populacao que o feed do navegador entrega: comanda de
            // canal (iFood, link publico), nunca pedido tirado no balcao —
            // esse ja sai pela mao de quem o lancou.
            origin: { not: OrderOrigin.INTERNAL },
            status: { notIn: [OrderStatus.DRAFT, OrderStatus.CANCELLED] },
          },
        },
      },
    });
    if (pending === 0) {
      await this.resolveStaleAlerts(claim, [PRINT_FEED_UNATTENDED], []);
      return;
    }

    const minutosSemVigia =
      status.unattendedSinceMs === null
        ? null
        : minutesSince(new Date(status.unattendedSinceMs), now);
    const critico = pending >= PRINT_FEED_CRITICAL_PENDING;
    await this.upsertAlert(claim, {
      ...ctx,
      type: PRINT_FEED_UNATTENDED,
      severity: critico ? AlertSeverity.CRITICAL : AlertSeverity.WARNING,
      title: critico
        ? 'Comandas chegando e nenhuma impressora ligada'
        : 'Impressão automática sem nenhum aparelho ligado',
      message:
        `${pending} comanda(s) de canal chegaram sem nenhum computador imprimindo` +
        (minutosSemVigia === null
          ? ' (nenhum aparelho registrou impressão nesta filial). '
          : ` nos últimos ${minutosSemVigia} min. `) +
        'Abra o painel de Pedidos no computador ligado na impressora e ligue ' +
        'a chave "Impressão automática" — ela só funciona com a tela aberta.',
      // Uma linha por filial: a condicao e da filial, nao de cada comanda. Sem
      // `entityId` fixo, cada varredura abriria um alerta novo e a central
      // viraria carrossel do mesmo aviso.
      entity: 'Branch',
      entityId: ctx.branchId,
      metadata: {
        pendingTickets: pending,
        unattendedForMinutes: minutosSemVigia,
        lastBeatAt:
          status.lastBeatAtMs === null
            ? null
            : new Date(status.lastBeatAtMs).toISOString(),
        arrivalsSince: since.toISOString(),
      },
    });
  }

  // ---- Enxurrada no link publico -----------------------------------------

  /**
   * A METADE QUE A VARREDURA MEDE, E O RELOGIO DAS DUAS.
   *
   * Faz duas coisas no mesmo passo, e elas precisam ficar juntas:
   *
   *   (a) julga a taxa de recusa do operador contra o normal da propria filial
   *       (ver os patamares no topo do arquivo);
   *   (b) ENCERRA os alertas que chegaram empurrados quando a janela deles
   *       passou. Sem isto, um alerta criado no processo da API por uma recusa
   *       de teto ficaria aberto para sempre: quem o criou nao volta para
   *       fecha-lo, e em producao a varredura roda em OUTRO processo, sem
   *       acesso a janela em memoria que o gerou. Por isso o instante de
   *       validade viaja em `metadata.activeUntilMs` — e aqui que ele e lido.
   *
   * A filial nunca aparece em rotulo de metrica (ver `MetricsService`), mas o
   * ALERTA e por filial de proposito: ele e escopado, autenticado e so quem tem
   * acesso a filial o enxerga.
   */
  private async checkPublicStorefrontFlood(
    ctx: Ctx,
    publicOrderingEnabled: boolean,
    now: Date,
    claim: BranchScanClaim,
  ) {
    // Filial sem link publico nao gera consulta nenhuma. E tambem nao precisa
    // de encerramento: se o link nunca foi ligado, nao ha alerta de enxurrada.
    if (!publicOrderingEnabled) return;

    const inicioDaHora = new Date(now.getTime() - PUBLIC_ORDER_WINDOW_MS);
    const naHora = await this.prisma.publicOrderTicket.groupBy({
      by: ['status'],
      where: {
        // tenantId/branchId LITERAIS, nao `...ctx`: o gate de escopo de tenant
        // le o TEXTO dos argumentos e nao enxerga spread. Mesma razao ja
        // escrita em `checkChannelIntegration`.
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        createdAt: { gte: inicioDaHora },
      },
      _count: { _all: true },
    });

    const recusados = contarStatus(naHora, PublicOrderTicketStatus.REJECTED);
    const aceitos = contarStatus(naHora, PublicOrderTicketStatus.ACCEPTED);
    const decisoes = recusados + aceitos;
    const taxa = decisoes > 0 ? recusados / decisoes : 0;

    // A consulta do historico so sai quando a hora corrente JA parece ruim.
    // Numa plataforma com muitas filiais publicadas, medir a linha de base a
    // cada minuto para todo mundo custaria uma varredura de 7 dias por filial
    // por minuto para responder "esta tudo normal" — que e a resposta em
    // praticamente todos os casos.
    let enxurrada = false;
    let taxaHistorica = 0;
    if (
      decisoes >= PUBLIC_ORDER_REJECTION_MIN_DECISIONS &&
      taxa >= PUBLIC_ORDER_REJECTION_FLOOR
    ) {
      const historico = await this.prisma.publicOrderTicket.groupBy({
        by: ['status'],
        where: {
          tenantId: ctx.tenantId,
          branchId: ctx.branchId,
          createdAt: {
            gte: new Date(now.getTime() - PUBLIC_ORDER_REJECTION_BASELINE_MS),
            lt: inicioDaHora,
          },
        },
        _count: { _all: true },
      });
      const recusadosAntes = contarStatus(
        historico,
        PublicOrderTicketStatus.REJECTED,
      );
      const decisoesAntes =
        recusadosAntes +
        contarStatus(historico, PublicOrderTicketStatus.ACCEPTED);
      taxaHistorica =
        decisoesAntes >= PUBLIC_ORDER_REJECTION_MIN_DECISIONS
          ? recusadosAntes / decisoesAntes
          : 0;
      const patamar = Math.min(
        PUBLIC_ORDER_REJECTION_CEILING,
        Math.max(
          PUBLIC_ORDER_REJECTION_FLOOR,
          taxaHistorica * PUBLIC_ORDER_REJECTION_BASELINE_MULTIPLIER,
        ),
      );
      enxurrada = taxa >= patamar;
    }

    const idDaRecusa = publicStorefrontFloodEntityId(
      ctx.branchId,
      'operator_rejection',
    );
    if (enxurrada) {
      await this.upsertAlert(claim, {
        ...ctx,
        type: PUBLIC_STOREFRONT_FLOOD,
        severity: AlertSeverity.WARNING,
        title: 'Fila do link público cheia de pedido falso',
        message:
          `O operador recusou ${recusados} dos ${decisoes} pedidos do link decididos na última hora ` +
          `(${Math.round(taxa * 100)}%, contra ${Math.round(taxaHistorica * 100)}% do normal desta loja). ` +
          'Confira a fila antes de aceitar: pedido falso aceito vira comida produzida sem pagamento.',
        entity: 'Branch',
        entityId: idDaRecusa,
        metadata: {
          cause: 'operator_rejection',
          rejected: recusados,
          decided: decisoes,
          rate: Number(taxa.toFixed(4)),
          baselineRate: Number(taxaHistorica.toFixed(4)),
        },
      });
    }

    // Quem continua valendo: a recusa por operador se a condicao acabou de ser
    // confirmada, mais os empurrados cuja janela ainda nao venceu. O resto e
    // encerrado com o mesmo motivo automatico dos outros alertas da varredura.
    const ativos = await this.prisma.operationalAlert.findMany({
      where: {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        type: PUBLIC_STOREFRONT_FLOOD,
        status: { in: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED] },
      },
      select: { entityId: true, metadata: true },
    });

    const aindaValem = enxurrada ? [idDaRecusa] : [];
    for (const alerta of ativos) {
      if (!alerta.entityId || alerta.entityId === idDaRecusa) continue;
      if (validadeDoAlerta(alerta.metadata) > now.getTime()) {
        aindaValem.push(alerta.entityId);
      }
    }
    await this.resolveStaleAlerts(claim, [PUBLIC_STOREFRONT_FLOOD], aindaValem);
  }

  /**
   * A1 — PEDIDO DO LINK QUE VIROU COMIDA E NAO VIROU CORRIDA.
   *
   * O aceite materializa `Order` + comanda + conta e SO cria `DeliveryOrder` se
   * o ticket tiver coordenada. Sem ela nao cria — e a escolha esta certa,
   * porque fabricar latitude despacharia o entregador para o meio do
   * Atlantico. O que faltava era esta linha: ate aqui a divergencia era
   * silenciosa e quem a descobria era o cliente ligando para perguntar da
   * comida.
   *
   * O ALERTA E POR PEDIDO (`entityId = order.id`), e nao por filial: cada um
   * exige uma acao propria na Central (confirmar aquele endereco), e um alerta
   * agregado obrigaria o operador a descobrir sozinho quais sao os pedidos.
   * Como consequencia, ele se RESOLVE sozinho: no instante em que a corrida
   * nasce, o pedido some da lista de ativos e `resolveStaleAlerts` fecha a
   * linha sem ninguem clicar.
   *
   * CRITICAL, e nao WARNING: nao e uma condicao que se acumula, e um cliente
   * especifico que ja pagou e nao vai receber. A janela de correcao e o tempo
   * de preparo, e ela esta correndo.
   */
  private async checkPublicLinkDeliveryWithoutRun(
    ctx: Ctx,
    publicOrderingEnabled: boolean,
    now: Date,
    claim: BranchScanClaim,
  ) {
    // Filial sem link publico nao tem como produzir esta condicao, e tambem nao
    // tem alerta antigo a encerrar.
    if (!publicOrderingEnabled) return;

    const semCorrida = await this.prisma.order.findMany({
      where: {
        // tenantId/branchId LITERAIS, nao `...ctx`: o gate de escopo le o TEXTO
        // do argumento e nao enxerga spread. Mesma razao ja escrita em
        // `checkChannelIntegration` e em `checkPublicStorefrontFlood`.
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        origin: OrderOrigin.PUBLIC_LINK,
        channel: OrderChannel.DELIVERY,
        createdAt: {
          gte: new Date(now.getTime() - PUBLIC_LINK_DELIVERY_LOOKBACK_MS),
          lte: new Date(now.getTime() - PUBLIC_LINK_DELIVERY_GRACE_MS),
        },
        // Pedido cancelado nao precisa de corrida. Sem este filtro, cancelar
        // seria a unica acao que NAO apaga o alerta — e o operador ficaria
        // procurando um endereco para um pedido que ja nao existe.
        status: { not: OrderStatus.CANCELLED },
        // Filtro de RELACAO, e nao `include`: o que volta continua sendo linha
        // de topo de `Order`, entao o guard de runtime do Prisma enxerga o
        // tenant de tudo que sai daqui.
        delivery: { is: null },
      },
      select: { id: true, code: true, customerName: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
      take: PUBLIC_LINK_DELIVERY_MAX_ALERTS,
    });

    for (const pedido of semCorrida) {
      const minutos = minutesSince(pedido.createdAt, now);
      await this.upsertAlert(claim, {
        ...ctx,
        type: PUBLIC_LINK_DELIVERY_WITHOUT_RUN,
        severity: AlertSeverity.CRITICAL,
        title: 'Pedido de entrega sem corrida na Central',
        message:
          `O pedido ${pedido.code ?? pedido.id} (${pedido.customerName ?? 'cliente do link'}) ` +
          `foi aceito ha ${minutos} min, esta sendo preparado e NAO tem entrega na Central: ` +
          'o endereco do cliente chegou sem coordenada. Confirme o endereco na Central de Rotas ' +
          'antes de a comida ficar pronta, senao ninguem sai para entregar.',
        entity: 'Order',
        entityId: pedido.id,
        metadata: { orderCode: pedido.code, minutesWithoutRun: minutos },
      });
    }

    await this.resolveStaleAlerts(
      claim,
      [PUBLIC_LINK_DELIVERY_WITHOUT_RUN],
      semCorrida.map((pedido) => pedido.id),
    );
  }

  /**
   * A3 — PEDIDO DO LINK QUE ESPERA UMA DECISAO QUE NINGUEM TOMA.
   *
   * O QUE ESTAVA ABERTO. O pedido do link entra `PENDING_REVIEW` e fica. Nao ha
   * prazo de parceiro correndo (o campo existe na tela e chega sempre nulo), a
   * campainha da caixa de entrada pode ser silenciada de uma vez pelo proprio
   * operador, e o unico relogio real e o `expiresAt` — horas depois. Enquanto
   * isso o cliente ve "aguardando" e nada mais. Nenhum tipo de alerta cobria
   * esse silencio: a lista de tipos operacionais ia de mesa suja a fraude de
   * cartao e passava direto pelo pedido que ninguem respondeu.
   *
   * O RELOGIO E `releasedToStoreAt`, E NAO `createdAt`. Sao perguntas
   * diferentes, e a coluna existe justamente para separa-las: um Pix que
   * liquidou agora chega na mesa do operador agora, mesmo tendo sido digitado
   * vinte minutos antes. Cobrar o operador pelo tempo em que a loja nem tinha
   * recebido o pedido seria alerta nascendo velho — e ele apareceria ja
   * CRITICAL, sem ninguem ter demorado nada.
   *
   * O AGENDADO NAO CONTA ATE SER PROMOVIDO. Ele sai da fila de agora por
   * decisao explicita (senao a cozinha produz com um dia de antecedencia) e so
   * volta `prepMinutesMax` antes da hora. Sem esta condicao, todo pedido para
   * amanha viraria alerta CRITICAL minutos depois de ser feito, sobre um cartao
   * que nem esta na aba que o operador tem aberta.
   *
   * UM ALERTA POR TICKET, que se resolve sozinho: no instante em que alguem
   * aceita ou recusa, o ticket sai da lista de ativos e `resolveStaleAlerts`
   * fecha a linha sem ninguem clicar. E o mesmo desenho da regra A1 logo acima.
   */
  private async checkPublicLinkOrderWaitingDecision(
    ctx: Ctx,
    settings: { publicStorePrepMinutesMax: number | null },
    publicOrderingEnabled: boolean,
    now: Date,
    claim: BranchScanClaim,
  ) {
    // Filial sem link publico nao produz esta condicao e nao paga consulta.
    if (!publicOrderingEnabled) return;

    const preparoMs =
      (settings.publicStorePrepMinutesMax ?? PUBLIC_LINK_DEFAULT_PREP_MINUTES) *
      60_000;
    const limite = new Date(now.getTime() - PUBLIC_LINK_WAITING_GRACE_MS);

    const esperando = await this.prisma.publicOrderTicket.findMany({
      where: {
        // tenantId/branchId LITERAIS, nao `...ctx`: o gate de escopo le o TEXTO
        // do argumento e nao enxerga spread. Mesma razao ja escrita nas regras
        // vizinhas deste arquivo.
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        status: PublicOrderTicketStatus.PENDING_REVIEW,
        // Carencia e retencao na MESMA condicao: `null` (ticket que a loja
        // ainda nao recebeu, porque o cliente nao pagou) nunca satisfaz um
        // `lte`, entao o pedido retido fica de fora sem precisar de um segundo
        // filtro — e ele nao esta esperando decisao de ninguem.
        releasedToStoreAt: { lte: limite },
        // Ticket vencido nao e pendencia: o aceite o recusa no CAS, e mandar o
        // operador ate um botao que nao funciona mais e pior que nao avisar.
        expiresAt: { gt: now },
        // Ticket antigo tem `scheduledFor` nulo e precisa continuar contando —
        // por isso o `OR`, e nao um `lte` sozinho, que esconderia a base
        // historica inteira. O corte e a promocao ja vencida ha uma carencia.
        OR: [
          { scheduledFor: null },
          { scheduledFor: { lte: new Date(limite.getTime() + preparoMs) } },
        ],
      },
      select: {
        id: true,
        channel: true,
        customerName: true,
        totalCents: true,
        createdAt: true,
        releasedToStoreAt: true,
        scheduledFor: true,
      },
      orderBy: { createdAt: 'asc' },
      take: PUBLIC_LINK_WAITING_MAX_ALERTS,
    });

    for (const ticket of esperando) {
      const naMesaDesde = waitingOnOperatorSince(ticket, preparoMs);
      const minutos = minutesSince(naMesaDesde, now);
      const critico =
        now.getTime() - naMesaDesde.getTime() >=
        PUBLIC_LINK_WAITING_CRITICAL_MS;
      // O link so cria entrega e retirada; dizer qual e o que informa se ha um
      // entregador a organizar depois do clique.
      const tipo =
        ticket.channel === OrderChannel.DELIVERY ? 'entrega' : 'retirada';
      await this.upsertAlert(claim, {
        ...ctx,
        type: PUBLIC_LINK_ORDER_WAITING_DECISION,
        severity: critico ? AlertSeverity.CRITICAL : AlertSeverity.WARNING,
        title: critico
          ? 'Pedido do link esperando decisão há meia hora'
          : 'Pedido do link esperando decisão',
        message:
          `O pedido de ${ticket.customerName} (${tipo}) está há ${formatElapsed(minutos)} ` +
          'na caixa de entrada do link sem ninguém aceitar nem recusar. ' +
          'O cliente vê "aguardando" na tela dele e mais nada: não há prazo correndo ' +
          'para o pedido, e ele só sai da fila sozinho quando expirar. Abra Pedidos e ' +
          'decida — a fila do link é o primeiro bloco da tela.',
        entity: 'PublicOrderTicket',
        entityId: ticket.id,
        metadata: {
          minutesWaiting: minutos,
          channel: ticket.channel,
          totalCents: ticket.totalCents,
          scheduled: ticket.scheduledFor !== null,
        },
      });
    }

    await this.resolveStaleAlerts(
      claim,
      [PUBLIC_LINK_ORDER_WAITING_DECISION],
      esperando.map((ticket) => ticket.id),
    );
  }

  /**
   * V3 — ENTREGA QUE ACONTECEU E NAO CONCLUIU POR DENTRO.
   *
   * O predicado e o de `physical-completion-selector.ts`, o MESMO que o
   * recolhimento e o reparo usam: entrega DELIVERED com evidencia do fato, da
   * loja publica, e algo ficou para tras (comanda ou item PRONTO, baixa
   * `ON_ITEM_DELIVERED` devida e nao feita, pedido que ja podia ser ENTREGUE).
   * Um alerta por entrega, CRITICAL, sem dado pessoal, com o MESMO texto que o
   * nucleo grava quando a regra de estoque recusa — `createOrUpdate` reconhece
   * o alerta aberto e nao o reescreve a cada minuto.
   *
   * RESOLVE SOZINHO, e so quando a pendencia some: os alertas abertos sao
   * reconferidos pelo proprio id (sem janela), e so os que sairam do predicado
   * sao fechados.
   *
   * OS TETOS NAO PODEM MENTIR (27/09/2026). Tres defeitos da primeira versao,
   * todos da mesma familia — um teto de leitura virando decisao:
   *
   *   - "recentes" pegava as 25 pendencias mais velhas da janela, e as
   *     permanentes (ja alertadas, esperando estoque) enchiam o teto para
   *     sempre: uma pendencia nova nunca acendia. Agora "recentes" so traz
   *     entrega SEM alerta ativo; as alertadas sao reconferidas pelo id.
   *   - o fechamento era `resolveStale` ("fecha tudo o que nao esta na lista
   *     dos ainda pendentes"): com mais de 500 abertos, os que ficavam alem do
   *     teto de leitura eram fechados sem reconferencia — e o alerta que o
   *     nucleo commitava entre as leituras e o fechamento tambem. Agora so
   *     fecha o que ESTA passada reconferiu E viu deixar de pender.
   *   - a reconferencia de ate 525 entregas numa consulta com teto de 500
   *     cortava as ultimas, que viravam "deixou de pender". Agora ela vai em
   *     lotes do tamanho do teto.
   *
   * A CRIACAO e serializada com o nucleo por entrega (`lockPhysicalPendingAlert`),
   * tomada como a PRIMEIRA trava da transacao de efeito — a varredura nao
   * segura linha nenhuma enquanto espera o nucleo commitar.
   */
  private async checkDeliveryPhysicalEffectsPending(
    ctx: Ctx,
    now: Date,
    claim: BranchScanClaim,
  ) {
    const scope = { tenantId: ctx.tenantId, branchId: ctx.branchId };
    const recentes = await findPendingPhysicalEffects(this.prisma, scope, {
      deliveredAfter: new Date(
        now.getTime() - DELIVERY_PHYSICAL_PENDING_LOOKBACK_MS,
      ),
      deliveredBefore: new Date(
        now.getTime() - DELIVERY_PHYSICAL_PENDING_GRACE_MS,
      ),
      excludeAlerted: true,
      limit: DELIVERY_PHYSICAL_PENDING_MAX_ALERTS,
    });
    for (const pendente of recentes) {
      await this.upsertAlert(
        claim,
        physicalPendingAlertInput(
          scope,
          {
            deliveryId: pendente.deliveryId,
            orderId: pendente.orderId,
            code: pendente.code,
          },
          {
            evidence: pendente.evidence,
            readyTickets: pendente.readyTickets,
            readyItems: pendente.readyItems,
            dueUnconsumedItems: pendente.dueUnconsumedItems,
            minutesSincePhysical: minutesSince(pendente.deliveredAt, now),
          },
        ),
        (tx) => lockPhysicalPendingAlert(tx, scope, pendente.deliveryId),
      );
    }

    // Os abertos (de qualquer idade, inclusive os que o nucleo abriu antes da
    // carencia) sao reconferidos pelo id: so fecha o que deixou de pender. Em
    // ordem estavel (os mais antigos primeiro): alem do teto, um aberto fica
    // para a proxima passada — nunca e fechado sem ser reconferido.
    const abertos = await this.prisma.operationalAlert.findMany({
      where: {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        type: DELIVERY_PHYSICAL_EFFECT_PENDING,
        status: { in: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED] },
        entityId: { not: null },
      },
      select: { entityId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: PHYSICAL_PENDING_MAX_ROWS,
    });
    const reconferir = [
      ...new Set([
        ...recentes.map((pendente) => pendente.deliveryId),
        ...abertos
          .map((alerta) => alerta.entityId)
          .filter((id): id is string => id !== null),
      ]),
    ];
    const aindaPendentes = new Set<string>();
    for (
      let inicio = 0;
      inicio < reconferir.length;
      inicio += PHYSICAL_PENDING_MAX_ROWS
    ) {
      const lote = reconferir.slice(inicio, inicio + PHYSICAL_PENDING_MAX_ROWS);
      for (const pendente of await findPendingPhysicalEffects(
        this.prisma,
        scope,
        { deliveryIds: lote, limit: lote.length },
      )) {
        aindaPendentes.add(pendente.deliveryId);
      }
    }
    await this.resolveReconfirmedAlerts(
      claim,
      [DELIVERY_PHYSICAL_EFFECT_PENDING],
      'DeliveryOrder',
      reconferir.filter((deliveryId) => !aindaPendentes.has(deliveryId)),
    );
  }

  // ---- Conflitos de pagamento da porta (Entregas V3 4.4) ---------------

  /**
   * `checkDoorPaymentConflicts` (§2.6, PAY07). Duas coisas por passada:
   *
   *   1. ABRE o `PAYMENT_CONFLICT` que nenhum comando viu — a porta declarou
   *      dinheiro e a conta foi paga depois, antes do recolhimento; ou a porta
   *      ja foi baixada e o Pix ficou preso (`SETTLE_BLOCKED`) depois. Cada
   *      abertura e UMA transacao de efeito da varredura (cerca da filial) com
   *      conta -> entrega -> ocorrencia, e reconfere tudo sob as travas;
   *   2. MANTEM o alerta `DELIVERY_PAYMENT_PENDING` (BILLS) de cada pendencia
   *      de pagamento ativa, e fecha o das que encerraram.
   *
   * Nada e apagado ou estornado daqui: a ocorrencia vai ao financeiro, que
   * resolve no endpoint dele.
   */
  private async checkDoorPaymentConflicts(
    ctx: Ctx,
    now: Date,
    claim: BranchScanClaim,
  ) {
    const scope = { tenantId: ctx.tenantId, branchId: ctx.branchId };
    const candidates = await findDoorPaymentConflicts(this.prisma, scope);
    const notices: IncidentNotice[] = [];
    for (const candidate of candidates) {
      const notice = await this.withBranchScanEffect(claim, (tx) =>
        openDoorConflictWithin(tx, scope, candidate, now),
      );
      claim.execution?.signal.throwIfAborted();
      if (notice) notices.push(notice);
    }
    // A PENDENCIA QUE A CONTA QUITOU (Entregas V3 4.5, INC07): o "nao
    // recebido" e o "recebido em parte" cuja conta zerou fecham sozinhos, com
    // as travas conta -> entrega -> ocorrencia.
    for (const paid of await findPaidPaymentIncidents(this.prisma, scope)) {
      const resolved = await this.withBranchScanEffect(claim, (tx) =>
        settlePaidPaymentIncidentWithin(tx, scope, paid, now),
      );
      claim.execution?.signal.throwIfAborted();
      notices.push(...resolved);
    }
    if (notices.length > 0 && this.realtime) {
      await emitIncidentNotices(
        { prisma: this.prisma, realtime: this.realtime, logger: this.logger },
        scope,
        notices,
      );
    }

    const pending = await paymentPendingIncidents(
      this.prisma,
      scope,
      DOOR_PAYMENT_PENDING_MAX_ALERTS,
    );
    for (const incident of pending) {
      await this.upsertAlert(
        claim,
        paymentPendingAlertInput(scope, incident, incident.deliveryCode),
      );
    }
    // Fecha so o que foi RECONFERIDO: o alerta cuja ocorrencia encerrou.
    const abertos = await this.prisma.operationalAlert.findMany({
      where: {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        type: DELIVERY_PAYMENT_PENDING,
        status: { in: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED] },
        entityId: { not: null },
      },
      select: { entityId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: DOOR_PAYMENT_PENDING_MAX_ALERTS * 4,
    });
    const alertados = abertos
      .map((alerta) => alerta.entityId)
      .filter((id): id is string => id !== null);
    if (alertados.length > 0) {
      const ativas = await this.prisma.deliveryIncident.findMany({
        where: {
          tenantId: ctx.tenantId,
          branchId: ctx.branchId,
          id: { in: alertados },
          status: { in: ['OPEN', 'IN_REVIEW', 'ROUTED'] },
        },
        select: { id: true },
      });
      const vivas = new Set(ativas.map((row) => row.id));
      await this.resolveReconfirmedAlerts(
        claim,
        [DELIVERY_PAYMENT_PENDING],
        'DeliveryIncident',
        alertados.filter((id) => !vivas.has(id)),
      );
    }
  }

  /**
   * O DETECTOR DAS OCORRENCIAS DA ENTREGA (Entregas V3 4.5, §2.6, D6):
   *
   *   1. REEMITE o aviso que nao saiu: ativa, sem `notifiedAt` ha 30 s (o
   *      carimbo e do caminho do aviso, com a entrada `NOTIFIED`);
   *   2. ALERTA `DELIVERY_INCIDENT_UNATTENDED` a ativa que ninguem abriu em
   *      2 min, e fecha o alerta quando alguem abre ou ela encerra;
   *   3. MANTEM o alerta de ENCAMINHADA no modulo do dono enquanto ela estiver
   *      `ROUTED` (as de pagamento ja tem `DELIVERY_PAYMENT_PENDING`), e fecha
   *      quando ela sai de la.
   *
   * Um alerta por ocorrencia (entidade), deduplicado pelo indice de alerta
   * ativo — nenhuma avalanche (INC05). Sem texto livre (D10).
   */
  private async checkDeliveryIncidentsUnattended(
    ctx: Ctx,
    now: Date,
    claim: BranchScanClaim,
  ) {
    const scope = { tenantId: ctx.tenantId, branchId: ctx.branchId };
    const active = [...ACTIVE_INCIDENT_STATUSES] as string[];
    const quiet = await this.prisma.deliveryIncident.findMany({
      where: {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        status: { in: active },
        notifiedAt: null,
        createdAt: {
          lte: new Date(now.getTime() - DELIVERY_INCIDENT_RENOTIFY_AFTER_MS),
        },
      },
      select: INCIDENT_ROW_SELECT,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: DOOR_PAYMENT_PENDING_MAX_ALERTS,
    });
    if (quiet.length > 0 && this.realtime) {
      await emitIncidentNotices(
        { prisma: this.prisma, realtime: this.realtime, logger: this.logger },
        scope,
        quiet.map(incidentNotice),
      );
    }

    const subject = {
      id: true,
      kind: true,
      severity: true,
      deliveryId: true,
      runId: true,
      routedTo: true,
      requestedAction: true,
    } as const;
    const [unseen, routed] = await Promise.all([
      this.prisma.deliveryIncident.findMany({
        where: {
          tenantId: ctx.tenantId,
          branchId: ctx.branchId,
          status: { in: active },
          seenAt: null,
          createdAt: {
            lte: new Date(
              now.getTime() - DELIVERY_INCIDENT_UNSEEN_ALERT_AFTER_MS,
            ),
          },
        },
        select: subject,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: DOOR_PAYMENT_PENDING_MAX_ALERTS,
      }),
      this.prisma.deliveryIncident.findMany({
        where: {
          tenantId: ctx.tenantId,
          branchId: ctx.branchId,
          status: 'ROUTED',
          kind: { notIn: [...PAYMENT_INCIDENT_KINDS] },
        },
        select: subject,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: DOOR_PAYMENT_PENDING_MAX_ALERTS,
      }),
    ]);
    const deliveryIds = [
      ...new Set(
        [...unseen, ...routed]
          .map((row) => row.deliveryId)
          .filter((id): id is string => id !== null),
      ),
    ];
    const codes =
      deliveryIds.length === 0
        ? []
        : await this.prisma.deliveryOrder.findMany({
            where: {
              tenantId: ctx.tenantId,
              branchId: ctx.branchId,
              id: { in: deliveryIds },
            },
            select: { id: true, code: true },
          });
    const codeOf = new Map(codes.map((row) => [row.id, row.code]));
    const code = (deliveryId: string | null) =>
      deliveryId ? (codeOf.get(deliveryId) ?? null) : null;
    for (const incident of unseen) {
      await this.upsertAlert(
        claim,
        unattendedAlertInput(scope, incident, code(incident.deliveryId)),
      );
    }
    for (const incident of routed) {
      await this.upsertAlert(
        claim,
        routedAlertInput(scope, incident, code(incident.deliveryId)),
      );
    }

    // Fecha o que foi RECONFERIDO: a ocorrencia que alguem abriu ou encerrou,
    // e a que saiu de `ROUTED`.
    const open = await this.prisma.operationalAlert.findMany({
      where: {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        type: {
          in: [DELIVERY_INCIDENT_UNATTENDED, ...DELIVERY_INCIDENT_ROUTED_TYPES],
        },
        status: { in: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED] },
        entityId: { not: null },
      },
      select: { type: true, entityId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: DOOR_PAYMENT_PENDING_MAX_ALERTS * 4,
    });
    if (open.length === 0) return;
    const referenced = [
      ...new Set(
        open
          .map((alert) => alert.entityId)
          .filter((id): id is string => id !== null),
      ),
    ];
    const current = await this.prisma.deliveryIncident.findMany({
      where: {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        id: { in: referenced },
      },
      select: { id: true, status: true, seenAt: true },
    });
    const byId = new Map(current.map((row) => [row.id, row]));
    const staleUnseen = open
      .filter((alert) => alert.type === DELIVERY_INCIDENT_UNATTENDED)
      .map((alert) => alert.entityId as string)
      .filter((id) => {
        const row = byId.get(id);
        return !row || row.seenAt !== null || !active.includes(row.status);
      });
    const staleRouted = open
      .filter((alert) => alert.type !== DELIVERY_INCIDENT_UNATTENDED)
      .map((alert) => alert.entityId as string)
      .filter((id) => byId.get(id)?.status !== 'ROUTED');
    await this.resolveReconfirmedAlerts(
      claim,
      [DELIVERY_INCIDENT_UNATTENDED],
      'DeliveryIncident',
      [...new Set(staleUnseen)],
    );
    await this.resolveReconfirmedAlerts(
      claim,
      [...DELIVERY_INCIDENT_ROUTED_TYPES],
      'DeliveryIncident',
      [...new Set(staleRouted)],
    );
  }

  // ---- Reservas ----------------------------------------------------------

  private async checkReservations(
    ctx: Ctx,
    settings: {
      reservationArrivalToleranceMinutes: number;
      reservationNoShowAfterMinutes: number;
    },
    scheduledAt: Date,
    claim: BranchScanClaim,
  ) {
    const now = scheduledAt.getTime();
    const horizon = new Date(now + 60 * 60_000);
    const reservations = await this.prisma.reservation.findMany({
      where: {
        ...ctx,
        status: ReservationStatus.CONFIRMED,
        startsAt: { lte: horizon },
      },
      select: { id: true, name: true, partySize: true, startsAt: true },
    });

    const upcoming: string[] = [];
    const delayed: string[] = [];
    const noShow: string[] = [];
    for (const r of reservations) {
      const diffMin = Math.round((r.startsAt.getTime() - now) / 60_000);
      const lateBy = -diffMin;
      // Reserva muito atrasada (fora da janela operacional) = abandonada:
      // encerra como no-show automaticamente, sem alerta vivo.
      if (lateBy >= STALE_OPERATIONAL_MIN) {
        await this.withBranchScanEffect(claim, async (tx) => {
          const changed = await tx.reservation.updateMany({
            where: {
              id: r.id,
              ...ctx,
              status: ReservationStatus.CONFIRMED,
            },
            data: { status: ReservationStatus.NO_SHOW },
          });
          if (changed.count === 0) return;

          await this.audit.createWithin(tx, {
            tenantId: ctx.tenantId,
            branchId: ctx.branchId,
            action: 'reservation.auto_no_show',
            entity: 'Reservation',
            entityId: r.id,
            metadata: {
              lateMinutes: lateBy,
              reason: 'stale_confirmed_reservation',
            },
          });
        });
        continue;
      }
      if (lateBy >= settings.reservationNoShowAfterMinutes) {
        noShow.push(r.id);
        await this.upsertAlert(claim, {
          ...ctx,
          type: 'RESERVATION_NO_SHOW_SUGGESTED',
          severity: AlertSeverity.WARNING,
          title: 'Possível no-show',
          message: `Reserva de ${r.name} está atrasada há ${lateBy} min. Avalie marcar no-show.`,
          entity: 'Reservation',
          entityId: r.id,
        });
      } else if (lateBy >= settings.reservationArrivalToleranceMinutes) {
        delayed.push(r.id);
        await this.upsertAlert(claim, {
          ...ctx,
          type: 'RESERVATION_ARRIVAL_DELAYED',
          severity: AlertSeverity.WARNING,
          title: 'Reserva atrasada',
          message: `Reserva de ${r.name} (${r.partySize}p) está atrasada há ${lateBy} min.`,
          entity: 'Reservation',
          entityId: r.id,
        });
      } else if (diffMin >= 0 && diffMin <= 30) {
        upcoming.push(r.id);
        await this.upsertAlert(claim, {
          ...ctx,
          type: 'RESERVATION_UPCOMING',
          severity: AlertSeverity.INFO,
          title: 'Reserva chegando',
          message: `Reserva de ${r.name} (${r.partySize}p) chega em ${diffMin} min.`,
          entity: 'Reservation',
          entityId: r.id,
        });
      }
    }
    await this.resolveStaleAlerts(claim, ['RESERVATION_UPCOMING'], upcoming);
    await this.resolveStaleAlerts(
      claim,
      ['RESERVATION_ARRIVAL_DELAYED'],
      delayed,
    );
    await this.resolveStaleAlerts(
      claim,
      ['RESERVATION_NO_SHOW_SUGGESTED'],
      noShow,
    );
  }

  // ---- Fila --------------------------------------------------------------

  private async checkWaitlist(
    ctx: Ctx,
    _settings: unknown,
    now: Date,
    claim: BranchScanClaim,
  ) {
    void _settings;
    const entries = await this.prisma.waitlistEntry.findMany({
      where: { ...ctx, status: WaitlistStatus.WAITING },
      select: {
        id: true,
        name: true,
        quotedWaitMinutes: true,
        createdAt: true,
      },
    });
    const active: string[] = [];
    for (const entry of entries) {
      const waited = minutesSince(entry.createdAt, now);
      const quote = entry.quotedWaitMinutes ?? 30;
      // Espera fora da janela operacional = cliente foi embora: expira a entrada
      // automaticamente, sem alerta vivo com minutos absurdos.
      if (waited >= STALE_OPERATIONAL_MIN) {
        await this.withBranchScanEffect(claim, async (tx) => {
          const changed = await tx.waitlistEntry.updateMany({
            where: {
              id: entry.id,
              ...ctx,
              status: WaitlistStatus.WAITING,
            },
            data: { status: WaitlistStatus.EXPIRED },
          });
          if (changed.count === 0) return;

          await this.audit.createWithin(tx, {
            tenantId: ctx.tenantId,
            branchId: ctx.branchId,
            action: 'waitlist.auto_expired',
            entity: 'WaitlistEntry',
            entityId: entry.id,
            metadata: {
              waitedMinutes: waited,
              reason: 'stale_waitlist_entry',
            },
          });
        });
        continue;
      }
      if (waited < quote) continue;
      active.push(entry.id);
      await this.upsertAlert(claim, {
        ...ctx,
        type: 'WAITLIST_WAITING_TOO_LONG',
        severity: AlertSeverity.WARNING,
        title: 'Cliente esperando demais',
        message: `${entry.name} está na fila há ${waited} min (previsão ${quote} min).`,
        entity: 'WaitlistEntry',
        entityId: entry.id,
      });
    }
    await this.resolveStaleAlerts(claim, ['WAITLIST_WAITING_TOO_LONG'], active);
  }
}

type Ctx = { tenantId: string; branchId: string };

/**
 * A loja ja deveria estar vendendo em `atMs` ha pelo menos a carencia
 * (`PARTNER_STORE_OPEN_GRACE_MS`): aberta pelo horario da filial naquele
 * instante E 10 min antes dele, com a MESMA entrada lida do banco (as faixas,
 * as excecoes de +-8 dias e a pausa servem para qualquer instante proximo).
 *
 * Sao dois pontos, nao o intervalo inteiro: uma faixa que fecha e reabre em
 * menos de 10 min passa como aberta. E na filial sem horario cadastrado (vale
 * o turno do PDV aberto, que so se le "agora") a carencia nao tem o que
 * medir: o turno aberto ha 1 min conta como aberto ha 10.
 */
function openSinceGrace(input: StoreOpenInput, atMs: number): boolean {
  return (
    decideStoreOpen({ ...input, now: new Date(atMs) }).open &&
    decideStoreOpen({
      ...input,
      now: new Date(atMs - PARTNER_STORE_OPEN_GRACE_MS),
    }).open
  );
}

/**
 * Como o alerta de loja fechada nomeia a plataforma. O provider desconhecido
 * vira "O canal", e nunca o codigo cru (`ninetynine-food`) no titulo do push.
 */
function partnerChannelLabel(provider: string): {
  channel: string;
  article: string;
} {
  if (provider === 'ifood') return { channel: 'iFood', article: 'O' };
  if (provider === 'ninetynine-food') {
    return { channel: '99Food', article: 'A' };
  }
  return { channel: 'Canal', article: 'O' };
}

/**
 * "15:30" no fuso da FILIAL, ou "21/11 15:30" quando o fim da pausa cai em
 * outro dia local. `null` quando o parceiro nao informou (a 99Food fecha "ate
 * reabrir") ou mandou data ilegivel: a mensagem nao promete hora nenhuma.
 */
function formatPauseUntil(
  iso: string | null,
  timeZone: string,
  now: Date,
): string | null {
  if (!iso) return null;
  const until = new Date(iso);
  if (!Number.isFinite(until.getTime())) return null;
  const day = (at: Date) =>
    new Intl.DateTimeFormat('pt-BR', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
    }).format(at);
  const time = new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(until);
  return day(until) === day(now) ? time : `${day(until)} ${time}`;
}

/**
 * "o aplicativo mudou" / "a loja e a credencial mudaram": a lista dos campos
 * do grant que deixaram de bater, em portugues, sem citar valor nenhum.
 */
function describeIfoodGrantSourceChange(
  changed: IfoodGrantSourceField[],
): string {
  const labels = changed.map((field) => IFOOD_GRANT_SOURCE_LABEL[field]);
  if (labels.length === 0) return 'a fonte mudou';
  if (labels.length === 1) return `${labels[0]} mudou`;
  return `${labels.slice(0, -1).join(', ')} e ${labels[labels.length - 1]} mudaram`;
}

/** Nome do item no parceiro, guardado na pendencia (`expected.productName`). */
function heldItemName(expected: Prisma.JsonValue | null): string | null {
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)) {
    return null;
  }
  const name = (expected as Record<string, unknown>).productName;
  return typeof name === 'string' && name.trim() ? name.trim() : null;
}

/**
 * "“A”", "“A” e “B”", "“A”, “B” e “C”" ou "“A”, “B”, “C” e mais N". `total`
 * conta itens (um por codigo no parceiro); `names` ja vem sem repeticao, entao
 * dois itens de mesmo nome aparecem uma vez e o segundo entra no "e mais".
 */
function heldItemsPhrase(names: string[], total: number): string {
  const shown = names
    .slice(0, CHANNEL_ORDER_HELD_NAMES)
    .map((name) => `“${name}”`);
  const rest = total - shown.length;
  if (rest > 0) return `${shown.join(', ')} e mais ${rest}`;
  if (shown.length === 1) return shown[0];
  return `${shown.slice(0, -1).join(', ')} e ${shown[shown.length - 1]}`;
}

/** O que a pendencia guarda de quem ficou sem comanda. */
function noKitchenEvidence(actual: Prisma.JsonValue | null): {
  names: string[];
  orders: string[];
} {
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) {
    return { names: [], orders: [] };
  }
  const { items, orders } = actual as Record<string, unknown>;
  return {
    names: (Array.isArray(items) ? items : [])
      .map((item) => (item as { productName?: unknown } | null)?.productName)
      .filter((name): name is string => typeof name === 'string'),
    orders: (Array.isArray(orders) ? orders : []).filter(
      (order): order is string => typeof order === 'string',
    ),
  };
}

/** Pedido que revelou a falta (`actual.externalOrderId`), curto para a tela. */
function heldOrderRef(actual: Prisma.JsonValue | null): string | null {
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) {
    return null;
  }
  const id = (actual as Record<string, unknown>).externalOrderId;
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}

function minutesSince(date: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - date.getTime()) / 60_000));
}

/**
 * DESDE QUANDO ESTE PEDIDO ESTA NA MESA DE ALGUEM.
 *
 * Duas datas disputam o titulo e a mais TARDE vence, porque as duas sao
 * barreiras: o pedido nao esta esperando decisao enquanto a loja nao o recebeu
 * (retencao por pagamento), nem enquanto o agendado nao foi promovido para a
 * fila de agora. Contar do `createdAt` faria o pedido de sabado nascer
 * atrasado na sexta.
 *
 * `releasedToStoreAt` cai em `createdAt` quando e nulo pela mesma razao do
 * backfill da coluna: ate ela existir, o pedido chegava a loja no instante em
 * que era gravado.
 */
function waitingOnOperatorSince(
  ticket: {
    createdAt: Date;
    releasedToStoreAt: Date | null;
    scheduledFor: Date | null;
  },
  prepMs: number,
): Date {
  const naLoja = ticket.releasedToStoreAt ?? ticket.createdAt;
  if (!ticket.scheduledFor) return naLoja;
  const promovido = new Date(ticket.scheduledFor.getTime() - prepMs);
  return promovido.getTime() > naLoja.getTime() ? promovido : naLoja;
}

function contarStatus(
  grupos: Array<{ status: PublicOrderTicketStatus; _count: { _all: number } }>,
  status: PublicOrderTicketStatus,
): number {
  return grupos.find((grupo) => grupo.status === status)?._count._all ?? 0;
}

/**
 * `metadata` e JSON livre e vem do banco: pode ser `null`, pode ser um numero
 * solto e pode ter sido escrito por uma versao anterior sem o campo. Ausente
 * vira `0`, ou seja, "ja venceu" — o lado seguro e ENCERRAR um alerta cuja
 * validade nao da para provar, e nao mante-lo aberto para sempre.
 */
function validadeDoAlerta(metadata: unknown): number {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return 0;
  }
  const valor = (metadata as Record<string, unknown>).activeUntilMs;
  return typeof valor === 'number' && Number.isFinite(valor) ? valor : 0;
}

function formatElapsed(minutes: number): string {
  if (minutes < 60) return `${minutes}min`;
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}`;
}

function tableLabel(
  table: { code: string; name: string | null } | null | undefined,
): string {
  if (!table) return 'Mesa';
  return table.name ?? `Mesa ${table.code}`;
}

function alertScanWatermarkName(tenantId: string, branchId: string): string {
  return `operational-alerts.scan:${opaqueOperationalRef(
    `${tenantId}\0${branchId}`,
  )}`;
}

function alertScanLeaseName(tenantId: string, branchId: string): string {
  return `operational-alerts.owner:${opaqueOperationalRef(
    `${tenantId}\0${branchId}`,
  )}`;
}

function alertScanLockIdentity(tenantId: string, branchId: string): string {
  return JSON.stringify(['operational-alerts.scan-v2', tenantId, branchId]);
}

const DATABASE_UNAVAILABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'P1000',
  'P1001',
  'P1002',
  'P1003',
  'P1008',
  'P1017',
  'P2024',
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '08007',
  '08P01',
  '57P01',
  '57P02',
  '57P03',
]);

function isDatabaseUnavailable(error: unknown): boolean {
  const candidate = error as {
    name?: unknown;
    code?: unknown;
    cause?: { code?: unknown };
  };
  if (candidate?.name === 'PrismaClientInitializationError') return true;
  const code =
    typeof candidate?.code === 'string'
      ? candidate.code
      : typeof candidate?.cause?.code === 'string'
        ? candidate.cause.code
        : undefined;
  return code ? DATABASE_UNAVAILABLE_CODES.has(code) : false;
}
