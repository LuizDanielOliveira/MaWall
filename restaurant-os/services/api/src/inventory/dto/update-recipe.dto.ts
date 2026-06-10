import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export class RecipeItemInputDto {
  @IsString()
  ingredientId!: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity!: number;
}

export class UpdateRecipeDto {
  @IsOptional()
  @IsString()
  instructions?: string | null;

  @IsArray()
  @ArrayUnique((item: RecipeItemInputDto) => item.ingredientId)
  @ValidateNested({ each: true })
  @Type(() => RecipeItemInputDto)
  items!: RecipeItemInputDto[];
}
