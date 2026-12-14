import { useEffect, useState } from "react";

/*
 * OS AJUDANTES DE DADOS DA TELA DE TUDO (07/11/2026). As consultas moram em
 * `TudoSection.tsx`, uma `useQuery` por fonte, porque o contrato de cadencia
 * (`ui-01-stale-cadence-contract.test.mjs`) confere, no proprio arquivo da
 * tela, que toda fonte do estado remoto recarrega antes da janela de 60 s.
 *
 * As chaves sao as que o tempo real ja invalida, e as mesmas das telas que ja
 * existem quando o dado e o mesmo:
 *  - pedidos: uma por status ativo (["orders", "tudo", status, desde]);
 *  - fila de aceite: a MESMA chave do StorefrontAlert e de Pedidos;
 *  - caixa de entrada do link: storefront-inbox;
 *  - entregas: ["delivery", "overview"], a mesma do Inicio;
 *  - pausa do link: a mesma chave dos editores de horario;
 *  - gaveta: cash-register-current, a mesma do chip de turno.
 */

/** Janela dos pedidos: 24 h, arredondada a 5 min para a chave nao girar. */
const WINDOW_MS = 24 * 60 * 60 * 1000;
const WINDOW_STEP_MS = 5 * 60 * 1000;
export const TUDO_ORDERS_LIMIT = 60;

export function ordersWindowStart(now: number): string {
  return new Date(Math.floor((now - WINDOW_MS) / WINDOW_STEP_MS) * WINDOW_STEP_MS).toISOString();
}

/** Relogio de minuto: o que a tela mostra e "ha N min", nunca segundos. */
export function useMinuteClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}
