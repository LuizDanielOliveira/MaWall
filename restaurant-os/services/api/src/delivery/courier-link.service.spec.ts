import { BadRequestException, ConflictException } from '@nestjs/common';
import type { CourierRunContext } from './courier-link.guard';
import {
  CourierLinkService,
  stopPayment,
  type CourierDeliveredDeclaration,
} from './courier-link.service';
import {
  emptyDeliveryIncidentDelegate,
  emptyDeliveryIncidentEntryDelegate,
} from '../testing/fake-delivery-incident';

/**
 * COMO A PARADA PAGA, na linguagem de quem esta na porta (decisao do dono,
 * 18/09/2026). O que estes casos protegem: nada e recalculado — a forma vem
 * da intencao gravada no ticket ou da forma gravada na entrega; o troco e o
 * PROMETIDO ao cliente; e "quanto receber" e o que falta da conta, o mesmo
 * numero que a baixa cobra sob trava. Pago e cortesia nunca mostram valor.
 *
 * Em 26/09/2026 a conta ganhou `declared` e `needsDeclaration`. Os `toEqual`
 * desta secao sao o CONTRATO do que desce para o celular, entao os dois campos
 * entram na forma exata de cada caso — campo novo que nao aparece aqui e campo
 * que ninguem conferiu.
 */
type Linha = NonNullable<Parameters<typeof stopPayment>[0]>;

const entrega = (overrides: Partial<Linha> = {}): Linha => ({
  totalCents: 5_080,
  paymentStatus: 'PENDING',
  paymentMethod: null,
  ...overrides,
});

