import { randomBytes } from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { effectiveActorId } from '../auth/effective-actor';
import { PrismaService } from '../database/prisma.service';
import type {
  ConfirmMediaUploadDto,
  CreateMediaUploadDto,
} from './dto/media-upload.dto';
import { MEDIA_STORAGE } from './media-storage.factory';
import {
  assertMediaByteSize,
  assertMediaContentType,
  assertMediaKind,
  assertMediaScope,
  assertStorageKeyBelongsTo,
  buildStorageKey,
  MEDIA_ERROR,
  MEDIA_UPLOAD_URL_TTL_SECONDS,
  MediaStorageError,
  type MediaAssetKindName,
  type MediaScope,
  type PresignedUpload,
  type StorageAdapter,
} from './media-storage';

/**
 * O upload em DOIS TEMPOS.
 *
 *   1. `requestUpload` assina um PUT direto para o R2 e devolve a chave.
 *   2. o navegador sobe o byte sem passar por aqui.
 *   3. `confirmUpload` LE o objeto gravado e so entao cria a linha.
 *
 * A ordem importa: a linha do banco nasce depois do arquivo existir, entao
 * `MediaAsset` nunca aponta para um endereco vazio. E como o passo 3 nao
 * confia em nada que o passo 1 declarou, uma imagem de 40 MB enviada com um
 * pedido de "2 MB, image/png" e recusada e APAGADA na confirmacao.
 */
@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(MEDIA_STORAGE) private readonly storage: StorageAdapter,
  ) {}

  async requestUpload(
    user: JwtPayload,
    dto: CreateMediaUploadDto,
  ): Promise<PresignedUpload & { kind: string; maxBytes: number }> {
    try {
      // Dentro do try de proposito: `scopeOf` tambem recusa (sessao sem
      // filial, identificador malformado) e essa recusa precisa sair como o
      // mesmo erro nomeado das outras, nao como 500.
      const scope = scopeOf(user);
      const kind = assertMediaKind(dto.kind);
      const contentType = assertMediaContentType(dto.contentType);
      const maxBytes = assertMediaByteSize(dto.byteSize, kind);

      const storageKey = buildStorageKey({
        scope,
        kind,
        contentType,
        // 16 bytes aleatorios: nem o proprio inquilino sobrescreve por acidente
        // a imagem que outra tela ainda esta exibindo.
        randomId: randomBytes(16).toString('hex'),
      });

      const presigned = await this.storage.createUploadUrl({
        storageKey,
        contentType,
      });

      return {
        ...presigned,
        kind,
        maxBytes,
        expiresInSeconds: MEDIA_UPLOAD_URL_TTL_SECONDS,
      };
    } catch (error) {
      throw toHttpError(error);
    }
  }

  async confirmUpload(user: JwtPayload, dto: ConfirmMediaUploadDto) {
    let scope: MediaScope;
    let storageKey: string;
    let kind: MediaAssetKindName;

    try {
      scope = scopeOf(user);
      kind = assertMediaKind(dto.kind);
      storageKey = assertStorageKeyBelongsTo(dto.storageKey, scope);
    } catch (error) {
      throw toHttpError(error);
    }

    const facts = await this.storage.headObject(storageKey).catch((error) => {
      throw toHttpError(error);
    });

    if (!facts) {
      throw toHttpError(
        new MediaStorageError(
          MEDIA_ERROR.OBJECT_NOT_FOUND,
          'Nenhum arquivo foi encontrado neste endereco. Reenvie a imagem.',
        ),
      );
    }

    // A VERIFICACAO que vale: tipo e tamanho vem do armazenamento, nao do
    // corpo da requisicao. Recusado aqui, o objeto orfao e removido — deixa-lo
    // no bucket seria pagar armazenamento por um arquivo que nenhuma linha
    // referencia e que ninguem consegue apagar depois.
    let contentType: string;
    let byteSize: number;
    try {
      contentType = assertMediaContentType(facts.contentType);
      byteSize = assertMediaByteSize(facts.byteSize, kind);
    } catch (error) {
      await this.discardOrphan(storageKey);
      throw toHttpError(error);
    }

    let publicUrl: string;
    try {
      publicUrl = this.storage.publicUrlFor(storageKey);
    } catch (error) {
      throw toHttpError(error);
    }

    try {
      // `data` fica INLINE de proposito. Extrair o objeto para uma variavel
      // deixa `check-tenant-query-scoping.mjs` cego: ele le o texto dos
      // argumentos da chamada e exige o literal `tenantId` ali. Uma consulta
      // que o gate nao consegue ler e uma consulta que ninguem revisa.
      return await this.prisma.mediaAsset.create({
        data: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          kind,
          storageKey,
          publicUrl,
          contentType,
          byteSize,
          width: dto.width ?? null,
          height: dto.height ?? null,
          focalX: dto.focalX ?? 0.5,
          focalY: dto.focalY ?? 0.5,
          checksum: facts.checksum,
          uploadedBy: effectiveActorId(user),
        },
        select: ASSET_SELECT,
      });
    } catch (error) {
      // Confirmar duas vezes o MESMO objeto e repeticao, nao conflito: devolve
      // a linha que ja existe — lida com escopo, para que a colisao de chave
      // de um vizinho jamais devolva o registro dele.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existing = await this.prisma.mediaAsset.findFirst({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            storageKey,
          },
          select: ASSET_SELECT,
        });
        if (existing) return existing;
        throw new ConflictException({
          code: 'MEDIA_STORAGE_KEY_TAKEN',
          message: 'Este endereco de imagem ja pertence a outra filial.',
        });
      }
      throw error;
    }
  }

  /** Falha ao limpar nao pode mascarar o motivo da recusa. So registra. */
  private async discardOrphan(storageKey: string): Promise<void> {
    try {
      await this.storage.deleteObject(storageKey);
    } catch (error) {
      this.logger.warn(
        `Objeto orfao nao pode ser removido (${describe(error)}). Chave preservada para varredura de retencao.`,
      );
    }
  }
}

