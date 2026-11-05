import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { CATEGORY_PUBLIC_NOTE_MAX } from './create-category.dto';

export class UpdateCategoryDto {
  /** Em quais marcas aparece. Vazio: so a loja da filial. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsString({ each: true })
  brandIds?: string[];

  /** Tira a categoria da loja principal. Exige ao menos uma marca. */
  @IsOptional()
  @IsBoolean()
  mainStoreHidden?: boolean;

  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  /** Ver `CreateCategoryDto.isFeatured`. */
  @IsOptional()
  @IsBoolean()
  isFeatured?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  /** Ver `CreateCategoryDto.publicNote`. */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(CATEGORY_PUBLIC_NOTE_MAX)
  publicNote?: string | null;
}
