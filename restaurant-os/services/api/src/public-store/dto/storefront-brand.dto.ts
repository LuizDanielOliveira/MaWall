import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** Espaco nao conta como nome: o tamanho e conferido depois de aparar. */
const Trimmed = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

export class CreateStorefrontBrandDto {
  @Trimmed()
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  name!: string;

  /** Sem endereco, a marca vende so por canal. A forma final (minusculas, hifen, 3 a 50) e conferida na reivindicacao. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  slug?: string;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(2048)
  logoUrl?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(2048)
  coverUrl?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(280)
  description?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @Matches(HEX_COLOR, { message: 'Use uma cor no formato #RRGGBB' })
  accentColor?: string | null;

  /** O cardapio com que a marca nasce: tudo, parte ou nada. */
  @IsOptional()
  @IsIn(['ALL', 'SOME', 'NONE'])
  menuMode?: 'ALL' | 'SOME' | 'NONE';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsString({ each: true })
  categoryIds?: string[];
}

export class UpdateStorefrontBrandDto {
  @IsOptional()
  @Trimmed()
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  slug?: string;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(2048)
  logoUrl?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(2048)
  coverUrl?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(280)
  description?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @Matches(HEX_COLOR, { message: 'Use uma cor no formato #RRGGBB' })
  accentColor?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
