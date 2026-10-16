import { redactAiText } from '../common/ai-privacy';
import type { ChatWebSource } from './chat-web-research';

/**
 * OS LUGARES QUE A RESPOSTA MOSTRA NO MAPA.
 *
 * "Quem sao meus concorrentes?" pede nomes e um mapa, nao um paragrafo. O
 * modelo so diz QUAL lugar mostrar: o nome, a fonte web (ref + JSON Pointer)
 * onde esse nome esta escrito e, se quiser, a regiao (bairro, cidade). O
 * servidor confere que o nome esta mesmo na fonte desta pergunta, e o resto
 * sai da fonte: o endereco da pagina, o site e o @ do perfil. A consulta do
 * mapa e o nome + a regiao, nunca coordenada inventada; o mapa (Google Maps)
 * acha o lugar real, com nota e endereco, do lado da tela.
 *
 * Contrato com a tela (resposta e historico): campo opcional `places`.
 */
export type ChatPlace = Readonly<{
  id: string;
  name: string;
  area: string | null;
  /** O que o mapa procura: nome + regiao. */
  mapQuery: string;
  ref: string;
  site: string;
  url: string;
  handle: string | null;
  note: string | null;
}>;

/** O que o modelo pede na resposta estruturada (ver `chat-claims.ts`). */
export type ChatPlaceRequest = Readonly<{
  name: string;
  ref: string;
  path: string;
  area: string;
  note: string;
}>;

export const CHAT_PLACE_LIMIT = 8;
const NAME_CHARS = 80;
const AREA_CHARS = 80;
const NOTE_CHARS = 140;

export const CHAT_PLACES_SCHEMA = {
  type: 'array',
  description:
    'Lugares reais encontrados na pesquisa web DESTA pergunta (concorrentes, fornecedores, restaurantes da região) para mostrar no mapa. Vazio quando a resposta não fala de lugares. O name aparece literalmente na fonte web apontada.',
  items: {
    type: 'object',
    properties: {
      name: {
        type: 'string',
        description:
          'Nome do lugar exatamente como está na fonte (título, perfil ou trecho).',
      },
      ref: { type: 'string', description: 'Ref web:N onde o nome aparece.' },
      path: {
        type: 'string',
        description:
          'JSON Pointer do campo com o nome: /titulo, /perfil ou /trechos/N.',
      },
      area: {
        type: 'string',
        description:
          'Bairro e cidade do lugar, se a fonte ou a pergunta disser (ex.: "Nova Sorocaba, Sorocaba"); "" se não souber.',
      },
      note: {
        type: 'string',
        description:
          'Uma linha sobre o lugar tirada da fonte (tipo de cozinha, faixa de preço, nota); "" se não houver. Sem números que não estejam na fonte.',
      },
    },
    required: ['name', 'ref', 'path', 'area', 'note'],
    additionalProperties: false,
  },
} as const;

/** Formato errado invalida a resposta; ausente (resposta antiga) vale vazio. */
export function parsePlaceRequests(value: unknown): ChatPlaceRequest[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const requests: ChatPlaceRequest[] = [];
  for (const item of value) {
    if (!isRecord(item)) return null;
    const { name, ref, path, area, note } = item;
    if (
      typeof name !== 'string' ||
      typeof ref !== 'string' ||
      typeof path !== 'string' ||
      (area !== undefined && typeof area !== 'string') ||
      (note !== undefined && typeof note !== 'string')
    )
      return null;
    if (requests.length >= CHAT_PLACE_LIMIT) continue;
    requests.push({
      name,
      ref,
      path,
      area: typeof area === 'string' ? area : '',
      note: typeof note === 'string' ? note : '',
    });
  }
  return requests;
}

/**
 * So passa o lugar cujo nome esta escrito na fonte web desta pergunta, no
 * caminho apontado. Nome repetido entra uma vez.
 */
export function buildChatPlaces(
  requests: readonly ChatPlaceRequest[],
  sources: ReadonlyMap<string, ChatWebSource>,
  fallbackArea: string | null,
): ChatPlace[] {
  const places: ChatPlace[] = [];
  const seen = new Set<string>();
  for (const request of requests) {
    if (places.length >= CHAT_PLACE_LIMIT) break;
    const source = sources.get(request.ref);
    if (!source) continue;
    const name = clean(request.name, NAME_CHARS);
    if (name.length < 2) continue;
    const field = resolvePath(source, request.path);
    if (typeof field !== 'string' || !containsText(field, name)) continue;
    const key = name.toLocaleLowerCase('pt-BR');
    if (seen.has(key)) continue;
    seen.add(key);
    const area = clean(request.area, AREA_CHARS) || fallbackArea || null;
    const note = clean(request.note, NOTE_CHARS);
    places.push({
      id: `place:${places.length + 1}`,
      name,
      area,
      mapQuery: area ? `${name}, ${area}` : name,
      ref: source.ref,
      site: source.site,
      url: source.url,
      handle: source.perfil ?? null,
      // Numero na nota so se estiver escrito na propria fonte.
      note: note && numbersAreInSource(note, source) ? note : null,
    });
  }
  return places;
}

export function parseStoredPlaces(value: unknown): ChatPlace[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isChatPlace).slice(0, CHAT_PLACE_LIMIT);
}

function isChatPlace(value: unknown): value is ChatPlace {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.mapQuery === 'string' &&
    typeof value.ref === 'string' &&
    typeof value.site === 'string' &&
    typeof value.url === 'string' &&
    /^https?:\/\//i.test(value.url) &&
    (value.area === null || typeof value.area === 'string') &&
    (value.handle === null || typeof value.handle === 'string') &&
    (value.note === null || typeof value.note === 'string')
  );
}

function clean(value: string, limit: number): string {
  return redactAiText(value.replace(/\s+/g, ' ').trim()).slice(0, limit).trim();
}

function numbersAreInSource(note: string, source: ChatWebSource): boolean {
  const numbers = note.match(/\d+(?:[.,]\d+)*/g) ?? [];
  if (numbers.length === 0) return true;
  const haystack = [source.titulo, ...source.trechos].join(' ');
  return numbers.every((number) => haystack.includes(number));
}

function containsText(text: string, candidate: string): boolean {
  const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`,
    'iu',
  ).test(text);
}

function resolvePath(root: unknown, pointer: string): unknown {
  if (pointer === '' || pointer === '/') return root;
  if (!pointer.startsWith('/')) return undefined;
  let current = root;
  for (const raw of pointer.slice(1).split('/')) {
    const segment = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(current) && /^\d+$/.test(segment)) {
      current = current[Number(segment)];
    } else if (isRecord(current) && Object.hasOwn(current, segment)) {
      current = current[segment];
    } else {
      return undefined;
    }
  }
  return current;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
