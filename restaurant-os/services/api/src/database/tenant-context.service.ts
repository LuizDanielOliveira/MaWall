import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  TenantGuardPolicy,
  type TenantContextSource,
  type TenantGuardSelection,
} from './tenant-guard.policy';

export const SYSTEM_SCOPE_ALLOWLIST = {
  'projection-registration': ['ProjectionRunner.writerBarrier'],
  'projection-maintenance': ['ProjectionMaintenanceCli.main'],
  'database-bootstrap': ['PrismaService.onModuleInit'],
  'health-readiness': ['PrismaService.probeReadiness'],
  'database-observability': ['PrismaService.probeDatabaseObservability'],
  'background-job-execution': ['BackgroundJobProcessor.process'],
  'background-job-coordination': [
    'BackgroundJobLeaseService.databaseBoundary',
    'BackgroundJobWatermarkService.databaseBoundary',
  ],
  'integration-observability': ['IntegrationObservabilityService.refresh'],
  'outbox-observability': ['OutboxObservabilityService.refresh'],
  'secret-rewrap-discovery': ['SecretRewrapService.listTenantIds'],
  /*
   * "AINDA EXISTE ALGUMA CONEXAO NUVEM FISCAL VIVA?"
   *
   * A pergunta nasce ANTES de existir requisicao: no `onApplicationBootstrap`,
   * quando `SECRETS_MASTER_KEY` nao foi declarada e o processo precisa decidir
   * se pode servir sem ela. Nao ha tenant a escopar — nao existe chamador —, e
   * a resposta e um booleano sobre a frota inteira: `select` traz so `id`,
   * nunca de quem e. Escopo proprio, e nao `database-bootstrap`, porque quem
   * le a auditoria precisa distinguir "o Prisma subiu" de "o preflight fiscal
   * perguntou por conexoes de todos os tenants".
   */
  'fiscal-secrets-preflight': [
    'NuvemFiscalSecretsPreflight.onApplicationBootstrap',
  ],
  'tenant-discovery': ['PublicStoreResolverService.resolve'],
  'identity-resolution': [
    'UsersService.resolveIdentity',
    'AuthService.resolveIdentity',
  ],
  'partner-credential-resolution': ['PartnerApiKeyGuard.canActivate'],
  /*
   * O LINK DO ENTREGADOR e resolvido pelo hash do token ANTES de o tenant
   * ser conhecido — o mesmo desenho da credencial da Partner API. O `select`
   * traz so as chaves de escopo e o estado do link; tudo o que vem depois
   * roda vinculado ao tenant da linha (`bindCourierRunTenant`).
   */
  'courier-link-resolution': [
    'CourierLinkGuard.canActivate',
    'RedisThrottlerOptionsFactory.courierPositionSubject',
  ],
  'identity-action': [
    'IdentityActionService.requestPasswordReset',
    'IdentityActionService.complete',
  ],
  'payment-webhook-lookup': [
    'PaymentChargesService.lookupWebhookCharge',
    'PaymentChargesService.settleFromTerminalOrderNotice',
    // O aviso de chargeback (02/09/2026) chega com o id do CHARGEBACK e a
    // conta do lojista; resolver QUAL filial e dona dessa conta e a mesma
    // pergunta que o aviso de pagamento ja fazia — so a chave de busca muda.
    'PaymentChargesService.settleFromChargebackNotice',
  ],
  'integration-webhook-lookup': [
    'IntegrationProviderWebhookService.resolveConnectionForSignature',
    // URL unica por app do iFood: o evento chega sem publicId e a conexao
    // dona e resolvida pelo merchantId do corpo (P1-3). Mesmo poder, mesma
    // auditoria, mesmo arquivo que o lookup por publicId.
    'IntegrationProviderWebhookService.resolveConnectionsForMerchant',
    // KEEPALIVE por app (sem merchantId): lista as conexoes vivas do provider
    // para conferir a assinatura e responder os merchantIds da credencial.
    'IntegrationProviderWebhookService.listLiveConnectionsForProvider',
  ],
  /*
   * POSSE DA LOJA DO PARCEIRO. A pergunta e "este merchantId ja pertence a
   * ALGUEM?", e ela e anterior a qualquer tenant pela mesma razao que o
   * pareamento de maquininha: filtrada por dono, responderia sempre "nao".
   *
   * O que ela impede e concreto. A conexao do iFood identifica a loja por
   * `config.merchantId`, que nao tem coluna nem unicidade nenhuma, e o
   * roteamento do webhook da URL unica escolhe a conexao viva que reivindica
   * aquele merchantId. Sem esta pergunta, qualquer tenant com permissao de
   * configurar apontava a conexao para o merchant do vizinho e passava a
   * receber os pedidos dele — com nome, telefone e endereco do consumidor.
   *
   * O `select` carrega apenas `id` e `tenantId`: a resposta diz SE ha outro
   * dono, nunca quem e nem o que ele tem.
   */
  'integration-merchant-claim': [
    'IntegrationConnectionsService.assertMerchantClaimAvailableWithin',
  ],
  'kafka-envelope-routing': ['KafkaInboxConsumerService.assertScopeOwnership'],
  'payment-reconciliation-sweep': [
    'PaymentChargesService.listSystemSweepCharges',
    'RefundIntentService.processDue',
  ],
  'tenant-provisioning': [
    'TenantsService.provision',
    'TenantsService.rollbackProvision',
    'SelfSignupService.signup',
  ],
  /*
   * Retencao/LGPD. DOIS donos, e a distincao importa para quem le a auditoria
   * de escopo: `RetentionCli.main` e um humano rodando um comando;
   * `RetentionMonitor.tick` e o relogio passando. O prazo de guarda atravessa
   * TODOS os tenants por natureza — e uma obrigacao da plataforma, nao um
   * pedido de um cliente —, e sob enforce uma varredura sem tenant e recusada.
   */
  'data-retention-administration': [
    'RetentionCli.main',
    'RetentionMonitor.tick',
    // Loja App v5 (B2): o relogio que anonimiza a conta do cliente da loja
    // parada ha 730 dias (`public-store/customer/store-customer-anonymize.monitor.ts`).
    // Mesmo nome porque e o mesmo assunto (prazo de guarda da plataforma);
    // dono proprio para a auditoria distinguir a purga da anonimizacao.
    'StoreCustomerAnonymizeMonitor.tick',
  ],
  'media-upload-cleanup': ['MediaUploadCleanupMonitor.tick'],
  // Campanha de disposicao da fila de mortos: o diario duravel e a auditoria
  // por grupo sao tenant-scoped, e a campanha atravessa TODOS os tenants por
  // natureza (a fila e da plataforma, nao de um cliente). Sem este escopo a
  // campanha e recusada grupo a grupo sob enforce — medido em producao em
  // 24/08/2026: 71.347 varridos, 71.347 recusados, zero removidos.
  'dlq-drain-campaign': ['DeadLetterDrainCli.main'],
  /*
   * DISPOSICAO DOS ESTORNOS MORTOS. Um humano rodando um comando: a descoberta
   * lista so ids de `RefundIntent` em DEAD_LETTER e dos avisos de outbox nao
   * publicados, atravessando tenants porque os estornos mortos da plataforma
   * nao tem dono unico. A verificacao de um pagamento conhecido usa o mesmo
   * escopo so para achar a cobranca pelo id do PSP (`select` de ids). Toda
   * leitura de cobranca, razao e PSP, e toda conciliacao, roda depois no
   * TenantScope da linha.
   */
  'refund-dead-letter-disposition': ['RefundDeadLetterDispositionCli.main'],
  /*
   * A FAXINA da fila de mortos. Nome proprio, e nao `dlq-drain-campaign`, pela
   * mesma razao que separa `RetentionCli.main` de `RetentionMonitor.tick`: um
   * e um humano rodando um comando numa janela aprovada, o outro e o relogio
   * passando de minuto em minuto. Na auditoria das tres da manha as duas
   * frases pedem investigacoes diferentes.
   *
   * O poder e o MESMO da campanha (diario duravel e auditoria por grupo,
   * tenant-scoped, atravessando todos os tenants porque a fila e da
   * plataforma) — o que muda e o alcance: a faxina so toca o que a fronteira
   * em `dead-letter-disposition.ts` declara auto-superavel.
   */
  'dead-letter-sweep': ['DeadLetterSweepScheduler.tick'],
  // Quantas filiais tem a SEGUNDA chave do Pix publico aberta. A pergunta e da
  // plataforma inteira por natureza — ela existe para responder "o canario
  // expoe algum cliente anonimo agora?", e uma resposta por tenant nao responde
  // isso. Nasceu de uma conferencia MANUAL em 25/08/2026 que achou uma filial
  // em OFFERED com 2 links no ar, configurada atras da parede e esquecida;
  // conferencia manual nao se repete sozinha, medicao sim.
  'public-pix-exposure-gauge': ['PixChargeReconcilerMonitor.measureExposure'],
  /*
   * PAREAMENTO DE MAQUININHA. A pergunta e "este aparelho ja pertence a
   * ALGUEM?", e ela e anterior a qualquer tenant por natureza: filtrada por
   * dono, responderia sempre "nao".
   *
   * O escopo entrou em 26/08/2026 porque a omissao do `tenantId` no `where` NAO
   * sobrevivia — o guarda injeta o tenant ativo, a consulta voltava escopada na
   * filial atual, e a recusa `TERMINAL_CLAIMED_ELSEWHERE` era codigo morto. O
   * indice unico ainda barrava o pareamento duplo; o que se perdia era a frase
   * que o lojista le no lugar de um erro de banco.
   *
   * O `select` daquela consulta carrega so `id` e `tenantId`: a resposta diz SE
   * ha outro dono, e nao QUEM e nem o que ele tem.
   */
  'terminal-pairing': [
    'PaymentTerminalsService.pair',
    'PaymentTerminalsOrdersService.pair',
  ],
  /*
   * MENSALIDADE DO MAWALL — dois nomes, e a separacao e o ponto.
   *
   * "De qual assinante e esta cobranca?" o webhook nao responde: ele traz so o
   * id da cobranca no provedor. O dono e a RESPOSTA da consulta, nao o ponto de
   * partida — e por isso ela e legitimamente anterior a qualquer tenant.
   *
   * A varredura e outra coisa: ela nasce de um relogio, enumera quem tem
   * cobranca sem desfecho, e so entao passa a ter dono. Sao dois nomes e nao um
   * porque, no log das 3 da manha, "chegou um aviso" e "o relogio passou" pedem
   * investigacoes diferentes. Assim que o dono e conhecido, os dois caminhos
   * saem daqui e entram no escopo daquele tenant.
   *
   * O que os trouxe: sob enforce o webhook respondia 5xx e o Mercado Pago
   * reentregava por horas, e a varredura morria na PRIMEIRA consulta — engolida
   * pelo `try/catch` do tick, que a transformava num `failures: 1` e um log.
   */
  'saas-billing-webhook-lookup': [
    'SubscriptionLifecycleService.convergePendingCharge',
  ],
  'saas-billing-reconciliation-sweep': [
    'BillingInvoiceReconcilerMonitor.varrer',
  ],
  /*
   * O RELOGIO DA REGUA — e por que ele precisa de nome PROPRIO.
   *
   * As cinco varreduras do `tick` fazem a mesma pergunta que a conciliacao:
   * "quem, entre TODOS os assinantes, vence hoje?". Ela nao tem dono por
   * definicao — o dono e a resposta. Sob `enforce` o guard injeta `tenantId` e,
   * sem contexto, a primeira consulta morre; o `try/catch` do monitor engole a
   * excecao e vira uma linha de log. A regua inteira — abrir ciclo, cobrar,
   * retentar, limitar, agendar suspensao, suspender — ficaria silenciosamente
   * parada, que e exatamente o defeito que ligar o relogio veio consertar.
   *
   * Nome separado do da conciliacao de proposito: sao dois relogios diferentes,
   * com dois donos diferentes, e juntar os dois num nome so faria o registro
   * autorizar um caminho que ninguem examinou.
   */
  'saas-billing-dunning-sweep': ['SubscriptionLifecycleService.tick'],
  /*
   * "ESTA CONTA DO MERCADO PAGO JA CREDITA OUTRO ESTABELECIMENTO?"
   *
   * A pergunta olha para FORA do tenant por definicao — e o unico jeito de
   * impedir que as vendas de um cliente caiam no banco de outro, quase sempre
   * porque o lojista autorizou logado na conta pessoal ou na do socio. A
   * resposta e um booleano: o `select` traz so `id`, nunca de quem e.
   */
  'mercadopago-account-conflict-check': [
    'MercadoPagoOAuthService.assertAccountNotClaimedElsewhere',
  ],
  /*
   * A MESMA PERGUNTA PARA O PAGBANK — esta conta ja credita outro
   * estabelecimento? O `select` traz so `id`.
   */
  'pagbank-account-conflict-check': [
    'PagBankConnectService.assertAccountNotClaimedElsewhere',
  ],
  /*
   * RETORNO DO PAGBANK CONNECT. O `state` do PagBank cabe em 128 caracteres e
   * por isso nao carrega o tenant: carrega o id publico da linha que NOS
   * criamos, e esta consulta so descobre de qual tenant ela e. A prova de que
   * o retorno e legitimo vem logo depois, no HMAC sobre a versao da linha,
   * ja dentro do escopo do tenant.
   */
  'pagbank-connect-callback': ['PagBankConnectService.completeLink'],
  'platform-administration': ['SuperAdminGuard.canActivate'],
  /*
   * O FIM DA VIDA DE UMA CONTA — suspender, encerrar o contrato e anonimizar.
   *
   * Nome PROPRIO, e nao `tenant-provisioning`, apesar de ser o mesmo tenant e o
   * mesmo super-admin. Na auditoria das tres da manha "provisionamento" e
   * "encerramento" pedem investigacoes opostas: a primeira frase e uma conta
   * nascendo, a segunda e uma conta sendo desligada e, no ultimo degrau, dado
   * pessoal sendo eliminado em definitivo. Compartilhar o rotulo faria as duas
   * lerem igual exatamente onde a diferenca e tudo.
   *
   * POR QUE PRECISA DE ESCOPO DE SISTEMA. A operacao atravessa o tenant alvo
   * inteiro — usuarios, sessoes, assinatura, e no degrau 3 dezessete tabelas de
   * dado pessoal — a mando do dono da PLATAFORMA, que nao pertence aquele
   * tenant. Sob enforce, cada escrita seria recusada uma a uma.
   */
  'tenant-lifecycle': ['TenantLifecycleService'],
  /*
   * O VIGIA DO PRONTO VENCIDO NO TIMER INLINE (pronto pelo tempo, 15/11/2026).
   *
   * Em producao o vigia so roda pela fila, dentro do escopo do job
   * (`background-job-execution`, assunto `kitchen.ready-overdue.scan`). Sem
   * Redis, em desenvolvimento, o MESMO trabalho roda num timer do processo
   * (`legacyTimers`), e ali nao existe job para emprestar o escopo: sob
   * `enforce` a eleicao global morreria na primeira consulta. Nome proprio, e
   * nao o do job, para o log dizer qual relogio passou; o trabalho e o mesmo
   * (duas leituras globais e efeitos por filial so no aviso da Central).
   */
  'ready-overdue-inline': ['ReadyOverdueMonitor.tick'],
  'test-fixture': ['TenantIsolationTestHarness'],
} as const satisfies Record<string, readonly string[]>;

