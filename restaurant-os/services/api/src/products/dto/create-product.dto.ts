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

export class CreateProductDto {
  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsString()
  kitchenStationId?: string;

  @IsOptional()
  @IsEnum(ProductType)
  type?: ProductType;

  @IsOptional()
  @IsString()
  sku?: string;

  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  imageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  videoUrl?: string | null;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Validate(IsProductGalleryImageUrls)
  galleryImageUrls?: string[];

  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  priceCents!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  costCents?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  preparationTimeMinutes?: number;

  /**
   * Posição na vitrine. Mesmo par de validações dos vizinhos numéricos
   * (`costCents`, `preparationTimeMinutes`): inteiro, não negativo.
   *
   * Ausente vira `0` — o mesmo default da coluna. Produto recém-cadastrado
   * nasce empatado com todos os outros e cai no desempate por nome, que é
   * exatamente onde o operador espera achá-lo enquanto não decidiu a posição.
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
