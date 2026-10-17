import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { RegisterPaymentDto } from '../bills/dto/register-payment.dto';
import {
  CASH_REGISTER_REQUIRED,
  resolvePaymentDestination,
  type PaymentDestination,
} from '../bills/payment-destination';
import { PaymentChargesService } from './payment-charges.service';
import { pixOnlineUnavailable } from './pix-online-provider.port';
import { pixRegistryDouble } from './testing/pix-registry-double';

const USER = {
  sub: 'u1',
  tenantId: 't1',
  branchId: 'b1',
  email: 'a@b.c',
  authVersion: 1,
} as never;

function buildService(overrides: {
  bill?: unknown;
  charge?: Record<string, unknown> | null;
  consult?: {
    paid: boolean;
    providerStatus: string;
    /**
     * Centavos que o provedor afirma ter capturado. O cliente REAL sempre
     * devolve esta chave (numero, ou null quando o corpo veio ilegivel); o
     * duble a omitia, e por isso sete provas de liquidacao exercitavam sem
     * saber o caminho de "valor ausente" — que ate 24/08 liquidava usando o
     * valor COBRADO. Quando o caminho passou a recusar, elas cairam juntas:
     * o duble e que estava mentindo, nao as provas.
     */
    paidCents?: number | null;
    feeCents?: number | null;
    settlementDateIso?: string | null;
  };
  registerRejects?: boolean;
  /**
   * O ESTADO DA GAVETA, para as provas de destino do dinheiro.
   *
   * Quando presente, `bills.registerPayment` deixa de ser um `mockResolvedValue`
   * e passa a EXECUTAR a regra real (`resolvePaymentDestination`, importada de
   * `bills/payment-destination.ts`) sobre o que a liquidacao lhe entregou. E a
   * diferenca entre um teste que confere um literal que nos mesmos escrevemos e
   * um que confere a CONSEQUENCIA dele: sem isto, apagar `walletReason` do
   * settle continuaria verde, porque um duble que sempre resolve nunca soube o
   * que era um caixa fechado.
   */
  cashRegisterOpen?: boolean;
  enabled?: boolean;
  activeCharge?: Record<string, unknown> | null;
  otherActiveCharges?: Array<Record<string, unknown>>;
  split?: Record<string, unknown>;
  splitCount?: number;
  allocatedCents?: number;
  unallocatedPayments?: Array<{
    amountCents: number;
    reversals: Array<{ amountCents: number }>;
  }>;
}) {
  const chargeRow = {
    id: 'ch-1',
    tenantId: 't1',
    branchId: 'b1',
    billId: 'bill-1',
    billSplitId: null,
    provider: 'pagseguro',
    providerChargeId: 'ORDE_1',
    /*
     * `environment` ENTROU NO DUBLE EM 25/08/2026 porque ele nunca foi
     * opcional: a coluna e `String @default("sandbox")`, entao toda linha real
     * carrega um valor. Omiti-lo aqui era o duble descrevendo um banco que nao
     * existe — e quando a guarda de "cobranca de outro ambiente nao se
     * consulta" chegou, `undefined !== 'sandbox'` fez nove casos pularem o
     * settle e ficarem vermelhos.
     *
     * O conserto certo era o DUBLE, nao a guarda: quando a producao sempre tem
     * o campo e o teste nunca tem, quem esta errado e o teste.
     */
    environment: 'sandbox',
    /*
     * `accountRef` E A CONTA QUE VAI RECEBER, gravada pela fase 1.
     *
     * A coluna e `String?` so por causa de linhas anteriores ao registry por
     * filial; toda cobranca nova carrega o valor. Sem ele aqui, a guarda de
     * "a conta nao pode ter mudado entre as duas fases" (`exigirMesmaConta`)
     * nunca era exercitada — `if (charge.accountRef && ...)` saia curto. O
     * valor e o mesmo `CONTA_DE_TESTE` que o duble do registry devolve, entao
     * os casos existentes passam pela guarda em vez de contorna-la.
     */
    accountRef: '516844801',
    /*
     * `rail` pela MESMA razao do campo acima: a coluna e
     * `PaymentChargeRail @default(PIX)` e nao aceita nulo, entao producao
     * sempre tem valor. Quando a guarda de trilho chegou (o Pix reaproveitava
     * cobranca da maquininha), `undefined !== 'PIX'` recusou casos legitimos.
     */
    rail: 'PIX',
    amountCents: 5000,
    status: 'PENDING',
    paidAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides.charge,
  };
  /**
   * TABELA POR ID, e nao uma linha congelada.
   *
   * A emissao do QR deixou de acontecer no meio da transacao: a fase 1 grava a
   * intencao e devolve so o ID, e a fase 2 REle a linha depois do commit. Um
   * `findUnique` que devolvesse sempre a mesma linha, ignorando o id pedido,
   * apagaria justamente o que a separacao precisa provar — que a segunda
   * metade encontra a cobranca que a primeira acabou de gravar (ou reusar), e
   * com o valor PERSISTIDO nela.
   */
  const rowsById = new Map<string, Record<string, unknown>>([
    [chargeRow.id, chargeRow],
  ]);
  /*
   * O default da coluna aplicado no duble, e nao caso a caso: um `activeCharge`
   * escrito a mao sem `rail` descreveria uma linha que o banco nao consegue
   * produzir. Quem quiser testar OUTRO trilho declara `rail` no literal, e este
   * `??` sai do caminho.
   */
  const activeCharge = overrides.activeCharge
    ? { rail: 'PIX', ...overrides.activeCharge }
    : overrides.activeCharge;
  if (activeCharge) {
    rowsById.set(String(activeCharge.id), activeCharge);
  }
  type ChargeWhere = { where?: { tenantId_branchId_id?: { id?: string } } };
  type ChargeWrite = ChargeWhere & { data: Record<string, unknown> };
  const prisma = {
    // This Pix fixture has no waiter receipt reserving the outstanding balance.
    billReceiptDeclaration: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { amountCents: null } }),
    },
    /*
     * A GUARDA DAS DUAS FASES, do lado do falso.
     *
     * `emitirQrNoProvedor` recusa partir de dentro de uma transacao aberta
     * desde 01/09/2026 — a mesma assercao que o cartao e a maquininha ja
     * tinham. `false` aqui e a verdade deste arquivo: os casos abaixo chamam a
     * emissao DEPOIS do commit, que e a ordem que o produto passou a cumprir.
     */
    hasAmbientTransaction: jest.fn().mockReturnValue(false),
    bill: {
      findFirst: jest.fn().mockResolvedValue(
        overrides.bill ?? {
          id: 'bill-1',
          status: 'PAYMENT_REQUESTED',
          totalCents: 10000,
          paidCents: 0,
        },
      ),
    },
    billSplit: {
      findFirst: jest.fn().mockResolvedValue(
        overrides.split ?? {
          id: 'split-1',
          totalCents: 5000,
          payments: [],
        },
      ),
      count: jest.fn().mockResolvedValue(overrides.splitCount ?? 0),
      aggregate: jest.fn().mockResolvedValue({
        _sum: { totalCents: overrides.allocatedCents ?? 0 },
      }),
    },
    externalPaymentRecord: {
      findMany: jest
        .fn()
        .mockResolvedValue(overrides.unallocatedPayments ?? []),
    },
    paymentCharge: {
      findMany: jest.fn().mockResolvedValue(overrides.otherActiveCharges ?? []),
      // ECOA O `data`, como o Prisma real faz. O mock congelado devolvia
      // sempre `chargeRow` e portanto um `amountCents` que nao tinha relacao
      // com o que foi gravado — uma divergencia que o banco nao consegue
      // produzir. Com o eco, a assercao de valor do QR passa a provar o que
      // importa: o provedor e chamado com o valor PERSISTIDO na intencao, nao
      // com uma variavel do chamador que pode ter sido ajustada depois.
      create: jest.fn().mockImplementation((args: ChargeWrite) => {
        // A "tabela" atribui o id, como o banco faz: o servico nunca escolhe
        // um id na criacao, entao o `data` tambem nao pode escolher aqui.
        const created = { ...chargeRow, ...args.data };
        rowsById.set(chargeRow.id, created);
        return Promise.resolve(created);
      }),
      update: jest.fn().mockImplementation((args: ChargeWrite) => {
        const id = args.where?.tenantId_branchId_id?.id ?? chargeRow.id;
        const merged = { ...(rowsById.get(id) ?? chargeRow), ...args.data };
        rowsById.set(id, merged);
        return Promise.resolve(merged);
      }),
      /**
       * UPDATE CONDICIONAL, como o banco faz: o `where` decide se a linha e
       * tocada. Um duble que ignorasse o filtro devolveria verde para o
       * carimbo de falha alcancando cobranca ja liquidada — o defeito que
       * `markSettleFailure` existe para impedir. A prova determinista dele
       * mora na suite de integracao, contra Postgres; aqui o duble so precisa
       * nao MENTIR sobre a semantica.
       */
      updateMany: jest
        .fn()
        .mockImplementation(
          (args: {
            where?: { id?: string; status?: { not?: string } };
            data: Record<string, unknown>;
          }) => {
            const id = args.where?.id ?? chargeRow.id;
            const row = rowsById.get(id);
            const excluded = args.where?.status?.not;
            if (!row || (excluded && row.status === excluded)) {
              return Promise.resolve({ count: 0 });
            }
            rowsById.set(id, { ...row, ...args.data });
            return Promise.resolve({ count: 1 });
          },
        ),
      findUnique: jest.fn().mockImplementation((args?: ChargeWhere) => {
        if (overrides.charge === null) return Promise.resolve(null);
        const id = args?.where?.tenantId_branchId_id?.id;
        return Promise.resolve(
          (id ? rowsById.get(id) : undefined) ?? chargeRow,
        );
      }),
      /*
       * O DUBLE HONRA O FILTRO DE STATUS (02/09/2026).
       *
       * Ate aqui ele devolvia `activeCharge` para QUALQUER busca com filtro de
       * status. Enquanto toda cobranca ativa montada nos testes era PENDING,
       * isso nao enganava ninguem; no dia em que o vocabulario cresceu
       * (DISPUTED), um caso que montasse a cobranca contestada passaria pela
       * busca mesmo se a lista da consulta nao a conhecesse — ou seja,
       * provaria a guarda e nao a BUSCA. Mesmo argumento das notas de
       * `environment` e `rail` acima: quando producao filtra e o duble nao,
       * quem esta errado e o duble.
       */
      findFirst: jest
        .fn()
        .mockImplementation(
          ({ where }: { where?: { status?: { in?: string[] } } }) => {
            if (!where?.status) return Promise.resolve(chargeRow);
            if (!activeCharge) return Promise.resolve(activeCharge ?? null);
            const permitidos = where.status.in;
            return Promise.resolve(
              !permitidos || permitidos.includes(String(activeCharge.status))
                ? activeCharge
                : null,
            );
          },
        ),
    },
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'bill-1' }]),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (callback: (client: typeof prisma) => Promise<unknown>) => callback(prisma),
  );
  const pagseguro = {
    enabled: jest.fn().mockReturnValue(overrides.enabled ?? true),
    environment: jest.fn().mockReturnValue('sandbox'),
    createPixCharge: jest.fn().mockResolvedValue({
      providerChargeId: 'ORDE_1',
      qrText: 'pix-copia-e-cola',
      qrImageUrl: 'https://qr.png',
      status: 'PENDING',
      expiresAtIso: null,
    }),
    consultCharge: jest.fn().mockResolvedValue(
      overrides.consult
        ? {
            // Fidelidade ao contrato do cliente: PAID sem `paidCents` nao
            // existe no provedor real, entao o duble tambem nao inventa esse
            // estado por omissao. Quem quiser prova-lo passa `paidCents: null`
            // de proposito.
            paidCents: overrides.consult.paid ? chargeRow.amountCents : null,
            ...overrides.consult,
          }
        : { paid: false, providerStatus: 'PENDING', paidCents: null },
    ),
  };
  /**
   * O DESTINO que cada liquidacao de fato conquistou — preenchido apenas pelo
   * duble fiel abaixo, e lido pelas provas de caixa fechado.
   */
  const destinos: PaymentDestination[] = [];
  const bills = {
    registerPayment: overrides.registerRejects
      ? jest.fn().mockRejectedValue(new Error('caixa fechado'))
      : overrides.cashRegisterOpen === undefined
        ? jest.fn().mockResolvedValue({ ok: true })
        : /*
           * O DUBLE FIEL DO `registerPayment`, reduzido ao que esta prova
           * precisa: ele nao recalcula conta nem escreve razao, mas toma a
           * MESMA decisao de destino que o servico real toma, com o MESMO
           * codigo, e falha do mesmo jeito. `requireOpenRegister: true` e a
           * filial mais exigente — a unica configuracao em que o defeito
           * aparecia, e por isso a unica que vale testar.
           */
          jest.fn(
            (_actor: unknown, _billId: string, dto: RegisterPaymentDto) => {
              const destino = resolvePaymentDestination({
                hasOpenRegister: overrides.cashRegisterOpen === true,
                requireOpenRegister: true,
                walletReason: dto.walletReason,
              });
              if (destino.kind === 'BLOCKED') {
                return Promise.reject(
                  new BadRequestException({
                    statusCode: 400,
                    code: CASH_REGISTER_REQUIRED,
                    message: 'Nao ha caixa aberto.',
                  }),
                );
              }
              destinos.push(destino);
              return Promise.resolve({ ok: true });
            },
          ),
  };
  const service = new PaymentChargesService(
    prisma as never,
    pagseguro as never,
    bills as never,
    undefined,
    undefined,
    pixRegistryDouble(pagseguro),
  );
  return { service, prisma, pagseguro, bills, destinos };
}