export type SystemScopeName = keyof typeof SYSTEM_SCOPE_ALLOWLIST;

export type TenantScope = {
  kind: 'tenant';
  tenantId: string;
  branchId: string | null;
  source: TenantContextSource;
  selection: TenantGuardSelection;
};

export type SystemScope = {
  kind: 'system';
  name: SystemScopeName;
  owner: string;
  reason: string;
  subject?: string;
};

export type DatabaseScope = TenantScope | SystemScope;

export type SystemScopeRequest = Omit<SystemScope, 'kind'>;

export type SystemScopeAudit = SystemScopeRequest & {
  count: number;
};

const systemScopeLogger = new Logger('TenantSystemScope');
const systemScopeAudits = new Map<string, SystemScopeAudit>();
const MAX_SYSTEM_SCOPE_AUDIT_SERIES = 128;

function assertSystemScopeRequest(
  request: SystemScopeRequest,
): asserts request is SystemScopeRequest {
  const owners = SYSTEM_SCOPE_ALLOWLIST[request.name] as
    readonly string[] | undefined;
  if (!owners || !owners.includes(request.owner)) {
    throw new Error(
      `SYSTEM_SCOPE_NOT_ALLOWLISTED name=${String(request.name)} owner=${request.owner}`,
    );
  }
  if (request.reason.trim().length < 12) {
    throw new Error('SYSTEM_SCOPE_REASON_REQUIRED');
  }
  if (
    request.name === 'background-job-execution' &&
    (!request.subject || !BACKGROUND_SYSTEM_SCOPE_SUBJECTS.has(request.subject))
  ) {
    throw new Error('SYSTEM_SCOPE_SUBJECT_NOT_ALLOWLISTED');
  }
  if (
    request.name === 'platform-administration' &&
    (!request.subject || request.subject.trim().length < 3)
  ) {
    throw new Error('SYSTEM_SCOPE_SUBJECT_REQUIRED');
  }
}

