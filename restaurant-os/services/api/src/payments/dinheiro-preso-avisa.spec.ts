import { PaymentChargeStatus } from '@prisma/client';
import {
  attentionOf,
  REFUND_ATTEMPT_PREFIX,
  REFUND_UNSETTLED_PREFIX,
} from './payment-attention.query';
import {
  AMOUNT_MISMATCH_PREFIX,
  AMOUNT_UNREADABLE_PREFIX,
  classeDoDinheiroPreso,
  PAYMENT_CHARGE_STUCK,
  PaymentChargesService,
} from './payment-charges.service';

/**
 * =====================================================================
 * O DINHEIRO PRESO PASSA A TOCAR A CAMPAINHA (29/08/2026)
 * =====================================================================
 *
 * `payment-attention.query.ts` classifica quatro formas de dinheiro preso e
 * `GET /payments/charges` as lista. O que faltava era o EMPURRAO: as tres
 * classes que nascem em `markSettleFailure` tinham porta de leitura e nenhuma
 * campainha, entao so eram vistas por quem pensasse em abrir aquela lista. A
 * quarta (`REFUND_DEAD_LETTER`) ja avisava sozinha, em `RefundIntentService`.
 *
 * Estas provas exercitam o servico REAL — nada de espiar o metodo privado. O
 * gatilho e o caminho publico de liquidacao com o dominio recusando o registro,
 * que e literalmente o caso "o provedor confirmou e o caixa nao aceitou".
 */

const USER = {
  sub: 'u1',
  tenantId: 't1',
  branchId: 'b1',
  email: 'a@b.c',
  authVersion: 1,
} as never;

/**
 * O servico com o duble de alertas plugado no ULTIMO argumento — a posicao em
 * que a dependencia de verdade entra.
 */
function comAlertas(overrides: { settleRejectsWith?: Error } = {}) {
  const chargeRow: Record<string, unknown> = {
    id: 'ch-1',
    tenantId: 't1',
    branchId: 'b1',
    billId: 'bill-1',
    billSplitId: null,
    provider: 'pagseguro',
    providerChargeId: 'ORDE_1',
    environment: 'sandbox',
    accountRef: '516844801',
    rail: 'PIX',
    amountCents: 5000,
    status: 'PENDING',
    settleError: null,
    paidAt: null,
    expiresAt: new Date(Date.now() + 60_000),
  };

  const prisma = {
    bill: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'bill-1',
        status: 'PAYMENT_REQUESTED',
        totalCents: 10_000,
        paidCents: 0,
      }),
    },
    paymentCharge: {
      findFirst: jest.fn().mockResolvedValue(chargeRow),
      findUnique: jest.fn(() => Promise.resolve({ ...chargeRow })),
      update: jest.fn((args: { data: Record<string, unknown> }) => {
        Object.assign(chargeRow, args.data);
        return Promise.resolve({ ...chargeRow });
      }),
      updateMany: jest.fn((args: { data: Record<string, unknown> }) => {
        Object.assign(chargeRow, args.data);
        return Promise.resolve({ count: 1 });
      }),
      create: jest.fn(),
    },
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'bill-1' }]),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (callback: (client: typeof prisma) => Promise<unknown>) => callback(prisma),
  );

  const provider = {
    enabled: jest.fn().mockReturnValue(true),
    environment: jest.fn().mockReturnValue('sandbox'),
    consultCharge: jest.fn().mockResolvedValue({
      paid: true,
      providerStatus: 'PAID',
      paidCents: 5000,
    }),
  };
  const bills = {
    registerPayment: jest
      .fn()
      .mockRejectedValue(
        overrides.settleRejectsWith ?? new Error('CASH_REGISTER_REQUIRED'),
      ),
  };
  const alerts = { createOrUpdate: jest.fn().mockResolvedValue({ id: 'a-1' }) };

  const service = new PaymentChargesService(
    prisma as never,
    provider as never,
    bills as never,
    undefined as never,
    undefined,
    {
      for: () => Promise.resolve({ provider, accountRef: '516844801' }),
    } as never,
    undefined,
    undefined,
    undefined,
    alerts as never,
  );
  return { service, alerts, chargeRow };
}

