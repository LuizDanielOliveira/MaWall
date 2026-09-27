/**
 * O ESTADO DA PAGINA, e as unicas transicoes que ele aceita.
 *
 * Reducer puro: `app.ts` despacha, `render.ts` desenha. Nada aqui toca DOM,
 * rede ou relogio — e por isso que "404 vira Vencido" e "429 vira a frase de
 * espera" sao provaveis sem navegador.
 *
 * NENHUM ESTADO OTIMISTA. Um toque em "Entreguei" nao marca a parada: ele poe
 * a acao em voo (`busy`), e a parada so muda quando a view devolvida pelo
 * servidor chega em `view`. Falhou, a tela continua exatamente como estava,
 * com um aviso por cima.
 */

import {
  DELIVERY_CODE_LOCKED,
  DELIVERY_CODE_REQUIRED,
  DELIVERY_CODE_RETRY,
  DELIVERY_CODE_WRONG,
  STOPS_PENDING_CODE,
  type CourierDeclaredMethod,
  type CourierRunFailureKind,
  type CourierRunView,
  type CourierStop,
} from "./api.ts";
import type { DeclarationDraft, Period } from "./model.ts";
import { ct } from "./strings.ts";
import type { CourierJourney, CourierTracking } from "./journey-types.ts";

export type Tab = "agora" | "hoje" | "posicao";

export const TABS: readonly Tab[] = ["agora", "hoje", "posicao"];

export type Notice = Readonly<{ tone: "error" | "info"; text: string }> | null;

export type PositionStatus =
  "off" | "locating" | "waiting" | "sent" | "denied" | "unsupported" | "failed";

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
export type DeclarationError = Readonly<{ stopId: string; text: string }> | null;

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
  period: Period;
  /** Id da acao em voo (`arrive:<id>`, `deliver:<id>`, `return`) ou null. */
  busy: string | null;
  notice: Notice;
  position: Readonly<{
    consent: boolean;
    status: PositionStatus;
    /** `performance.now()` do ultimo envio bem-sucedido. */
    lastSentAt: number | null;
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
   * TOQUE: `action-failed` nao o apaga, entao a retentativa manda a MESMA
   * declaracao com a MESMA chave — que e o que o recibo do servidor espera.
   */
  declarationDraft: DeclarationDraft;
  declarationError: DeclarationError;
}>;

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
  | Readonly<{
      type: "view";
      view: CourierRunView;
      receivedAt: number;
      /**
       * A frase de SUCESSO do relato que trouxe esta view (`ct.status.*Ok`),
       * quando ela veio de um toque. Uma leitura de rotina nao traz nenhuma.
       */
      success?: string | null;
    }>
  | Readonly<{
      type: "load-failed";
      kind: CourierRunFailureKind;
      retryAfterSeconds?: number | null;
    }>
  | Readonly<{ type: "gone" }>
  | Readonly<{ type: "tab"; tab: Tab }>
  | Readonly<{ type: "period"; period: Period }>
  | Readonly<{ type: "busy"; id: string | null }>
  | Readonly<{
      type: "action-failed";
      kind: CourierRunFailureKind;
      retryAfterSeconds?: number | null;
      /** O `code` que o servidor declarou, quando declarou um. */
      code?: string | null;
    }>
  | Readonly<{ type: "code-draft"; stopId: string; value: string }>
  | Readonly<{ type: "code-blank"; stopId: string }>
  | Readonly<{ type: "code-busy"; stopId: string }>
  | Readonly<{
      type: "code-failed";
      stopId: string;
      kind: CourierRunFailureKind;
      /** O `code` que o servidor declarou, quando declarou um. */
      code?: string | null;
      /** As tentativas restantes, quando o servidor as CONTOU. */
      restantes?: number | null;
    }>
  | Readonly<{
      type: "declare-method";
      stopId: string;
      method: CourierDeclaredMethod;
    }>
  | Readonly<{ type: "declare-tendered"; stopId: string; value: string }>
  | Readonly<{ type: "declare-invalid"; stopId: string; text: string }>
  | Readonly<{ type: "notice"; notice: Notice }>
  | Readonly<{ type: "position-consent"; consent: boolean }>
  | Readonly<{ type: "position-status"; status: PositionStatus; at?: number }>;