const BACKGROUND_SYSTEM_SCOPE_SUBJECTS = new Set([
  'outbox.relay',
  'webhook.delivery',
  'integration.sync',
  'projection.catch-up',
  'deadline.scan',
  'operational-load.capture',
  'operational-alerts.scan',
  'public-order.expire',
  'payment.reconcile',
  // Loja App v5 / B3: as varreduras do clube e a redacao da avaliacao.
  'loyalty.reconcile',
  'store-order-review.redact',
  // PK-30: a caixa de entrada da Point Mini. A passada por filial roda com o
  // tenant da filial fixado (`runWithTenantScope`); so a vencida da frota e
  // global.
  'card-machine-inbox.sync',
  // Nota fiscal F3: a emissao. A conta posta pelo `bill.closed` roda com o
  // tenant da filial fixado; so a passada agendada le a lista das filiais
  // ligadas da frota (SQL cru, so as chaves) e entra em cada uma.
  'fiscal.issue',
  // Pronto pelo tempo (15/11/2026): o vigia do pronto vencido. Duas leituras
  // globais em SQL cru (a eleicao das comandas vencidas e os avisos
  // `ORDER_READY_OVERDUE` abertos, so chaves e prazos); todo efeito depois
  // disso e por filial, com `tenantId` e `branchId` explicitos, e so no aviso
  // da Central (nunca em status de pedido, comanda ou item).
  'kitchen.ready-overdue.scan',
  'sinapse.pattern.refresh',
  'sinapse.outcome.evaluate',
  'sinapse.consolidation.run',
  'sinapse.initiative.scan',
]);

