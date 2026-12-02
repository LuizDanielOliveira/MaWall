/**
 * O RELOGIO DO SERVIDOR visto do aparelho. O aparelho pode estar adiantado
 * ou atrasado; toda comparacao com um instante do servidor ("a pausa
 * venceu?", "fechou ha quanto?", "o prazo de 1 h acaba quando?") usa
 * `serverNow()`. A diferenca e medida em cada bootstrap (`serverTime`).
 */
import { clockSkewMs, serverNowMs } from "../../lib/dono-time";

let skew = 0;

/** Registra o `serverTime` de uma resposta no instante em que ela chegou. */
export function noteServerTime(serverIso: string, receivedAtMs = Date.now()): void {
  skew = clockSkewMs(serverIso, receivedAtMs);
}

/** "Agora" no relogio do servidor. */
export function serverNow(): number {
  return serverNowMs(Date.now(), skew);
}

/** A diferenca medida (para teste e para a sonda). */
export function currentSkew(): number {
  return skew;
}