export function initialState(
  input: Readonly<{
    tab?: Tab;
    consent?: boolean;
    goneBranch?: BranchCache | null;
  }> = {},
): AppState {
  return {
    journey: null,
    trackingBusy: false,
    phase: "loading",
    view: null,
    receivedAt: 0,
    failure: null,
    tab: input.tab ?? "agora",
    period: "today",
    busy: null,
    notice: null,
    position: {
      consent: input.consent ?? false,
      status: "off",
      lastSentAt: null,
    },
    goneBranch: input.goneBranch ?? null,
    codeDraft: null,
    codeError: null,
    declarationDraft: null,
    declarationError: null,
  };
}

export function isTab(value: string | null | undefined): value is Tab {
  return TABS.includes(value as Tab);
}

/** A frase de cada falha — honesta, curta, e com o que fazer. */
export function failureMessage(
  kind: CourierRunFailureKind,
  options: Readonly<{ stale?: boolean; code?: string | null }> = {},
): string {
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
      return ct.status.conflict;
    case "unusable":
      // O servidor descartou a posicao. Nao ha o que dizer ao motoboy: ele
      // nao pode consertar a coordenada do aparelho dele.
      return ct.status.other;
    case "network":
      return options.stale ? ct.status.networkStale : ct.status.network;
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
      // Nao foi o codigo que o servidor recusou — foi a viagem. A frase e a
      // mesma dos outros toques que nao chegaram, e o que ele digitou fica.
      return {
        text:
          kind === "network" || kind === "other"
            ? ct.status.actionFailed
            : failureMessage(kind),
        locked: false,
        clears: false,
      };
  }
}

