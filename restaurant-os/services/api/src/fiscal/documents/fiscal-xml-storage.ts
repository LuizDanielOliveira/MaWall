import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Logger } from '@nestjs/common';

/**
 * O XML DA NOTA FISCAL EM ARMAZENAMENTO PRIVADO (nota fiscal, passo F2).
 *
 * POR QUE NAO O BUCKET DE MIDIA. O armazenamento da casa e o R2 pela API S3
 * (`media/r2-storage.adapter.ts`), mas o bucket de midia e servido por um
 * dominio PUBLICO (`services/media-public`): logo, capa e foto de produto sao
 * para qualquer um ver. O XML da NFC-e leva o CPF do consumidor e o total da
 * venda, e fica 5 anos: ele vai para um bucket proprio, SEM dominio publico,
 * lido so pela API com credencial propria. O resolvedor abaixo recusa
 * configurar o bucket de midia como bucket fiscal.
 *
 * O QUE ESTE ARQUIVO GARANTE, sem rede (o spec prova cada item):
 *   - a chave do objeto mora sob `fiscal-xml/<tenant>/<filial>/...`, com os
 *     dois ids conferidos como segmento opaco (sem `../`), e e conferida de
 *     volta antes de qualquer leitura;
 *   - ESCRITA UNICA: o PUT vai com `If-None-Match: *`. A nota autorizada nunca
 *     e sobrescrita; repetir o MESMO XML e idempotente, um XML DIFERENTE na
 *     mesma chave e recusado com codigo proprio;
 *   - o SHA-256 e calculado AQUI, sobre os bytes gravados, e conferido de novo
 *     na leitura: o banco guarda a chave e o hash, e um objeto trocado no
 *     bucket nao passa por XML valido;
 *   - nao existe URL publica: a porta nao tem `publicUrlFor`, e a tela recebe
 *     o XML pela API, com permissao;
 *   - TODA falha sai com codigo nomeado (`FiscalXmlStorageError`): a falha
 *     do proprio armazenamento (rede, 403, 5xx) vira `FISCAL_XML_UNAVAILABLE`,
 *     sem ecoar a mensagem do SDK; o erro original fica em `cause`, para o
 *     log do servidor. Nada daqui vira 500 cru numa rota.
 */

export const FISCAL_XML_ROOT = 'fiscal-xml';

/** Uma NFC-e tem dezenas de KB; 1 MiB e folga, nao alvo. */
export const FISCAL_XML_MAX_BYTES = 1024 * 1024;

/** O XML autorizado da nota e o do evento de cancelamento. */
export type FiscalXmlKind = 'AUTHORIZATION' | 'CANCELLATION';

export type FiscalXmlScope = { tenantId: string; branchId: string };

export const FISCAL_XML_ERROR = {
  NOT_CONFIGURED: 'FISCAL_XML_STORAGE_NOT_CONFIGURED',
  SCOPE_INVALID: 'FISCAL_XML_SCOPE_INVALID',
  KEY_INVALID: 'FISCAL_XML_KEY_INVALID',
  PAYLOAD_INVALID: 'FISCAL_XML_PAYLOAD_INVALID',
  CONFLICT: 'FISCAL_XML_CONFLICT',
  NOT_FOUND: 'FISCAL_XML_NOT_FOUND',
  INTEGRITY: 'FISCAL_XML_INTEGRITY',
  /** O armazenamento nao respondeu ou recusou (rede, 403, 5xx): tente de novo. */
  UNAVAILABLE: 'FISCAL_XML_UNAVAILABLE',
} as const;

export type FiscalXmlErrorCode =
  (typeof FISCAL_XML_ERROR)[keyof typeof FISCAL_XML_ERROR];

export class FiscalXmlStorageError extends Error {
  constructor(
    readonly code: FiscalXmlErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'FiscalXmlStorageError';
  }
}

/** Mesmo criterio do escopo de midia: id opaco, sem separador de caminho. */
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
/** A chave de acesso da NFC-e (modelo 65), com CNPJ alfanumerico. */
const ACCESS_KEY = /^[0-9]{6}[0-9A-Z]{12}[0-9]{2}65[0-9]{22}$/;
const KEY_SHAPE =
  /^fiscal-xml\/([A-Za-z0-9][A-Za-z0-9_-]{0,63})\/([A-Za-z0-9][A-Za-z0-9_-]{0,63})\/(20[0-9]{2})\/(0[1-9]|1[0-2])\/([0-9A-Z]{44})-(nfce(?:-[0-9a-f]{64})?|cancelamento)\.xml$/;
