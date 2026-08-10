import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { DEFAULT_CURSOR_LIMIT, MAX_CURSOR_LIMIT } from './cursor-page';

export class CursorQueryDto {
  @IsOptional()
  @IsIn(['cursor', 'offset'])
  pagination?: 'cursor' | 'offset';

  @IsOptional()
  @IsString()
  @MaxLength(4_096)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_CURSOR_LIMIT)
  limit = DEFAULT_CURSOR_LIMIT;
}
