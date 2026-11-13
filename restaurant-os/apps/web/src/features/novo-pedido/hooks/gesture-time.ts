/*
 * O RELOGIO DAS TRAVAS (12/11): toda janela de tempo do caminho de adicionar e
 * de lancar compara HORA DE EVENTO com HORA DE EVENTO (`event.timeStamp`),
 * nunca a hora em que o handler roda. Com a CPU lenta o 2o clique feito 62 ms
 * depois do 1o chega ao handler 1 s depois: pela hora do handler "ja passou a
 * janela"; pela hora do evento, nao passou. E sem limite inferior: um evento
 * mais antigo que a guarda, tratado depois dela, e o 2o toque enfileirado.
 *
 * O ouvinte de captura do modal (use-modal-keys) marca a hora de todo gesto
 * (clique, toque, tecla) ANTES dos handlers do React; quem arma uma guarda no
 * meio do handler (o Adicionar, sair da montagem) le `gestureTime()`. Sem
 * gesto em curso (a adicao automatica do produto so com grupos inativos, a
 * pintura das opcoes) vale o agora.
 * Comentario sem acento (catraca de i18n).
 */

/** A hora do EVENTO na regua de `performance.now()`; se nao for (relogio de parede), o agora. */
export function eventTime(event: Event | { timeStamp?: number } | null | undefined): number {
  const now = performance.now();
  const stamp = event?.timeStamp;
  return typeof stamp === "number" && Number.isFinite(stamp) && stamp > 0 && Math.abs(stamp - now) < 60_000 ? stamp : now;
}

let current: { stamp: number } | null = null;

/**
 * Marca o gesto que esta sendo despachado agora (captura, antes dos handlers).
 * Vale ate o fim desta tarefa (handlers, render e efeitos de layout do React,
 * que rodam juntos num evento discreto).
 */
export function markGesture(event: Event) {
  const mine = { stamp: eventTime(event) };
  current = mine;
  setTimeout(() => {
    if (current === mine) current = null;
  }, 0);
}

/** A hora do gesto em curso; sem gesto em curso, o agora. */
export function gestureTime(): number {
  return current ? current.stamp : performance.now();
}
