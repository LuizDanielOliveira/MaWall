import { UnitOfMeasure } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  MinLength,
} from 'class-validator';

export class CreateIngredientDto {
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
  averageCostCents?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
