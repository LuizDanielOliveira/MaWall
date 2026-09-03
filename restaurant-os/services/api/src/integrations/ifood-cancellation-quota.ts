/**
 * A COTA DE CANCELAMENTOS DO IFOOD — nucleo puro.
 *
 * A doc do parceiro e explicita: "para garantir a estabilidade do sistema e
 * evitar o uso indevido, foi implementado um limite de no maximo 5 eventos por
 * usuario e por codigo de cancelamento a cada 12 horas" para
 * `CANCELLATION_REQUESTED` e `CANCELLATION_REQUEST_FAILED`. Da sexta em
 * diante a tentativa e IGNORADA — nao gera evento nenhum.
 *
 * O QUE ISSO CUSTAVA. Numa noite ruim (queda de energia, falta de insumo) a
 * loja bate o teto com o MESMO codigo. Da sexta em diante o
 * `requestCancellation` volta erro, o cancelamento local acontece do mesmo
 * jeito e o pedido segue VIVO no iFood com o cliente esperando. Pior: esse
 * erro entra no numerador da taxa de 2% que o proprio MaWall mede para a
 * familia `requestCancellation` e alarma como uso indevido — o operador le
 * "o parceiro recusou" sem nunca saber que o problema e cota.
 *
 * Mesmo desenho do gravador de uso indevido (`ifood-misuse-metrics.ts`):
 * nucleo puro, sem Nest, sem Prisma e sem relogio proprio — `nowMs` entra por
 * parametro para o spec fixar o tempo. Quem tem efeito colateral (ler o
 * diario de comandos, barrar o cancelamento, avisar o dono) mora no servico
 * de revisao e no motor de alertas.
 *
 * A CONTAGEM E DE TENTATIVAS QUE CHEGARAM (ou vao chegar) AO PARCEIRO: uma
 * linha ABANDONED nunca virou requisicao, entao nao gastou cota. Quem filtra
 * status e quem le o diario; aqui entra so o que ja foi decidido que conta.
 */

export const IFOOD_CANCELLATION_QUOTA = {
  /** 5 eventos por usuario e por codigo — o teto da doc. */
  maxPerCode: 5,
  /** Janela deslizante de 12 h. */
  windowMs: 12 * 60 * 60 * 1_000,
  /**
   * FAIXA DE AVISO em 4 de 5, pelo mesmo motivo da faixa de aviso do uso
   * indevido: um alerta que chega JUNTO com a punicao nao e aviso, e laudo.
   * Na quarta ainda sobra uma tentativa para escolher outro codigo.
   */
  warnAt: 4,
} as const;

/** Uma tentativa de cancelamento ja lida do diario de comandos. */
export type CancellationAttempt = {
  /** Codigo do catalogo do parceiro; `null` quando a linha nao carregou um. */
  code: string | null;
  atMs: number;
};

/** A cota de UM codigo, do jeito que a tela e o alerta precisam ler. */
export type CancellationCodeQuota = {
  code: string;
  /** Tentativas dentro da janela de 12 h. */
  used: number;
  /** Quantas ainda cabem (nunca negativo). */
  remaining: number;
  /** Teto batido: a proxima tentativa e ignorada pelo parceiro. */
  exhausted: boolean;
  /** Chegou na faixa de aviso (>= `warnAt`), ainda dentro do limite. */
  warning: boolean;
  /**
   * Quando a tentativa mais antiga da janela sai dela — e a cota volta a
   * subir. `null` quando nao ha tentativa nenhuma.
   */
  resetsAtMs: number | null;
};

/**
 * O codigo de cancelamento guardado no payload do comando enfileirado.
 *
 * O payload do `REQUEST_CANCELLATION` e `{code, description}` quando ha
 * codigo do catalogo e `{reason}` quando nao ha (canal sem suporte ao
 * comando). Sem codigo nao ha cota a debitar: o iFood conta POR codigo.
 */
export function cancellationCodeOf(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const raw = (payload as Record<string, unknown>).code;
  if (typeof raw !== 'string') return null;
  const code = raw.trim();
  return code || null;
}

/** A cota de um codigo especifico. Codigo sem tentativa nenhuma vem zerado. */
export function cancellationQuotaFor(
  attempts: readonly CancellationAttempt[],
  code: string,
  nowMs: number,
): CancellationCodeQuota {
  const wanted = code.trim();
  const floor = nowMs - IFOOD_CANCELLATION_QUOTA.windowMs;
  let used = 0;
  let oldestMs: number | null = null;
  for (const attempt of attempts) {
    if (!attempt.code || attempt.code.trim() !== wanted) continue;
    // Janela DESLIZANTE, nao "as ultimas 12 h desde a meia-noite": e assim que
    // o parceiro conta, e e o unico jeito de a cota voltar a subir sozinha.
    if (attempt.atMs <= floor || attempt.atMs > nowMs) continue;
    used += 1;
    if (oldestMs === null || attempt.atMs < oldestMs) oldestMs = attempt.atMs;
  }
  return {
    code: wanted,
    used,
    remaining: Math.max(0, IFOOD_CANCELLATION_QUOTA.maxPerCode - used),
    exhausted: used >= IFOOD_CANCELLATION_QUOTA.maxPerCode,
    warning:
      used >= IFOOD_CANCELLATION_QUOTA.warnAt &&
      used < IFOOD_CANCELLATION_QUOTA.maxPerCode,
    resetsAtMs:
      oldestMs === null ? null : oldestMs + IFOOD_CANCELLATION_QUOTA.windowMs,
  };
}

/**
 * Todas as cotas com pelo menos uma tentativa na janela, do mais gasto para o
 * menos gasto — a ordem em que o dono precisa ler no alerta.
 */
export function summarizeCancellationQuota(
  attempts: readonly CancellationAttempt[],
  nowMs: number,
): CancellationCodeQuota[] {
  const codes: string[] = [];
  for (const attempt of attempts) {
    const code = attempt.code?.trim();
    if (code && !codes.includes(code)) codes.push(code);
  }
  return codes
    .map((code) => cancellationQuotaFor(attempts, code, nowMs))
    .filter((quota) => quota.used > 0)
    .sort((a, b) => b.used - a.used || a.code.localeCompare(b.code));
}
