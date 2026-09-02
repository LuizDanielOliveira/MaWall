import { PublicOrderTicketStatus } from '@prisma/client';
import { PublicOrderInboxService } from './public-order-inbox.service';
import { PublicOrderReleaseHub } from '../payments/public-order-release.port';

/**
 * A OUTRA METADE DA RETENCAO: o pedido pago CHEGA na loja.
 *
 * `PublicOrderService.create` deixa o ticket retido (`releasedToStoreAt` nulo)
 * quando a filial exige pagamento antes — provado em
 * `public-order-agendado-e-prepagamento.spec.ts`. Este arquivo mede o outro
 * lado: o unico caminho pelo qual esse ticket sai da retencao.
 *
 * POR QUE ISSO PRECISA DE PROVA PROPRIA. Uma retencao sem liberacao e pior do
 * que nenhuma retencao: o cliente paga e a comida nunca comeca. E a liberacao
 * mora atras de uma ligacao tardia entre dois modulos (o hub em
 * `payments/public-order-release.port.ts`), que e exatamente o tipo de fio que
 * ninguem percebe ter arrebentado ate alguem reclamar por telefone.
 */

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const TICKET = 'ticket-1';

type Linha = {
  id: string;
  tenantId: string;
  branchId: string;
  status: PublicOrderTicketStatus;
  releasedToStoreAt: Date | null;
  releaseEffectsPendingAt: Date | null;
  scheduledFor: Date | null;
  expiresAt: Date;
  totalCents: number;
};

function harness(overrides: Partial<Linha> = {}) {
  const linha: Linha = {
    id: TICKET,
    tenantId: TENANT,
    branchId: BRANCH,
    status: PublicOrderTicketStatus.PENDING_REVIEW,
    releasedToStoreAt: null,
    releaseEffectsPendingAt: null,
    scheduledFor: null,
    expiresAt: new Date(Date.now() + 6 * 3_600_000),
    totalCents: 3_000,
    ...overrides,
  };

  const updateMany = jest.fn(
    ({
      where,
      data,
    }: {
      where: Record<string, unknown>;
      data: {
        releasedToStoreAt?: Date;
        releaseEffectsPendingAt?: Date | null;
      };
    }) => {
      const mesmaLinha =
        where.tenantId === linha.tenantId &&
        where.branchId === linha.branchId &&
        where.id === linha.id;
      if (!mesmaLinha) return Promise.resolve({ count: 0 });

      // O CAS DA LIBERACAO: `{ releasedToStoreAt: null }` no `where` e o que
      // impede a segunda notificacao da mesma cobranca de liberar de novo. Os
      // dois instantes entram no MESMO statement.
      if (where.releasedToStoreAt === null) {
        const casa =
          where.status === linha.status && linha.releasedToStoreAt === null;
        if (!casa) return Promise.resolve({ count: 0 });
        linha.releasedToStoreAt = data.releasedToStoreAt ?? null;
        linha.releaseEffectsPendingAt = data.releaseEffectsPendingAt ?? null;
        return Promise.resolve({ count: 1 });
      }

      // A CONCLUSAO DO EFEITO: limpa o marcador, e so se ele existia.
      if (data.releaseEffectsPendingAt === null) {
        if (linha.releaseEffectsPendingAt === null) {
          return Promise.resolve({ count: 0 });
        }
        linha.releaseEffectsPendingAt = null;
        return Promise.resolve({ count: 1 });
      }
      return Promise.resolve({ count: 0 });
    },
  );
  const publicOrderTicket = {
    updateMany,
    findFirst: jest.fn(() => Promise.resolve({ ...linha })),
  };
  const prisma = {
    publicOrderTicket,
    // A "transacao" do duble e a propria linha: o que se mede aqui e a ORDEM
    // (CAS e auditoria juntos; efeito depois), nao o isolamento — esse e
    // provado contra Postgres em `liberacao-nao-se-perde.integration.spec.ts`.
    $transaction: <T>(
      operation: (tx: { publicOrderTicket: typeof publicOrderTicket }) => T,
    ) => operation({ publicOrderTicket }),
  };

  const emitToBranch = jest.fn();
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  };

  const service = new PublicOrderInboxService(
    prisma as never,
    {} as never,
    { emitToBranch } as never,
    audit as never,
    {} as never,
    {} as never,
    {} as never,
  );

  // O aceite automatico tem contrato proprio (teto por hora, releitura de
  // preco, materializacao). Aqui interessa APENAS se ele foi acionado.
  const aceitarAutomaticamente = jest
    .spyOn(service, 'aceitarAutomaticamente')
    .mockResolvedValue(true);

  return {
    service,
    linha,
    emitToBranch,
    audit,
    aceitarAutomaticamente,
    updateMany,
  };
}

