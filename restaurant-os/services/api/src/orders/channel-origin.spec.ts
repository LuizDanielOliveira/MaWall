import { OrderOrigin } from '@prisma/client';
import {
  orderOriginWhere,
  CHANNEL_ORDER_ORIGINS,
  channelOriginForProvider,
  channelOriginLabel,
  isChannelOrderOrigin,
  isPartnerDelivery,
  partnerDeliveryLabel,
} from './channel-origin';

describe('origem de pedido de marketplace', () => {
  it('para o iFood responde exatamente o que o teste antigo respondia', () => {
    // `origin === IFOOD` era a pergunta; a resposta nao pode mudar.
    expect(isChannelOrderOrigin(OrderOrigin.IFOOD)).toBe(true);
    expect(isChannelOrderOrigin('IFOOD')).toBe(true);
    expect(channelOriginLabel(OrderOrigin.IFOOD)).toBe('iFood');
    // `deliveredBy === 'IFOOD'` era a pergunta da entrega.
    expect(isPartnerDelivery('IFOOD')).toBe(true);
    expect(partnerDeliveryLabel('IFOOD')).toBe('iFood');
  });

  it('pedido da casa e do link publico nunca e de marketplace', () => {
    for (const origin of [
      OrderOrigin.INTERNAL,
      OrderOrigin.PUBLIC_LINK,
      null,
      undefined,
      '',
      'ifood',
    ]) {
      expect(isChannelOrderOrigin(origin)).toBe(false);
    }
  });

  it('a 99Food entra como marketplace, com o proprio nome', () => {
    expect(isChannelOrderOrigin(OrderOrigin.NINETYNINE_FOOD)).toBe(true);
    expect(channelOriginLabel(OrderOrigin.NINETYNINE_FOOD)).toBe('99Food');
    expect([...CHANNEL_ORDER_ORIGINS]).toEqual([
      OrderOrigin.IFOOD,
      OrderOrigin.NINETYNINE_FOOD,
    ]);
  });

  it('a origem da venda vem do provider, e o padrao e o iFood de sempre', () => {
    expect(channelOriginForProvider('ninetynine-food')).toBe(
      OrderOrigin.NINETYNINE_FOOD,
    );
    for (const provider of ['ifood', 'fixture-br-pos', '', null, undefined]) {
      expect(channelOriginForProvider(provider)).toBe(OrderOrigin.IFOOD);
    }
  });

  it('entrega ausente ou da loja continua sendo entrega propria', () => {
    for (const deliveredBy of ['MERCHANT', null, undefined, '', 'ifood']) {
      expect(isPartnerDelivery(deliveredBy)).toBe(false);
    }
    expect(isPartnerDelivery('99FOOD')).toBe(true);
    expect(partnerDeliveryLabel('99FOOD')).toBe('99Food');
  });
});

describe('orderOriginWhere', () => {
  it('so com `origin` responde o mesmo de sempre', () => {
    expect(orderOriginWhere({ origin: OrderOrigin.IFOOD })).toEqual({
      origin: OrderOrigin.IFOOD,
    });
    expect(orderOriginWhere({})).toEqual({});
    expect(orderOriginWhere({ origin: null, originGroup: null })).toEqual({});
  });

  it('MARKETPLACE junta iFood e 99Food e vence `origin`', () => {
    const where = {
      origin: { in: [OrderOrigin.IFOOD, OrderOrigin.NINETYNINE_FOOD] },
    };
    expect(orderOriginWhere({ originGroup: 'MARKETPLACE' })).toEqual(where);
    expect(
      orderOriginWhere({
        origin: OrderOrigin.IFOOD,
        originGroup: 'MARKETPLACE',
      }),
    ).toEqual(where);
  });
});
