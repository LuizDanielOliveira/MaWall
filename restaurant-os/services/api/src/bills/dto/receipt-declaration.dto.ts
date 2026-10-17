import { PaymentMethod } from '@prisma/client';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const RECEIPT_DECLARATION_METHODS = [
  PaymentMethod.CASH,
  PaymentMethod.PIX_EXTERNAL,
  PaymentMethod.DEBIT_MACHINE,
  PaymentMethod.CREDIT_MACHINE,
  PaymentMethod.VOUCHER,
] as const;

export class DeclareReceiptDto {
  @IsUUID()
  intentId!: string;

  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  expectedRemainingCents!: number;

  @IsIn(RECEIPT_DECLARATION_METHODS)
  method!: PaymentMethod;

  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  amountCents!: number;

  @IsOptional()
  @IsUUID()
  billSplitId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  proofReference?: string;
}

export class RejectReceiptDto {
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}
