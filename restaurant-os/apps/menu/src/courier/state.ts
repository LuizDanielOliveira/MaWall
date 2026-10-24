/**
 * O ESTADO DA PAGINA, e as unicas transicoes que ele aceita.
 *
 * Reducer puro: `app.ts` despacha, `render.ts` desenha. Nada aqui toca DOM,
 * rede ou relogio — e por isso que "404 vira Vencido" e "429 vira a frase de
 * espera" sao provaveis sem navegador.
 *
 * NENHUM ESTADO OTIMISTA. Um toque em "Entreguei" nao marca a parada: ele poe
 * um COMANDO em voo (`commands`), e a parada so muda quando a view devolvida
 * pelo servidor chega. Falhou, a tela continua exatamente como estava, com um
 * aviso por cima.
 *
 * DUAS METADES QUE NAO SE TOCAM (Entregas V3). `sync` diz qual leitura a tela
 * mostra e em que ordem elas valem; `commands` diz o que o motoboy mandou e
 * ainda nao voltou. Uma leitura NUNCA mexe num comando — foi assim que um GET
 * de rotina, respondendo no meio do "Entreguei", apagava o "Enviando…" e
 * liberava um segundo toque (V3-SYN02). E uma leitura mais velha que a tela
 * nunca entra (`admissible`) — foi assim que o GET que saiu antes do
 * "Entreguei" e chegou depois devolvia a parada entregue como ativa (V3-SYN01).
 */

import {
  ATTEMPT_STALE_CODE,
  CLIENT_OUTDATED_CODE,
  COMMAND_PENDING_CODE,
  commandBody,
  commandKey,
  DELIVERY_CODE_LOCKED,
  DELIVERY_CODE_REQUIRED,
  DELIVERY_CODE_RETRY,
  DELIVERY_CODE_WRONG,
  STOPS_PENDING_CODE,
  type CommandIdentity,
  type CommandKind,
  type CourierDeclaredMethod,
  type CourierDeliveredDeclaration,
  type CourierReceipt,
  type CourierRunFailureKind,
  type CourierRunRow,
  type CourierRunView,
  type CourierStop,
} from "./api.ts";
import {
  doorDue,
  nextOpenStop,
  type DeclarationDraft,
  type Period,
} from "./model.ts";
import { ct, legacyConnectionText } from "./strings.ts";
import type { CourierJourney, CourierTracking } from "./journey-types.ts";

export type Tab = "agora" | "hoje" | "posicao";

export const TABS: readonly Tab[] = ["agora", "hoje", "posicao"];

export type Notice = Readonly<{ tone: "error" | "info"; text: string }> | null;

export type PositionStatus =
  | "off"
  | "locating"
  | "resuming"
  | "paused"
  | "offline"
  | "discarded"
  | "waiting"
  | "sent"
  | "denied"
  | "unsupported"
  | "failed";

export type BranchCache = Readonly<{ name: string; phone: string | null }>;

/**
 * O QUE ELE JA DIGITOU NA PARADA QUE PEDE CODIGO.
 *
 * Mora no estado, e nao so no `<input>`, por uma razao mecanica: este portal
 * redesenha a tela inteira por string (`app.ts` poe `renderApp` em
 * `innerHTML`), e tudo o que nao estiver aqui e apagado pelo primeiro
 * redesenho que passar — a recarga de 60 s, a resposta de uma posicao, o aviso
 * de rede. Apagar seis digitos debaixo do dedo de quem esta na porta, com o
 * cliente ditando, e perder a entrega.
 *
 * O VALOR NAO SAI DAQUI. Ele nao vai para `storage.ts`, nem para aviso, nem
 * para rotulo: da memoria da aba ele segue direto para o corpo do POST e morre
 * quando a parada deixa de pedir codigo.
 */
export type CodeDraft = Readonly<{ stopId: string; value: string }> | null;

/**
 * SEIS DIGITOS — e o TETO DO CAMPO, que nao e seis.
 *
 * A tela do cliente mostra o codigo com espaco no meio ("482 915", ver
 * `DoneScreen.tsx`): dois blocos de tres se ditam na porta sem erro, um de
 * seis nao. O motoboy copia o que le. Com `maxlength="6"` o navegador cortava
 * esse texto em SEIS CARACTERES — "482 91" — e o POST subia com cinco digitos
 * uteis: o servidor recusava por tamanho e COBRAVA UMA DAS CINCO TENTATIVAS
 * dele, na calcada, por um defeito desta tela.
 *
 * O servidor foi escrito de proposito para nao ter esse defeito
 * (`normalizarCodigoDigitado`, em `delivery-door-code.ts`: tira tudo o que
 * nao e digito porque "recusar por causa deles seria culpar a pessoa por um
 * defeito da tela"). Entao a tela passa a aceitar o que o servidor aceita.
 *
 * O teto deixa de ser o validador e vira so um freio contra texto colado por
 * engano — cabe o espaco, o hifen e o ponto que a mao de luva mete no meio.
 * Quem garante os seis e a funcao abaixo, o gemeo daquela do servidor, com o
 * corte no fim para que um setimo digito continue impossivel, como era antes.
 */
export const CODE_DIGITS = 6;
export const CODE_FIELD_MAXLENGTH = 12;

/** O que ele digitou, reduzido ao que o servidor vai comparar. */
export function normalizarCodigoDigitado(bruto: string): string {
  return bruto.replace(/\D/g, "").slice(0, CODE_DIGITS);
}

/**
 * A RECUSA DO CODIGO, PRESA A PARADA que a recebeu.
 *
 * `locked` e o fim da linha (`DELIVERY_CODE_LOCKED`, ou o errado que zerou a
 * contagem): o campo para de aceitar dedo porque o SERVIDOR parou de aceitar
 * codigo, e insistir so gastaria o tempo dele na calcada.
 */
export type CodeError = Readonly<{
  stopId: string;
  text: string;
  locked: boolean;
}> | null;

/**
 * A NOTA QUE A TELA NAO ENTENDEU, presa a parada (26/09/2026).
 *
 * Mesmo desenho de `CodeError`: e um alerta DENTRO do cartao, onde o olho dele
 * ja esta, e nao uma faixa no topo da pagina que o `scrollIntoView` do proximo
 * cartao esconderia. Some quando a proxima tentativa responde ou quando a
 * parada deixa de pedir declaracao.
 */
export type DeclarationError = Readonly<{
  stopId: string;
  text: string;
}> | null;

/**
 * A LEITURA QUE A TELA MOSTRA — e a regua que ordena as proximas.
 *
 *   generation .... sobe quando o link morre (`gone`): toda resposta de uma
 *                   geracao anterior e descartada, chegue quando chegar.
 *   revision ...... a revisao do servidor na view mostrada (`view.sync`), ou
 *                   `null` numa API que ainda nao a manda.
 *   commandEpoch .. sobe a cada resposta de comando aplicada. E a regua
 *                   LEGADA: sem revisao, uma leitura que comecou antes da
 *                   ultima resposta de comando e mais velha que ela.
 *   connection .... a faixa de conexao (Entregas V3 3.6), separada do aviso da
 *                   pagina: `live` com o canal de mudancas de pe (e so depois
 *                   de uma revisao observada), `reconnecting` no recuo dele,
 *                   `polling` quando a tela le de tempos em tempos (API sem
 *                   canal, ou o canal caido), `offline` quando a ultima
 *                   leitura nao chegou.
 */
export type SyncState = Readonly<{
  generation: number;
  loadingSnapshot: boolean;
  connection: "connecting" | "live" | "polling" | "reconnecting" | "offline";
  revision: number | null;
  runId: string | null;
  lastSyncedAt: number | null;
  commandEpoch: number;
}>;

/**
 * O ALVO de um comando, congelado no toque. `code` e o codigo da entrega
 * (`#D-1042`) para a frase do desfecho: a resposta fala do alvo ORIGINAL,
 * nunca da parada que por acaso esta ativa quando ela chega (V3-CMD07).
 */
export type CommandTarget = Readonly<{
  deliveryId: string | null;
  runId: string | null;
  attempt: number | null;
  code: string;
}>;

/**
 * O CONTEUDO DO TOQUE (a declaracao do "Entreguei", o codigo) — e, no
 * envelope v2, a tentativa junto (`runId`, `attempt`).
 */
export type CommandBody =
  | (CourierDeliveredDeclaration &
      Partial<Readonly<{ runId: string; attempt: number }>>)
  /** A porta v2 (4.3): a base vista no toque e o pagamento declarado. */
  | Readonly<{ paymentBasis: unknown; payment?: unknown }>
  | Readonly<{ code: string; runId?: string; attempt?: number }>
  | Readonly<{ runId?: string; attempt?: number }>
  /** O relato da ocorrencia e o "Entendi" (4.7). */
  | Readonly<{ kind: string; reasonCode?: string; note?: string }>
  | Readonly<{ instructionSeq: number }>
  | null;

