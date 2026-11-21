import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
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

export class UpdateModifierDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(2500)
  @Max(100000)
  priceMultiplierBps?: number;

  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsString()
  description?: string | null;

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

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  /** Ver `CreateModifierDto.imageUrl`. */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(500)
  imageUrl?: string | null;
}