const VOID_KEY_SHAPE =
  /^fiscal-xml\/([A-Za-z0-9][A-Za-z0-9_-]{0,63})\/([A-Za-z0-9][A-Za-z0-9_-]{0,63})\/(20[0-9]{2})\/inutilizacoes\/([A-Za-z0-9][A-Za-z0-9_-]{0,63})\.xml$/;
const SHA256 = /^[0-9a-f]{64}$/;

function assertScope(scope: FiscalXmlScope): FiscalXmlScope {
  for (const [field, value] of Object.entries(scope)) {
    if (typeof value !== 'string' || !SAFE_SEGMENT.test(value)) {
      throw new FiscalXmlStorageError(
        FISCAL_XML_ERROR.SCOPE_INVALID,
        `Escopo do XML fiscal invalido em ${field}.`,
      );
    }
  }
  return scope;
}

/**
 * `fiscal-xml/<tenant>/<filial>/<AAAA>/<MM>/<chave>-nfce.xml` (ou
 * `-cancelamento.xml`). Ano e mes vem da PROPRIA chave de acesso (posicoes 3
 * a 6, AAMM da emissao): a pasta e a do mes da nota, e a exportacao mensal
 * ao contador lista um prefixo so.
 */
export function buildFiscalXmlKey(input: {
  scope: FiscalXmlScope;
  accessKey: string;
  kind: FiscalXmlKind;
  /** A validated replacement preserves the invalid legacy object untouched. */
  revisionSha256?: string;
}): string {
  const { tenantId, branchId } = assertScope(input.scope);
  if (!ACCESS_KEY.test(input.accessKey)) {
    throw new FiscalXmlStorageError(
      FISCAL_XML_ERROR.KEY_INVALID,
      'Chave de acesso da NFC-e fora do formato.',
    );
  }
  const year = `20${input.accessKey.slice(2, 4)}`;
  const month = input.accessKey.slice(4, 6);
  if (!/^(0[1-9]|1[0-2])$/.test(month)) {
    throw new FiscalXmlStorageError(
      FISCAL_XML_ERROR.KEY_INVALID,
      'Chave de acesso com mes de emissao invalido.',
    );
  }
  if (
    input.revisionSha256 &&
    (input.kind !== 'AUTHORIZATION' || !SHA256.test(input.revisionSha256))
  ) {
    throw new FiscalXmlStorageError(
      FISCAL_XML_ERROR.KEY_INVALID,
      'Hash da revisao fiscal invalido.',
    );
  }
  const suffix =
    input.kind === 'AUTHORIZATION'
      ? `nfce${input.revisionSha256 ? `-${input.revisionSha256}` : ''}`
      : 'cancelamento';
  return `${FISCAL_XML_ROOT}/${tenantId}/${branchId}/${year}/${month}/${input.accessKey}-${suffix}.xml`;
}

/**
 * A chave pertence a ESTE tenant e a ESTA filial? E conferida antes de toda
 * leitura: uma linha adulterada no banco nao abre o XML de outro restaurante.
 */
export function assertFiscalXmlKeyBelongsTo(
  key: string,
  scope: FiscalXmlScope,
): string {
  const { tenantId, branchId } = assertScope(scope);
  const match = KEY_SHAPE.exec(key) ?? VOID_KEY_SHAPE.exec(key);
  if (!match || match[1] !== tenantId || match[2] !== branchId) {
    throw new FiscalXmlStorageError(
      FISCAL_XML_ERROR.KEY_INVALID,
      'Chave do XML fiscal fora do escopo desta filial.',
    );
  }
  return key;
}

export function buildFiscalVoidXmlKey(
  scope: FiscalXmlScope,
  year: number,
  id: string,
): string {
  assertScope(scope);
  if (
    !Number.isInteger(year) ||
    year < 2000 ||
    year > 2099 ||
    !SAFE_SEGMENT.test(id)
  )
    throw new FiscalXmlStorageError(
      FISCAL_XML_ERROR.KEY_INVALID,
      'Chave da inutilizacao invalida.',
    );
  return `${FISCAL_XML_ROOT}/${scope.tenantId}/${scope.branchId}/${year}/inutilizacoes/${id}.xml`;
}

export function fiscalXmlSha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * O que o provedor devolveu e um documento XML? Nao interpreta o XML (nenhum
 * parser aqui, nenhuma entidade externa): confere tamanho, UTF-8 e que o
 * primeiro caractere util e `<`.
 */