/**
 * O COMANDO COMO SAIU: intencao, alvo, chave e corpo, CONGELADOS no gesto.
 * Mexer no rascunho depois do toque nao muda o que esta em voo (V3-CMD03).
 * Nada daqui vai para `storage.ts`: depois de um F5 quem decide e a view.
 *
 * `json` e o corpo serializado UMA vez: todo envio desta intencao — o
 * primeiro e cada reenvio do "Conferir envio" — leva estes bytes e esta
 * chave (V3-CMD01/02). O codigo da porta mora aqui so enquanto a intencao
 * vive, na memoria da aba: nunca em storage, URL, aviso ou log.
 */
export type CommandEnvelope = Readonly<{
  intentId: string;
  kind: CommandKind;
  target: CommandTarget;
  key: string;
  body: CommandBody;
  json: string | null;
  baseRevision: number | null;
  generation: number;
}>;

export type CommandPhase =
  "sending" | "confirmed" | "refused" | "uncertain" | "reconciling";

export type ActiveCommand = Readonly<{
  envelope: CommandEnvelope;
  phase: CommandPhase;
  tries: number;
  error: Readonly<{ kind: CourierRunFailureKind; code: string | null }> | null;
}>;

export type AppState = Readonly<{
  journey: {
    id: string;
    data: CourierJourney | null;
    loading: boolean;
    error: string | null;
    leg: "all" | "outbound" | "returning";
    source: "planned" | "observed";
    mapFailed: boolean;
  } | null;
  trackingBusy: boolean;
  phase: "loading" | "ready" | "gone" | "failed";
  view: CourierRunView | null;
  /** `performance.now()` no instante em que `view` chegou. */
  receivedAt: number;
  failure: CourierRunFailureKind | null;
  tab: Tab;
  navigationApp: "google" | "waze" | null;
  /** Presentation of the active completion; server commands remain authoritative. */
  completion: Readonly<{
    stopId: string;
    phase: "verifying" | "delivering" | "paused";
  }> | null;
  period: Period;
  sync: SyncState;
  /**
   * Os comandos ainda sem desfecho — no maximo um por alvo. O "ocupado" da
   * tela nao e mais um campo: e derivado daqui (`commandFor`, `canStart`).
   */
  commands: readonly ActiveCommand[];
  /**
   * A FAIXA DA PAGINA: conexao, avisos e o desfecho do ultimo toque. Uma
   * leitura boa a apaga — e por isso o desfecho do comando tambem vive em
   * lugares com ciclo proprio (`cardError`, `announce`), que leitura nenhuma
   * apaga (roteiro V3, 15.1).
   */
  notice: Notice;
  /**
   * O ERRO DO TOQUE, DENTRO DO CARTAO que o recebeu (o "Cheguei"/"Entreguei"
   * da parada, ou o "Voltei"): "erro pertence ao campo, nao a um aviso fora
   * da tela". Fica enquanto o alvo ainda pede aquele toque e sai no proximo
   * toque ou no desfecho dele. O do codigo continua em `codeError`.
   */
  cardError: Readonly<{
    kind: CommandKind;
    stopId: string;
    text: string;
  }> | null;
  /** O texto do anunciador (`role="status"`) — o desfecho do ultimo comando. */
  announce: string;
  position: Readonly<{
    consent: boolean;
    status: PositionStatus;
    /** `performance.now()` do ultimo envio bem-sucedido. */
    lastSentAt: number | null;
    /** Actual GPS timestamp bridged to performance.now(), never the HTTP ACK. */
    lastObservedAt: number | null;
  }>;
  /** A filial da ultima abertura valida — o unico dado da tela "Vencido". */
  goneBranch: BranchCache | null;
  codeDraft: CodeDraft;
  codeError: CodeError;
  /**
   * O QUE ELE ESCOLHEU NO SELETOR "COMO O CLIENTE PAGOU" (26/09/2026).
   *
   * Mora no estado pela mesma razao mecanica do rascunho do codigo: a tela
   * redesenha por string, e um toque em "Crédito" que vivesse so no DOM seria
   * apagado pela recarga de 60 s antes do "Entreguei". E SOBREVIVE A FALHA DO
   * TOQUE: `command-failed` nao o apaga, entao a retentativa manda a MESMA
   * declaracao com a MESMA chave — que e o que o recibo do servidor espera.
   */
  declarationDraft: DeclarationDraft;
  declarationError: DeclarationError;
  /**
   * V3-CMD04: o codigo DESTA parada passou e a conclusao ainda nao. A tela diz
   * "Código conferido · conclusão pendente" ate a entrega sair da vez — e o
   * proximo toque e so o "Concluir", nunca outra tentativa de codigo.
   */
  codeOk: Readonly<{ stopId: string }> | null;
  /**
   * O RASCUNHO DE "TIVE UM PROBLEMA" (4.7) — da parada, ou da corrida
   * (`stopId: "run"`): o tipo, o sub-motivo e a observacao. Mora no estado
   * pela razao do rascunho do codigo: o redesenho vem do estado, e a leitura
   * que chega enquanto ele escreve nao pode apagar nada.
   */
  incident: Readonly<{
    stopId: string;
    kind?: string | null;
    reason?: string | null;
    note?: string | null;
  }> | null;
  /**
   * O RECIBO DA CORRIDA NA TELA (Entregas V3 6.6): a da volta, ou a recolhida
   * com acerto pendente. De qual corrida, lido em qual revisao da vista, e o
   * que veio — `undefined` lendo, `null` indisponivel. Relido quando a revisao
   * muda; nunca montado pela tela.
   */
  receipt: Readonly<{
    runId: string;
    revision: number | null;
    data?: CourierReceipt | null;
  }> | null;
  /** "Suas corridas" (6.6): so depois do toque, pagina a pagina. */
  runs: Readonly<{
    items: readonly CourierRunRow[];
    next: string | null;
    busy?: boolean;
    failed?: boolean;
    open?: string | null;
    detail?: CourierReceipt | null;
  }> | null;
  /*
   * ── PORTAL v2 (Claude Design, 30/09/2026) ───────────────────────────────
   * Estado SO DE TELA: nada daqui vai para o servidor nem decide entrega.
   */
  /** A tela empurrada por cima das abas: o detalhe da parada ou a porta. */
  screen: Readonly<{ type: "stop" | "door"; id: string }> | null;
  /** A folha de baixo: escolher o app de rota, ou "Tive um problema". */
  sheet: Readonly<{ type: "nav" | "incident"; id: string }> | null;
  /** "Lembrar minha escolha" da folha de rota. */
  navRemember: boolean;
  /** As sacolas marcadas na saida nova (ids de entrega). */
  bags: readonly string[];
  /** As saidas que ele ja conferiu neste aparelho (`departureKey`). */
  departed: readonly string[];
  /**
   * O pagamento confirmado no passo 2: base, forma, troco e declaracao
   * congelados. Uma mudanca nao pode trocar o que ele disse ter recebido.
   */
  doorPaid: Readonly<{ stopId: string; confirmation: string }> | null;
  /** Conta as recusas do codigo: alterna a animacao do campo. */
  shake: number;
  /** O aviso que desce do topo e some sozinho. */
  toast: Toast | null;
  /** A tela verde do "Entreguei" aceito. */
  celebrate: Readonly<{ title: string; sub: string }> | null;
}>;

export type Toast = Readonly<{
  id: number;
  title: string;
  sub: string | null;
  kind: "ok" | "err" | "warn" | "info";
  /**
   * Fala ao leitor de tela? O desfecho de um comando ja e dito pelo
   * anunciador (`announce`); so o aviso que nao tem outro lugar fala aqui.
   */
  speak: boolean;
}>;

/** Quantas saidas conferidas o aparelho lembra. */
export const DEPARTED_LIMIT = 20;

