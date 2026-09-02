import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  PaymentChargeStatus,
  OrderChannel,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
} from '@prisma/client';
import { BackgroundJobName } from '../background-jobs/background-jobs.types';
import type { AuditLogService } from '../audit/audit.service';
import type { PublicOrderRelease } from '../payments/public-order-release.port';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { PrismaService } from '../database/prisma.service';
import { PublicOrderExpiryService } from './public-order-expiry.service';

/**
 * O PEDIDO PAGO QUE NINGUEM ENTREGOU A LOJA.
 *
 * POR QUE ESTA PROVA PRECISOU EXISTIR. `publicOrderPaymentFirst` passou a nascer
 * LIGADO, e com isso a retencao deixou de ser opcao de poucas filiais e virou o
 * caminho normal de todo pedido pago online. O unico jeito de um ticket retido
 * chegar a loja e `releaseAfterPayment`, chamado logo depois de a cobranca
 * virar `PAID` — e essa chamada NAO propaga erro, de proposito, porque uma
 * falha ali nao pode desfazer um pagamento que ja aconteceu.
 *
 * O preco desse desenho e que a falha fica muda. Se o hub nao estiver ligado,
 * se a chamada estourar, ou se o processo morrer entre a escrita do `PAID` e a
 * liberacao, o cliente pagou e o pedido nunca aparece para ninguem — e nada
 * retentava, porque o reconciliador so revisita cobranca PENDENTE.
 *
 * ESTA SUITE PROVA A DESCOBERTA, que e o codigo novo: quem a varredura escolhe
 * e, principalmente, quem ela NAO escolhe. A entrega em si (`releaseAfterPayment`
 * com CAS, auditoria, tempo real e aceite automatico) ja tem dono e prova
 * proprios; aqui ela e um dublê que registra as chamadas, para que uma falha
 * nesta suite aponte para a consulta e nao para o inbox.
 *
 * CONTRA POSTGRES DE VERDADE, e nao contra um banco de mentira: o recorte usa
 * `expiresAt: { gt: now }`, `releasedToStoreAt: null` e um `IN` sobre cobrancas
 * `PAID` de outra tabela. Um fake escrito a mao concordaria com o que eu
 * acredito que a consulta faz, que e exatamente o erro que esta varredura
 * existe para cobrir.
 */

const T0 = new Date('2026-08-27T12:00:00.000Z');
const horas = (n: number) => new Date(T0.getTime() + n * 3_600_000);

type Cenario = {
  readonly chave: string;
  readonly retido: boolean;
  readonly status: PublicOrderTicketStatus;
  readonly expiraEm: Date;
  readonly cobranca: PaymentChargeStatus | null;
  /**
   * Ha quantos ms (antes de T0) a liberacao commitou sem entregar o efeito —
   * o marcador `releaseEffectsPendingAt`. Ausente = nada pendente.
   */
  readonly efeitoPendenteHa?: number;
  /** A varredura deve LIBERAR (ticket retido com cobranca paga). */
  readonly liberado: boolean;
  /** A varredura deve REENTREGAR o efeito (liberado, aviso perdido). */
  readonly reentregue?: boolean;
  readonly porque: string;
};

