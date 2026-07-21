import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsObject,
  IsOptional,
  Min,
  ValidateNested,
} from 'class-validator';
import { FloorObjectDto } from './floor-object.dto';

export class SaveFloorMapLayoutDto {
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;

  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => FloorObjectDto)
  objects!: FloorObjectDto[];
}
