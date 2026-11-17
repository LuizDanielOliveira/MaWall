import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsUUID,
} from 'class-validator';

/**
 * O CONFIRMAR DO PRONTO NA TELA DE TUDO (pronto pelo tempo, 15/11/2026).
 *
 * `ticketIds` sao as comandas vivas que a tela via quando a pessoa tocou. O
 * servidor confirma a intersecao com as vivas de agora, e recusa se apareceu
 * comanda viva que a tela nao via (acrescimo nos 5 s da espera).
 *
 * `intent` e `via` vao SO para a auditoria: o `readyHow` gravado e decidido
 * pelo relogio do servidor, nunca pelo que a tela achava.
 */
export const READY_CONFIRM_INTENTS = ['DUE', 'EARLY'] as const;
export type ReadyConfirmIntent = (typeof READY_CONFIRM_INTENTS)[number];

/** De onde veio o toque: cartao, lote do grupo, selecao, folha ou polegar. */
export const READY_CONFIRM_VIAS = [
  'card',
  'batch',
  'selection',
  'sheet',
  'thumb',
] as const;
export type ReadyConfirmVia = (typeof READY_CONFIRM_VIAS)[number];

/** Teto de comandas por pedido num toque (o mesmo do +5). */
export const READY_TICKET_IDS_MAX = 20;

export class ConfirmOrderReadyDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(READY_TICKET_IDS_MAX)
  @IsUUID('all', { each: true })
  ticketIds!: string[];

  @IsIn(READY_CONFIRM_INTENTS)
  intent!: ReadyConfirmIntent;

  @IsIn(READY_CONFIRM_VIAS)
  via!: ReadyConfirmVia;
}
