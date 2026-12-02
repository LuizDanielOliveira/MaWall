import {
  BadRequestException,
  ConflictException,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import {
  registerPartnerStoreReader,
  unregisterPartnerStoreReader,
  type PartnerStoreReader,
  type PartnerStoreReading,
  type PartnerStoreState,
  type PartnerStoreWatchScope,
} from '../operational-alerts/partner-store-watch';
import { AdapterRegistryService } from './adapter-registry.service';
import {
  IntegrationAdapterError,
  type AdapterContext,
} from './contracts/integration-adapter';
import { IntegrationConnectionsService } from './integration-connections.service';
import { IntegrationKillSwitchService } from './integration-kill-switch.service';
import {
  merchantDetailExtras,
  merchantSalesChannels,
} from './merchant-profile-values';

/**
 * Contrato do item (1) da onda 2 iFood, pinado entre os agentes: os metodos
 * novos vivem em adapters/ifood.adapter.ts (outro agente e o dono do arquivo).
 * Duck-typing tipado local ate o tipo IntegrationAdapter ganhar as
 * assinaturas — metodo ausente degrada para "indisponivel", nunca quebra a
 * rota:
 * - fetchMerchantStatus(context) -> [{operation, salesChannel?, state,
 *   validations:[{id, state, message?}]}]
 * - listInterruptions(context) -> [{id, description, start, end}]
 * - createInterruption(context, {description, start, end}) -> {id} | erro
 *   tipado IFOOD_INTERRUPTION_OVERLAP no 409
 * - deleteInterruption(context, id) -> void (204)
 * - fetchOpeningHours(context) -> {storeId?, shifts:[{dayOfWeek, start,
 *   duration}]}
 * - putOpeningHours(context, {storeId, shifts}) -> void (201)
 * - listMerchants(context, {page, size}) -> [{id, name?, corporateName?}]
 *   (checklist Merchant item 1; shape da doc, NAO confirmado por sonda)
 * - fetchMerchantDetails(context) -> {id, name?, corporateName?,
 *   operations:[{name, salesChannels[]}], address?} | erro tipado
 *   IFOOD_MERCHANT_NOT_FOUND no 404
 */
type IfoodMerchantCapable = {
  listMerchants?: (
    context: AdapterContext,
    options: { page?: number; size?: number },
  ) => Promise<
    Array<{ id: string; name?: string | null; corporateName?: string | null }>
  >;
  fetchMerchantDetails?: (context: AdapterContext) => Promise<{
    id: string;
    name?: string | null;
    corporateName?: string | null;
    description?: string | null;
    type?: string | null;
    status?: string | null;
    operations?: Array<{ name: string; salesChannels?: string[] }>;
    address?: Record<string, unknown> | null;
  }>;
  fetchMerchantStatus?: (context: AdapterContext) => Promise<
    Array<{
      operation: string;
      salesChannel?: string;
      state: string;
      /**
       * "A loja aceita pedido AGORA?" — criterio literal do checklist
       * Merchant (29/08/2026). `null`/ausente = o parceiro nao informou.
       */
      available?: boolean | null;
      validations: Array<{ id: string; state: string; message?: string }>;
    }>
  >;
  listInterruptions?: (context: AdapterContext) => Promise<
    Array<{
      id: string;
      description: string | null;
      start: string | null;
      end: string | null;
    }>
  >;
  createInterruption?: (
    context: AdapterContext,
    input: { description: string; start: string; end: string },
  ) => Promise<{ id: string }>;
  /**
   * `{removed:false}` = o parceiro respondeu 404 (a pausa nao existia mais).
   * `void` e tolerado para adapter antigo, e vale como "removi" — mas o
   * adapter do iFood distingue, e e essa distincao que impede a auditoria de
   * afirmar uma reabertura que nunca aconteceu.
   */
  deleteInterruption?: (
    context: AdapterContext,
    id: string,
  ) => Promise<void | { removed?: boolean }>;
  /**
   * Pedidos de cancelamento/reembolso do CLIENTE chegam para a loja decidir
   * (ligado) ou ficam com o atendimento do parceiro (desligado). 99Food.
   */
  /** Link para a loja autorizar o aplicativo no parceiro (99Food). */
  authorizationUrl?: (context: AdapterContext) => Promise<{ url: string }>;
  setCustomerRequests?: (
    context: AdapterContext,
    input: { cancel: boolean; refund: boolean },
  ) => Promise<void>;
  fetchOpeningHours?: (context: AdapterContext) => Promise<{
    storeId?: string;
    shifts: Array<{ dayOfWeek: string; start: string; duration: number }>;
  }>;
  putOpeningHours?: (
    context: AdapterContext,
    input: {
      storeId?: string;
      shifts: Array<{ dayOfWeek: string; start: string; duration: number }>;
    },
  ) => Promise<void>;
};

/**
 * Erro do parceiro NUNCA vira 500 cru: a leitura degrada para este shape
 * tipado e a tela mostra "indisponivel agora" com o motivo.
 */
export type MerchantUnavailable = { unavailable: true; reason: string };

export interface MerchantOperationValidation {
  id: string;
  state: string;
  message: string | null;
}

export interface MerchantOperationState {
  operation: string;
  salesChannel: string | null;
  state: string;
  /**
   * A loja esta ACEITANDO PEDIDO agora, nesta operacao (29/08/2026).
   *
   * Criterio literal do checklist Merchant do iFood: "GET
   * /merchants/{merchantId}/status com loja ABERTA -> state OK ou WARNING com
   * `available: true`"; "com loja FECHADA -> state CLOSED com
   * `available: false`". E o `state` responde POR QUE (as validations
   * explicam), enquanto o `available` responde SE — sao perguntas diferentes,
   * e o parceiro ja mandou as duas desde sempre.
   *
   * TRES estados, nao dois: `null` e "o parceiro nao informou" e NUNCA vira
   * `false`. Colapsar ausencia em `false` anunciaria uma loja fechada que
   * ninguem fechou — a mesma lei que ja governa `start`/`end` da pausa aqui.
   */
  available: boolean | null;
  validations: MerchantOperationValidation[];
  /**
   * `reopenable:false` = fechamento por PENALIDADE automatica — nao reabre
   * via API e o aviso do painel depende deste campo. O shape exato e do
   * parceiro (a sonda viu objeto {reopenable, identifier, type}); passa
   * integro quando presente.
   */
  reopenable?: unknown;
}

/**
 * SUCESSO e a lista crua; INDISPONIVEL e o objeto tipado.
 *
 * A tela discrimina por `Array.isArray` (guard `merchantUnavailableReason` em
 * IntegrationCenter) — envelopar a lista em `{unavailable:false, operations}`
 * faria o painel cair no `.map` de um objeto e quebrar a aba inteira da
 * conexao. O shape aqui e o dos tipos `MerchantStatus[] | MerchantUnavailable`
 * declarados em apps/web/src/lib/api.ts: os dois lados sao um contrato so.
 */
export type MerchantStatusResult =
  MerchantOperationState[] | MerchantUnavailable;

export interface MerchantInterruption {
  id: string;
  description: string;
  /**
   * ISO-8601 do parceiro — ou `null` quando ele omite o campo. NUNCA string
   * vazia: `new Date('')` e Invalid Date, e a tela formata este valor com
   * `Intl.DateTimeFormat`, que LANCA em data invalida e derrubaria o painel
   * inteiro no meio do render.
   */
  start: string | null;
  end: string | null;
  /**
   * `false` = pausa aplicada PELO parceiro (penalidade automatica): nao reabre
   * via API, so expira — e o painel esconde o botao "Reabrir agora" em vez de
   * oferecer um clique que sempre falha. Ausente = pausa nossa, reabre com o
   * DELETE.
   */
  reopenable?: boolean;
}

export type MerchantInterruptionsResult =
  MerchantInterruption[] | MerchantUnavailable;

// `type` e nao `interface` de proposito: interface nao ganha index signature
// implicita, e sem ela o turno nao entra no Json da auditoria (o `before`/
// `after` do PUT de horarios) — o compilador recusa em silencio semantico.
export type OpeningHoursShiftInput = {
  dayOfWeek: string;
  start: string;
  duration: number;
};

export type MerchantOpeningHoursResult =
  | { storeId: string | null; shifts: OpeningHoursShiftInput[] }
  | MerchantUnavailable;

/** Item da lista de merchants que a credencial enxerga. */
export interface MerchantListing {
  id: string;
  name: string | null;
  corporateName: string | null;
}

export interface MerchantProfileOperation {
  name: string;
  salesChannels: string[];
  salesChannelAvailability?: Array<{ name: string; enabled: boolean | null }>;
}

export interface MerchantProfileAddress {
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
}

/** Cadastro do merchant no parceiro: so o que ele mandou, nada inventado. */
export interface MerchantProfileDetails {
  id: string;
  name: string | null;
  corporateName: string | null;
  description: string | null;
  type: string | null;
  status: string | null;
  averageTicketCents?: number;
  exclusive?: boolean;
  createdAt?: string;
  operations: MerchantProfileOperation[];
  address: MerchantProfileAddress | null;
}

/**
 * Cadastro no iFood (checklist Merchant, item 1): detalhe do merchant da
 * conexao + a lista (paginada) do que a credencial enxerga.
 *
 * As duas leituras sao INDEPENDENTES e a resposta diz qual falhou:
 * `merchant: null` + `merchantReason` quando so o detalhe falhou (a lista
 * ainda prova que a credencial autentica e enxerga lojas), e
 * `listedMerchantsReason` quando so a lista falhou. So quando AS DUAS falham
 * o resultado inteiro degrada para `{unavailable, reason}`.
 */
export interface MerchantProfile {
  merchant: MerchantProfileDetails | null;
  merchantReason: string | null;
  /** Itens da pagina solicitada, limitados pelo tamanho escolhido. */
  listedMerchants: MerchantListing[];
  listedMerchantsReason: string | null;
  listedPage: { page: number; size: number };
  fetchedAt: string;
}

export type MerchantProfileResult = MerchantProfile | MerchantUnavailable;

export const WEEK_DAYS = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
] as const;

/** "HH:MM:SS" estrito — e o formato que o PUT do parceiro exige. */
const SHIFT_START_RE = /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;

/** Pausa: minimo 1min, maximo 7 dias (10080min) — limites do parceiro. */
const INTERRUPTION_MIN_MINUTES = 1;
const INTERRUPTION_MAX_MINUTES = 10_080;

