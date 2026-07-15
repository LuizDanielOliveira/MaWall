import { Transform, type TransformFnParams, Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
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
import { PARTNER_SCOPES, type PartnerScope } from '../partner-api.types';

export class CreatePartnerApplicationDto {
  @Transform(trimString)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  credentialName?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PARTNER_SCOPES.length)
  @IsIn(PARTNER_SCOPES, { each: true })
  scopes!: PartnerScope[];

  @IsOptional()
  @IsIn(['live', 'test'])
  environment?: 'live' | 'test';

  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class CreatePartnerCredentialDto {
  @Transform(trimString)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PARTNER_SCOPES.length)
  @IsIn(PARTNER_SCOPES, { each: true })
  scopes!: PartnerScope[];

  @IsOptional()
  @IsIn(['live', 'test'])
  environment?: 'live' | 'test';

  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class PartnerCursorPageQueryDto {
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 500 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Cursor opaco retornado pela página anterior.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1_024)
  cursor?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export class PartnerTemporalPageQueryDto extends PartnerCursorPageQueryDto {
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  to?: string;
}

export type PartnerPageQueryDto = PartnerTemporalPageQueryDto;

function trimString({ value }: TransformFnParams): unknown {
  const input = value as unknown;
  return typeof input === 'string' ? input.trim() : input;
}
