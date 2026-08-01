import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { OrderOrigin, OrderStatus } from '@prisma/client';

export enum OrderSortMode {
  RECENT = 'recent',
  OLDEST = 'oldest',
  LATE = 'late',
  TABLE = 'table',
  STATUS = 'status',
}

export class OrderQueryDto {
  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;

  /**
   * Origem COMERCIAL do pedido, separada do canal de atendimento.
   *
   * `channel` responde mesa/balcao/retirada/entrega; ele nao distingue um
   * pedido do link publico de um do iFood — os dois sao `DELIVERY`. Sem este
   * filtro nao ha como o operador olhar so a fila de um canal.
   */
  @IsOptional()
  @IsEnum(OrderOrigin)
  origin?: OrderOrigin;

  @IsOptional()
  @IsString()
  tableId?: string;

  @IsOptional()
  @IsString()
  tableSessionId?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(200)
  limit = 50;

  @IsOptional()
  @IsEnum(OrderSortMode)
  sort: OrderSortMode = OrderSortMode.RECENT;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  lateOnly?: boolean;
}
