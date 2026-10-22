import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

export const PRODUCT_BULK_ACTIONS = [
  'price',
  'pause',
  'resume',
  'deactivate',
] as const;
export const PRODUCT_BULK_LIMIT = 100;

/** One local transaction and one outbox batch for the selected products. */
export class BulkUpdateProductsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PRODUCT_BULK_LIMIT)
  @ArrayUnique()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(191, { each: true })
  productIds!: string[];

  @IsIn(PRODUCT_BULK_ACTIONS)
  action!: (typeof PRODUCT_BULK_ACTIONS)[number];

  @ValidateIf(
    (dto: BulkUpdateProductsDto, value: unknown) =>
      dto.action === 'price' || value !== undefined,
  )
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  priceCents?: number;
}
