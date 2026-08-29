import {
  DeliveryStatus,
  OrderChannel,
  OrderStatus,
  PublicOrderTicketStatus,
} from '@prisma/client';
import {
  journeyStepOf,
  projectPublicTracking,
  publicPaymentStatus,
  publicRejectReason,
  type JourneyStep,
  type TrackingSnapshot,
} from './public-order-tracking';

/**
 * O que estes testes protegem: a tela do cliente conta a MESMA história que a
 * cozinha e a Central, e nada além dela atravessa a fronteira anônima.
 *
 * A asserção que mais paga é a de conjunto exato das chaves. Ela não olha
 * valor: olha o que existe. É a única forma de um `select` acrescentado por
 * conveniência — endereço, telefone do entregador, id do pedido — falhar no
 * commit em vez de estrear no link que circula em grupo de família.
 */

const ACEITE = new Date('2026-08-11T18:00:00.000Z');
const ENVIO = new Date('2026-08-11T17:55:00.000Z');
const SERVIDOR = new Date('2026-08-11T18:07:00.000Z');

type Overrides = {
  ticket?: Partial<TrackingSnapshot['ticket']>;
  order?: TrackingSnapshot['order'];
  delivery?: TrackingSnapshot['delivery'];
  prepMinutes?: TrackingSnapshot['prepMinutes'];
  charge?: TrackingSnapshot['charge'];
};

function snapshot(overrides: Overrides = {}): TrackingSnapshot {
  return {
    ticket: {
      status: PublicOrderTicketStatus.ACCEPTED,
      channel: OrderChannel.DELIVERY,
      totalCents: 5_080,
      createdAt: ENVIO,
      reviewedAt: ACEITE,
      rejectReason: null,
      ...overrides.ticket,
    },
    order:
      overrides.order === undefined
        ? { status: OrderStatus.SENT }
        : overrides.order,
    delivery: overrides.delivery ?? null,
    prepMinutes:
      overrides.prepMinutes === undefined
        ? { min: 20, max: 40 }
        : overrides.prepMinutes,
    charge: overrides.charge ?? null,
  };
}

