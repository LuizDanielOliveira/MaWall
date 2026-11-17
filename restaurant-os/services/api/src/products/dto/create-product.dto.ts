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

/** Etiquetas do card e compositor (Loja App v5, §2.5) — antes da classe porque os decorators as leem na definicao. */
export const PRODUCT_TAGS_MAX = 3;
export const PRODUCT_TAG_MAX_LENGTH = 18;
export const PRODUCT_BUILDER_KINDS = ['NONE', 'HALF_AND_HALF'] as const;
export type ProductBuilderKind = (typeof PRODUCT_BUILDER_KINDS)[number];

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

  /**
   * PRECO DE ANTES (Loja publica 2.0): o "De R$ X" riscado na loja. Inteiro,
   * nao negativo, no mesmo teto do preco. `null` (ou `0`) limpa. So faz
   * sentido MAIOR que o preco: o servico recusa o que nao for, e o cardapio
   * publico nunca publica um valor que tenha ficado abaixo do preco atual.
   */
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

  /**
   * ETIQUETAS DO CARD (Loja App v5, §2.5): ate 3, cada uma com ate 18
   * caracteres — "vegano", "picante", "sem gluten". Texto curto de proposito:
   * a etiqueta mora num chip de 18 caracteres na vitrine, e uma frase inteira
   * ali vira reticencias. Lista vazia e o normal.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PRODUCT_TAGS_MAX)
  @IsString({ each: true })
  @MaxLength(PRODUCT_TAG_MAX_LENGTH, { each: true })
  tags?: string[];

  /**
   * QUE COMPOSITOR A LOJA ABRE (D6): `NONE` e o configurador comum;
   * `HALF_AND_HALF` e a meia a meia. Vocabulario fechado no CHECK do banco.
   */
  @IsOptional()
  @IsIn(PRODUCT_BUILDER_KINDS)
  builderKind?: ProductBuilderKind;
}
