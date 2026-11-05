import { CustomerStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';

/** O mesmo recorte de `OrderQueryDto`: uma marca da filial, ou `none` para a loja principal. */
const BRAND_FILTER =
  /^(none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export class CustomerQueryDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsEnum(CustomerStatus)
  status?: CustomerStatus;

  /**
   * O painel olhando uma marca: so quem ja pediu naquela loja, casado pelo
   * telefone com os pedidos dela (ver `CustomersService.brandPhones`).
   */
  @IsOptional()
  @Matches(BRAND_FILTER)
  brandId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 50;
}
