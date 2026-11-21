import { ProductType } from '@prisma/client';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  Validate,
  ValidateIf,
} from 'class-validator';
import { IsProductGalleryImageUrls } from '../product-gallery';
import {
  PRODUCT_BUILDER_KINDS,
  PRODUCT_TAG_MAX_LENGTH,
  PRODUCT_TAGS_MAX,
  type ProductBuilderKind,
} from './create-product.dto';

export class UpdateProductDto {
  @IsOptional()
  @IsString()
  categoryId?: string | null;

  @IsOptional()
  @IsString()
  kitchenStationId?: string | null;

  @IsOptional()
  @IsEnum(ProductType)
  type?: ProductType;

  @IsOptional()
  @IsString()
  sku?: string | null;

  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsString()
  imageUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  videoUrl?: string | null;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Validate(IsProductGalleryImageUrls)
  galleryImageUrls?: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  priceCents?: number;

  /**
   * DESFAZER SEGURO (app do dono): o preco que a tela espera encontrar. Com ele,
   * o servidor so grava `priceCents` se o preco ATUAL for este; senao responde
   * 409 `PRICE_CHANGED` com `currentPriceCents`. So vale junto de `priceCents`
   * (sozinho e 400). Ausente, nada muda.
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  expectedPriceCents?: number;

  /** Ver `CreateProductDto.compareAtCents`. `null` ou `0` limpa. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  compareAtCents?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  costCents?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  preparationTimeMinutes?: number | null;

  /**
   * Posição na vitrine, para UM produto.
   *
   * Serve para "coloque este item na posição 3" e para o formulário de cadastro
   * mostrar/alterar o número. NÃO é o caminho da reordenação da lista: para
   * isso existe `PUT /products/reorder`, e o porquê está escrito no serviço
   * (`ProductsService.reorder`).
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  isAvailable?: boolean;

  /** Ver `CreateProductDto.tags`. A lista inteira substitui a anterior. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PRODUCT_TAGS_MAX)
  @IsString({ each: true })
  @MaxLength(PRODUCT_TAG_MAX_LENGTH, { each: true })
  tags?: string[];

  /** Ver `CreateProductDto.builderKind`. */
  @IsOptional()
  @IsIn(PRODUCT_BUILDER_KINDS)
  builderKind?: ProductBuilderKind;
}
