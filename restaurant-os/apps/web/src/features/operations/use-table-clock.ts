/*
 * O RELOGIO DA FILA DO SALAO.
 *
 * O diretorio antigo calculava o tempo no render e so mudava quando a consulta
 * voltava — a cada 15 s. Numa tela cuja unica pergunta e "ha quanto tempo esta
 * mesa espera", isso faz o numero mentir por ate quinze segundos e congela o
 * atraso enquanto o operador olha para ele.
 *
 * `createLiveClock` e o mesmo relogio da tela de Entregas: um tique por
 * segundo para a tela inteira, que para sozinho quando a aba esconde.
 * `useSyncExternalStore` assina a FOLHA que depende do tempo, entao o tique
 * repinta os rotulos de espera sem re-renderizar a lista inteira.
 */
import { useMemo, useSyncExternalStore } from "react";
import { createLiveClock, type LiveClock } from "../../lib/live-clock.js";

export function useTableClock(): LiveClock {
  return useMemo(() => createLiveClock(), []);
}

/** Assina o tique. Chamar apenas onde o tempo aparece na tela. */
export function useClockNow(clock: LiveClock): number {
  return useSyncExternalStore(
    clock.subscribe,
    clock.getSnapshot,
    clock.getSnapshot,
  );
}
