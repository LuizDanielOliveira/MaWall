import { Logger } from '@nestjs/common';

/**
 * Endereço brasileiro: CEP primeiro, coordenada depois.
 *
 * A pesquisa mostrou que Search Box e Address Autofill da Mapbox NÃO cobrem o
 * Brasil, e que o endereço brasileiro na Mapbox tem qualidade básica. Mas o
 * Brasil tem uma coisa que quase nenhum país tem: uma chave numérica que
 * resolve logradouro, bairro, cidade e UF de uma vez.
 *
 * Então a divisão de trabalho é: o CEP dá a ESTRUTURA (e a estrutura é o que o
 * entregador lê), e o geocoder dá só a COORDENADA. Cada um faz o que faz bem.
 */

export type BrazilianAddress = {
  postalCode: string;
  street: string;
  district: string;
  city: string;
  state: string;
  /**
   * Codigo IBGE do municipio (7 digitos), quando a base o devolve. O ViaCEP
   * devolve (campo `ibge`); a BrasilAPI v1 nao. Opcional: so a nota fiscal
   * precisa dele (o emitente da NFC-e leva o municipio pelo codigo IBGE), e
   * ela completa pelo servico de localidades do IBGE quando falta.
   */
  ibgeCode?: string;
};

/** Só os 8 dígitos. "01310-100", "01310100" e "01310 100" são o mesmo CEP. */
export function normalizePostalCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/\D/g, '');
  return digits.length === 8 ? digits : null;
}

export function formatPostalCode(digits: string) {
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

type ViaCepResponse = {
  cep?: string;
  logradouro?: string;
  bairro?: string;
  localidade?: string;
  uf?: string;
  ibge?: string;
  erro?: boolean | string;
};

/**
 * Consulta o CEP.
 *
 * Cache com TETO e expiração — diferente do cache do `GeocodingProvider`, que é
 * um `Map` sem limite e cresce até o processo morrer. CEP é um universo finito
 * e estável, então cachear é barato; deixar crescer sem fim é que não é.
 */
const CACHE_LIMIT = 5_000;
const CACHE_TTL_MS = 24 * 3_600_000;

type CacheEntry = { value: BrazilianAddress | null; expiresAt: number };
const cache = new Map<string, CacheEntry>();

function readCache(key: string) {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (hit.expiresAt < Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return hit.value;
}

function writeCache(key: string, value: BrazilianAddress | null) {
  if (cache.size >= CACHE_LIMIT) {
    // Descarta a entrada mais antiga. `Map` preserva ordem de inserção, então
    // a primeira chave é a mais velha.
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

export function resetPostalCodeCache() {
  cache.clear();
}

/**
 * O RESULTADO DA CONSULTA, com o motivo (28/09/2026).
 *
 * `null` sozinho misturava duas coisas opostas: "esse CEP nao existe" (o
 * cliente precisa corrigir) e "nenhuma base respondeu" (o cliente precisa
 * tentar de novo). A cotacao respondia as duas com o mesmo 503 "tente
 * novamente" — e para o CEP que nao existe isso e uma parede.
 */
export type PostalCodeLookup =
  | { status: 'found'; address: BrazilianAddress }
  | { status: 'not_found'; address: null }
  | { status: 'unavailable'; address: null };

type ProviderAnswer =
  | { kind: 'found'; address: BrazilianAddress }
  | { kind: 'not_found' }
  | { kind: 'unavailable'; reason: string };

type BrasilApiResponse = {
  cep?: string;
  street?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
};

// O cliente está digitando o endereço com o dedo, numa rede móvel: duas bases
// em sequência não podem somar mais que alguns segundos.
const PROVIDER_TIMEOUT_MS = 3_500;

const logger = new Logger('BrazilianAddress');

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function structured(
  postalCode: string,
  parts: {
    street?: string;
    district?: string;
    city?: string;
    state?: string;
    ibgeCode?: string;
  },
): ProviderAnswer {
  const address: BrazilianAddress = {
    postalCode,
    street: (parts.street ?? '').trim(),
    district: (parts.district ?? '').trim(),
    city: (parts.city ?? '').trim(),
    state: (parts.state ?? '').trim().toUpperCase(),
  };
  // So entra quando e um codigo de municipio de verdade: chave ausente e o
  // mesmo objeto de antes para quem nao usa o campo.
  const ibgeCode = (parts.ibgeCode ?? '').trim();
  if (/^[0-9]{7}$/u.test(ibgeCode)) address.ibgeCode = ibgeCode;
  // CEP de cidade inteira (final 000) vem sem logradouro. É válido, e o
  // cliente vai ter que digitar a rua — mas cidade e UF já economizam dois
  // campos e evitam erro de digitação no que importa para a taxa. Sem cidade
  // ou UF a resposta nao serve para nada.
  if (!address.city || !address.state) return { kind: 'not_found' };
  return { kind: 'found', address };
}

const reasonOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

async function viaCep(
  postalCode: string,
  fetchImpl: typeof fetch,
): Promise<ProviderAnswer> {
  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      `https://viacep.com.br/ws/${postalCode}/json/`,
    );
    if (!response.ok)
      return { kind: 'unavailable', reason: `HTTP ${response.status}` };
    const body = (await response.json()) as ViaCepResponse;
    // O ViaCEP responde 200 com `{ "erro": true }` para CEP inexistente — o
    // status HTTP sozinho não distingue "não existe" de "achei".
    if (body.erro) return { kind: 'not_found' };
    return structured(postalCode, {
      street: body.logradouro,
      district: body.bairro,
      city: body.localidade,
      state: body.uf,
      ibgeCode: body.ibge,
    });
  } catch (error) {
    return { kind: 'unavailable', reason: reasonOf(error) };
  }
}

/**
 * A SEGUNDA BASE (28/09/2026). O ViaCEP derruba conexao vinda de datacenter
 * de tempos em tempos ("connection reset"), e com ele como UNICA base a loja
 * inteira parava de cotar entrega: sem CEP nao ha rua, sem rua o geocoder nem
 * e chamado, e a cotacao respondia 503 para todo endereco valido. A BrasilAPI
 * consulta Correios, ViaCEP, WideNet e OpenCEP por conta propria; o 404 dela
 * quer dizer que nenhuma dessas conhece o CEP.
 */
async function brasilApi(
  postalCode: string,
  fetchImpl: typeof fetch,
): Promise<ProviderAnswer> {
  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      `https://brasilapi.com.br/api/cep/v1/${postalCode}`,
    );
    if (response.status === 404) return { kind: 'not_found' };
    if (!response.ok)
      return { kind: 'unavailable', reason: `HTTP ${response.status}` };
    const body = (await response.json()) as BrasilApiResponse;
    return structured(postalCode, {
      street: body.street,
      district: body.neighborhood,
      city: body.city,
      state: body.state,
    });
  } catch (error) {
    return { kind: 'unavailable', reason: reasonOf(error) };
  }
}

