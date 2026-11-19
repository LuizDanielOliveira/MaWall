/*
 * O ERRO CURTO das linhas de fila (Hoje): a linha tem molde de altura fixa, e
 * o retorno ocupa o lugar do texto de apoio. Por isso a tela usa uma frase
 * curta propria para os erros conhecidos (armazenamento de fotos desligado,
 * sem permissao, mudou no meio, foto grande ou de tipo errado) e uma frase
 * curta generica para o resto, nunca o texto longo do servidor.
 * Comentario sem acento (catraca de i18n).
 */

export const SHORT_ERROR_KINDS = ["storage", "permission", "changed", "size", "type", "other"] as const;
export type ShortErrorKind = (typeof SHORT_ERROR_KINDS)[number];

type ErrorLike = { status?: unknown; code?: unknown; payload?: { code?: unknown } | null } | null | undefined;

const STORAGE_CODES = new Set(["MEDIA_STORAGE_NOT_CONFIGURED", "MEDIA_PUBLIC_URL_INSECURE"]);

/** O tipo curto de um erro de API (status e `code` do corpo). */
export function shortErrorKind(error: unknown): ShortErrorKind {
  const record = (typeof error === "object" ? error : null) as ErrorLike;
  const code = record?.payload?.code ?? record?.code;
  if (typeof code === "string" && STORAGE_CODES.has(code)) return "storage";
  if (code === "MEDIA_FILE_TOO_LARGE") return "size";
  if (code === "MEDIA_CONTENT_TYPE_REJECTED") return "type";
  if (record?.status === 403) return "permission";
  if (record?.status === 409) return "changed";
  return "other";
}

/** O tipo curto a partir da chave do envio de foto (`productUploadErrorKey`). */
export function shortKindOfUpload(key: string): ShortErrorKind {
  if (key === "configuration") return "storage";
  if (key === "permission") return "permission";
  if (key === "size" || key === "dimensions") return "size";
  if (key === "type") return "type";
  return "other";
}

export function shortErrorKey(kind: ShortErrorKind): string {
  return `cardapio.errors.short.${kind}`;
}
