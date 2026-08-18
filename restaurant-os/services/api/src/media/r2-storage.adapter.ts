import {
  DeleteObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  assertHttpsUrl,
  joinPublicUrl,
  MEDIA_UPLOAD_URL_TTL_SECONDS,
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
 * POR QUE PRESIGNED, E NAO BYTES PELO NEST. Um upload de 6 MB atravessando o
 * processo da API custa tres coisas que a operacao sente: (1) o event loop fica
 * ocupado com I/O de arquivo enquanto a cozinha espera o WebSocket do pedido;
 * (2) a Railway cobra egress duas vezes pelo mesmo byte, que entra e sai; (3) o
 * `bodyParser` precisaria de um limite alto o bastante para caber a imagem, e
 * esse limite vale para TODA rota da API — inclusive as que so aceitam JSON de
 * 2 KB, que passariam a aceitar 6 MB de corpo. O presigned URL move o byte
 * direto do navegador para o R2: a API so assina e depois confere.
 *
 * O QUE A ASSINATURA PRENDE. `Content-Type` entra nos `signableHeaders`, entao
 * a URL so serve para o tipo declarado — nao da para pedir link para um
 * `image/png` e subir um `text/html` no mesmo endereco. O TAMANHO nao e preso
 * na assinatura de proposito: presigned + content-length e mal suportado entre
 * implementacoes S3, e confiar nele seria confiar no cliente. Quem decide
 * tamanho e o `confirm`, que le o objeto REAL com HEAD e apaga o que passou do
 * teto.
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
  }): Promise<PresignedUpload> {
    const uploadUrl = await getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: input.storageKey,
        ContentType: input.contentType,
      }),
      {
        expiresIn: MEDIA_UPLOAD_URL_TTL_SECONDS,
        signableHeaders: new Set(['content-type']),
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
      requiredHeaders: { 'Content-Type': input.contentType },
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

  publicUrlFor(storageKey: string): string {
    return joinPublicUrl(this.config.publicBaseUrl, storageKey);
  }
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
