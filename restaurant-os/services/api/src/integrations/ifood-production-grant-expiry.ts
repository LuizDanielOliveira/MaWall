/**
 * VALIDADE DO GRANT DE PRODUCAO DO IFOOD — as regras de calendario num lugar
 * so (26/09/2026).
 *
 * O console da plataforma ja repetia estes numeros em
 * `apps/web/src/lib/ifood-production-grant-ui.js` (`GRANT_MAX_DAYS`,
 * `GRANT_WARNING_DAYS`, `grantDaysLeft`). Ate aqui o servidor so conhecia o
 * teto de 30 dias, escrito como literal em `ifood-production-grants.service.ts`;
 * a faixa de aviso de 5 dias existia SO na tela — e uma faixa que existe so
 * na tela e um aviso que so chega a quem abre a tela. O motor de alertas
 * operacionais passou a avaliar as duas faixas, e ele precisa da MESMA conta
 * que o console faz, senao o quadro diz "vence em breve" e o alerta cala (ou
 * o contrario).
 *
 * Funcoes puras, sem banco e sem relogio: o motor e o console passam `now`.
 */

/** O grant vale no maximo 30 dias (`IfoodProductionGrantsService.issue`). */
export const IFOOD_GRANT_MAX_DAYS = 30;
/** Com cinco dias ou menos, o console pede renovacao e o motor avisa. */
export const IFOOD_GRANT_WARNING_DAYS = 5;

const DAY_MS = 86_400_000;

/**
 * Dias INTEIROS que faltam, nunca negativo — a mesma conta de `grantDaysLeft`
 * na web. `floor` e deliberado: um grant que vence daqui a 5 dias e 23 horas
 * ja esta na faixa de aviso, como na linha do console.
 */
export function ifoodGrantDaysLeft(expiresAt: Date, now: Date): number {
  const left = expiresAt.getTime() - now.getTime();
  return Number.isFinite(left) ? Math.max(0, Math.floor(left / DAY_MS)) : 0;
}

/**
 * A faixa do grant vivo mais recente: `VALID`, `EXPIRING` (vale, mas vence em
 * ate `IFOOD_GRANT_WARNING_DAYS`) ou `EXPIRED` (vencido, ou nenhum grant vivo —
 * revogado sem substituto). Espelha `grantRowState` da web, sem os estados
 * que dependem da identidade da credencial (`blocked`, `stale`): esses o motor
 * nao le, porque exigiriam abrir o segredo a cada varredura.
 */
export type IfoodGrantBand = 'VALID' | 'EXPIRING' | 'EXPIRED';

export function ifoodGrantBand(
  grant: { expiresAt: Date } | null,
  now: Date,
): IfoodGrantBand {
  if (!grant || grant.expiresAt.getTime() <= now.getTime()) return 'EXPIRED';
  return ifoodGrantDaysLeft(grant.expiresAt, now) <= IFOOD_GRANT_WARNING_DAYS
    ? 'EXPIRING'
    : 'VALID';
}

/**
 * Data de vencimento como o dono le: dia/mes/ano no horario de Brasilia. O
 * console grava o fim do dia escolhido em Brasilia (`grantExpiryIso`), entao e
 * neste fuso que a data "bate" com a que ele digitou.
 */
const DATA_BRASILIA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

export function formatIfoodGrantDate(date: Date): string {
  return DATA_BRASILIA.format(date);
}
