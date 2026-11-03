import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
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

  /** Public ID only; tenant and branch always come from the authenticated user. */
  @IsOptional()
  @IsUUID()
  connectionPublicId?: string;

  /** O painel olhando uma marca so; tenant e filial continuam vindo do login. */
  @IsOptional()
  @IsUUID()
  brandId?: string;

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

  /** Offset remains the default for compatibility; cursor is opt-in. */
  @IsOptional()
  @IsIn(['cursor', 'offset'])
  pagination?: 'cursor' | 'offset';

  @IsOptional()
  @IsString()
  @MaxLength(4_096)
  cursor?: string;

  @IsOptional()
  @IsEnum(OrderSortMode)
  sort: OrderSortMode = OrderSortMode.RECENT;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  lateOnly?: boolean;
}

export class OrderSummaryQueryDto {
  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;

  @IsOptional()
  @IsEnum(OrderOrigin)
  origin?: OrderOrigin;

  @IsOptional()
  @IsUUID()
  connectionPublicId?: string;

  /** O painel olhando uma marca so; tenant e filial continuam vindo do login. */
  @IsOptional()
  @IsUUID()
  brandId?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  lateOnly?: boolean;
}