describe('a forma de pagamento da parada', () => {
  it('dinheiro na porta leva A NOTA que o cliente vai dar, e o total a receber', () => {
    /*
     * "TROCO PARA R$ 70,00" — o numero e a NOTA, nao o troco.
     *
     * Este caso afirmava `changeForCents: 1_920`, o troco calculado. Era a
     * verdade do campo errado: o Portal do Motoboy sempre leu `changeForCents`
     * como o valor que o cliente VAI ENTREGAR, e so imprime a linha quando ele
     * e MAIOR que o total. R$ 19,20 e menor que R$ 50,80, entao a linha era
     * engolida em silencio e o motoboy chegava na porta sem saber que
     * precisava de troco.
     *
     * A asserção nao afrouxou: ela ganhou a comparacao que faltava, e e ela
     * que prova o conserto — o numero que desce tem de ser maior que o total,
     * senao a tela continua muda.
     */
    const parada = stopPayment(
      entrega({ paymentMethod: 'CASH' }),
      {
        paymentIntent: 'CASH_ON_DELIVERY',
        cashTenderedCents: 7_000,
        cashChangeCents: 1_920,
      },
      undefined,
    );
    expect(parada).toEqual({
      method: 'CASH_ON_DELIVERY',
      changeForCents: 7_000,
      totalCents: 5_080,
      declared: null,
      // A nota esta combinada: o recolhimento sabe o troco sem perguntar.
      needsDeclaration: false,
    });
    expect(parada.changeForCents!).toBeGreaterThan(parada.totalCents!);
  });

  it('sem a nota gravada, a tela fica sem a linha — e passa a PEDIR a nota', () => {
    // Ticket antigo (ou chamador que ainda nao traz o campo): o portal nao
    // imprime "troco para", que e exatamente o comportamento de antes. O que
    // nao pode acontecer e cair de volta no troco e mentir. E como ninguem
    // sabe o que o cliente vai estender, e a porta em que a declaracao do
    // motoboy e pedida.
    expect(
      stopPayment(
        entrega({ paymentMethod: 'CASH' }),
        { paymentIntent: 'CASH_ON_DELIVERY', cashChangeCents: 1_920 },
        undefined,
      ),
    ).toEqual({
      method: 'CASH_ON_DELIVERY',
      changeForCents: null,
      totalCents: 5_080,
      declared: null,
      needsDeclaration: true,
    });
  });

  it('o que falta da CONTA vence o total do pedido quando ha conta', () => {
    // R$ 120,00 com R$ 50,00 ja pagos: o motoboy recebe R$ 70,00, nao R$ 120.
    expect(
      stopPayment(
        entrega({ totalCents: 12_000, paymentMethod: 'CASH' }),
        { paymentIntent: 'CASH_ON_DELIVERY', cashChangeCents: null },
        { totalCents: 12_000, paidCents: 5_000 },
      ),
    ).toEqual({
      method: 'CASH_ON_DELIVERY',
      changeForCents: null,
      totalCents: 7_000,
      declared: null,
      needsDeclaration: true,
    });
  });

  it('cartao na porta nao tem troco; a maquininha decide credito ou debito — e por isso pede declaracao', () => {
    expect(
      stopPayment(
        entrega(),
        { paymentIntent: 'CARD_ON_DELIVERY', cashChangeCents: null },
        undefined,
      ),
    ).toEqual({
      method: 'CARD_ON_DELIVERY',
      changeForCents: null,
      totalCents: 5_080,
      declared: null,
      needsDeclaration: true,
    });
    // Sem ticket (pedido de balcao), a forma gravada na entrega manda.
    expect(
      stopPayment(
        entrega({ paymentMethod: 'DEBIT_MACHINE' }),
        undefined,
        undefined,
      ),
    ).toMatchObject({ method: 'CARD_ON_DELIVERY', needsDeclaration: true });
    // Pix e vale ja dizem a forma: nada a perguntar.
    expect(
      stopPayment(
        entrega({ paymentMethod: 'PIX_EXTERNAL' }),
        undefined,
        undefined,
      ),
    ).toMatchObject({ method: 'PIX_ON_DELIVERY', needsDeclaration: false });
    expect(
      stopPayment(entrega({ paymentMethod: 'VOUCHER' }), undefined, undefined),
    ).toMatchObject({ method: 'VOUCHER_ON_DELIVERY', needsDeclaration: false });
  });

  it('V3-PAY05: intencao online SEM conta nao e "ja pago" sozinha — so com cobranca PAID/SETTLED do ticket', () => {
    /*
     * Ate 27/09/2026 esta secao afirmava "sem conta, a intencao online e a
     * unica testemunha e vale": `stopPayment` devolvia PREPAID so pela
     * intencao, e o portal imprimia "Já pago" para um Pix que o cliente pode
     * ter abandonado (V3-PAY05). A prova agora e a COBRANCA do ticket, lida em
     * lote pelo `readRun`; sem ela a porta segue devendo e a tela pergunta.
     */
    const pago = {
      method: 'PREPAID',
      changeForCents: null,
      totalCents: null,
      declared: null,
      needsDeclaration: false,
    };
    const devendo = {
      method: 'UNKNOWN',
      changeForCents: null,
      totalCents: 5_080,
      declared: null,
      needsDeclaration: true,
    };
    for (const paymentIntent of ['PIX_ONLINE', 'CARD_ONLINE'] as const) {
      const ticket = { paymentIntent, cashChangeCents: null };
      // Sem cobranca nenhuma, com cobranca pendente, contestada ou falha: devendo.
      expect(stopPayment(entrega(), ticket, undefined)).toEqual(devendo);
      for (const status of ['PENDING', 'DISPUTED', 'FAILED'] as const) {
        expect(
          stopPayment(entrega(), ticket, undefined, {
            ticketCharges: [{ status }],
          }),
        ).toEqual(devendo);
      }
      // Cobranca comprovada: pago.
      for (const status of ['PAID', 'SETTLED'] as const) {
        expect(
          stopPayment(entrega(), ticket, undefined, {
            ticketCharges: [{ status: 'FAILED' }, { status }],
          }),
        ).toEqual(pago);
      }
    }
  });

  it('ja pago nao mostra valor nenhum: pre-pago ou conta sem saldo', () => {
    const pago = {
      method: 'PREPAID',
      changeForCents: null,
      totalCents: null,
      declared: null,
      needsDeclaration: false,
    };
    expect(
      stopPayment(entrega({ paymentStatus: 'PREPAID' }), undefined, undefined),
    ).toEqual(pago);
    expect(
      stopPayment(entrega(), undefined, {
        totalCents: 5_080,
        paidCents: 5_080,
      }),
    ).toEqual(pago);
    // Com conta SEM saldo, a intencao online esta comprovada: pago.
    expect(
      stopPayment(
        entrega(),
        { paymentIntent: 'PIX_ONLINE', cashChangeCents: null },
        { totalCents: 5_080, paidCents: 5_080 },
      ),
    ).toEqual(pago);
  });

  it('intencao online com CONTA EM ABERTO nao e pago: o motoboy cobra o saldo, e a tela pede a declaracao', () => {
    /*
     * PRE-PAGO E O COMPROVADO, NAO O PRETENDIDO (26/09/2026). O cliente
     * escolheu Pix online e abandonou o pagamento: a conta segue com R$ 70,00
     * de saldo. O portal dizia "pago", o motoboy entregava sem cobrar e nao
     * conseguia declarar; no recolhimento a parada era UNKNOWN e a unica saida
     * era inventar um recebimento. Agora as duas leituras dizem o mesmo que
     * `prepaidProven` no resumo do recolhimento: com conta, quem prova e a
     * conta.
     */
    for (const paymentIntent of ['PIX_ONLINE', 'CARD_ONLINE'] as const) {
      expect(
        stopPayment(
          entrega({ totalCents: 12_000 }),
          { paymentIntent, cashChangeCents: null },
          { totalCents: 12_000, paidCents: 5_000 },
        ),
      ).toEqual({
        // A intencao online nao e forma de porta: o sistema nao sabe como o
        // cliente vai pagar agora, e pergunta.
        method: 'UNKNOWN',
        changeForCents: null,
        totalCents: 7_000,
        declared: null,
        needsDeclaration: true,
      });
    }
    // O carimbo da propria baixa (`PREPAID` na linha) continua vencendo.
    expect(
      stopPayment(
        entrega({ paymentStatus: 'PREPAID' }),
        { paymentIntent: 'PIX_ONLINE', cashChangeCents: null },
        { totalCents: 5_080, paidCents: 0 },
      ),
    ).toMatchObject({ method: 'PREPAID', totalCents: null });
  });

  it('cortesia nao recebe; sem forma nenhuma o motoboy recebe sem saber como — e a tela pergunta', () => {
    expect(
      stopPayment(entrega({ paymentMethod: 'COURTESY' }), undefined, undefined),
    ).toEqual({
      method: 'COURTESY',
      changeForCents: null,
      totalCents: null,
      declared: null,
      needsDeclaration: false,
    });
    expect(stopPayment(entrega(), undefined, undefined)).toEqual({
      method: 'UNKNOWN',
      changeForCents: null,
      totalCents: 5_080,
      declared: null,
      needsDeclaration: true,
    });
    // Sem linha (parada que sumiu entre duas consultas): nada inventado, e
    // nada a perguntar sobre uma parada que nao esta la.
    expect(stopPayment(undefined, undefined, undefined)).toEqual({
      method: 'UNKNOWN',
      changeForCents: null,
      totalCents: null,
      declared: null,
      needsDeclaration: false,
    });
  });

  it('a declaracao gravada desce inteira, e a parada para de pedir', () => {
    const at = new Date('2026-09-26T20:00:00.000Z');
    expect(
      stopPayment(
        entrega({
          paymentMethod: 'CREDIT_MACHINE',
          courierDeclaredPaymentMethod: 'DEBIT_MACHINE',
          courierDeclaredTenderedCents: null,
          courierDeclaredAt: at,
        }),
        undefined,
        undefined,
      ),
    ).toEqual({
      method: 'CARD_ON_DELIVERY',
      changeForCents: null,
      totalCents: 5_080,
      declared: {
        method: 'DEBIT_MACHINE',
        tenderedCents: null,
        at: at.toISOString(),
      },
      needsDeclaration: false,
    });
    // Dinheiro declarado com a nota: e o que o recolhimento le para o troco.
    expect(
      stopPayment(
        entrega({
          paymentMethod: 'CASH',
          courierDeclaredPaymentMethod: 'CASH',
          courierDeclaredTenderedCents: 10_000,
          courierDeclaredAt: at,
        }),
        undefined,
        undefined,
      ),
    ).toMatchObject({
      declared: { method: 'CASH', tenderedCents: 10_000 },
      needsDeclaration: false,
    });
  });
});

