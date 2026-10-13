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
  assertStorageKeyContentType,
  buildStorageKey,
  MEDIA_ERROR,
  MEDIA_KIND_LIMITS,
  MEDIA_UPLOAD_URL_TTL_SECONDS,
  MediaStorageError,
  type MediaAssetKindName,
  type MediaContentType,
  type MediaScope,
  type PresignedUpload,
  type StorageAdapter,
} from './media-storage';
import { assertMediaHeader } from './media-content';
import { MediaUploadLedger } from './media-upload-ledger.service';
import { pendingMediaKey } from './media-storage';

/**
 * Reserve declared capacity before signing an exact-size PUT into pending/.
 * Confirmation checks actual metadata and container bytes, then promotes the
 * inspected version to its public key before committing MediaAsset. A durable
 * intent reconciles abandoned writes and a copy accepted before a DB failure.
 * See UPLOAD-SECURITY.md for the cross-system boundary and rollout requirements.
 */
@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(MEDIA_STORAGE) private readonly storage: StorageAdapter,
    private readonly uploads: MediaUploadLedger = new MediaUploadLedger(
      prisma,
      storage,
    ),
  ) {}

  requestProductUpload(user: JwtPayload, dto: CreateMediaUploadDto) {
    assertProductKind(dto.kind);
    return this.requestUpload(user, dto);
  }

  confirmProductUpload(user: JwtPayload, dto: ConfirmMediaUploadDto) {
    assertProductKind(dto.kind);
    return this.confirmUpload(user, dto);
  }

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
      const contentType = assertMediaContentType(dto.contentType, kind);
      assertMediaByteSize(dto.byteSize, kind);

      const storageKey = buildStorageKey({
        scope,
        kind,
        contentType,
        // 16 bytes aleatorios: nem o proprio inquilino sobrescreve por acidente
        // a imagem que outra tela ainda esta exibindo.
        randomId: randomBytes(16).toString('hex'),
      });

      // Disabled storage keeps its named 503 without reserving capacity.
      if (this.storage.driver !== 'disabled') {
        await this.uploads.reserve(
          scope,
          kind,
          contentType,
          dto.byteSize,
          storageKey,
        );
      }
      const presigned = await this.storage.createUploadUrl({
        storageKey: pendingMediaKey(storageKey),
        contentType,
        byteSize: dto.byteSize,
      });

      return {
        ...presigned,
        storageKey,
        publicUrl: this.storage.publicUrlFor(storageKey),
        kind,
        maxBytes: MEDIA_KIND_LIMITS[kind].maxBytes,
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
      storageKey = assertStorageKeyBelongsTo(dto.storageKey, scope, kind);
    } catch (error) {
      throw toHttpError(error);
    }

    // A repeated confirmation must not delete or reinterpret an existing asset.
    const confirmed = await this.prisma.mediaAsset.findFirst({
      where: { tenantId: scope.tenantId, branchId: scope.branchId, storageKey },
      select: ASSET_SELECT,
    });
    if (confirmed) {
      if (confirmed.kind !== kind) throw assetKindConflict();
      return confirmed;
    }

    if (this.storage.driver !== 'disabled')
      await this.uploads.requirePending(scope, storageKey, kind);
    const uploadKey = pendingMediaKey(storageKey);
    const facts = await this.storage.headObject(uploadKey).catch((error) => {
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
    let contentType: MediaContentType;
    let byteSize: number;
    try {
      contentType = assertMediaContentType(facts.contentType, kind);
      assertStorageKeyContentType(storageKey, contentType);
      byteSize = assertMediaByteSize(facts.byteSize, kind);
    } catch (error) {
      await this.discardOrphan(scope, storageKey);
      throw toHttpError(error);
    }

    if (!facts.checksum) {
      throw toHttpError(
        new MediaStorageError(
          MEDIA_ERROR.OBJECT_MISMATCH,
          'O armazenamento não informou uma versão verificável do arquivo. Tente novamente.',
        ),
      );
    }
    // Network/ETag failures are retryable: do not discard on an inconclusive read.
    const header = await this.storage
      .readObjectHeader(uploadKey, {
        checksum: facts.checksum,
        byteSize,
      })
      .catch((error: unknown) => {
        throw toHttpError(error);
      });
    try {
      assertMediaHeader(header, contentType);
    } catch (error) {
      await this.discardOrphan(scope, storageKey);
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
      return await this.uploads.withConfirmation(
        scope,
        storageKey,
        async (tx, intent) => {
          const existing = await tx.mediaAsset.findFirst({
            where: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              storageKey,
            },
            select: ASSET_SELECT,
          });
          if (existing) {
            if (existing.kind !== kind) throw assetKindConflict();
            return existing;
          }
          if (
            intent.kind !== kind ||
            intent.contentType !== contentType ||
            intent.byteSize !== byteSize
          ) {
            throw assetKindConflict();
          }
          await this.storage.promoteObject(
            uploadKey,
            storageKey,
            facts.checksum!,
          );
          return tx.mediaAsset.create({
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
        },
      );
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
        if (existing) {
          if (existing.kind !== kind) throw assetKindConflict();
          return existing;
        }
        throw new ConflictException({
          code: 'MEDIA_STORAGE_KEY_TAKEN',
          message: 'Este endereco de imagem ja pertence a outra filial.',
        });
      }
      throw error;
    }
  }

  /** Falha ao limpar nao pode mascarar o motivo da recusa. So registra. */
  private async discardOrphan(
    scope: MediaScope,
    storageKey: string,
  ): Promise<void> {
    try {
      await this.uploads.reject(scope, storageKey);
      await this.storage.deleteObject(pendingMediaKey(storageKey));
    } catch {
      this.logger.warn(
        'MEDIA_ORPHAN_CLEANUP_FAILED: não foi possível remover a mídia recusada.',
      );
    }
  }
}

function assertProductKind(kind: unknown): void {
  if (kind !== 'PRODUCT_PHOTO' && kind !== 'PRODUCT_VIDEO') {
    throw new UnprocessableEntityException({
      code: MEDIA_ERROR.KIND_INVALID,
      message: 'Este envio aceita somente fotos e vídeos de produtos.',
    });
  }
}

function assetKindConflict() {
  return new ConflictException({
    code: MEDIA_ERROR.OBJECT_MISMATCH,
    message: 'Este arquivo já foi confirmado para outro uso.',
  });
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