const PROVIDERS = [
  ['viacep', viaCep],
  ['brasilapi', brasilApi],
] as const;

export async function lookupPostalCodeDetailed(
  raw: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PostalCodeLookup> {
  const postalCode = normalizePostalCode(raw);
  if (!postalCode) return { status: 'not_found', address: null };

  const cached = readCache(postalCode);
  if (cached !== undefined) {
    return cached
      ? { status: 'found', address: cached }
      : { status: 'not_found', address: null };
  }

  const failures: string[] = [];
  let notFound = false;
  for (const [name, provider] of PROVIDERS) {
    const answer = await provider(postalCode, fetchImpl);
    if (answer.kind === 'found') {
      writeCache(postalCode, answer.address);
      return { status: 'found', address: answer.address };
    }
    if (answer.kind === 'not_found') notFound = true;
    else failures.push(`${name}: ${answer.reason}`);
  }

  if (notFound) {
    // Uma base AFIRMOU que o CEP nao existe e nenhuma o achou. So cacheia
    // quando TODAS responderam: com uma fora do ar, a que disse "nao existe"
    // pode so estar desatualizada (CEP novo), e 24 horas de recusa seria caro.
    if (failures.length === 0) writeCache(postalCode, null);
    return { status: 'not_found', address: null };
  }
  // Nenhuma respondeu. NÃO cacheia: cachear a falha faria um soluço de rede
  // virar 24 horas de CEP quebrado. E vai para o log (sem o CEP): e isto que
  // derruba a venda, e em silencio ninguem descobre.
  logger.warn(`Consulta de CEP indisponivel (${failures.join('; ')})`);
  return { status: 'unavailable', address: null };
}

export async function lookupPostalCode(
  raw: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BrazilianAddress | null> {
  return (await lookupPostalCodeDetailed(raw, fetchImpl)).address;
}

/**
 * Monta a linha única que vai para a comanda e para o app do entregador.
 *
 * A ordem é a que o brasileiro lê em voz alta: rua, número, complemento,
 * bairro, cidade. Referência entra no fim porque é a última coisa que o
 * entregador usa — e a primeira que salva quando o mapa erra a porta.
 */
export function composeAddressLine(parts: {
  street?: string | null;
  number?: string | null;
  complement?: string | null;
  district?: string | null;
  city?: string | null;
  state?: string | null;
  reference?: string | null;
}) {
  const streetLine = [parts.street, parts.number].filter(Boolean).join(', ');
  const segments = [
    streetLine,
    parts.complement,
    parts.district,
    [parts.city, parts.state].filter(Boolean).join('/'),
  ].filter((segment) => Boolean(segment) && String(segment).trim().length > 0);

  const line = segments.join(' — ');
  return parts.reference ? `${line} (ref.: ${parts.reference})` : line;
}
