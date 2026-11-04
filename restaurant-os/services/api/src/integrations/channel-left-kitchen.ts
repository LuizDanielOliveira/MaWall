/**
 * Status do vinculo de canal em que a comida JA SAIU da cozinha: despachado,
 * concluido ou cancelado pelo parceiro. Os dois vocabularios, porque o vinculo
 * guarda o status do registro (DISPATCHED, CONCLUDED...) ou o codigo curto do
 * evento (DSP, CON...), como `TERMINAL_ORDER_STATUS` no sync.
 *
 * Arquivo proprio porque dois lados leem a mesma lista: o passe da cozinha
 * (`kitchen.service`) e a varredura de comanda (`channel-item-station`), que nao
 * pode abrir comanda de comida que ja foi embora.
 */
export const CHANNEL_LEFT_KITCHEN_STATUSES = [
  'DISPATCHED',
  'DSP',
  'CONCLUDED',
  'CON',
  'CANCELLED',
  'CAN',
];