const STATUS_CACHE_TTL_MS = 30_000;

/**
 * Resultado NEGATIVO vive muito menos no cache que o positivo.
 *
 * Guardar "o iFood esta fora do ar" pelos mesmos 30s fazia o botao "Tentar
 * novamente" da tela mentir: depois de um blip de 2s no almoco, o dono clicava
 * tres vezes e recebia o mesmo erro instantaneo (a releitura nem saia da
 * nossa API) e concluia que a integracao tinha caido. 5s ainda absorve a
 * rajada do auto-refresh sem transformar a falha transitoria em meia hora de
 * panico.
 */
const STATUS_FAILURE_CACHE_TTL_MS = 5_000;
/**
 * Pausas: cache curto por processo, como o status. A central por loja le as
 * pausas de todas as lojas a cada minuto por aba aberta, e a lista do
 * parceiro e eventualmente consistente de qualquer jeito (~5-15 s). Criar ou
 * remover uma pausa limpa a entrada, como o status.
 */
const INTERRUPTIONS_CACHE_TTL_MS = 15_000;

/**
 * Piso entre duas leituras FORCADAS (`refresh`) da mesma conexao. O forcado
 * existe para o clique humano e para o instante seguinte a uma escrita —
 * inclusive quando o GET cai em OUTRA replica, cujo cache em memoria nunca
 * soube da pausa que acabou de ser criada aqui. O piso e o que impede o
 * clique nervoso de virar martelo no rate limit do parceiro.
 *
 * 30 s, e nao 5 s (auditoria A-15, 22/08/2026): o proprio parceiro so
 * reavalia o status numa janela de 30 s, e o painel com auto-refresh em
 * varias abas virava 12 leituras/min por loja sem nenhuma informacao nova.
 * O instante seguinte a PAUSAR/REABRIR nao paga o piso: a escrita apaga a
 * entrada do cache nesta replica (`statusCache.delete`), e sem entrada a
 * forcada passa direto — so o clique repetido sem escrita espera. Publico
 * para o spec ler em vez de copiar o numero.
 */
export const STATUS_REFRESH_MIN_INTERVAL_MS = 30_000;

/**
 * Cadastro (nome, razao social, operacoes, endereco) muda por semanas, nao
 * por segundos: 60s de cache positivo e o dobro do status. A falha segue o
 * TTL curto do status, pelo mesmo motivo de la — o "Atualizar" tem que
 * chegar ao parceiro quando o blip passa.
 */
const PROFILE_CACHE_TTL_MS = 60_000;
/**
 * Paginacao da lista de merchants (checklist Merchant, 29/08/2026).
 *
 * O criterio e literal: "GET /merchants?page=1&size=10 -> maximo 10 lojas".
 * O padrao continua sendo pagina 1 com ate 50 — o que a tela sempre mostrou —
 * e o TETO existe do nosso lado tambem: `GET /merchants` e o endpoint mais
 * apertado do parceiro (100 req/min) e um `?size=5000` vindo da URL nao pode
 * virar carga nossa contra ele. Parceiro que ignora o `size` tambem e cortado
 * aqui: a tela escreve "ate N por pagina" ao lado da lista, e devolver N+1
 * transformaria o proprio rotulo em mentira.
 */
const MERCHANT_LIST_PAGE = 1;
const MERCHANT_LIST_SIZE = 50;
export const MERCHANT_LIST_MAX_SIZE = 50;

/**
 * Quanto o VIGIA do motor de alertas espera antes de voltar ao parceiro
 * depois de uma falha PASSAGEIRA (timeout, 5xx, 429, limite do transporte):
 * 5 min, depois 15, depois 60 a cada nova falha seguida (teto), e zera no
 * primeiro sucesso (app do dono, S2; escada desde 21/11/2026).
 *
 * POR QUE: a politica de uso indevido do iFood mede TAXA de erro por endpoint
 * em 24 h — 1% em `/merchants/{id}/status`, 2% em `/interruptions` — e pune o
 * APLICATIVO inteiro, somando as lojas que usam o mesmo Client ID
 * (`ifood-misuse-metrics.ts`). Taxa e erros sobre respostas: o vigia nao
 * consegue "diluir" o proprio erro, so pode deixar de produzi-lo. O piso fixo
 * de 5 min de antes dava ate 288 respostas de erro por dia numa loja que nunca
 * ia responder. A falha de AUTORIZACAO ou de suporte espera muito mais, ver
 * `PARTNER_STORE_WATCH_BLOCKED_BACKOFF_MS`.
 *
 * A CONTA, por loja e por dia, no pior caso (a loja aberta 24 h pela filial,
 * o parceiro fora o dia inteiro): tentativas aos 0, 5, 20 e 80 min e dai de
 * hora em hora = 26 respostas de erro de status por dia (as pausas nem sao
 * lidas quando o status falha). Numa loja de 12 h, 14. Com o parceiro
 * respondendo, a mesma loja faz ~140 leituras de status com sucesso em 12 h
 * (uma a cada 5 min), entao um apagao de 1 h custa ~3 erros contra ~140
 * acertos (2%) so nela — e um apagao assim e do parceiro, nao nosso, e bate em
 * todos os integradores. O que o piso garante e que o vigia nunca transforma
 * uma falha que dura em uma taxa que cresce com o tempo. So o vigia respeita o
 * piso: o painel continua lendo como sempre leu.
 */
export const PARTNER_STORE_WATCH_FAILURE_BACKOFF_MS = 5 * 60_000;

/** A escada da falha passageira: 5, 15 e 60 min (teto). */
export const PARTNER_STORE_WATCH_FAILURE_BACKOFF_STEPS_MS: readonly number[] = [
  PARTNER_STORE_WATCH_FAILURE_BACKOFF_MS,
  15 * 60_000,
  60 * 60_000,
];

/**
 * Quanto o VIGIA espera quando a falha e de AUTORIZACAO ou de SUPORTE: 401,
 * 403 (o modulo Merchant nao liberado para o aplicativo, a credencial
 * recusada), a recusa 4xx do status ou das pausas no iFood, a politica de
 * producao nossa, ou o adapter sem a funcao (`ADAPTER_UNSUPPORTED`) — ver
 * `watchFailureKind` (21/11/2026).
 *
 * Seis horas porque nada disso se resolve sozinho em minutos: depende de
 * alguem liberar o modulo ou trocar a credencial. A CONTA no pior caso: 4
 * respostas de erro por dia por loja (24 h aberta), 2 numa loja de 12 h —
 * contra as 288 do piso fixo de 5 min, que na loja com 403 eram 100% de erro
 * o dia inteiro. Abaixo do corte por que: a taxa do iFood e da APLICACAO, e
 * uma loja sa da mesma aplicacao soma ~140 leituras de status com sucesso em
 * 12 h; 2 erros contra 140 acertos e 1,4% com UMA loja sa e uma doente, e cai
 * abaixo de 1% a partir de duas sas por doente (e o painel aberto so soma
 * acertos). Se TODAS as lojas da aplicacao estao com 403, a taxa e 100% por
 * definicao, mas o volume vindo do vigia para em 2 a 4 por loja por dia — o
 * que o nosso espelho (`minRequestsForErrorRate` de 20) nem avalia com ate 4
 * lojas abertas 24 h, ou 9 de 12 h. O minimo de chamadas que o proprio iFood
 * exige para medir nao esta documentado neste repositorio.
 */
export const PARTNER_STORE_WATCH_BLOCKED_BACKOFF_MS = 6 * 60 * 60_000;

/**
 * Idade maxima de uma leitura que o VIGIA aceita sem voltar ao parceiro
 * (app do dono, S2, 20/11/2026; corrigido em 21/11/2026).
 *
 * O motor roda a cada 60 s: ler a cada ciclo seria uma chamada de status e
 * uma de pausas por minuto por loja, o horario inteiro, so para confirmar
 * "aberta". O vigia usa qualquer leitura de ate 5 min que esteja no cache DO
 * MESMO PROCESSO e so chama quando nao ha nenhuma tao nova: no maximo uma
 * leitura de status e uma de pausas a cada 5 min por loja, e so dentro do
 * horario da filial (o motor nem pergunta pelas outras). O preco e descobrir a
 * loja fechada em ate ~5 min, mais a leitura que confirma.
 *
 * O cache e um `Map` em memoria POR PROCESSO. Em producao o motor roda no
 * WORKER e o painel le pela API: o vigia nunca aproveita a leitura do painel,
 * e pausar ou reabrir pela tela renova o cache da API, nao o do worker. Depois
 * de reabrir pela tela, o aviso pode seguir aberto ate a proxima leitura do
 * worker (ate 5 min). Dividir o cache entre processos nao foi feito.
 */
export const PARTNER_STORE_WATCH_MAX_AGE_MS = 5 * 60_000;

/**
 * Idade maxima da leitura para a loja EM SUSPEITA (a ultima leitura disse nao
 * aberta e o aviso ainda nao abriu): 45 s, menos que o ciclo de ~60 s do
 * motor, entao o ciclo seguinte volta ao parceiro e traz a SEGUNDA leitura que
 * o motor exige para abrir o aviso, em vez de esperar 5 min por ela. Mais que
 * os TTLs do painel (30 s do status, 15 s das pausas), entao nunca reaproveita
 * a mesma resposta. Custa uma leitura de cada a mais por suspeita, e o piso de
 * falha continua valendo.
 */
export const PARTNER_STORE_WATCH_RECHECK_MAX_AGE_MS = 45_000;

/**
 * O identificador da validacao de HORARIO DE FUNCIONAMENTO no status da loja
 * no iFood. A evidencia no repositorio: o comentario da sonda do modulo
 * Merchant em `adapters/ifood.adapter.ts` ("validations explicaveis
 * (is-connected, opening-hours...)"), o teste do shape real do parceiro em
 * `adapters/ifood.adapter.spec.ts` e o mapa de traducao da tela
 * (`MERCHANT_VALIDATION_KEYS` em IntegrationManagementCenter). O valor de
 * `state` dela com a loja fora do horario nao foi visto em sonda: qualquer
 * estado que nao seja OK conta como reprovada.
 */
const PARTNER_OPENING_HOURS_VALIDATION_ID = 'opening-hours';

