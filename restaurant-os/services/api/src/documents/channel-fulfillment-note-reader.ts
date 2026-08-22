/**
 * Leitura da nota operacional do pedido de canal (`Order.fulfillmentNote`).
 *
 * A nota e montada por `buildChannelFulfillmentNote` (integration-sync) como
 * linhas com prefixo fixo: `Entrega: ...`, `Obs.: ...`, `Obs. do pedido: ...`
 * (observacao do PEDIDO, para a loja), `Taxa de entrega: ...`,
 * `Pago no aplicativo ...` / `A receber na entrega: ...`. Ela e o UNICO lugar
 * onde as observacoes da entrega sobrevivem depois da materializacao: o
 * `Order` nao tem coluna para elas e o `ChannelOrderLink` tambem nao.
 *
 * Este leitor e PURO e tolerante: a observacao do cliente pode ter varias
 * linhas ("deixar na portaria\nnao tocar a campainha"), entao a linha `Obs.:`
 * continua ate o proximo prefixo conhecido — nunca corta no primeiro `\n`.
 * Linha sem prefixo conhecido e mantida no `rest` (nunca some).
 *
 * Vive em `documents/` porque a comanda e a fila de aceite leem daqui; a
 * escrita continua sendo do sync, que nao e tocado por esta camada.
 */

export type ChannelFulfillmentNoteReading = {
  /** Linha `Entrega:` sem o prefixo, ou null. */
  addressLine: string | null;
  /** Observacoes da ENTREGA (delivery.observations), possivelmente multilinha. */
  deliveryObservations: string | null;
  /**
   * Observacao do PEDIDO (`extraInfo` do parceiro; linha `Obs. do pedido:`),
   * possivelmente multilinha. E para a loja, nao para o entregador.
   */
  orderObservations: string | null;
  /** `Logistica do parceiro` presente na nota. */
  partnerLogistics: boolean;
  /** Tudo que NAO e endereco nem observacao, na ordem original. */
  rest: string[];
};

const OBSERVATION_PREFIX = /^Obs\.?:\s*/i;
const ORDER_OBSERVATION_PREFIX = /^Obs\.? do pedido:\s*/i;
const ADDRESS_PREFIX = /^Entrega:\s*/i;
const PARTNER_LOGISTICS_PREFIX = /^Logistica do parceiro/i;

/**
 * Prefixos que ENCERRAM uma observacao multilinha. Qualquer linha que comece
 * com um deles e uma linha nova da nota, nao continuacao da observacao.
 */
const KNOWN_LINE_PREFIXES = [
  ADDRESS_PREFIX,
  OBSERVATION_PREFIX,
  ORDER_OBSERVATION_PREFIX,
  PARTNER_LOGISTICS_PREFIX,
  /^Taxa de entrega:/i,
  /^Taxas adicionais do parceiro:/i,
  /^Pago no aplicativo/i,
  /^A receber na entrega:/i,
  /^Divergencia de /i,
  /^Ref\.?:/i,
];

function startsKnownLine(line: string): boolean {
  return KNOWN_LINE_PREFIXES.some((prefix) => prefix.test(line));
}

export function readChannelFulfillmentNote(
  note: string | null | undefined,
): ChannelFulfillmentNoteReading {
  const reading: ChannelFulfillmentNoteReading = {
    addressLine: null,
    deliveryObservations: null,
    orderObservations: null,
    partnerLogistics: false,
    rest: [],
  };
  if (typeof note !== 'string' || !note.trim()) return reading;

  const lines = note.split(/\r?\n/);
  const observation: string[] = [];
  const orderObservation: string[] = [];
  // Qual observacao multilinha esta aberta: as duas continuam ate o proximo
  // prefixo conhecido, cada uma no seu balde.
  let open: string[] | null = null;

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (open && !startsKnownLine(line)) {
      // Continuacao da observacao multilinha do cliente.
      open.push(line);
      continue;
    }
    open = null;

    // `Obs. do pedido:` nao casa com `^Obs\.?:` (ha " do pedido" entre o
    // ponto e os dois pontos); testado antes mesmo assim, para uma variante
    // futura do prefixo curto nunca engolir a do pedido.
    if (ORDER_OBSERVATION_PREFIX.test(line)) {
      orderObservation.push(line.replace(ORDER_OBSERVATION_PREFIX, ''));
      open = orderObservation;
      continue;
    }
    if (OBSERVATION_PREFIX.test(line)) {
      observation.push(line.replace(OBSERVATION_PREFIX, ''));
      open = observation;
      continue;
    }
    if (ADDRESS_PREFIX.test(line)) {
      // A PRIMEIRA linha de endereco vence: a nota so escreve uma.
      reading.addressLine ??= line.replace(ADDRESS_PREFIX, '').trim() || null;
      continue;
    }
    if (PARTNER_LOGISTICS_PREFIX.test(line)) {
      reading.partnerLogistics = true;
      reading.rest.push(line);
      continue;
    }
    if (line.trim()) reading.rest.push(line);
  }

  const text = observation.join('\n').trim();
  reading.deliveryObservations = text ? text : null;
  const orderText = orderObservation.join('\n').trim();
  reading.orderObservations = orderText ? orderText : null;
  return reading;
}
