import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsInt,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export class ProductModifierGroupInputDto {
  @IsString()
  modifierGroupId!: string;

  @IsInt()
  @Min(0)
  sortOrder!: number;
}

export class UpdateProductModifierGroupsDto {
  @IsArray()
  @ArrayUnique((group: ProductModifierGroupInputDto) => group.modifierGroupId)
  @ValidateNested({ each: true })
  @Type(() => ProductModifierGroupInputDto)
  groups!: ProductModifierGroupInputDto[];
}