export type Action =
  | Readonly<{ type: "journey-open"; id: string }>
  | Readonly<{ type: "journey-loaded"; id: string; data: CourierJourney }>
  | Readonly<{ type: "journey-failed"; id: string; error: string }>
  | Readonly<{ type: "journey-close" }>
  | Readonly<{ type: "journey-leg"; leg: "all" | "outbound" | "returning" }>
  | Readonly<{ type: "journey-source"; source: "planned" | "observed" }>
  | Readonly<{ type: "journey-map-failed" }>
  | Readonly<{ type: "tracking-busy"; busy: boolean }>
  | Readonly<{ type: "tracking-updated"; tracking: CourierTracking }>
  /** Uma leitura (GET, ou a view que a posicao devolveu) chegou. */
  | Readonly<{
      type: "snapshot";
      view: CourierRunView;
      receivedAt: number;
      /** A geracao e a regua legada no instante em que a leitura SAIU. */
      generation: number;
      startedEpoch: number;
    }>
  | Readonly<{ type: "snapshot-reading"; generation: number; on: boolean }>
  | Readonly<{
      type: "load-failed";
      kind: CourierRunFailureKind;
      retryAfterSeconds?: number | null;
    }>
  | Readonly<{ type: "gone" }>
  /** O canal de mudancas mudou de estado (`sync.ts`). */
  | Readonly<{
      type: "connection";
      connection: "live" | "reconnecting" | "polling";
    }>
  | Readonly<{ type: "tab"; tab: Tab }>
  | Readonly<{ type: "navigation-app"; app: "google" | "waze" | null }>
  | Readonly<{ type: "completion"; completion: AppState["completion"] }>
  | Readonly<{ type: "period"; period: Period }>
  | Readonly<{ type: "command-start"; envelope: CommandEnvelope }>
  | Readonly<{
      type: "command-response";
      intentId: string;
      view: CourierRunView;
      receivedAt: number;
    }>
  | Readonly<{
      type: "command-failed";
      intentId: string;
      kind: CourierRunFailureKind;
      /** O `code` que o servidor declarou, quando declarou um. */
      code?: string | null;
      /** As tentativas restantes do codigo, quando o servidor as CONTOU. */
      restantes?: number | null;
      /** O status HTTP (0 = a resposta nao chegou). */
      status?: number;
    }>
  /** "Conferir envio": o MESMO envelope vai de novo (fase `reconciling`). */
  | Readonly<{ type: "command-reconcile"; intentId: string }>
  /** A view admitida ja mostra o efeito do toque incerto: confirmado. */
  | Readonly<{ type: "command-observed"; intentId: string }>
  /** A parada ja e outra tentativa ou corrida: recusado, sem reenvio. */
  | Readonly<{ type: "command-stale"; intentId: string }>
  | Readonly<{ type: "code-draft"; stopId: string; value: string }>
  | Readonly<{ type: "code-blank"; stopId: string }>
  | Readonly<{ type: "code-busy"; stopId: string }>
  | Readonly<{
      type: "declare-method";
      stopId: string;
      method: CourierDeclaredMethod;
    }>
  | Readonly<{ type: "declare-tendered"; stopId: string; value: string }>
  | Readonly<{ type: "declare-invalid"; stopId: string; text: string }>
  /** A porta v2 (4.3): um campo do rascunho (`mode`, `method`, `amount`...). */
  | Readonly<{ type: "pay"; stopId: string; field: string; value: string }>
  /** "Tive um problema" (4.7): um campo do rascunho (`kind`, `reason`, `note`). */
  | Readonly<{ type: "inc"; stopId: string; field: string; value: string }>
  /** O recibo e "Suas corridas" (6.6): o que a leitura sob demanda trouxe. */
  | Readonly<{
      type: "fin";
      patch: Partial<Pick<AppState, "receipt" | "runs">>;
    }>
  | Readonly<{ type: "notice"; notice: Notice }>
  | Readonly<{ type: "position-consent"; consent: boolean }>
  | Readonly<{
      type: "position-status";
      status: PositionStatus;
      at?: number;
      observedAt?: number;
    }>
  /* ── PORTAL v2: estado de tela ── */
  | Readonly<{ type: "screen"; screen: AppState["screen"] }>
  | Readonly<{ type: "sheet"; sheet: AppState["sheet"] }>
  | Readonly<{ type: "nav-remember"; on: boolean }>
  | Readonly<{ type: "bag"; id: string }>
  | Readonly<{ type: "depart"; key: string }>
  | Readonly<{ type: "door-paid"; stopId: string | null }>
  | Readonly<{ type: "shake" }>
  | Readonly<{ type: "toast"; toast: Toast | null }>
  | Readonly<{ type: "celebrate"; celebrate: AppState["celebrate"] }>;

export function initialState(
  input: Readonly<{
    tab?: Tab;
    navigationApp?: "google" | "waze" | null;
    consent?: boolean;
    goneBranch?: BranchCache | null;
    departed?: readonly string[];
  }> = {},
): AppState {
  return {
    screen: null,
    sheet: null,
    navRemember: true,
    bags: [],
    departed: (input.departed ?? []).slice(-DEPARTED_LIMIT),
    doorPaid: null,
    shake: 0,
    toast: null,
    celebrate: null,
    journey: null,
    trackingBusy: false,
    phase: "loading",
    view: null,
    receivedAt: 0,
    failure: null,
    tab: input.tab ?? "agora",
    navigationApp: input.navigationApp ?? null,
    completion: null,
    period: "today",
    sync: {
      generation: 0,
      loadingSnapshot: false,
      connection: "connecting",
      revision: null,
      runId: null,
      lastSyncedAt: null,
      commandEpoch: 0,
    },
    commands: [],
    notice: null,
    cardError: null,
    announce: "",
    position: {
      consent: input.consent ?? false,
      status: "off",
      lastSentAt: null,
      lastObservedAt: null,
    },
    goneBranch: input.goneBranch ?? null,
    codeDraft: null,
    codeError: null,
    declarationDraft: null,
    declarationError: null,
    codeOk: null,
    incident: null,
    receipt: null,
    runs: null,
  };
}

export function isTab(value: string | null | undefined): value is Tab {
  return TABS.includes(value as Tab);
}

/** A frase de cada falha — honesta, curta, e com o que fazer. */
export function failureMessage(
  kind: CourierRunFailureKind,
  options: Readonly<{ code?: string | null }> = {},
): string {
  // A porta v2 (4.3): a base mudou (PAY10) ou a loja recusou o pagamento.
  if (options.code === "COURIER_PAYMENT_BASIS_CHANGED") return ct.pay.changed;
  if (options.code?.startsWith("COURIER_PAYMENT_")) return ct.pay.refused;
  switch (kind) {
    case "rate":
      return ct.status.rate;
    // Dois conflitos o servidor nomeia: a parada pendente no "Voltei" e o
    // "Entreguei" barrado pela guarda do codigo. O segundo so chega aqui
    // quando a tela nao mostrou o campo (aba velha, view de antes da
    // liberacao) — e ai a frase tem de dizer o que falta, nao "isso mudou".
    // Um conflito novo cai na frase generica em vez de virar uma frase
    // inventada sobre um estado que esta tela nao conhece.
    case "conflict":
      if (options.code === STOPS_PENDING_CODE) return ct.status.returnPending;
      if (options.code === DELIVERY_CODE_REQUIRED) return ct.code.required;
      if (options.code === ATTEMPT_STALE_CODE) return ct.command.stale;
      if (options.code === CLIENT_OUTDATED_CODE) return ct.command.outdated;
      return ct.status.conflict;
    case "unusable":
      // O servidor descartou a posicao. Nao ha o que dizer ao motoboy: ele
      // nao pode consertar a coordenada do aparelho dele.
      return ct.status.other;
    case "network":
      return ct.status.network;
    case "unavailable":
      return ct.status.unavailable;
    case "malformed":
      return ct.status.malformed;
    case "gone":
      return ct.gone.title;
    default:
      return ct.status.other;
  }
}

/**
 * A FRASE DE CADA RECUSA DO CODIGO — e o que ela AUTORIZA a fazer em seguida.
 *
 * Tres desfechos, tres acoes diferentes do lado de ca da porta: errou e ainda
 * pode tentar, a tentativa nao foi cobrada e tocar de novo resolve, ou acabou
 * e a unica saida e a loja. Por isso a funcao devolve mais que texto:
 *
 *   `locked` .... o campo para de aceitar dedo, porque o servidor parou de
 *                 aceitar codigo. Continuar oferecendo "Conferir" seria
 *                 oferecer um caminho que nao existe mais.
 *   `clears` .... o digito errado apaga o campo, porque o gesto de quem errou
 *                 seis digitos ditados e redigitar os seis, nao cacar o
 *                 errado. Uma recusa que NAO foi culpa do que ele digitou
 *                 (rede, tentativa nao cobrada) preserva o que ele escreveu:
 *                 fazer ele redigitar ali seria castigo por um erro alheio.
 *
 * A CONTAGEM SO APARECE QUANDO O SERVIDOR A MANDA (`restantes`). Sem ela a
 * frase e a curta — dizer "resta 1 tentativa" por conta propria numa entrega
 * que ainda tinha tres e a mesma invencao do "R$ 0,00".
 */
