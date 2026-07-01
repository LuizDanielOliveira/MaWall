import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsObject,
  IsOptional,
  ValidateNested,
} from 'class-validator';
import { FloorObjectDto } from './floor-object.dto';

export class SaveFloorMapLayoutDto {
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;

  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => FloorObjectDto)
  objects!: FloorObjectDto[];
}
