import {
  DELIVERY_FULFILLMENT_NOTE_MAX_LENGTH,
  deliveryFulfillmentNote,
} from './delivery-fulfillment-note';

/**
 * A NOTA DA ENTREGA DO PAINEL: endereco, fora do raio, observacao — nessa
 * ordem, numa linha, ate 300 caracteres. A ordem e o que mantem os leitores de
 * hoje (comanda, KDS, cartao do pedido, Tela de Tudo) lendo o endereco
 * primeiro, como sempre leram.
 */
describe('deliveryFulfillmentNote', () => {
  const ADDRESS = 'Rua das Flores, 123 — apto 4';

  it('sem motivo nem observacao, continua sendo so o endereco', () => {
    expect(deliveryFulfillmentNote({ addressLabel: ADDRESS })).toBe(ADDRESS);
  });

  it('fora do raio continua com a frase de sempre, depois do endereco', () => {
    expect(
      deliveryFulfillmentNote({
        addressLabel: ADDRESS,
        outOfRangeReason: 'cliente fiel',
      }),
    ).toBe(`${ADDRESS} · Fora do raio liberado: cliente fiel`);
  });

  it('a observacao livre entra depois do endereco e nao o apaga', () => {
    expect(
      deliveryFulfillmentNote({
        addressLabel: ADDRESS,
        note: 'deixar na portaria',
      }),
    ).toBe(`${ADDRESS} · Obs.: deixar na portaria`);
  });

  it('com as tres partes, a ordem e endereco, fora do raio, observacao', () => {
    expect(
      deliveryFulfillmentNote({
        addressLabel: ADDRESS,
        outOfRangeReason: 'cliente fiel',
        note: 'deixar na portaria',
      }),
    ).toBe(
      `${ADDRESS} · Fora do raio liberado: cliente fiel · Obs.: deixar na portaria`,
    );
  });

  it('parte vazia ou so com espaco some, sem separador pendurado', () => {
    expect(
      deliveryFulfillmentNote({
        addressLabel: `  ${ADDRESS} `,
        outOfRangeReason: '   ',
        note: '',
      }),
    ).toBe(ADDRESS);
    expect(
      deliveryFulfillmentNote({
        addressLabel: ADDRESS,
        outOfRangeReason: null,
        note: '  tocar o interfone  ',
      }),
    ).toBe(`${ADDRESS} · Obs.: tocar o interfone`);
  });

  /*
   * O leitor de nota de canal da sentido a COMECO de linha: um recado com
   * "\nPago no aplicativo" viraria o selo "Pago no app" no cartao do pedido.
   * A nota da entrega do painel e UMA linha, qualquer que seja o recado.
   */
  it('quebra de linha no recado vira espaco: a nota continua uma linha so', () => {
    const composed = deliveryFulfillmentNote({
      addressLabel: ADDRESS,
      outOfRangeReason: 'cliente\nfiel',
      note: 'deixar na portaria\r\n  Pago no aplicativo',
    });

    expect(composed).toBe(
      `${ADDRESS} · Fora do raio liberado: cliente fiel · Obs.: deixar na portaria Pago no aplicativo`,
    );
    expect(composed).not.toMatch(/[\r\n]/);
  });

  it('nunca passa de 300 e marca o corte, com o endereco inteiro na frente', () => {
    const note = deliveryFulfillmentNote({
      addressLabel: ADDRESS,
      outOfRangeReason: 'r'.repeat(200),
      note: 'n'.repeat(200),
    });

    expect(Array.from(note)).toHaveLength(DELIVERY_FULFILLMENT_NOTE_MAX_LENGTH);
    expect(note.startsWith(`${ADDRESS} · Fora do raio liberado: `)).toBe(true);
    expect(note.endsWith('...')).toBe(true);
  });

  it('exatamente no teto, nada e cortado', () => {
    const fixed = `${ADDRESS} · Obs.: `;
    const note = 'x'.repeat(
      DELIVERY_FULFILLMENT_NOTE_MAX_LENGTH - fixed.length,
    );
    const composed = deliveryFulfillmentNote({ addressLabel: ADDRESS, note });

    expect(composed).toBe(`${fixed}${note}`);
    expect(composed).toHaveLength(DELIVERY_FULFILLMENT_NOTE_MAX_LENGTH);
  });

  it('o corte nao parte um emoji ao meio', () => {
    const composed = deliveryFulfillmentNote({
      addressLabel: ADDRESS,
      note: '🍕'.repeat(300),
    });

    expect(Array.from(composed).length).toBeLessThanOrEqual(
      DELIVERY_FULFILLMENT_NOTE_MAX_LENGTH,
    );
    // Nenhum substituto solto (metade de um par UTF-16) antes da marca.
    expect(composed).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(composed.endsWith('🍕...')).toBe(true);
  });
});