// ===========================================================================
// O "ENTREGUEI" COM A DECLARACAO — a escrita, provada sobre o Prisma dublado.
// `readRun` remonta a vista inteira com seis consultas; o que esta secao trava
// e o `data` que vai para o banco e as recusas que vem ANTES dele.
// ===========================================================================

type AnyRecord = Record<string, any>;

interface Escrita {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
}

const CORRIDA: CourierRunContext = {
  linkId: 'link-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  courierId: 'courier-1',
};
const PARADA = 'delivery-1';
const AGORA = new Date('2026-09-26T20:00:00.000Z');

function cenario(options: {
  /** A linha como `findOwnDelivery` a devolve; o resto e o padrao "dinheiro na rua". */
  linha?: Record<string, unknown>;
  /** Quantas linhas o CAS principal afeta. 0 = o operador baixou antes. */
  claim?: number;
  ticket?: Record<string, unknown> | null;
  bill?: Record<string, unknown> | null;
  /** As cobrancas do ticket (PAY05: so lidas sem conta e com intencao online). */
  charges?: Array<{ status: string }>;
  /** As paradas que o "Voltei" carimbou, como `findMany` as devolve. */
  touched?: Array<{ id: string; runId: string | null }>;
}) {
  const escritas: Escrita[] = [];
  const corridas: Escrita[] = [];
  /** As travas `FOR UPDATE` do toque, na ordem em que foram pedidas. */
  const travas: string[] = [];
  // As duas consultas da conta da porta, com nome: as assercoes perguntam a
  // ELAS (e nao a `prisma.x.y`, que e `any`) se e com que escopo foram feitas.
  const ticketFindFirst = jest.fn().mockResolvedValue(options.ticket ?? null);
  const billFindFirst = jest.fn().mockResolvedValue(options.bill ?? null);
  const chargeFindMany = jest.fn().mockResolvedValue(options.charges ?? []);
  const prisma: AnyRecord = {
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue({
        id: PARADA,
        status: 'DISPATCHED',
        arrivedAt: null,
        courierReportedDeliveredAt: null,
        returnRouteDurationSec: 600,
        deliveryCode: null,
        deliveryCodeAttempts: 0,
        deliveryCodeVerifiedAt: null,
        deliveryCodeWaivedAt: null,
        settledAt: null,
        runId: null,
        orderId: null,
        totalCents: 5_080,
        paymentStatus: 'PENDING',
        paymentMethod: null,
        ...(options.linha ?? {}),
      }),
      updateMany: jest.fn((args: Escrita) => {
        escritas.push(args);
        // A primeira escrita e o claim; as seguintes (auditoria do empate,
        // `returnDueAt`) sempre acham a linha.
        return Promise.resolve({
          count: escritas.length === 1 ? (options.claim ?? 1) : 1,
        });
      }),
      // Ninguem mais na rua: o ramo do `returnDueAt` e alcancado.
      count: jest.fn().mockResolvedValue(0),
      /*
       * TRES LEITURAS POR `findMany`, distinguidas como o banco distingue: o
       * "Voltei" (4.5) le primeiro as paradas ainda na rua (`status:
       * 'DISPATCHED'` no WHERE; nenhuma aqui); a referencia da corrida
       * (Entregas V3 5.3) pergunta pelas paradas DA CORRIDA (`runId` no WHERE)
       * e recebe esta parada ja entregue, a unica e ultima; e o "Voltei"
       * pergunta depois pelas paradas que o carimbo tocou.
       */
      findMany: jest.fn(
        (args?: { where?: { status?: unknown; runId?: unknown } }) =>
          Promise.resolve(
            args?.where?.status === 'DISPATCHED'
              ? []
              : typeof args?.where?.runId === 'string'
                ? [paradaDaCorrida(options.linha ?? {})]
                : (options.touched ?? []),
          ),
      ),
    },
    // Nenhuma ocorrencia (Entregas V3 4.5): o que se mede aqui e o toque.
    deliveryIncident: emptyDeliveryIncidentDelegate(),
    deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
    deliveryRun: {
      updateMany: jest.fn((args: Escrita) => {
        corridas.push(args);
        return Promise.resolve({ count: 1 });
      }),
      // A cabeca da corrida, como a referencia a le: saiu, plano 1, sem
      // presenca.
      findFirst: jest.fn().mockResolvedValue({
        id: 'run-9',
        courierId: CORRIDA.courierId,
        dispatchedAt: new Date(AGORA.getTime() - 20 * 60_000),
        planRevision: 1,
        planAppliedAt: null,
        planReason: null,
        planStartState: null,
        returnDueAt: null,
        returnedAt: null,
        courierReportedReturnAt: null,
        closedAt: null,
      }),
    },
    deliveryRunPlanRevision: { findFirst: jest.fn().mockResolvedValue(null) },
    publicOrderTicket: { findFirst: ticketFindFirst },
    bill: { findFirst: billFindFirst },
    paymentCharge: { findMany: chargeFindMany },
    // A porta sob a trava (Entregas V3 4.3): as chaves da filial, a origem do
    // pedido e as declaracoes — vazias aqui, a politica padrao (D1). A
    // conferencia com banco de verdade esta em
    // `door-payment-commands.integration.spec.ts`.
    branchSettings: { findFirst: jest.fn().mockResolvedValue(null) },
    order: { findMany: jest.fn().mockResolvedValue([]) },
    deliveryDoorDeclaration: { findMany: jest.fn().mockResolvedValue([]) },
    courierRunToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    // V3: o toque trava conta -> entrega (`SELECT ... FOR UPDATE`) dentro de
    // uma transacao; o duble devolve a linha travada e roda o callback sobre
    // o proprio Prisma dublado, entao as escritas continuam registradas aqui.
    $queryRaw: jest.fn((sql: { strings?: string[] }) => {
      travas.push(
        (sql.strings ?? []).join('?').includes('FROM "Bill"')
          ? 'Bill'
          : 'DeliveryOrder',
      );
      return Promise.resolve([{ id: PARADA }]);
    }),
    $transaction: jest.fn((run: (tx: AnyRecord) => Promise<unknown>) =>
      run(prisma),
    ),
  };
  const announce = jest.fn();
  // A derivacao da volta depois do commit (Entregas V3 5.3).
  const scheduleRunReturnLeg = jest.fn();
  // O nucleo da conclusao fisica tem spec proprio e integracao contra o
  // Postgres (`physical-completion.integration.spec.ts`); aqui ele e so a
  // chamada que o toque ACEITO faz, e o registro dela.
  const physical = {
    applyEffectsWithin: jest.fn().mockResolvedValue(null),
    recordStockAudit: jest.fn().mockResolvedValue(undefined),
    announce: jest.fn(),
  };
  const service = new CourierLinkService(
    prisma as never,
    { get: jest.fn() } as never,
    { create: jest.fn().mockResolvedValue(undefined) } as never,
    { emitToBranch: jest.fn() } as never,
    {
      announceCourierReport: announce,
      physical,
      scheduleRunReturnLeg,
    } as never,
  );
  // Desde a 3.1 o comando NAO le a vista (o controller a le depois do
  // commit); o duble fica para provar que ninguem o chama.
  const readRun = jest
    .spyOn(service, 'readRun')
    .mockResolvedValue({ run: { stops: [] } } as never);
  return {
    service,
    escritas,
    corridas,
    announce,
    physical,
    travas,
    ticketFindFirst,
    billFindFirst,
    chargeFindMany,
    readRun,
    scheduleRunReturnLeg,
  };
}