export function codeMessage(
  code: string | null,
  kind: CourierRunFailureKind,
  restantes: number | null,
): Readonly<{ text: string; locked: boolean; clears: boolean }> {
  switch (code) {
    case DELIVERY_CODE_WRONG:
      // `restantes: 0` e o proprio servidor dizendo que esta foi a ultima: ele
      // ja devolve a frase da loja nesse caso, e a tela nao pode continuar
      // convidando para uma tentativa que nao existe mais.
      return restantes === 0
        ? { text: ct.code.locked, locked: true, clears: true }
        : {
            text:
              restantes === null ? ct.code.wrong : ct.code.wrongLeft(restantes),
            locked: false,
            clears: true,
          };
    case DELIVERY_CODE_LOCKED:
      return { text: ct.code.locked, locked: true, clears: true };
    case DELIVERY_CODE_RETRY:
      return { text: ct.code.retry, locked: false, clears: false };
    case DELIVERY_CODE_REQUIRED:
      return { text: ct.code.required, locked: false, clears: false };
    default:
      // Nao foi o codigo que o servidor recusou — foi outra recusa (a
      // tentativa velha, o limite de envios). O que ele digitou fica. A queda
      // de rede nem chega aqui: ela e incerta, nao recusa (`uncertainFailure`).
      return {
        text: failureMessage(kind, { code }),
        locked: false,
        clears: false,
      };
  }
}

/**
 * A FALHA QUE NAO E DESFECHO (Entregas V3 3.3): rede, timeout, 5xx, o
 * `IDEMPOTENCY_COMMAND_PENDING` do kernel, a resposta 2xx que nao se le e a
 * excecao sem status. Nenhuma delas prova que o servidor NAO gravou — o
 * comando fica incerto, com o envelope intacto, ate a conferencia. Qualquer
 * outra (4xx com codigo de dominio, 429, 404) e a resposta do servidor.
 */
export function uncertainFailure(
  kind: CourierRunFailureKind,
  code: string | null = null,
  status = 0,
): boolean {
  return (
    code === COMMAND_PENDING_CODE ||
    kind === "network" ||
    kind === "unavailable" ||
    kind === "malformed" ||
    (kind === "other" && code === null && status === 0)
  );
}

/** So entradas do pagamento; revisao da rota e rascunhos de outra parada nao entram. */
function paymentConfirmation(
  stop: CourierStop,
  draft: DeclarationDraft,
  doorV2: boolean,
): string {
  return JSON.stringify([
    doorV2,
    stop.payment,
    draft?.stopId === stop.deliveryId ? draft : null,
  ]);
}

function clearForStop<T extends { stopId: string }>(
  held: T | null,
  stopId: string,
): T | null {
  return held?.stopId === stopId ? null : held;
}

