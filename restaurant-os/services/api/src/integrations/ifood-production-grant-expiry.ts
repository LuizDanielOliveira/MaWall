import type { IfoodConnectionIdentity } from './ifood-connection-identity';

/**
 * VALIDADE DO GRANT DE PRODUCAO DO IFOOD — as regras de calendario e de
 * identidade num lugar so (26/09/2026).
 *
 * O console da plataforma ja repetia estes numeros em
 * `apps/web/src/lib/ifood-production-grant-ui.js` (`GRANT_MAX_DAYS`,
 * `GRANT_WARNING_DAYS`, `grantDaysLeft`, `grantRowState`). Ate aqui o servidor
 * so conhecia o teto de 30 dias, escrito como literal em
 * `ifood-production-grants.service.ts`; a faixa de aviso de 5 dias existia SO
 * na tela — e uma faixa que existe so na tela e um aviso que so chega a quem
 * abre a tela. O motor de alertas operacionais passou a avaliar as duas faixas
 * e, depois, o estado inteiro da linha (inclusive `stale`: grant vivo que ja
 * nao descreve a fonte), e ele precisa da MESMA conta que o console faz, senao
 * o quadro diz "Nao vale mais" e o alerta diz "vence em 3 dias" (ou o
 * contrario).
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
 * A faixa de CALENDARIO do grant vivo mais recente: `VALID`, `EXPIRING` (vale,
 * mas vence em ate `IFOOD_GRANT_WARNING_DAYS`) ou `EXPIRED` (vencido, ou
 * nenhum grant vivo — revogado sem substituto). So o relogio entra aqui; os
 * estados que dependem da identidade da credencial (`BLOCKED`, `STALE`) sao
 * de `ifoodGrantRowState`, abaixo, que combina esta faixa com a identidade.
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

/** O que o grant repete da fonte e pode ter mudado desde a emissao. */
export type IfoodGrantSourceField =
  | 'clientId'
  | 'merchantId'
  | 'credential'
  | 'adapterVersion'
  | 'executionRevision';

/** O que o grant gravou da fonte no dia em que foi emitido. */
export type IfoodGrantSource = {
  clientId: string;
  merchantId: string;
  credentialFingerprint: string;
  adapterVersion: number;
  executionRevision: number;
};

/**
 * As cinco comparacoes que dizem se o grant ainda descreve a fonte — as
 * mesmas de `hasGrant` (o agendador) e do `valid` do quadro do console, na
 * mesma ordem. Devolve os campos que divergem; vazio = o grant bate. Nunca
 * cita o valor: a impressao digital da credencial nao sai daqui, e o campo se
 * chama `credential` de proposito, para nem o nome dela aparecer num alerta.
 */
export function ifoodGrantSourceMismatch(
  grant: IfoodGrantSource,
  identity: IfoodConnectionIdentity,
  connection: { adapterVersion: number; executionRevision: number },
): IfoodGrantSourceField[] {
  const changed: IfoodGrantSourceField[] = [];
  if (grant.clientId !== identity.clientId) changed.push('clientId');
  if (grant.merchantId !== identity.merchantId) changed.push('merchantId');
  if (grant.credentialFingerprint !== identity.credentialFingerprint)
    changed.push('credential');
  if (grant.adapterVersion !== connection.adapterVersion)
    changed.push('adapterVersion');
  if (grant.executionRevision !== connection.executionRevision)
    changed.push('executionRevision');
  return changed;
}

/**
 * O estado da linha do console (`grantRowState` em
 * `apps/web/src/lib/ifood-production-grant-ui.js`), na MESMA ordem: sem
 * identidade legivel → `BLOCKED`; sem grant vivo → `NONE`; grant que bate e
 * nao venceu → `EXPIRING`/`VALID` pela faixa de dias; vencido → `EXPIRED`;
 * vivo, mas descrevendo outra fonte → `STALE`.
 *
 * A ordem e a regra: um grant vencido E de outra revisao e "vencido" nos dois
 * lugares, e um que vence em tres dias E de outra revisao e "nao vale mais"
 * nos dois — nunca "vence em 3 dias" na Central com "Nao vale mais" no console.
 */
export type IfoodGrantRowState =
  'BLOCKED' | 'NONE' | 'VALID' | 'EXPIRING' | 'EXPIRED' | 'STALE';

export function ifoodGrantRowState(input: {
  identityError: string | null;
  identity: IfoodConnectionIdentity | null;
  grant: (IfoodGrantSource & { expiresAt: Date }) | null;
  connection: { adapterVersion: number; executionRevision: number };
  now: Date;
}): IfoodGrantRowState {
  if (input.identityError) return 'BLOCKED';
  const { grant } = input;
  if (!grant) return 'NONE';
  const expired = grant.expiresAt.getTime() <= input.now.getTime();
  const matches =
    input.identity !== null &&
    ifoodGrantSourceMismatch(grant, input.identity, input.connection).length ===
      0;
  if (matches && !expired) return ifoodGrantBand(grant, input.now);
  return expired ? 'EXPIRED' : 'STALE';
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
