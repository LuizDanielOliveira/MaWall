import {
  departureEligibility,
  isOrderReadyToLeave,
} from './delivery-kitchen-schedule';

/**
 * O PREDICADO UNICO (Entregas V3 8.2): o despacho manual (clique e paradas
 * que ficam) e a Sinapse perguntam aqui se a parada pode sair. A ordem das
 * perguntas e a do guard do despacho: parceiro, agenda, forno.
 */
describe('departureEligibility — predicado unico do despacho e da Sinapse', () => {
  const NOW = new Date('2026-09-28T12:00:00.000Z');
  const later = new Date(NOW.getTime() + 60_000);
  const earlier = new Date(NOW.getTime() - 60_000);

  it('parada sem pedido (balcao, telefone): nao ha forno nem agenda', () => {
    expect(
      departureEligibility(
        { orderId: null, orderStatus: 'IN_PREPARATION', notBefore: later },
        NOW,
      ),
    ).toBeNull();
  });

  it('logistica do parceiro vem primeiro, mesmo pronto e na janela', () => {
    expect(
      departureEligibility(
        {
          orderId: 'o1',
          orderStatus: 'READY',
          channelLink: { deliveredBy: 'IFOOD' },
          notBefore: null,
        },
        NOW,
      ),
    ).toBe('PARTNER_LOGISTICS');
    expect(
      departureEligibility(
        {
          orderId: 'o1',
          orderStatus: 'READY',
          channelLink: { deliveredBy: 'MERCHANT' },
          notBefore: null,
        },
        NOW,
      ),
    ).toBeNull();
  });

  it('agendado antes da janela vence "pronto"; na janela, o forno decide', () => {
    expect(
      departureEligibility(
        { orderId: 'o1', orderStatus: 'READY', notBefore: later },
        NOW,
      ),
    ).toBe('SCHEDULED_NOT_DUE');
    expect(
      departureEligibility(
        { orderId: 'o1', orderStatus: 'READY', notBefore: earlier },
        NOW,
      ),
    ).toBeNull();
    expect(
      departureEligibility(
        { orderId: 'o1', orderStatus: 'READY', notBefore: NOW },
        NOW,
      ),
    ).toBeNull();
  });

  it('pronto e o Order.status READY ou DELIVERED; qualquer outro e ORDER_NOT_READY', () => {
    for (const status of ['READY', 'DELIVERED']) {
      expect(isOrderReadyToLeave(status)).toBe(true);
      expect(
        departureEligibility(
          { orderId: 'o1', orderStatus: status, notBefore: null },
          NOW,
        ),
      ).toBeNull();
    }
    for (const status of [
      'DRAFT',
      'SENT',
      'IN_PREPARATION',
      'PARTIALLY_READY',
      'CANCELLED',
      null,
    ]) {
      expect(isOrderReadyToLeave(status)).toBe(false);
      expect(
        departureEligibility(
          { orderId: 'o1', orderStatus: status, notBefore: null },
          NOW,
        ),
      ).toBe('ORDER_NOT_READY');
    }
  });

  it('pedido que nao apareceu na leitura (status undefined): a leniencia do despacho — nao segura ninguem', () => {
    expect(
      departureEligibility({ orderId: 'o1', notBefore: null }, NOW),
    ).toBeNull();
  });
});