function auditSystemScope(request: SystemScopeRequest) {
  const key = `${request.name}\0${request.owner}\0${request.subject ?? ''}\0${request.reason}`;
  const current = systemScopeAudits.get(key);
  if (!current && systemScopeAudits.size >= MAX_SYSTEM_SCOPE_AUDIT_SERIES) {
    throw new Error('SYSTEM_SCOPE_AUDIT_CARDINALITY_EXCEEDED');
  }
  systemScopeAudits.set(key, {
    ...request,
    count: (current?.count ?? 0) + 1,
  });
  systemScopeLogger.log(
    JSON.stringify({ event: 'system_scope_entered', ...request }),
  );
}

/**
 * O MOLDE DA ROTA, e por que ele é verificado e não confiado.
 *
 * `VERB /caminho/:parametro`. Todo segmento dinâmico tem que estar declarado
 * com `:` — um id concreto no lugar dele multiplicaria as séries de auditoria
 * por cliente até estourar o teto, e o estouro DERRUBA a rota. A verificação
 * mora aqui, e não no chamador, porque o custo do esquecimento não é uma linha
 * feia na trilha: é o console do dono parando de abrir.
 *
 * O reconhecimento é por FORMA e não por lista: um segmento que carregue UUID,
 * que seja só dígitos ou que passe de 40 caracteres não é nome de rota — é
 * valor. Nomes de rota deste sistema (`provision-runs`, `dead-letter`,
 * `password-reset-link`) passam todos folgados.
 */
