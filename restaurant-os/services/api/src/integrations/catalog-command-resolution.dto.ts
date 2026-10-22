import { Type } from 'class-transformer';
import {
  Equals,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class CatalogCommandResolutionQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page = 1;
}

export class ResolveCatalogCommandDto {
  @IsString()
  @MinLength(1)
  @MaxLength(191)
  confirm!: string;

  @IsDateString()
  expectedUpdatedAt!: string;

  @IsInt()
  @Min(1)
  expectedExecutionRevision!: number;

  // null explicitly identifies a legacy command; omission is invalid.
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsInt()
  @Min(1)
  expectedCommandRevision!: number | null;

  @IsString()
  @MinLength(1)
  @MaxLength(191)
  merchantRef!: string;

  @IsIn(['APPLIED', 'NOT_APPLIED'])
  outcome!: 'APPLIED' | 'NOT_APPLIED';

  @IsString()
  @MinLength(12)
  @MaxLength(500)
  reason!: string;

  @IsString()
  @MinLength(20)
  @MaxLength(2_000)
  evidence!: string;

  @Equals(true)
  finalityConfirmed!: true;
}