const CENARIOS: readonly Cenario[] = [
  {
    chave: 'pago-e-preso',
    retido: true,
    status: PublicOrderTicketStatus.PENDING_REVIEW,
    expiraEm: horas(6),
    cobranca: PaymentChargeStatus.PAID,
    liberado: true,
    porque: 'o caso inteiro: o cliente pagou e a loja nunca viu o pedido',
  },
  {
    chave: 'ainda-nao-pagou',
    retido: true,
    status: PublicOrderTicketStatus.PENDING_REVIEW,
    expiraEm: horas(6),
    cobranca: PaymentChargeStatus.PENDING,
    liberado: false,
    porque: 'QR aberto e nao lido — reter e o comportamento CERTO aqui',
  },
  {
    chave: 'sem-cobranca',
    retido: true,
    status: PublicOrderTicketStatus.PENDING_REVIEW,
    expiraEm: horas(6),
    cobranca: null,
    liberado: false,
    porque: 'nenhum dinheiro foi prometido; nao ha o que provar',
  },
  {
    chave: 'ja-entregue',
    retido: false,
    status: PublicOrderTicketStatus.PENDING_REVIEW,
    expiraEm: horas(6),
    cobranca: PaymentChargeStatus.PAID,
    liberado: false,
    porque: 'ja chegou a loja pelo caminho normal — reentregar e aviso dobrado',
  },
  {
    chave: 'vencido',
    retido: true,
    status: PublicOrderTicketStatus.PENDING_REVIEW,
    expiraEm: horas(-1),
    cobranca: PaymentChargeStatus.PAID,
    liberado: false,
    porque:
      'passou do prazo: esse dinheiro e conciliacao e estorno, nao comida ' +
      'feita horas depois',
  },
  {
    chave: 'ja-decidido',
    retido: true,
    status: PublicOrderTicketStatus.REJECTED,
    expiraEm: horas(6),
    cobranca: PaymentChargeStatus.PAID,
    liberado: false,
    porque: 'a loja ja recusou; dinheiro atrasado nao reabre a decisao dela',
  },
  /*
   * A SEGUNDA DESCOBERTA (02/09/2026): a liberacao que commitou e nao avisou.
   * `releasedToStoreAt` ja esta preenchido — o recorte acima nunca a veria —
   * e o marcador `releaseEffectsPendingAt` e o unico rastro do crash.
   */
  {
    chave: 'liberado-sem-aviso',
    retido: false,
    status: PublicOrderTicketStatus.PENDING_REVIEW,
    expiraEm: horas(6),
    cobranca: PaymentChargeStatus.PAID,
    efeitoPendenteHa: 5 * 60_000,
    liberado: false,
    reentregue: true,
    porque:
      'a liberacao commitou e o processo morreu antes do aviso: o pedido ' +
      'pago esta na fila e ninguem sabe',
  },
  {
    chave: 'liberado-aviso-em-voo',
    retido: false,
    status: PublicOrderTicketStatus.PENDING_REVIEW,
    expiraEm: horas(6),
    cobranca: PaymentChargeStatus.PAID,
    efeitoPendenteHa: 10_000,
    liberado: false,
    reentregue: false,
    porque:
      'dentro da carencia: o vencedor do CAS ainda pode estar entregando ' +
      'noutro processo, e reentregar agora e aviso dobrado',
  },
  {
    chave: 'liberado-sem-aviso-vencido',
    retido: false,
    status: PublicOrderTicketStatus.PENDING_REVIEW,
    expiraEm: horas(-1),
    cobranca: PaymentChargeStatus.PAID,
    efeitoPendenteHa: 5 * 60_000,
    liberado: false,
    reentregue: false,
    porque: 'venceu: e conciliacao e estorno, nao "PEDIDO NOVO" horas depois',
  },
  {
    chave: 'liberado-sem-aviso-decidido',
    retido: false,
    status: PublicOrderTicketStatus.ACCEPTED,
    expiraEm: horas(6),
    cobranca: PaymentChargeStatus.PAID,
    efeitoPendenteHa: 5 * 60_000,
    liberado: false,
    reentregue: false,
    porque:
      'o operador aceitou a mao na janela do crash; avisar de novo e pedido ' +
      'dobrado, e o marcador que sobra e inerte',
  },
];

