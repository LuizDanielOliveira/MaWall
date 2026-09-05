import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { CashRegisterStatus, PaymentMethod, Prisma } from '@prisma/client';
import { CashWalletService } from './cash-wallet.service';

/** O SQL de uma reivindicação, com os valores substituídos por `?`. */
function statementOf(call: unknown) {
  const [statement] = call as [Prisma.Sql];
  return statement.strings.join(' ? ');
}

type QueryRawMock = { $queryRaw: jest.Mock };

function statements(prisma: QueryRawMock) {
  return prisma.$queryRaw.mock.calls.map(statementOf);
}

/**
 * A instrução procurada, achada pelo CONTEÚDO. Índice fixo amarraria o teste à
 * ordem interna da transação — e a trava do caixa, que hoje abre a varredura,
 * teria quebrado todos eles de uma vez sem que nenhuma garantia mudasse.
 */
function statementMatching(prisma: QueryRawMock, pattern: RegExp) {
  const found = statements(prisma).filter((statement) =>
    pattern.test(statement),
  );
  if (found.length !== 1) {
    throw new Error(
      `Esperava UMA instrução ${pattern}, achei ${found.length}: ${statements(
        prisma,
      ).join(' || ')}`,
    );
  }
  return found[0];
}

const OPEN_REGISTER = [{ id: 'reg-1' }];

/**
 * A varredura abre travando o caixa aberto (`FOR SHARE`) e só então reivindica.
 * O mock responde na ordem real: trava do caixa, entrada da carteira, TRAVA dos
 * pagamentos dessas entradas, vínculo do pagamento.
 *
 * A trava e o vínculo devolvem as MESMAS linhas de propósito — é exatamente
 * isso que a trava compra: entre uma e outra, ninguém mais pode mexer nelas.
 * Por isso o helper recebe `locked` uma vez e responde as duas: um teste não
 * consegue descrever um estado que o banco não produziria.
 */
function settleQueries(claimed?: unknown[], locked?: unknown[]) {
  const mock = jest.fn().mockResolvedValue([]);
  mock.mockResolvedValueOnce(OPEN_REGISTER);
  if (!claimed) return mock;
  mock.mockResolvedValueOnce(claimed);
  mock.mockResolvedValueOnce(locked ?? []);
  mock.mockResolvedValueOnce(locked ?? []);
  return mock;
}

/**
 * Guardar na carteira também reivindica, em DUAS instruções: trava os
 * pagamentos em ordem determinística e insere condicionado aos mesmos
 * predicados. `locked` é o que a trava devolveu; `created` é o que o banco de
 * fato inseriu — e os dois podem divergir, que é justamente o defeito medido
 * aqui.
 */
function holdQueries(locked: unknown[], created: unknown[]) {
  return jest
    .fn()
    .mockResolvedValueOnce(locked)
    .mockResolvedValueOnce(created)
    .mockResolvedValue([]);
}

const PAYMENT = { id: 'pay-1' };
const HELD_ENTRY = {
  id: 'entry-1',
  paymentId: 'pay-1',
  amountCents: 1_000,
};

type MockDelegate = { findMany: jest.Mock };
type MockAudit = { create: jest.Mock; createWithin: jest.Mock };

/** A consulta que perguntou pelo quarto destino, tipada. */
function walletLookup(prisma: { cashWalletEntry: MockDelegate }) {
  const [query] = prisma.cashWalletEntry.findMany.mock.calls[0] as [
    { where: Record<string, unknown> },
  ];
  return query;
}

/** A entrada que a auditoria recebeu, tipada. */
function auditedEntry(audit: MockAudit) {
  const [, entry] = audit.createWithin.mock.calls[0] as [
    unknown,
    { action: string; metadata: Record<string, unknown> },
  ];
  return entry;
}

/**
 * A carteira guarda dinheiro de verdade. Os testes abaixo fixam as regras que
 * impedem que ela vire um lugar onde valor some ou apareça:
 *
 *  - nada entra ou sai sem MOTIVO escrito (a diferença entre "aconteceu por um
 *    bom motivo" e "alguém contornou a regra", seis meses depois);
 *  - só entra pagamento que de fato não tem destino;
 *  - varrer para um caixa move TAMBÉM o vínculo do pagamento, senão o caixa
 *    fecha sem esse dinheiro e a conferência acusa falta;
 *  - varrer só para caixa ABERTO.
 */
