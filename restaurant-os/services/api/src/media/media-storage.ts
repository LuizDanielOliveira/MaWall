/**
 * CONTRATO de armazenamento de midia — a parte que nao conhece Nest, Prisma
 * nem AWS.
 *
 * Tudo o que decide SEGURANCA de um upload mora aqui, em funcoes puras: qual
 * tipo de arquivo entra, qual tamanho cabe, onde a chave pousa no bucket e qual
 * URL pode ser devolvida ao navegador. O adapter (R2 ou desligado) so executa;
 * ele nao opina. Isso e o que torna as invariantes testaveis sem credencial —
 * e o motivo de o teste de colisao entre inquilinos rodar sem rede.
 */

/** Espelha o enum `MediaAssetKind`; cada uso tem um limite próprio. */
export const MEDIA_ASSET_KINDS = [
  'STORE_LOGO',
  'STORE_COVER',
  'PRODUCT_PHOTO',
  'PRODUCT_VIDEO',
] as const;

export type MediaAssetKindName = (typeof MEDIA_ASSET_KINDS)[number];

/**
 * ALLOWLIST de tipo, nunca blocklist.
 *
 * O bucket e servido por um dominio publico. Um `text/html` ou um `image/svg+xml`
 * hospedado ali executa script NA ORIGEM do CDN — e se um dia esse dominio
 * compartilhar cookie com a loja, deixa de ser um arquivo e vira um XSS
 * armazenado. SVG fica de fora de proposito: e um documento XML com `<script>`,
 * nao um bitmap.
 */
export const MEDIA_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'video/mp4',
  'video/webm',
] as const;

export type MediaContentType = (typeof MEDIA_CONTENT_TYPES)[number];

const CONTENT_TYPE_EXTENSION: Record<MediaContentType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
};

/**
 * Teto por uso. Uma logo de 8 MB nao e uma logo — e um upload errado que vai
 * custar banda em toda abertura do cardapio. A capa e maior porque e a unica
 * imagem que ocupa a largura inteira da tela.
 */
export const MEDIA_KIND_LIMITS: Record<
  MediaAssetKindName,
  { maxBytes: number }
> = {
  STORE_LOGO: { maxBytes: 2 * 1024 * 1024 },
  STORE_COVER: { maxBytes: 6 * 1024 * 1024 },
  PRODUCT_PHOTO: { maxBytes: 4 * 1024 * 1024 },
  PRODUCT_VIDEO: { maxBytes: 50 * 1024 * 1024 },
};

/** Teto absoluto: nenhum uso pode ultrapassar, nem por configuracao futura. */
export const MEDIA_MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
export const MEDIA_HEADER_BYTES = 4096;
/** Pending keys are never accepted by the public media Worker. */
export const pendingMediaKey = (storageKey: string) => `pending/${storageKey}`;

/** Validade do link assinado. Curto: e um upload, nao um compartilhamento. */
export const MEDIA_UPLOAD_URL_TTL_SECONDS = 300;

/** Codigos de MAQUINA. A tela decide o texto; o cliente decide o retry. */
export const MEDIA_ERROR = {
  STORAGE_NOT_CONFIGURED: 'MEDIA_STORAGE_NOT_CONFIGURED',
  CONTENT_TYPE_REJECTED: 'MEDIA_CONTENT_TYPE_REJECTED',
  TOO_LARGE: 'MEDIA_FILE_TOO_LARGE',
  KIND_INVALID: 'MEDIA_KIND_INVALID',
  SCOPE_INVALID: 'MEDIA_SCOPE_INVALID',
  PUBLIC_URL_INSECURE: 'MEDIA_PUBLIC_URL_INSECURE',
  OBJECT_NOT_FOUND: 'MEDIA_OBJECT_NOT_FOUND',
  OBJECT_MISMATCH: 'MEDIA_OBJECT_MISMATCH',
} as const;

export type MediaErrorCode = (typeof MEDIA_ERROR)[keyof typeof MEDIA_ERROR];

/** Erro de dominio. Quem traduz para HTTP e o servico, num lugar so. */
export class MediaStorageError extends Error {
  constructor(
    readonly code: MediaErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'MediaStorageError';
  }
}

export type MediaScope = { tenantId: string; branchId: string };

export type PresignedUpload = {
  storageKey: string;
  /** URL assinada de PUT. Sempre https — ver `assertHttpsUrl`. */
  uploadUrl: string;
  /** Onde o objeto podera ser lido depois do confirm. Sempre https. */
  publicUrl: string;
  expiresInSeconds: number;
  /**
   * Cabecalhos que o navegador PRECISA repetir no PUT. `Content-Type` esta
   * dentro da assinatura: trocar o tipo na hora do upload invalida a URL.
   */
  requiredHeaders: Record<string, string>;
};

