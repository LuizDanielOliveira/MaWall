import { ProductType } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';

export class ProductQueryDto {
  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsString()
  kitchenStationId?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  isAvailable?: boolean;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsEnum(ProductType)
  type?: ProductType;

  /**
   * O "a partir de" OFICIAL (app do dono): com `true`, cada produto ganha
   * `priceFromCents`, pela mesma conta da loja publica. Sem ele a consulta e a
   * resposta ficam exatamente como antes — o painel e o garcom nao pagam as
   * tres leituras de complementos que a conta precisa.
   */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  withPriceFrom?: boolean;
}
