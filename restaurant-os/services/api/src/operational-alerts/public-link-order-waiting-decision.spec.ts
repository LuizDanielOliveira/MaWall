import { OrderChannel } from '@prisma/client';
import { AlertsEngineService } from './alerts-engine.service';
import type { AlertInput } from './operational-alerts.service';

type TicketEsperando = {
  id: string;
  channel: OrderChannel;
  customerName: string;
  totalCents: number;
  createdAt: Date;
  releasedToStoreAt: Date | null;
  scheduledFor: Date | null;
};

/** O que este arquivo precisa enxergar do argumento da consulta. */
type ConsultaComEscopo = {
  where: Record<string, unknown>;
  take?: number;
};

type EngineInternals = {
  checkPublicLinkOrderWaitingDecision(
    ctx: { tenantId: string; branchId: string },
    settings: { publicStorePrepMinutesMax: number | null },
    publicOrderingEnabled: boolean,
    now: Date,
    claim: unknown,
  ): Promise<void>;
};

/**
 * A3 — A VARREDURA QUE ACENDE QUANDO NINGUEM DECIDE.
 *
 * O pedido do link nao tem prazo de parceiro correndo, a campainha da tela pode
 * ser silenciada de uma vez e o unico relogio real e o `expiresAt`, horas
 * depois. Ate aqui, um pedido esquecido na fila nao acendia NADA em lugar
 * nenhum: quem descobria era o cliente, olhando "aguardando" ate o pedido
 * morrer sozinho.
 *
 * O que estes testes fixam:
 *
 *   1. carencia — o alerta nao dispara no minuto em que o pedido chega, senao
 *      acenderia na operacao normal e treinaria o operador a ignorar a lista;
 *   2. o relogio e a chegada A LOJA, e nao a digitacao do cliente: pedido que
 *      esperava pagamento nao nasce atrasado quando o Pix liquida;
 *   3. agendado so conta depois de promovido — senao o pedido de sabado viraria
 *      alerta na sexta, sobre um cartao que nem esta na aba aberta;
 *   4. escalada na MESMA linha: WARNING vira CRITICAL na meia hora;
 *   5. um alerta POR TICKET, que se resolve sozinho quando alguem decide;
 *   6. filial sem link publico nao paga consulta nenhuma por varredura.
 */
