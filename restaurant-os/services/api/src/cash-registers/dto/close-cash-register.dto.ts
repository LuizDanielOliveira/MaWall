import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaymentMethod } from '@prisma/client';

export class CashMethodConfirmationDto {
  @IsEnum(PaymentMethod)
  method!: PaymentMethod;

  @IsInt()
  @Min(0)
  confirmedAmountCents!: number;
}

export class CloseCashRegisterDto {
  @IsInt()
  @Min(0)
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
