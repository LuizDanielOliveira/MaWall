import type { JwtPayload } from '../auth/auth.types';
import { canViewBillAmounts } from './bill-visibility';
import { TablesService } from '../tables/tables.service';
import { TableSessionsService } from '../table-sessions/table-sessions.service';

/**
 * `bill.view` era uma chave DECORATIVA.
 *
 * O dono cria um cargo "Garcom junior" com `table.view`/`order.*` e
 * deliberadamente SEM `bill.view`, para que a pessoa lance pedido sem ver
 * dinheiro. A rota canonica (`GET /bills/session/:id`) negava com 403 — e o
 * total da conta chegava assim mesmo, embutido em QUATRO payloads cujo portao e
 * `table.view`:
 *
 *   GET /tables              (findAll)  total/pago de cada mesa
 *   GET /tables/:id          (findOne)  a linha inteira do bill
 *   GET /table-sessions/open (findOpen) a linha inteira do bill
 *   GET /table-sessions/:id  (findOne)  bill + items + payments + splits
 *
 * A ultima e a pior: e a que a tela do garcom PREFERE (`detail.bill` antes de
 * `tableSession.bill`), entao remendar so `TablesService` nao mudaria uma
 * virgula do que o operador enxerga.
 *
 * Estes testes leem o `select`/`include` REAL entregue ao Prisma. Uma select
 * nova que reintroduza a conta sem gate derruba o teste — que e a unica forma
 * de a chave nao voltar a ser decorativa na proxima vez que alguem mexer aqui.
 */
describe('canViewBillAmounts', () => {
  it('exige a chave, e falha FECHADA sem contexto de autoridade', () => {
    expect(canViewBillAmounts(['bill.view'])).toBe(true);
    expect(canViewBillAmounts(['table.view', 'order.create'])).toBe(false);
    // Sem lista provada, dinheiro nao viaja. Contexto nao inicializado e
    // exatamente a hora de nao vazar.
    expect(canViewBillAmounts(undefined)).toBe(false);
    expect(canViewBillAmounts(null)).toBe(false);
    expect(canViewBillAmounts([])).toBe(false);
  });
});

const user = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'junior@example.com',
} satisfies JwtPayload;

const WITH_MONEY = ['table.view', 'bill.view'];
const WITHOUT_MONEY = ['table.view', 'order.create'];

describe('GET /tables nao entrega dinheiro sem bill.view', () => {
  function serviceWithSpy() {
    const findMany = jest.fn(() => Promise.resolve([]));
    const findFirst = jest.fn(() => Promise.resolve({ id: 'table-1' }));
    const prisma = {
      restaurantTable: { findMany, findFirst },
    } as unknown as ConstructorParameters<typeof TablesService>[0];
    const service = new TablesService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
    );
    return { service, findMany, findFirst };
  }

  it('findAll omite o bloco bill inteiro', async () => {
    const { service, findMany } = serviceWithSpy();

    await service.findAll(user, WITHOUT_MONEY);
    const denied = findMany.mock.calls[0][0] as {
      select: { sessions: { select: { bill: unknown } } };
    };
    expect(denied.select.sessions.select.bill).toBe(false);

    await service.findAll(user, WITH_MONEY);
    const allowed = findMany.mock.calls[1][0] as {
      select: { sessions: { select: { bill: { select: unknown } } } };
    };
    // A lista leva somente o saldo pendente, sem expor notas/comprovantes.
    expect(allowed.select.sessions.select.bill).toEqual({
      select: {
        id: true,
        status: true,
        totalCents: true,
        paidCents: true,
        receiptDeclarations: {
          where: { status: 'PENDING_REVIEW' },
          select: { id: true, status: true, amountCents: true, version: true },
        },
      },
    });
  });

  it('findOne omite o bill da sessao', async () => {
    const { service, findFirst } = serviceWithSpy();

    await service.findOne(user, 'table-1', WITHOUT_MONEY);
    const denied = findFirst.mock.calls[0][0] as {
      include: { sessions: { include: { bill: unknown } } };
    };
    expect(denied.include.sessions.include.bill).toBe(false);

    await service.findOne(user, 'table-1', WITH_MONEY);
    const allowed = findFirst.mock.calls[1][0] as {
      include: { sessions: { include: { bill: unknown } } };
    };
    expect(allowed.include.sessions.include.bill).toEqual({
      include: {
        receiptDeclarations: {
          where: { status: 'PENDING_REVIEW' },
          select: { id: true, status: true, amountCents: true, version: true },
        },
      },
    });
  });
});

describe('GET /table-sessions nao entrega dinheiro sem bill.view', () => {
  function serviceWithSpy() {
    const findMany = jest.fn(() => Promise.resolve([]));
    const findFirst = jest.fn(() => Promise.resolve(null));
    const prisma = {
      tableSession: { findMany, findFirst },
    } as unknown as ConstructorParameters<typeof TableSessionsService>[0];
    const service = new TableSessionsService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { service, findMany, findFirst };
  }

  it('findOpen omite o bill', async () => {
    const { service, findMany } = serviceWithSpy();

    await service.findOpen(user, WITHOUT_MONEY);
    const denied = findMany.mock.calls[0][0] as {
      include: { bill: unknown };
    };
    expect(denied.include.bill).toBe(false);

    await service.findOpen(user, WITH_MONEY);
    const allowed = findMany.mock.calls[1][0] as {
      include: { bill: unknown };
    };
    expect(allowed.include.bill).toEqual({
      include: {
        receiptDeclarations: {
          where: { status: 'PENDING_REVIEW' },
          select: { id: true, status: true, amountCents: true, version: true },
        },
      },
    });
  });

  it('findOne omite bill, pagamentos e rateios — a janela mais larga', async () => {
    const { service, findFirst } = serviceWithSpy();

    await expect(
      service.findOne(user, 'session-1', WITHOUT_MONEY),
    ).rejects.toThrow();
    const denied = findFirst.mock.calls[0][0] as {
      include: { bill: unknown };
    };
    // `false` e nao um objeto podado: com o bloco presente viajariam `payments`
    // e `splits`, ou seja cada pagamento e cada quinhao da divisao.
    expect(denied.include.bill).toBe(false);

    await expect(
      service.findOne(user, 'session-1', WITH_MONEY),
    ).rejects.toThrow();
    const allowed = findFirst.mock.calls[1][0] as {
      include: { bill: { include: Record<string, unknown> } };
    };
    expect(allowed.include.bill).toMatchObject({
      include: {
        items: true,
        payments: true,
        receiptDeclarations: { orderBy: { declaredAt: 'asc' } },
      },
    });
    const declarations = allowed.include.bill.include.receiptDeclarations as {
      select: Record<string, unknown>;
    };
    expect(declarations.select).toMatchObject({
      id: true,
      version: true,
      amountCents: true,
      declaredByName: true,
      proofReference: true,
    });
    expect(declarations.select).not.toHaveProperty('basisFingerprint');
  });
});
