import {
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export class CreateStorefrontBrandDto {
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  name!: string;

  /** A forma final (minusculas, hifen, 3 a 50) e conferida na reivindicacao. */
  @IsString()
  @MaxLength(60)
  slug!: string;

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
}

export class UpdateStorefrontBrandDto {
  @IsOptional()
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