describe('a liquidacao entrega o pedido a loja', () => {
  it('libera, avisa a fila e aciona o aceite automatico', async () => {
    const { service, linha, emitToBranch, aceitarAutomaticamente, audit } =
      harness();

    await service.releaseAfterPayment({
      tenantId: TENANT,
      branchId: BRANCH,
      ticketId: TICKET,
    });

    expect(linha.releasedToStoreAt).toBeInstanceOf(Date);
    // A auditoria commita COM a liberacao (`createWithin`, dentro da
    // transacao), e o marcador de efeito pendente e limpo so no fim.
    expect(audit.createWithin).toHaveBeenCalledTimes(1);
    expect(audit.create).not.toHaveBeenCalled();
    expect(linha.releaseEffectsPendingAt).toBeNull();
    /*
     * O MESMO evento de sempre, e nao um novo. Para a loja este e o instante em
     * que o pedido chegou — nao interessa que ele estava gravado ha dois
     * minutos esperando um Pix. Um evento proprio obrigaria toda tela, som e
     * contador a aprender um segundo nome para a mesma coisa.
     */
    expect(emitToBranch).toHaveBeenCalledWith(
      TENANT,
      BRANCH,
      'public_order.received',
      { ticketId: TICKET, totalCents: 3_000 },
    );
    expect(aceitarAutomaticamente).toHaveBeenCalledWith(TENANT, BRANCH, TICKET);
  });

  it('a segunda notificacao da mesma cobranca nao acende a fila de novo', async () => {
    /*
     * A mesma liquidacao chega por webhook E por varredura. Sem o CAS o
     * operador receberia dois avisos do mesmo pedido — e duas vezes assim ele
     * para de olhar o aviso.
     */
    const { service, emitToBranch, aceitarAutomaticamente } = harness();
    const entrada = {
      tenantId: TENANT,
      branchId: BRANCH,
      ticketId: TICKET,
    };

    await service.releaseAfterPayment(entrada);
    await service.releaseAfterPayment(entrada);

    expect(emitToBranch).toHaveBeenCalledTimes(1);
    expect(aceitarAutomaticamente).toHaveBeenCalledTimes(1);
  });

  it.each([
    PublicOrderTicketStatus.EXPIRED,
    PublicOrderTicketStatus.REJECTED,
    PublicOrderTicketStatus.CANCELLED_BY_CUSTOMER,
    PublicOrderTicketStatus.ACCEPTED,
  ])('dinheiro atrasado nao ressuscita ticket %s', async (status) => {
    /*
     * O pagamento que chega depois do desfecho e CONCILIACAO, e nao comida:
     * `esperandoDecisaoHumana`, no servico de cobrancas, ja o separa. Voltar o
     * ticket para a fila aqui poria na mesa do operador um pedido que o cliente
     * cancelou, ou que expirou ontem.
     *
     * Isto tambem e o motivo de a varredura de expiracao nao precisar saber que
     * a retencao existe: ela move o status, e mover o status fecha esta porta.
     */
    const { service, linha, emitToBranch, aceitarAutomaticamente } = harness({
      status,
    });

    await service.releaseAfterPayment({
      tenantId: TENANT,
      branchId: BRANCH,
      ticketId: TICKET,
    });

    expect(linha.releasedToStoreAt).toBeNull();
    expect(emitToBranch).not.toHaveBeenCalled();
    expect(aceitarAutomaticamente).not.toHaveBeenCalled();
  });

  it('o agendado fica fora do aceite automatico, e ainda assim entra na fila', async () => {
    // Aceitar agora um pedido para sabado abriria comanda e baixaria estoque
    // hoje — a mesma regra do outro caminho. Mas ele PRECISA aparecer na aba de
    // agendados, senao pagar teria escondido o pedido para sempre.
    const { service, linha, emitToBranch, aceitarAutomaticamente } = harness({
      scheduledFor: new Date('2026-08-17T21:15:00.000Z'),
    });

    await service.releaseAfterPayment({
      tenantId: TENANT,
      branchId: BRANCH,
      ticketId: TICKET,
    });

    expect(linha.releasedToStoreAt).toBeInstanceOf(Date);
    expect(emitToBranch).toHaveBeenCalledTimes(1);
    expect(aceitarAutomaticamente).not.toHaveBeenCalled();
  });
});

