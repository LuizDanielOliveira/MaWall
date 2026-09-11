import { DeliveryStatus, OrderChannel, OrderOrigin } from '@prisma/client';
import {
  passMayConclude,
  passReleaseVerdict,
  type PassReleaseOrder,
  type PassReleaseVerdict,
} from './pass-release-policy';

/**
 * A TABELA DO PASSE, linha a linha — a mesma que a tela espelha em
 * `apps/web/src/kds/kds-pass-release.ts`. Origem de cada linha: a regra do dono
 * depois do pedido 6374 da homologacao do iFood (11/09/2026).
 */
describe('passReleaseVerdict', () => {
  const casos: Array<[string, PassReleaseOrder, PassReleaseVerdict, boolean]> =
    [
      [
        'iFood entrega propria',
        {
          origin: OrderOrigin.IFOOD,
          channel: OrderChannel.DELIVERY,
          delivery: null,
        },
        'CHANNEL_OWNS_CONCLUSION',
        false,
      ],
      [
        'iFood entrega propria COM corrida na Central',
        {
          origin: OrderOrigin.IFOOD,
          channel: OrderChannel.DELIVERY,
          delivery: { status: DeliveryStatus.ASSIGNED },
        },
        'CHANNEL_OWNS_CONCLUSION',
        false,
      ],
      [
        'iFood retirada',
        {
          origin: OrderOrigin.IFOOD,
          channel: OrderChannel.TAKEAWAY,
          delivery: null,
        },
        'CHANNEL_OWNS_CONCLUSION',
        false,
      ],
      [
        'iFood consumo no local',
        {
          origin: OrderOrigin.IFOOD,
          channel: OrderChannel.DINE_IN,
          delivery: null,
        },
        'CHANNEL_OWNS_CONCLUSION',
        false,
      ],
      [
        'loja publica entrega com corrida pendente',
        {
          origin: OrderOrigin.PUBLIC_LINK,
          channel: OrderChannel.DELIVERY,
          delivery: { status: DeliveryStatus.PENDING },
        },
        'ROUTE_OWNS_CONCLUSION',
        false,
      ],
      [
        'loja publica entrega com corrida em rota',
        {
          origin: OrderOrigin.PUBLIC_LINK,
          channel: OrderChannel.DELIVERY,
          delivery: { status: DeliveryStatus.DISPATCHED },
        },
        'ROUTE_OWNS_CONCLUSION',
        false,
      ],
      [
        'loja publica entrega sem corrida',
        {
          origin: OrderOrigin.PUBLIC_LINK,
          channel: OrderChannel.DELIVERY,
          delivery: null,
        },
        'CUSTOMER_HANDOFF',
        true,
      ],
      [
        'loja publica entrega com corrida CANCELADA conta como sem corrida',
        {
          origin: OrderOrigin.PUBLIC_LINK,
          channel: OrderChannel.DELIVERY,
          delivery: { status: DeliveryStatus.CANCELLED },
        },
        'CUSTOMER_HANDOFF',
        true,
      ],
      [
        'loja publica retirada',
        {
          origin: OrderOrigin.PUBLIC_LINK,
          channel: OrderChannel.TAKEAWAY,
          delivery: null,
        },
        'CUSTOMER_PICKUP',
        true,
      ],
      [
        'mesa do salao',
        {
          origin: OrderOrigin.INTERNAL,
          channel: OrderChannel.DINE_IN,
          delivery: null,
        },
        'FLOOR',
        true,
      ],
      [
        'balcao',
        {
          origin: OrderOrigin.INTERNAL,
          channel: OrderChannel.COUNTER,
          delivery: null,
        },
        'FLOOR',
        true,
      ],
      [
        'entrega interna (telefone), fora da regra do dono',
        {
          origin: OrderOrigin.INTERNAL,
          channel: OrderChannel.DELIVERY,
          delivery: { status: DeliveryStatus.PENDING },
        },
        'FLOOR',
        true,
      ],
    ];

  it.each(casos)('%s', (_caso, order, veredito, passeConclui) => {
    expect(passReleaseVerdict(order)).toBe(veredito);
    expect(passMayConclude(veredito)).toBe(passeConclui);
  });
});
