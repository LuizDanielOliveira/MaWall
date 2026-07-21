import { PaymentReversalKind } from '@prisma/client';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class ReversePaymentDto {
  @IsEnum(PaymentReversalKind)
  kind!: PaymentReversalKind;

  @IsInt()
  @Min(1)
  amountCents!: number;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;

  /** Comprovante NSU/id do provedor para meios capturados externamente. */
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(191)
  providerReference?: string;
}