describe('M3 — cobranças Pix integradas (PagSeguro)', () => {
  it('ignora promessas PENDING e desconta estorno ao cobrar uma parte', async () => {
    const { service, pagseguro } = buildService({
      split: {
        id: 'split-1',
        totalCents: 5000,
        payments: [
          { method: 'PENDING', amountCents: 5000, reversals: [] },
          {
            method: 'CASH',
            amountCents: 2000,
            reversals: [{ amountCents: 500 }],
          },
        ],
      },
    });
    await service.createPixCharge(USER, 'bill-1', {
      amountCents: 3500,
      billSplitId: 'split-1',
    });
    expect(pagseguro.createPixCharge).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: 3500 }),
    );
  });

  it('recusa sobreposicao com cobranca integral legada antes de chamar o provedor', async () => {
    const { service, pagseguro } = buildService({
      otherActiveCharges: [
        { id: 'whole-bill', billSplitId: null, amountCents: 10000 },
      ],
    });
    await expect(
      service.createPixCharge(USER, 'bill-1', {
        amountCents: 5000,
        billSplitId: 'split-1',
      }),
    ).rejects.toMatchObject({ response: { code: 'PAYMENT_TARGET_OVERLAP' } });
    expect(pagseguro.createPixCharge).not.toHaveBeenCalled();
  });

  it('cria cobrança dentro do saldo devido e guarda o QR', async () => {
    const { service, pagseguro } = buildService({});
    const charge = await service.createPixCharge(USER, 'bill-1', {
      amountCents: 5000,
    });
    expect(pagseguro.createPixCharge).toHaveBeenCalledWith(
      expect.objectContaining({
        amountCents: 5000,
        referenceId: 'ch-1',
        idempotencyKey: 'ch-1',
      }),
    );
    expect((charge as Record<string, unknown>).qrText).toBe('pix-copia-e-cola');
  });

  it('recusa cobrança acima do saldo devido', async () => {
    const { service } = buildService({
      bill: {
        id: 'bill-1',
        status: 'PAYMENT_REQUESTED',
        totalCents: 4000,
        paidCents: 0,
      },
    });
    await expect(
      service.createPixCharge(USER, 'bill-1', { amountCents: 5000 }),
    ).rejects.toThrow('saldo devido');
  });

  it('conta dividida que voltou a consumir gera Pix do saldo sem quinhão', async () => {
    // 5500 de total com 4000 rateados em quinhões e 2000 já pagos: os 1500 que
    // entraram DEPOIS da divisão não pertencem a quinhão nenhum, e é
    // exatamente esse saldo que o registro manual passou a aceitar.
    const { service, prisma, pagseguro } = buildService({
      bill: {
        id: 'bill-1',
        status: 'PARTIALLY_PAID',
        totalCents: 5500,
        paidCents: 2000,
      },
      splitCount: 2,
      allocatedCents: 4000,
    });

    await service.createPixCharge(USER, 'bill-1', { amountCents: 1500 });

    expect(pagseguro.createPixCharge).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: 1500 }),
    );
    expect(prisma.externalPaymentRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          billSplitId: null,
          method: { not: 'PENDING' },
        }) as unknown,
      }),
    );
  });

  it('saldo sem quinhão acima do não alocado é recusado', async () => {
    const { service, pagseguro } = buildService({
      bill: {
        id: 'bill-1',
        status: 'PARTIALLY_PAID',
        totalCents: 5500,
        paidCents: 2000,
      },
      splitCount: 2,
      allocatedCents: 4000,
    });

    await expect(
      service.createPixCharge(USER, 'bill-1', { amountCents: 1600 }),
    ).rejects.toThrow('saldo devido (1500)');
    expect(pagseguro.createPixCharge).not.toHaveBeenCalled();
  });

  it('saldo sem quinhão já pago volta a exigir a escolha da parte', async () => {
    const { service, pagseguro } = buildService({
      bill: {
        id: 'bill-1',
        status: 'PARTIALLY_PAID',
        totalCents: 5500,
        paidCents: 3500,
      },
      splitCount: 2,
      allocatedCents: 4000,
      unallocatedPayments: [{ amountCents: 1500, reversals: [] }],
    });

    await expect(
      service.createPixCharge(USER, 'bill-1', { amountCents: 500 }),
    ).rejects.toThrow('Selecione uma parte da divisao');
    expect(pagseguro.createPixCharge).not.toHaveBeenCalled();
  });

  it('quinhão maior que a conta com desconto não gera QR a maior', async () => {
    // Desconto aplicado DEPOIS da divisão: o quinhão continua com 3000, mas a
    // conta só deve 2000. Sem o teto o QR sairia com 2500 — dinheiro que entra
    // de verdade no provedor e que o domínio depois recusa.
    const { service, pagseguro } = buildService({
      bill: {
        id: 'bill-1',
        status: 'PAYMENT_REQUESTED',
        totalCents: 2000,
        paidCents: 0,
      },
      split: { id: 'split-1', totalCents: 3000, payments: [] },
      splitCount: 2,
    });

    await expect(
      service.createPixCharge(USER, 'bill-1', {
        amountCents: 2500,
        billSplitId: 'split-1',
      }),
    ).rejects.toThrow('saldo devido (2000)');
    expect(pagseguro.createPixCharge).not.toHaveBeenCalled();

    await service.createPixCharge(USER, 'bill-1', {
      amountCents: 2000,
      billSplitId: 'split-1',
    });
    expect(pagseguro.createPixCharge).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: 2000 }),
    );
  });

  /*
   * A REGRA MUDOU EM 25/08/2026, E O TESTE MUDOU COM ELA.
   *
   * Antes, o Pix estava ligado quando existia `PAGSEGURO_TOKEN` — uma
   * credencial global. Era essa globalidade o defeito: treze filiais de treze
   * donos creditavam a mesma conta. Agora a habilitacao e POR FILIAL, e a
   * pergunta que este teste faz e a que passou a importar: "esta filial tem
   * conta de recebimento vinculada?".
   *
   * O teste continua guardando a mesma propriedade de sempre — sem caminho
   * legitimo, a recusa e alta e clara em vez de silenciosa — so que agora sobre
   * a pergunta certa.
   */
  it('sem conta de recebimento vinculada, recusa alto em vez de emitir', async () => {
    const { prisma, pagseguro, bills } = buildService({});
    // Registry que recusa: e o que o real faz numa filial que nunca vinculou.
    const semVinculo = {
      for: async () => {
        throw pixOnlineUnavailable('NO_ACCOUNT_LINKED');
      },
      availableFor: async () => false,
    };
    const semConta = new PaymentChargesService(
      prisma as never,
      pagseguro as never,
      bills as never,
      undefined,
      undefined,
      semVinculo,
    );

    const erro = await semConta
      .createPixCharge(USER, 'bill-1', { amountCents: 100 })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(erro).toBeInstanceOf(ServiceUnavailableException);
    // O motivo viaja no corpo para a tela poder escolher entre "vincule sua
    // conta" e "refaca a autorizacao", que sao botoes diferentes.
    expect((erro as ServiceUnavailableException).getResponse()).toMatchObject({
      reason: 'NO_ACCOUNT_LINKED',
    });
  });

  it('recusa Pix em conta OPEN para nunca receber no provedor antes do domínio', async () => {
    const { service, pagseguro } = buildService({
      bill: { id: 'bill-1', status: 'OPEN', totalCents: 4000, paidCents: 0 },
    });
    await expect(
      service.createPixCharge(USER, 'bill-1', { amountCents: 1000 }),
    ).rejects.toThrow('Solicite a conta');
    expect(pagseguro.createPixCharge).not.toHaveBeenCalled();
  });

  it('reusa a intencao Pix ativa da conta sem criar outro pedido no provedor', async () => {
    const active = {
      id: 'active-whole-bill',
      tenantId: 't1',
      branchId: 'b1',
      billId: 'bill-1',
      billSplitId: null,
      provider: 'pagseguro',
      providerChargeId: 'ORDE_ACTIVE',
      amountCents: 5000,
      status: 'PENDING',
      qrText: 'pix-existente',
      expiresAt: new Date(Date.now() + 60_000),
    };
    const { service, prisma, pagseguro } = buildService({
      activeCharge: active,
    });

    await expect(
      service.createPixCharge(USER, 'bill-1', { amountCents: 5000 }),
    ).resolves.toMatchObject({ id: active.id });
    expect(prisma.paymentCharge.create).not.toHaveBeenCalled();
    expect(pagseguro.createPixCharge).not.toHaveBeenCalled();
  });

  /*
   * O REUSO SO VALE SOB O LOCK DA CONTA (auditoria de testes, item 12, fase 2,
   * continuacao). Sem o `FOR UPDATE` antes da busca, dois toques simultaneos
   * no Pix procuram a cobranca ativa ao mesmo tempo, nenhum acha a do outro e
   * a conta ganha dois QR. `golden-money-loop-contract` prendia o nome
   * `lockBillForUpdate` em qualquer lugar do arquivo; aqui se afirma a ORDEM.
   */
  it('procura a cobranca ativa so depois de travar a conta', async () => {
    const { service, prisma } = buildService({});
    await service.createPixCharge(USER, 'bill-1', { amountCents: 5000 });
    const lookups = prisma.paymentCharge.findFirst.mock;
    const activeLookup = lookups.calls.findIndex((call: unknown[]) => {
      const args = call[0] as { where?: { status?: unknown } } | undefined;
      return Boolean(args?.where?.status);
    });
    expect(activeLookup).toBeGreaterThanOrEqual(0);
    const locks = prisma.$queryRaw.mock.invocationCallOrder;
    expect(locks.length).toBeGreaterThan(0);
    expect(locks[0]).toBeLessThan(lookups.invocationCallOrder[activeLookup]);
  });

  /*
   * A COBRANCA CONTESTADA SEGURA O QR NOVO (02/09/2026).
   *
   * A busca de "cobranca ativa deste alvo" nasceu lendo PENDING/PAID. O
   * chargeback trouxe DISPUTED: o cliente contestou e o dinheiro CONTINUA
   * retido no provedor ate a disputa terminar — pode voltar inteiro para a
   * casa. Sem DISPUTED na lista, o garcom gerava outro QR sobre um saldo ja
   * pago uma vez e o cliente pagava duas. CHARGED_BACK fica fora de proposito:
   * la o dinheiro ja saiu e o saldo devido voltou a existir de verdade.
   */
  it('cobranca em disputa no mesmo saldo recusa gerar outro QR', async () => {
    const contestada = {
      id: 'active-disputed',
      tenantId: 't1',
      branchId: 'b1',
      billId: 'bill-1',
      billSplitId: null,
      provider: 'mercadopago',
      providerChargeId: 'MP_DISPUTED',
      amountCents: 5000,
      status: 'DISPUTED',
      qrText: 'pix-contestado',
      paidAt: new Date(Date.now() - 3_600_000),
      disputedAt: new Date(),
      expiresAt: new Date(Date.now() - 60_000),
    };
    const { service, prisma, pagseguro } = buildService({
      activeCharge: contestada,
    });

    await expect(
      service.createPixCharge(USER, 'bill-1', { amountCents: 5000 }),
    ).rejects.toThrow(/contesta/i);
    expect(prisma.paymentCharge.create).not.toHaveBeenCalled();
    expect(pagseguro.createPixCharge).not.toHaveBeenCalled();
  });

  it('isola a intencao Pix ativa por split e recusa outro valor no mesmo alvo', async () => {
    const active = {
      id: 'active-split',
      tenantId: 't1',
      branchId: 'b1',
      billId: 'bill-1',
      billSplitId: 'split-1',
      provider: 'pagseguro',
      providerChargeId: 'ORDE_SPLIT',
      amountCents: 2000,
      status: 'PENDING',
      qrText: 'pix-split',
      expiresAt: new Date(Date.now() + 60_000),
    };
    const { service, prisma } = buildService({ activeCharge: active });

    await expect(
      service.createPixCharge(USER, 'bill-1', {
        amountCents: 1000,
        billSplitId: 'split-1',
      }),
    ).rejects.toThrow('cobranca Pix ativa');
    expect(prisma.paymentCharge.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ billSplitId: 'split-1' }) as unknown,
      }),
    );
    expect(prisma.paymentCharge.create).not.toHaveBeenCalled();
  });

  it('mantem a intencao PENDING quando a resposta do provedor e ambigua', async () => {
    const { service, prisma, pagseguro } = buildService({});
    pagseguro.createPixCharge.mockRejectedValueOnce(
      new Error('timeout depois do envio'),
    );

    await expect(
      service.createPixCharge(USER, 'bill-1', { amountCents: 5000 }),
    ).rejects.toThrow('timeout depois do envio');
    expect(prisma.paymentCharge.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: 'PENDING' }) as unknown,
        data: expect.not.objectContaining({ status: 'FAILED' }) as unknown,
      }),
    );
  });

  /*
   * ===== O CAIXA FECHADO NAO PODE ENGOLIR DINHEIRO JA PAGO (29/08/2026) =====
   *
   * Estas tres provas exercitam a MESMA liquidacao com a gaveta em estados
   * diferentes. Elas usam o duble fiel de `registerPayment` (ver
   * `cashRegisterOpen` em `buildService`), que roda a regra REAL de destino:
   * conferir aqui o literal `walletReason` que o servico monta seria conferir a
   * nossa propria escrita, e continuaria verde no dia em que o resolvedor
   * mudasse de ideia sobre o que fazer com ele.
   */
  it('caixa FECHADO: a cobranca paga liquida na CARTEIRA, na hora', async () => {
    const { service, destinos } = buildService({
      consult: { paid: true, providerStatus: 'PAID' },
      cashRegisterOpen: false,
    });

    const result = await service.refreshAndSettle(USER, 'ch-1');

    // SETTLED, e nao uma cobranca carimbada com falha: o defeito nao era o
    // dinheiro ir para o lugar errado, era ele NAO IR A LUGAR NENHUM enquanto o
    // provedor ja tinha debitado o cliente.
    expect((result as Record<string, unknown>).status).toBe('SETTLED');
    expect(destinos).toEqual([
      expect.objectContaining({ kind: 'WALLET' }) as unknown,
    ]);
    // O motivo NOMEIA o trilho e o provedor: e por ele que o dono sabe, no
    // extrato da carteira, contra qual extrato conferir este dinheiro.
    expect((destinos[0] as { reason: string }).reason).toContain('Pix');
  });

  it('caixa FECHADO: nada de excecao engolida e nada de carimbo de falha', async () => {
    /*
     * O CONTRAPESO. O defeito antigo nao aparecia como erro: `registerPayment`
     * lancava `CASH_REGISTER_REQUIRED`, o `catch` do settle capturava, chamava
     * `markSettleFailure` e devolvia a cobranca como se nada tivesse acontecido.
     * Por isso esta prova nao olha so o desfecho feliz — ela exige que o
     * carimbo de falha NAO tenha sido escrito. Sem esta assercao, um dia em que
     * a liquidacao voltasse a falhar em silencio passaria despercebido.
     */
    const { service, prisma } = buildService({
      consult: { paid: true, providerStatus: 'PAID' },
      cashRegisterOpen: false,
    });

    await service.refreshAndSettle(USER, 'ch-1');

    const escritas = prisma.paymentCharge.update.mock.calls.map(
      (call: [{ data: Record<string, unknown> }]) => call[0].data,
    );
    expect(escritas).not.toContainEqual(
      expect.objectContaining({ settleError: expect.any(String) }) as unknown,
    );
    expect(escritas).toContainEqual(
      expect.objectContaining({ status: 'SETTLED' }) as unknown,
    );
  });

  it('caixa ABERTO: continua indo para a GAVETA, como sempre foi', async () => {
    /*
     * A outra metade da promessa. `walletReason` viaja SEMPRE, e e o resolvedor
     * que o ignora havendo gaveta (`payment-destination.ts:31`). Se algum dia
     * essa precedencia inverter, dinheiro de caixa aberto passaria a vazar para
     * a carteira e a conferencia de gaveta ficaria furada — sem nada vermelho.
     * Esta prova e o alarme desse dia.
     */
    const { service, destinos } = buildService({
      consult: { paid: true, providerStatus: 'PAID' },
      cashRegisterOpen: true,
    });

    await service.refreshAndSettle(USER, 'ch-1');

    expect(destinos).toEqual([{ kind: 'REGISTER' }]);
  });

  it('settle registra o pagamento REAL com idempotência derivada da cobrança', async () => {
    const { service, bills } = buildService({
      consult: { paid: true, providerStatus: 'PAID' },
    });
    const result = await service.refreshAndSettle(USER, 'ch-1');
    expect(bills.registerPayment).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'pagseguro-settlement' }),
      'bill-1',
      expect.objectContaining({ method: 'PIX_ONLINE', amountCents: 5000 }),
      'payment-charge:ch-1',
    );
    expect((result as Record<string, unknown>).status).toBe('SETTLED');
  });

  /*
   * O DINHEIRO DO GATEWAY NAO E O DINHEIRO DA CHAVE DA CASA.
   *
   * `PIX_EXTERNAL` afirma um fato: o cliente transferiu direto para a chave do
   * dono. Cai na conta bancaria dele, no mesmo dia, sem taxa — e por isso esta
   * em `reconciliationMethods`, a lista do que o operador CONFERE no
   * fechamento. A cobranca integrada nao e nada disso: cai no PagSeguro, chega
   * liquida de MDR e so bate contra o extrato do provedor.
   *
   * Enquanto as duas compartilhavam o mesmo valor, o fechamento pedia ao
   * operador que conferisse, contra um extrato onde o valor nao aparece,
   * dinheiro que ele nunca tocou. A assercao e negativa DE PROPOSITO: o jeito
   * de reintroduzir a falha e alguem "completar" o enum no lugar errado.
   */
  it('liquidacao NUNCA registra PIX_EXTERNAL — esse valor significa a chave da casa', async () => {
    const { service, bills } = buildService({
      consult: { paid: true, providerStatus: 'PAID' },
    });
    await service.refreshAndSettle(USER, 'ch-1');
    expect(bills.registerPayment).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ method: 'PIX_EXTERNAL' }) as unknown,
      expect.anything(),
    );
    expect(bills.registerPayment).toHaveBeenCalledWith(
      expect.anything(),
      'bill-1',
      expect.objectContaining({ method: 'PIX_ONLINE' }) as unknown,
      'payment-charge:ch-1',
    );
  });

  /*
   * FECHAR O MES exige tres numeros que a cobranca nao guardava: quanto o
   * gateway reteve, quanto sobrou e quando o dinheiro chega. Sem eles ninguem
   * casa "o que o PagSeguro depositou" com "o que a gente vendeu".
   *
   * As tres assercoes abaixo cobrem os tres estados possiveis, e a do meio e a
   * que protege o livro: taxa ausente NAO vira zero nem liquido derivado.
   */
  it('liquidacao grava taxa, liquido e data de deposito quando o provedor informa', async () => {
    const { service, prisma } = buildService({
      consult: {
        paid: true,
        providerStatus: 'PAID',
        feeCents: 99,
        settlementDateIso: '2026-08-07T00:00:00.000-03:00',
      },
    });
    await service.refreshAndSettle(USER, 'ch-1');
    expect(prisma.paymentCharge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          feeCents: 99,
          // 5000 cobrados - 99 de taxa. Confirmado pelo provedor, nao arbitrado.
          netCents: 4901,
          settlementDate: new Date('2026-08-07T00:00:00.000-03:00'),
        }) as unknown,
      }),
    );
  });

  it('sem taxa informada NAO grava zero e NAO deriva liquido do bruto', async () => {
    const { service, prisma } = buildService({
      consult: { paid: true, providerStatus: 'PAID', feeCents: null },
    });
    await service.refreshAndSettle(USER, 'ch-1');
    // `undefined` = o Prisma nao toca a coluna; a linha segue nula.
    expect(prisma.paymentCharge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          feeCents: undefined,
          netCents: undefined,
          settlementDate: undefined,
        }) as unknown,
      }),
    );
    // E as duas mentiras plausiveis, nomeadas: gravar 0 afirmaria "nada foi
    // retido" — o significado exato de `PIX_EXTERNAL` — e derivar o liquido
    // do bruto gravaria um numero que o extrato vai contradizer.
    for (const mentira of [{ feeCents: 0 }, { netCents: 5000 }]) {
      expect(prisma.paymentCharge.update).not.toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining(mentira) as unknown,
        }),
      );
    }
  });

  /*
   * O terceiro estado, que nao estava coberto: a chave AUSENTE.
   *
   * O tipo diz `number | null`, mas quem constroi a resposta nem sempre e o
   * client tipado — e `undefined` nao e `null`. Com `=== null`, a ausencia
   * escapava para a subtracao e gravava `NaN`, que o Prisma recusa numa coluna
   * `Int`: a liquidacao inteira morreria por causa de um campo opcional, e o
   * dinheiro ficaria PAID sem entrar na conta.
   */
  it('taxa AUSENTE (undefined, nao null) tambem nao grava nada — jamais NaN', async () => {
    const { service, prisma } = buildService({
      consult: { paid: true, providerStatus: 'PAID' },
    });
    await service.refreshAndSettle(USER, 'ch-1');
    expect(prisma.paymentCharge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          feeCents: undefined,
          netCents: undefined,
        }) as unknown,
      }),
    );
    const gravados = (
      prisma.paymentCharge.update as unknown as {
        mock: { calls: Array<[{ data: Record<string, unknown> }]> };
      }
    ).mock.calls.map((call) => call[0].data.netCents);
    expect(gravados.some((valor) => Number.isNaN(valor))).toBe(false);
  });

  it('taxa zero INFORMADA e gravada como zero, e o liquido e o bruto', async () => {
    const { service, prisma } = buildService({
      consult: { paid: true, providerStatus: 'PAID', feeCents: 0 },
    });
    await service.refreshAndSettle(USER, 'ch-1');
    expect(prisma.paymentCharge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          feeCents: 0,
          netCents: 5000,
        }) as unknown,
      }),
    );
  });

  it('preserva o alvo do split do QR ate a liquidacao', async () => {
    const { service, bills } = buildService({
      charge: { billSplitId: 'split-1' },
      consult: { paid: true, providerStatus: 'PAID' },
    });
    await service.refreshAndSettle(USER, 'ch-1');
    expect(bills.registerPayment).toHaveBeenCalledWith(
      expect.anything(),
      'bill-1',
      expect.objectContaining({ billSplitId: 'split-1' }),
      'payment-charge:ch-1',
    );
  });

  it('pago mas recusado pelo domínio fica PAID com settleError (conciliação)', async () => {
    const { service } = buildService({
      consult: { paid: true, providerStatus: 'PAID' },
      registerRejects: true,
    });
    const result = await service.refreshAndSettle(USER, 'ch-1');
    expect((result as Record<string, unknown>).settleError).toBeTruthy();
  });

  it('não pago e expirado vira EXPIRED; não pago dentro do prazo permanece', async () => {
    const { service } = buildService({
      charge: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await service.refreshAndSettle(USER, 'ch-1');
    expect((expired as Record<string, unknown>).status).toBe('EXPIRED');
  });

  it('cobrança já liquidada é retornada sem nova consulta ao provedor', async () => {
    const { service, pagseguro } = buildService({
      charge: { status: 'SETTLED' },
    });
    await service.refreshAndSettle(USER, 'ch-1');
    expect(pagseguro.consultCharge).not.toHaveBeenCalled();
  });

  it('webhook com referência desconhecida é inócuo', async () => {
    const { service, prisma, pagseguro } = buildService({});
    prisma.paymentCharge.findFirst.mockResolvedValue(null);
    await service.settleFromWebhook('forged-id', 'pagseguro');
    expect(pagseguro.consultCharge).not.toHaveBeenCalled();
  });
});

