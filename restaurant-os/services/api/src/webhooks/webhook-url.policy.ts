import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { BadRequestException } from '@nestjs/common';

export type ResolvedWebhookTarget = {
  url: URL;
  address: string;
  family: 4 | 6;
};

export function parseWebhookUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw invalidUrl();
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    (url.port && url.port !== '443')
  ) {
    throw invalidUrl();
  }
  const literal = stripIpv6Brackets(url.hostname);
  if (isIP(literal) && isPrivateOrReservedAddress(literal)) {
    throw invalidUrl();
  }
  return url;
}

export async function resolveWebhookTarget(
  value: string,
  resolver: typeof dnsLookup = dnsLookup,
): Promise<ResolvedWebhookTarget> {
  const url = parseWebhookUrl(value);
  const hostname = stripIpv6Brackets(url.hostname);
  const resolved = await resolver(hostname, { all: true, verbatim: true });
  if (
    resolved.length === 0 ||
    resolved.some((entry) => isPrivateOrReservedAddress(entry.address))
  ) {
    throw invalidUrl();
  }
  const target = resolved[0];
  if (target.family !== 4 && target.family !== 6) throw invalidUrl();
  return {
    url,
    address: target.address,
    family: target.family,
  };
}

export function isPrivateOrReservedAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const parts = address.split('.').map(Number);
    const [a, b] = parts;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && parts[2] === 2) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && parts[2] === 100) ||
      (a === 203 && b === 0 && parts[2] === 113) ||
      a >= 224
    );
  }
  if (version === 6) {
    const normalized = address.toLowerCase();
    // Webhooks aceitam apenas IPv6 global unicast. Isso bloqueia de uma vez
    // loopback, link-local, ULA, multicast, IPv4-mapped/compatible e NAT64,
    // inclusive a forma hexadecimal ::ffff:7f00:1 que escaparia de uma
    // verificação baseada apenas em IPv4 pontuado.
    const [firstText, secondText = '0'] = normalized.split(':');
    const first = Number.parseInt(firstText, 16);
    const second = Number.parseInt(secondText || '0', 16);
    if (!Number.isFinite(first) || first < 0x2000 || first > 0x3fff) {
      return true;
    }

    // Faixas globais reservadas para transição, benchmark, documentação ou
    // identificadores não roteáveis. Bloqueá-las evita que túneis codifiquem
    // um alvo IPv4 privado depois da resolução DNS validada.
    if (first === 0x2002 || first === 0x3fff) return true; // 6to4 / docs
    if (
      first === 0x2001 &&
      (second === 0x0000 ||
        second === 0x0002 ||
        (second >= 0x0010 && second <= 0x002f) ||
        second === 0x0db8)
    ) {
      return true;
    }
    return false;
  }
  return true;
}

function stripIpv6Brackets(value: string) {
  return value.startsWith('[') && value.endsWith(']')
    ? value.slice(1, -1)
    : value;
}

function invalidUrl() {
  return new BadRequestException(
    'Webhook exige HTTPS público, sem credenciais, query, fragmento ou porta privada',
  );
}
