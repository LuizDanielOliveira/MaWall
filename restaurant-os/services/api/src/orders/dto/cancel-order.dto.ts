import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * O motivo viaja para QUATRO tabelas: `cancelReason` do pedido e de cada item,
 * `TableSessionEvent.message`, o payload do evento de dominio e
 * `StockMovement.reason` (este ja truncado a 200). Sem teto, um corpo de
 * megabytes entrava inteiro em todas — o `MaxLength` fecha o vetor na porta.
 */
export class CancelOrderDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}