const ASSET_SELECT = {
  id: true,
  kind: true,
  storageKey: true,
  publicUrl: true,
  contentType: true,
  byteSize: true,
  width: true,
  height: true,
  focalX: true,
  focalY: true,
  checksum: true,
  createdAt: true,
} as const;

/**
 * `JwtPayload.branchId` e `string | null`: existe sessao sem filial fixada. Uma
 * imagem de loja SEM filial nao tem onde pousar no bucket, entao `''` cai na
 * mesma recusa nomeada de um identificador malformado — nunca num caminho
 * `tenants/x/branches/null/`, que seria um deposito compartilhado entre
 * sessoes e o oposto do isolamento que a chave existe para dar.
 */
function scopeOf(user: JwtPayload): MediaScope {
  return assertMediaScope({
    tenantId: user.tenantId,
    branchId: user.branchId ?? '',
  });
}

/**
 * A traducao para HTTP, num lugar so.
 *
 * `MEDIA_STORAGE_NOT_CONFIGURED` sai como 503 e nao como 500 de proposito: 500
 * diz "quebrou e nao sei por que" e convida o operador a abrir o log; 503 com
 * codigo diz "esta capacidade ainda nao existe nesta instalacao" e diz o que
 * fazer. A mesma disciplina de `release-capabilities`.
 */
function toHttpError(error: unknown): unknown {
  if (!(error instanceof MediaStorageError)) return error;

  const body = { code: error.code, message: error.message };
  switch (error.code) {
    // Os dois sao defeito de CONFIGURACAO do servidor e nao do corpo enviado —
    // base publica em http inclusive: quem pediu nao consegue consertar
    // mandando outra coisa, entao 503 e a resposta honesta para ambos.
    case MEDIA_ERROR.STORAGE_NOT_CONFIGURED:
    case MEDIA_ERROR.PUBLIC_URL_INSECURE:
      return new ServiceUnavailableException(body);
    case MEDIA_ERROR.OBJECT_NOT_FOUND:
      return new ConflictException(body);
    default:
      return new UnprocessableEntityException(body);
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'erro desconhecido';
}