/**
 * As descricoes-base das pausas que o MaWall cria no parceiro, copiadas de
 * `public-store/storefront-brands.service.ts` (`BRAND_PAUSE_INTERRUPTION_DESCRIPTION`
 * e `BRAND_OFF_INTERRUPTION_DESCRIPTION`) e de `OWNER_PAUSE_DESCRIPTION` no app
 * do dono. COPIADAS, e nao importadas: aquele servico importa este, e o import
 * de volta deixaria um dos dois sem a classe na hora de montar a injecao. O
 * spec do vigia confere que as copias continuam iguais as originais.
 */
export const MAWALL_PAUSE_DESCRIPTIONS: readonly string[] = [
  'Pausa pelo MaWall',
  'Marca desligada no MaWall',
];

/** As acoes de auditoria de pausa por conexao (Integracoes e app do dono). */
const INTERRUPTION_AUDIT_PREFIX = 'channel_merchant.interruption_';
const INTERRUPTION_CREATED_ACTION = 'channel_merchant.interruption_created';
/** Quantas linhas de pausa da conexao o vigia le para reconhecer a sua. */
const INTERRUPTION_AUDIT_WINDOW = 20;

/**
 * Gestao da LOJA no parceiro (onda 2): status por operacao, pausas
 * (interruptions) e horarios de funcionamento, por conexao.
 *
 * Regras que definem o servico:
 * - leitura degrada para {unavailable:true, reason} tipado — o dono abre o
 *   painel com o iFood fora do ar e ve "indisponivel agora", nunca um 500;
 * - status tem cache de 30s por conexao (o proprio parceiro poe a validacao
 *   is-connected numa janela de 30s; refetch mais rapido so gasta rate
 *   limit). Horarios e pausas NUNCA sao cacheados — sao o objeto da edicao;
 * - escrita nunca e cacheada, invalida o cache de status (pausar muda o
 *   estado da loja) e SEMPRE audita;
 * - o PUT de horarios valida a semana INTEIRA antes de tocar o parceiro:
 *   ele substitui TUDO e dia omitido = loja fechada naquele dia.
 */
@Injectable()
export class ChannelMerchantService implements OnModuleInit, OnModuleDestroy {
  constructor(
    private readonly connections: IntegrationConnectionsService,
    private readonly registry: AdapterRegistryService,
    private readonly audit: AuditLogService,
    // Kill switch do kernel (INT-KERNEL-001): TODA escrita no parceiro passa
    // por ele antes de sair. As leituras nao — painel aberto durante um pause
    // continua mostrando o estado da loja, so nao consegue muda-lo.
    private readonly killSwitch: IntegrationKillSwitchService,
  ) {}

  private readonly interruptionsCache = new Map<
    string,
    {
      expiresAt: number;
      /** Quando a resposta saiu do parceiro (o vigia mede a idade por aqui). */
      fetchedAt: number;
      /** Que tipo de falha foi, para o piso do vigia; `null` no sucesso. */
      failure: WatchFailureKind | null;
      value: MerchantInterruptionsResult;
    }
  >();
  private readonly statusCache = new Map<
    string,
    {
      expiresAt: number;
      /** Quando a ULTIMA leitura forcada foi ao parceiro (0 = nenhuma). */
      forcedAt: number;
      /** Quando a resposta saiu do parceiro (o vigia mede a idade por aqui). */
      fetchedAt: number;
      /** Que tipo de falha foi, para o piso do vigia; `null` no sucesso. */
      failure: WatchFailureKind | null;
      value: MerchantStatusResult;
    }
  >();

  /**
   * `tenant:conexao` -> ate quando o vigia NAO volta ao parceiro, e quantas
   * falhas passageiras seguidas levaram ate ali (o degrau da escada).
   */
  private readonly watchBackoff = new Map<
    string,
    { until: number; transientFailures: number }
  >();

  /**
   * O leitor que o motor de alertas consulta (`partner-store-watch.ts`). Uma
   * referencia estavel, para o desligar tirar exatamente o que registrou.
   */
  private readonly partnerStoreReader: PartnerStoreReader = (scope) =>
    this.readPartnerStores(scope);

  /**
   * Registra o leitor do vigia no PROCESSO. Este servico e montado onde quer
   * que `IntegrationsModule` esteja — a API e o worker, que sobe o
   * `AppModule` inteiro (`worker-bootstrap.ts`) e e quem roda o motor em
   * producao (job `operational-alerts.scan`).
   */
  onModuleInit() {
    registerPartnerStoreReader(this.partnerStoreReader);
  }

  onModuleDestroy() {
    unregisterPartnerStoreReader(this.partnerStoreReader);
  }

  /**
   * Pausar ou reabrir uma loja por OUTRO caminho (a pausa por marca, que fala
   * com o adapter direto) muda o estado dela no parceiro: o proximo GET de
   * status ou de pausas tem que ver o estado novo, nao os 15-30 s de cache.
   */
  forget(tenantId: string, connectionId: string) {
    this.statusCache.delete(`${tenantId}:${connectionId}`);
    this.interruptionsCache.delete(`${tenantId}:${connectionId}`);
  }

  /** Mesmo desenho do cache de status, chave `tenant:conexao`. */
  private readonly profileCache = new Map<
    string,
    { expiresAt: number; forcedAt: number; value: MerchantProfileResult }
  >();

  /**
   * Cadastro do merchant no parceiro (checklist Merchant, item 1): detalhe
   * da loja vinculada + lista do que a credencial enxerga.
   *
   * Leitura pura — sem auditoria. Cache de 60s por `tenant:conexao` com o
   * mesmo `refresh` forcado (e o mesmo piso de 30s) do status: o botao
   * "Atualizar" da tela atravessa o cache desta replica sem virar martelo no
   * parceiro. A conexao e escopada por tenant E filial (`findScoped`), como
   * todo o resto deste servico — o cache nunca mistura lojas.
   */
  async merchantProfile(
    user: JwtPayload,
    publicId: string,
    options: { refresh?: boolean; page?: number; size?: number } = {},
  ): Promise<MerchantProfileResult> {
    const { connection, partner } = await this.partner(user, publicId);
    const page = clampListParam(
      options.page,
      MERCHANT_LIST_PAGE,
      Number.MAX_SAFE_INTEGER,
    );
    const size = clampListParam(
      options.size,
      MERCHANT_LIST_SIZE,
      MERCHANT_LIST_MAX_SIZE,
    );
    // Pagina/tamanho entram na CHAVE do cache: sem isso, pedir `size=10`
    // logo depois de `size=50` devolveria a resposta guardada, e a tela
    // afirmaria um teto que ninguem aplicou (o criterio do iFood reprova
    // exatamente essa demonstracao).
    const cacheKey = `${user.tenantId}:${connection.id}:${page}:${size}`;
    const cached = this.profileCache.get(cacheKey);
    const now = Date.now();
    const forced =
      options.refresh === true &&
      (!cached || now - cached.forcedAt >= STATUS_REFRESH_MIN_INTERVAL_MS);
    if (!forced && cached && cached.expiresAt > now) return cached.value;

    const value = await this.readProfile(partner, { page, size });
    const fetchedAt = Date.now();
    // "Positivo" = o detalhe veio. Lista falhando com detalhe em maos ainda e
    // um cadastro legivel; detalhe ausente fica com o TTL curto da falha, para
    // o "Atualizar" chegar ao parceiro quando o blip passar.
    const positive = !isUnavailable(value) && value.merchant !== null;
    this.profileCache.set(cacheKey, {
      forcedAt: forced ? fetchedAt : (cached?.forcedAt ?? 0),
      expiresAt:
        fetchedAt +
        (positive ? PROFILE_CACHE_TTL_MS : STATUS_FAILURE_CACHE_TTL_MS),
      value,
    });
    return value;
  }

  /**
   * As duas leituras saem em paralelo e cada uma falha SOZINHA: a lista que
   * responde prova que a credencial autentica mesmo quando o merchantId da
   * conexao esta errado (404 no detalhe) — e essa e exatamente a pista que o
   * dono precisa para corrigir o cadastro.
   */
  private async readProfile(
    partner: { adapter: IfoodMerchantCapable; context: AdapterContext } | null,
    pageRequest: { page: number; size: number },
  ): Promise<MerchantProfileResult> {
    if (!partner) {
      return { unavailable: true, reason: 'ADAPTER_UNSUPPORTED' };
    }
    const { adapter, context } = partner;
    const fetchMerchantDetails = adapter.fetchMerchantDetails;
    if (typeof fetchMerchantDetails !== 'function') {
      return { unavailable: true, reason: 'ADAPTER_UNSUPPORTED' };
    }
    const [details, listing] = await Promise.allSettled([
      fetchMerchantDetails.call(adapter, context),
      typeof adapter.listMerchants === 'function'
        ? adapter.listMerchants(context, {
            page: pageRequest.page,
            size: pageRequest.size,
          })
        : Promise.reject(
            Object.assign(new Error('listMerchants ausente'), {
              code: 'ADAPTER_UNSUPPORTED',
            }),
          ),
    ]);
    if (details.status === 'rejected' && listing.status === 'rejected') {
      return { unavailable: true, reason: reasonOf(details.reason) };
    }
    return {
      merchant:
        details.status === 'fulfilled'
          ? normalizeMerchantDetails(details.value)
          : null,
      merchantReason:
        details.status === 'rejected' ? reasonOf(details.reason) : null,
      listedMerchants:
        listing.status === 'fulfilled'
          ? normalizeMerchantListing(listing.value, pageRequest.size)
          : [],
      listedMerchantsReason:
        listing.status === 'rejected' ? reasonOf(listing.reason) : null,
      listedPage: { page: pageRequest.page, size: pageRequest.size },
      fetchedAt: new Date().toISOString(),
    };
  }

  /**
   * Estado da loja por operacao.
   *
   * `refresh` e a leitura FORCADA: atravessa o cache desta replica (respeitado
   * o piso de 5s) porque o cache e do PROCESSO — depois de pausar a loja, o
   * GET seguinte pode cair em outra instancia da API que ainda tem "loja
   * aberta" guardado de 20s atras. Sem esta porta, a unica saida do operador
   * era esperar 30s vendo a tela afirmar o contrario do que ele acabou de
   * fazer.
   */
  async status(
    user: JwtPayload,
    publicId: string,
    options: { refresh?: boolean } = {},
  ): Promise<MerchantStatusResult> {
    const { connection, partner } = await this.partner(user, publicId);
    return this.cachedStatus(
      user.tenantId,
      connection.id,
      partner,
      options.refresh === true,
    );
  }

