import {
  DeliveryStatus,
  OrderChannel,
  OrderStatus,
  PublicOrderTicketStatus,
  RefundIntentStatus,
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
  refundIntent?: TrackingSnapshot['refundIntent'];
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
    refundIntent: overrides.refundIntent ?? null,
  };
}

describe('jornada publica do pedido', () => {
  describe('a allow-list da resposta', () => {
    it('devolve TREZE campos, sempre os mesmos, em qualquer estado', () => {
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
        // 01/09: o copia-e-cola do Pix, para o pedido poder ser pago de outro
        // aparelho ou depois de um F5. Ele virou obrigatorio no mesmo dia em
        // que a retencao do metodo online passou a ser invariante: sem ele, um
        // pedido que perdeu a aba nao tem como ser pago e morre na expiracao.
        'paymentAction',
        'displayCode',
        // 29/08: a hora agendada passou a atravessar para o link sobreviver a
        // ser reaberto noutro aparelho. A lista CRESCEU — nenhuma prova antiga
        // saiu daqui, e e por isso que uma chave removida continua quebrando.
        'scheduledFor',
        // 19/09: o codigo da porta. Ele e o primeiro campo desta lista que so
        // tem valor numa JANELA — entre a saida e a baixa — e por isso a
        // presenca da CHAVE importa ainda mais: uma chave que aparecesse so
        // durante a entrega seria `undefined` na tela em todos os outros
        // estados, e um `undefined` nao se distingue de "a API e velha".
        'deliveryCode',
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

    /**
     * O CODIGO DA PORTA — a janela, e os tres jeitos de ela vazar.
     *
     * O campo so tem valor entre a SAIDA e a BAIXA. Antes disso ninguem esta
     * na porta e o numero ficaria horas legivel no print que circula em grupo
     * de familia; depois disso ele ja foi gasto, e um codigo gasto na tela
     * ensina o cliente a ditar um numero que o servidor recusa — na porta, com
     * o entregador esperando.
     */
    describe('o codigo da porta', () => {
      const comCodigo = (
        status: DeliveryStatus,
        extra: Partial<NonNullable<TrackingSnapshot['delivery']>> = {},
      ) =>
        snapshot({
          order: { status: OrderStatus.READY },
          delivery: {
            status,
            promisedAt: null,
            promisedDeadlineAt: null,
            deliveryCode: '482915',
            ...extra,
          },
        });

      it('so aparece com o pedido NA RUA', () => {
        expect(
          projectPublicTracking(comCodigo(DeliveryStatus.DISPATCHED), SERVIDOR)
            .deliveryCode,
        ).toBe('482915');

        /*
         * OS DOIS LADOS DA JANELA, e os dois sao o mesmo defeito por metade.
         * `ASSIGNED` e a corrida montada e ainda parada na loja: o codigo ja
         * existe no banco desde o despacho, e publica-lo aqui o exporia antes
         * de ele servir para alguma coisa. `DELIVERED` e depois do fim.
         */
        expect(
          projectPublicTracking(comCodigo(DeliveryStatus.ASSIGNED), SERVIDOR)
            .deliveryCode,
        ).toBeNull();
        expect(
          projectPublicTracking(comCodigo(DeliveryStatus.DELIVERED), SERVIDOR)
            .deliveryCode,
        ).toBeNull();
      });

      it('some assim que e GASTO, pelas duas portas que o gastam', () => {
        // Conferido pelo motoboy.
        expect(
          projectPublicTracking(
            comCodigo(DeliveryStatus.DISPATCHED, {
              deliveryCodeVerifiedAt: SERVIDOR,
            }),
            SERVIDOR,
          ).deliveryCode,
        ).toBeNull();

        // Liberado pela loja, sem o motoboy ter acertado nada. E o caso que
        // uma leitura so de `deliveryCodeVerifiedAt` deixaria passar: a
        // entrega segue DISPATCHED, o codigo nunca foi conferido, e mesmo
        // assim ele ja nao vale.
        expect(
          projectPublicTracking(
            comCodigo(DeliveryStatus.DISPATCHED, {
              deliveryCodeWaivedAt: SERVIDOR,
            }),
            SERVIDOR,
          ).deliveryCode,
        ).toBeNull();
      });

      it('e nulo na entrega que nao exige codigo, e na retirada', () => {
        // A esmagadora maioria: saiu para entrega, sem codigo nenhum.
        expect(
          projectPublicTracking(
            snapshot({
              order: { status: OrderStatus.READY },
              delivery: {
                status: DeliveryStatus.DISPATCHED,
                promisedAt: null,
                promisedDeadlineAt: null,
              },
            }),
            SERVIDOR,
          ).deliveryCode,
        ).toBeNull();

        // Retirada nao tem corrida nenhuma — e a chave continua presente.
        const retirada = projectPublicTracking(
          snapshot({
            ticket: { channel: OrderChannel.TAKEAWAY },
            order: { status: OrderStatus.READY },
          }),
          SERVIDOR,
        );
        expect(retirada.deliveryCode).toBeNull();
        expect(retirada).toHaveProperty('deliveryCode');
      });

      it('o retrato ANTIGO, sem as colunas, nao inventa codigo nenhum', () => {
        /*
         * Toda entrega criada antes desta frente nasceu sem as tres colunas, e
         * os construtores de retrato que existiam antes delas nao as carregam.
         * Ausente tem de significar "esta entrega nao tem codigo" — se
         * significasse qualquer outra coisa, a tela de todo pedido historico
         * passaria a mostrar um bloco de codigo vazio.
         */
        const antigo = projectPublicTracking(
          snapshot({
            order: { status: OrderStatus.READY },
            delivery: {
              status: DeliveryStatus.DISPATCHED,
              promisedAt: null,
              promisedDeadlineAt: null,
            },
          }),
          SERVIDOR,
        );
        expect(antigo.deliveryCode).toBeNull();
      });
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

    const unpaidCharge: NonNullable<TrackingSnapshot['charge']> = {
      status: 'PENDING',
      paidAt: null,
      qrText: null,
      qrImageUrl: null,
      expiresAt: null,
    };

    it.each([
      RefundIntentStatus.PENDING,
      RefundIntentStatus.PROCESSING,
      RefundIntentStatus.RETRYING,
      RefundIntentStatus.DEAD_LETTER,
    ])(
      'cancelamento preventivo %s sem pagamento nao afirma estorno nem encerra a verificacao',
      (status) => {
        const view = projectPublicTracking(
          snapshot({
            ticket: {
              status: PublicOrderTicketStatus.CANCELLED_BY_CUSTOMER,
              releasedToStoreAt: null,
            },
            order: null,
            charge: unpaidCharge,
            refundIntent: { status, outcome: null },
          }),
        );
        expect(view.journeyStep).toBe('CANCELADO');
        expect(view.paymentStatus).toBe('PENDING');
        expect(view.awaitingPayment).toBe(false);
        expect(view.paymentAction).toBeNull();
      },
    );

    it.each(['FAILED', 'EXPIRED', 'CANCELLED'] as const)(
      'intent preventivo nao prova captura na cobranca %s',
      (status) => {
        expect(
          publicPaymentStatus(
            { ...unpaidCharge, status },
            { status: 'PENDING', outcome: null },
          ),
        ).toBe('PENDING');
      },
    );

    it.each(['PAID', 'SETTLED'] as const)(
      'status financeiro %s prova captura mesmo sem paidAt legado',
      (status) => {
        expect(
          publicPaymentStatus(
            { ...unpaidCharge, status },
            { status: 'RETRYING', outcome: null },
          ),
        ).toBe('REFUND_PENDING');
      },
    );

    it('paidAt preserva a evidencia financeira mesmo quando o status atual e FAILED', () => {
      expect(
        publicPaymentStatus(
          { ...unpaidCharge, status: 'FAILED', paidAt: ACEITE },
          { status: 'PENDING', outcome: null },
        ),
      ).toBe('REFUND_PENDING');
    });

    it('pagamento tardio so anuncia estorno depois da captura e so conclui com comprovacao do journal', () => {
      const pendingIntent = {
        status: RefundIntentStatus.PENDING,
        outcome: null,
      };
      expect(publicPaymentStatus(unpaidCharge, pendingIntent)).toBe('PENDING');
      expect(
        publicPaymentStatus(
          { ...unpaidCharge, status: 'PAID', paidAt: ACEITE },
          pendingIntent,
        ),
      ).toBe('REFUND_PENDING');
      // O worker pode confirmar devolucao antes de a captura ter preenchido paidAt.
      expect(
        publicPaymentStatus(
          { ...unpaidCharge, status: 'CANCELLED' },
          {
            status: 'SUCCEEDED',
            outcome: 'REFUNDED',
          },
        ),
      ).toBe('REFUNDED');
    });

    it('NOT_CAPTURED confirmado encerra sem afirmar devolucao; sucesso sem outcome permanece incerto', () => {
      expect(
        publicPaymentStatus(unpaidCharge, {
          status: 'SUCCEEDED',
          outcome: 'NOT_CAPTURED',
        }),
      ).toBe('EXPIRED');
      expect(
        publicPaymentStatus(unpaidCharge, {
          status: 'SUCCEEDED',
          outcome: null,
        }),
      ).toBe('PENDING');
      expect(
        publicPaymentStatus(
          { ...unpaidCharge, status: 'PAID', paidAt: ACEITE },
          {
            status: 'SUCCEEDED',
            outcome: null,
          },
        ),
      ).toBe('REFUND_PENDING');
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

/**
 * O QR SOBREVIVE AO F5, A OUTRA ABA E A OUTRO APARELHO.
 *
 * O DEFEITO. O copia-e-cola so existia na resposta do POST, ou seja, na memoria
 * da aba que enviou o pedido. Quem fechasse a aba, trocasse de aparelho ou
 * recarregasse via "aguardando pagamento" e NAO TINHA COMO PAGAR: o pedido
 * ficava horas numa tela dizendo que faltava o pagamento, sem nada para pagar,
 * e morria na expiracao.
 *
 * POR QUE ISSO VIROU CRITICO EM 01/09/2026. Enquanto a retencao era opcional,
 * uma filial sem `paymentFirst` mandava o pedido para a cozinha de qualquer
 * jeito e o QR era so conveniencia. Com a retencao virando invariante do
 * metodo online, nenhum pedido de Pix chega a loja sem pagar — entao um QR
 * irrecuperavel deixou de ser um incomodo e virou venda perdida por construcao.
 *
 * As quatro recusas abaixo importam tanto quanto a entrega: um QR mostrado na
 * hora errada convida a pagar duas vezes, ou a pagar por comida que ninguem vai
 * fazer.
 */
describe('a retomada do pagamento pelo link', () => {
  const PENDENTE = {
    status: 'PENDING' as const,
    paidAt: null,
    qrText: '00020126-copia-e-cola',
    qrImageUrl: 'https://provedor.example/qr.png',
    expiresAt: new Date('2026-08-11T19:00:00.000Z'),
  };
  /** Retido: `PENDING_REVIEW` e sem `releasedToStoreAt`. */
  const RETIDO = {
    status: PublicOrderTicketStatus.PENDING_REVIEW,
    releasedToStoreAt: null,
  };

  it('devolve o copia-e-cola de quem ainda precisa pagar', () => {
    const view = projectPublicTracking(
      snapshot({ ticket: RETIDO, order: null, charge: PENDENTE }),
      SERVIDOR,
    );

    expect(view.awaitingPayment).toBe(true);
    expect(view.paymentAction).toEqual({
      qrCodeText: '00020126-copia-e-cola',
      qrCodeImageUrl: 'https://provedor.example/qr.png',
      expiresAt: '2026-08-11T19:00:00.000Z',
    });
  });

  it('nao repete o QR de uma cobranca ja paga', () => {
    // Repetir o QR sobre dinheiro que ja entrou convida ao pagamento em
    // duplicidade — e o estorno de um Pix pago por engano e trabalho manual da
    // loja, nao um clique.
    const view = projectPublicTracking(
      snapshot({
        ticket: RETIDO,
        order: null,
        charge: { ...PENDENTE, status: 'PAID', paidAt: SERVIDOR },
      }),
      SERVIDOR,
    );

    expect(view.paymentAction).toBeNull();
  });

  it('nao devolve QR vencido', () => {
    // O QR morre ANTES do ticket, de proposito: um pagamento que chega quando o
    // pedido ja expirou transforma o estorno em obrigacao.
    const view = projectPublicTracking(
      snapshot({
        ticket: RETIDO,
        order: null,
        charge: {
          ...PENDENTE,
          expiresAt: new Date(SERVIDOR.getTime() - 1_000),
        },
      }),
      SERVIDOR,
    );

    expect(view.paymentAction).toBeNull();
  });

  it('nao devolve QR de pedido que a loja ja recebeu', () => {
    // Liberado significa que a liquidacao entrou. Mostrar QR aqui mandaria
    // alguem pagar de novo por um pedido que ja esta sendo feito.
    const view = projectPublicTracking(
      snapshot({
        ticket: {
          status: PublicOrderTicketStatus.PENDING_REVIEW,
          releasedToStoreAt: ACEITE,
        },
        order: null,
        charge: PENDENTE,
      }),
      SERVIDOR,
    );

    expect(view.awaitingPayment).toBe(false);
    expect(view.paymentAction).toBeNull();
  });

  it('nao devolve QR de pedido recusado', () => {
    // Recusado, expirado ou cancelado nao esta esperando pagamento nenhum,
    // ainda que a cobranca tenha ficado para tras.
    const view = projectPublicTracking(
      snapshot({
        ticket: {
          status: PublicOrderTicketStatus.REJECTED,
          releasedToStoreAt: null,
          rejectReason: 'ITEM_UNAVAILABLE',
        },
        order: null,
        charge: PENDENTE,
      }),
      SERVIDOR,
    );

    expect(view.paymentAction).toBeNull();
  });

  it('a fase 2 ainda nao emitiu: o campo e nulo, e nao um bloco vazio', () => {
    // Chave que some conforme o caso e o que faz a tela do cliente virar
    // `undefined`; um bloco com QR vazio sugeriria que algo carregou e falhou.
    const view = projectPublicTracking(
      snapshot({
        ticket: RETIDO,
        order: null,
        charge: { ...PENDENTE, qrText: null, qrImageUrl: null },
      }),
      SERVIDOR,
    );

    expect(view.awaitingPayment).toBe(true);
    expect(view.paymentAction).toBeNull();
  });

  it('pedido que paga na porta nao ganha bloco de pagamento', () => {
    const view = projectPublicTracking(
      snapshot({ ticket: RETIDO, order: null, charge: null }),
      SERVIDOR,
    );

    expect(view.paymentAction).toBeNull();
  });
});