/** O que o armazenamento diz sobre o objeto — a fonte da verdade, nao o cliente. */
export type StoredObjectFacts = {
  contentType: string | null;
  byteSize: number | null;
  /** ETag do objeto. Em PUT simples e o md5 hex; serve de checksum estavel. */
  checksum: string | null;
};

export type MediaStorageDriver = 'r2' | 'disabled';

/**
 * A porta que o resto do sistema enxerga. Duas implementacoes: `R2StorageAdapter`
 * e `DisabledStorageAdapter`. Nenhum consumidor pergunta qual esta ativo — a
 * degradacao aparece como erro nomeado, nunca como sucesso silencioso.
 */
export interface StorageAdapter {
  readonly driver: MediaStorageDriver;
  createUploadUrl(input: {
    storageKey: string;
    contentType: MediaContentType;
    byteSize: number;
  }): Promise<PresignedUpload>;
  /** `null` quando o objeto nao existe — nao e excecao, e resposta. */
  headObject(storageKey: string): Promise<StoredObjectFacts | null>;
  /** Leitura limitada e condicionada à versão observada no HEAD. */
  readObjectHeader(
    storageKey: string,
    facts: { checksum: string; byteSize: number },
  ): Promise<Uint8Array>;
  /** Remove o objeto orfao (upload que o confirm recusou). */
  deleteObject(storageKey: string): Promise<void>;
  /** Copies only the exact pending version validated by the API. */
  promoteObject(
    pendingKey: string,
    storageKey: string,
    checksum: string,
  ): Promise<void>;
  publicUrlFor(storageKey: string): string;
}

/**
 * Identificador que pode virar SEGMENTO DE CAMINHO sem risco.
 *
 * O tenantId vem do JWT, entao hoje e um uuid. Mesmo assim a checagem existe:
 * o dia em que alguem trocar a fonte do escopo por algo controlavel pelo
 * usuario, um `../` no meio do id levaria a chave para fora do prefixo do
 * inquilino — que e exatamente a unica coisa que separa a logo de uma loja da
 * logo de outra.
 */
const SAFE_SCOPE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function assertMediaScope(scope: MediaScope): MediaScope {
  for (const [field, value] of Object.entries(scope)) {
    if (typeof value !== 'string' || !SAFE_SCOPE_SEGMENT.test(value)) {
      throw new MediaStorageError(
        MEDIA_ERROR.SCOPE_INVALID,
        `Escopo de midia invalido em ${field}: o identificador precisa ser opaco e sem separador de caminho.`,
      );
    }
  }
  return scope;
}

export function assertMediaKind(value: unknown): MediaAssetKindName {
  if (
    typeof value !== 'string' ||
    !MEDIA_ASSET_KINDS.includes(value as MediaAssetKindName)
  ) {
    throw new MediaStorageError(
      MEDIA_ERROR.KIND_INVALID,
      `Uso de midia desconhecido. Valores aceitos: ${MEDIA_ASSET_KINDS.join(', ')}.`,
    );
  }
  return value as MediaAssetKindName;
}

export function assertMediaContentType(
  value: unknown,
  kind?: MediaAssetKindName,
): MediaContentType {
  // Normaliza `image/jpeg; charset=binary` e caixa alta antes de comparar: a
  // allowlist so vale se o que ela le for o que o armazenamento vai gravar.
  const normalized =
    typeof value === 'string' ? value.split(';')[0].trim().toLowerCase() : '';
  if (
    !MEDIA_CONTENT_TYPES.includes(normalized as MediaContentType) ||
    (kind !== undefined &&
      normalized.startsWith('video/') !== (kind === 'PRODUCT_VIDEO'))
  ) {
    throw new MediaStorageError(
      MEDIA_ERROR.CONTENT_TYPE_REJECTED,
      'Tipo de arquivo não aceito para este uso de mídia.',
    );
  }
  return normalized as MediaContentType;
}

export function assertMediaByteSize(
  byteSize: unknown,
  kind: MediaAssetKindName,
): number {
  const limit = Math.min(
    MEDIA_KIND_LIMITS[kind].maxBytes,
    MEDIA_MAX_UPLOAD_BYTES,
  );
  if (
    typeof byteSize !== 'number' ||
    !Number.isInteger(byteSize) ||
    byteSize <= 0 ||
    byteSize > limit
  ) {
    throw new MediaStorageError(
      MEDIA_ERROR.TOO_LARGE,
      `Arquivo fora do limite para ${kind}: maximo ${Math.floor(limit / 1024)} KB.`,
    );
  }
  return byteSize;
}

/**
 * A CHAVE, e o unico ponto onde o isolamento entre inquilinos e escrito.
 *
 * Formato: `tenants/<tenantId>/branches/<branchId>/<uso>/<aleatorio>.<ext>`
 *
 * Duas propriedades importam e as duas sao testadas:
 *  1. o prefixo `tenants/<tenantId>/branches/<branchId>/` e obrigatorio, entao
 *     um PUT assinado para a loja A nunca alcanca um objeto da loja B;
 *  2. o sufixo e aleatorio, entao nem o proprio inquilino sobrescreve por
 *     acidente uma imagem que outra tela ainda esta exibindo.
 */
