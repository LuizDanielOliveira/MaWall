import {
  BillStatus,
  CashRegisterStatus,
  KitchenTicketStatus,
  ShiftStatus,
  TableSessionStatus,
} from '@prisma/client';
import { ShiftsService } from './shifts.service';

/**
 * O FECHAMENTO DO TURNO NAO PODE MENTIR SOBRE O SALAO.
 *
 * Ate 02/09/2026 `close` olhava so o caixa vinculado. Mesa aberta, conta em
 * aberto e comanda em producao passavam direto, e `force` desligava a unica
 * guarda sem pedir nada em troca. Estes casos travam as duas metades: o que
 * segura o fechamento, e o preco de atropelar.
 *
 * OS DUBLES REGISTRAM em vez de as assercoes lerem `.mock`: `.mock.calls` de
 * um `jest.fn()` solto devolve `any`, e `any` entra no orcamento de lint como
 * acesso inseguro. O teto so desce — divida nova nao nasce de um teste.
 */

type BlockersRegistrados = {
  openCashRegisters: number;
  openTableSessions: number;
  unsettledBills: number;
  pendingKitchenTickets: number;
  total: number;
};

type AuditoriaRegistrada = {
  action: string;
  metadata?: {
    forced?: boolean;
    forceReason?: string | null;
    blockers?: BlockersRegistrados;
  };
};

type EscritaRegistrada = {
  where: { status?: ShiftStatus };
  data: { note?: string | null };
};

type FiltroRegistrado = { where?: Record<string, unknown> };

/** O `code` da recusa que a tela usa para abrir a lista do que falta. */
const BLOQUEADO = 'SHIFT_CLOSE_BLOCKED';

