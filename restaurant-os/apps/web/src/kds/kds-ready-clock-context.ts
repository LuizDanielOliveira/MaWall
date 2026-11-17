import { createContext } from "react";
import { serverErrorCode, serverOperatorPhrase } from "../lib/operator-error";
import type { KdsTicketVM } from "./kds-model";

/**
 * O PRONTO PELO TEMPO NA TELA DA COZINHA (15/11/2026).
 *
 * A filial escolhe uma vez quem da o pronto (Configuracoes > Producao):
 *  - "Tenho tela na cozinha" (`KITCHEN_SCREEN`, o padrao): o KDS fica como
 *    sempre foi, com o Pronto e os 5 s para desfazer;
 *  - "Nao tenho tela na cozinha" (`TIME_CONFIRM`): quem confirma o pronto e a
 *    Tela de Tudo, pelo tempo, e a comanda que venceu ganha aqui a faixa "Ja
 *    deu o tempo · confirme se saiu". O Pronto continua, para o que sai antes.
 *
 * Nos dois modos o relogio NUNCA marca pronto: a faixa so pede o toque, e a
 * comanda nunca sai da fila sem ele. O anel le o prazo da comanda nos dois
 * modos (`ticketTimerTone`, em `kds-model.ts`); so a faixa depende do modo.
 *
 * Contexto em vez de prop pelo mesmo motivo da dica de saida: o cartao e
 * montado por quatro vistas e nenhuma tem opiniao sobre o modo. O valor e uma
 * string, de identidade estavel entre renders: o memo do cartao so e furado
 * quando o modo muda de verdade, nunca a cada render do board. O padrao e
 * "kitchen": sem board (testes, previas) ou sem resposta da rota, o KDS e o
 * de hoje.
 */
export type KdsReadyMode = "kitchen" | "clock";

export const KdsReadyClockContext = createContext<KdsReadyMode>("kitchen");

/**
 * A chave da hora do servidor e do modo da filial. Raiz propria, a mesma da
 * Tela de Tudo: o evento `kitchen.ready_clock.updated` vai para a sala da
 * filial inteira (a Cozinha e o Bar nao tem `settings.view`, entao o
 * `settings.updated` nunca chega a eles) e invalida as duas telas juntas.
 */
export const KDS_READY_CLOCK_KEY = ["ready-clock"] as const;

/**
 * Depois de uma falha passageira da rota, o modo e a hora do servidor voltam a
 * ser lidos nisto (cacada de 16/11/2026, H5b-1).
 */
export const READY_CLOCK_RETRY_MS = 15_000;

/**
 * O RITMO DE GET /kitchen/ready-clock. Com o tempo real ligado a consulta nao
 * relia nunca: duas falhas na abertura (API reiniciando, 503) deixavam a
 * cozinha no modo "com tela" a sessao inteira, sem a faixa, e a Tela de Tudo
 * sem o Confirmar. Falha passageira (rede, 408, 429, 5xx) tenta de novo em
 * 15 s, com ou sem tempo real; a recusa de verdade (401, 403, 404...) fica no
 * ritmo de sempre, sem martelar a rota. Respondeu: com tempo real o evento
 * `kitchen.ready_clock.updated` avisa; sem ele, `idleMs`.
 */
export function readyClockRefetchMs(
  state: { status: string; error: unknown },
  realtime: boolean,
  idleMs: number,
): number | false {
  if (state.status === "error") {
    const status = (state.error as { status?: unknown } | null)?.status;
    const refused =
      typeof status === "number" && status >= 400 && status < 500 && status !== 408 && status !== 429;
    if (!refused) return READY_CLOCK_RETRY_MS;
  }
  return realtime ? false : idleMs;
}

/** Carregando, erro, sem permissao ou modo desconhecido: o KDS de hoje. */
export function kdsReadyModeOf(
  clock: { authority?: string | null } | null | undefined,
): KdsReadyMode {
  return clock?.authority === "TIME_CONFIRM" ? "clock" : "kitchen";
}

/**
 * A faixa "Ja deu o tempo · confirme se saiu": so no modo sem tela na
 * cozinha, so com a comanda viva (nova ou em preparo) e so a partir do "deve
 * estar pronto" DELA (depois do prazo tambem: ela fica ate o toque). Mesa e
 * comanda fora do relogio nunca a recebem. O +5 da Tela de Tudo empurra o
 * `readyDueAt`, e a faixa some ate o novo "deve estar pronto".
 *
 * Mora aqui, e nao em `kds-model.ts`, porque o cartao le do modelo so as
 * quatro funcoes que o duble de `kds-details.behavior.test.mjs` fornece.
 */
export function kdsReadyBandShown(
  vm: Pick<KdsTicketVM, "status" | "readyDueMs">,
  mode: KdsReadyMode,
  now: number,
): boolean {
  return kdsReadyBandArmed(vm, mode) && now >= (vm.readyDueMs as number);
}

/**
 * A faixa ainda pode aparecer nesta comanda, sem olhar a hora? Quando nao, o
 * cartao nem assina o relogio de 1 s: no modo com tela na cozinha (o padrao),
 * na mesa e na comanda pronta, o cartao de hoje nao paga nada pela faixa.
 * `!= null` tambem aceita o VM montado a mao sem o campo (testes e previas).
 */
export function kdsReadyBandArmed(
  vm: Pick<KdsTicketVM, "status" | "readyDueMs">,
  mode: KdsReadyMode,
): boolean {
  return (
    mode === "clock" &&
    (vm.status === "OPEN" || vm.status === "IN_PREPARATION") &&
    vm.readyDueMs != null
  );
}

/**
 * As recusas do aviso de pronto ao canal (S7, 15/11/2026) que o PASSE pode
 * receber, todas 409 com frase de operador escrita no servidor:
 *  - `CHANNEL_READY_NOT_READY`: outra praca do pedido ainda esta viva,
 *    inclusive o Bar em outra tela ("Falta Bar marcar pronto antes de avisar
 *    o iFood."). O passe so enxerga as pracas da propria tela, entao o
 *    "pedido completo" dele pode estar errado; quem sabe e o servidor;
 *  - `CHANNEL_READY_OWN_FLEET`: entrega propria, o aviso sai com a corrida;
 *  - `CHANNEL_READY_CANCEL_PENDING`: ha pedido de cancelamento aberto.
 *
 * O generico de producao para 409 ("o ticket ja mudou de estado") mentia nos
 * tres. Devolve a frase do servidor, ou null para quem chama cair na mensagem
 * de producao de sempre.
 */
const CHANNEL_READY_REFUSALS: ReadonlySet<string> = new Set([
  "CHANNEL_READY_NOT_READY",
  "CHANNEL_READY_OWN_FLEET",
  "CHANNEL_READY_CANCEL_PENDING",
]);

export function kdsChannelReadyRefusal(error: unknown): string | null {
  const code = serverErrorCode(error);
  if (code === null || !CHANNEL_READY_REFUSALS.has(code)) return null;
  return serverOperatorPhrase(error);
}