/**
 * A parada DESTA corrida como a referencia (`run-progress`) a le depois do
 * toque: entregue agora, a unica da corrida, com a volta medida no despacho
 * quando `returnRouteDurationSec` veio (linha anterior ao 5.2: sem
 * proveniencia, a volta vale pela duracao gravada).
 */
function paradaDaCorrida(linha: Record<string, unknown>) {
  return {
    id: PARADA,
    code: '#D-1',
    status: 'DELIVERED',
    routeSeq: 1,
    attemptNo: 1,
    latitude: -23.53,
    longitude: -46.63,
    dispatchedAt: new Date(AGORA.getTime() - 20 * 60_000),
    arrivedAt: null,
    deliveredAt: AGORA,
    courierReportedDeliveredAt: AGORA,
    cancelledAt: null,
    returnedAt: null,
    legFromKind: null,
    legFromDeliveryId: null,
    legPlanRevision: null,
    legTargetLatitude: null,
    legTargetLongitude: null,
    routeSource: 'osrm',
    routeDurationSec: 600,
    returnRouteSource: null,
    returnRouteDurationSec:
      'returnRouteDurationSec' in linha
        ? (linha.returnRouteDurationSec as number | null)
        : 600,
  };
}

/** A recusa, ou `null` quando o toque passou. */
async function recusaDe(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => null,
    (erro: unknown) => erro,
  );
}

