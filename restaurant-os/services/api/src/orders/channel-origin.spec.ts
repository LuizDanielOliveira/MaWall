import { OrderOrigin } from '@prisma/client';
import {
  orderOriginWhere,
  CHANNEL_ORDER_ORIGINS,
  channelOriginArticle,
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

/*
 * O ARTIGO DO PARCEIRO NAS MENSAGENS (pronto pelo tempo, 15/11/2026): "o
 * iFood", mas "a 99Food". Sem isto a mensagem da 99Food saia "Avisar o
 * 99Food" e "cancele pelo 99Food".
 */
describe('channelOriginArticle', () => {
  it('o iFood nas tres formas, igual ao que se escrevia a mao', () => {
    expect(channelOriginArticle(OrderOrigin.IFOOD, 'o')).toBe('o iFood');
    expect(channelOriginArticle(OrderOrigin.IFOOD, 'do')).toBe('do iFood');
    expect(channelOriginArticle(OrderOrigin.IFOOD, 'pelo')).toBe('pelo iFood');
  });

  it('a 99Food nas tres formas, no feminino', () => {
    expect(channelOriginArticle(OrderOrigin.NINETYNINE_FOOD, 'o')).toBe(
      'a 99Food',
    );
    expect(channelOriginArticle(OrderOrigin.NINETYNINE_FOOD, 'do')).toBe(
      'da 99Food',
    );
    expect(channelOriginArticle(OrderOrigin.NINETYNINE_FOOD, 'pelo')).toBe(
      'pela 99Food',
    );
  });

  it("sem forma, vale a forma 'o'", () => {
    expect(channelOriginArticle(OrderOrigin.IFOOD)).toBe('o iFood');
    expect(channelOriginArticle(OrderOrigin.NINETYNINE_FOOD)).toBe('a 99Food');
  });

  it('origem desconhecida responde como o iFood, a mesma regra de channelOriginLabel', () => {
    for (const origin of [
      OrderOrigin.INTERNAL,
      OrderOrigin.PUBLIC_LINK,
      null,
      undefined,
      '',
      'ninetynine_food',
    ]) {
      expect(channelOriginArticle(origin, 'o')).toBe('o iFood');
      expect(channelOriginArticle(origin, 'do')).toBe('do iFood');
      expect(channelOriginArticle(origin, 'pelo')).toBe('pelo iFood');
      // O nome e o artigo nunca discordam.
      expect(channelOriginLabel(origin)).toBe('iFood');
    }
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
