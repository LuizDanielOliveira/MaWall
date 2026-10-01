import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class CreateModifierDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(2500)
  @Max(100000)
  priceMultiplierBps?: number;

  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  priceCents?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  /**
   * A FOTO DA OPCAO (Loja App v5, linha 50): o sabor da meia a meia com
   * imagem. A ORIGEM e conferida no servico (`https` e o dominio do
   * armazenamento da plataforma — regra de todo campo de imagem da loja);
   * aqui so o tamanho. `null` limpa; ausente nao mexe.
   */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(500)
  imageUrl?: string | null;
}