describe('a falha entre o commit e o efeito nao e um fim de linha', () => {
  /*
   * O DEFEITO (auditoria de 01/09/2026, CACE-DL-02): o CAS commitava sozinho e
   * o aviso vinha depois. Um crash entre os dois era definitivo — a proxima
   * chamada perdia o CAS e saia em silencio, e nenhuma varredura olhava para
   * um ticket ja liberado. A prova contra Postgres esta em
   * `liberacao-nao-se-perde.integration.spec.ts`; aqui e a forma do contrato.
   */
  const entrada = { tenantId: TENANT, branchId: BRANCH, ticketId: TICKET };

  it('a falha do aviso depois do commit deixa a liberacao gravada e o efeito pendente', async () => {
    const { service, linha, emitToBranch, audit, aceitarAutomaticamente } =
      harness();
    emitToBranch.mockImplementationOnce(() => {
      throw new Error('socket fora do ar');
    });

    await expect(service.releaseAfterPayment(entrada)).rejects.toThrow(
      'socket fora do ar',
    );

    // A liberacao e a auditoria ficaram; o marcador diz que o efeito nao.
    expect(linha.releasedToStoreAt).toBeInstanceOf(Date);
    expect(linha.releaseEffectsPendingAt).toBeInstanceOf(Date);
    expect(audit.createWithin).toHaveBeenCalledTimes(1);
    expect(aceitarAutomaticamente).not.toHaveBeenCalled();
  });

  it('dentro da carencia, a chamada seguinte nao duplica o aviso', async () => {
    // O vencedor pode estar entregando neste exato instante noutro processo:
    // reentregar agora seria o "dois avisos do mesmo pedido" que o CAS existe
    // para evitar.
    const { service, emitToBranch, aceitarAutomaticamente } = harness({
      releasedToStoreAt: new Date(),
      releaseEffectsPendingAt: new Date(),
    });

    await service.releaseAfterPayment(entrada);

    expect(emitToBranch).not.toHaveBeenCalled();
    expect(aceitarAutomaticamente).not.toHaveBeenCalled();
  });

  it('passada a carencia, a chamada seguinte entrega o aviso e o aceite que faltaram', async () => {
    const { service, linha, emitToBranch, aceitarAutomaticamente, audit } =
      harness({
        releasedToStoreAt: new Date(Date.now() - 120_000),
        releaseEffectsPendingAt: new Date(Date.now() - 120_000),
      });

    // E o webhook reentregue pelo provedor, ou a varredura: a mesma chamada,
    // que perde o CAS e, por isso mesmo, olha o marcador.
    await service.releaseAfterPayment(entrada);

    expect(emitToBranch).toHaveBeenCalledWith(
      TENANT,
      BRANCH,
      'public_order.received',
      { ticketId: TICKET, totalCents: 3_000 },
    );
    expect(aceitarAutomaticamente).toHaveBeenCalledWith(TENANT, BRANCH, TICKET);
    expect(linha.releaseEffectsPendingAt).toBeNull();
    // Reentregar efeito nao e liberar de novo: a auditoria da liberacao ja
    // tinha commitado na primeira vez.
    expect(audit.createWithin).not.toHaveBeenCalled();
  });

  it('marcador pendente num ticket ja decidido e limpo sem aviso', async () => {
    // O operador aceitou a mao durante a janela do crash. "PEDIDO NOVO" de um
    // pedido que ja esta na cozinha e pedido dobrado.
    const { service, linha, emitToBranch, aceitarAutomaticamente } = harness({
      status: PublicOrderTicketStatus.ACCEPTED,
      releasedToStoreAt: new Date(Date.now() - 120_000),
      releaseEffectsPendingAt: new Date(Date.now() - 120_000),
    });

    await service.releaseAfterPayment(entrada);

    expect(emitToBranch).not.toHaveBeenCalled();
    expect(aceitarAutomaticamente).not.toHaveBeenCalled();
    expect(linha.releaseEffectsPendingAt).toBeNull();
  });
});

describe('o hub entre pagamentos e a loja', () => {
  it('sem ninguem do outro lado, a liquidacao nao quebra', async () => {
    /*
     * O caso real: um processo que nao carrega o storefront (worker de
     * analytics, script de conciliacao, uma spec que constroi o servico de
     * cobrancas a mao). Ele nao tem fila para acender — e um `throw` aqui
     * derrubaria a liquidacao de uma cobranca que ja foi PAGA de verdade.
     */
    const hub = new PublicOrderReleaseHub();

    await expect(
      hub.releaseAfterPayment({
        tenantId: TENANT,
        branchId: BRANCH,
        ticketId: TICKET,
      }),
    ).resolves.toBeUndefined();
  });

  it('a falha da liberacao NAO desfaz a liquidacao', async () => {
    // O dinheiro entrou: isso e fato do provedor e ja esta gravado. Propagar o
    // erro faria a liquidacao inteira ser retentada contra uma linha ja paga.
    const hub = new PublicOrderReleaseHub();
    hub.bind({
      releaseAfterPayment: () => Promise.reject(new Error('banco fora do ar')),
    });

    await expect(
      hub.releaseAfterPayment({
        tenantId: TENANT,
        branchId: BRANCH,
        ticketId: TICKET,
      }),
    ).resolves.toBeUndefined();
  });

  it('o storefront se registra sozinho quando o modulo sobe', () => {
    /*
     * A ligacao tardia e o unico fio entre os dois modulos, e ela e invisivel:
     * nada no grafo do Nest quebra se `onModuleInit` deixar de registrar. O que
     * quebra e a retencao inteira, em producao, sem log — o pedido pago
     * simplesmente nunca chega na loja.
     */
    const hub = new PublicOrderReleaseHub();
    const bind = jest.spyOn(hub, 'bind');
    const { service } = harness();
    const comHub = new PublicOrderInboxService(
      { publicOrderTicket: {} } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      undefined,
      undefined,
      hub,
    );

    comHub.onModuleInit();

    expect(bind).toHaveBeenCalledWith(comHub);
    // E o servico sem hub (construtor manual de spec) nao explode ao subir.
    expect(() => service.onModuleInit()).not.toThrow();
  });
});
