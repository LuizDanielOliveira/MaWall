/**
 * Vigia do feed de impressao automatica — as DECISOES do lado do navegador.
 *
 * Quem imprime a comanda e o navegador ligado na impressora; essa decisao esta
 * registrada e nao muda aqui. O que este modulo resolve e o buraco dela: ate
 * agora, quando a aba caia, a impressao parava em SILENCIO — nenhuma tela
 * ficava vermelha, nenhuma fila crescia, e quem descobria era a cozinha, tarde.
 *
 * Duas metades, e as duas moram aqui porque as duas sao regra e nao pintura:
 *
 *  1. o BATIMENTO: enquanto esta aba consome o feed, ela declara ao servidor
 *     que existe navegador imprimindo. A aba que cai nao consegue avisar que
 *     caiu, entao o unico sinal possivel e a ausencia do batimento;
 *  2. a LEITURA HONESTA: o que a tela pode afirmar a partir do retrato do
 *     servidor. "Ninguem imprimindo" e "nao consegui perguntar" levam a acoes
 *     opostas — mandar o operador conferir uma impressora que esta boa ensina
 *     ele a ignorar o proximo aviso, que sera verdadeiro.
 */

export {
  PRINT_FEED_DEVICE_KEY,
  readPrintFeedDeviceId,
} from "./print-device-state.js";

/**
 * Enquanto o servidor nao responde o primeiro retrato, este e o intervalo do
 * batimento. O servidor publica o dele em `heartbeatIntervalMs` e manda.
 */
export const PRINT_FEED_FALLBACK_INTERVAL_MS = 45 * 1000;

/**
 * O QUE A TELA PODE AFIRMAR.
 *
 *  - `unknown`: ainda nao ha retrato, a leitura degradou, ou o ambiente nao
 *    tem espelho entre processos. A tela NAO pode dizer que ninguem imprime.
 *  - `printing-here`: este aparelho esta batendo. E a leitura mais comum e a
 *    unica que o operador consegue confirmar olhando para a propria tela.
 *  - `printing-elsewhere`: outro aparelho assumiu. Importa porque o caixa da
 *    frente precisa saber que NAO e ele quem esta imprimindo hoje.
 *  - `unattended`: ninguem consome o feed. E o unico estado que pede acao.
 */
export function describePrintFeedWatch(status, deviceId) {
  if (!status || status.configured === false || status.error) {
    return {
      tone: "unknown",
      watchers: status?.watchers?.length ?? 0,
      unattendedSinceMs: null,
      /** So quando a leitura degradou; ambiente sem espelho nao e falha. */
      degraded: Boolean(status?.error),
    };
  }
  const watchers = Array.isArray(status.watchers) ? status.watchers : [];
  const here = watchers.some((watcher) => watcher.deviceId === deviceId);
  return {
    tone: here
      ? "printing-here"
      : watchers.length > 0
        ? "printing-elsewhere"
        : "unattended",
    watchers: watchers.length,
    unattendedSinceMs:
      watchers.length > 0 ? null : (status.unattendedSinceMs ?? null),
    degraded: false,
  };
}

/**
 * De quanto em quanto tempo bater. Sai do proprio servidor (ele e o dono do
 * TTL do registro); um valor absurdo — relogio torto, resposta antiga —
 * cai no padrao em vez de virar batimento a cada 5 ms ou a cada hora.
 */
export function printFeedHeartbeatInterval(status) {
  const published = status?.heartbeatIntervalMs;
  if (typeof published !== "number" || !Number.isFinite(published)) {
    return PRINT_FEED_FALLBACK_INTERVAL_MS;
  }
  return Math.min(Math.max(published, 5_000), 5 * 60 * 1000);
}
