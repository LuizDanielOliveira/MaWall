/**
 * Regras puras do painel de grants de pedidos do iFood (console da
 * plataforma, 25/09/2026). O servidor decide; isto so arruma a tela.
 */

/** Limites do servidor (`ifood-production-grants.service.ts`). */
export const GRANT_MAX_DAYS = 30;
export const GRANT_EVIDENCE_MIN = 12;
export const GRANT_EVIDENCE_MAX = 2000;
/** Com cinco dias ou menos, a linha pede renovacao. */
export const GRANT_WARNING_DAYS = 5;
/** Motivo da confirmacao do dono quando o iFood recusa o modulo Merchant. */
export const GRANT_WAIVER_REASON_MIN = 20;

/**
 * O ultimo Verificar acesso obteve o token, mas o iFood nao liberou a consulta
 * de lojas (26/09/2026). O grant so sai com a confirmacao do dono de que a
 * loja autorizou o MaWall no Portal, e e ele que libera a conexao. A MESMA
 * regra do servidor (`ifood-production-grants.service.ts`): sair do DRAFT e
 * sempre um ato explicito do dono; na conexao viva, so a renovacao sob grant
 * que JA tem a dispensa passa sem outra — o modulo nao voltou por conta
 * propria, e a dispensa gravada continua valendo.
 */
export function grantNeedsWaiver(connection) {
  if (connection.merchantProbe !== "MODULE_REFUSED") return false;
  if (connection.status === "DRAFT") return true;
  return !(connection.grant?.valid && connection.grant.merchantProbeWaiver);
}

const DAY_MS = 86_400_000;
/** Horario de Brasilia (sem horario de verao desde 2019). */
const BRASILIA_OFFSET_MS = -3 * 3_600_000;

/**
 * Data de calendario (AAAA-MM-DD, horario de Brasilia) `days` dias depois de
 * `now`. O padrao, 29, e o maior dia cujo fim ainda cabe nos 30 dias que o
 * servidor aceita, qualquer que seja a hora de agora.
 */
export function grantDefaultExpiryDate(now, days = GRANT_MAX_DAYS - 1) {
  return new Date(now.getTime() + BRASILIA_OFFSET_MS + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/** Fim do dia escolhido, em Brasilia, como instante ISO. */
export function grantExpiryIso(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? ""))) return "";
  const instant = new Date(`${date}T23:59:00-03:00`);
  return Number.isNaN(instant.getTime()) ? "" : instant.toISOString();
}

/** Dias inteiros que faltam (nunca negativo). */
export function grantDaysLeft(expiresAt, now) {
  const left = new Date(expiresAt).getTime() - now.getTime();
  return Number.isFinite(left) ? Math.max(0, Math.floor(left / DAY_MS)) : 0;
}

/**
 * Estado da linha: `blocked` (sem identidade legivel), `none`, `valid`,
 * `expiring` (vale, mas vence em ate cinco dias), `expired` e `stale` (vivo,
 * mas o aplicativo, a loja, a credencial ou a revisao mudaram).
 */
export function grantRowState(connection, now) {
  if (connection.identityError) return "blocked";
  const grant = connection.grant;
  if (!grant) return "none";
  if (grant.valid) {
    return grantDaysLeft(grant.expiresAt, now) <= GRANT_WARNING_DAYS
      ? "expiring"
      : "valid";
  }
  return grant.expired || new Date(grant.expiresAt).getTime() <= now.getTime()
    ? "expired"
    : "stale";
}

/**
 * A previa de "Renovar todas desta conta": o que vai renovar e o que fica de
 * fora. Quem decide cada linha e o servidor (`renewalPlan`, `code` nulo = renova);
 * so a data e daqui, porque o quadro nao conhece a que o dono vai escolher. A
 * mesma conta de `ifoodRenewalExpirySkip`, e o servidor a repete ao confirmar.
 */
export function grantRenewalGroups(plan, expiresAt) {
  const next = expiresAt ? new Date(expiresAt).getTime() : Number.NaN;
  const lines = (plan ?? []).map((line) => {
    if (line.code || !line.expiresAt || Number.isNaN(next)) return line;
    const current = new Date(line.expiresAt).getTime();
    if (next < current) return { ...line, code: "WOULD_SHORTEN_EXPIRY" };
    return next === current ? { ...line, code: "ALREADY_AT_EXPIRY" } : line;
  });
  return {
    renew: lines.filter((line) => !line.code),
    skip: lines.filter((line) => line.code),
  };
}