function corpoDe(erro: unknown): Record<string, unknown> {
  expect(erro).toBeInstanceOf(BadRequestException);
  const body = (erro as BadRequestException).getResponse();
  expect(typeof body).toBe('object');
  return body as Record<string, unknown>;
}

describe('a declaracao no "Entreguei"', () => {
  it('grava forma, nota e hora NO MESMO updateMany que marca DELIVERED', async () => {
    const { service, escritas } = cenario({});
    await service.reportDelivered(CORRIDA, PARADA, AGORA, {
      paymentMethod: 'CASH',
      tenderedCents: 10_000,
    });
    const claim = escritas[0];
    expect(claim.where).toMatchObject({
      tenantId: CORRIDA.tenantId,
      branchId: CORRIDA.branchId,
      status: 'DISPATCHED',
    });
    expect(claim.data).toMatchObject({
      status: 'DELIVERED',
      deliveredAt: AGORA,
      courierReportedDeliveredAt: AGORA,
      courierDeclaredPaymentMethod: 'CASH',
      courierDeclaredTenderedCents: 10_000,
      courierDeclaredAt: AGORA,
    });
    // DECLARACAO NAO E RECEBIMENTO: o dinheiro continua na rua.
    expect(Object.keys(claim.data)).not.toContain('settledAt');
    expect(Object.keys(claim.data)).not.toContain('paymentStatus');
  });

  it('forma sem nota grava a nota como NULA — nunca zero, nunca o total', async () => {
    const { service, escritas } = cenario({});
    await service.reportDelivered(CORRIDA, PARADA, AGORA, {
      paymentMethod: 'DEBIT_MACHINE',
    });
    expect(escritas[0].data).toMatchObject({
      courierDeclaredPaymentMethod: 'DEBIT_MACHINE',
      courierDeclaredTenderedCents: null,
      courierDeclaredAt: AGORA,
    });
  });

  it('sem declaracao o `data` nao ganha chave nenhuma: o toque antigo continua identico', async () => {
    const semNada: Array<CourierDeliveredDeclaration | undefined> = [
      undefined,
      {},
    ];
    for (const declaration of semNada) {
      const { service, escritas, ticketFindFirst, billFindFirst } = cenario({});
      await service.reportDelivered(CORRIDA, PARADA, AGORA, declaration);
      const chaves = Object.keys(escritas[0].data);
      expect(chaves).not.toContain('courierDeclaredPaymentMethod');
      expect(chaves).not.toContain('courierDeclaredTenderedCents');
      expect(chaves).not.toContain('courierDeclaredAt');
      // E a conta da porta nao e consultada: o toque comum nao paga por ela.
      expect(ticketFindFirst).not.toHaveBeenCalled();
      expect(billFindFirst).not.toHaveBeenCalled();
    }
  });

  it('no empate com a baixa, a auditoria leva a declaracao junto do bilhete', async () => {
    const { service, escritas } = cenario({ claim: 0 });
    await service.reportDelivered(CORRIDA, PARADA, AGORA, {
      paymentMethod: 'CREDIT_MACHINE',
    });
    const auditoria = escritas[1];
    expect(auditoria.where).toMatchObject({
      status: 'DELIVERED',
      settledAt: { not: null },
      courierReportedDeliveredAt: null,
    });
    // O bilhete e a declaracao — e NADA de `deliveredAt`: a hora da entrega ja
    // foi decidida pela baixa.
    expect(auditoria.data).toEqual({
      courierReportedDeliveredAt: AGORA,
      courierDeclaredPaymentMethod: 'CREDIT_MACHINE',
      courierDeclaredTenderedCents: null,
      courierDeclaredAt: AGORA,
    });
  });

  it('recusa com 400 COURIER_DECLARATION_NOT_ALLOWED em parada pre-paga, sem escrever nada', async () => {
    const { service, escritas, announce } = cenario({
      linha: { paymentStatus: 'PREPAID' },
    });
    const erro = await recusaDe(
      service.reportDelivered(CORRIDA, PARADA, AGORA, {
        paymentMethod: 'DEBIT_MACHINE',
      }),
    );
    expect(corpoDe(erro).code).toBe('COURIER_DECLARATION_NOT_ALLOWED');
    // A RECUSA VEM ANTES DO CLAIM: a parada continua DISPATCHED, sem relato.
    expect(escritas).toHaveLength(0);
    expect(announce).not.toHaveBeenCalled();
  });

  it('cortesia e pago online (pelo ticket) tambem nao aceitam declaracao', async () => {
    const cortesia = cenario({ linha: { paymentMethod: 'COURTESY' } });
    expect(
      corpoDe(
        await recusaDe(
          cortesia.service.reportDelivered(CORRIDA, PARADA, AGORA, {
            paymentMethod: 'CASH',
          }),
        ),
      ).code,
    ).toBe('COURIER_DECLARATION_NOT_ALLOWED');
    expect(cortesia.escritas).toHaveLength(0);

    // Com `orderId`, a conta da porta e lida do ticket e da conta, ESCOPADA
    // por tenant e filial — e um Pix online no ticket, SEM conta, e "ja pago"
    // quando a cobranca do ticket o comprova (V3-PAY05: a intencao sozinha
    // nao prova; ver o caso seguinte).
    const online = cenario({
      linha: { orderId: 'order-1' },
      ticket: {
        id: 'ticket-1',
        paymentIntent: 'PIX_ONLINE',
        cashTenderedCents: null,
        cashChangeCents: null,
      },
      charges: [{ status: 'PAID' }],
    });
    expect(
      corpoDe(
        await recusaDe(
          online.service.reportDelivered(CORRIDA, PARADA, AGORA, {
            paymentMethod: 'CASH',
          }),
        ),
      ).code,
    ).toBe('COURIER_DECLARATION_NOT_ALLOWED');
    expect(online.ticketFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: CORRIDA.tenantId,
          branchId: CORRIDA.branchId,
          orderId: 'order-1',
        },
      }),
    );
    expect(online.billFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: CORRIDA.tenantId,
          branchId: CORRIDA.branchId,
          orderId: 'order-1',
        },
      }),
    );
    expect(online.chargeFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: CORRIDA.tenantId,
          branchId: CORRIDA.branchId,
          publicOrderTicketId: 'ticket-1',
        },
      }),
    );
    expect(online.escritas).toHaveLength(0);
  });

  it('V3-PAY05 no corpo legado: Pix online SEM conta e SEM cobranca comprovada aceita a declaracao', async () => {
    // A intencao sozinha nao prova pagamento: a porta segue devendo, e o
    // que o motoboy diz que recebeu e a declaracao que o recolhimento le.
    const aberto = cenario({
      linha: { orderId: 'order-1', totalCents: 7_000 },
      ticket: {
        id: 'ticket-1',
        paymentIntent: 'PIX_ONLINE',
        cashTenderedCents: null,
        cashChangeCents: null,
      },
      charges: [{ status: 'PENDING' }],
    });
    await aberto.service.reportDelivered(CORRIDA, PARADA, AGORA, {
      paymentMethod: 'CASH',
    });
    expect(aberto.escritas[0].data).toMatchObject({
      courierDeclaredPaymentMethod: 'CASH',
      courierDeclaredAt: AGORA,
    });
  });

  it('pix online com a CONTA EM ABERTO aceita a declaracao: e ela que o recolhimento vai ler (26/09/2026)', async () => {
    // O cliente escolheu Pix online e nao concluiu: R$ 70,00 em aberto. O
    // motoboy cobrou na maquininha e diz isso no "Entreguei" — antes, esta
    // porta era "pre-paga" e a declaracao levava 400.
    const aberto = cenario({
      linha: { orderId: 'order-1', totalCents: 7_000 },
      ticket: {
        paymentIntent: 'PIX_ONLINE',
        cashTenderedCents: null,
        cashChangeCents: null,
      },
      bill: { totalCents: 7_000, paidCents: 0 },
    });
    await aberto.service.reportDelivered(CORRIDA, PARADA, AGORA, {
      paymentMethod: 'DEBIT_MACHINE',
    });
    expect(aberto.escritas).toHaveLength(2);
    expect(aberto.escritas[0].data).toMatchObject({
      status: 'DELIVERED',
      courierDeclaredPaymentMethod: 'DEBIT_MACHINE',
      courierDeclaredTenderedCents: null,
      courierDeclaredAt: AGORA,
    });
    // E continua sendo DECLARACAO: o dinheiro nao entrou por aqui.
    expect(Object.keys(aberto.escritas[0].data)).not.toContain('settledAt');

    // Com a conta SEM saldo, a mesma intencao continua pre-paga e recusa.
    const pago = cenario({
      linha: { orderId: 'order-1', totalCents: 7_000 },
      ticket: {
        paymentIntent: 'PIX_ONLINE',
        cashTenderedCents: null,
        cashChangeCents: null,
      },
      bill: { totalCents: 7_000, paidCents: 7_000 },
    });
    expect(
      corpoDe(
        await recusaDe(
          pago.service.reportDelivered(CORRIDA, PARADA, AGORA, {
            paymentMethod: 'DEBIT_MACHINE',
          }),
        ),
      ).code,
    ).toBe('COURIER_DECLARATION_NOT_ALLOWED');
    expect(pago.escritas).toHaveLength(0);
  });

  it('a nota so se declara em dinheiro: com cartao ou sem forma e 400', async () => {
    for (const declaration of [
      { paymentMethod: 'CREDIT_MACHINE', tenderedCents: 10_000 },
      { paymentMethod: 'PIX_EXTERNAL', tenderedCents: 10_000 },
      { tenderedCents: 10_000 },
    ] as CourierDeliveredDeclaration[]) {
      const { service, escritas } = cenario({});
      const erro = await recusaDe(
        service.reportDelivered(CORRIDA, PARADA, AGORA, declaration),
      );
      expect(corpoDe(erro).code).toBe('COURIER_DECLARATION_INVALID');
      expect(escritas).toHaveLength(0);
    }
    // Dinheiro sem nota e legitimo: ele sabe a forma, nao lembra a nota.
    const { service, escritas } = cenario({});
    await service.reportDelivered(CORRIDA, PARADA, AGORA, {
      paymentMethod: 'CASH',
    });
    expect(escritas[0].data).toMatchObject({
      courierDeclaredPaymentMethod: 'CASH',
      courierDeclaredTenderedCents: null,
    });
  });

  it('o toque repetido nao regrava a declaracao: a primeira vale', async () => {
    const { service, escritas } = cenario({
      linha: {
        status: 'DELIVERED',
        courierReportedDeliveredAt: new Date('2026-09-26T19:50:00.000Z'),
      },
    });
    await service.reportDelivered(CORRIDA, PARADA, AGORA, {
      paymentMethod: 'PIX_EXTERNAL',
    });
    expect(escritas).toHaveLength(0);
  });
});