describe('CashWalletService', () => {
  const user = { sub: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' };

  function createService(overrides: Record<string, unknown> = {}) {
    const prisma = {
      externalPaymentRecord: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'pay-1', method: PaymentMethod.CASH, amountCents: 1_000 },
          ]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      cashWalletEntry: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      paymentReversal: { groupBy: jest.fn().mockResolvedValue([]) },
      // Sair da carteira é uma reivindicação (`UPDATE ... RETURNING`), não um
      // `updateMany` por id: o mock devolve as linhas conquistadas — depois de
      // responder à trava do caixa aberto, que é a primeira instrução.
      $queryRaw: settleQueries(),
      cashRegister: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'reg-1',
          name: 'Caixa Principal',
          status: CashRegisterStatus.OPEN,
        }),
      },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(),
      ...overrides,
    };
    prisma.$transaction.mockImplementation(
      (callback: (tx: unknown) => unknown) => callback(prisma),
    );

    const audit = {
      create: jest.fn().mockResolvedValue(undefined),
      createWithin: jest.fn().mockResolvedValue(undefined),
    };
    const realtime = { emitToBranch: jest.fn() };

    return {
      prisma,
      audit,
      realtime,
      service: new CashWalletService(
        prisma as never,
        audit as never,
        realtime as never,
      ),
    };
  }

  it('nao guarda uma promessa PENDING nem exige uma escrita de carteira', async () => {
    const { service } = createService();
    const tx = { cashWalletEntry: { create: jest.fn() } };
    await service.holdWithin(tx as never, {
      tenantId: user.tenantId,
      branchId: user.branchId,
      paymentId: 'pending-1',
      method: PaymentMethod.PENDING,
      amountCents: 1000,
      reason: 'Ainda nao pago',
      createdBy: user.sub,
    });
    expect(tx.cashWalletEntry.create).not.toHaveBeenCalled();
  });

  it('preserva historico PENDING com saldo liquido zero e exclui da consulta monetaria', async () => {
    const legacy = {
      id: 'legacy',
      paymentId: 'pending-1',
      method: PaymentMethod.PENDING,
      amountCents: 1000,
      status: 'HELD',
      createdBy: user.sub,
      payment: null,
    };
    const lookup = jest.fn(({ where }: { where: { status?: string } }) =>
      Promise.resolve(where.status ? [] : [legacy]),
    );
    const { service } = createService({
      cashWalletEntry: { findMany: lookup },
    });
    const result = await service.overview(user as never);
    expect(result.balanceCents).toBe(0);
    expect(result.heldCount).toBe(0);
    expect(result.entries[0].netAmountCents).toBe(0);
    expect(result.entries[0].amountCents).toBe(1000);
    const heldQuery = lookup.mock.calls[1][0];
    expect(heldQuery.where).toMatchObject({
      status: 'HELD',
      method: { not: PaymentMethod.PENDING },
    });
  });

  describe('hold', () => {
    it('exige motivo', async () => {
      const { service } = createService();
      await expect(
        service.hold(user as never, ['pay-1'], '  '),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('trava o pagamento em ordem determinista ANTES de escrever', async () => {
      const { prisma, service } = createService({
        $queryRaw: holdQueries([PAYMENT], [HELD_ENTRY]),
      });

      await service.hold(user as never, ['pay-2', 'pay-1'], 'Fora do horario');

      // Sem a trava, a decisão de destino é "ler agora, escrever depois": entre
      // as duas cabe o vínculo ao caixa, o conferido-fora e o ignorado.
      const [lock] = statements(prisma);
      expect(lock).toContain('FROM "ExternalPaymentRecord"');
      expect(lock).toContain('FOR UPDATE');
      // Ordem determinística: duas chamadas com conjuntos que se cruzam
      // travariam em ordens opostas e uma morreria de deadlock.
      expect(lock).toContain('ORDER BY "id"');
    });

    it('so aceita pagamento que ainda nao tem destino', async () => {
      const { prisma, service } = createService({
        $queryRaw: holdQueries([PAYMENT], [HELD_ENTRY]),
      });

      await service.hold(user as never, ['pay-1'], 'Fora do horario');

      // Cada uma destas condições exclui um destino já decidido — e elas moram
      // na TRAVA e na ESCRITA. Só na leitura, elas decidem sobre um passado.
      for (const sql of [
        statementMatching(prisma, /FOR UPDATE/),
        statementMatching(prisma, /INSERT INTO "CashWalletEntry"/),
      ]) {
        expect(sql).toContain('"cashRegisterId" IS NULL');
        expect(sql).toContain('"reviewedOutsideCashAt" IS NULL');
        expect(sql).toContain('"ignoredAt" IS NULL');
      }
      // O quarto destino mora em outra tabela: é consultado DEPOIS da trava, e
      // só sobre os pagamentos que a trava de fato conquistou.
      expect(prisma.cashWalletEntry.findMany).toHaveBeenCalledTimes(1);
      expect(walletLookup(prisma).where).toEqual({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        paymentId: { in: ['pay-1'] },
      });
    });

    it('nao escreve quando o pagamento ja esta na carteira', async () => {
      const { prisma, service } = createService({
        $queryRaw: holdQueries([PAYMENT], [HELD_ENTRY]),
        cashWalletEntry: {
          findMany: jest.fn().mockResolvedValue([{ paymentId: 'pay-1' }]),
          createMany: jest.fn(),
          groupBy: jest.fn().mockResolvedValue([]),
        },
      });

      await expect(
        service.hold(user as never, ['pay-1'], 'Fora do horario'),
      ).rejects.toBeInstanceOf(BadRequestException);
      // A trava aconteceu; a inserção, não. Dobrar a entrada dobraria o saldo.
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it('conta e valor saem das linhas CONQUISTADAS, nunca das lidas', async () => {
      const { audit, service } = createService({
        // A trava enxergou dois pagamentos sem destino; entre a trava e a
        // escrita, um deles perdeu a corrida para outro destino e a inserção
        // condicional só criou UMA entrada.
        $queryRaw: holdQueries(
          [PAYMENT, { id: 'pay-2' }],
          [{ id: 'entry-1', paymentId: 'pay-1', amountCents: 400 }],
        ),
      });

      const result = await service.hold(
        user as never,
        ['pay-1', 'pay-2'],
        'Fora do horario',
      );

      // Somar as linhas lidas auditava R$ 14,00 guardados quando só R$ 4,00
      // foram — e um retry chegava a auditar `held: 0` com valor positivo.
      expect(result).toEqual({ held: 1, amountCents: 400 });
      expect(auditedEntry(audit).metadata).toEqual({
        paymentIds: ['pay-1'],
        heldCount: 1,
        amountCents: 400,
        reason: 'Fora do horario',
      });
    });

    it('avisa quando nenhum dos pagamentos esta sem destino', async () => {
      const { audit, service } = createService({
        $queryRaw: holdQueries([], []),
      });
      await expect(
        service.hold(user as never, ['pay-1'], 'Fora do horario'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(audit.createWithin).not.toHaveBeenCalled();
    });

    it('registra o motivo na auditoria', async () => {
      const { audit, service } = createService({
        $queryRaw: holdQueries([PAYMENT], [HELD_ENTRY]),
      });
      await service.hold(user as never, ['pay-1'], 'Entrega apos o fechamento');

      const entry = auditedEntry(audit);
      expect(entry.action).toBe('cash_wallet.held');
      expect(entry.metadata).toMatchObject({
        reason: 'Entrega apos o fechamento',
        amountCents: 1_000,
      });
    });
  });

  describe('settle', () => {
    it('recusa caixa fechado', async () => {
      const { service } = createService({
        cashRegister: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'reg-1',
            name: 'Caixa Principal',
            status: CashRegisterStatus.CLOSED,
          }),
        },
      });
      await expect(
        service.settle(user as never, 'reg-1', []),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('recusa caixa inexistente', async () => {
      const { service } = createService({
        cashRegister: { findFirst: jest.fn().mockResolvedValue(null) },
      });
      await expect(
        service.settle(user as never, 'reg-1', []),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('trava o caixa aberto ANTES de escrever qualquer coisa', async () => {
      const { prisma, service } = createService({
        $queryRaw: settleQueries(
          [{ id: 'entry-1', paymentId: 'pay-1', amountCents: 1_000 }],
          [{ id: 'pay-1' }],
        ),
      });

      await service.settle(user as never, 'reg-1', ['entry-1']);

      // O fechamento do caixa calcula a conferência de gaveta sob trava de
      // UPDATE, acreditando que todo recebimento segura uma trava SHARE. A
      // varredura era o único recebimento que não segurava nenhuma: fechava o
      // caixa no meio do caminho e o dinheiro caía numa gaveta já assinada.
      const [lock] = statements(prisma);
      expect(lock).toContain('FROM "CashRegister"');
      expect(lock).toContain(`"status" = 'OPEN'::"CashRegisterStatus"`);
      expect(lock).toContain('FOR SHARE');
    });

    it('recusa quando o caixa fechou entre a checagem e a transacao', async () => {
      const { prisma, service } = createService({
        // A pré-checagem viu ABERTO; quando a transação começou, não havia mais
        // caixa aberto nenhum.
        $queryRaw: jest.fn().mockResolvedValue([]),
      });

      await expect(
        service.settle(user as never, 'reg-1', ['entry-1']),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(statements(prisma).some((sql) => sql.includes('UPDATE'))).toBe(
        false,
      );
    });

    it('recusa quando o caixa aberto ja e OUTRO', async () => {
      const { service } = createService({
        // A virada de turno: o caixa do dia fechou, o da noite abriu.
        $queryRaw: jest.fn().mockResolvedValue([{ id: 'reg-9' }]),
      });

      await expect(
        service.settle(user as never, 'reg-1', ['entry-1']),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('move o VINCULO do pagamento junto com a entrada', async () => {
      const { prisma, service } = createService({
        $queryRaw: settleQueries(
          [{ id: 'entry-1', paymentId: 'pay-1', amountCents: 1_000 }],
          [{ id: 'pay-1' }],
        ),
      });

      const result = await service.settle(user as never, 'reg-1', ['entry-1']);

      expect(result).toEqual({ count: 1, amountCents: 1_000 });
      // A entrada só sai da carteira se ainda estiver NELA: ler antes e
      // escrever por id repinta o destino que outra varredura já decidiu.
      const claim = statementMatching(prisma, /UPDATE "CashWalletEntry"/);
      expect(claim).toContain(`"status" = 'HELD'::"CashWalletEntryStatus"`);
      expect(claim).toContain('RETURNING');
      // Sem esta segunda escrita o caixa fecharia SEM este dinheiro na
      // conferência de gaveta, e a diferença apareceria como falta.
      const link = statementMatching(prisma, /UPDATE "ExternalPaymentRecord"/);
      // Os TRÊS destinos que não são esta gaveta. Os dois últimos deixam
      // `cashRegisterId` nulo: sem eles, dinheiro já conferido fora do caixa
      // (ou ignorado com justificativa) entrava na gaveta e era contado de novo.
      expect(link).toContain('"cashRegisterId" IS NULL');
      expect(link).toContain('"reviewedOutsideCashAt" IS NULL');
      expect(link).toContain('"ignoredAt" IS NULL');
    });

    it('trava o pagamento em ordem determinista ANTES de vincular', async () => {
      const { prisma, service } = createService({
        $queryRaw: settleQueries(
          [{ id: 'entry-1', paymentId: 'pay-1', amountCents: 1_000 }],
          [{ id: 'pay-1' }],
        ),
      });

      await service.settle(user as never, 'reg-1', ['entry-1']);

      // Um `UPDATE ... WHERE "id" IN (...)` cru é atômico, mas trava na ordem
      // que o plano emitir — num Bitmap Heap Scan, a ordem FÍSICA das linhas.
      // Duas transações com conjuntos que se cruzam travariam em ordens opostas
      // e uma morreria com 40P01: um 500 na tela de Caixa.
      const lock = statementMatching(prisma, /FOR UPDATE/);
      expect(lock).toContain('FROM "ExternalPaymentRecord"');
      expect(lock).toContain('ORDER BY "id"');

      const order = statements(prisma);
      const lockAt = order.findIndex((sql) => sql.includes('FOR UPDATE'));
      const linkAt = order.findIndex((sql) =>
        sql.includes('UPDATE "ExternalPaymentRecord"'),
      );
      // Travar DEPOIS do vínculo não trava nada: só constata o que já foi feito.
      expect(lockAt).toBeGreaterThanOrEqual(0);
      expect(lockAt).toBeLessThan(linkAt);
    });

    it('nao emite o vinculo quando a trava nao conquistou o pagamento', async () => {
      const { prisma, service } = createService({
        $queryRaw: settleQueries(
          [{ id: 'entry-1', paymentId: 'pay-1', amountCents: 1_000 }],
          [],
        ),
        externalPaymentRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'pay-1',
              cashRegisterId: 'reg-9',
              reviewedOutsideCashAt: null,
              ignoredAt: null,
            },
          ]),
          updateMany: jest.fn(),
        },
      });

      await expect(
        service.settle(user as never, 'reg-1', ['entry-1']),
      ).rejects.toBeInstanceOf(ConflictException);
      // O vínculo só toca linhas que esta transação JÁ segura. Emiti-lo sobre
      // uma linha não travada é adquirir trava fora de ordem — a ordem de que o
      // deadlock precisa.
      expect(
        statements(prisma).some((sql) =>
          sql.includes('UPDATE "ExternalPaymentRecord"'),
        ),
      ).toBe(false);
    });

    it.each([
      ['outra gaveta', { cashRegisterId: 'reg-9' }],
      ['conferido fora do caixa', { reviewedOutsideCashAt: new Date() }],
      ['ignorado com justificativa', { ignoredAt: new Date() }],
    ])('aborta quando o pagamento ja foi para %s', async (_label, destino) => {
      const { service } = createService({
        $queryRaw: settleQueries(
          // A entrada foi conquistada, mas o dinheiro dela não: o pagamento já
          // tinha destino.
          [{ id: 'entry-1', paymentId: 'pay-1', amountCents: 1_000 }],
          [],
        ),
        externalPaymentRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'pay-1',
              cashRegisterId: null,
              reviewedOutsideCashAt: null,
              ignoredAt: null,
              ...destino,
            },
          ]),
          updateMany: jest.fn(),
        },
      });

      await expect(
        service.settle(user as never, 'reg-1', ['entry-1']),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('leva para a gaveta o LIQUIDO de estornos, nao o valor bruto', async () => {
      const { service } = createService({
        $queryRaw: settleQueries(
          [{ id: 'entry-1', paymentId: 'pay-1', amountCents: 1_000 }],
          [{ id: 'pay-1' }],
        ),
        paymentReversal: {
          groupBy: jest
            .fn()
            .mockResolvedValue([
              { paymentId: 'pay-1', _sum: { amountCents: 400 } },
            ]),
        },
      });

      await expect(
        service.settle(user as never, 'reg-1', ['entry-1']),
      ).resolves.toEqual({ count: 1, amountCents: 600 });
    });

    it('lista vazia significa "leve tudo que esta na carteira"', async () => {
      const { prisma, service } = createService();
      await service.settle(user as never, 'reg-1', []);

      const claim = statementMatching(prisma, /UPDATE "CashWalletEntry"/);
      expect(claim).not.toContain('"id" IN');
      expect(claim).toContain(`"status" = 'HELD'::"CashWalletEntryStatus"`);
    });
  });

  describe('withdraw', () => {
    it('exige motivo', async () => {
      const { service } = createService();
      await expect(
        service.withdraw(user as never, ['entry-1'], 'ok'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('so retira o que esta na carteira', async () => {
      const { prisma, service } = createService({
        $queryRaw: jest
          .fn()
          .mockResolvedValue([
            { id: 'entry-1', paymentId: 'pay-1', amountCents: 2_500 },
          ]),
      });

      const result = await service.withdraw(
        user as never,
        ['entry-1'],
        'Deposito no banco',
      );

      expect(result).toEqual({ withdrawn: 1, amountCents: 2_500 });
      const claim = statementOf(prisma.$queryRaw.mock.calls[0]);
      expect(claim).toContain(`"status" = 'HELD'::"CashWalletEntryStatus"`);
      expect(claim).toContain(`'WITHDRAWN'::"CashWalletEntryStatus"`);
    });

    it('rejects before publish when transactional audit fails after the claim', async () => {
      const { audit, prisma, realtime, service } = createService({
        $queryRaw: jest
          .fn()
          .mockResolvedValue([
            { id: 'entry-1', paymentId: 'pay-1', amountCents: 2_500 },
          ]),
      });
      audit.createWithin.mockRejectedValueOnce(new Error('audit unavailable'));

      await expect(
        service.withdraw(user as never, ['entry-1'], 'Deposito no banco'),
      ).rejects.toThrow('audit unavailable');

      expect(audit.createWithin).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({ action: 'cash_wallet.withdrawn' }),
      );
      expect(realtime.emitToBranch).not.toHaveBeenCalled();
    });

    it('avisa quando a entrada ja saiu por outra porta', async () => {
      const { service } = createService({
        $queryRaw: jest.fn().mockResolvedValue([]),
      });

      await expect(
        service.withdraw(user as never, ['entry-1'], 'Deposito no banco'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
