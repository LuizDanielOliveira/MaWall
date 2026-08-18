import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  MEDIA_ASSET_KINDS,
  MEDIA_CONTENT_TYPES,
  MEDIA_MAX_UPLOAD_BYTES,
  type MediaAssetKindName,
  type MediaContentType,
} from '../media-storage';

/**
 * O pedido do link assinado. Nada aqui e confiavel: o DTO so evita gastar
 * assinatura com corpo obviamente errado. O tamanho REAL e o tipo REAL sao
 * lidos do objeto gravado, no `confirm`.
 */
export class CreateMediaUploadDto {
  @IsIn([...MEDIA_ASSET_KINDS])
  kind!: MediaAssetKindName;

  @IsIn([...MEDIA_CONTENT_TYPES])
  contentType!: MediaContentType;

  /** Declarado pelo navegador. Serve para recusar cedo, nunca para autorizar. */
  @IsInt()
  @Min(1)
  @Max(MEDIA_MAX_UPLOAD_BYTES)
  byteSize!: number;
}

export class ConfirmMediaUploadDto {
  @IsString()
  @MaxLength(512)
  storageKey!: string;

  @IsIn([...MEDIA_ASSET_KINDS])
  kind!: MediaAssetKindName;

  /** Dimensoes medidas no navegador; so descrevem, nao autorizam nada. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20_000)
  width?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20_000)
  height?: number;

  /**
   * Ponto focal em 0..1. E o que impede a cabeca do prato sair do corte quando
   * a mesma foto aparece quadrada na lista e panoramica na capa.
   */
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  focalX?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  focalY?: number;
}