describe('o toque ACEITO conclui pelo nucleo da conclusao fisica (V3)', () => {
  it('uma chamada, com o motoboy como AUTOR estreito, depois das travas conta -> entrega e do CAS', async () => {
    const h = cenario({
      linha: { orderId: 'order-1', order: { bill: { id: 'bill-1' } } },
      bill: { id: 'bill-1', totalCents: 5_080, paidCents: 0 },
    });
    // O desfecho, e nao a vista (Entregas V3 3.1).
    await expect(
      h.service.reportDelivered(CORRIDA, PARADA, AGORA),
    ).resolves.toEqual({ outcome: 'applied' });
    expect(h.readRun).not.toHaveBeenCalled();

    // A hierarquia: conta primeiro, entrega depois — a mesma da baixa, do
    // pagamento e do cancelamento do pedido.
    expect(h.travas).toEqual(['Bill', 'DeliveryOrder']);
    expect(h.physical.applyEffectsWithin).toHaveBeenCalledTimes(1);
    expect(h.physical.applyEffectsWithin).toHaveBeenCalledWith(
      expect.anything(),
      {
        tenantId: CORRIDA.tenantId,
        branchId: CORRIDA.branchId,
        deliveryId: PARADA,
        // `courier:<id>`, nunca um JWT fabricado: sem e-mail, sem permissao.
        actor: {
          kind: 'COURIER',
          sub: `courier:${CORRIDA.courierId}`,
          tenantId: CORRIDA.tenantId,
          branchId: CORRIDA.branchId,
        },
        source: 'COURIER_LINK',
      },
    );
    // O nucleo roda DEPOIS do CAS que aceitou o fato.
    const claimOrder = (
      h.service as unknown as {
        prisma: { deliveryOrder: { updateMany: jest.Mock } };
      }
    ).prisma.deliveryOrder.updateMany.mock.invocationCallOrder[0];
    expect(
      h.physical.applyEffectsWithin.mock.invocationCallOrder[0],
    ).toBeGreaterThan(claimOrder);
    // Trilha de estoque e avisos, uma vez cada, depois da transacao.
    expect(h.physical.recordStockAudit).toHaveBeenCalledTimes(1);
    expect(h.physical.announce).toHaveBeenCalledTimes(1);
    expect(h.announce).toHaveBeenCalledTimes(1);
  });

  it('parada sem pedido/conta trava so a entrega', async () => {
    const h = cenario({});
    await h.service.reportDelivered(CORRIDA, PARADA, AGORA);
    expect(h.travas).toEqual(['DeliveryOrder']);
    expect(h.physical.applyEffectsWithin).toHaveBeenCalledTimes(1);
  });

  it('no EMPATE com a baixa o nucleo nao roda: a baixa ja passou por ele', async () => {
    const h = cenario({ claim: 0 });
    // O bilhete do empate foi registrado: o relato valeu.
    await expect(
      h.service.reportDelivered(CORRIDA, PARADA, AGORA),
    ).resolves.toEqual({ outcome: 'applied' });
    expect(h.physical.applyEffectsWithin).not.toHaveBeenCalled();
    // O relato continua sendo avisado (auditoria e previsao de volta).
    expect(h.announce).toHaveBeenCalledTimes(1);
  });

  it('o toque REPETIDO nao abre transacao, nao trava e nao chama o nucleo', async () => {
    const h = cenario({
      linha: {
        status: 'DELIVERED',
        courierReportedDeliveredAt: new Date('2026-09-26T19:50:00.000Z'),
      },
    });
    await expect(
      h.service.reportDelivered(CORRIDA, PARADA, AGORA),
    ).resolves.toEqual({ outcome: 'already-applied' });
    expect(h.readRun).not.toHaveBeenCalled();
    expect(h.travas).toEqual([]);
    expect(h.escritas).toEqual([]);
    expect(h.physical.applyEffectsWithin).not.toHaveBeenCalled();
    expect(h.announce).not.toHaveBeenCalled();
  });

  it('conta que mudou entre a leitura e a trava: 409, sem escrita e sem nucleo', async () => {
    const h = cenario({
      linha: { orderId: 'order-1', order: { bill: { id: 'bill-OUTRA' } } },
      bill: { id: 'bill-1', totalCents: 5_080, paidCents: 0 },
    });
    const erro = await recusaDe(
      h.service.reportDelivered(CORRIDA, PARADA, AGORA),
    );
    expect(erro).toBeInstanceOf(ConflictException);
    expect((erro as ConflictException).getResponse()).toMatchObject({
      code: 'DELIVERY_BILL_CHANGED',
    });
    expect(h.escritas).toEqual([]);
    expect(h.physical.applyEffectsWithin).not.toHaveBeenCalled();
    expect(h.announce).not.toHaveBeenCalled();
  });
});

