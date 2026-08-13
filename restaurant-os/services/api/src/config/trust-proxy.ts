import { isIP } from 'node:net';

export type TrustProxySetting = false | number | string[];

export type TrustProxyParseOptions = {
  /** Hop counts are convenient locally, but unsafe on a public multi-path edge. */
  allowHopCount?: boolean;
};

/**
 * Accept only an explicit positive hop count or an IP/CIDR allowlist. Express
 * also accepts booleans and named ranges, but those are too broad for a public
 * deployment and make a forged X-Forwarded-For chain topology-dependent.
 */
export function parseTrustProxy(
  value: string,
  options: TrustProxyParseOptions = {},
): TrustProxySetting {
  const normalized = value.trim();
  if (!normalized || normalized.toLowerCase() === 'false') return false;

  if (/^[0-9]+$/.test(normalized)) {
    const hops = Number(normalized);
    if (
      options.allowHopCount !== false &&
      Number.isSafeInteger(hops) &&
      hops >= 1 &&
      hops <= 10
    ) {
      return hops;
    }
    throw new Error('TRUST_PROXY_INVALID');
  }

  const networks = normalized
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (networks.length === 0 || !networks.every(isIpOrCidr)) {
    throw new Error('TRUST_PROXY_INVALID');
  }
  return networks;
}

export function isValidTrustProxy(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    return parseTrustProxy(value) !== false;
  } catch {
    return false;
  }
}

/** Producao aceita apenas peers explicitamente medidos e allowlisted. */
export function isValidProductionTrustProxy(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    return Array.isArray(parseTrustProxy(value, { allowHopCount: false }));
  } catch {
    return false;
  }
}

function isIpOrCidr(value: string): boolean {
  const [address, rawPrefix, extra] = value.split('/');
  if (extra !== undefined || !address) return false;
  const family = isIP(address);
  if (!family) return false;
  if (rawPrefix === undefined) return true;
  if (!/^[0-9]+$/.test(rawPrefix)) return false;
  const prefix = Number(rawPrefix);
  return prefix >= 1 && prefix <= (family === 4 ? 32 : 128);
}
