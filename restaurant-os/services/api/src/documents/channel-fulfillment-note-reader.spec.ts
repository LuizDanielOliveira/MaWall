import { readChannelFulfillmentNote } from './channel-fulfillment-note-reader';

/**
 * A nota do pedido de canal e a unica sobrevivente das observacoes da
 * entrega depois da materializacao. O leitor precisa devolver EXATAMENTE o
 * que o cliente escreveu — inclusive com varias linhas — e nunca confundir a
 * observacao com o resto da nota.
 */
describe('readChannelFulfillmentNote', () => {
  it('separa endereco, observacao e o resto, na ordem', () => {
    const reading = readChannelFulfillmentNote(
      [
        'Entrega: Rua TESTE, 999 (Ap 12 · Centro)',
        'Obs.: Deixar na portaria',
        'Logistica do parceiro — entregador do iFood.',
        'Taxa de entrega: R$ 5,00',
        'Pago no aplicativo — NAO cobrar na entrega.',
      ].join('\n'),
    );
    expect(reading.addressLine).toBe('Rua TESTE, 999 (Ap 12 · Centro)');
    expect(reading.deliveryObservations).toBe('Deixar na portaria');
    expect(reading.partnerLogistics).toBe(true);
    expect(reading.rest).toEqual([
      'Logistica do parceiro — entregador do iFood.',
      'Taxa de entrega: R$ 5,00',
      'Pago no aplicativo — NAO cobrar na entrega.',
    ]);
  });

  it('observacao MULTILINHA continua ate o proximo prefixo conhecido', () => {
    const reading = readChannelFulfillmentNote(
      'Entrega: Rua A, 1\nObs.: Portão azul\nNão tocar a campainha\nA receber na entrega: R$ 40,00',
    );
    expect(reading.deliveryObservations).toBe(
      'Portão azul\nNão tocar a campainha',
    );
    expect(reading.rest).toEqual(['A receber na entrega: R$ 40,00']);
  });

  it('nota sem observacao devolve null — nunca string vazia', () => {
    expect(
      readChannelFulfillmentNote('Entrega: Rua A, 1').deliveryObservations,
    ).toBeNull();
    expect(readChannelFulfillmentNote('Obs.:   ').deliveryObservations).toBeNull();
    expect(readChannelFulfillmentNote(null)).toEqual({
      addressLine: null,
      deliveryObservations: null,
      partnerLogistics: false,
      rest: [],
    });
  });

  it('aceita o prefixo com e sem ponto (Obs: / Obs.:) e CRLF', () => {
    expect(
      readChannelFulfillmentNote('Obs: sem campainha\r\nTaxa de entrega: R$ 1,00')
        .deliveryObservations,
    ).toBe('sem campainha');
  });
});
