/**
 * Fronteira de leitura das paginas por cursor.
 *
 * Mantem compatibilidade aditiva durante um rolling deploy API-first: a rota
 * historica devolve array (ou `{ data: [...] }`) e a nova devolve o envelope
 * de cursor. O fallback e deliberadamente de UMA pagina: nunca inventa um
 * token de continuacao nem afirma um snapshot do servidor que nao recebeu.
 *
 * Forma desconhecida FALHA — e falha como defeito de contrato, nao como
 * indisponibilidade. O contrato do servidor
 * (services/api/src/common/pagination/cursor-page.ts, `page()`) monta
 * `items` a partir de `rows.slice(0, limit)`, entao `items` e SEMPRE array,
 * inclusive vazio. Um `items` nao-array e portanto deterministico: repetir a
 * chamada devolve o mesmo defeito. Fabricar um 502 aqui fazia a tela prometer
 * "servico indisponivel" e um Retry que jamais poderia dar certo.
 */

/** Identidade versionada emitida no diagnostico; nunca carrega dados. */
export const CURSOR_PAGE_SCHEMA_ID = "cursor-page.v1";

/**
 * Defeito de FORMA numa resposta que o servidor considerou bem-sucedida.
 *
 * Segue o mesmo formato de MalformedFloorMapError (lib/floor-map-authority.ts):
 * status real da resposta (200), `kind` malformed e `code` proprio, para que o
 * diagnostico aponte para o contrato quebrado em vez de um 502 inexistente.
 */
export class MalformedCursorPageError extends Error {
  /**
   * @param {unknown} payload
   */
  constructor(payload) {
    super("cursor_shape_mismatch");
    this.name = "MalformedCursorPageError";
    /** @type {"malformed"} */
    this.kind = "malformed";
    /** @type {200} */
    this.status = 200;
    /** @type {"cursor_shape_mismatch"} */
    this.code = "cursor_shape_mismatch";
    this.schemaId = CURSOR_PAGE_SCHEMA_ID;
    this.payload = payload;
  }
}

/**
 * @template T
 * @param {T[] | { items: T[], nextCursor: string | null, hasMore: boolean, asOf: string } | { data: T[] }} payload
 * @param {string} [observedAt]
 * @returns {{ items: T[], nextCursor: string | null, hasMore: boolean, asOf: string }}
 */
export function parseCursorPage(payload, observedAt) {
  const fallbackAsOf = observedAt ?? new Date().toISOString();

  if (Array.isArray(payload)) {
    return {
      items: payload,
      nextCursor: null,
      hasMore: false,
      asOf: fallbackAsOf,
    };
  }

  if (payload && typeof payload === "object" && "items" in payload) {
    const page =
      /** @type {{ items?: unknown, nextCursor?: unknown, hasMore?: unknown, asOf?: unknown }} */ (
        payload
      );
    if (!Array.isArray(page.items)) {
      throw new MalformedCursorPageError(payload);
    }
    const nextCursor =
      typeof page.nextCursor === "string" ? page.nextCursor : null;
    return {
      items: /** @type {T[]} */ (page.items),
      nextCursor,
      hasMore:
        typeof page.hasMore === "boolean" ? page.hasMore : nextCursor !== null,
      asOf: typeof page.asOf === "string" ? page.asOf : fallbackAsOf,
    };
  }

  if (payload && typeof payload === "object" && "data" in payload) {
    const data = /** @type {{ data?: unknown }} */ (payload).data;
    if (Array.isArray(data)) {
      return {
        items: /** @type {T[]} */ (data),
        nextCursor: null,
        hasMore: false,
        asOf: fallbackAsOf,
      };
    }
  }

  throw new MalformedCursorPageError(payload);
}
