import { Logger } from '@nestjs/common';
import {
  lookupPostalCodeDetailed,
  normalizePostalCode,
} from '../public-store/brazilian-address';
import { foldName } from './fiscal-codes-csv';
import { cityBelongsToState, isBrazilianState } from './fiscal-profile-rules';

/**
 * O CEP DO EMITENTE, com o codigo IBGE do municipio (nota fiscal, passo F1).
 *
 * A NFC-e leva o municipio do emitente pelo codigo IBGE (7 digitos), e o
 * restaurante nao sabe esse numero de cabeca. O CEP resolve: o ViaCEP devolve
 * o codigo junto com rua, bairro, cidade e UF. Quando a resposta veio da
 * segunda base (a BrasilAPI v1 nao traz o codigo), o municipio e procurado
 * pelo NOME na lista oficial do IBGE da UF — uma lista pequena (no maximo 853
 * municipios, MG) e estavel, guardada por um dia.
 *
 * O resultado nunca inventa: sem o codigo, a resposta diz `cityIbgeCode:
 * null` e a tela pede para conferir, em vez de gravar um municipio errado
 * que a SEFAZ recusaria na primeira nota.
 */

export type FiscalPostalCodeAddress = {
  postalCode: string;
  street: string | null;
  district: string | null;
  cityName: string;
  state: string;
  cityIbgeCode: string | null;
};

export type FiscalPostalCodeLookup =
  | { status: 'found'; address: FiscalPostalCodeAddress }
  | { status: 'invalid' }
  | { status: 'not_found' }
  | { status: 'unavailable' };

const IBGE_TIMEOUT_MS = 3_500;
const IBGE_TTL_MS = 24 * 3_600_000;

type IbgeMunicipality = { id?: number | string; nome?: string };
type IbgeCacheEntry = { byName: Map<string, string>; expiresAt: number };
const ibgeCache = new Map<string, IbgeCacheEntry>();

const logger = new Logger('FiscalPostalCode');

export function resetIbgeMunicipalityCache() {
  ibgeCache.clear();
}

/**
 * O codigo IBGE de um municipio pelo nome, na lista oficial da UF. `null`
 * quando a lista nao respondeu ou o nome nao bate com nenhum municipio.
 */
export async function findIbgeMunicipalityCode(
  state: string,
  cityName: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  if (!isBrazilianState(state)) return null;
  const wanted = foldName(cityName)
    .replace(/[-']/gu, ' ')
    .replace(/\s+/gu, ' ');
  const cached = ibgeCache.get(state);
  let byName = cached && cached.expiresAt > Date.now() ? cached.byName : null;
  if (!byName) {
    byName = await fetchStateMunicipalities(state, fetchImpl);
    if (!byName) return null;
    ibgeCache.set(state, { byName, expiresAt: Date.now() + IBGE_TTL_MS });
  }
  return byName.get(wanted) ?? null;
}

async function fetchStateMunicipalities(
  state: string,
  fetchImpl: typeof fetch,
): Promise<Map<string, string> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IBGE_TIMEOUT_MS);
  try {
    const response = await fetchImpl(
      `https://servicodados.ibge.gov.br/api/v1/localidades/estados/${state}/municipios`,
      { signal: controller.signal },
    );
    if (!response.ok) {
      logger.warn(
        `Localidades do IBGE indisponiveis (HTTP ${response.status})`,
      );
      return null;
    }
    const body = (await response.json()) as unknown;
    if (!Array.isArray(body)) return null;
    const byName = new Map<string, string>();
    for (const item of body as IbgeMunicipality[]) {
      const code = String(item.id ?? '');
      if (!/^[0-9]{7}$/u.test(code) || typeof item.nome !== 'string') continue;
      // So municipios DESTA UF: a lista errada nunca vira codigo gravado.
      if (!cityBelongsToState(code, state)) continue;
      byName.set(
        foldName(item.nome).replace(/[-']/gu, ' ').replace(/\s+/gu, ' '),
        code,
      );
    }
    return byName.size > 0 ? byName : null;
  } catch (error) {
    logger.warn(
      `Localidades do IBGE indisponiveis (${error instanceof Error ? error.name : 'erro'})`,
    );
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupFiscalPostalCode(
  raw: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FiscalPostalCodeLookup> {
  const postalCode = normalizePostalCode(raw);
  if (!postalCode) return { status: 'invalid' };

  const lookup = await lookupPostalCodeDetailed(postalCode, fetchImpl);
  if (lookup.status !== 'found') return { status: lookup.status };

  const { address } = lookup;
  if (!isBrazilianState(address.state)) return { status: 'not_found' };
  let cityIbgeCode =
    address.ibgeCode && cityBelongsToState(address.ibgeCode, address.state)
      ? address.ibgeCode
      : null;
  if (!cityIbgeCode) {
    cityIbgeCode = await findIbgeMunicipalityCode(
      address.state,
      address.city,
      fetchImpl,
    );
  }
  return {
    status: 'found',
    address: {
      postalCode,
      street: address.street || null,
      district: address.district || null,
      cityName: address.city,
      state: address.state,
      cityIbgeCode,
    },
  };
}