describe('a corrida ouve o relato', () => {
  it('a ultima parada com `runId` carimba a volta prevista na DeliveryRun, uma vez', async () => {
    const { service, corridas } = cenario({ linha: { runId: 'run-9' } });
    await service.reportDelivered(CORRIDA, PARADA, AGORA);
    expect(corridas).toEqual([
      {
        where: {
          id: 'run-9',
          tenantId: CORRIDA.tenantId,
          branchId: CORRIDA.branchId,
          courierId: CORRIDA.courierId,
          // First-write-wins: um relato repetido nao move o horario.
          returnDueAt: null,
        },
        data: { returnDueAt: new Date(AGORA.getTime() + 600 * 1_000) },
      },
    ]);
  });

  it('linha legada (sem `runId`) nao tem corrida a carimbar', async () => {
    const { service, corridas, escritas } = cenario({});
    await service.reportDelivered(CORRIDA, PARADA, AGORA);
    expect(corridas).toEqual([]);
    // A previsao da PARADA continua sendo gravada como sempre.
    expect(escritas.at(-1)?.data).toEqual({
      returnDueAt: new Date(AGORA.getTime() + 600 * 1_000),
    });
  });

  it('sem volta medida nao ha previsao — nem na parada nem na corrida', async () => {
    const { service, corridas, escritas, scheduleRunReturnLeg } = cenario({
      linha: { runId: 'run-9', returnRouteDurationSec: null },
    });
    await service.reportDelivered(CORRIDA, PARADA, AGORA);
    expect(corridas).toEqual([]);
    expect(escritas).toHaveLength(1);
    // A volta desta casa fica PENDENTE e e pedida para depois do commit
    // (Entregas V3 5.3), sem prender o toque.
    expect(scheduleRunReturnLeg).toHaveBeenCalledWith(
      CORRIDA.tenantId,
      CORRIDA.branchId,
      'run-9',
    );
  });

  it('a volta medida no despacho nao pede derivacao nenhuma', async () => {
    const { service, scheduleRunReturnLeg } = cenario({
      linha: { runId: 'run-9' },
    });
    await service.reportDelivered(CORRIDA, PARADA, AGORA);
    expect(scheduleRunReturnLeg).not.toHaveBeenCalled();
  });

  it('"Voltei" carimba courierReportedReturnAt nas corridas DISTINTAS das paradas tocadas, onde ainda nulo', async () => {
    const { service, corridas } = cenario({
      touched: [
        { id: 'a', runId: 'run-1' },
        { id: 'b', runId: 'run-1' },
        // A parada esquecida da corrida anterior, ainda sem retorno confirmado.
        { id: 'c', runId: 'run-0' },
        // Uma linha legada no meio: sem corrida, e nao um erro.
        { id: 'd', runId: null },
      ],
    });
    await service.reportReturn(CORRIDA, AGORA);
    expect(corridas).toEqual([
      {
        where: {
          tenantId: CORRIDA.tenantId,
          branchId: CORRIDA.branchId,
          courierId: CORRIDA.courierId,
          id: { in: ['run-1', 'run-0'] },
          courierReportedReturnAt: null,
        },
        data: { courierReportedReturnAt: AGORA },
      },
    ]);
  });

  it('"Voltei" so com paradas legadas nao toca a DeliveryRun', async () => {
    const { service, corridas } = cenario({
      touched: [{ id: 'a', runId: null }],
    });
    await service.reportReturn(CORRIDA, AGORA);
    expect(corridas).toEqual([]);
  });
});