describe('cobranca com dinheiro preso avisa um humano', () => {
  it('o dominio recusar o registro ACENDE um alerta CRITICAL na cobranca', async () => {
    const { service, alerts } = comAlertas();

    await service.refreshAndSettle(USER, 'ch-1');

    expect(alerts.createOrUpdate).toHaveBeenCalledTimes(1);
    const alerta = alerts.createOrUpdate.mock.calls[0][0] as Record<
      string,
      unknown
    >;
    expect(alerta).toMatchObject({
      tenantId: 't1',
      branchId: 'b1',
      type: PAYMENT_CHARGE_STUCK,
      severity: 'CRITICAL',
      // Entidade e id da entidade sao o que faz `createOrUpdate` RECONHECER o
      // alerta ativo desta cobranca em vez de abrir um novo a cada ciclo da
      // varredura. Sem eles, uma cobranca presa por uma semana viraria uma
      // centena de alertas identicos e a central deixaria de ser legivel.
      entity: 'PaymentCharge',
      entityId: 'ch-1',
    });
  });

  it('o alerta carrega o contexto ACIONAVEL, e nao so o id', async () => {
    /*
     * Quem abre este alerta precisa decidir o que fazer sem abrir mais nada:
     * contra QUAL extrato conferir (provedor + trilho), QUANTO (valor) e ONDE
     * procurar la dentro (`providerChargeId`). Um alerta que so diz "cobranca
     * ch-1 com problema" transfere a investigacao inteira para o operador.
     */
    const { service, alerts } = comAlertas();

    await service.refreshAndSettle(USER, 'ch-1');

    const alerta = alerts.createOrUpdate.mock.calls[0][0] as {
      metadata: Record<string, unknown>;
      title: string;
      message: string;
    };
    expect(alerta.metadata).toMatchObject({
      attention: 'SETTLE_BLOCKED',
      rail: 'PIX',
      provider: 'pagseguro',
      providerChargeId: 'ORDE_1',
      amountCents: 5000,
      billId: 'bill-1',
    });
    expect(alerta.title.length).toBeGreaterThan(0);
    expect(alerta.message.length).toBeGreaterThan(0);
  });

  it('o aviso NUNCA derruba a liquidacao', async () => {
    /*
     * O CONTRAPESO estrutural: observabilidade nao pode quebrar a coisa
     * observada. Com o motor de alertas fora do ar, a cobranca ainda tem de
     * seguir o caminho dela e voltar carimbada — porque o proximo ciclo da
     * varredura depende desse carimbo para reencontra-la.
     */
    const { service, alerts } = comAlertas();
    alerts.createOrUpdate.mockRejectedValue(new Error('central fora do ar'));

    const resultado = await service.refreshAndSettle(USER, 'ch-1');

    expect((resultado as Record<string, unknown>).settleError).toEqual(
      expect.any(String),
    );
  });

  it('sem motor de alertas plugado, liquidacao segue e nada estoura', async () => {
    // O processo que nao carrega o modulo de alertas (worker de conciliacao,
    // script de sonda) constroi este servico sem o ultimo argumento. Ausencia
    // nunca pode virar excecao — foi uma dependencia obrigatoria a mais que
    // derrubou cinco servicos sem log em 26/08/2026.
    const { service } = comAlertas();
    const semAlertas = Object.create(
      Object.getPrototypeOf(service) as object,
    ) as typeof service;
    Object.assign(semAlertas, service, { alerts: undefined });

    await expect(semAlertas.refreshAndSettle(USER, 'ch-1')).resolves.toEqual(
      expect.objectContaining({ settleError: expect.any(String) }),
    );
  });
});

/**
 * =====================================================================
 * AS DUAS LEITURAS DA MESMA COLUNA NAO PODEM DIVERGIR
 * =====================================================================
 *
 * `classeDoDinheiroPreso` (em `payment-charges.service.ts`, que decide o texto
 * do alerta) e `attentionOf` (em `payment-attention.query.ts`, que decide a
 * classe na listagem) leem o MESMO `settleError` e precisam dar o MESMO
 * veredito — senao o alerta diz "estorno interrompido" e a lista mostra a mesma
 * cobranca em "pagamento recusado", sobre a mesma linha.
 *
 * As duas nao sao a mesma funcao de proposito: `payment-attention.query.ts`
 * importa constantes de `payment-charges.service.ts`, e importar de volta
 * fecharia um ciclo de modulos no caminho do dinheiro. O preco dessa travessia e
 * este teste, que roda as duas sobre as mesmas entradas.
 */
describe('a classe do alerta concorda com a classe da listagem', () => {
  const casos = [
    [`${REFUND_ATTEMPT_PREFIX}algo`, 'REFUND_IN_FLIGHT'],
    [`${REFUND_UNSETTLED_PREFIX}algo`, 'REFUND_IN_FLIGHT'],
    [`${AMOUNT_MISMATCH_PREFIX}100!=200`, 'AMOUNT_UNVERIFIED'],
    [`${AMOUNT_UNREADABLE_PREFIX}200`, 'AMOUNT_UNVERIFIED'],
    ['CASH_REGISTER_REQUIRED', 'SETTLE_BLOCKED'],
    ['ConflictException', 'SETTLE_BLOCKED'],
  ] as const;

  it.each(casos)('%s classifica igual dos dois lados', (marcador, esperado) => {
    // O lado da LISTAGEM.
    expect(
      attentionOf({
        status: PaymentChargeStatus.PAID,
        settleError: marcador,
        refundIntent: null,
      } as never),
    ).toBe(esperado);

    // O lado do ALERTA. As duas sao chamadas com a MESMA entrada e comparadas
    // entre si — nao contra uma tabela de respostas escrita a mao, que
    // envelheceria junto com as duas sem ninguem notar.
    expect(classeDoDinheiroPreso(marcador)).toBe(esperado);
    expect(classeDoDinheiroPreso(marcador)).toBe(
      attentionOf({
        status: PaymentChargeStatus.PAID,
        settleError: marcador,
        refundIntent: null,
      } as never),
    );
  });

  it('a classe so diverge no caso que TEM dono diferente: estorno morto', () => {
    /*
     * `attentionOf` conhece uma quarta classe que `classeDoDinheiroPreso` nao
     * conhece — e a divergencia e correta, nao um furo. `REFUND_DEAD_LETTER` e
     * decidido pelo lado do ESTORNO (`refundIntent.deadLetteredAt`), que este
     * servico nao escreve e nao le, e ja tem alerta proprio em
     * `RefundIntentService`. Esta prova fixa a fronteira: o dia em que alguem
     * ensinar o alerta de cobranca a falar de estorno morto, a mesma devolucao
     * passara a tocar duas campainhas.
     */
    expect(
      attentionOf({
        status: PaymentChargeStatus.SETTLED,
        settleError: null,
        refundIntent: { deadLetteredAt: new Date() },
      } as never),
    ).toBe('REFUND_DEAD_LETTER');
    expect(classeDoDinheiroPreso(null)).toBe('SETTLE_BLOCKED');
  });
});
