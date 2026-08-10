import { AlertStatus, PublicOrderTicketStatus } from '@prisma/client';
import { AlertsEngineService } from './alerts-engine.service';
import type { AlertInput } from './operational-alerts.service';

type Grupo = {
  status: PublicOrderTicketStatus;
  _count: { _all: number };
};

type AlertaAtivo = {
  entityId: string | null;
  metadata: unknown;
};

/** O que este arquivo precisa enxergar do argumento das consultas Prisma. */
type ConsultaComEscopo = { where: Record<string, unknown> };

/**
 * Acesso as duas partes privadas que este arquivo exercita. Mesmo recurso ja
 * usado por `alerts-engine.integration.spec.ts`: a regra e testada sem arrastar
 * junto a maquina de lease/fence, que tem cobertura propria.
 */
type EngineInternals = {
  checkPublicStorefrontFlood(
    ctx: { tenantId: string; branchId: string },
    publicOrderingEnabled: boolean,
    now: Date,
    claim: unknown,
  ): Promise<void>;
};

/**
 * A METADE DA ENXURRADA QUE SE LE NO BANCO (AF7).
 *
 * As recusas por teto nao existem em linha nenhuma — recusar nao grava nada, de
 * proposito — e chegam empurradas pelo processo que recusou. O que a varredura
 * mede sozinha e o outro sintoma do mesmo ataque: quanto daquilo que ENTROU o
 * operador esta jogando fora. Ate aqui nao havia nenhuma regra citando pedido
 * do link publico, e a fila envenenada so era percebida pela cozinha.
 *
 * O que estes testes fixam:
 *
 *   1. o denominador sao as DECISOES do operador, e nao os tickets criados —
 *      numa enxurrada a fila enche de `PENDING_REVIEW` que ninguem tocou, e
 *      conta-los faria a taxa despencar justamente no auge do ataque;
 *   2. o patamar e relativo a PROPRIA filial: quem sempre recusa 30% nao pode
 *      receber alerta todo dia, e quem nunca recusa precisa receber ao chegar
 *      em 40%;
 *   3. filial sem link publico nao paga consulta nenhuma por varredura;
 *   4. o alerta EMPURRADO por outro processo e encerrado por decurso, lendo o
 *      `activeUntilMs` que veio no metadado — sem isso ele ficaria aberto para
 *      sempre, porque quem o criou nao volta para fecha-lo.
 */