describe('jornada publica do pedido', () => {
  describe('a allow-list da resposta', () => {
    it('devolve ONZE campos, sempre os mesmos, em qualquer estado', () => {
      // Conjunto EXATO e escrito à mão: comparar com uma constante do próprio
      // módulo deixaria o teste carimbar qualquer chave que alguém somasse aos
      // dois lugares no mesmo commit.
      const esperado = [
        'journeyStep',
        'fulfillment',
        'promisedWindow',
        'totalCents',
        'placedAt',
        'serverNow',
        'rejectReason',
        'paymentStatus',
        'awaitingPayment',
        'displayCode',
        // 29/08: a hora agendada passou a atravessar para o link sobreviver a
        // ser reaberto noutro aparelho. A lista CRESCEU — nenhuma prova antiga
        // saiu daqui, e e por isso que uma chave removida continua quebrando.
        'scheduledFor',
      ];

      const estados: TrackingSnapshot[] = [
        snapshot({
          ticket: { status: PublicOrderTicketStatus.PENDING_REVIEW },
          order: null,
        }),
        snapshot(),
        snapshot({ order: { status: OrderStatus.READY } }),
        snapshot({
          order: { status: OrderStatus.READY },
          delivery: {
            status: DeliveryStatus.DISPATCHED,
            promisedAt: null,
            promisedDeadlineAt: null,
          },
        }),
        snapshot({
          ticket: {
            status: PublicOrderTicketStatus.REJECTED,
            rejectReason: 'Sem estoque do item',
          },
          order: null,
        }),
      ];

      for (const estado of estados) {
        expect(Object.keys(projectPublicTracking(estado, SERVIDOR))).toEqual(
          esperado,
        );
      }
    });

    it('publica o numero do balcao so quando o pedido interno existe', () => {
      // Aceito com code: a tela ganha o "Pedido #2534" da Tela 03.
      const aceito = projectPublicTracking(
        snapshot({ order: { status: OrderStatus.SENT, code: '2534' } }),
        SERVIDOR,
      );
      expect(aceito.displayCode).toBe('2534');

      // Antes do aceite nao ha pedido interno — e a chave continua presente,
      // nula: chave que some conforme o caso vira `undefined` na tela.
      const pendente = projectPublicTracking(
        snapshot({
          ticket: { status: PublicOrderTicketStatus.PENDING_REVIEW },
          order: null,
        }),
        SERVIDOR,
      );
      expect(pendente.displayCode).toBeNull();

      // Retrato de construtor anterior a coluna (sem `code`): mesmo contrato.
      const semCode = projectPublicTracking(snapshot(), SERVIDOR);
      expect(semCode.displayCode).toBeNull();
    });

    it('publica a hora agendada para o link sobreviver a outro aparelho', () => {
      /*
       * A PROVA DE QUE O CAMPO E O DO BANCO, e nao um enfeite.
       *
       * Antes de 29/08 o agendamento vivia so na memoria de quem acabou de
       * enviar: reabrir o link no celular de outra pessoa mostrava um pedido
       * sem hora nenhuma. Aqui isso e medido pelos dois lados — o pedido
       * agendado devolve o instante em ISO, e o pedido de sempre devolve `null`
       * em vez de sumir com a chave.
       */
      const agendado = projectPublicTracking(
        snapshot({
          ticket: { scheduledFor: new Date('2026-08-29T23:30:00.000Z') },
        }),
        SERVIDOR,
      );
      expect(agendado.scheduledFor).toBe('2026-08-29T23:30:00.000Z');

      // Pedido para agora: a chave continua presente e nula. Chave que some
      // conforme o caso vira `undefined` na tela.
      const paraAgora = projectPublicTracking(
        snapshot({ ticket: { scheduledFor: null } }),
        SERVIDOR,
      );
      expect(paraAgora.scheduledFor).toBeNull();

      // Retrato de construtor anterior a coluna: ausente significa "para
      // agora", que e a verdade historica de todo pedido antes de D2.
      const retratoAntigo = projectPublicTracking(snapshot(), SERVIDOR);
      expect(retratoAntigo.scheduledFor).toBeNull();
    });

    it('diz "aguardando pagamento" so enquanto a loja nao recebeu o pedido', () => {
      const retido = projectPublicTracking(
        snapshot({
          ticket: {
            status: PublicOrderTicketStatus.PENDING_REVIEW,
            releasedToStoreAt: null,
          },
          order: null,
        }),
        SERVIDOR,
      );
      expect(retido.awaitingPayment).toBe(true);
      // O degrau continua sendo o do TICKET: ninguem revisou. Um valor novo
      // aqui derrubaria a vitrine de quem esta com a aba aberta.
      expect(retido.journeyStep).toBe('PENDING_REVIEW');

      const liberado = projectPublicTracking(
        snapshot({
          ticket: {
            status: PublicOrderTicketStatus.PENDING_REVIEW,
            releasedToStoreAt: ENVIO,
          },
          order: null,
        }),
        SERVIDOR,
      );
      expect(liberado.awaitingPayment).toBe(false);
    });

    it('retrato sem a coluna significa RECEBIDO, e nao "aguardando"', () => {
      // Construtor anterior a esta coluna: `releasedToStoreAt` ausente. Um
      // teste de veracidade (`!snapshot.ticket.releasedToStoreAt`) marcaria
      // todo pedido antigo como aguardando pagamento.
      const antigo = projectPublicTracking(
        snapshot({
          ticket: { status: PublicOrderTicketStatus.PENDING_REVIEW },
          order: null,
        }),
        SERVIDOR,
      );
      expect(antigo.awaitingPayment).toBe(false);
    });

    it('desfecho nunca pede pagamento — nem o que morreu retido', () => {
      for (const status of [
        PublicOrderTicketStatus.REJECTED,
        PublicOrderTicketStatus.EXPIRED,
        PublicOrderTicketStatus.CANCELLED_BY_CUSTOMER,
      ]) {
        const morto = projectPublicTracking(
          snapshot({
            ticket: { status, releasedToStoreAt: null },
            order: null,
          }),
          SERVIDOR,
        );
        expect(morto.awaitingPayment).toBe(false);
      }
    });

    it('expõe somente PICKUP/DELIVERY e ancora datas no servidor', () => {
      const delivery = projectPublicTracking(snapshot(), SERVIDOR);
      const pickup = projectPublicTracking(
        snapshot({ ticket: { channel: OrderChannel.TAKEAWAY } }),
        SERVIDOR,
      );

      expect(delivery.fulfillment).toBe('DELIVERY');
      expect(pickup.fulfillment).toBe('PICKUP');
      expect(delivery.placedAt).toBe(ENVIO.toISOString());
      expect(delivery.serverNow).toBe(SERVIDOR.toISOString());
    });
  });

  describe('os degraus', () => {
    const casos: Array<[string, TrackingSnapshot, JourneyStep]> = [
      [
        'enviado e ninguem olhou ainda',
        snapshot({
          ticket: { status: PublicOrderTicketStatus.PENDING_REVIEW },
          order: null,
        }),
        'PENDING_REVIEW',
      ],
      [
        'aceito, comanda aberta e a praca ainda nao pegou',
        snapshot({ order: { status: OrderStatus.SENT } }),
        'ACEITO',
      ],
      [
        'a praca pegou o item',
        snapshot({ order: { status: OrderStatus.IN_PREPARATION } }),
        'EM_PREPARO',
      ],
      [
        'parte pronta ainda e preparo: o cliente come o pedido inteiro',
        snapshot({ order: { status: OrderStatus.PARTIALLY_READY } }),
        'EM_PREPARO',
      ],
      [
        'pronto numa ENTREGA: pronto para sair, nao para retirar',
        snapshot({ order: { status: OrderStatus.READY } }),
        'PRONTO',
      ],
      [
        'pronto numa RETIRADA: a palavra muda porque quem busca e o cliente',
        snapshot({
          ticket: { channel: OrderChannel.TAKEAWAY },
          order: { status: OrderStatus.READY },
        }),
        'PRONTO_PARA_RETIRAR',
      ],
      [
        'despachado vence a cozinha: a comida saiu da loja',
        snapshot({
          order: { status: OrderStatus.READY },
          delivery: {
            status: DeliveryStatus.DISPATCHED,
            promisedAt: null,
            promisedDeadlineAt: null,
          },
        }),
        'SAIU_PARA_ENTREGA',
      ],
      [
        'corrida baixada',
        snapshot({
          order: { status: OrderStatus.READY },
          delivery: {
            status: DeliveryStatus.DELIVERED,
            promisedAt: null,
            promisedDeadlineAt: null,
          },
        }),
        'ENTREGUE',
      ],
      [
        // O flagrante de producao (28/08): a praca concluiu, o PDV baixou o
        // passe (Order DELIVERED) e a corrida AINDA nao saiu — para quem
        // espera em casa a comida esta no balcao. O teto da cozinha e PRONTO;
        // "Entregue" e da Central, nunca do passe.
        'passe baixado com corrida viva NAO e entregue: e pronto',
        snapshot({
          order: { status: OrderStatus.DELIVERED },
          delivery: {
            status: DeliveryStatus.PENDING,
            promisedAt: null,
            promisedDeadlineAt: null,
          },
        }),
        'PRONTO',
      ],
      [
        'retirada concluida no balcao, sem corrida nenhuma',
        snapshot({
          ticket: { channel: OrderChannel.TAKEAWAY },
          order: { status: OrderStatus.DELIVERED },
        }),
        'ENTREGUE',
      ],
      [
        'recusado',
        snapshot({
          ticket: { status: PublicOrderTicketStatus.REJECTED },
          order: null,
        }),
        'RECUSADO',
      ],
      [
        'expirado nao e recusado: ninguem decidiu nada',
        snapshot({
          ticket: { status: PublicOrderTicketStatus.EXPIRED },
          order: null,
        }),
        'EXPIRADO',
      ],
      [
        'cancelado depois do aceite',
        snapshot({ order: { status: OrderStatus.CANCELLED } }),
        'CANCELADO',
      ],
    ];

    for (const [nome, entrada, esperado] of casos) {
      it(nome, () => {
        expect(journeyStepOf(entrada)).toBe(esperado);
      });
    }

    it('entrega ACEITA sem corrida continua andando pela cozinha', () => {
      // O furo A1 do plano: ticket de entrega sem coordenada vira comida e NÃO
      // vira corrida. A jornada não pode travar em "aceito" esperando uma linha
      // que ninguém vai criar — o cliente ficaria olhando um degrau morto.
      expect(
        journeyStepOf(
          snapshot({
            order: { status: OrderStatus.IN_PREPARATION },
            delivery: null,
          }),
        ),
      ).toBe('EM_PREPARO');
    });

    it('corrida CANCELADA nao cancela o pedido do cliente', () => {
      // Cancelar a corrida é gesto da Central (redespachar, trocar entregador).
      // Quem decide o desfecho de quem pediu é o pedido interno.
      expect(
        journeyStepOf(
          snapshot({
            order: { status: OrderStatus.IN_PREPARATION },
            delivery: {
              status: DeliveryStatus.CANCELLED,
              promisedAt: null,
              promisedDeadlineAt: null,
            },
          }),
        ),
      ).toBe('EM_PREPARO');
    });
  });

  describe('a janela prometida', () => {
    it('sai da faixa de preparo ancorada no ACEITE, e nao no relogio de quem olha', () => {
      const view = projectPublicTracking(snapshot());
      expect(view.promisedWindow).toEqual({
        from: '2026-08-11T18:20:00.000Z',
        to: '2026-08-11T18:40:00.000Z',
      });
    });

    it('a promessa CONGELADA da corrida vence a faixa de preparo', () => {
      // Quando §A3/F5 passar a escrever `promisedDeadlineAt`, o número que a
      // loja assumiu no aceite é o que o cliente lê — e é o mesmo que a
      // pontualidade mede. Sem esta linha, tela e relatório divergiriam.
      const view = projectPublicTracking(
        snapshot({
          delivery: {
            status: DeliveryStatus.PENDING,
            promisedAt: ACEITE,
            promisedDeadlineAt: new Date('2026-08-11T19:05:00.000Z'),
          },
        }),
      );
      expect(view.promisedWindow?.to).toBe('2026-08-11T19:05:00.000Z');
    });

    it('nao promete nada antes de a loja aceitar', () => {
      const view = projectPublicTracking(
        snapshot({
          ticket: { status: PublicOrderTicketStatus.PENDING_REVIEW },
          order: null,
        }),
      );
      expect(view.promisedWindow).toBeNull();
    });

    it('nao promete nada em pedido recusado', () => {
      const view = projectPublicTracking(
        snapshot({
          ticket: { status: PublicOrderTicketStatus.REJECTED },
          order: null,
        }),
      );
      expect(view.promisedWindow).toBeNull();
    });

    it('sem faixa de preparo e sem promessa congelada, nao inventa janela', () => {
      const view = projectPublicTracking(snapshot({ prepMinutes: null }));
      expect(view.promisedWindow).toBeNull();
    });
  });

  describe('o pagamento online', () => {
    it('pedido sem cobranca nao inventa estado de pagamento', () => {
      // O caso comum: paga na entrega. Um 'PENDING' aqui faria a tela cobrar
      // um Pix que ninguem emitiu.
      expect(projectPublicTracking(snapshot()).paymentStatus).toBeNull();
    });

    it('conciliado com o caixa continua sendo PAGO para quem pediu', () => {
      expect(publicPaymentStatus({ status: 'SETTLED', paidAt: ACEITE })).toBe(
        'PAID',
      );
      expect(publicPaymentStatus({ status: 'PAID', paidAt: ACEITE })).toBe(
        'PAID',
      );
    });

    it('cancelada DEPOIS de paga e estorno; antes, e codigo morto', () => {
      // A distincao decide o telefonema: quem pagou precisa saber que o
      // dinheiro esta voltando, e quem nao pagou so precisa saber que aquele
      // Pix nao serve mais.
      expect(publicPaymentStatus({ status: 'CANCELLED', paidAt: ACEITE })).toBe(
        'REFUNDED',
      );
      expect(publicPaymentStatus({ status: 'CANCELLED', paidAt: null })).toBe(
        'EXPIRED',
      );
    });

    it('vencida e falha caem no mesmo balde, porque a acao e a mesma', () => {
      expect(publicPaymentStatus({ status: 'EXPIRED', paidAt: null })).toBe(
        'EXPIRED',
      );
      expect(publicPaymentStatus({ status: 'FAILED', paidAt: null })).toBe(
        'EXPIRED',
      );
    });
  });

  describe('o motivo da recusa', () => {
    it('chega a quem foi recusado', () => {
      const view = projectPublicTracking(
        snapshot({
          ticket: {
            status: PublicOrderTicketStatus.REJECTED,
            rejectReason: 'Acabou o ingrediente principal',
          },
          order: null,
        }),
      );
      expect(view.rejectReason).toBe('Acabou o ingrediente principal');
    });

    it('sai sem marcacao: nenhum consumidor recebe HTML', () => {
      expect(publicRejectReason('Sem <b>estoque</b> hoje')).toBe(
        'Sem estoque hoje',
      );
      // Tag sem fechamento é o caso que um regex de tag inteira deixaria passar.
      expect(publicRejectReason('<script>alert(1)')).toBe('alert(1)');
      expect(publicRejectReason('a > b')).toBe('a b');
    });

    it('motivo so vazio depois da limpeza vira null, e nao string vazia', () => {
      expect(publicRejectReason('<b></b>')).toBeNull();
      expect(publicRejectReason(null)).toBeNull();
    });

    it('respeita o teto de 280 do gravador', () => {
      const enorme = 'x'.repeat(400);
      expect(publicRejectReason(enorme)).toHaveLength(280);
    });

    it('pedido aceito nunca carrega motivo de recusa', () => {
      // Recusar e aceitar o mesmo ticket é impossível pelo CAS, mas um motivo
      // remanescente projetado sob "aceito" mandaria o cliente ligar para a
      // loja perguntando por que o pedido dele foi negado.
      const view = projectPublicTracking(
        snapshot({
          ticket: { rejectReason: 'sobra de uma recusa' },
        }),
      );
      expect(view.rejectReason).toBeNull();
    });
  });
});
