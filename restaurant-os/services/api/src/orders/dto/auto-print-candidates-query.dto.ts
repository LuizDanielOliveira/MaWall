import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsIn,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  DEFAULT_CURSOR_LIMIT,
  MAX_CURSOR_LIMIT,
} from '../../common/pagination/cursor-page';

/** Query bounded to one opaque-cursor page; tenant and branch come from JWT. */
export class AutoPrintCandidatesQueryDto {
  @IsDateString({ strict: true })
  since!: string;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(MAX_CURSOR_LIMIT)
  limit = DEFAULT_CURSOR_LIMIT;

  @IsOptional()
  @IsString()
  @MaxLength(4_096)
  cursor?: string;

  @IsOptional()
  @IsIn(['central'])
  scope?: 'central';
}