export function reduce(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "journey-open":
      return {
        ...state,
        completion: null,
        sheet: null,
        journey: {
          id: action.id,
          data: null,
          loading: true,
          error: null,
          leg: "all",
          source: "planned",
          mapFailed: false,
        },
      };
    case "journey-loaded":
      return state.journey?.id !== action.id
        ? state
        : {
            ...state,
            journey: {
              ...state.journey,
              data: action.data,
              loading: false,
              error: null,
              source: state.journey.data
                ? state.journey.source
                : action.data.observed.completeness === "none"
                  ? "planned"
                  : "observed",
            },
          };
    case "journey-failed":
      return state.journey?.id !== action.id
        ? state
        : {
            ...state,
            journey: { ...state.journey, loading: false, error: action.error },
          };
    case "journey-close":
      return { ...state, journey: null };
    case "journey-leg":
      return state.journey
        ? {
            ...state,
            journey: { ...state.journey, leg: action.leg, mapFailed: false },
          }
        : state;
    case "journey-source":
      return state.journey
        ? {
            ...state,
            journey: {
              ...state.journey,
              source: action.source,
              mapFailed: false,
            },
          }
        : state;
    case "journey-map-failed":
      return state.journey
        ? { ...state, journey: { ...state.journey, mapFailed: true } }
        : state;
    case "tracking-busy":
      return { ...state, trackingBusy: action.busy };
    case "tracking-updated":
      return {
        ...state,
        trackingBusy: false,
        view: state.view ? { ...state.view, tracking: action.tracking } : null,
      };
    case "snapshot":
      /*
       * A LEITURA SO ENTRA SE FOR DESTA GERACAO E NAO FOR MAIS VELHA QUE A
       * TELA — e, entrando, nunca toca em `commands` (V3-SYN02).
       */
      if (action.generation !== state.sync.generation || state.phase === "gone")
        return state;
      return admissible(state, action.view, action.startedEpoch)
        ? applyView(state, action.view, action.receivedAt)
        : state;
    case "snapshot-reading":
      return action.generation !== state.sync.generation ||
        state.sync.loadingSnapshot === action.on
        ? state
        : { ...state, sync: { ...state.sync, loadingSnapshot: action.on } };
    case "gone":
      return {
        ...state,
        phase: "gone",
        completion: null,
        journey: null,
        trackingBusy: false,
        view: null,
        /*
         * A GERACAO SOBE: tudo o que ainda estiver em voo pertence a um link
         * que nao vale mais, e nada do que voltar reaparece (V3-SYN08).
         */
        sync: {
          ...initialState().sync,
          generation: state.sync.generation + 1,
          connection: "offline",
        },
        commands: [],
        notice: null,
        cardError: null,
        announce: "",
        codeDraft: null,
        codeError: null,
        declarationDraft: null,
        declarationError: null,
        codeOk: null,
        incident: null,
        receipt: null,
        runs: null,
        position: { ...state.position, status: "off" },
        screen: null,
        sheet: null,
        bags: [],
        doorPaid: null,
        toast: null,
        celebrate: null,
      };
    case "connection":
      // "Conectado" so depois de uma revisao observada: o canal de pe sem
      // vista na tela nao prova nada.
      return state.phase === "gone" ||
        (action.connection === "live" && state.sync.revision === null) ||
        state.sync.connection === action.connection
        ? state
        : { ...state, sync: { ...state.sync, connection: action.connection } };
    case "load-failed": {
      // Uma falha que chega depois do "Vencido" e de uma leitura que ja nao
      // importa: a tela de link vencido nao vira "falhou".
      if (state.phase === "gone") return state;
      if (state.view) {
        /*
         * Ja ha uma leitura: ela continua na tela, com a idade dita. Nenhum
         * comando em voo e tocado — a leitura falhou, nao o toque.
         *
         * A REDE CAIDA E ESTADO DA CONEXAO, e nao aviso (Entregas V3 3.6): ela
         * aparece na faixa de conexao ("Sem conexão — mostrando a última
         * leitura") e o aviso da pagina — o desfecho do ultimo toque — fica
         * onde estava. As outras falhas (limite, servidor fora, resposta
         * torta) continuam no aviso.
         */
        return action.kind === "network"
          ? { ...state, sync: { ...state.sync, connection: "offline" } }
          : {
              ...state,
              notice: {
                tone: "error",
                text: failureMessage(action.kind),
              },
            };
      }
      return {
        ...state,
        phase: "failed",
        failure: action.kind,
        notice: null,
      };
    }
    case "tab":
      return state.tab === action.tab
        ? state
        : {
            ...state,
            tab: action.tab,
            completion: null,
            screen: null,
            sheet: null,
          };
    case "navigation-app":
      return state.navigationApp === action.app
        ? state
        : { ...state, navigationApp: action.app };
    case "completion":
      return state.completion === action.completion
        ? state
        : { ...state, completion: action.completion };
    case "period":
      return state.period === action.period
        ? state
        : { ...state, period: action.period };
    case "command-start":
      // Um alvo, um comando: o segundo toque (ou o Enter) com o primeiro em
      // voo nao vira segundo envio (V3-CMD02). Quem chama ja conferiu; esta
      // linha e a garantia de que nenhum caminho escapa.
      return state.phase !== "ready" ||
        !canStart(state, action.envelope.kind, action.envelope.target)
        ? state
        : {
            ...state,
            commands: [
              ...state.commands,
              {
                envelope: action.envelope,
                phase: "sending",
                tries: 1,
                error: null,
              },
            ],
            // Um toque novo e outra tentativa: o erro e o anuncio do anterior
            // saem, e o desfecho deste chega como mudanca no anunciador.
            cardError: null,
            announce: "",
          };
    case "command-response": {
      if (state.phase === "gone") return state;
      const cmd = state.commands.find(
        (entry) => entry.envelope.intentId === action.intentId,
      );
      /*
       * A RESPOSTA DO COMANDO TAMBEM E UMA LEITURA — e passa pela mesma regua.
       * Na regua legada ela e a mais nova possivel (nada pode ter sido
       * respondido depois dela); com revisao, uma leitura mais nova ja na tela
       * continua na tela.
       */
      const next = admissible(state, action.view, state.sync.commandEpoch)
        ? applyView(state, action.view, action.receivedAt)
        : state;
      if (!cmd || cmd.envelope.generation !== state.sync.generation)
        return next;
      /*
       * A FRASE DO DESFECHO NASCE DO ALVO ORIGINAL, e so a seta "Próxima" le
       * a tela que ficou. Uma resposta que chega com outra parada ativa nao
       * anuncia a entrega dessa outra (V3-CMD07).
       */
      const text = successText(cmd.envelope, next.view);
      const continuing =
        cmd.envelope.kind === "code" &&
        state.completion?.stopId === cmd.envelope.target.deliveryId;
      return {
        ...next,
        commands: next.commands.filter((entry) => entry !== cmd),
        sync: { ...next.sync, commandEpoch: next.sync.commandEpoch + 1 },
        notice: continuing ? null : { tone: "info", text },
        cardError: null,
        announce: continuing ? "" : text,
        codeOk:
          cmd.envelope.kind === "code" &&
          observeCommand(next.view, cmd.envelope) === "applied" &&
          next.view?.run.stops.some(
            (stop) =>
              stop.deliveryId === cmd.envelope.target.deliveryId &&
              stop.canDeliver,
          )
            ? { stopId: cmd.envelope.target.deliveryId ?? "" }
            : next.codeOk,
        // O relato aceito sai do rascunho: o cartao passa a acompanhar a
        // ocorrencia, e um segundo "Enviar" seria outro relato.
        incident: cmd.envelope.kind === "incident" ? null : next.incident,
        // A porta concluida (ou corrigida) tambem: a parada relatada guarda
        // rascunho so para a PROXIMA correcao (4.7), que comeca do zero. O
        // rascunho de OUTRA parada fica (V3-CMD07).
        declarationDraft:
          (cmd.envelope.kind === "deliver" ||
            cmd.envelope.kind === "payment") &&
          next.declarationDraft?.stopId === cmd.envelope.target.deliveryId
            ? null
            : next.declarationDraft,
      };
    }
    case "command-reconcile":
    case "command-observed":
    case "command-stale":
    case "command-failed": {
      const cmd = state.commands.find(
        (entry) => entry.envelope.intentId === action.intentId,
      );
      if (!cmd || state.phase === "gone") return state;
      const rest = state.commands.filter((entry) => entry !== cmd);
      const stopId = cmd.envelope.target.deliveryId ?? "";
      if (action.type === "command-reconcile")
        return {
          ...state,
          commands: state.commands.map((entry) =>
            entry === cmd
              ? { ...cmd, phase: "reconciling", tries: cmd.tries + 1 }
              : entry,
          ),
        };
      if (action.type === "command-observed") {
        /*
         * CONFIRMADO POR OBSERVACAO: a view que ja esta na tela (admitida pela
         * regua) mostra o efeito na MESMA tentativa. Nada e reenviado; a frase
         * de sucesso aparece uma vez, como teria aparecido na resposta.
         */
        const text = successText(cmd.envelope, state.view);
        const continuing =
          cmd.envelope.kind === "code" &&
          state.completion?.stopId === cmd.envelope.target.deliveryId;
        return {
          ...state,
          commands: rest,
          notice: continuing ? null : { tone: "info", text },
          cardError: null,
          announce: continuing ? "" : text,
          codeOk:
            cmd.envelope.kind === "code" &&
            observeCommand(state.view, cmd.envelope) === "applied" &&
            state.view?.run.stops.some(
              (stop) =>
                stop.deliveryId === cmd.envelope.target.deliveryId &&
                stop.canDeliver,
            )
              ? { stopId }
              : state.codeOk,
        };
      }
      if (
        action.type === "command-failed" &&
        uncertainFailure(action.kind, action.code ?? null, action.status)
      )
        /*
         * INCERTO: o envelope fica INTACTO (mesma chave, mesmo corpo) e o alvo
         * fica travado mostrando o que foi enviado, ate a conferencia dizer o
         * desfecho. O rascunho nao e tocado — e o codigo errado nao limpa
         * nada, porque nao se sabe se foi errado.
         */
        return {
          ...state,
          commands: state.commands.map((entry) =>
            entry === cmd
              ? {
                  ...cmd,
                  phase: "uncertain",
                  error: { kind: action.kind, code: action.code ?? null },
                }
              : entry,
          ),
          cardError: null,
          announce: ct.command.uncertain,
        };
      if (action.type === "command-stale" && cmd.envelope.kind !== "code") {
        const text = ct.command.stale;
        return {
          ...state,
          commands: rest,
          notice: { tone: "error", text },
          cardError: { kind: cmd.envelope.kind, stopId, text },
          announce: text,
        };
      }
      if (action.type === "command-stale")
        return {
          ...state,
          commands: rest,
          codeError: { stopId, text: ct.command.stale, locked: false },
          announce: ct.command.stale,
        };
      if (cmd.envelope.kind === "code") {
        /*
         * A RECUSA DO CODIGO e da parada, nao da pagina: diz se ainda ha
         * tentativa e pode encerrar o caminho (`codeMessage`).
         */
        const message = codeMessage(
          action.code ?? null,
          action.kind,
          action.restantes ?? null,
        );
        return {
          ...state,
          commands: rest,
          codeError: { stopId, text: message.text, locked: message.locked },
          codeDraft:
            message.clears && state.codeDraft?.stopId === stopId
              ? null
              : state.codeDraft,
          // Anunciado se nao era a primeira viagem: a recusa chegou por uma
          // conferencia, e nao debaixo do Enter que ele acabou de apertar.
          announce: cmd.tries > 1 ? message.text : state.announce,
        };
      }
      const text = failureMessage(action.kind, { code: action.code ?? null });
      // A base mudou no servidor (409): como a recusa local do PAY10, a porta
      // volta ao pagamento para ele conferir o valor novo.
      const rebased =
        cmd.envelope.kind === "deliver" &&
        action.code === "COURIER_PAYMENT_BASIS_CHANGED" &&
        state.doorPaid?.stopId === stopId;
      return {
        ...state,
        commands: rest,
        doorPaid: rebased ? null : state.doorPaid,
        notice: { tone: "error", text },
        // O mesmo erro, no cartao do alvo e no anunciador: a faixa do topo
        // pode estar fora da tela, e a proxima leitura a apaga.
        cardError: { kind: cmd.envelope.kind, stopId, text },
        announce: text,
      };
    }
    case "code-draft":
      /*
       * SO O RASCUNHO MUDA — a recusa anterior fica onde esta.
       *
       * Apagar a frase de erro a cada tecla seria o certo numa tela que
       * redesenha a cada tecla; esta NAO redesenha enquanto ele digita, de
       * proposito (`app.ts`), e o estado passaria a discordar do que esta na
       * tela. A recusa some quando a proxima tentativa responde, que e quando
       * ela deixa de ser verdade.
       */
      return state.codeDraft?.stopId === action.stopId &&
        state.codeDraft.value === action.value
        ? state
        : {
            ...state,
            codeDraft: { stopId: action.stopId, value: action.value },
          };
    case "code-blank":
      // Campo vazio: a tela nem chega a mandar, e gastar uma das cinco
      // tentativas com um POST vazio seria cobrar dele um erro da tela.
      return {
        ...state,
        codeError: {
          stopId: action.stopId,
          text: ct.code.empty,
          locked: false,
        },
      };
    case "code-busy":
      /*
       * O ENTER NAO PODE SER MUDO.
       *
       * O botao "Conferir" fica `disabled` enquanto ha acao em voo, mas o
       * Enter do teclado numerico dispara o `submit` do formulario assim
       * mesmo. Ate 19/09/2026 o caminho ocupado era um `return` calado: ele
       * digitava os seis digitos durante o "Cheguei" (que leva ate 25 s),
       * apertava Enter e NADA acontecia — nem faixa, nem aviso, nem o teclado
       * fechando. Nesta casa nada falha em silencio, entao o ocupado responde
       * com a frase curta do que fazer. Nao trava nada (`locked: false`): o
       * envio anterior termina sozinho e o campo continua dele.
       */
      return {
        ...state,
        codeError: { stopId: action.stopId, text: ct.code.busy, locked: false },
      };
    case "declare-method": {
      /*
       * UM TOQUE ESCOLHE. A escolha e da PARADA: mudar de parada zera a nota
       * digitada (ela era da outra conta), mudar de forma na mesma parada a
       * preserva — quem trocou de "Pix" para "Dinheiro" e voltou nao perde o
       * que digitou. A recusa da nota daquela parada sai, porque a proxima
       * tentativa e outra.
       */
      const draft = state.declarationDraft;
      const same = draft?.stopId === action.stopId;
      if (same && draft.method === action.method)
        return state;
      return {
        ...state,
        doorPaid: clearForStop(state.doorPaid, action.stopId),
        declarationDraft: {
          stopId: action.stopId,
          method: action.method,
          tendered: same ? draft.tendered : null,
        },
        declarationError: clearForStop(state.declarationError, action.stopId),
      };
    }
    case "declare-tendered": {
      // So o texto muda — e a tela NAO redesenha enquanto ele digita (ver
      // `quietly` em `app.ts`), entao a recusa anterior fica onde esta, como no
      // rascunho do codigo.
      const draft = state.declarationDraft;
      const same = draft?.stopId === action.stopId;
      if (same && draft.tendered === action.value)
        return state;
      return {
        ...state,
        doorPaid: clearForStop(state.doorPaid, action.stopId),
        declarationDraft: {
          // O resto do rascunho (a escolha da porta v2) fica.
          ...(same ? draft : null),
          stopId: action.stopId,
          method: same ? draft.method : null,
          tendered: action.value,
        },
      };
    }
    case "declare-invalid":
      // A nota ilegivel nem chega a sair: a recusa e da tela, dentro do cartao,
      // e nada foi mandado ao servidor.
      return {
        ...state,
        declarationError: { stopId: action.stopId, text: action.text },
        // A porta v2: o pagamento que nao fecha volta ao passo do pagamento.
        doorPaid: clearForStop(state.doorPaid, action.stopId),
      };
    case "pay": {
      /*
       * A PORTA v2 (4.3): cada escolha reescreve UM campo do rascunho da
       * parada. Tocar de novo a mesma escolha a desfaz (volta ao padrao);
       * escolher uma forma sai do "nao recebi"/"nao sei". O valor digitado
       * so muda de texto. A recusa anterior da parada sai: e outra tentativa.
       */
      const own =
        state.declarationDraft?.stopId === action.stopId
          ? state.declarationDraft
          : null;
      const draft = own ?? {
        stopId: action.stopId,
        method: null,
        tendered: null,
      };
      const held = (draft as Readonly<Record<string, unknown>>)[action.field];
      return {
        ...state,
        doorPaid: clearForStop(state.doorPaid, action.stopId),
        declarationDraft: {
          ...draft,
          ...(action.field === "method" &&
          (draft.mode === "none" || draft.mode === "unknown")
            ? { mode: null }
            : {}),
          [action.field]:
            action.field === "amount" || held !== action.value
              ? action.value
              : null,
        },
        declarationError: clearForStop(state.declarationError, action.stopId),
      };
    }
    case "inc": {
      /*
       * "TIVE UM PROBLEMA" (4.7): a mesma regra da porta v2 — tocar de novo a
       * mesma escolha a desfaz; trocar o tipo zera o sub-motivo (ele era do
       * outro tipo); a observacao so muda de texto.
       */
      const own: Record<string, unknown> =
        state.incident?.stopId === action.stopId
          ? state.incident
          : { stopId: action.stopId };
      return {
        ...state,
        incident: {
          ...own,
          ...(action.field === "kind" ? { reason: null } : {}),
          [action.field]:
            action.field === "note" || own[action.field] !== action.value
              ? action.value
              : null,
        } as AppState["incident"],
      };
    }
    case "fin":
      return state.phase === "gone" ? state : { ...state, ...action.patch };
    case "notice":
      return { ...state, notice: action.notice };
    case "position-consent":
      return {
        ...state,
        position: {
          ...state.position,
          consent: action.consent,
          status: action.consent ? state.position.status : "off",
          lastSentAt: action.consent ? state.position.lastSentAt : null,
          lastObservedAt: action.consent ? state.position.lastObservedAt : null,
        },
      };
    case "position-status":
      return {
        ...state,
        position: {
          ...state.position,
          status: action.status,
          lastObservedAt:
            action.status === "sent"
              ? (action.observedAt ?? null)
              : action.status === "off"
                ? null
                : state.position.lastObservedAt,
          lastSentAt:
            action.status === "sent"
              ? (action.at ?? state.position.lastSentAt)
              : action.status === "off"
                ? null
                : state.position.lastSentAt,
        },
      };
    /* ── PORTAL v2: so tela; nenhuma destas toca comando ou view ── */
    case "screen":
      return (action.screen !== null && state.phase !== "ready") ||
        (state.screen?.type === action.screen?.type &&
          state.screen?.id === action.screen?.id)
        ? state
        : {
            ...state,
            screen: action.screen,
            sheet: null,
            // Sair da porta desarma o que ela montou so para ela.
            completion: action.screen ? state.completion : null,
          };
    case "sheet":
      return state.sheet?.type === action.sheet?.type &&
        state.sheet?.id === action.sheet?.id
        ? state
        : { ...state, sheet: action.sheet };
    case "nav-remember":
      return state.navRemember === action.on
        ? state
        : { ...state, navRemember: action.on };
    case "bag":
      return {
        ...state,
        bags: state.bags.includes(action.id)
          ? state.bags.filter((id) => id !== action.id)
          : [...state.bags, action.id],
      };
    case "depart":
      return state.departed.includes(action.key)
        ? state
        : {
            ...state,
            bags: [],
            departed: [...state.departed, action.key].slice(-DEPARTED_LIMIT),
          };
    case "door-paid": {
      if ((state.doorPaid?.stopId ?? null) === action.stopId) return state;
      const paid = action.stopId
        ? state.view?.run.stops.find(
            (stop) => stop.deliveryId === action.stopId,
          )
        : null;
      return {
        ...state,
        doorPaid: paid
          ? {
              stopId: paid.deliveryId,
              confirmation: paymentConfirmation(
                paid,
                state.declarationDraft,
                state.view?.doorV2 === true,
              ),
            }
          : null,
        // A recusa do passo que ele acabou de fechar nao e mais verdade.
        declarationError:
          paid && state.declarationError?.stopId === paid.deliveryId
            ? null
            : state.declarationError,
      };
    }
    case "shake":
      return { ...state, shake: state.shake + 1 };
    case "toast":
      return state.toast === action.toast
        ? state
        : { ...state, toast: action.toast };
    case "celebrate":
      return state.celebrate === action.celebrate
        ? state
        : { ...state, celebrate: action.celebrate };
    default:
      return state;
  }
}

