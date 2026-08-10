import { IsIn, IsOptional } from 'class-validator';
import { CursorQueryDto } from '../../common/pagination/cursor-query.dto';

export const AWAITING_CHANNEL_ORDER_SORTS = ['recent', 'oldest'] as const;

export type AwaitingChannelOrderSort =
  (typeof AWAITING_CHANNEL_ORDER_SORTS)[number];

/**
 * Cursor da fila de aceite.
 *
 * `recent` continua sendo o default do contrato cursor existente. O alerta
 * operacional pede `oldest` explicitamente para que o primeiro item seja o
 * mais perto do SLA, sem transformar a fila inteira em um array global.
 */
export class AwaitingChannelOrdersQueryDto extends CursorQueryDto {
  @IsOptional()
  @IsIn(AWAITING_CHANNEL_ORDER_SORTS)
  sort: AwaitingChannelOrderSort = 'recent';
}