  /**
   * O corpo do status, sem usuario: o GET do painel e o vigia do motor de
   * alertas passam pelo MESMO cache e pelo mesmo piso da leitura forcada.
   */
  private async cachedStatus(
    tenantId: string,
    connectionId: string,
    partner: MerchantPartner | null,
    refresh: boolean,
  ): Promise<MerchantStatusResult> {
    const cacheKey = `${tenantId}:${connectionId}`;
    const cached = this.statusCache.get(cacheKey);
    const now = Date.now();
    // O piso conta desde a ULTIMA FORCADA, nao desde a ultima leitura: o
    // refetch que vem logo depois de pausar a loja acontece segundos apos o
    // GET periodico, e mede-lo contra ele devolveria justamente o "loja
    // aberta" que a pausa acabou de desmentir.
    const forced =
      refresh &&
      (!cached || now - cached.forcedAt >= STATUS_REFRESH_MIN_INTERVAL_MS);
    if (!forced && cached && cached.expiresAt > now) return cached.value;

    let value: MerchantStatusResult;
    let failure: WatchFailureKind | null = null;
    if (!partner || typeof partner.adapter.fetchMerchantStatus !== 'function') {
      value = { unavailable: true, reason: 'ADAPTER_UNSUPPORTED' };
      failure = 'BLOCKED';
    } else {
      try {
        const raw = await partner.adapter.fetchMerchantStatus(partner.context);
        value = normalizeOperations(raw);
      } catch (error) {
        value = { unavailable: true, reason: reasonOf(error) };
        failure = watchFailureKind(error);
      }
    }
    // O resultado NEGATIVO tambem entra no cache — um painel com auto-refresh
    // martelando um parceiro fora do ar so pioraria a volta dele — mas com
    // validade curta: falha transitoria nao pode sobreviver ao proprio blip.
    const fetchedAt = Date.now();
    this.statusCache.set(cacheKey, {
      forcedAt: forced ? fetchedAt : (cached?.forcedAt ?? 0),
      fetchedAt,
      failure,
      expiresAt:
        fetchedAt +
        (Array.isArray(value)
          ? STATUS_CACHE_TTL_MS
          : STATUS_FAILURE_CACHE_TTL_MS),
      value,
    });
    return value;
  }

  /**
   * Pausas que ainda VALEM (`end > agora`).
   *
   * A lista do parceiro NAO e "pausas ativas": a sonda mediu pausas
   * encerradas as 20:42 e 20:52 UTC ainda vindo na lista as 22:27 UTC, ~1h45
   * depois. Sem este filtro o painel afirmava "loja pausada", com botao
   * "Reabrir agora", enquanto a loja estava aberta e vendendo — e cada clique
   * no botao devolvia 404 (que o adapter trata como sucesso), entao a tela
   * dizia "Loja reaberta" e a linha continuava la para sempre.
   *
   * Pausa sem `end` legivel NAO e descartada: nao da para provar que expirou,
   * e sumir com uma pausa real esconderia a razao de a loja estar fechada.
   */
  async listInterruptions(
    user: JwtPayload,
    publicId: string,
  ): Promise<MerchantInterruptionsResult> {
    const { connection, partner } = await this.partner(user, publicId);
    return this.cachedInterruptions(user.tenantId, connection.id, partner);
  }

  /** O corpo das pausas, sem usuario: painel e vigia dividem o cache. */
  private async cachedInterruptions(
    tenantId: string,
    connectionId: string,
    partner: MerchantPartner | null,
  ): Promise<MerchantInterruptionsResult> {
    const cacheKey = `${tenantId}:${connectionId}`;
    const cached = this.interruptionsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    if (!partner || typeof partner.adapter.listInterruptions !== 'function') {
      return { unavailable: true, reason: 'ADAPTER_UNSUPPORTED' };
    }
    let value: MerchantInterruptionsResult;
    let failure: WatchFailureKind | null = null;
    try {
      const raw = await partner.adapter.listInterruptions(partner.context);
      value = normalizeInterruptions(raw, Date.now());
    } catch (error) {
      value = { unavailable: true, reason: reasonOf(error) };
      failure = watchFailureKind(error);
    }
    this.interruptionsCache.set(cacheKey, {
      fetchedAt: Date.now(),
      failure,
      expiresAt:
        Date.now() +
        (Array.isArray(value)
          ? INTERRUPTIONS_CACHE_TTL_MS
          : STATUS_FAILURE_CACHE_TTL_MS),
      value,
    });
    return value;
  }