describe('stranded paid public order release sweep', () => {
  let prisma: PrismaService;
  let servico: PublicOrderExpiryService;
  let tenantId: string;
  let branchId: string;
  let vizinhoTenantId: string;
  let vizinhoBranchId: string;
  const idPorChave = new Map<string, string>();
  const entregues: string[] = [];

  const releaseFalso: PublicOrderRelease = {
    releaseAfterPayment: ({ ticketId }) => {
      entregues.push(ticketId);
      return Promise.resolve();
    },
  };

  const tenantHarness = new TenantIntegrationHarness();

  /*
   * A VARREDURA RODA EM ESCOPO DE SISTEMA, e nao dentro de um tenant.
   *
   * Nao e detalhe de teste: `BackgroundJobProcessor.process` embrulha todo job
   * global em `runWithSystemScope`, e e por isso que a descoberta consegue
   * atravessar tenants. Rodar este metodo dentro de `runInTenant` — que foi a
   * primeira versao desta suite — faz o guarda de tenant filtrar a filial
   * vizinha, e a prova de isolamento passa a nao provar nada: ela verifica que
   * o vizinho nao aparece porque o guarda o escondeu, e nao porque a consulta
   * tem `tenantId` no `where`.
   */
  const varrer = (servicoAlvo: PublicOrderExpiryService) =>
    tenantHarness.tenantContext.runWithSystemScope(
      {
        /*
         * O MESMO ESCOPO DO JOB, palavra por palavra — inclusive o `subject`,
         * que o allowlist exige e confere contra os nomes de job conhecidos.
         * Inventar um nome proprio aqui daria um teste verde num escopo que
         * producao nunca abre.
         */
        name: 'background-job-execution',
        owner: 'BackgroundJobProcessor.process',
        reason: 'Varredura global do reparo, como o job a executa',
        subject: BackgroundJobName.PublicOrderExpire,
      },
      () => servicoAlvo.releaseStrandedPaid(T0),
    );
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      tenantHarness.runInTenant(tenantId, callback),
  };

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }

    prisma = tenantHarness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
    servico = new PublicOrderExpiryService(
      prisma,
      realtimeStub(),
      auditStub(),
      undefined,
      releaseFalso,
    );

    tenantId = randomUUID();
    vizinhoTenantId = randomUUID();
    for (const [id, nome] of [
      [tenantId, 'Stranded Proof'],
      [vizinhoTenantId, 'Stranded Neighbour'],
    ] as const) {
      await tenantHarness.createTenant(prisma, {
        data: { id, name: nome, slug: `stranded-${id.slice(0, 8)}` },
      });
    }

    await tenantFixture.runInTenant(async () => {
      branchId = await seedBranch(tenantId, 'principal');
      for (const cenario of CENARIOS) {
        idPorChave.set(cenario.chave, await seedTicket(branchId, cenario));
      }
    });

    // A VIZINHA: mesmo caso do `pago-e-preso`, noutro tenant. A descoberta
    // agrupa por (tenant, filial) e o trabalho roda com escopo explicito — se
    // algum `where` esquecer uma das duas chaves, ela aparece na contagem de
    // outro tenant e o teste cai.
    await tenantHarness.runInTenant(vizinhoTenantId, async () => {
      vizinhoBranchId = await seedBranch(vizinhoTenantId, 'vizinha');
      idPorChave.set(
        'vizinha',
        await seedTicket(vizinhoBranchId, {
          ...CENARIOS[0],
          chave: 'vizinha',
        }),
      );
    });
  });

  afterAll(async () => {
    for (const alvo of [tenantId, vizinhoTenantId]) {
      await tenantHarness.runInTenant(alvo, async () => {
        await prisma.paymentCharge.deleteMany({ where: { tenantId: alvo } });
        await prisma.publicOrderTicket.deleteMany({
          where: { tenantId: alvo },
        });
        await prisma.branchSettings.deleteMany({ where: { tenantId: alvo } });
        await prisma.branch.deleteMany({ where: { tenantId: alvo } });
        await prisma.tenant.deleteMany({ where: { id: alvo } });
      });
    }
    await prisma.onModuleDestroy();
  });

  it('delivers exactly the paid tickets nobody released', async () => {
    entregues.length = 0;
    const resultado = await varrer(servico);

    const cenarios = [
      ...CENARIOS,
      { chave: 'vizinha', liberado: true, reentregue: false },
    ];
    const liberados = cenarios
      .filter((c) => c.liberado)
      .map((c) => idPorChave.get(c.chave));
    const reentregues = cenarios
      .filter((c) => c.reentregue)
      .map((c) => idPorChave.get(c.chave));
    // As duas descobertas passam pela MESMA porta: quem esta preso e liberado,
    // quem foi liberado sem aviso e reentregue — e a porta nao distingue,
    // porque `releaseAfterPayment` e quem sabe o que falta em cada um.
    expect([...entregues].sort()).toEqual(
      [...liberados, ...reentregues].sort(),
    );
    expect(resultado.released).toBe(liberados.length);
    expect(resultado.redelivered).toBe(reentregues.length);
    expect(resultado.failed).toBe(0);
    // Duas filiais em dois tenants: a descoberta atravessa, o trabalho nao. A
    // filial principal aparece nas duas descobertas e conta uma vez.
    expect(resultado.branches).toBe(2);
  });

  it('never touches a ticket that has no business being released', async () => {
    /*
     * O VALOR DESTA SUITE ESTA AQUI, e nao no caso feliz. Cada uma destas
     * linhas e um jeito diferente de a varredura entregar comida que ninguem
     * pagou, ou de entregar duas vezes o que ja foi entregue uma.
     */
    entregues.length = 0;
    await varrer(servico);
    for (const cenario of CENARIOS.filter(
      (c) => !c.liberado && !c.reentregue,
    )) {
      expect(entregues).not.toContain(idPorChave.get(cenario.chave));
    }
  });

  it('finds nobody when the release port is absent', async () => {
    /*
     * Um processo que nao carrega o storefront (worker de analytics, script de
     * conciliacao) nao tem fila para acender. Devolver zero e o comportamento
     * certo; estourar ali derrubaria o job inteiro de expiracao junto.
     */
    const semPorta = new PublicOrderExpiryService(
      prisma,
      realtimeStub(),
      auditStub(),
    );
    await expect(varrer(semPorta)).resolves.toEqual({
      branches: 0,
      released: 0,
      redelivered: 0,
      failed: 0,
    });
  });

  it('counts a failing branch without stopping the sweep', async () => {
    /*
     * Uma filial que falha nao pode impedir as outras — o pedido pago da filial
     * B vale tanto quanto o da filial A. `failed` existe para que isso apareca
     * na metrica do job em vez de sumir num log.
     */
    const explodindo = new PublicOrderExpiryService(
      prisma,
      realtimeStub(),
      auditStub(),
      undefined,
      {
        releaseAfterPayment: () =>
          Promise.reject(new Error('inbox fora do ar')),
      },
    );
    const resultado = await varrer(explodindo);
    expect(resultado.released).toBe(0);
    expect(resultado.redelivered).toBe(0);
    // Tres, e nao dois: a filial principal falha nas DUAS descobertas (tem um
    // ticket preso E um liberado sem aviso), a vizinha so na primeira. Cada
    // falha conta, porque cada uma e uma passagem que a proxima varredura
    // precisa repetir.
    expect(resultado.failed).toBe(3);
    expect(resultado.branches).toBe(2);
  });

  async function seedBranch(alvo: string, nome: string): Promise<string> {
    const id = randomUUID();
    await prisma.branch.create({
      data: {
        id,
        tenantId: alvo,
        name: `Filial ${nome}`,
        slug: `stranded-${nome}-${id.slice(0, 8)}`,
      },
    });
    return id;
  }

  async function seedTicket(
    filial: string,
    cenario: Pick<
      Cenario,
      | 'chave'
      | 'retido'
      | 'status'
      | 'expiraEm'
      | 'cobranca'
      | 'efeitoPendenteHa'
    >,
  ): Promise<string> {
    const alvo = filial === branchId ? tenantId : vizinhoTenantId;
    const id = randomUUID();
    await prisma.publicOrderTicket.create({
      data: {
        id,
        tenantId: alvo,
        branchId: filial,
        clientRequestId: randomUUID(),
        trackingTokenHash: randomUUID(),
        channel: OrderChannel.TAKEAWAY,
        customerName: `Cliente ${cenario.chave}`,
        customerPhone: '11900000000',
        itemsSnapshot: [],
        subtotalCents: 1_000,
        totalCents: 1_000,
        menuEtag: 'etag-teste',
        expiresAt: cenario.expiraEm,
        sourceIpHash: 'hash-teste',
        paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
        status: cenario.status,
        releasedToStoreAt: cenario.retido ? null : T0,
        releaseEffectsPendingAt:
          cenario.efeitoPendenteHa === undefined
            ? null
            : new Date(T0.getTime() - cenario.efeitoPendenteHa),
      },
    });
    if (cenario.cobranca) {
      await prisma.paymentCharge.create({
        data: {
          tenantId: alvo,
          branchId: filial,
          publicOrderTicketId: id,
          provider: 'mercadopago',
          amountCents: 1_000,
          status: cenario.cobranca,
          createdBy: 'stranded-release-proof',
        },
      });
    }
    return id;
  }
});

function realtimeStub(): RealtimeService {
  return { emitToBranch: jest.fn() } as unknown as RealtimeService;
}

function auditStub(): AuditLogService {
  return {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