export function assertFiscalXmlPayload(xml: Uint8Array): Buffer {
  const bytes = Buffer.from(xml);
  if (bytes.byteLength === 0 || bytes.byteLength > FISCAL_XML_MAX_BYTES) {
    throw new FiscalXmlStorageError(
      FISCAL_XML_ERROR.PAYLOAD_INVALID,
      'XML fiscal vazio ou maior que o limite.',
    );
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = '';
  }
  if (!/^\uFEFF?\s*</.test(text)) {
    throw new FiscalXmlStorageError(
      FISCAL_XML_ERROR.PAYLOAD_INVALID,
      'O conteudo nao e um XML em UTF-8.',
    );
  }
  return bytes;
}

export type StoredFiscalXml = {
  key: string;
  sha256: string;
  byteSize: number;
  /** false = o mesmo XML ja estava guardado (repeticao idempotente). */
  created: boolean;
};

/** A porta. Nao tem URL publica, de proposito. */
export interface FiscalXmlStore {
  readonly driver: 'r2' | 'memory' | 'disabled';
  put(
    scope: FiscalXmlScope,
    key: string,
    xml: Uint8Array,
  ): Promise<StoredFiscalXml>;
  /** Le e confere o hash que o banco guardou. */
  get(
    scope: FiscalXmlScope,
    key: string,
    expectedSha256: string,
  ): Promise<Buffer>;
}

function assertExpectedSha(value: string): string {
  if (!SHA256.test(value)) {
    throw new FiscalXmlStorageError(
      FISCAL_XML_ERROR.INTEGRITY,
      'Hash do XML fiscal fora do formato.',
    );
  }
  return value;
}

function conflict(): FiscalXmlStorageError {
  return new FiscalXmlStorageError(
    FISCAL_XML_ERROR.CONFLICT,
    'Ja existe outro XML guardado para esta nota; nada foi sobrescrito.',
  );
}

function integrity(): FiscalXmlStorageError {
  return new FiscalXmlStorageError(
    FISCAL_XML_ERROR.INTEGRITY,
    'O XML guardado nao confere com o hash registrado na nota.',
  );
}

function notFound(): FiscalXmlStorageError {
  return new FiscalXmlStorageError(
    FISCAL_XML_ERROR.NOT_FOUND,
    'XML fiscal nao encontrado no armazenamento.',
  );
}

/**
 * A falha do armazenamento em si. A mensagem e nossa (a do SDK pode trazer
 * bucket, endpoint ou corpo da resposta); o erro original vai em `cause`.
 */
function unavailable(cause: unknown): FiscalXmlStorageError {
  if (cause instanceof FiscalXmlStorageError) return cause;
  return new FiscalXmlStorageError(
    FISCAL_XML_ERROR.UNAVAILABLE,
    'Armazenamento do XML fiscal indisponivel; tente de novo.',
    { cause },
  );
}

/** Sem configuracao: toda chamada falha com codigo nomeado, nunca em silencio. */
export class DisabledFiscalXmlStore implements FiscalXmlStore {
  readonly driver = 'disabled' as const;

  put(): Promise<StoredFiscalXml> {
    return Promise.reject(this.refusal());
  }

  get(): Promise<Buffer> {
    return Promise.reject(this.refusal());
  }

  private refusal() {
    return new FiscalXmlStorageError(
      FISCAL_XML_ERROR.NOT_CONFIGURED,
      'Armazenamento privado do XML fiscal nao configurado.',
    );
  }
}

/**
 * Em memoria, com as MESMAS regras do R2 (escrita unica, hash conferido).
 * Para teste e desenvolvimento local; o resolvedor nunca o escolhe.
 */
export class InMemoryFiscalXmlStore implements FiscalXmlStore {
  readonly driver = 'memory' as const;
  private readonly objects = new Map<string, Buffer>();

  put(
    scope: FiscalXmlScope,
    key: string,
    xml: Uint8Array,
  ): Promise<StoredFiscalXml> {
    return Promise.resolve().then(() => {
      assertFiscalXmlKeyBelongsTo(key, scope);
      const bytes = assertFiscalXmlPayload(xml);
      const sha256 = fiscalXmlSha256(bytes);
      const existing = this.objects.get(key);
      if (existing) {
        if (fiscalXmlSha256(existing) !== sha256) throw conflict();
        return { key, sha256, byteSize: bytes.byteLength, created: false };
      }
      this.objects.set(key, Buffer.from(bytes));
      return { key, sha256, byteSize: bytes.byteLength, created: true };
    });
  }