  /**
   * Pausa a loja AGORA por N minutos: o servidor monta start/end — a UI manda
   * so duracao + motivo, e nao existe pausa agendada para o futuro por aqui
   * (o iFood conta a partir do start; relogio do navegador errado criaria
   * pausa no passado ou sobreposta).
   */
  async createInterruption(
    user: JwtPayload,
    publicId: string,
    input: { description: string; minutes: number },
  ): Promise<{ id: string | null }> {
    const description = String(input.description ?? '').trim();
    if (description.length < 3 || description.length > 255) {
      throw new BadRequestException({
        code: 'CHANNEL_MERCHANT_PAUSE_REASON_INVALID',
        message: 'Informe o motivo da pausa entre 3 e 255 caracteres.',
      });
    }
    const minutes = input.minutes;
    if (
      !Number.isSafeInteger(minutes) ||
      minutes < INTERRUPTION_MIN_MINUTES ||
      minutes > INTERRUPTION_MAX_MINUTES
    ) {
      throw new BadRequestException({
        code: 'CHANNEL_MERCHANT_PAUSE_DURATION_INVALID',
        message:
          'A duracao da pausa precisa ser um numero inteiro de minutos entre 1 e 10080 (7 dias).',
      });
    }

    const { branchId, connection, partner } = await this.partner(
      user,
      publicId,
    );
    if (!partner || typeof partner.adapter.createInterruption !== 'function') {
      throw merchantUnavailableError();
    }
    // Pausar a loja e um COMANDO no provedor: conexao pausada/desconectada ou
    // matriz em modo espelho recusam com 409 explicando o motivo — nunca um
    // sucesso de mentira que o parceiro jamais viu.
    await this.killSwitch.assert(
      { tenantId: user.tenantId, connectionId: connection.id },
      'COMMAND_PROVIDER',
    );
    const start = new Date();
    const end = new Date(start.getTime() + minutes * 60_000);
    let created: { id: string } | undefined;
    try {
      created = await partner.adapter.createInterruption(partner.context, {
        description,
        start: start.toISOString(),
        end: end.toISOString(),
      });
    } catch (error) {
      // PAUSAR E A UNICA ESCRITA NAO IDEMPOTENTE DESTA TELA, e por isso ela nao
      // pode cair no "tente novamente em instantes" generico.
      //
      // O parceiro absorve o REENVIO DE JANELA IDENTICA (201 com o mesmo id),
      // mas a janela nasce de `new Date()`: o segundo clique, alguns segundos
      // depois, manda uma janela DESLOCADA — que para o iFood e outra pausa. Ou
      // seja, no caso indeterminado a mensagem antiga convidava exatamente para
      // a pausa dupla. Aqui a duvida vira instrucao de CONFERIR, no mesmo
      // espirito do `RESPOSTA_NAO_CONFIRMADA` do pedido de entregador.
      throw pauseWriteError(error);
    }
    const id = typeof created?.id === 'string' ? created.id : null;

    // Pausar muda o estado da loja: o proximo GET de status tem que ver
    // CLOSED, nao os 30s de cache de quando ela estava aberta.
    this.statusCache.delete(`${user.tenantId}:${connection.id}`);
    this.interruptionsCache.delete(`${user.tenantId}:${connection.id}`);
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'channel_merchant.interruption_created',
      entity: 'IntegrationConnection',
      entityId: connection.id,
      after: {
        interruptionId: id,
        description,
        start: start.toISOString(),
        end: end.toISOString(),
        minutes,
      },
      metadata: { provider: connection.provider, publicId },
    });
    return { id };
  }

  /**
   * Link de autorizacao da loja no parceiro. Leitura: nao muda nada no
   * parceiro ate o dono da loja autorizar la.
   */
  async authorizationUrl(
    user: JwtPayload,
    publicId: string,
  ): Promise<{ url: string }> {
    const { partner } = await this.partner(user, publicId);
    if (!partner || typeof partner.adapter.authorizationUrl !== 'function') {
      throw merchantUnavailableError();
    }
    try {
      return await partner.adapter.authorizationUrl(partner.context);
    } catch (error) {
      throw new BadRequestException({
        code: reasonOf(error),
        message:
          error instanceof Error && error.message
            ? error.message.slice(0, 300)
            : 'O parceiro nao devolveu o link agora.',
      });
    }
  }

  /**
   * Liga/desliga o recebimento dos pedidos de cancelamento e reembolso do
   * cliente no parceiro. E comando no provedor: mesma trava da pausa.
   */
  async setCustomerRequests(
    user: JwtPayload,
    publicId: string,
    input: { cancel: boolean; refund: boolean },
  ): Promise<{ cancel: boolean; refund: boolean }> {
    const { branchId, connection, partner } = await this.partner(
      user,
      publicId,
    );
    if (!partner || typeof partner.adapter.setCustomerRequests !== 'function') {
      throw merchantUnavailableError();
    }
    await this.killSwitch.assert(
      { tenantId: user.tenantId, connectionId: connection.id },
      'COMMAND_PROVIDER',
    );
    const value = {
      cancel: input.cancel === true,
      refund: input.refund === true,
    };
    try {
      await partner.adapter.setCustomerRequests(partner.context, value);
    } catch (error) {
      throw new BadRequestException({
        code: 'CHANNEL_MERCHANT_CUSTOMER_REQUESTS_FAILED',
        message:
          'O parceiro nao confirmou a mudanca. Confira no portal antes de tentar de novo.',
        detail: reasonOf(error),
      });
    }
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'channel_merchant.customer_requests_set',
      entity: 'IntegrationConnection',
      entityId: connection.id,
      after: value,
      metadata: { provider: connection.provider, publicId },
    });
    return value;
  }

  /**
   * "Reabrir agora": remove a pausa no parceiro (204 reabre na hora).
   *
   * O 404 do parceiro (`InterruptionNotFound`) NAO e uma reabertura: a pausa
   * ja tinha expirado ou outro operador a removeu. O retorno diz qual dos
   * dois aconteceu e a auditoria registra o fato certo — antes disso, um
   * clique sem efeito nenhum virava "gerente reabriu a loja as 12:07" no
   * historico usado para reconstruir quem fechou a loja.
   */
  async deleteInterruption(
    user: JwtPayload,
    publicId: string,
    interruptionId: string,
  ): Promise<{ removed: boolean }> {
    const id = String(interruptionId ?? '').trim();
    if (!id || id.length > 191) {
      throw new BadRequestException({
        code: 'CHANNEL_MERCHANT_PAUSE_ID_INVALID',
        message: 'Identificador de pausa invalido.',
      });
    }
    const { branchId, connection, partner } = await this.partner(
      user,
      publicId,
    );
    if (!partner || typeof partner.adapter.deleteInterruption !== 'function') {
      throw merchantUnavailableError();
    }
    await this.killSwitch.assert(
      { tenantId: user.tenantId, connectionId: connection.id },
      'COMMAND_PROVIDER',
    );
    let outcome: void | { removed?: boolean };
    try {
      outcome = await partner.adapter.deleteInterruption(partner.context, id);
    } catch (error) {
      throw merchantWriteError(error);
    }
    // Adapter antigo (retorno `void`) continua valendo como "removi"; o do
    // iFood devolve `{removed:false}` quando o parceiro respondeu 404.
    const removed =
      outcome && typeof outcome === 'object' && 'removed' in outcome
        ? outcome.removed === true
        : true;
    this.statusCache.delete(`${user.tenantId}:${connection.id}`);
    this.interruptionsCache.delete(`${user.tenantId}:${connection.id}`);
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: removed
        ? 'channel_merchant.interruption_removed'
        : 'channel_merchant.interruption_absent',
      entity: 'IntegrationConnection',
      entityId: connection.id,
      after: { interruptionId: id, removed },
      metadata: { provider: connection.provider, publicId },
    });
    return { removed };
  }

  /** Horarios SEM cache: sao o objeto da edicao — a tela edita o que le. */
  async openingHours(
    user: JwtPayload,
    publicId: string,
  ): Promise<MerchantOpeningHoursResult> {
    const { partner } = await this.partner(user, publicId);
    if (!partner || typeof partner.adapter.fetchOpeningHours !== 'function') {
      return { unavailable: true, reason: 'ADAPTER_UNSUPPORTED' };
    }
    try {
      const raw = await partner.adapter.fetchOpeningHours(partner.context);
      return {
        storeId: typeof raw?.storeId === 'string' ? raw.storeId : null,
        shifts: normalizeShifts(raw?.shifts),
      };
    } catch (error) {
      return { unavailable: true, reason: reasonOf(error) };
    }
  }

  /**
   * Substitui os horarios da SEMANA INTEIRA no parceiro.
   *
   * O PUT do iFood substitui TUDO e dia omitido = loja FECHADA naquele dia —
   * um PUT parcial fecharia a loja no resto da semana em silencio. Por isso a
   * validacao roda ANTES de tocar o parceiro (dias validos, "HH:MM:SS",
   * duracao 1..1440, turnos sem sobreposicao na semana ciclica) e a auditoria
   * grava o antes e o depois, incluindo quais dias ficaram fechados.
   *
   * `baseline` e o horario que a TELA leu antes de editar. Quando ele nao bate
   * com o que esta no parceiro agora, a gravacao e RECUSADA: uma aba aberta
   * desde de manha guarda um rascunho sem o domingo que o dono criou no Portal
   * do Parceiro as 14h, e salvar dali fecharia o domingo sem erro nenhum na
   * tela. Ausente = cliente antigo, comportamento de antes.
   */
  async saveOpeningHours(
    user: JwtPayload,
    publicId: string,
    input: {
      shifts: OpeningHoursShiftInput[];
      baseline?: OpeningHoursShiftInput[] | null;
    },
  ): Promise<{ saved: true }> {
    const shifts = assertWeekConsistent(input.shifts);
    if (shifts.length === 0) {
      // Semana sem NENHUM turno = loja fechada os sete dias. O parceiro
      // tambem recusa (IFOOD_OPENING_HOURS_EMPTY), mas de la a resposta seria
      // o generico "tente novamente em instantes" — que nunca funciona. Aqui
      // o dono ouve o que fazer: fechar AGORA e pausa, nao horario.
      throw new BadRequestException({
        code: 'CHANNEL_MERCHANT_HOURS_EMPTY',
        message:
          'Uma semana sem nenhum turno fecharia a loja nos sete dias; para fechar agora use "Pausar loja".',
      });
    }
    const { branchId, connection, partner } = await this.partner(
      user,
      publicId,
    );
    if (!partner || typeof partner.adapter.putOpeningHours !== 'function') {
      throw merchantUnavailableError();
    }
    await this.killSwitch.assert(
      { tenantId: user.tenantId, connectionId: connection.id },
      'COMMAND_PROVIDER',
    );

    // O storeId do body vem do proprio parceiro (GET devolve o storeId). A
    // leitura tambem vira o "antes" da auditoria; se ela falhar o PUT segue
    // sem storeId — o adapter sabe resolver pelo merchant da conexao.
    let before: { storeId?: string; shifts: OpeningHoursShiftInput[] } | null =
      null;
    if (typeof partner.adapter.fetchOpeningHours === 'function') {
      try {
        const current = await partner.adapter.fetchOpeningHours(
          partner.context,
        );
        before = {
          ...(typeof current?.storeId === 'string'
            ? { storeId: current.storeId }
            : {}),
          shifts: normalizeShifts(current?.shifts),
        };
      } catch {
        /* sem "antes" a escrita continua valida; a auditoria fica sem ele */
      }
    }

    // Compare-and-set: so recusa quando da para PROVAR que mudou (leitura do
    // parceiro em maos e digital diferente da que a tela editou).
    if (input.baseline && before) {
      const seen = openingHoursFingerprint(input.baseline);
      const current = openingHoursFingerprint(before.shifts);
      if (seen !== current) {
        throw new ConflictException({
          code: 'CHANNEL_MERCHANT_HOURS_STALE',
          message:
            'O horario mudou no iFood depois que esta tela o leu; recarregue os horarios antes de salvar (salvar agora fecharia os dias que voce nao esta vendo).',
        });
      }
    }

    try {
      await partner.adapter.putOpeningHours(partner.context, {
        ...(before?.storeId ? { storeId: before.storeId } : {}),
        shifts,
      });
    } catch (error) {
      throw merchantWriteError(error);
    }

    const closedDays = WEEK_DAYS.filter(
      (day) => !shifts.some((shift) => shift.dayOfWeek === day),
    );
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'channel_merchant.opening_hours_replaced',
      entity: 'IntegrationConnection',
      entityId: connection.id,
      before: before ? { shifts: before.shifts } : undefined,
      after: { shifts },
      // Dia sem turno = FECHADO no parceiro: a consequencia mais cara do PUT
      // fica nomeada na auditoria, nao implicita na ausencia.
      metadata: { provider: connection.provider, publicId, closedDays },
    });
    return { saved: true };
  }

  /**
   * Conexao escopada + adapter da versao dela como duck-type do contrato (1).
   * Registry sem a versao, config invalida ou policy quebrada degradam para
   * partner null — os GETs viram "indisponivel" e as escritas erro tipado.
   */
  private async partner(user: JwtPayload, publicId: string) {
    const branchId = requireBranch(user);
    return this.partnerScoped(user.tenantId, branchId, publicId);
  }

  /** O mesmo `partner`, com o escopo explicito: o vigia nao tem usuario. */
  private async partnerScoped(
    tenantId: string,
    branchId: string,
    publicId: string,
  ) {
    const connection = await this.connections.findScoped(
      tenantId,
      branchId,
      publicId,
    );
    this.connections.assertManagementScope(connection);
    try {
      const adapter = this.registry.get(
        connection.provider,
        connection.adapterVersion,
      ) as unknown as IfoodMerchantCapable;
      const partner: MerchantPartner = {
        adapter,
        context: this.connections.context(connection),
      };
      return { branchId, connection, partner };
    } catch {
      return { branchId, connection, partner: null };
    }
  }

  /**
   * O LEITOR DO VIGIA (app do dono, S2): o estado de cada loja pedida, sem
   * usuario, para o motor de alertas decidir "iFood da marca X fechou".
   *
   * Uma loja por vez (o parceiro limita por loja), pelo cache DESTE PROCESSO,
   * aceitando leitura de ate `PARTNER_STORE_WATCH_MAX_AGE_MS` (45 s para a loja
   * em suspeita, `PARTNER_STORE_WATCH_RECHECK_MAX_AGE_MS`). O cache e o mesmo
   * que o painel usa quando os dois estao no mesmo processo; em producao o
   * motor roda no worker e o painel na API, entao na pratica so a leitura do
   * proprio vigia e reaproveitada (ver `PARTNER_STORE_WATCH_MAX_AGE_MS`).
   *
   * Status e pausas sao lidos SEMPRE, os dois na mesma cadencia (21/11/2026):
   * o iFood foi observado mantendo `state=OK / "Loja aberta"` por 102 s com
   * uma pausa ativa (`fetchMerchantStatus` no adapter), entao o status sozinho
   * nunca veria a pausa feita no app do iFood — justamente o "esta em pausa"
   * que o dono pediu. O custo e uma leitura de pausas a cada 5 min por loja,
   * e so dentro do horario da filial: o motor nao pergunta pelas outras.
   *
   * Nada aqui lanca: erro de uma loja vira `UNKNOWN` na linha dela.
   */
  async readPartnerStores(
    scope: PartnerStoreWatchScope,
  ): Promise<PartnerStoreReading[]> {
    const recheck = new Set(scope.recheckPublicIds ?? []);
    const readings: PartnerStoreReading[] = [];
    for (const publicId of scope.publicIds) {
      readings.push(
        await this.readPartnerStore(
          scope.tenantId,
          scope.branchId,
          publicId,
          recheck.has(publicId),
        ),
      );
    }
    return readings;
  }

  private async readPartnerStore(
    tenantId: string,
    branchId: string,
    publicId: string,
    recheck: boolean,
  ): Promise<PartnerStoreReading> {
    const resolved = await this.partnerScoped(
      tenantId,
      branchId,
      publicId,
    ).catch((error: unknown) => watchErrorCode(error));
    if (typeof resolved === 'string') {
      // Conexao fora do escopo ou provider fora do release: nao sabemos.
      return watchReading(publicId, null, null, 'UNKNOWN', {
        reason: resolved,
      });
    }
    const { connection, partner } = resolved;
    const provider = connection.provider;
    const brandId = connection.brandId ?? null;
    const cacheKey = `${tenantId}:${connection.id}`;
    const nowMs = Date.now();
    const maxAgeMs = recheck
      ? PARTNER_STORE_WATCH_RECHECK_MAX_AGE_MS
      : PARTNER_STORE_WATCH_MAX_AGE_MS;
    // Leitura nova o bastante no cache deste processo vale sem chamar o
    // parceiro. Sem nenhuma, o vigia chama — a nao ser que esteja no piso
    // depois de uma falha dele.
    const fresh = <T extends { fetchedAt: number }>(entry: T | undefined) =>
      entry && nowMs - entry.fetchedAt < maxAgeMs ? entry : undefined;
    const inBackoff = () =>
      (this.watchBackoff.get(cacheKey)?.until ?? 0) > nowMs;
    const unknown = (reason: string) =>
      watchReading(publicId, provider, brandId, 'UNKNOWN', { reason });
    /** So conta para o piso a falha que ESTA leitura buscou no parceiro. */
    const ownFailure = (
      entry:
        { fetchedAt: number; failure: WatchFailureKind | null } | undefined,
    ) => {
      if (entry?.failure && entry.fetchedAt >= nowMs) {
        this.watchFailed(cacheKey, entry.failure, nowMs);
      }
    };

    let statusEntry = fresh(this.statusCache.get(cacheKey));
    if (!statusEntry) {
      if (inBackoff()) return unknown('WATCH_BACKOFF');
      // Passada a idade maxima, a entrada do cache ja venceu (TTL de 30 s,
      // menor que as duas idades): esta chamada vai ao parceiro.
      await this.cachedStatus(tenantId, connection.id, partner, false);
      statusEntry = this.statusCache.get(cacheKey);
      ownFailure(statusEntry);
    }
    if (!statusEntry) return unknown('PROVIDER_ERROR');
    const status = statusEntry.value;
    if (!Array.isArray(status)) return unknown(status.reason);

    let pausesEntry = fresh(this.interruptionsCache.get(cacheKey));
    if (!pausesEntry) {
      if (inBackoff()) return unknown('WATCH_BACKOFF');
      if (!partner || typeof partner.adapter.listInterruptions !== 'function') {
        // Sem pausas no adapter nao da para separar aberta de pausada: e
        // falha de suporte, com o piso longo.
        this.watchFailed(cacheKey, 'BLOCKED', nowMs);
        return unknown('ADAPTER_UNSUPPORTED');
      }
      await this.cachedInterruptions(tenantId, connection.id, partner);
      pausesEntry = this.interruptionsCache.get(cacheKey);
      ownFailure(pausesEntry);
    }
    if (!pausesEntry) return unknown('PROVIDER_ERROR');
    const interruptions = pausesEntry.value;
    if (!Array.isArray(interruptions)) return unknown(interruptions.reason);

    // As duas partes responderam: a escada de falha zera.
    this.watchBackoff.delete(cacheKey);
    // A leitura vale pela parte MAIS VELHA (o motor compara este instante com
    // a carencia de abertura e com a leitura anterior).
    const fetchedAt = Math.min(statusEntry.fetchedAt, pausesEntry.fetchedAt);
    // A lista reaproveitada pode ter ate 5 min: a pausa que acabou nesse
    // intervalo sai aqui, como sairia na normalizacao de uma leitura nova.
    const stillLive = interruptions.filter((pause) => {
      const endsAt = pause.end ? Date.parse(pause.end) : NaN;
      return !Number.isFinite(endsAt) || endsAt > nowMs;
    });
    const verdict = partnerStoreVerdict(status, stillLive, nowMs);
    if (verdict.state !== 'PAUSED') {
      return watchReading(publicId, provider, brandId, verdict.state, {
        reason: verdict.reason,
        fetchedAt,
        closedByPartnerHours:
          verdict.state === 'CLOSED' && closedOnlyByPartnerHours(status),
      });
    }
    return watchReading(publicId, provider, brandId, 'PAUSED', {
      reason: verdict.pause.description.trim() || null,
      pausedUntil: verdict.pause.end,
      fetchedAt,
      pausedByUs: await this.livePauseIsOurs(
        tenantId,
        branchId,
        connection.id,
        verdict.live,
      ),
    });
  }

  /**
   * Sobe o piso do vigia depois de uma falha que ELE buscou no parceiro:
   * autorizacao ou suporte esperam `PARTNER_STORE_WATCH_BLOCKED_BACKOFF_MS`;
   * a passageira sobe a escada de `PARTNER_STORE_WATCH_FAILURE_BACKOFF_STEPS_MS`
   * (5, 15, 60 min), que so zera quando status e pausas respondem.
   */
  private watchFailed(cacheKey: string, kind: WatchFailureKind, nowMs: number) {
    if (kind === 'BLOCKED') {
      this.watchBackoff.set(cacheKey, {
        until: nowMs + PARTNER_STORE_WATCH_BLOCKED_BACKOFF_MS,
        transientFailures: 0,
      });
      return;
    }
    const steps = PARTNER_STORE_WATCH_FAILURE_BACKOFF_STEPS_MS;
    const failures =
      (this.watchBackoff.get(cacheKey)?.transientFailures ?? 0) + 1;
    this.watchBackoff.set(cacheKey, {
      until: nowMs + steps[Math.min(failures, steps.length) - 1],
      transientFailures: failures,
    });
  }

  /**
   * Alguma pausa VIVA desta loja foi criada pelo MaWall?
   *
   * Duas provas, a barata primeiro. A descricao-base (`MAWALL_PAUSE_DESCRIPTIONS`)
   * cobre o app do dono, a pausa da marca, a da loja principal e o desligar da
   * marca. A pausa de Integracoes leva o motivo que o operador digitou, entao
   * para ela a prova e a auditoria: a ULTIMA linha de pausa da conexao que cita
   * aquele id precisa ser a criacao. Na 99Food o id e sempre o mesmo (a loja
   * fechada "ate reabrir"), e e por isso que vale a ultima linha e nao qualquer
   * uma: se depois do nosso fechamento alguem reabriu por aqui e o parceiro
   * fechou de novo pelo app dele, a ultima linha e a reabertura, e a pausa nao
   * e nossa.
   */
  private async livePauseIsOurs(
    tenantId: string,
    branchId: string,
    connectionId: string,
    live: readonly MerchantInterruption[],
  ): Promise<boolean> {
    if (live.some((pause) => isMawallPauseDescription(pause.description))) {
      return true;
    }
    let trail: Array<{ action: string; after: unknown }>;
    try {
      trail = await this.audit.findMany(tenantId, branchId, {
        entity: 'IntegrationConnection',
        entityId: connectionId,
        action: INTERRUPTION_AUDIT_PREFIX,
        limit: INTERRUPTION_AUDIT_WINDOW,
      });
    } catch {
      // Sem a trilha nao da para provar que e nossa: vale como de fora, que e
      // o lado que avisa o dono em vez de calar.
      return false;
    }
    return live.some((pause) => {
      // A trilha vem da mais nova para a mais velha.
      const latest = trail.find(
        (row) => auditedInterruptionId(row.after) === pause.id,
      );
      return latest?.action === INTERRUPTION_CREATED_ACTION;
    });
  }
}

