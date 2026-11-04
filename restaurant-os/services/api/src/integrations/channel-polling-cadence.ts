import type { Prisma } from '@prisma/client';

/**
 * A CADENCIA DO POLLING NUM LUGAR SO (04/11/2026).
 *
 * Quem agenda (`enqueueDueConnections`) e quem desconfia do silencio (o motor
 * de alertas) precisam da MESMA conta: se o motor achasse que a cadencia e 30 s
 * e o agendador usasse 120 s, toda madrugada viraria alarme falso. O arquivo e
 * livre de Nest de proposito, para o motor nao importar o servico de sincronia.
 */

/**
 * Quanto tempo sem receber nada o webhook ainda conta como vivo. A loja em
 * operacao recebe algo bem antes disso mesmo sem pedido nenhum.
 */
export const WEBHOOK_HEALTH_WINDOW_MS = 3 * 60_000;

/** Cadencia do polling de FALLBACK quando o webhook esta saudavel. */
export const WEBHOOK_FALLBACK_INTERVAL_SECONDS_DEFAULT = 120;

export function webhookFallbackIntervalSeconds(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const configured = Number(
    env.CHANNEL_SYNC_WEBHOOK_FALLBACK_INTERVAL_SECONDS ??
      WEBHOOK_FALLBACK_INTERVAL_SECONDS_DEFAULT,
  );
  // Mesmo piso do polling normal: nada aqui pode virar infracao de cadencia.
  return Number.isFinite(configured)
    ? Math.min(300, Math.max(30, Math.floor(configured)))
    : WEBHOOK_FALLBACK_INTERVAL_SECONDS_DEFAULT;
}

/**
 * 30s e o teto que o iFood aceita para manter a loja online E o piso que ele
 * exige: polling mais rapido que 30 s conta como uso indevido (politica de
 * misuse do parceiro). O piso local e 30 por isso — uma configuracao errada nao
 * pode virar martelo nem infracao no provedor.
 */
export function channelSyncIntervalSeconds(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const configured = Number(env.CHANNEL_SYNC_INTERVAL_SECONDS ?? 30);
  return Number.isFinite(configured)
    ? Math.min(300, Math.max(30, configured))
    : 30;
}

/**
 * A via de eventos DECLARADA pelo operador nesta conexao.
 *
 * `POLLING` e o default e o unico valor que existia ate 29/08/2026 (na
 * pratica, ninguem escolhia nada: o polling rodava sempre). Qualquer valor
 * desconhecido tambem vira POLLING — a via mais segura, porque e a que nao
 * depende de a rede publica alcancar este servidor.
 */
export function eventDeliveryMode(
  config: Prisma.JsonValue | null | undefined,
): 'POLLING' | 'WEBHOOK' {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return 'POLLING';
  }
  const declared = (config as Record<string, unknown>).ifoodEventDelivery;
  return typeof declared === 'string' && declared.toUpperCase() === 'WEBHOOK'
    ? 'WEBHOOK'
    : 'POLLING';
}

/** Abaixo disto, o silencio pode ser so a troca de um worker num deploy. */
export const CHANNEL_POLLING_SILENT_MIN_MS = 60_000;
/** Acima disto, a loja ja deve ter saido do ar no iFood: vira urgencia. */
export const CHANNEL_POLLING_SILENT_CRITICAL_MS = 3 * 60_000;

/**
 * A LOJA QUE PAROU DE SER LIDA SEM DAR ERRO.
 *
 * `liveSince` e o instante a partir do qual a leitura era devida (a emissao da
 * autorizacao de producao, por exemplo): conexao recem-liberada ainda nao teve
 * a primeira leitura, e isso nao e silencio. Sem nenhuma das duas datas nao ha
 * o que medir, e devolve null: nao saber nao e acusar.
 *
 * O limite acompanha a cadencia da conexao. Em modo webhook saudavel o polling
 * so roda a cada 2 min, e 60 s sem ler seria o normal.
 */
export function channelPollingSilence(input: {
  lastPollAt: Date | null;
  liveSince: Date | null;
  now: Date;
  intervalSeconds: number;
}): { silentMs: number; critical: boolean } | null {
  const reference = Math.max(
    input.lastPollAt?.getTime() ?? 0,
    input.liveSince?.getTime() ?? 0,
  );
  if (reference === 0) return null;
  const silentMs = input.now.getTime() - reference;
  const intervalMs = input.intervalSeconds * 1_000;
  if (silentMs < Math.max(CHANNEL_POLLING_SILENT_MIN_MS, intervalMs * 2))
    return null;
  return {
    silentMs,
    critical:
      silentMs >= Math.max(CHANNEL_POLLING_SILENT_CRITICAL_MS, intervalMs * 4),
  };
}
