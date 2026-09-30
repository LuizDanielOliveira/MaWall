import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

/**
 * O corpo do `PUT /v1/storefront/loyalty` (plano §2.8). Todo campo opcional:
 * a tela salva campo a campo, como o resto da aba. Os limites sao os dos
 * CHECKs da migration `20260929140000_clube_de_pontos` — o banco recusa fora
 * deles (23514), o DTO recusa antes, com frase.
 */
export class UpdateLoyaltyProgramDto {
  @ValidateIf((_, v) => v !== undefined)
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(24)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  pointsPerReal?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  ratingBonusPoints?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000)
  maxPointsPerDay?: number;

  /** `[{ name <= 16, minPoints }]`, ate 5, crescente — validado no servico. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  levels?: unknown[];

  /** 0 = nunca expira. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(36)
  pointsExpireMonths?: number;
}

export class CreateLoyaltyRewardDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  name!: string;

  /** Ate 4 pontos de codigo de emoji (validado por `storefrontEmojiProblem`). */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(16)
  emoji?: string | null;

  /** `https:` na origem de `MEDIA_PUBLIC_BASE_URL` (regra de toda imagem da loja). */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(500)
  imageUrl?: string | null;

  @IsInt()
  @Min(1)
  @Max(100_000)
  costPoints!: number;

  @IsString()
  @MinLength(1)
  @MaxLength(64)
  productId!: string;

  @ValidateIf((_, v) => v !== undefined)
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  sortOrder?: number;
}

export class UpdateLoyaltyRewardDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  name?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(16)
  emoji?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(500)
  imageUrl?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000)
  costPoints?: number;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  productId?: string;

  @ValidateIf((_, v) => v !== undefined)
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  sortOrder?: number;
}