/** O adapter da versao da conexao e o contexto dele (ver `partnerScoped`). */
type MerchantPartner = {
  adapter: IfoodMerchantCapable;
  context: AdapterContext;
};

/**
 * A regra de "aberta" da central por loja (`partnerStateOf`): alguma operacao
 * aceitando pedido, ou, quando o parceiro nao informa `available`, com state OK.
 */
function operationIsOpen(operation: MerchantOperationState): boolean {
  return (
    operation.available === true ||
    (operation.available === null && operation.state === 'OK')
  );
}

type PartnerStoreVerdict =
  | { state: 'OPEN' | 'CLOSED' | 'UNKNOWN'; reason: string | null }
  | {
      state: 'PAUSED';
      pause: MerchantInterruption;
      live: MerchantInterruption[];
    };

/**
 * O estado da loja no parceiro, com as MESMAS regras de `partnerStateOf`
 * (`public-store/storefront-stores.service.ts`): a pausa vence o status, pausa
 * agendada para depois nao e pausa agora, status vazio e `UNKNOWN`, e a pausa
 * mostrada e a que acaba mais tarde. Replicada, e nao importada, porque aquele
 * arquivo importa este servico (o import de volta quebraria a montagem da
 * injecao); o spec do vigia compara as duas funcoes caso a caso.
 *
 * Difere so no que o vigia precisa e a central nao: devolve TODAS as pausas
 * vivas (para saber se alguma e nossa) e, em CLOSED, o motivo legivel que o
 * parceiro deu (a mensagem da validacao que nao passou), em vez do codigo.
 */
export function partnerStoreVerdict(
  status: MerchantOperationState[],
  interruptions: MerchantInterruption[],
  nowMs: number,
): PartnerStoreVerdict {
  const live = interruptions
    .filter((pause) => {
      const start = pause.start ? Date.parse(pause.start) : NaN;
      return !Number.isFinite(start) || start <= nowMs;
    })
    .sort(
      (a, b) =>
        (b.end ? Date.parse(b.end) : Infinity) -
        (a.end ? Date.parse(a.end) : Infinity),
    );
  if (live[0]) return { state: 'PAUSED', pause: live[0], live };
  if (status.length === 0) {
    return { state: 'UNKNOWN', reason: 'MERCHANT_STATUS_EMPTY' };
  }
  if (status.some(operationIsOpen)) return { state: 'OPEN', reason: null };
  return { state: 'CLOSED', reason: closedReasonOf(status) };
}

/** A primeira frase do parceiro sobre o que nao passou; `null` sem frase. */
function closedReasonOf(status: MerchantOperationState[]): string | null {
  for (const operation of status) {
    for (const validation of operation.validations) {
      const message = validation.message?.trim();
      if (validation.state !== 'OK' && message) return message.slice(0, 140);
    }
  }
  return null;
}

/**
 * A loja esta fechada SO pelo horario de funcionamento do proprio parceiro
 * (21/11/2026)? O "deveria estar aberta" do motor e o horario da FILIAL, mas a
 * loja no iFood tem o horario DELA — uma marca pode abrir so a noite numa
 * filial que abre ao meio-dia. Fechada por isso nao e anomalia.
 *
 * Exige, em CADA operacao, ao menos uma validacao reprovada e todas as
 * reprovadas serem `opening-hours`. `WARNING` nao conta como reprovada: e o
 * estado que o parceiro usa para loja que segue aceitando pedido. Operacao
 * fechada sem validacao reprovada, ou com qualquer outra (catalogo, area,
 * conexao, bloqueio), nao da para classificar e fica com a regra antiga: avisa.
 * Na 99Food a validacao e `sub_biz_status`, sem um codigo que separe "fora do
 * horario" de "fechada a mao", entao ela nunca entra aqui.
 */
