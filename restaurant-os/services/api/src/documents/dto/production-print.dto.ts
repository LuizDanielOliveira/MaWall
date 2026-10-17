import {
  Equals,
  IsIn,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  IsOptional,
  IsInt,
  Min,
} from 'class-validator';

export class ClaimProductionPrintDto {
  @Matches(/^[A-Za-z0-9_-]{8,64}$/)
  deviceId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(256)
  @Matches(/\S/)
  printerName!: string;
}

export class ProductionPrintResultDto {
  @Matches(/^[A-Za-z0-9_-]{8,64}$/)
  deviceId!: string;

  @IsUUID()
  claimToken!: string;

  @IsIn(['SUBMITTED', 'FAILED', 'UNCERTAIN'])
  outcome!: 'SUBMITTED' | 'FAILED' | 'UNCERTAIN';

  @IsOptional()
  @Matches(/^[A-Z][A-Z0-9_]{1,79}$/)
  failureCode?: string;
}

export class ReprintProductionPrintDto extends ClaimProductionPrintDto {
  @IsInt()
  @Min(1)
  expectedAttempt!: number;

  @IsUUID()
  requestId!: string;

  @Equals(true)
  acknowledgeDuplicateRisk!: true;

  @IsString()
  @MinLength(6)
  @MaxLength(240)
  reason!: string;
}

export class ConfirmProductionPrintDto {
  @IsInt()
  @Min(1)
  expectedAttempt!: number;

  @Equals(true)
  paperConfirmed!: true;
}

export class ProductionPrintQueryDto {
  @IsOptional()
  @IsIn(['SUBMITTED'])
  state?: 'SUBMITTED';
}