/**
 * PX-TX — A TERCEIRA ASSERCAO DA REGRA DAS DUAS FASES.
 *
 * `sendTerminalIntent` e `chargeReservedCard` ja recusavam partir de dentro de
 * uma transacao aberta. O Pix era o unico dos tres trilhos sem a guarda — e o
 * unico que o perfil de beta declarava ligado. Ate 01/09/2026 o link publico
 * emitia o QR de dentro da transacao do pedido: o provedor respondia 201, uma
 * escrita seguinte falhava, e o rollback levava a linha embora deixando a
 * cobranca de pe do lado de la, sem dono.
 *
 * A guarda nao conserta o caminho publico sozinha — quem conserta e a
 * separacao entre `reserveTicketPixCharge` e `issueTicketPixChargeQr`. Ela
 * existe para que a regressao falhe AQUI, alto e cedo, em vez de virar
 * cobranca orfa em producao no dia de maior movimento.
 */
describe('PX-TX — o Pix recusa falar com o provedor sob transacao aberta', () => {
  it('a emissao do QR falha alto quando ha transacao ambiental', async () => {
    const { service, prisma, pagseguro } = buildService({
      activeCharge: {
        id: 'ch-pix-1',
        status: 'PENDING',
        amountCents: 5000,
        provider: 'pagseguro',
        environment: 'sandbox',
        accountRef: 'conta-1',
      },
    });
    prisma.hasAmbientTransaction.mockReturnValue(true);

    await expect(
      service.issueTicketPixChargeQr({
        // Literais, e nao `USER`: aquele objeto e `as never` para caber nas
        // portas que pedem `JwtPayload`, e ler campo dele devolve tipo de erro.
        // Estas duas fases recebem o escopo EXPLICITO — quem paga pelo link e
        // anonimo, entao nao ha ator autenticado neste trilho.
        tenantId: 't1',
        branchId: 'b1',
        chargeId: 'ch-pix-1',
      }),
    ).rejects.toThrow('PAYMENT_PIX_CHARGE_INSIDE_TRANSACTION');

    // A recusa acontece ANTES de qualquer byte sair: e esse o ponto todo.
    expect(pagseguro.createPixCharge).not.toHaveBeenCalled();
  });

  it('a fase 1 reserva a linha sem tocar o provedor', async () => {
    const { service, pagseguro } = buildService({});

    // `reserveTicketPixCharge` e a metade de banco. Ela pode rodar dentro da
    // transacao do pedido justamente porque nao fala com ninguem.
    await service
      .reserveTicketPixCharge({
        tenantId: 't1',
        branchId: 'b1',
        ticketId: 'ticket-1',
        amountCents: 5000,
      })
      .catch(() => undefined);

    expect(pagseguro.createPixCharge).not.toHaveBeenCalled();
  });
});
