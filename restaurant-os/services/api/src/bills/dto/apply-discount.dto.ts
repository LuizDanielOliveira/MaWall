import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class ApplyDiscountDto {
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  discountCents!: number;

  @IsOptional()
  @IsString()
  note?: string;
}
