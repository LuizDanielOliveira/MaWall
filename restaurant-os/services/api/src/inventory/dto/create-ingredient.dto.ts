import { UnitOfMeasure } from '@prisma/client';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
  IsUUID,
} from 'class-validator';

export class CreateIngredientDto {
  /** Insumo do estoque proprio de uma marca separada. Sem isto, da operacao. */
  @IsOptional()
  @IsUUID()
  brandId?: string;

  @IsString()
  @MinLength(2)
  name!: string;

  @IsEnum(UnitOfMeasure)
  unit!: UnitOfMeasure;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  currentStock?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  minimumStock?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  averageCostCents?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
