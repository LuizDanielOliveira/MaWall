import { Readable } from 'node:stream';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  assertHttpsUrl,
  joinPublicUrl,
  MEDIA_ERROR,
  MEDIA_HEADER_BYTES,
  MEDIA_UPLOAD_URL_TTL_SECONDS,
  MediaStorageError,
  type MediaContentType,
  type PresignedUpload,
  type StorageAdapter,
  type StoredObjectFacts,
} from './media-storage';

export type R2StorageConfig = {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
};

/**
 * Cloudflare R2 pela API S3.
 *
 * O navegador envia o arquivo direto ao R2. A API não precisa receber nem
 * retransmitir até50MiB por vídeo: assina e depois confere HEAD/cabeçalho.
 *
 * O QUE A ASSINATURA PRENDE. `Content-Type` entra nos `signableHeaders`, entao
 * a URL so serve para o tipo declarado — nao da para pedir link para um
 * `image/png` e subir um `text/html` no mesmo endereco. `Content-Length`
 * também é assinado: a autorização só vale para o tamanho aprovado pela API.
 * O navegador gera esse header a partir do Blob; JavaScript não deve defini-lo.
 * O `confirm` ainda confere o tamanho real com HEAD. `If-None-Match:*`
 * também é assinado: a mesma autorização não pode
 * sobrescrever um objeto já existente enquanto ainda estiver válida.
 */
export class R2StorageAdapter implements StorageAdapter {
  readonly driver = 'r2' as const;
  private readonly client: S3Client;

  constructor(
    private readonly config: R2StorageConfig,
    client?: S3Client,
  ) {
    // https obrigatorio nas DUAS pontas: o endpoint por onde a credencial
    // viaja e a base publica que vira `<img src>`.
    assertHttpsUrl(endpointFor(config.accountId), 'endpoint do R2');
    assertHttpsUrl(config.publicBaseUrl, 'MEDIA_PUBLIC_BASE_URL');

    this.client =
      client ??
      new S3Client({
        region: 'auto',
        endpoint: endpointFor(config.accountId),
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
        // The browser supplies the body later; do not sign a checksum of an
        // absent body. Size/container are checked against the stored object.
        requestChecksumCalculation: 'WHEN_REQUIRED',
        // Prazo curto e deliberado: o `confirm` roda DENTRO da transacao
        // idempotente do interceptor, e uma chamada de rede pendurada ali
        // segura uma conexao do pool do Postgres junto. Melhor falhar em 5s e
        // deixar o cliente repetir do que travar um slot do banco.
        requestHandler: { connectionTimeout: 3_000, requestTimeout: 5_000 },
        maxAttempts: 2,
      });
  }

  async createUploadUrl(input: {
    storageKey: string;
    contentType: MediaContentType;
    byteSize: number;
  }): Promise<PresignedUpload> {
    const uploadUrl = await getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: input.storageKey,
        ContentType: input.contentType,
        ContentLength: input.byteSize,
        IfNoneMatch: '*',
      }),
      {
        expiresIn: MEDIA_UPLOAD_URL_TTL_SECONDS,
        signableHeaders: new Set([
          'content-type',
          'content-length',
          'if-none-match',
        ]),
      },
    );

    return {
      storageKey: input.storageKey,
      // A URL assinada carrega credencial derivada na query. Ela e https
      // porque o endpoint e https — a checagem existe para que uma
      // configuracao futura nao rebaixe isso em silencio.
      uploadUrl: assertHttpsUrl(uploadUrl, 'URL de upload'),
      publicUrl: this.publicUrlFor(input.storageKey),
      expiresInSeconds: MEDIA_UPLOAD_URL_TTL_SECONDS,
      requiredHeaders: {
        // Content-Length is signed but forbidden to browser JS: the browser
        // derives it from the exact File/Blob submitted to fetch or XHR.
        'Content-Type': input.contentType,
        'If-None-Match': '*',
      },
    };
  }

  async headObject(storageKey: string): Promise<StoredObjectFacts | null> {
    try {
      const response = await this.client.send(
        new HeadObjectCommand({ Bucket: this.config.bucket, Key: storageKey }),
      );
      return {
        contentType: response.ContentType ?? null,
        byteSize:
          typeof response.ContentLength === 'number'
            ? response.ContentLength
            : null,
        // ETag vem entre aspas no protocolo; guardamos o valor limpo.
        checksum: response.ETag?.replaceAll('"', '') ?? null,
      };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async deleteObject(storageKey: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.config.bucket, Key: storageKey }),
    );
  }

  async promoteObject(
    pendingKey: string,
    storageKey: string,
    checksum: string,
  ): Promise<void> {
    await this.client.send(
      new CopyObjectCommand({
        Bucket: this.config.bucket,
        Key: storageKey,
        CopySource: `${encodeURIComponent(this.config.bucket)}/${pendingKey.split('/').map(encodeURIComponent).join('/')}`,
        CopySourceIfMatch: `"${checksum}"`,
        MetadataDirective: 'COPY',
      }),
    );
  }

  async readObjectHeader(
    storageKey: string,
    facts: { checksum: string; byteSize: number },
  ): Promise<Uint8Array> {
    const response = await this.client
      .send(
        new GetObjectCommand({
          Bucket: this.config.bucket,
          Key: storageKey,
          Range: `bytes=0-${MEDIA_HEADER_BYTES - 1}`,
          IfMatch: `"${facts.checksum}"`,
        }),
      )
      .catch((error: unknown) => {
        if (
          typeof error === 'object' &&
          error !== null &&
          '$metadata' in error
        ) {
          const metadata = error.$metadata as
            { httpStatusCode?: unknown } | undefined;
          if (metadata?.httpStatusCode === 412) throw headerMismatch();
        }
        throw error;
      });
    const body = response.Body;
    if (!(body instanceof Readable)) throw headerMismatch();
    try {
      const expectedLength = Math.min(MEDIA_HEADER_BYTES, facts.byteSize);
      if (
        response.$metadata.httpStatusCode !== 206 ||
        response.ContentLength !== expectedLength ||
        response.ContentRange !==
          `bytes 0-${expectedLength - 1}/${facts.byteSize}` ||
        response.ETag?.replaceAll('"', '') !== facts.checksum
      )
        throw headerMismatch();
      const parts: Buffer[] = [];
      let received = 0;
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) throw headerMismatch();
        received += chunk.byteLength;
        if (received > expectedLength) throw headerMismatch();
        parts.push(Buffer.from(chunk));
      }
      if (received !== expectedLength) throw headerMismatch();
      return Buffer.concat(parts, received);
    } finally {
      body.destroy();
    }
  }

  publicUrlFor(storageKey: string): string {
    return joinPublicUrl(this.config.publicBaseUrl, storageKey);
  }
}

function headerMismatch() {
  return new MediaStorageError(
    MEDIA_ERROR.OBJECT_MISMATCH,
    'Não foi possível conferir a versão e o cabeçalho do arquivo. Tente novamente.',
  );
}

export function endpointFor(accountId: string): string {
  return `https://${accountId}.r2.cloudflarestorage.com`;
}

/**
 * "Nao existe" e resposta, nao falha. O S3 devolve 404/NotFound e o SDK o
 * expoe de duas formas conforme a operacao; as duas contam como ausencia.
 */
function isNotFound(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as {
    name?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };
  return (
    candidate.name === 'NotFound' ||
    candidate.name === 'NoSuchKey' ||
    candidate.$metadata?.httpStatusCode === 404
  );
}
