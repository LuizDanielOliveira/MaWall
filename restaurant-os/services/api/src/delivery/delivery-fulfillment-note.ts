/**
 * A NOTA DO PEDIDO DE ENTREGA LANCADO NO PAINEL (`Order.fulfillmentNote`).
 *
 * Ate 08/11/2026 ela era so o endereco (mais o motivo de fora do raio, quando
 * havia): `DeliveryService.create` escrevia o rotulo do endereco POR CIMA de
 * qualquer recado, e o painel nem tinha onde escrever um. O modal novo de
 * pedido tem a observacao livre da entrega, e ela entra aqui.
 *
 * A ORDEM E CONTRATO, nao gosto: endereco, fora do raio, observacao.
 * Quem le esta nota hoje — a comanda ("OBSERVACOES DO PEDIDO"), o KDS (aviso de
 * alergia), o cartao e o detalhe do pedido, a folha da Tela de Tudo — mostra o
 * texto inteiro, e o operador aprendeu a achar o endereco no comeco dele.
 * Trocar a ordem esconderia a porta atras do recado. A via do entregador nao
 * le esta nota (le `DeliveryOrder.addressLine`), entao ela nao muda.
 *
 * Uma linha so, partes unidas por " · ", como o fora do raio ja era. Nada de
 * quebra de linha, nem a que o operador digitar no recado (vira espaco): o
 * leitor de nota de canal (`readChannelFulfillmentNote`, no servidor e no
 * painel) da sentido a COMECO de linha — "Obs.:" e observacao do iFood,
 * "Pago no aplicativo" vira o selo de pago no cartao do pedido. Um recado com
 * "\nPago no aplicativo" pintaria um pedido a receber como pago. Aqui o "Obs.:"
 * vem no MEIO da linha de proposito, e o pedido do painel continua sendo lido
 * inteiro, como sempre foi.
 */

/** Teto da observacao livre da entrega, na porta (`CreateDeliveryDto.note`). */
export const DELIVERY_NOTE_MAX_LENGTH = 200;

/**
 * Teto da nota composta: o mesmo de `CreateDirectOrderDto.fulfillmentNote`,
 * a nota que o balcao e a retirada escrevem na mesma coluna.
 */
export const DELIVERY_FULFILLMENT_NOTE_MAX_LENGTH = 300;

/** Marca de corte em ASCII: a comanda imprime em CP860, sem reticencias. */
const CUT_MARK = '...';

export function deliveryFulfillmentNote(input: {
  addressLabel: string;
  outOfRangeReason?: string | null;
  note?: string | null;
}): string {
  const reason = oneLine(input.outOfRangeReason);
  const note = oneLine(input.note);
  const parts = [
    oneLine(input.addressLabel),
    reason ? `Fora do raio liberado: ${reason}` : null,
    note ? `Obs.: ${note}` : null,
  ].filter((part): part is string => Boolean(part));
  return capText(parts.join(' · '), DELIVERY_FULFILLMENT_NOTE_MAX_LENGTH);
}

/** Aparado, com toda quebra de linha (e o espaco em volta) virando um espaco. */
function oneLine(text: string | null | undefined): string {
  return (text ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
}

/**
 * Corta no teto SEM partir um caractere ao meio (emoji e par substituto em
 * UTF-16) e deixa a marca de corte: quem le a comanda sabe que havia mais, e o
 * texto inteiro do endereco continua em `DeliveryOrder.addressLine`.
 */
function capText(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars
    .slice(0, max - CUT_MARK.length)
    .join('')
    .trimEnd()}${CUT_MARK}`;
}
