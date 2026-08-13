import { Type } from 'class-transformer';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class PurchaseOrderItemInputDto {
  @IsString()
  ingredientId!: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity!: number;

  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  unitCostCents!: number;
}

export class CreatePurchaseOrderDto {
  @IsOptional()
  @IsString()
  supplierId?: string | null;

  @IsOptional()
  @IsString()
  notes?: string | null;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique((item: PurchaseOrderItemInputDto) => item.ingredientId)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderItemInputDto)
  items!: PurchaseOrderItemInputDto[];
}