function assertRouteTemplate(value: string): string {
  const route = value.trim();
  // Exatamente dois pedacos: um espaco a mais esconderia o resto da frase da
  // varredura de segmentos logo abaixo, e e justamente ali que um id se
  // esconderia.
  const partes = route.split(' ');
  const [verb, path] = partes;
  if (
    partes.length !== 2 ||
    !verb ||
    !path ||
    !/^[A-Z]+$/.test(verb) ||
    !path.startsWith('/')
  ) {
    throw new Error(`SYSTEM_SCOPE_ROUTE_TEMPLATE_INVALID route=${route}`);
  }
  for (const segment of path.split('/')) {
    if (segment.length === 0 || segment.startsWith(':')) continue;
    const concrete =
      segment.length > 40 ||
      /^\d+$/.test(segment) ||
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(
        segment,
      );
    if (concrete) {
      throw new Error(`SYSTEM_SCOPE_ROUTE_TEMPLATE_CONCRETE route=${route}`);
    }
  }
  return route;
}

export function readSystemScopeAudits(): SystemScopeAudit[] {
  return [...systemScopeAudits.values()].sort((a, b) =>
    `${a.name}:${a.owner}:${a.subject ?? ''}:${a.reason}`.localeCompare(
      `${b.name}:${b.owner}:${b.subject ?? ''}:${b.reason}`,
    ),
  );
}

