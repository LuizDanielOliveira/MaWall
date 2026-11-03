import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  BANNER_TARGET_KINDS,
  STORY_TARGET_KINDS,
  VITRINE_GRADIENT_KEYS,
  type BannerTargetKind,
  type StoryTargetKind,
  type VitrineGradientKey,
} from '../storefront-vitrine';

/**
 * BANNERS E STORIES DA VITRINE (Loja App v5, §2.3/§2.4).
 *
 * As FAIXAS moram aqui; a COERENCIA (imagem OU gradiente+emoji, destino casando
 * com referencia, `endsAt > startsAt`, teto por filial, emoji valido, origem da
 * imagem) mora no servico, porque criar e editar decidem sobre o estado FINAL
 * e um DTO so enxerga o corpo. Booleanos com `@ValidateIf(!== undefined)` e
 * textos anulaveis com `@IsOptional + @ValidateIf(!== null)`, como o resto da
 * familia de configuracao da filial.
 *
 * `emoji` e `@MaxLength(16)` em BYTES DE STRING (a coluna e VarChar(16)); a
 * regra de verdade — ate 4 pontos de codigo, todos pictograficos — e
 * `storefrontEmojiProblem`, no servico.
 */
export class CreateStorefrontBannerDto {
  /** A loja que mostra este item; nulo e a loja da filial. */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  brandId?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(24)
  eyebrow?: string | null;

  @IsString()
  @MinLength(1)
  @MaxLength(40)
  title!: string;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(60)
  subtitle?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(500)
  imageUrl?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsNumber()
  @Min(0)
  @Max(1)
  focalX?: number | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsNumber()
  @Min(0)
  @Max(1)
  focalY?: number | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsIn(VITRINE_GRADIENT_KEYS)
  gradientKey?: VitrineGradientKey | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(16)
  emoji?: string | null;

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(BANNER_TARGET_KINDS)
  targetKind?: BannerTargetKind;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(120)
  targetRef?: string | null;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsISO8601()
  startsAt?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsISO8601()
  endsAt?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000)
  sortOrder?: number;
}

export class UpdateStorefrontBannerDto {
  /** A loja que mostra este item; nulo e a loja da filial. */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  brandId?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(24)
  eyebrow?: string | null;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  title?: string;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(60)
  subtitle?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(500)
  imageUrl?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsNumber()
  @Min(0)
  @Max(1)
  focalX?: number | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsNumber()
  @Min(0)
  @Max(1)
  focalY?: number | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsIn(VITRINE_GRADIENT_KEYS)
  gradientKey?: VitrineGradientKey | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(16)
  emoji?: string | null;

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(BANNER_TARGET_KINDS)
  targetKind?: BannerTargetKind;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(120)
  targetRef?: string | null;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsISO8601()
  startsAt?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsISO8601()
  endsAt?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000)
  sortOrder?: number;
}

export class CreateStorefrontStoryDto {
  /** A loja que mostra este item; nulo e a loja da filial. */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  brandId?: string | null;

  @IsString()
  @MinLength(1)
  @MaxLength(14)
  label!: string;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(500)
  imageUrl?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsIn(VITRINE_GRADIENT_KEYS)
  gradientKey?: VitrineGradientKey | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(16)
  emoji?: string | null;

  @IsIn(STORY_TARGET_KINDS)
  targetKind!: StoryTargetKind;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  targetRef!: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsISO8601()
  startsAt?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsISO8601()
  endsAt?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000)
  sortOrder?: number;
}

export class UpdateStorefrontStoryDto {
  /** A loja que mostra este item; nulo e a loja da filial. */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  brandId?: string | null;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(14)
  label?: string;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(500)
  imageUrl?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsIn(VITRINE_GRADIENT_KEYS)
  gradientKey?: VitrineGradientKey | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(16)
  emoji?: string | null;

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(STORY_TARGET_KINDS)
  targetKind?: StoryTargetKind;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  targetRef?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsISO8601()
  startsAt?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsISO8601()
  endsAt?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000)
  sortOrder?: number;
}

/**
 * A ORDEM INTEIRA de uma vez (`PUT .../order`): a lista precisa ser exatamente
 * o conjunto de itens da filial — o servico recusa faltando ou sobrando, pelo
 * mesmo motivo do reorder de produtos: meia lista renumerada no ar e uma
 * vitrine que embaralha sozinha.
 */
export class ReorderVitrineItemsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(16)
  @IsUUID(undefined, { each: true })
  ids!: string[];
}
