import { ApiError } from "../../lib/api";

/**
 * O QUE ESTE ARQUIVO RESOLVE — 30/08/2026.
 *
 * O servidor recusa a anonimizacao de um funcionario ou de um entregador por
 * SEIS motivos diferentes, e cada um tem codigo proprio: caixa aberto, pedido
 * em aberto, entrega em rota, retorno pendente, bloqueio legal e ultimo dono
 * ativo. Sao recusas que o operador PODE resolver — feche o caixa, encerre a
 * comanda, espere o entregador voltar —, e um "nao foi possivel" generico
 * transforma cada uma delas numa parede sem porta.
 *
 * A traducao mora aqui, e nao no componente, porque as duas telas (funcionario
 * e entregador) compartilham quatro dos codigos e nenhuma delas e dona da
 * lista. Codigo desconhecido cai na mensagem que o proprio servidor mandou —
 * que ja vem escrita em portugues e e mais util que qualquer texto nosso
 * inventado para um caso que ainda nao existe.
 */

type Translator = (key: string, options?: Record<string, unknown>) => string;

/** Codigo de recusa do servidor -> chave de traducao. */
const REFUSAL_KEYS: Readonly<Record<string, string>> = Object.freeze({
  USER_ANONYMIZATION_CONFIRMATION_MISMATCH:
    "privacy.refusal.confirmationMismatch",
  USER_ANONYMIZATION_SELF: "privacy.refusal.self",
  USER_ANONYMIZATION_BLOCKED_BY_LEGAL_HOLD: "privacy.refusal.legalHold",
  USER_ANONYMIZATION_OPEN_CASH_REGISTER: "privacy.refusal.openCashRegister",
  USER_ANONYMIZATION_OPEN_ORDERS: "privacy.refusal.openOrders",
  USER_ANONYMIZATION_LOST_RACE: "privacy.refusal.lostRace",
  COURIER_ANONYMIZATION_CONFIRMATION_MISMATCH:
    "privacy.refusal.confirmationMismatch",
  COURIER_ANONYMIZATION_BLOCKED_BY_LEGAL_HOLD: "privacy.refusal.legalHold",
  COURIER_ANONYMIZATION_DELIVERY_IN_FLIGHT: "privacy.refusal.deliveryInFlight",
  COURIER_ANONYMIZATION_AWAITING_RETURN: "privacy.refusal.awaitingReturn",
  COURIER_ANONYMIZATION_LOST_RACE: "privacy.refusal.lostRace",
});

type RefusalPayload = {
  code?: unknown;
  message?: unknown;
  openCashRegisters?: unknown;
  openOrders?: unknown;
  inFlight?: unknown;
  awaitingReturn?: unknown;
};

function asPayload(error: unknown): RefusalPayload | null {
  if (!(error instanceof ApiError)) return null;
  const payload = error.payload;
  if (!payload || typeof payload !== "object") return null;
  return payload as RefusalPayload;
}

function countOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * A RAZAO DA RECUSA, em portugues, com o numero que a torna acionavel.
 *
 * O numero importa: "tem caixa aberto" e uma frase, "tem 1 caixa aberto por
 * esta pessoa" e uma tarefa. Ele vem do proprio corpo da recusa — o servidor o
 * publica exatamente para isto.
 */
export function personalDataRefusalMessage(
  error: unknown,
  t: Translator,
): string {
  const payload = asPayload(error);
  const code = typeof payload?.code === "string" ? payload.code : null;
  const key = code ? REFUSAL_KEYS[code] : undefined;
  if (key) {
    /*
     * `total` e nao `count`: no i18next a chave `count` liga a maquina de
     * plural e passa a procurar `chave_one`/`chave_other`. Estas mensagens tem
     * uma forma so, e um nome neutro evita depender do fallback silencioso.
     */
    return t(key, {
      total:
        countOf(payload?.openCashRegisters) ||
        countOf(payload?.openOrders) ||
        countOf(payload?.inFlight) ||
        countOf(payload?.awaitingReturn),
    });
  }
  if (typeof payload?.message === "string" && payload.message.trim()) {
    return payload.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return t("privacy.refusal.unknown");
}

/**
 * O documento vira arquivo AQUI, e nao em `api.ts`: a camada de rede devolve o
 * relatorio e quem decide que ele vira um `.json` no computador de alguem e a
 * apresentacao. Mesmo padrao do irmao de `Customer`.
 */
export function downloadPersonalDataFile(
  document_: unknown,
  fileName: string,
): void {
  const blob = new Blob([JSON.stringify(document_, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}