/** Somente para testes: auditoria real continua no log estruturado do processo. */
export function resetSystemScopeAudits() {
  systemScopeAudits.clear();
}

export type TenantContext = {
  /** Tenant autenticado da requisição; null até o JwtAuthGuard vincular. */
  tenantId: string | null;
  branchId: string | null;
  source: TenantContextSource | null;
  /**
   * Violações de isolamento observadas NESTA requisição.
   *
   * O `tenant-guard.extension.ts` também conta, mas num `Map` de nível de
   * módulo — de processo inteiro, sem escopo. Aquele contador serve para
   * alimentar métrica; não serve para decidir nada sobre uma requisição:
   * sob concorrência ele soma a violação de outra requisição e perde a sua, e
   * o teto de séries silencia rótulos novos. Aqui a contagem vive no
   * `AsyncLocalStorage`, então pertence a quem a causou.
   */
  isolationViolations: number;
  /** Escopo explícito que autoriza qualquer acesso a dados tenant-scoped. */
  scope: DatabaseScope | null;
};

/**
 * Storage em nível de módulo DE PROPÓSITO: o guard de runtime do Prisma só
 * funciona se o middleware HTTP, o JwtAuthGuard e o PrismaService enxergarem
 * o MESMO AsyncLocalStorage — mesmo quando specs/worker constroem instâncias
 * manualmente fora do container de DI.
 */
const storage = new AsyncLocalStorage<TenantContext>();

/**
 * PrismaPromise e outros thenables sao preguicosos: a consulta so comeca
 * quando alguem chama `.then`. Se o callback apenas devolver esse objeto, o
 * consumidor pode aguarda-lo depois que `AsyncLocalStorage.run` ja retornou e
 * a consulta nasce sem escopo. Assimila-lo numa Promise nativa ainda dentro do
 * contexto preserva o escopo ate a conclusao, sem transformar callbacks
 * estritamente sincronos em assincronos.
 */
function settleLazyResultWithinScope<T>(result: T): T {
  if (
    result !== null &&
    (typeof result === 'object' || typeof result === 'function') &&
    typeof (result as { then?: unknown }).then === 'function'
  ) {
    return Promise.resolve(result) as T;
  }
  return result;
}

@Injectable()
export class TenantContextService {
  private readonly policy: TenantGuardPolicy;

  constructor(@Optional() config?: ConfigService) {
    const read = (key: string) =>
      config?.get<string>(key) ?? process.env[key] ?? undefined;
    this.policy = new TenantGuardPolicy({
      configuredMode: read('TENANT_GUARD_MODE'),
      nodeEnvironment: read('NODE_ENV'),
      canaryScopes: read('TENANT_GUARD_CANARY_SCOPES'),
    });
  }

