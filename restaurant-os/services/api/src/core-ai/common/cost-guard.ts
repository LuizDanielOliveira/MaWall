/**
 * Circuit breaker de custo do Claude (hardening de produção) — núcleo PURO.
 * Sem um teto, um bug de loop ou um pico de tráfego pode torrar a fatura da API.
 * A trava soma o gasto do DIA (AiPromptLog.costCents) por tenant e, ao passar do
 * teto, a IA cai no modo determinístico (o guard e o fallback já existem) — o
 * sistema continua funcionando, só sem o raciocínio do LLM até o dia virar.
 *
 * Este arquivo é a decisão pura (testável); o serviço lê o gasto do banco.
 */

/** Início do dia LOCAL (para somar o gasto "de hoje"). */
export function startOfLocalDay(now: Date): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Ainda pode gastar? `capCents <= 0` significa SEM teto (comportamento padrão,
 * não quebra nada). Passou do teto → bloqueia (fail-safe do custo).
 */
export function isWithinBudget(spentCents: number, capCents: number): boolean {
  if (!Number.isFinite(capCents) || capCents <= 0) return true;
  return spentCents < capCents;
}
