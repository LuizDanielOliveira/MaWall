import { ProductType } from '@prisma/client';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  IsBoolean,
  IsEnum,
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
}