  /** Abre um contexto vazio para a requisição (middleware, antes dos guards). */
  open<T>(callback: () => T): T {
    return storage.run(
      {
        tenantId: null,
        branchId: null,
        source: null,
        isolationViolations: 0,
        scope: null,
      },
      () => settleLazyResultWithinScope(callback()),
    );
  }

  /** Executa um bloco já com tenant fixo (jobs, testes). */
  runWithTenant<T>(tenantId: string, callback: () => T): T {
    return this.runWithTenantScope(
      { tenantId, branchId: null, source: 'internal' },
      callback,
    );
  }

  runWithTenantScope<T>(
    input: {
      tenantId: string;
      branchId: string | null;
      source: TenantContextSource;
    },
    callback: () => T,
  ): T {
    const normalizedTenantId = input.tenantId.trim();
    const normalizedBranchId = input.branchId?.trim() || null;
    if (!normalizedTenantId) throw new Error('TENANT_SCOPE_ID_REQUIRED');
    const selection = this.policy.select({
      tenantId: normalizedTenantId,
      branchId: normalizedBranchId,
      source: input.source,
    });
    return storage.run(
      {
        tenantId: normalizedTenantId,
        branchId: normalizedBranchId,
        source: input.source,
        isolationViolations: 0,
        scope: {
          kind: 'tenant',
          tenantId: normalizedTenantId,
          branchId: normalizedBranchId,
          source: input.source,
          selection,
        },
      },
      () => settleLazyResultWithinScope(callback()),
    );
  }

  /**
   * Executa trabalho deliberadamente cross-tenant/global.
   *
   * O par nome+dono precisa estar no allowlist compilado e a justificativa é
   * obrigatória. Cada entrada gera log estruturado e contador inspecionável;
   * portanto um job não consegue transformar "faltou contexto" em bypass
   * silencioso.
   */
  runWithSystemScope<T>(request: SystemScopeRequest, callback: () => T): T {
    assertSystemScopeRequest(request);
    auditSystemScope(request);
    return storage.run(
      {
        tenantId: null,
        branchId: null,
        source: null,
        isolationViolations: 0,
        scope: { kind: 'system', ...request },
      },
      () => settleLazyResultWithinScope(callback()),
    );
  }

  /** Vincula o tenant autenticado ao contexto aberto (JwtAuthGuard). */
  bindTenant(tenantId: string) {
    this.bindTenantScope({ tenantId, branchId: null, source: 'internal' });
  }

  bindAuthenticatedTenant(tenantId: string, branchId: string | null) {
    this.bindTenantScope({ tenantId, branchId, source: 'http-jwt' });
  }

  bindPublicStoreTenant(tenantId: string, branchId: string) {
    this.bindTenantScope({ tenantId, branchId, source: 'public-store' });
  }

  /**
   * Vincula o tenant DA CREDENCIAL autenticada da Partner API (nunca um valor
   * vindo do request). É o espelho de `bindAuthenticatedTenant` para a
   * superfície credenciada sem JWT: sem este bind, todo o pipeline da rota
   * (quota, guards de scope, handler) rodaria sem TenantScope e o guard de
   * isolamento — corretamente — derrubaria a requisição.
   */
  bindPartnerApiTenant(tenantId: string, branchId: string | null) {
    this.bindTenantScope({ tenantId, branchId, source: 'partner-api' });
  }

  /**
   * Vincula o tenant DA LINHA DO TOKEN do entregador (nunca um valor vindo da
   * URL). Espelho de `bindPartnerApiTenant` para o portal do motoboy: a
   * credencial e o token opaco no caminho, resolvido pelo `CourierLinkGuard`,
   * e a filial da corrida e a filial gravada na linha. A policy trata a fonte
   * como estrita, igual ao storefront, porque quem apresenta o token e um
   * visitante anonimo.
   */
  bindCourierRunTenant(tenantId: string, branchId: string) {
    this.bindTenantScope({ tenantId, branchId, source: 'courier-run' });
  }