export function reduce(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "journey-open":
      return {
        ...state,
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
    case "view":
      return {
        ...state,
        phase: "ready",
        view: action.view,
        receivedAt: action.receivedAt,
        failure: null,
        busy: null,
        /*
         * Uma leitura boa apaga o aviso de "sem conexao"; um aviso de erro de
         * acao ja foi lido e tambem sai — a tela nova e a resposta.
         *
         * O UNICO AVISO QUE SOBREVIVE A ESTA LINHA e o que NASCE dela: ate
         * 19/09/2026 o sucesso era o unico desfecho mudo do portal (so o erro
         * ganhava faixa), porque a view da resposta chegava aqui e zerava o
         * aviso sem por nada no lugar. Zerar continua certo — o que faltava era
         * a frase do proprio relato, que vem junto com a view que o provou.
         */
        notice: action.success ? { tone: "info", text: action.success } : null,
        goneBranch: {
          name: action.view.branch.name,
          phone: action.view.branch.phone,
        },
        /*
         * A PARADA QUE NAO PEDE MAIS CODIGO NAO GUARDA RASCUNHO NEM RECUSA.
         *
         * `requiresCode` cai sozinho quando ele acerta e quando a loja libera
         * — e nos dois casos o campo sai da tela. Um rascunho sobrevivente
         * seria meia duzia de digitos guardados na memoria da aba sem nada que
         * os use; uma recusa sobrevivente seria a frase "Código errado"
         * debaixo de um botao "Entreguei" que ja funciona.
         */
        codeDraft: keepForStop(state.codeDraft, action.view, requiresCode),
        codeError: keepForStop(state.codeError, action.view, requiresCode),
        /*
         * A MESMA REGRA PARA O SELETOR: a parada que deixou de pedir
         * declaracao (o toque foi aceito e `declared` chegou, ou a loja
         * acertou) nao guarda escolha nem recusa. Enquanto ela ainda pede —
         * inclusive depois de um toque que FALHOU na rede — a escolha fica, e
         * a retentativa a leva de novo.
         */
        declarationDraft: keepForStop(
          state.declarationDraft,
          action.view,
          needsDeclaration,
        ),
        declarationError: keepForStop(
          state.declarationError,
          action.view,
          needsDeclaration,
        ),
      };
    case "gone":
      return {
        ...state,
        phase: "gone",
        journey: null,
        trackingBusy: false,
        view: null,
        busy: null,
        notice: null,
        codeDraft: null,
        codeError: null,
        declarationDraft: null,
        declarationError: null,
        position: { ...state.position, status: "off" },
      };
    case "load-failed": {
      if (state.view) {
        // Ja ha uma leitura: ela continua na tela, com a idade dita.
        return {
          ...state,
          busy: null,
          notice: {
            tone: "error",
            text: failureMessage(action.kind, { stale: true }),
          },
        };
      }
      return {
        ...state,
        phase: "failed",
        failure: action.kind,
        busy: null,
        notice: null,
      };
    }
    case "tab":
      return state.tab === action.tab ? state : { ...state, tab: action.tab };
    case "period":
      return state.period === action.period
        ? state
        : { ...state, period: action.period };
    case "busy":
      return { ...state, busy: action.id };
    case "action-failed":
      return {
        ...state,
        busy: null,
        notice: {
          tone: "error",
          text:
            action.kind === "network" || action.kind === "other"
              ? ct.status.actionFailed
              : failureMessage(action.kind, { code: action.code ?? null }),
        },
      };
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
    case "code-failed": {
      const message = codeMessage(
        action.code ?? null,
        action.kind,
        action.restantes ?? null,
      );
      return {
        ...state,
        busy: null,
        codeError: {
          stopId: action.stopId,
          text: message.text,
          locked: message.locked,
        },
        codeDraft:
          message.clears && state.codeDraft?.stopId === action.stopId
            ? null
            : state.codeDraft,
      };
    }
    case "declare-method": {
      /*
       * UM TOQUE ESCOLHE. A escolha e da PARADA: mudar de parada zera a nota
       * digitada (ela era da outra conta), mudar de forma na mesma parada a
       * preserva — quem trocou de "Pix" para "Dinheiro" e voltou nao perde o
       * que digitou. A recusa da nota daquela parada sai, porque a proxima
       * tentativa e outra.
       */
      const same = state.declarationDraft?.stopId === action.stopId;
      if (same && state.declarationDraft?.method === action.method) return state;
      return {
        ...state,
        declarationDraft: {
          stopId: action.stopId,
          method: action.method,
          tendered: same ? (state.declarationDraft?.tendered ?? null) : null,
        },
        declarationError:
          state.declarationError?.stopId === action.stopId
            ? null
            : state.declarationError,
      };
    }
    case "declare-tendered": {
      // So o texto muda — e a tela NAO redesenha enquanto ele digita (ver
      // `quietly` em `app.ts`), entao a recusa anterior fica onde esta, como no
      // rascunho do codigo.
      const same = state.declarationDraft?.stopId === action.stopId;
      if (same && state.declarationDraft?.tendered === action.value) return state;
      return {
        ...state,
        declarationDraft: {
          stopId: action.stopId,
          method: same ? (state.declarationDraft?.method ?? null) : null,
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
      };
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
        },
      };
    case "position-status":
      return {
        ...state,
        position: {
          ...state.position,
          status: action.status,
          lastSentAt:
            action.status === "sent"
              ? (action.at ?? state.position.lastSentAt)
              : action.status === "off"
                ? null
                : state.position.lastSentAt,
        },
      };
    default:
      return state;
  }
}

/**
 * Um rascunho ou uma recusa so sobrevive enquanto a PARADA dele continuar
 * pedindo (codigo, ou declaracao) na view que o servidor acabou de mandar.
 */
function keepForStop<T extends Readonly<{ stopId: string }> | null>(
  held: T,
  view: CourierRunView,
  stillAsks: (stop: CourierStop) => boolean,
): T {
  if (!held) return held;
  const stop = view.run.stops.find(
    (candidate) => candidate.deliveryId === held.stopId,
  );
  return (stop && stillAsks(stop) ? held : null) as T;
}

const requiresCode = (stop: CourierStop) => stop.requiresCode;
const needsDeclaration = (stop: CourierStop) =>
  stop.payment?.needsDeclaration === true;
