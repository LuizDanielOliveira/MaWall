import { Type } from 'class-transformer';
import { IsArray, IsObject, IsOptional, ValidateNested } from 'class-validator';
import { FloorObjectDto } from './floor-object.dto';

export class SaveFloorMapLayoutDto {
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FloorObjectDto)
  objects!: FloorObjectDto[];
}