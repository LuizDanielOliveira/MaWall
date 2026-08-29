/**
 * Allowlist de IPs de ORIGEM do webhook do iFood (P2-6).
 *
 * O parceiro documenta os IPs de onde os webhooks saem; um evento vindo de
 * outro lugar nao e do iFood e nem merece gastar HMAC. A conferencia roda
 * ANTES da assinatura, sobre `req.ip` — que so e o IP real do remetente
 * quando `TRUST_PROXY` esta configurado para o proxy da frente (Railway);
 * sem isso todo webhook parece vir do proxy e e recusado. O runbook avisa.
 *
 * Sem dependencia de Nest de proposito: o `env.schema` importa o default
 * daqui e o servico importa a conferencia, e nenhum dos dois precisa do
 * outro.
 */

/** IPs publicados pelo iFood em 22/08/2026. Podem mudar: ver o runbook. */
export const IFOOD_WEBHOOK_DEFAULT_ALLOWED_IPS = [
  '34.202.11.230',
  '34.228.183.194',
  '44.207.41.97',
  '44.208.105.236',
  '54.85.55.192',
] as const;

/**
 * Lista separada por virgula -> conjunto de IPs. Vazio (ou so espacos) e
 * "allowlist DESLIGADA": a conferencia nao roda. E o jeito de abrir a rota
 * num ambiente em que o proxy da frente nao preserva o IP de origem.
 */
export function parseIfoodWebhookAllowedIps(
  raw: string | null | undefined,
): ReadonlySet<string> | null {
  if (typeof raw !== 'string') return null;
  const entries = raw
    .split(',')
    .map((entry) => normalizeClientIp(entry))
    .filter((entry): entry is string => Boolean(entry));
  return entries.length > 0 ? new Set(entries) : null;
}

/**
 * `req.ip` pode vir como IPv4 mapeado em IPv6 (`::ffff:34.202.11.230`) quando
 * o socket escuta em dual-stack; a allowlist e escrita em IPv4 puro. Sem
 * esta normalizacao todo IP legitimo seria recusado nesse modo.
 */
export function normalizeClientIp(
  ip: string | null | undefined,
): string | null {
  if (typeof ip !== 'string') return null;
  const trimmed = ip.trim().toLowerCase();
  if (!trimmed) return null;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(trimmed);
  return mapped ? mapped[1] : trimmed;
}

/**
 * `true` quando a allowlist esta desligada (`null`) ou o IP esta nela. IP
 * ausente com allowlist ligada e recusa: sem saber de onde veio, nao da para
 * afirmar que veio do parceiro.
 */
export function ifoodWebhookIpAllowed(
  ip: string | null | undefined,
  allowlist: ReadonlySet<string> | null,
): boolean {
  if (!allowlist) return true;
  const normalized = normalizeClientIp(ip);
  return normalized !== null && allowlist.has(normalized);
}
