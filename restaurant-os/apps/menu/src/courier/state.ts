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
  STOPS_PENDING_CODE,
  type CourierRunFailureKind,
  type CourierRunView,
} from "./api.ts";
import type { Period } from "./model.ts";
import { ct } from "./strings.ts";

export type Tab = "agora" | "hoje" | "posicao";

export const TABS: readonly Tab[] = ["agora", "hoje", "posicao"];

export type Notice = Readonly<{ tone: "error" | "info"; text: string }> | null;

export type PositionStatus =
  | "off"
  | "locating"
  | "waiting"
  | "sent"
  | "denied"
  | "unsupported"
  | "failed";

export type BranchCache = Readonly<{ name: string; phone: string | null }>;

export type AppState = Readonly<{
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
}>;

export type Action =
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
    case "conflict":
      // O unico conflito que o servidor nomeia hoje e a parada pendente. Um
      // conflito novo cai na frase generica em vez de virar uma frase
      // inventada sobre um estado que esta tela nao conhece.
      return options.code === STOPS_PENDING_CODE
        ? ct.status.returnPending
        : ct.status.conflict;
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

export function reduce(state: AppState, action: Action): AppState {
  switch (action.type) {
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
      };
    case "gone":
      return {
        ...state,
        phase: "gone",
        view: null,
        busy: null,
        notice: null,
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
