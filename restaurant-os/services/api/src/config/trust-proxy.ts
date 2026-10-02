import { BlockList, isIP } from 'node:net';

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

/**
 * O ESPACO NAO ROTEAVEL em que um proxy NOSSO pode estar (achado m2 da revisao
 * de seguranca da onda R0, 02/10/2026). Em producao, cada entrada de
 * `TRUST_PROXY` precisa caber INTEIRA numa destas faixas: loopback, RFC 1918,
 * o espaco compartilhado da RFC 6598 (onde a Railway diz que o proxy dela
 * conecta), link-local e as equivalentes IPv6. Antes valia qualquer CIDR — e
 * `100.0.0.0/8` (que engole 100.0/10, publica) ou `0.0.0.0/1,128.0.0.0/1` (as
 * duas metades da internet = confiar em todos) passavam no preflight. Sem
 * GitHub Actions, o preflight e a unica barreira antes da producao.
 */
const NON_ROUTABLE: ReadonlyArray<
  readonly [base: string, bits: number, family: 'ipv4' | 'ipv6']
> = [
  ['127.0.0.0', 8, 'ipv4'],
  ['10.0.0.0', 8, 'ipv4'],
  ['172.16.0.0', 12, 'ipv4'],
  ['192.168.0.0', 16, 'ipv4'],
  ['100.64.0.0', 10, 'ipv4'],
  ['169.254.0.0', 16, 'ipv4'],
  ['::1', 128, 'ipv6'],
  ['fc00::', 7, 'ipv6'],
  ['fe80::', 10, 'ipv6'],
];

/**
 * `true` quando a entrada (IP ou CIDR ja validado) cabe inteira numa faixa
 * nao roteavel: mesma familia, prefixo pelo menos tao longo quanto o da faixa,
 * e o endereco-base dentro dela (com isso o bloco todo esta dentro).
 */
function containedInNonRoutable(entry: string): boolean {
  const [address, rawPrefix] = entry.split('/');
  const family = isIP(address) === 4 ? 'ipv4' : 'ipv6';
  const prefix =
    rawPrefix === undefined
      ? family === 'ipv4'
        ? 32
        : 128
      : Number(rawPrefix);
  return NON_ROUTABLE.some(([base, bits, kind]) => {
    if (kind !== family || prefix < bits) return false;
    const range = new BlockList();
    range.addSubnet(base, bits, kind);
    return range.check(address, family);
  });
}

/**
 * Producao aceita apenas peers explicitamente medidos e allowlisted — e so em
 * espaco nao roteavel (`NON_ROUTABLE`).
 */
export function isValidProductionTrustProxy(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    const parsed = parseTrustProxy(value, { allowHopCount: false });
    return Array.isArray(parsed) && parsed.every(containedInNonRoutable);
  } catch {
    return false;
  }
}

/**
 * UM SALTO SO, EM PRODUCAO (achado M1 da revisao de seguranca, 02/10/2026).
 *
 * Com a lista crua, o Express (`proxy-addr`) caminha o X-Forwarded-For da
 * direita para a esquerda pulando TODO endereco que estiver na faixa — e uma
 * origem interna da Railway que aparecesse como `100.64.x` no meio da cadeia
 * faria a API ler, como cliente, o que o proprio cliente escreveu a esquerda.
 * As outras duas pecas da casa ja confiam num salto so, de proposito: o
 * `Caddyfile` (`client_ip_headers X-Real-IP`) e a ponte da loja
 * (`customerClientIp`). Aqui o mesmo: so quem CONECTOU no processo (`hop 0`)
 * pode ser proxy confiavel; o endereco imediatamente a esquerda dele e o
 * cliente, esteja na faixa que estiver. Se a Railway tiver mesmo um salto
 * interno a mais, a sonda do `deploy-railway.md` mostra (`clientIpKind`
 * privado) e a decisao e tomada com o numero na mao — nunca no escuro.
 */
export function compileSingleHopTrust(
  networks: ReadonlyArray<string>,
): (address: string, hop: number) => boolean {
  const list = new BlockList();
  for (const entry of networks) {
    const [address, rawPrefix] = entry.split('/');
    const family = isIP(address) === 4 ? 'ipv4' : 'ipv6';
    if (rawPrefix === undefined) list.addAddress(address, family);
    else list.addSubnet(address, Number(rawPrefix), family);
  }
  return (address: string, hop: number) => {
    if (hop !== 0 || typeof address !== 'string') return false;
    // IPv4 mapeado em IPv6 (`::ffff:100.64.1.2`) e o IPv4 de sempre.
    const plain = address.replace(/^::ffff:(?=\d)/i, '');
    const family = isIP(plain);
    if (!family) return false;
    return list.check(plain, family === 4 ? 'ipv4' : 'ipv6');
  };
}

/**
 * O valor que `app.set('trust proxy', ...)` recebe. Fora de producao, o de
 * sempre (contagem ou lista, varios saltos). Em producao, a lista vira a funcao
 * de um salto so.
 */
export function trustProxySettingFor(
  value: string,
  options: { production: boolean },
): TrustProxySetting | ((address: string, hop: number) => boolean) {
  const parsed = parseTrustProxy(value, {
    allowHopCount: !options.production,
  });
  if (options.production && Array.isArray(parsed)) {
    return compileSingleHopTrust(parsed);
  }
  return parsed;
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
