import { WaitlistStatus } from '@prisma/client';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateWaitlistDto {
  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @IsInt()
  @Min(1)
  @Max(60)
  partySize!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(600)
  quotedWaitMinutes?: number;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  notes?: string;
}

export class SeatWaitlistDto {
  @IsString()
  tableId!: string;
}

export class UpdateWaitlistDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  partySize?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(600)
  quotedWaitMinutes?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  notes?: string | null;
}

export class WaitlistQueryDto {
  @IsOptional()
  @IsEnum(WaitlistStatus)
  status?: WaitlistStatus;

  @IsOptional()
  @IsString()
  date?: string;

  @IsOptional()
  @IsString()
  search?: string;
}