describe('regra de pedido do link esperando decisao (varredura)', () => {
  const ctx = { tenantId: 'tenant-a', branchId: 'branch-a' };
  const agora = new Date('2026-08-28T20:00:00.000Z');

  function build(tickets: TicketEsperando[] = []) {
    // Duble TIPADO: `jest.fn()` cru devolve `any`, e ler `mock.calls` de um
    // `any` apagaria justamente a afirmacao de que a consulta leva tenant e
    // filial.
    const findMany = jest
      .fn<Promise<TicketEsperando[]>, [ConsultaComEscopo]>()
      .mockResolvedValue(tickets);
    const prisma = { publicOrderTicket: { findMany } };

    const service = new AlertsEngineService(
      { get: jest.fn((_key: string, fallback: unknown) => fallback) } as never,
      prisma as never,
      null as never,
      null as never,
      null as never,
      null as never,
    );

    const upsert = jest
      .spyOn(
        service as unknown as {
          upsertAlert: (claim: unknown, input: AlertInput) => Promise<void>;
        },
        'upsertAlert',
      )
      .mockResolvedValue(undefined);
    const resolveStale = jest
      .spyOn(
        service as unknown as {
          resolveStaleAlerts: (
            claim: unknown,
            types: string[],
            ids: string[],
          ) => Promise<void>;
        },
        'resolveStaleAlerts',
      )
      .mockResolvedValue(undefined);

    // Desestruturacao com default: so `undefined` cai no padrao, entao um
    // `prepMinutesMax: null` explicito (filial sem configuracao) chega inteiro
    // ate a regra em vez de virar 40 no caminho.
    const run = ({
      publicOrderingEnabled = true,
      prepMinutesMax = 40,
    }: {
      publicOrderingEnabled?: boolean;
      prepMinutesMax?: number | null;
    } = {}) =>
      (
        service as unknown as EngineInternals
      ).checkPublicLinkOrderWaitingDecision(
        ctx,
        { publicStorePrepMinutesMax: prepMinutesMax },
        publicOrderingEnabled,
        agora,
        { tenantId: ctx.tenantId, branchId: ctx.branchId },
      );

    return { prisma, findMany, upsert, resolveStale, run };
  }

  function ticket(overrides: Partial<TicketEsperando> = {}): TicketEsperando {
    const chegada = new Date('2026-08-28T19:45:00.000Z');
    return {
      id: 'ticket-1',
      channel: OrderChannel.DELIVERY,
      customerName: 'Ana',
      totalCents: 7_900,
      createdAt: chegada,
      releasedToStoreAt: chegada,
      scheduledFor: null,
      ...overrides,
    };
  }

  it('nao toca no banco quando a filial nao tem link publico', async () => {
    const { prisma, run, resolveStale } = build();

    await run({ publicOrderingEnabled: false });

    expect(prisma.publicOrderTicket.findMany).not.toHaveBeenCalled();
    expect(resolveStale).not.toHaveBeenCalled();
  });

  it('acende um alerta por ticket, nomeando o cliente e a espera', async () => {
    const { run, upsert } = build([ticket()]);

    await run();

    expect(upsert).toHaveBeenCalledTimes(1);
    const alerta = upsert.mock.calls[0][1];
    expect(alerta).toMatchObject({
      type: 'PUBLIC_LINK_ORDER_WAITING_DECISION',
      // Quinze minutos ainda e WARNING: e uma fila lenta, nao uma venda
      // perdida. A urgencia chega na meia hora, no caso abaixo.
      severity: 'WARNING',
      entity: 'PublicOrderTicket',
      // Por TICKET: cada um exige uma decisao propria, e um alerta agregado
      // obrigaria o operador a descobrir sozinho quais sao os pedidos.
      entityId: 'ticket-1',
      metadata: { minutesWaiting: 15, scheduled: false },
    });
    expect(alerta.message).toContain('Ana');
    expect(alerta.message).toContain('15min');
    expect(alerta.message).toContain('entrega');
  });

  it('escala para CRITICAL na meia hora, sem abrir uma segunda linha', async () => {
    const { run, upsert } = build([
      ticket({ releasedToStoreAt: new Date('2026-08-28T19:29:00.000Z') }),
    ]);

    await run();

    const alerta = upsert.mock.calls[0][1];
    // MESMO tipo e MESMO `entityId` do caso anterior: e o mesmo pedido e a
    // mesma acao. Dois tipos deixariam duas linhas abertas sobre um cliente so
    // — e a escalada em cima da linha existente ainda cancela o adiamento.
    expect(alerta).toMatchObject({
      type: 'PUBLIC_LINK_ORDER_WAITING_DECISION',
      severity: 'CRITICAL',
      entityId: 'ticket-1',
    });
    expect(alerta.message).toContain('31min');
  });

  it('a consulta pede pendencia, carencia, prazo e a promocao do agendado — com tenant e filial literais', async () => {
    const { run, findMany } = build();

    await run();

    const where = findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      status: 'PENDING_REVIEW',
    });

    // Carencia de 10 min sobre a chegada A LOJA. `null` (ticket retido, que o
    // cliente ainda nao pagou) nao satisfaz `lte` e fica de fora: ele nao esta
    // esperando decisao de ninguem.
    const chegada = where.releasedToStoreAt as { lte: Date };
    expect(agora.getTime() - chegada.lte.getTime()).toBe(10 * 60_000);

    // Ticket vencido nao e pendencia: o aceite ja o recusa no CAS.
    expect(where.expiresAt).toEqual({ gt: agora });

    // O agendado so conta depois de promovido (`prepMinutesMax` antes da hora),
    // e ticket antigo tem `scheduledFor` nulo — por isso o `OR`, e nao um `lte`
    // sozinho, que esconderia a base historica inteira.
    const janela = where.OR as Array<Record<string, { lte: Date } | null>>;
    expect(janela[0]).toEqual({ scheduledFor: null });
    const promocao = janela[1].scheduledFor as { lte: Date };
    expect(promocao.lte.getTime()).toBe(
      agora.getTime() - 10 * 60_000 + 40 * 60_000,
    );

    // A lista existe para ser agida, nao lida.
    expect(findMany.mock.calls[0][0].take).toBe(25);
  });

  it('o relogio e a chegada a loja: Pix que acabou de liquidar nao nasce atrasado', async () => {
    // Digitado ha uma hora, retido esperando o pagamento, liberado ha 12 min.
    // Contar do `createdAt` faria este pedido nascer CRITICAL sem ninguem ter
    // demorado nada.
    const { run, upsert } = build([
      ticket({
        createdAt: new Date('2026-08-28T19:00:00.000Z'),
        releasedToStoreAt: new Date('2026-08-28T19:48:00.000Z'),
      }),
    ]);

    await run();

    const alerta = upsert.mock.calls[0][1];
    expect(alerta.severity).toBe('WARNING');
    expect(alerta.metadata).toMatchObject({ minutesWaiting: 12 });
  });

  it('agendado conta a partir da promocao, e nao de quando foi feito', async () => {
    // Feito ontem para daqui a uma hora: a fila so mostra o cartao 40 min antes
    // (`prepMinutesMax`), entao ele esta na mesa do operador ha 20 min.
    const { run, upsert } = build([
      ticket({
        createdAt: new Date('2026-08-27T12:00:00.000Z'),
        releasedToStoreAt: new Date('2026-08-27T12:00:00.000Z'),
        scheduledFor: new Date('2026-08-28T20:20:00.000Z'),
      }),
    ]);

    await run();

    const alerta = upsert.mock.calls[0][1];
    expect(alerta.metadata).toMatchObject({
      minutesWaiting: 20,
      scheduled: true,
    });
    // Vinte minutos de espera real: contar do `createdAt` daria um dia inteiro
    // e um CRITICAL sobre um pedido que ninguem podia nem ver.
    expect(alerta.severity).toBe('WARNING');
  });

  it('sem pendencia, encerra o que estava aberto e nao cria nada', async () => {
    const { run, upsert, resolveStale } = build([]);

    await run();

    expect(upsert).not.toHaveBeenCalled();
    // Lista de ativos vazia: alguem aceitou (ou recusou, ou o ticket expirou) e
    // o alerta se fecha sozinho, sem ninguem clicar.
    expect(resolveStale).toHaveBeenCalledWith(
      expect.anything(),
      ['PUBLIC_LINK_ORDER_WAITING_DECISION'],
      [],
    );
  });

  it('o alerta recem-criado nao e encerrado pela mesma varredura', async () => {
    const { run, resolveStale } = build([
      ticket(),
      ticket({
        id: 'ticket-2',
        channel: OrderChannel.TAKEAWAY,
        customerName: 'Bruno',
      }),
    ]);

    await run();

    expect(resolveStale).toHaveBeenCalledWith(
      expect.anything(),
      ['PUBLIC_LINK_ORDER_WAITING_DECISION'],
      ['ticket-1', 'ticket-2'],
    );
  });

  it('retirada aparece como retirada — o operador precisa saber o que organizar', async () => {
    const { run, upsert } = build([
      ticket({ channel: OrderChannel.TAKEAWAY, customerName: 'Bruno' }),
    ]);

    await run();

    expect(upsert.mock.calls[0][1].message).toContain('retirada');
  });

  it('filial sem preparo configurado cai no mesmo default da caixa de entrada', async () => {
    const { findMany, run } = build();

    await run({ prepMinutesMax: null });

    // 40 min, o MESMO default que a fila usa para promover o agendado. Divergir
    // aqui faria o alerta acender para um pedido que ainda nao esta na tela de
    // ninguem, e o operador procuraria um cartao que nao esta la.
    const janela = findMany.mock.calls[0][0].where.OR as Array<
      Record<string, { lte: Date } | null>
    >;
    expect((janela[1].scheduledFor as { lte: Date }).lte.getTime()).toBe(
      agora.getTime() - 10 * 60_000 + 40 * 60_000,
    );
  });
});
