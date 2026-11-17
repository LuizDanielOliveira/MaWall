import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID } from 'class-validator';
import { READY_TICKET_IDS_MAX } from './confirm-order-ready.dto';

/**
 * O "+5 min" do pedido (pronto pelo tempo, 15/11/2026): as comandas vivas que
 * a tela via. Comanda viva fora da lista recusa, como no confirmar.
 */
export class SnoozeOrderReadyDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(READY_TICKET_IDS_MAX)
  @IsUUID('all', { each: true })
  ticketIds!: string[];
}