function closedOnlyByPartnerHours(status: MerchantOperationState[]): boolean {
  if (status.length === 0) return false;
  return status.every((operation) => {
    const failing = operation.validations.filter(
      (validation) =>
        validation.state !== 'OK' && validation.state !== 'WARNING',
    );
    return (
      failing.length > 0 &&
      failing.every(
        (validation) => validation.id === PARTNER_OPENING_HOURS_VALIDATION_ID,
      )
    );
  });
}

/**
 * Para o piso do vigia: a falha se resolve sozinha em minutos (`TRANSIENT`)
 * ou depende de alguem liberar o modulo ou trocar a credencial (`BLOCKED`)?
 */
type WatchFailureKind = 'BLOCKED' | 'TRANSIENT';

/**
 * Codigos que JA dizem "autorizacao ou suporte" (21/11/2026): o modulo
 * Merchant recusado na lista de lojas (401/403), credencial ausente,
 * recusada ou ilegivel nos dois parceiros, e a politica de producao nossa
 * (`IfoodProductionDenied`, prefixo `IFOOD_PRODUCTION_`).
 */
const WATCH_BLOCKED_CODES: ReadonlySet<string> = new Set([
  'ADAPTER_UNSUPPORTED',
  'IFOOD_MERCHANT_FORBIDDEN',
  'IFOOD_CREDENTIALS_DISABLED',
  'IFOOD_AUTH_INVALID',
  'IFOOD_SECRET_INVALID',
  'NINETYNINE_FOOD_CREDENTIALS_DISABLED',
  'NINETYNINE_FOOD_CREDENTIALS_REFUSED',
  'NINETYNINE_FOOD_SECRET_INVALID',
]);

/**
 * Codigos do adapter do iFood que nao carregam o status HTTP: o adapter os
 * marca `retryable` SO em 5xx e 429. Nao repetivel aqui = recusa 4xx do
 * parceiro (401, 403 e tambem 400/404), que repetir nao muda.
 */
const IFOOD_REFUSAL_CODES: ReadonlySet<string> = new Set([
  'IFOOD_MERCHANT_STATUS_FAILED',
  'IFOOD_INTERRUPTIONS_LIST_FAILED',
  'IFOOD_AUTH_FAILED',
]);

function watchFailureKind(error: unknown): WatchFailureKind {
  const code = reasonOf(error);
  if (WATCH_BLOCKED_CODES.has(code) || code.startsWith('IFOOD_PRODUCTION_')) {
    return 'BLOCKED';
  }
  // A 99Food poe o status no codigo (`NINETYNINE_FOOD_SHOP_UNAVAILABLE_HTTP_403`).
  if (/_HTTP_40[13]$/.test(code)) return 'BLOCKED';
  const failure = (error ?? {}) as {
    httpStatus?: unknown;
    retryable?: unknown;
  };
  if (failure.httpStatus === 401 || failure.httpStatus === 403) {
    return 'BLOCKED';
  }
  if (IFOOD_REFUSAL_CODES.has(code) && failure.retryable === false) {
    return 'BLOCKED';
  }
  // Timeout, 5xx, 429, limite do transporte, formato ilegivel: passageira.
  return 'TRANSIENT';
}

/** `Pausa pelo MaWall` ou `Pausa pelo MaWall: <motivo>` (e o mesmo para as outras bases). */
export function isMawallPauseDescription(description: string): boolean {
  const text = description.trim();
  return MAWALL_PAUSE_DESCRIPTIONS.some(
    (base) => text === base || text.startsWith(`${base}:`),
  );
}

function auditedInterruptionId(after: unknown): string | null {
  if (!after || typeof after !== 'object' || Array.isArray(after)) return null;
  const id = (after as Record<string, unknown>).interruptionId;
  return typeof id === 'string' && id ? id : null;
}

function watchReading(
  connectionPublicId: string,
  provider: string | null,
  brandId: string | null,
  state: PartnerStoreState,
  extra: {
    reason?: string | null;
    pausedUntil?: string | null;
    pausedByUs?: boolean;
    fetchedAt?: number;
    closedByPartnerHours?: boolean;
  } = {},
): PartnerStoreReading {
  return {
    connectionPublicId,
    provider,
    brandId,
    state,
    reason: extra.reason ?? null,
    pausedUntil: extra.pausedUntil ?? null,
    pausedByUs: extra.pausedByUs ?? false,
    fetchedAt: extra.fetchedAt ?? null,
    closedByPartnerHours: extra.closedByPartnerHours ?? false,
  };
}

/**
 * Codigo do erro de resolver a conexao. As excecoes do Nest guardam o
 * `code` dentro da resposta, nao no proprio erro.
 */
function watchErrorCode(error: unknown): string {
  if (error && typeof error === 'object') {
    const response = (error as { getResponse?: () => unknown }).getResponse?.();
    if (response && typeof response === 'object' && 'code' in response) {
      const code = String(response.code).slice(0, 120);
      if (code) return code;
    }
  }
  return reasonOf(error);
}

/**
 * Valida a semana inteira ANTES do PUT e devolve os turnos saneados (so
 * dayOfWeek/start/duration — o parceiro rejeita chave estranha no body).
 * Exportada porque o contrato dela e testavel sem servico: e a unica coisa
 * entre um clique errado e uma loja fechada o resto da semana.
 */
export function assertWeekConsistent(
  value: OpeningHoursShiftInput[] | undefined,
): OpeningHoursShiftInput[] {
  if (!Array.isArray(value)) {
    throw shiftError('Informe os turnos da semana inteira.');
  }
  if (value.length > 70) {
    throw shiftError('Numero de turnos alem do razoavel para uma semana.');
  }
  const shifts = value.map((entry) => {
    const dayOfWeek =
      typeof entry?.dayOfWeek === 'string' ? entry.dayOfWeek : '';
    if (!(WEEK_DAYS as readonly string[]).includes(dayOfWeek)) {
      throw shiftError(
        `Dia da semana invalido: ${String(dayOfWeek) || '(vazio)'}.`,
      );
    }
    const start = typeof entry?.start === 'string' ? entry.start : '';
    if (!SHIFT_START_RE.test(start)) {
      throw shiftError(
        `Inicio de turno invalido em ${dayOfWeek}: use o formato HH:MM:SS.`,
      );
    }
    const duration = entry?.duration;
    if (!Number.isSafeInteger(duration) || duration < 1 || duration > 1440) {
      throw shiftError(
        `Duracao invalida em ${dayOfWeek}: minutos inteiros entre 1 e 1440.`,
      );
    }
    return { dayOfWeek, start, duration };
  });
  assertNoWeekOverlap(shifts);
  return shifts;
}

/** Minutos de uma semana: o relogio em que os turnos realmente vivem. */
const WEEK_MINUTES = 7 * 1440;

/**
 * Sobreposicao na semana CICLICA, nao "dentro do dia".
 *
 * Um turno pode atravessar a meia-noite (duracao vai ate 1440): SEXTA
 * 22:00:00 por 600 minutos termina SABADO as 08:00. Comparando so turnos do
 * MESMO dia, essa semana passava aqui e o parceiro devolvia 400 — que a nossa
 * traducao de erro entrega como "tente novamente em instantes", conselho que
 * nunca funciona porque repetir da o mesmo 400 para sempre. O operador ficava
 * sem gravar horario nenhum e sem saber qual dia estava errado; "resolver"
 * apagando turnos ate passar fecha a loja nos dias apagados.
 */
function assertNoWeekOverlap(shifts: OpeningHoursShiftInput[]) {
  const segments: Array<{ day: string; from: number; to: number }> = [];
  for (const shift of shifts) {
    const dayIndex = (WEEK_DAYS as readonly string[]).indexOf(shift.dayOfWeek);
    const [hours, minutes] = shift.start.split(':');
    const from = dayIndex * 1440 + Number(hours) * 60 + Number(minutes);
    const to = from + shift.duration;
    if (to <= WEEK_MINUTES) {
      segments.push({ day: shift.dayOfWeek, from, to });
      continue;
    }
    // Transbordo: o pedaco que passa do fim da semana volta para o inicio
    // dela (o domingo de madrugada e a mesma faixa da segunda de madrugada).
    segments.push({ day: shift.dayOfWeek, from, to: WEEK_MINUTES });
    segments.push({ day: shift.dayOfWeek, from: 0, to: to - WEEK_MINUTES });
  }
  segments.sort((a, b) => a.from - b.from);
  let previous: { day: string; to: number } | null = null;
  for (const segment of segments) {
    if (previous && segment.from < previous.to) {
      throw new BadRequestException({
        code: 'CHANNEL_MERCHANT_SHIFT_OVERLAP',
        message:
          previous.day === segment.day
            ? `Os turnos de ${segment.day} se sobrepoem; ajuste inicio/duracao.`
            : `O turno de ${previous.day} avanca sobre o turno de ${segment.day}; ajuste inicio/duracao.`,
      });
    }
    if (!previous || segment.to > previous.to) {
      previous = { day: segment.day, to: segment.to };
    }
  }
}

/**
 * Digital do horario da semana, independente da ordem em que os turnos vem —
 * e o token de versao do compare-and-set do PUT.
 */
export function openingHoursFingerprint(
  shifts: readonly OpeningHoursShiftInput[] | null | undefined,
): string {
  if (!Array.isArray(shifts)) return '';
  return [...shifts]
    .map(
      (shift) =>
        `${String(shift?.dayOfWeek ?? '')}|${String(shift?.start ?? '')}|${String(shift?.duration ?? '')}`,
    )
    .sort()
    .join(';');
}

function shiftError(message: string) {
  return new BadRequestException({
    code: 'CHANNEL_MERCHANT_SHIFT_INVALID',
    message,
  });
}

function merchantUnavailableError() {
  return new BadRequestException({
    code: 'CHANNEL_MERCHANT_UNAVAILABLE',
    message:
      'A conexao deste canal nao expoe a gestao da loja no parceiro agora.',
  });
}

/**
 * Traduz a falha de ESCRITA do parceiro em erro tipado: sobreposicao de
 * pausa vira 409 proprio (a UI oferece "reabrir a atual"); o resto vira 400
 * com o codigo do parceiro em `detail` — nunca 500 cru.
 */
