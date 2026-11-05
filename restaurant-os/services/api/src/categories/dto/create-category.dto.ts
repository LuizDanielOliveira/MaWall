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

/** A nota da secao na vitrine (Loja App v5, §2.5): ate 160 caracteres. */
export const CATEGORY_PUBLIC_NOTE_MAX = 160;

export class CreateCategoryDto {
  /** A marca dona desta secao; nulo ou ausente e a propria filial. */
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

  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  /**
   * Marca a categoria como COLEÇÃO da vitrine: ela sai antes das comuns no
   * cardápio público, com a bandeira `featured`. Ausente é "não destacada" —
   * nunca "apaga o destaque".
   */
  @IsOptional()
  @IsBoolean()
  isFeatured?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  /**
   * A NOTA DA SECAO que a loja publica ("todas acompanham fritas"). `null`
   * limpa; ausente nao mexe — a semantica de todo campo de texto opcional da
   * familia de configuracao da filial.
   */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(CATEGORY_PUBLIC_NOTE_MAX)
  publicNote?: string | null;
}
