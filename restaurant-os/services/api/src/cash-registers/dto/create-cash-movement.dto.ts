import { CashMovementType } from '@prisma/client';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class CreateCashMovementDto {
  @IsEnum(CashMovementType)
  type!: CashMovementType;

  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  amountCents!: number;

  @IsOptional()
  @IsIn(['IN', 'OUT'])
  adjustmentDirection?: 'IN' | 'OUT';

  @IsOptional()
  @IsString()
  reason?: string;

  @IsOptional()
  @IsString()
  note?: string;
}