/**
 * Erro de CRIACAO DE PAUSA, separado por quem sabe o que aconteceu.
 *
 * Tres desfechos, tres instrucoes diferentes — e a terceira e a que importa:
 *
 * 1. recusa PROVADA do parceiro (`IntegrationAdapterError` nao retryable:
 *    sobreposicao, motivo invalido) — ele respondeu, nada foi criado, o
 *    operador corrige e repete;
 * 2. indisponibilidade (`retryable`: 5xx, 429) — recusa na porta, pela mesma
 *    convencao que o resto do adapter usa para 5xx/429, entao repetir e seguro;
 * 3. QUALQUER OUTRA COISA — timeout, socket cortado, ou o 2xx sem id
 *    (`IFOOD_INTERRUPTION_ID_ABSENT`, em que a pausa provavelmente existe e nao
 *    temos como exibi-la). Aqui repetir pode criar a segunda pausa, entao a
 *    resposta manda CONFERIR antes, e nunca "tente novamente".
 */
function pauseWriteError(error: unknown) {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String(error.code).slice(0, 120)
      : null;
  if (code === 'IFOOD_INTERRUPTION_OVERLAP') return merchantWriteError(error);
  if (
    error instanceof IntegrationAdapterError &&
    code !== 'IFOOD_INTERRUPTION_ID_ABSENT'
  ) {
    // Recusa provada (nao retryable) e indisponibilidade (retryable) tem a
    // mesma propriedade que interessa aqui: o parceiro nao ficou com uma pausa
    // pendurada. O texto generico de "tente novamente" e correto nos dois.
    return merchantWriteError(error);
  }
  return new ConflictException({
    code: 'CHANNEL_MERCHANT_PAUSE_UNCONFIRMED',
    message:
      'Nao deu para confirmar a pausa no iFood. Confira as pausas da loja antes de pausar de novo: repetir agora pode criar uma segunda pausa.',
    ...(code ? { detail: code } : {}),
  });
}

function merchantWriteError(error: unknown) {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String(error.code).slice(0, 120)
      : null;
  if (code === 'IFOOD_INTERRUPTION_OVERLAP') {
    return new ConflictException({
      code: 'IFOOD_INTERRUPTION_OVERLAP',
      message:
        'Ja existe uma pausa cobrindo este periodo no iFood; reabra a pausa atual antes de criar outra.',
    });
  }
  if (code === 'NINETYNINE_FOOD_RATE_LIMIT') {
    return new BadRequestException({
      code,
      message:
        'A 99Food permite uma mudanca da loja por minuto. Tente de novo em 1 minuto.',
    });
  }
  return new BadRequestException({
    code: 'CHANNEL_MERCHANT_WRITE_FAILED',
    message:
      'O parceiro nao aceitou a alteracao agora; tente novamente em instantes.',
    ...(code ? { detail: code } : {}),
  });
}

function reasonOf(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String(error.code).slice(0, 120);
    if (code) return code;
  }
  return 'PROVIDER_ERROR';
}

function isUnavailable(
  value: MerchantProfileResult,
): value is MerchantUnavailable {
  return (value as MerchantUnavailable).unavailable === true;
}

/**
 * Re-saneia o detalhe que o adapter devolveu. O adapter ja limpa, mas este
 * servico e duck-typed sobre ele (ver `IfoodMerchantCapable`): um adapter
 * de outra versao pode devolver campo a mais ou a menos, e a tela so pode
 * contar com o shape publicado em `MerchantProfileDetails`.
 */
function normalizeMerchantDetails(raw: unknown): MerchantProfileDetails | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const merchant = raw as Record<string, unknown>;
  const id = textOrNull(merchant.id);
  if (!id) return null;
  return {
    id,
    name: textOrNull(merchant.name),
    corporateName: textOrNull(merchant.corporateName),
    description: textOrNull(merchant.description),
    type: textOrNull(merchant.type),
    status: textOrNull(merchant.status),
    ...merchantDetailExtras(merchant),
    operations: Array.isArray(merchant.operations)
      ? merchant.operations.flatMap((entry) => {
          if (!entry || typeof entry !== 'object') return [];
          const operation = entry as Record<string, unknown>;
          const name = textOrNull(operation.name);
          if (!name) return [];
          return [
            {
              name,
              ...merchantSalesChannels(
                Array.isArray(operation.salesChannelAvailability)
                  ? operation.salesChannelAvailability
                  : Array.isArray(operation.salesChannels)
                    ? operation.salesChannels
                    : [],
              ),
            },
          ];
        })
      : [],
    address: normalizeMerchantAddress(merchant.address),
  };
}

function normalizeMerchantAddress(raw: unknown): MerchantProfileAddress | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const address = raw as Record<string, unknown>;
  const numberOrNull = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;
  const result: MerchantProfileAddress = {
    street: textOrNull(address.street),
    number: textOrNull(address.number),
    complement: textOrNull(address.complement),
    neighborhood: textOrNull(address.neighborhood),
    city: textOrNull(address.city),
    state: textOrNull(address.state),
    postalCode: textOrNull(address.postalCode),
    country: textOrNull(address.country),
    latitude: numberOrNull(address.latitude),
    longitude: numberOrNull(address.longitude),
  };
  return Object.values(result).some((value) => value !== null) ? result : null;
}

/**
 * Uma pagina, no maximo `size` itens; entrada sem id cai.
 *
 * O corte e nosso e nao do parceiro (29/08/2026): o criterio do checklist
 * Merchant e "?size=10 -> maximo 10", e um parceiro que ignore o parametro
 * faria a tela mostrar 12 lojas embaixo do rotulo "ate 10 por pagina".
 */
function normalizeMerchantListing(
  raw: unknown,
  size: number,
): MerchantListing[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .flatMap((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return [];
      }
      const merchant = entry as Record<string, unknown>;
      const id = textOrNull(merchant.id);
      if (!id) return [];
      return [
        {
          id,
          name: textOrNull(merchant.name),
          corporateName: textOrNull(merchant.corporateName),
        },
      ];
    })
    .slice(0, size);
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * Parametro de paginacao vindo da URL: inteiro dentro da faixa, ou o padrao.
 *
 * CORRIGE em vez de recusar (29/08/2026): a validacao dura (400) mora no DTO
 * do controlador, e aqui o servico e o ultimo cinto — chamada interna com
 * `size: 500` vira 50, nunca uma rajada contra o endpoint mais apertado do
 * parceiro (GET /merchants, 100 req/min).
 */
function clampListParam(
  value: number | undefined,
  fallback: number,
  max: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const integer = Math.trunc(value);
  if (integer < 1) return 1;
  return integer > max ? max : integer;
}

/** Parser tolerante por contrato: entrada sem os campos minimos e descartada. */
function normalizeOperations(raw: unknown): MerchantOperationState[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const operation = entry as Record<string, unknown>;
    const name =
      typeof operation.operation === 'string' && operation.operation.trim()
        ? operation.operation.trim()
        : null;
    const state =
      typeof operation.state === 'string' && operation.state.trim()
        ? operation.state.trim()
        : null;
    if (!name || !state) return [];
    return [
      {
        operation: name,
        salesChannel:
          typeof operation.salesChannel === 'string'
            ? operation.salesChannel
            : null,
        state,
        // So `boolean` conta como resposta: ausente, `null` ou lixo do
        // parceiro viram `null` = "nao informou" (criterio Merchant,
        // 29/08/2026). Ausencia jamais vira `false`.
        available:
          typeof operation.available === 'boolean' ? operation.available : null,
        validations: normalizeValidations(operation.validations),
        ...(operation.reopenable !== undefined
          ? { reopenable: operation.reopenable }
          : {}),
      },
    ];
  });
}

function normalizeValidations(raw: unknown): MerchantOperationValidation[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const validation = entry as Record<string, unknown>;
    const id =
      typeof validation.id === 'string' && validation.id.trim()
        ? validation.id.trim()
        : null;
    if (!id) return [];
    return [
      {
        id,
        state: typeof validation.state === 'string' ? validation.state : '',
        message:
          typeof validation.message === 'string' ? validation.message : null,
      },
    ];
  });
}

export function normalizeInterruptions(
  raw: unknown,
  now: number,
): MerchantInterruption[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const interruption = entry as Record<string, unknown>;
    const id =
      typeof interruption.id === 'string' && interruption.id.trim()
        ? interruption.id.trim()
        : null;
    if (!id) return [];
    const reopenable = normalizeReopenable(interruption.reopenable);
    const start = instantOrNull(interruption.start);
    const end = instantOrNull(interruption.end);
    // Pausa PROVADAMENTE encerrada nao e pausa: some da lista. Fim ilegivel
    // ou ausente fica (nao da para provar que expirou).
    if (end !== null) {
      const endsAt = Date.parse(end);
      if (Number.isFinite(endsAt) && endsAt <= now) return [];
    }
    return [
      {
        id,
        description:
          typeof interruption.description === 'string'
            ? interruption.description
            : '',
        start,
        end,
        ...(reopenable === null ? {} : { reopenable }),
      },
    ];
  });
}

/** String util -> ela mesma; qualquer outra coisa -> null (nunca ''). */
function instantOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

/**
 * `reopenable` em BOOLEANO, aceitando os dois dialetos que a sonda viu: o
 * campo plano e o objeto `{reopenable, identifier, type}` que o status devolve.
 *
 * Ausente vira ausente (nunca `true`): so o parceiro dizendo explicitamente
 * "nao reabre" tira o botao "Reabrir agora" da tela — chutar `false` esconderia
 * o unico jeito de a loja voltar a vender.
 */
function normalizeReopenable(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const nested = (raw as Record<string, unknown>).reopenable;
    if (typeof nested === 'boolean') return nested;
  }
  return null;
}

function normalizeShifts(raw: unknown): OpeningHoursShiftInput[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const shift = entry as Record<string, unknown>;
    if (
      typeof shift.dayOfWeek !== 'string' ||
      typeof shift.start !== 'string' ||
      !Number.isSafeInteger(shift.duration)
    ) {
      return [];
    }
    return [
      {
        dayOfWeek: shift.dayOfWeek,
        start: shift.start,
        duration: shift.duration as number,
      },
    ];
  });
}

function requireBranch(user: JwtPayload) {
  if (!user.branchId) {
    throw new BadRequestException('Usuario sem filial ativa.');
  }
  return user.branchId;
}
