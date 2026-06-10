import { WasteReason } from '@prisma/client';
import {
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  MinLength,
} from 'class-validator';

export class ManualStockInDto {
  @IsString()
  ingredientId!: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  unitCostCents?: number;

  @IsOptional()
  @IsString()
  reason?: string;
}

export class ManualStockOutDto {
  @IsString()
  ingredientId!: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity!: number;

  @IsString()
  @MinLength(3)
  reason!: string;
}

export class StockAdjustmentDto {
  @IsString()
  ingredientId!: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  newQuantity!: number;

  @IsString()
  @MinLength(3)
  reason!: string;
}

export class CreateWasteDto {
  @IsString()
  ingredientId!: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity!: number;

  @IsEnum(WasteReason)
  reason!: WasteReason;

  @IsOptional()
  @IsString()
  note?: string;
}
