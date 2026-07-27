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

export async function lookupPostalCode(
  raw: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BrazilianAddress | null> {
  const postalCode = normalizePostalCode(raw);
  if (!postalCode) return null;

  const cached = readCache(postalCode);
  if (cached !== undefined) return cached;

  const controller = new AbortController();
  // 4s: o cliente está digitando o endereço com o dedo, numa rede móvel. Além
  // disso ele já desistiu de esperar e vai preencher na mão.
  const timer = setTimeout(() => controller.abort(), 4_000);

  try {
    const response = await fetchImpl(
      `https://viacep.com.br/ws/${postalCode}/json/`,
      { signal: controller.signal },
    );
    if (!response.ok) return null;

    const body = (await response.json()) as ViaCepResponse;
    // O ViaCEP responde 200 com `{ "erro": true }` para CEP inexistente — o
    // status HTTP sozinho não distingue "não existe" de "achei".
    if (body.erro) {
      writeCache(postalCode, null);
      return null;
    }

    const address: BrazilianAddress = {
      postalCode,
      street: (body.logradouro ?? '').trim(),
      district: (body.bairro ?? '').trim(),
      city: (body.localidade ?? '').trim(),
      state: (body.uf ?? '').trim().toUpperCase(),
    };

    // CEP de cidade inteira (final 000) vem sem logradouro. É válido, e o
    // cliente vai ter que digitar a rua — mas cidade e UF já economizam dois
    // campos e evitam erro de digitação no que importa para a taxa.
    if (!address.city || !address.state) {
      writeCache(postalCode, null);
      return null;
    }

    writeCache(postalCode, address);
    return address;
  } catch {
    // Timeout ou rede: NÃO cacheia. Cachear a falha faria um soluço de 4
    // segundos virar 24 horas de CEP quebrado.
    return null;
  } finally {
    clearTimeout(timer);
  }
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