/**
 * A FRASE DA FAIXA DE CONEXAO — ou nada. `nowPerf` e o relogio da pagina
 * (`performance.now()`), o mesmo de `lastSyncedAt`.
 */
export function connectionLabel(state: AppState, nowPerf: number): string {
  const { connection, revision, lastSyncedAt } = state.sync;
  if (connection === "live")
    return revision === null ? "" : legacyConnectionText.live;
  if (connection === "reconnecting") return legacyConnectionText.reconnecting;
  if (connection === "offline") return legacyConnectionText.offline;
  return connection === "polling" && lastSyncedAt !== null
    ? legacyConnectionText.updated(Math.floor((nowPerf - lastSyncedAt) / 60_000))
    : "";
}

/**
 * A REGUA: esta view pode substituir a que esta na tela?
 *
 *   - as duas com revisao: so se nao for MENOR (vale entre corridas tambem —
 *     o contador e do entregador, nao da corrida). E o que fecha a leitura
 *     que comecou depois mas leu uma replica atrasada (V3-SYN03);
 *   - a tela com revisao e a view sem: uma API mais antiga respondeu depois
 *     de uma mais nova, no meio de um deploy — fica a mais nova;
 *   - senao, a regua LEGADA: a leitura que saiu antes da ultima resposta de
 *     comando e mais velha que ela (V3-SYN01 contra a API de hoje).
 */
export function admissible(
  state: AppState,
  view: CourierRunView,
  startedEpoch: number,
): boolean {
  const revision = view.sync?.revision ?? null;
  const current = state.sync.revision;
  if (revision !== null && current !== null) return revision >= current;
  if (revision === null && current !== null) return false;
  return startedEpoch >= state.sync.commandEpoch;
}

/**
 * A VIEW ADMITIDA ENTRA. Nunca toca em `commands`: o que esta em voo continua
 * em voo, com o "Enviando…" e os botoes apagados (V3-SYN02).
 */
