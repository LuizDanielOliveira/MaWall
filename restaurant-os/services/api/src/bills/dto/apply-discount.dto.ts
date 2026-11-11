import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ADJUSTMENT_REASONS } from '../../orders/order-adjustments';

export class ApplyDiscountDto {
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  discountCents!: number;

  @IsOptional()
  @IsString()
  note?: string;

  /** Motivo do desconto (10/11/2026). `OUTRO` pede `note` de 3 a 60. */
  @IsOptional()
  @IsIn(ADJUSTMENT_REASONS)
  reason?: string;

  /** Comprovante do gerente para o desconto alto (`bill.discount.high`). */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  approvalToken?: string;
}