describe('ShiftsService.close', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };
  const shift = {
    id: 'shift-1',
    tenantId: user.tenantId,
    branchId: user.branchId,
    name: 'Almoço',
    status: ShiftStatus.OPEN,
    openedBy: user.sub,
    closedBy: null,
    openedAt: new Date('2026-09-02T10:00:00.000Z'),
    closedAt: null,
    note: null,
    createdAt: new Date('2026-09-02T10:00:00.000Z'),
    updatedAt: new Date('2026-09-02T10:00:00.000Z'),
  };

  type Contagens = {
    cashRegister?: number;
    tableSession?: number;
    bill?: number;
    kitchenTicket?: number;
  };

  function makeHarness(counts: Contagens = {}, updatedCount = 1) {
    const escritas: EscritaRegistrada[] = [];
    const auditoria: AuditoriaRegistrada[] = [];
    const filtros: Record<string, FiltroRegistrado[]> = {
      cashRegister: [],
      tableSession: [],
      bill: [],
      kitchenTicket: [],
    };
    const contador =
      (nome: keyof Contagens) => (args: FiltroRegistrado | undefined) => {
        filtros[nome].push(args ?? {});
        return Promise.resolve(counts[nome] ?? 0);
      };
    const tx = {
      $queryRaw: () => Promise.resolve([{ id: shift.id }]),
      shift: {
        updateMany: (args: EscritaRegistrada) => {
          escritas.push(args);
          return Promise.resolve({ count: updatedCount });
        },
        findFirstOrThrow: () =>
          Promise.resolve({
            ...shift,
            status: ShiftStatus.CLOSED,
            closedBy: user.sub,
            closedAt: new Date('2026-09-02T23:00:00.000Z'),
          }),
      },
    };
    const prisma = {
      shift: { findFirst: () => Promise.resolve(shift) },
      cashRegister: {
        count: contador('cashRegister'),
        findMany: () => Promise.resolve([]),
      },
      tableSession: { count: contador('tableSession') },
      bill: { count: contador('bill'), findMany: () => Promise.resolve([]) },
      kitchenTicket: { count: contador('kitchenTicket') },
      externalPaymentRecord: { findMany: () => Promise.resolve([]) },
      order: { findMany: () => Promise.resolve([]) },
      user: { findMany: () => Promise.resolve([]) },
      $transaction: (callback: (client: unknown) => unknown) =>
        Promise.resolve(callback(tx)),
    };
    const audit = {
      create: (entry: AuditoriaRegistrada) => {
        auditoria.push(entry);
        return Promise.resolve();
      },
    };
    const service = new ShiftsService(
      prisma as never,
      audit as never,
      {
        emitToBranch: () => undefined,
      } as never,
    );
    return { service, escritas, auditoria, filtros };
  }

  it.each([
    // Caixa aberto tem `code` PROPRIO desde 03/09/2026: e o unico bloqueio
    // que `force` nao derruba, e a tela precisa saber disso para nao oferecer
    // um campo de motivo que motivo nenhum resolve.
    ['caixa aberto', { cashRegister: 1 }, 'caixa(s)', 'SHIFT_CLOSE_CASH_OPEN'],
    ['mesa aberta', { tableSession: 2 }, 'mesa(s) aberta(s)', BLOQUEADO],
    ['conta em aberto', { bill: 3 }, 'conta(s) em aberto', BLOQUEADO],
    [
      'comanda em produção',
      { kitchenTicket: 4 },
      'comanda(s) em produção',
      BLOQUEADO,
    ],
  ])(
    'recusa fechar com %s e diz o que falta',
    async (_nome, counts, trecho, codigo) => {
      const { service, escritas } = makeHarness(counts);

      const recusa = await service
        .close(user as never, shift.id, {})
        .then(() => null)
        .catch(
          (error: { response?: { code?: string }; message: string }) => error,
        );

      expect(recusa?.response?.code).toBe(codigo);
      expect(recusa?.message).toContain(trecho);
      expect(escritas).toHaveLength(0);
    },
  );

  it('force sem motivo utilizável é recusado', async () => {
    const { service, escritas } = makeHarness({ tableSession: 1 });

    for (const dto of [
      { force: true },
      { force: true, forceReason: 'ok' },
      { force: true, forceReason: '   ' },
    ]) {
      const recusa = await service
        .close(user as never, shift.id, dto)
        .then(() => null)
        .catch((error: { response?: { code?: string } }) => error);
      expect(recusa?.response?.code).toBe('SHIFT_FORCE_REASON_REQUIRED');
    }
    expect(escritas).toHaveLength(0);
  });

  it('force com motivo fecha, registra o motivo e guarda os bloqueios', async () => {
    const { service, escritas, auditoria } = makeHarness({
      tableSession: 2,
      kitchenTicket: 1,
    });
    const motivo = 'Queda de energia; salão evacuado pela Defesa Civil.';

    await service.close(user as never, shift.id, {
      force: true,
      forceReason: motivo,
    });

    expect(escritas).toHaveLength(1);
    expect(escritas[0].where.status).toBe(ShiftStatus.OPEN);
    expect(escritas[0].data.note).toContain('Queda de energia');
    const fechamento = auditoria.find(
      (entry) => entry.action === 'shift.closed',
    );
    expect(fechamento?.metadata?.forced).toBe(true);
    expect(fechamento?.metadata?.forceReason).toBe(motivo);
    expect(fechamento?.metadata?.blockers?.total).toBe(3);
    expect(fechamento?.metadata?.blockers?.openTableSessions).toBe(2);
  });

  /**
   * DINHEIRO NAO CONFERIDO NAO SOME POR UM CLIQUE.
   *
   * Expor `force` na tela sem separar o que pode do que nao pode ser forcado
   * transformaria o unico bloqueio que fala de DINHEIRO num aviso opcional: o
   * gerente digitaria dez caracteres e o turno fecharia com o caixa aberto,
   * sem contagem, sem quebra apurada e sem ninguem responsavel pela gaveta.
   * Mesa, conta e comanda sao operacao — o gerente sabe o que ficou em pe e
   * assume por escrito. Caixa aberto e a contagem do dinheiro; a saida dele e
   * fechar o caixa, e nao existe outra.
   */
  it('caixa aberto NÃO é forçável: nem com motivo o turno fecha por cima do dinheiro', async () => {
    const { service, escritas, auditoria } = makeHarness({
      cashRegister: 1,
      tableSession: 2,
    });

    const recusa = await service
      .close(user as never, shift.id, {
        force: true,
        forceReason: 'Queda de energia; salão evacuado pela Defesa Civil.',
      })
      .then(() => null)
      .catch(
        (error: {
          response?: { code?: string; blockers?: BlockersRegistrados };
          message: string;
        }) => error,
      );

    expect(recusa?.response?.code).toBe('SHIFT_CLOSE_CASH_OPEN');
    // A recusa carrega a lista inteira: a tela mostra o caixa E o que mais
    // ficou em pe, para o gerente resolver tudo numa passada so.
    expect(recusa?.response?.blockers?.openCashRegisters).toBe(1);
    expect(recusa?.response?.blockers?.openTableSessions).toBe(2);
    expect(escritas).toHaveLength(0);
    expect(auditoria).toHaveLength(0);
  });

  it('o caixa aberto é recusado ANTES do motivo: a mensagem útil é a do dinheiro', async () => {
    const { service } = makeHarness({ cashRegister: 1 });

    // Sem `force`, com `force` sem motivo e com `force` com motivo: os tres
    // caminhos param no mesmo lugar. Cobrar o motivo primeiro mandaria o
    // gerente escrever uma justificativa que NUNCA seria aceita.
    for (const dto of [
      {},
      { force: true },
      { force: true, forceReason: 'Fechamento emergencial da unidade.' },
    ]) {
      const recusa = await service
        .close(user as never, shift.id, dto)
        .then(() => null)
        .catch((error: { response?: { code?: string } }) => error);
      expect(recusa?.response?.code).toBe('SHIFT_CLOSE_CASH_OPEN');
    }
  });

  it('CAS: o segundo fechamento concorrente não sobrescreve o primeiro', async () => {
    const { service, auditoria } = makeHarness({}, 0);

    await expect(service.close(user as never, shift.id, {})).rejects.toThrow(
      'Este turno já foi fechado.',
    );
    // Sem CAS o `update` cru gravava assim mesmo e deixava DUAS linhas de
    // auditoria `shift.closed` para o mesmo turno.
    expect(auditoria).toHaveLength(0);
  });

  it('salão limpo fecha sem force e sem motivo', async () => {
    const { service, escritas, auditoria } = makeHarness();

    await service.close(user as never, shift.id, {});

    expect(escritas).toHaveLength(1);
    const fechamento = auditoria.find(
      (entry) => entry.action === 'shift.closed',
    );
    expect(fechamento?.metadata?.forced).toBe(false);
    expect(fechamento?.metadata?.forceReason).toBeNull();
  });

  it('conta os bloqueios pelos estados que ainda estão vivos', async () => {
    const { service, filtros } = makeHarness();
    await service.close(user as never, shift.id, {});

    expect(filtros.tableSession[0].where?.status).toBe(TableSessionStatus.OPEN);
    expect(filtros.bill[0].where?.status).toEqual({
      in: [
        BillStatus.OPEN,
        BillStatus.PAYMENT_REQUESTED,
        BillStatus.PARTIALLY_PAID,
      ],
    });
    expect(filtros.kitchenTicket[0].where?.status).toEqual({
      in: [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PREPARATION],
    });
    expect(filtros.cashRegister[0].where?.status).toBe(CashRegisterStatus.OPEN);
    expect(filtros.cashRegister[0].where?.shiftId).toBe(shift.id);
  });

  it('conta e produção são contadas na JANELA DO TURNO, não na filial inteira', async () => {
    const { service, filtros } = makeHarness();
    await service.close(user as never, shift.id, {});

    // O docblock de `collectCloseBlockers` sempre prometeu a janela do TURNO
    // (`openedAt` ate agora) para conta e producao, mas o codigo contava a
    // FILIAL INTEIRA e o `openedAt` que a assinatura recebia NUNCA era usado.
    // Com isso uma mesa esquecida ha dias somava dois bloqueios permanentes
    // (o Bill OPEN que toda sessao de mesa abre e o KitchenTicket travado) e o
    // turno deixava de fechar pelo painel — que nao oferecia `force`. Fechar o
    // turno e o que congela o relatorio do dia: o dia inteiro ficava refem de
    // uma mesa de tres dias atras.
    expect(filtros.bill[0].where?.createdAt).toEqual({ gte: shift.openedAt });
    expect(filtros.kitchenTicket[0].where?.createdAt).toEqual({
      gte: shift.openedAt,
    });
    // Mesa aberta continua sendo da FILIAL INTEIRA, e de proposito: salao
    // ocupado quando o turno termina e salao ocupado, tenha a mesa aberto
    // quando tiver. E o unico bloqueio que o gerente resolve com um gesto.
    expect(filtros.tableSession[0].where?.createdAt).toBeUndefined();
    expect(filtros.cashRegister[0].where?.createdAt).toBeUndefined();
  });
});
