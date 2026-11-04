import { useSyncExternalStore } from "react";
import type {
  CouponSummary,
  StorefrontLoyaltyInput,
  StorefrontLoyaltyRewardInput,
} from "../../../lib/api";

/*
 * O CANAL ENTRE OS PAINEIS DE CLIENTES E A PREVIA (Agente C, R2).
 *
 * A previa e um chunk preguicoso que le o motor (`useStorefrontEngine`) e a
 * casca (`useStorefrontShell`). O que NAO mora em nenhum dos dois e o que esta
 * aberto num painel e ainda nao foi gravado: o cupom no editor, o programa do
 * Clube com os pontos digitados e o passo do "Testar como cliente novo" (a
 * cor de teste do painel Cor mora no canal de B, `panels/preview-accent`).
 * Esses rascunhos sao de COMPONENTE (o motor so grava configuracao
 * da filial), e a previa precisa deles para mostrar "como vai ficar" antes do
 * botao Salvar — SPEC §7: "por cima vai o rascunho ... + rascunhos compostos
 * abertos".
 *
 * Um armazem externo minusculo (useSyncExternalStore), e nao um contexto,
 * porque quem publica (um painel dentro da gaveta) e quem le (a previa, numa
 * coluna irma) nao tem ancestral comum alem da casca, que e de outro dono.
 *
 * Regras:
 *  - quem publica limpa no desmonte (o efeito devolve a limpeza). A troca de
 *    filial ou de sessao remonta os paineis (a chave da gaveta e a
 *    identidade), entao nenhum rascunho atravessa filial;
 *  - nada aqui grava nada: e so leitura para desenhar o celular;
 *  - nenhum segredo passa por aqui (o link de "redefinir acesso" fica so no
 *    componente que o pediu).
 */

/** Os passos do "Testar como cliente novo" (SPEC §4.3, aba 4). */
export const WELCOME_TEST_STEPS = [
  "popup",
  "sacola",
  "receber",
  "conta",
  "pagar",
  "enviar",
] as const;
export type WelcomeTestStep = (typeof WELCOME_TEST_STEPS)[number];

/** O cupom aberto no editor, no formato que a previa desenha. */
export type PreviewCouponDraft = Pick<
  CouponSummary,
  | "code"
  | "type"
  | "percentOff"
  | "amountOffCents"
  | "minSubtotalCents"
  | "isPublic"
  | "isWelcome"
  | "firstOrderOnly"
  | "headline"
  | "description"
  | "appliesToPickup"
  | "appliesToDelivery"
> & { id: string | null; active: boolean };

/**
 * Um pedido de outro painel para o editor de cupom: "Criar outro presente"
 * (Boas-vindas) abre o editor ja como presente; "Editar" no ticket abre o
 * cupom certo. Quem atende (o editor) limpa o pedido.
 */
export type CouponIntent =
  | { kind: "new"; welcome: boolean }
  | { kind: "edit"; id: string };

/** A marca aberta no editor: a previa mostra a loja dela enquanto se digita. */
export type PreviewBrandDraft = {
  id: string;
  name: string;
  logoUrl: string | null;
  coverUrl: string | null;
  description: string | null;
  accentColor: string | null;
};

export type PreviewBusState = {
  brandDraft: PreviewBrandDraft | null;
  welcomeStep: WelcomeTestStep;
  couponDraft: PreviewCouponDraft | null;
  loyaltyDraft: StorefrontLoyaltyInput | null;
  rewardDraft: (StorefrontLoyaltyRewardInput & { id: string }) | null;
  couponIntent: CouponIntent | null;
};

const INITIAL: PreviewBusState = {
  brandDraft: null,
  welcomeStep: "popup",
  couponDraft: null,
  loyaltyDraft: null,
  rewardDraft: null,
  couponIntent: null,
};

let state: PreviewBusState = INITIAL;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export const previewBus = {
  get: (): PreviewBusState => state,
  set(patch: Partial<PreviewBusState>) {
    const next = { ...state, ...patch };
    if (
      (Object.keys(patch) as (keyof PreviewBusState)[]).every(
        (key) => next[key] === state[key],
      )
    )
      return;
    state = next;
    emit();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** Para os testes: volta ao estado inicial. */
  reset() {
    state = INITIAL;
    emit();
  },
};

/** Le uma fatia do canal; redesenha so quando a fatia muda. */
export function usePreviewBus<T>(select: (current: PreviewBusState) => T): T {
  return useSyncExternalStore(
    previewBus.subscribe,
    () => select(state),
    () => select(INITIAL),
  );
}
