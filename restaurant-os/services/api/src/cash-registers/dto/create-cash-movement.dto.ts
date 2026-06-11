import { CashMovementType } from '@prisma/client';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

export class CreateCashMovementDto {
  @IsEnum(CashMovementType)
  type!: CashMovementType;

  @IsInt()
  @Min(1)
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