function applyView(
  state: AppState,
  view: CourierRunView,
  receivedAt: number,
): AppState {
  const runId = view.run.id ?? null;
  /*
   * OUTRA CORRIDA, NENHUM RASCUNHO. O link dura mais que a corrida; os seis
   * digitos e a nota digitados na anterior nao sao da nova (V3-RUN02). So
   * compara quando as DUAS pontas sabem a corrida — uma API antiga (sem `id`)
   * nao e "outra corrida", e apagar o que ele digitou por isso seria castigo.
   */
  const otherRun =
    state.sync.runId !== null && runId !== null && runId !== state.sync.runId;
  const keep = <T extends Readonly<{ stopId: string }> | null>(
    held: T,
    stillAsks: (stop: CourierStop) => boolean,
  ): T =>
    otherRun ? (null as T) : keepForStop(held, state.view, view, stillAsks);
  /*
   * O PAGAMENTO MUDOU DEPOIS DO "RECEBI" (PAY10, Portal v2): mesmo com o
   * total igual, outra forma, nota ou base exige nova conferencia. So o
   * aceite local cai; comandos ja enviados conservam o envelope original.
   */
  const declarationDraft = keep(state.declarationDraft, needsDeclaration);
  const paidBefore = otherRun ? null : state.doorPaid;
  const paymentChanged = paidBefore
    ? view.run.stops.find(
        (stop) =>
          stop.deliveryId === paidBefore.stopId &&
          stop.canDeliver &&
          paymentConfirmation(
            stop,
            declarationDraft,
            view.doorV2 === true,
          ) !== paidBefore.confirmation,
      )
    : undefined;
  return {
    ...state,
    phase: "ready",
    view,
    receivedAt,
    failure: null,
    sync: {
      ...state.sync,
      revision: view.sync?.revision ?? null,
      runId,
      lastSyncedAt: receivedAt,
      // A leitura chegou: "sem conexao" acabou. O estado do canal (ao vivo,
      // reconectando) e dele, e uma leitura nao o apaga.
      connection:
        state.sync.connection === "offline" ||
        state.sync.connection === "connecting"
          ? "polling"
          : state.sync.connection,
    },
    /*
     * O AVISO DA PAGINA E O DESFECHO DO ULTIMO TOQUE, e a conexao tem faixa
     * propria (3.6): com revisao, uma leitura NAO o apaga — com o canal, a
     * leitura que o proprio toque acorda chegaria logo depois dele e o
     * sumiria da tela. Contra a API sem revisao, como sempre: a leitura boa
     * apaga o aviso (o de sucesso nasce depois desta linha, em
     * `command-response`).
     */
    notice: view.sync ? state.notice : null,
    announce: correctedAddress(state.view, view) ?? state.announce,
    goneBranch: { name: view.branch.name, phone: view.branch.phone },
    /*
     * A PARADA QUE NAO PEDE MAIS CODIGO NAO GUARDA RASCUNHO NEM RECUSA.
     *
     * `requiresCode` cai sozinho quando ele acerta e quando a loja libera
     * — e nos dois casos o campo sai da tela. Um rascunho sobrevivente
     * seria meia duzia de digitos guardados na memoria da aba sem nada que
     * os use; uma recusa sobrevivente seria a frase "Código errado"
     * debaixo de um botao "Entreguei" que ja funciona.
     */
    codeDraft: keep(state.codeDraft, requiresCode),
    codeError: keep(state.codeError, requiresCode),
    /*
     * A MESMA REGRA PARA O SELETOR: a parada que deixou de pedir
     * declaracao (o toque foi aceito e `declared` chegou, ou a loja
     * acertou) nao guarda escolha nem recusa. Enquanto ela ainda pede —
     * inclusive depois de um toque que FALHOU na rede — a escolha fica, e
     * a retentativa a leva de novo.
     */
    declarationDraft,
    declarationError: paymentChanged
      ? { stopId: paymentChanged.deliveryId, text: ct.pay.changed }
      : keep(state.declarationError, needsDeclaration),
    codeOk: keep(state.codeOk, (stop) => stop.canDeliver && !stop.requiresCode),
    incident: otherRun ? null : state.incident,
    /*
     * A SAIDA NOVA COMECA PELA SAIDA (Portal v2, V3-RUN02): a porta, o detalhe
     * ou a folha abertos eram da corrida anterior — a tela volta para "Agora",
     * onde a corrida nova se apresenta.
     */
    screen: otherRun ? null : state.screen,
    sheet: otherRun ? null : state.sheet,
    /*
     * A PORTA v2: o pagamento confirmado no passo 2 vale so enquanto a mesma
     * parada, na mesma tentativa, ainda pode ser concluida. As sacolas
     * marcadas sao da saida que estava na tela.
     */
    doorPaid: paymentChanged
      ? null
      : keep(state.doorPaid, (stop) => stop.canDeliver),
    bags: otherRun ? [] : state.bags,
    /*
     * O ERRO DO TOQUE NAO E APAGADO POR UMA LEITURA (15.1): fica enquanto o
     * alvo ainda pede aquele toque — a parada que ainda chega/entrega (ou
     * cuja declaracao ainda se corrige, 4.7), a volta que ainda pode ser
     * relatada.
     */
    cardError:
      state.cardError &&
      !otherRun &&
      (state.cardError.kind === "return"
        ? view.run.canReturn
        : view.run.stops.some(
            (stop) =>
              stop.deliveryId === state.cardError?.stopId &&
              (stop.canArrive ||
                stop.canDeliver ||
                stop.payment?.declaration?.correctable),
          ))
        ? state.cardError
        : null,
  };
}

/**
 * Um rascunho ou uma recusa so sobrevive enquanto a PARADA dele continuar
 * pedindo (codigo, ou declaracao) na view que o servidor acabou de mandar —
 * e enquanto for a MESMA TENTATIVA: a entrega que voltou para a rua numa
 * tentativa nova nao herda o que foi digitado na anterior. Sem tentativa
 * numa das pontas (API antiga), vale so a entrega, como sempre.
 */
function keepForStop<T extends Readonly<{ stopId: string }> | null>(
  held: T,
  before: CourierRunView | null,
  view: CourierRunView,
  stillAsks: (stop: CourierStop) => boolean,
): T {
  if (!held) return held;
  const stop = view.run.stops.find(
    (candidate) => candidate.deliveryId === held.stopId,
  );
  const was = before?.run.stops.find(
    (candidate) => candidate.deliveryId === held.stopId,
  )?.attempt;
  const now = stop?.attempt;
  const sameAttempt =
    !was || !now || (was.no === now.no && was.runId === now.runId);
  return (stop && stillAsks(stop) && sameAttempt ? held : null) as T;
}

/**
 * O ENDERECO QUE A LOJA CORRIGIU COM ELE NA RUA (4.6, V3-INC02; dito no
 * incremento 7, V3-UX07): a parada que ganhou AGORA a ocorrencia resolvida com
 * `ADDRESS_CORRECTED` vai ao anunciador uma vez — e para onde ele vai que
 * mudou. Na primeira leitura nao ha "agora": o cartao ja diz.
 */
function correctedAddress(
  before: CourierRunView | null,
  after: CourierRunView,
): string | null {
  if (!before) return null;
  const fixedIn = (view: CourierRunView) =>
    view.run.stops.flatMap((stop) =>
      (stop.incidents ?? [])
        .filter((entry) => entry.resolution === "ADDRESS_CORRECTED")
        .map((entry) => [entry.id, stop.code] as const),
    );
  const seen = new Set(fixedIn(before).map(([id]) => id));
  const fresh = fixedIn(after).find(([id]) => !seen.has(id));
  return fresh ? ct.inc.fixed(fresh[1]) : null;
}

const requiresCode = (stop: CourierStop) => stop.requiresCode;
const needsDeclaration = (stop: CourierStop) =>
  stop.payment?.needsDeclaration === true ||
  // A porta v2 (4.3): toda porta com dinheiro guarda o rascunho enquanto a
  // parada ainda pode ser concluida — ou, relatada, ainda se corrige (4.7).
  (doorDue(stop) !== null &&
    (stop.canDeliver || stop.payment?.declaration?.correctable === true));

/** A frase do toque que deu certo — do alvo que foi tocado. */
function successText(
  envelope: CommandEnvelope,
  view: CourierRunView | null,
): string {
  switch (envelope.kind) {
    case "arrive":
      return ct.status.arriveOk;
    case "code":
      return ct.code.ok;
    case "return":
      return ct.status.returnOk;
    case "incident":
      return ct.inc.sent;
    case "ack":
      return ct.inc.ackOk;
    case "payment":
      return ct.pay.fixed;
    default: {
      // "Próxima" e a seta para onde ir, lida da tela que ficou; a entrega
      // anunciada e sempre a do envelope.
      const next = view ? nextOpenStop(view) : null;
      return next
        ? ct.status.deliverOkNext(
            envelope.target.code,
            next.code,
            next.neighborhood,
          )
        : ct.status.deliverOkLast(
            envelope.target.code,
            view?.run.canReturn ?? false,
          );
    }
  }
}