describe('regra de enxurrada no link publico (varredura)', () => {
  const ctx = { tenantId: 'tenant-a', branchId: 'branch-a' };
  const agora = new Date('2026-08-10T20:00:00.000Z');

  function build(options: {
    naHora?: Grupo[];
    historico?: Grupo[];
    ativos?: AlertaAtivo[];
  }) {
    // Dubles TIPADOS: `jest.fn()` cru devolve `any`, e ler `mock.calls` de um
    // `any` apaga justamente a asserção que este arquivo existe para fazer —
    // a de que a consulta leva tenant e filial.
    const groupBy = jest
      .fn<Promise<Grupo[]>, [ConsultaComEscopo]>()
      .mockResolvedValueOnce(options.naHora ?? [])
      .mockResolvedValueOnce(options.historico ?? []);
    const findMany = jest
      .fn<Promise<AlertaAtivo[]>, [ConsultaComEscopo]>()
      .mockResolvedValue(options.ativos ?? []);
    const prisma = {
      publicOrderTicket: { groupBy },
      operationalAlert: { findMany },
    };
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

    const run = (publicOrderingEnabled = true) =>
      (service as unknown as EngineInternals).checkPublicStorefrontFlood(
        ctx,
        publicOrderingEnabled,
        agora,
        { tenantId: ctx.tenantId, branchId: ctx.branchId },
      );

    return { prisma, upsert, resolveStale, run, groupBy, findMany };
  }

  function grupo(status: PublicOrderTicketStatus, total: number): Grupo {
    return { status, _count: { _all: total } };
  }

  it('nao toca no banco quando a filial nao tem link publico', async () => {
    const { prisma, run, resolveStale } = build({});

    await run(false);

    expect(prisma.publicOrderTicket.groupBy).not.toHaveBeenCalled();
    expect(prisma.operationalAlert.findMany).not.toHaveBeenCalled();
    expect(resolveStale).not.toHaveBeenCalled();
  });

  it('ignora amostra pequena: duas recusas em duas decisoes nao dizem nada', async () => {
    const { run, upsert, groupBy } = build({
      naHora: [
        grupo(PublicOrderTicketStatus.REJECTED, 2),
        grupo(PublicOrderTicketStatus.PENDING_REVIEW, 40),
      ],
    });

    await run();

    expect(upsert).not.toHaveBeenCalled();
    // A consulta do historico nem chega a sair: medir 7 dias por filial por
    // minuto para responder "esta normal" seria o custo de todo dia.
    expect(groupBy).toHaveBeenCalledTimes(1);
  });

  it('acende quando o operador recusa acima do dobro do normal da filial', async () => {
    const { run, upsert, resolveStale } = build({
      naHora: [
        grupo(PublicOrderTicketStatus.REJECTED, 18),
        grupo(PublicOrderTicketStatus.ACCEPTED, 2),
        // 60 pedidos ainda na fila: se entrassem na conta, a taxa cairia de 90%
        // para 22% no exato momento em que o ataque esta no auge.
        grupo(PublicOrderTicketStatus.PENDING_REVIEW, 60),
      ],
      historico: [
        grupo(PublicOrderTicketStatus.REJECTED, 10),
        grupo(PublicOrderTicketStatus.ACCEPTED, 90),
      ],
    });

    await run();

    expect(upsert).toHaveBeenCalledTimes(1);
    const alerta = upsert.mock.calls[0][1];
    expect(alerta).toMatchObject({
      type: 'PUBLIC_STOREFRONT_FLOOD',
      entity: 'Branch',
      entityId: 'branch-a:operator_rejection',
    });
    expect(alerta.message).toContain('18 dos 20');
    expect(alerta.message).toContain('90%');
    expect(alerta.metadata).toMatchObject({
      cause: 'operator_rejection',
      rejected: 18,
      decided: 20,
    });
    // O alerta recem-criado nao pode ser encerrado pela mesma varredura.
    expect(resolveStale).toHaveBeenCalledWith(
      expect.anything(),
      ['PUBLIC_STOREFRONT_FLOOD'],
      ['branch-a:operator_rejection'],
    );
  });

  it('cala para a filial que sempre recusa muito, porque ali 45% e o normal', async () => {
    const { run, upsert } = build({
      naHora: [
        grupo(PublicOrderTicketStatus.REJECTED, 9),
        grupo(PublicOrderTicketStatus.ACCEPTED, 11),
      ],
      historico: [
        grupo(PublicOrderTicketStatus.REJECTED, 45),
        grupo(PublicOrderTicketStatus.ACCEPTED, 55),
      ],
    });

    await run();

    expect(upsert).not.toHaveBeenCalled();
  });

  it('acende mesmo na filial cronicamente recusadora quando a fila vira 100% lixo', async () => {
    // Sem o teto de 90%, o dobro puro de uma base de 50% seria inalcancavel e
    // uma fila inteiramente falsa passaria despercebida justamente onde o
    // operador ja esta cansado de recusar.
    const { run, upsert } = build({
      naHora: [grupo(PublicOrderTicketStatus.REJECTED, 30)],
      historico: [
        grupo(PublicOrderTicketStatus.REJECTED, 50),
        grupo(PublicOrderTicketStatus.ACCEPTED, 50),
      ],
    });

    await run();

    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('encerra o alerta empurrado por outro processo quando a janela dele vence', async () => {
    const { run, resolveStale } = build({
      naHora: [],
      ativos: [
        {
          entityId: 'branch-a:delivery_quote',
          metadata: {
            cause: 'delivery_quote',
            activeUntilMs: agora.getTime() - 1,
          },
        },
        {
          entityId: 'branch-a:order_cap',
          metadata: {
            cause: 'order_cap',
            activeUntilMs: agora.getTime() + 60_000,
          },
        },
      ],
    });

    await run();

    // O vencido sai da lista de ativos e e resolvido; o que ainda vale fica.
    expect(resolveStale).toHaveBeenCalledWith(
      expect.anything(),
      ['PUBLIC_STOREFRONT_FLOOD'],
      ['branch-a:order_cap'],
    );
  });

  it('encerra alerta antigo sem validade gravada em vez de deixa-lo aberto para sempre', async () => {
    const { run, resolveStale } = build({
      naHora: [],
      ativos: [{ entityId: 'branch-a:order_cap', metadata: null }],
    });

    await run();

    expect(resolveStale).toHaveBeenCalledWith(
      expect.anything(),
      ['PUBLIC_STOREFRONT_FLOOD'],
      [],
    );
  });

  it('le a fila da filial com tenantId e branchId literais', async () => {
    // O gate de escopo de tenant le o TEXTO do argumento e nao enxerga spread;
    // e, antes do gate, e o isolamento entre clientes que depende disto.
    const { run, groupBy, findMany } = build({ naHora: [] });

    await run();

    expect(groupBy.mock.calls[0][0].where).toMatchObject({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
    });
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      type: 'PUBLIC_STOREFRONT_FLOOD',
      status: { in: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED] },
    });
  });
});
