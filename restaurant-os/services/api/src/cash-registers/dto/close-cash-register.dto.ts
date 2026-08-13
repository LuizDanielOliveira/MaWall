import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaymentMethod } from '@prisma/client';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';

export class CashMethodConfirmationDto {
  @IsEnum(PaymentMethod)
  method!: PaymentMethod;

  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  confirmedAmountCents!: number;
}

export class CloseCashRegisterDto {
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  countedCashCents!: number;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CashMethodConfirmationDto)
  methodConfirmations?: CashMethodConfirmationDto[];
}