const unresolved = (command: ActiveCommand) =>
  command.phase !== "confirmed" && command.phase !== "refused";

/** O comando em voo daquele tipo naquela entrega (`null` = qualquer uma). */
export function commandFor(
  state: AppState,
  kind: CommandKind,
  deliveryId: string | null,
): ActiveCommand | null {
  return (
    state.commands.find(
      (command) =>
        command.envelope.kind === kind &&
        (deliveryId === null ||
          command.envelope.target.deliveryId === deliveryId),
    ) ?? null
  );
}

/**
 * PODE COMECAR? Nao com um comando ainda viajando ou sendo conferido, nem com
 * outro sem desfecho no mesmo alvo; e o "Voltei" espera todo "Entreguei" sem
 * desfecho. E o antigo `busy !== null`, agora derivado do que esta em voo.
 */
export function canStart(
  state: AppState,
  kind: CommandKind,
  target: CommandTarget,
): boolean {
  return state.commands.every(
    (command) =>
      command.phase !== "sending" &&
      command.phase !== "reconciling" &&
      !(
        unresolved(command) &&
        ((command.envelope.target.deliveryId === target.deliveryId &&
          command.envelope.target.runId === target.runId &&
          command.envelope.target.attempt === target.attempt) ||
          (kind === "return" && command.envelope.kind === "deliver"))
      ),
  );
}

/** O alvo de um toque, lido da view na tela no instante do gesto. */
export function commandTarget(
  view: CourierRunView | null,
  kind: CommandKind,
  deliveryId: string,
): CommandTarget {
  const stop = view?.run.stops.find((entry) => entry.deliveryId === deliveryId);
  return kind === "return"
    ? { deliveryId, runId: view?.run.id ?? null, attempt: null, code: "" }
    : {
        deliveryId,
        // A corrida DA PARADA quando a API a diz (inclusive nula: a parada
        // ainda sem saida nao e da corrida que esta na rua).
        runId: stop?.attempt ? stop.attempt.runId : (view?.run.id ?? null),
        attempt: stop?.attempt?.no ?? null,
        code: stop?.code ?? "",
      };
}

/**
 * A TENTATIVA QUE VAI NO ENVELOPE — ou `null` para o envelope legado.
 *
 * Decidida pelo que a VIEW anuncia, e nunca por palpite: a API que manda
 * `sync` (Entregas V3) e, na parada, `attempt` aceita a corrida e a tentativa
 * no corpo; uma API anterior recusaria esses campos (400 de campo a mais), e
 * para ela o comando sai exatamente como antes. O "Voltei" e da corrida: vai
 * com `run.id` quando a view V3 tem uma.
 */
export function commandIdentity(
  view: CourierRunView | null,
  kind: CommandKind,
  deliveryId: string,
): CommandIdentity | null {
  if (!view?.sync) return null;
  if (kind === "return") return { runId: view.run.id ?? null, attempt: null };
  const attempt = view.run.stops.find(
    (entry) => entry.deliveryId === deliveryId,
  )?.attempt;
  return attempt ? { runId: attempt.runId, attempt: attempt.no } : null;
}

/**
 * PREPARAR O COMANDO — puro: o mesmo gesto, a mesma tela e a mesma intencao
 * produzem o mesmo envelope. Chave (`commandKey`) e corpo (`commandBody`) sao
 * os do envelope v2 quando a view anuncia a tentativa, e os de antes, byte a
 * byte, quando nao. O corpo e congelado e serializado AQUI, uma vez: nenhum
 * rascunho o altera depois do toque, e todo reenvio leva os mesmos bytes.
 * `deliveryId` do "Voltei" e a ultima parada da rota (a chave legada dele).
 */
export function buildEnvelope(
  state: AppState,
  input: Readonly<{ kind: CommandKind; deliveryId: string; body: CommandBody }>,
  intentId: string,
): CommandEnvelope {
  const { kind } = input;
  /*
   * OS COMANDOS DO 4.7 SO EXISTEM NO ENVELOPE v2. O relato da corrida
   * (`deliveryId: "run"`) e o "Entendi" (alvo = a ocorrencia) nao tem
   * tentativa de parada: valem a corrida da tela e a tentativa 0 — a chave
   * `courier.v2.incident.<corrida>.run.0.<gesto>` que o servidor confere. O
   * corpo do "Entendi" e so dele (intencao e numero da instrucao).
   */
  const identity =
    commandIdentity(state.view, kind, input.deliveryId) ??
    (kind === "incident" || kind === "ack"
      ? { runId: state.view?.run.id ?? null, attempt: 0 }
      : null);
  // A porta v2 (4.3) e os comandos do 4.7: a intencao vai no corpo tambem —
  // e o ultimo pedaco da chave, e o servidor confere os dois.
  const body = commandBody(
    kind,
    kind === "ack" ? null : identity,
    input.body &&
      (kind === "incident" || kind === "ack" || "paymentBasis" in input.body)
      ? { ...input.body, intentId }
      : input.body,
  );
  return Object.freeze({
    intentId,
    kind,
    target: Object.freeze(commandTarget(state.view, kind, input.deliveryId)),
    key: commandKey(kind, input.deliveryId, intentId, identity),
    body: body === null ? null : (Object.freeze({ ...body }) as CommandBody),
    json: body === null ? null : JSON.stringify(body),
    baseRevision: state.sync.revision,
    generation: state.sync.generation,
  });
}

/**
 * A CONFERENCIA SEM REDE (Entregas V3 3.3): o que a view ADMITIDA diz sobre um
 * comando incerto.
 *
 *   applied .. o efeito esta la, na MESMA tentativa: confirmado por
 *              observacao, nada e reenviado;
 *   stale .... a parada saiu da vista, foi cancelada ou ja e outra tentativa ou
 *              corrida (o "Voltei", outra corrida): a intencao nao vale mais, e
 *              reenvia-la seria atingir outra coisa;
 *   unknown .. nada prova nem desmente — so o reenvio do MESMO envelope
 *              responde, pelo recibo do servidor.
 *
 * Sem tentativa numa das pontas (API antiga) a comparacao e so pela entrega.
 */
export function observeCommand(
  view: CourierRunView | null,
  envelope: CommandEnvelope,
): "applied" | "stale" | "unknown" {
  if (!view) return "unknown";
  const { target, kind, intentId } = envelope;
  const sent = envelope.body as Readonly<{
    instructionSeq?: number;
    paymentBasis?: Readonly<{ declarationRevision?: number | null }>;
  }> | null;
  if (kind === "return") {
    // O retorno de outra corrida não confirma a intenção ainda incerta desta.
    if (target.runId !== null && view.run.id && view.run.id !== target.runId)
      return "stale";
    return view.run.courierReportedReturnAt || view.run.returnedAt
      ? "applied"
      : "unknown";
  }
  /*
   * O "ENTENDI" E O RELATO DA CORRIDA (4.7) nao tem parada: quem decide e a
   * ocorrencia na vista — a que ja traz a intencao do relato, ou a instrucao
   * que ele confirmou (outra instrucao no lugar: a intencao nao vale mais).
   */
  if (kind === "ack" || target.deliveryId === "run") {
    const all = [
      ...(view.run.incidents ?? []),
      ...view.run.stops.flatMap((stop) => stop.incidents ?? []),
    ];
    if (kind === "incident")
      return all.some((entry) => entry.intentId === intentId)
        ? "applied"
        : view.run.id !== target.runId
          ? "stale"
          : "unknown";
    const said = all.find(
      (entry) => entry.id === target.deliveryId,
    )?.instruction;
    return said?.seq !== sent?.instructionSeq
      ? "stale"
      : said?.acked
        ? "applied"
        : "unknown";
  }
  const stop = view.run.stops.find(
    (entry) => entry.deliveryId === target.deliveryId,
  );
  if (
    !stop ||
    stop.status === "CANCELLED" ||
    (target.attempt !== null &&
      stop.attempt &&
      (stop.attempt.no !== target.attempt ||
        stop.attempt.runId !== target.runId))
  )
    return "stale";
  const done =
    kind === "arrive"
      ? stop.arrivedAt !== null
      : kind === "code"
        ? !stop.requiresCode
        : kind === "incident"
          ? stop.incidents?.some((entry) => entry.intentId === intentId)
          : kind === "payment"
            ? // A correcao gravada e uma revisao ACIMA da que ele via.
              (stop.payment?.declaration?.revision ?? 0) >
              (sent?.paymentBasis?.declarationRevision ?? 0)
            : stop.courierReportedDeliveredAt !== null;
  return done ? "applied" : "unknown";
}