  get(
    scope: FiscalXmlScope,
    key: string,
    expectedSha256: string,
  ): Promise<Buffer> {
    return Promise.resolve().then(() => {
      assertFiscalXmlKeyBelongsTo(key, scope);
      const expected = assertExpectedSha(expectedSha256);
      const bytes = this.objects.get(key);
      if (!bytes) throw notFound();
      if (fiscalXmlSha256(bytes) !== expected) throw integrity();
      return Buffer.from(bytes);
    });
  }

  /** So para o teste simular um objeto trocado no bucket. */
  tamperForTest(key: string, xml: Uint8Array): void {
    this.objects.set(key, Buffer.from(xml));
  }
}

export type FiscalXmlR2Config = {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

type S3Sender = Pick<S3Client, 'send'>;

/** R2 privado pela API S3. Sem dominio publico e sem URL assinada de leitura. */
export class R2PrivateFiscalXmlStore implements FiscalXmlStore {
  readonly driver = 'r2' as const;
  private readonly client: S3Sender;

  constructor(
    private readonly config: FiscalXmlR2Config,
    client?: S3Sender,
  ) {
    this.client =
      client ??
      new S3Client({
        region: 'auto',
        endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
        // A gravacao roda no job da nota, fora da transacao do banco; prazo
        // curto e uma repeticao: o job tenta de novo, a escrita e unica.
        requestHandler: { connectionTimeout: 3_000, requestTimeout: 10_000 },
        maxAttempts: 2,
      });
  }

  async put(
    scope: FiscalXmlScope,
    key: string,
    xml: Uint8Array,
  ): Promise<StoredFiscalXml> {
    assertFiscalXmlKeyBelongsTo(key, scope);
    const bytes = assertFiscalXmlPayload(xml);
    const sha256 = fiscalXmlSha256(bytes);
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.config.bucket,
          Key: key,
          Body: bytes,
          ContentType: 'application/xml; charset=utf-8',
          ContentLength: bytes.byteLength,
          // ESCRITA UNICA: a nota autorizada nunca e sobrescrita.
          IfNoneMatch: '*',
          Metadata: { sha256 },
        }),
      );
      return { key, sha256, byteSize: bytes.byteLength, created: true };
    } catch (error) {
      if (!isExistingFiscalXml(error)) throw unavailable(error);
    }
    // Ja existe: o mesmo XML e repeticao idempotente; outro e conflito.
    const current = await this.read(key);
    if (fiscalXmlSha256(current) !== sha256) throw conflict();
    return { key, sha256, byteSize: bytes.byteLength, created: false };
  }

  async get(
    scope: FiscalXmlScope,
    key: string,
    expectedSha256: string,
  ): Promise<Buffer> {
    assertFiscalXmlKeyBelongsTo(key, scope);
    const expected = assertExpectedSha(expectedSha256);
    const bytes = await this.read(key);
    if (fiscalXmlSha256(bytes) !== expected) throw integrity();
    return bytes;
  }

  private async read(key: string): Promise<Buffer> {
    let response: { Body?: unknown };
    try {
      response = await this.client.send(
        new GetObjectCommand({ Bucket: this.config.bucket, Key: key }),
      );
    } catch (error) {
      if (isNotFound(error)) throw notFound();
      throw unavailable(error);
    }
    // O corpo chega aos poucos: a conexao que cai no meio tambem e falha do
    // armazenamento, com codigo nomeado.
    try {
      return await readBody(response.Body);
    } catch (error) {
      throw unavailable(error);
    }
  }
}

async function readBody(body: unknown): Promise<Buffer> {
  const sdkBody = body as {
    transformToByteArray?: () => Promise<Uint8Array>;
  } | null;
  if (
    typeof sdkBody === 'object' &&
    sdkBody !== null &&
    typeof sdkBody.transformToByteArray === 'function'
  ) {
    const bytes = await sdkBody.transformToByteArray();
    if (bytes.byteLength > FISCAL_XML_MAX_BYTES) throw integrity();
    return Buffer.from(bytes);
  }
  if (body instanceof Readable) {
    const parts: Buffer[] = [];
    let received = 0;
    for await (const chunk of body) {
      const piece = Buffer.from(chunk as Uint8Array);
      received += piece.byteLength;
      if (received > FISCAL_XML_MAX_BYTES) {
        body.destroy();
        throw integrity();
      }
      parts.push(piece);
    }
    return Buffer.concat(parts, received);
  }
  throw notFound();
}

function httpStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  const metadata = (error as { $metadata?: { httpStatusCode?: unknown } })
    .$metadata;
  return typeof metadata?.httpStatusCode === 'number'
    ? metadata.httpStatusCode
    : null;
}

function isExistingFiscalXml(error: unknown): boolean {
  if (httpStatus(error) === 412) return true;
  // R2 bucket retention can reject an existing object before evaluating
  // If-None-Match. Reconcile only this named lock refusal; the GET and hash
  // comparison below still decide whether the stored XML is identical.
  return (
    httpStatus(error) === 409 &&
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'ObjectLockedByBucketPolicy'
  );
}

function isNotFound(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return (
    name === 'NoSuchKey' || name === 'NotFound' || httpStatus(error) === 404
  );
}

/**
 * As variaveis do bucket fiscal. Credencial PROPRIA, nao a da midia: o token
 * do bucket publico nao deve conseguir ler nota, e vice-versa.
 */
export const FISCAL_XML_R2_REQUIRED_KEYS = [
  'FISCAL_XML_R2_ACCOUNT_ID',
  'FISCAL_XML_R2_BUCKET',
  'FISCAL_XML_R2_ACCESS_KEY_ID',
  'FISCAL_XML_R2_SECRET_ACCESS_KEY',
] as const;

export type FiscalXmlStorageResolution =
  | {
      driver: 'disabled';
      reason: 'NOT_REQUESTED' | 'MISSING' | 'PUBLIC_BUCKET';
      missing: readonly string[];
    }
  | { driver: 'r2'; config: FiscalXmlR2Config };

/**
 * Resolve SEM nunca ligar por acidente (mesma disciplina de
 * `resolveMediaStorage`): so `FISCAL_XML_STORAGE_DRIVER=r2` com as quatro
 * variaveis liga; e o bucket fiscal nunca pode ser o bucket PUBLICO de midia.
 * Nunca devolve valor de credencial, so o NOME do que falta.
 */
export function resolveFiscalXmlStorage(
  getValue: (key: string) => unknown,
): FiscalXmlStorageResolution {
  if (getValue('FISCAL_XML_STORAGE_DRIVER') !== 'r2') {
    return { driver: 'disabled', reason: 'NOT_REQUESTED', missing: [] };
  }
  const values = new Map<string, string>();
  const missing: string[] = [];
  for (const key of FISCAL_XML_R2_REQUIRED_KEYS) {
    const value = getValue(key);
    if (typeof value === 'string' && value.trim() !== '') {
      values.set(key, value.trim());
    } else {
      missing.push(key);
    }
  }
  if (missing.length > 0)
    return { driver: 'disabled', reason: 'MISSING', missing };

  const bucket = values.get('FISCAL_XML_R2_BUCKET') as string;
  const mediaBucket = getValue('MEDIA_R2_BUCKET');
  if (typeof mediaBucket === 'string' && mediaBucket.trim() === bucket) {
    return { driver: 'disabled', reason: 'PUBLIC_BUCKET', missing: [] };
  }
  return {
    driver: 'r2',
    config: {
      accountId: values.get('FISCAL_XML_R2_ACCOUNT_ID') as string,
      bucket,
      accessKeyId: values.get('FISCAL_XML_R2_ACCESS_KEY_ID') as string,
      secretAccessKey: values.get('FISCAL_XML_R2_SECRET_ACCESS_KEY') as string,
    },
  };
}

export function createFiscalXmlStore(
  getValue: (key: string) => unknown,
  logger: Pick<Logger, 'log' | 'warn'> = new Logger('FiscalXmlStorage'),
): FiscalXmlStore {
  const resolution = resolveFiscalXmlStorage(getValue);
  if (resolution.driver === 'disabled') {
    if (resolution.reason === 'MISSING') {
      logger.warn(
        `XML fiscal DESLIGADO: FISCAL_XML_STORAGE_DRIVER=r2 sem ${resolution.missing.join(', ')}.`,
      );
    } else if (resolution.reason === 'PUBLIC_BUCKET') {
      logger.warn(
        'XML fiscal DESLIGADO: o bucket fiscal e o mesmo bucket publico de midia.',
      );
    }
    return new DisabledFiscalXmlStore();
  }
  logger.log(`XML fiscal em R2 privado (bucket ${resolution.config.bucket}).`);
  return new R2PrivateFiscalXmlStore(resolution.config);
}
