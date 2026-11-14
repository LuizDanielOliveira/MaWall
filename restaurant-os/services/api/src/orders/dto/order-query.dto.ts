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
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { OrderOrigin, OrderStatus } from '@prisma/client';
import { ORDER_QUEUE_VIEWS, type OrderQueueView } from '../order-queue-view';
import { ORDER_ORIGIN_GROUPS, type OrderOriginGroup } from '../channel-origin';

const BRAND_FILTER =
  /^(none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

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
  /**
   * Recorte AGRUPADO de origem: `MARKETPLACE` = iFood e 99Food juntos (o
   * filtro "Apps" da fila). Quando presente, vence `origin`.
   *
   * Servidor antigo recusa este campo (`forbidNonWhitelisted`): por isso o
   * painel so o envia depois de ver um pedido da 99Food, coisa que so um
   * servidor que ja conhece o campo produz.
   */
  @IsOptional()
  @IsIn(ORDER_ORIGIN_GROUPS)
  originGroup?: OrderOriginGroup;

  /** Public ID only; tenant and branch always come from the authenticated user. */
  @IsOptional()
  @IsUUID()
  connectionPublicId?: string;

  /** O painel olhando uma marca; `none` e a loja principal, sem marca. */
  @IsOptional()
  @Matches(BRAND_FILTER)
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

  /**
   * Recorte da fila (Onda 2): `open` = o que nao esta em Concluidos na tela,
   * `done` = Concluidos. Ausente = sem recorte, a resposta de sempre. A regra
   * mora em `order-queue-view.ts`.
   */
  @IsOptional()
  @IsIn(ORDER_QUEUE_VIEWS)
  view?: OrderQueueView;
}

export class OrderSummaryQueryDto {
  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;

  @IsOptional()
  @IsEnum(OrderOrigin)
  origin?: OrderOrigin;

  /** Ver `OrderQueryDto.originGroup`. */
  @IsOptional()
  @IsIn(ORDER_ORIGIN_GROUPS)
  originGroup?: OrderOriginGroup;

  @IsOptional()
  @IsUUID()
  connectionPublicId?: string;

  /** O painel olhando uma marca; `none` e a loja principal, sem marca. */
  @IsOptional()
  @Matches(BRAND_FILTER)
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

  /**
   * Recorte da fila (Onda 2): `open` = o que nao esta em Concluidos na tela,
   * `done` = Concluidos. Ausente = sem recorte, a resposta de sempre. A regra
   * mora em `order-queue-view.ts`.
   */
  @IsOptional()
  @IsIn(ORDER_QUEUE_VIEWS)
  view?: OrderQueueView;
}