  private bindTenantScope(input: {
    tenantId: string;
    branchId: string | null;
    source: TenantContextSource;
  }) {
    const store = storage.getStore();
    const normalizedTenantId = input.tenantId.trim();
    const normalizedBranchId = input.branchId?.trim() || null;
    if (!normalizedTenantId) throw new Error('TENANT_SCOPE_ID_REQUIRED');
    if (store) {
      const selection = this.policy.select({
        tenantId: normalizedTenantId,
        branchId: normalizedBranchId,
        source: input.source,
      });
      store.tenantId = normalizedTenantId;
      store.branchId = normalizedBranchId;
      store.source = input.source;
      store.scope = {
        kind: 'tenant',
        tenantId: normalizedTenantId,
        branchId: normalizedBranchId,
        source: input.source,
        selection,
      };
    }
  }

  /**
   * Converte a requisição autenticada em SystemScope de plataforma. Não existe
   * passe booleano: a elevação passa pelo mesmo allowlist e auditoria globais.
   *
   * O `reason` CARREGA A ROTA, e essa é a única diferença que importa aqui.
   * Até 30/08/2026 ele era a constante `'Executar rota administrativa
   * cross-tenant autenticada'` — a mesma frase, byte a byte, em toda elevação
   * que já aconteceu neste sistema. Um campo cujo valor não varia não é
   * declaração de finalidade; é decoração ocupando o lugar de uma. Quem lesse a
   * auditoria de escopo às três da manhã via a frase e continuava sem saber o
   * que tinha sido feito.
   *
   * CARDINALIDADE: ZERO A MAIS. `subject` já é `Controller.handler`, ou seja já
   * varia por rota — a série de auditoria (`name+owner+subject+reason`) tem
   * hoje uma entrada por handler de `/platform`, 38 no total. Trocar a
   * constante por `VERB /caminho` é uma bijeção com o `subject`: o texto passa
   * a dizer o que a rota faz sem criar uma única série nova, bem longe do teto
   * de {@link MAX_SYSTEM_SCOPE_AUDIT_SERIES} que estoura com exceção.
   *
   * É por isso que `route` tem que ser o MOLDE e nunca a URL: um id concreto
   * criaria uma série por cliente, e a plataforma inteira passaria a responder
   * `SYSTEM_SCOPE_AUDIT_CARDINALITY_EXCEEDED` depois de 128 acessos. A trava
   * está em {@link assertRouteTemplate}, não na boa vontade do chamador.
   */
  elevateToPlatform(elevation: { subject: string; route: string }) {
    const store = storage.getStore();
    if (!store) throw new Error('SYSTEM_SCOPE_CONTEXT_REQUIRED');
    const route = assertRouteTemplate(elevation.route);
    const request: SystemScopeRequest = {
      name: 'platform-administration',
      owner: 'SuperAdminGuard.canActivate',
      reason: `Rota administrativa cross-tenant: ${route}`,
      subject: elevation.subject,
    };
    assertSystemScopeRequest(request);
    auditSystemScope(request);
    store.tenantId = null;
    store.branchId = null;
    store.source = null;
    store.scope = { kind: 'system', ...request };
  }

  /** A policy server-authoritative é a única fonte da ação observe/enforce. */
  shouldEnforce(): boolean {
    const scope = storage.getStore()?.scope;
    return scope?.kind === 'tenant' && scope.selection.action === 'enforce';
  }

  guardDescriptor() {
    return this.policy.descriptor();
  }

  canaryScopesForStartupValidation() {
    return this.policy.canaryScopesForStartupValidation();
  }

  /**
   * Registra uma violação na requisição corrente. Chamado pelo guard do Prisma
   * em QUALQUER modo — inclusive `log`, porque contar não é bloquear.
   */
  recordIsolationViolation() {
    const store = storage.getStore();
    if (store) store.isolationViolations += 1;
  }

  /** Violações desta requisição. Zero quando não há contexto aberto. */
  isolationViolations() {
    return storage.getStore()?.isolationViolations ?? 0;
  }

  current(): TenantContext | undefined {
    return storage.getStore();
  }
}