export function buildStorageKey(input: {
  scope: MediaScope;
  kind: MediaAssetKindName;
  contentType: MediaContentType;
  randomId: string;
}): string {
  const { tenantId, branchId } = assertMediaScope(input.scope);
  const kind = assertMediaKind(input.kind);
  const contentType = assertMediaContentType(input.contentType, kind);
  if (!/^[a-z0-9]{16,64}$/.test(input.randomId)) {
    throw new MediaStorageError(
      MEDIA_ERROR.SCOPE_INVALID,
      'Identificador aleatorio de objeto invalido.',
    );
  }

  return [
    'tenants',
    tenantId,
    'branches',
    branchId,
    kind.toLowerCase(),
    `${input.randomId}.${CONTENT_TYPE_EXTENSION[contentType]}`,
  ].join('/');
}

/** O prefixo que toda chave daquela filial precisa ter. Usado na verificacao. */
export function storageKeyPrefix(scope: MediaScope): string {
  const { tenantId, branchId } = assertMediaScope(scope);
  return `tenants/${tenantId}/branches/${branchId}/`;
}

/**
 * Confere que uma chave RECEBIDA pertence a quem esta pedindo.
 *
 * O confirm recebe a chave de volta pelo corpo da requisicao. Sem esta funcao,
 * um dono da loja A poderia confirmar a chave da loja B e gravar na propria
 * tabela uma URL que aponta para a imagem alheia — e, pior, o delete de
 * objeto orfao passaria a apagar arquivo dos outros.
 */
export function assertStorageKeyBelongsTo(
  storageKey: unknown,
  scope: MediaScope,
  kind?: MediaAssetKindName,
): string {
  const prefix = storageKeyPrefix(scope);
  if (
    typeof storageKey !== 'string' ||
    storageKey.length > 512 ||
    !storageKey.startsWith(prefix) ||
    storageKey.includes('..') ||
    storageKey.includes('//')
  ) {
    throw new MediaStorageError(
      MEDIA_ERROR.SCOPE_INVALID,
      'A chave enviada nao pertence a esta filial.',
    );
  }
  const suffix = storageKey.slice(prefix.length);
  const match =
    /^(store_logo|store_cover|product_photo|product_video)\/([a-z0-9]{16,64})\.(jpg|png|webp|avif|mp4|webm)$/.exec(
      suffix,
    );
  if (!match || (kind !== undefined && match[1] !== kind.toLowerCase())) {
    throw new MediaStorageError(
      MEDIA_ERROR.SCOPE_INVALID,
      'A chave não corresponde ao uso de mídia informado.',
    );
  }
  return storageKey;
}

export function assertStorageKeyContentType(
  storageKey: string,
  contentType: MediaContentType,
): void {
  if (!storageKey.endsWith(`.${CONTENT_TYPE_EXTENSION[contentType]}`)) {
    throw new MediaStorageError(
      MEDIA_ERROR.OBJECT_MISMATCH,
      'O formato recebido não corresponde à extensão autorizada.',
    );
  }
}

/**
 * https e requisito, nao preferencia.
 *
 * A URL sai daqui para o `<img>` de uma pagina https; em http o navegador
 * bloqueia como mixed content e a imagem simplesmente nao aparece — falha que
 * so se enxerga no console do cliente final. Falhar no servidor e mais barato.
 */
export function assertHttpsUrl(value: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new MediaStorageError(
      MEDIA_ERROR.PUBLIC_URL_INSECURE,
      `${label} nao e uma URL valida.`,
    );
  }
  if (parsed.protocol !== 'https:') {
    throw new MediaStorageError(
      MEDIA_ERROR.PUBLIC_URL_INSECURE,
      `${label} precisa ser https; ${parsed.protocol}// nao e aceito.`,
    );
  }
  return parsed.toString();
}

/** Junta base publica + chave sem depender de barra final na configuracao. */
export function joinPublicUrl(
  publicBaseUrl: string,
  storageKey: string,
): string {
  const base = publicBaseUrl.endsWith('/')
    ? publicBaseUrl
    : `${publicBaseUrl}/`;
  return assertHttpsUrl(`${base}${storageKey}`, 'MEDIA_PUBLIC_BASE_URL');
}

/** Foco da imagem em 0..1. Fora disso o recorte da tela sai do enquadramento. */
export function assertFocalPoint(value: unknown, label: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1
  ) {
    throw new MediaStorageError(
      MEDIA_ERROR.OBJECT_MISMATCH,
      `${label} precisa estar entre 0 e 1.`,
    );
  }
  return value;
}
