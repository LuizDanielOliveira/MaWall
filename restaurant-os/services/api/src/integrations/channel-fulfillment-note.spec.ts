import { OrderChannel, OrderItemStatus, OrderStatus } from '@prisma/client';
import { buildChannelFulfillmentNote } from './integration-sync.service';
import type { MaterializationPlan } from './channel-order-materializer';

/**
 * Esta nota e o unico lugar onde endereco e condicao de pagamento aparecem
 * para quem opera: `Order` nao tem campo para eles e `DeliveryOrder` exige
 * coordenada, que o parceiro nem sempre manda. Errar aqui manda o entregador
 * cobrar de novo um pedido ja pago — ou sair sem saber o endereco.
 */
describe('buildChannelFulfillmentNote', () => {
  const REGION = {
    locale: 'pt-BR',
    currency: 'BRL',
    timeZone: 'America/Sao_Paulo',
  };

  const note = (value: MaterializationPlan) =>
    buildChannelFulfillmentNote(value, REGION);

  function plan(
    delivery: Partial<MaterializationPlan['delivery']> = {},
    overrides: Partial<MaterializationPlan> = {},
  ): MaterializationPlan {
    return {
      order: {
        channel: OrderChannel.DELIVERY,
        code: '7352',
        customerName: 'Cliente',
        customerPhone: null,
        status: OrderStatus.DRAFT,
        subtotalCents: 1_000,
        totalCents: 1_000,
      },
      items: [
        {
          productId: 'p1',
          quantity: 1,
          unitPriceCents: 1_000,
          status: OrderItemStatus.SENT,
          notes: null,
        },
      ],
      totalDivergenceCents: 0,
      awaitingAcceptance: true,
      orderObservations: null,
      delivery: {
        deliveredBy: null,
        addressLine: null,
        neighborhood: null,
        complement: null,
        latitude: null,
        longitude: null,
        feeCents: null,
        pendingCents: null,
        observations: null,
        reference: null,
        ...delivery,
      },
      ...overrides,
    };
  }

  it('abre pelo endereco, com complemento e bairro juntos', () => {
    const nota = note(
      plan({
        addressLine: 'Rua TESTE, 999',
        complement: 'Ap 12',
        neighborhood: 'Centro',
      }),
    );

    expect(nota?.split('\n')[0]).toBe(
      'Entrega: Rua TESTE, 999 (Ap 12 · Centro)',
    );
  });

  /**
   * A distincao que evita cobranca dupla. `pendingCents: 0` significa que o
   * marketplace ja recebeu do cliente.
   */
  it('ponto de referencia sai em linha propria, entre o endereco e a observacao', () => {
    const nota = note(
      plan({
        addressLine: 'Rua TESTE, 999',
        reference: 'Portao azul, ao lado da padaria',
        observations: 'Deixar na portaria',
      }),
    );
    expect(nota?.split('\n')).toEqual([
      'Entrega: Rua TESTE, 999',
      'Ref.: Portao azul, ao lado da padaria',
      'Obs.: Deixar na portaria',
    ]);
  });

  /**
   * A-01: a observacao do PEDIDO (extraInfo, para a loja) e outra linha, com
   * outro prefixo — o leitor separa as duas, e uma nunca engole a outra.
   */
  it('observacao do PEDIDO sai em linha propria, depois da observacao da entrega', () => {
    const nota = note(
      plan(
        { addressLine: 'Rua TESTE, 999', observations: 'Deixar na portaria' },
        { orderObservations: 'Sem talher\nCortar em 8' },
      ),
    );
    expect(nota?.split('\n')).toEqual([
      'Entrega: Rua TESTE, 999',
      'Obs.: Deixar na portaria',
      'Obs. do pedido: Sem talher',
      'Cortar em 8',
    ]);
  });

  it('observacao do PEDIDO sozinha ja e nota (pedido de retirada sem endereco)', () => {
    expect(note(plan({}, { orderObservations: 'Sem talher' }))).toBe(
      'Obs. do pedido: Sem talher',
    );
  });

  it('avisa explicitamente quando o pedido ja foi pago no aplicativo', () => {
    const nota = note(plan({ pendingCents: 0 }));

    expect(nota).toContain('NAO cobrar na entrega');
  });

  it('informa o valor a receber quando ainda ha saldo', () => {
    const nota = note(plan({ pendingCents: 2_700 }));

    expect(nota).toContain('A receber na entrega: R$ 27,00');
    expect(nota).not.toContain('NAO cobrar');
  });

  /**
   * `null` e "o parceiro nao informou", que e diferente de zero. Inventar
   * "pago" nesse caso mandaria o entregador embora sem cobrar.
   */
  it('nao afirma nada sobre pagamento quando o parceiro nao informou', () => {
    const nota = note(plan({ addressLine: 'Rua TESTE, 999' }));

    expect(nota).not.toContain('cobrar');
    expect(nota).not.toContain('A receber');
  });

  it('marca quando a logistica e do parceiro, nao da casa', () => {
    const nota = note(plan({ deliveredBy: 'IFOOD' }));

    expect(nota).toContain('entregador do iFood');
  });

  it('nao marca logistica de parceiro quando a entrega e propria', () => {
    const nota = note(plan({ deliveredBy: 'MERCHANT' }));

    expect(nota ?? '').not.toContain('entregador do iFood');
  });

  it('preserva a divergencia de total ja em reais', () => {
    const nota = note(
      plan(
        {},
        {
          totalDivergenceCents: 1_700,
        },
      ),
    );

    expect(nota).toContain('Divergencia de R$ 17,00');
  });

  it('devolve nada quando nao ha o que dizer', () => {
    expect(note(plan())).toBeNull();
  });

  it('usa a moeda e o locale da filial', () => {
    const nota = buildChannelFulfillmentNote(plan({ pendingCents: 2_700 }), {
      ...REGION,
      locale: 'en-US',
      currency: 'USD',
    });
    expect(nota).toContain('A receber na entrega: $27.00');
  });
});
