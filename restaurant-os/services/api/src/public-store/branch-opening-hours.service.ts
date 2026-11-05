import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  decideStoreOpen,
  localDateKey,
  scheduleAcceptsAt,
  storeStatusStaleAfter,
  type StoreOpenInput,
  type StoreOpenState,
} from './branch-opening-hours';

export type PublicStoreScope = {
  tenantId: string;
  branchId: string;
  /** A loja de uma marca: a pausa dela conta junto com a da filial. */
  brandId?: string | null;
  /** Marca desligada com pedido aberto: ver `PublicStoreResolverService`. */
  brandClosed?: boolean;
};

/** O que a rota anonima devolve. Tres chaves, e o `reason` e enum fechado. */
export const PUBLIC_STORE_STATUS_FRESHNESS_MS = 25_000;

export type PublicStoreStatus = {
  open: boolean;
  reason: StoreOpenState['reason'];
  /** ISO em UTC. A tela formata no fuso da filial, que ela ja recebe em `GET /s/:slug`. */
  nextOpenAt: string | null;
  /** Relogio autoritativo que ancora a janela de frescor no cliente. */
  serverNow: string;
  /** Depois deste instante um `open: true` nao autoriza mais um envio. */
  staleAfter: string;
};

export async function readPublicStoreStatus(
  prisma: PrismaService,
  scope: PublicStoreScope,
  now: Date = new Date(),
): Promise<PublicStoreStatus> {
  const input = await readStoreOpenInput(prisma, scope, now);
  const state = decideStoreOpen(input);
  return {
    open: state.open,
    reason: state.reason,
    nextOpenAt: state.nextOpenAt ? state.nextOpenAt.toISOString() : null,
    serverNow: now.toISOString(),
    staleAfter: storeStatusStaleAfter(
      input,
      state,
      PUBLIC_STORE_STATUS_FRESHNESS_MS,
    ).toISOString(),
  };
}

/**
 * Quantos dias de excecao a leitura carrega.
 *
 * Precisa cobrir o horizonte do modulo puro (oito dias para a frente e um para
 * tras, por causa da faixa que atravessa a meia-noite) com folga de um dia em
 * cada ponta, porque a fronteira do dia LOCAL nao coincide com a do dia UTC em
 * que a coluna `@db.Date` foi gravada. Sem a folga, um feriado seria ignorado
 * pelas lojas a oeste de Greenwich exatamente na vespera.
 */
const EXCEPTION_LOOKBEHIND_DAYS = 2;
const EXCEPTION_LOOKAHEAD_DAYS = 10;

/**
 * A leitura como FUNCAO, e nao so como metodo de um provider.
 *
 * `PublicOrderService` precisa da mesma decisao no envio do pedido e nao pode
 * ganhar uma dependencia nova de construtor: ele e montado a mao em specs de
 * integracao e no harness de jornada que este agente nao pode editar, e um
 * parametro a mais ali vira `undefined` em runtime — o pedido inteiro passaria
 * a estourar num caminho que o teste jura estar cobrindo. Exportar a leitura
 * mantem UMA implementacao servindo os dois chamadores sem tocar em construtor
 * nenhum.
 */
export async function readStoreOpenInput(
  prisma: PrismaService,
  scope: PublicStoreScope,
  now: Date,
): Promise<StoreOpenInput> {
  /*
   * TRES CONSULTAS EM PARALELO, e a quarta so quando ela decide alguma coisa.
   *
   * A rota de status custava UMA consulta e passa a custar tres (quatro na
   * filial sem horario cadastrado, que ainda depende do turno). O aumento e
   * consciente e tem teto de 120/min por IP: a alternativa era um `include`,
   * que o gate de isolamento deste modulo proibe por um motivo que vale mais
   * que a consulta economizada — o guard de runtime do Prisma so inspeciona as
   * linhas de topo, e um registro trazido por relacao viaja como filho e passa
   * direto pelo isolamento entre clientes.
   */
  const [branch, settings, windows, exceptions] = await Promise.all([
    prisma.branch.findUnique({
      where: {
        tenantId_id: { tenantId: scope.tenantId, id: scope.branchId },
      },
      select: { timezone: true },
    }),
    prisma.branchSettings.findFirst({
      where: { tenantId: scope.tenantId, branchId: scope.branchId },
      select: { publicStorePausedUntil: true, mainStorePausedUntil: true },
    }),
    prisma.branchOpeningHours.findMany({
      where: { tenantId: scope.tenantId, branchId: scope.branchId },
      select: { weekday: true, opensAt: true, closesAt: true },
      orderBy: [{ weekday: 'asc' }, { opensAt: 'asc' }],
    }),
    prisma.branchOpeningException.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        date: {
          gte: midnightUtcOffsetBy(now, -EXCEPTION_LOOKBEHIND_DAYS),
          lte: midnightUtcOffsetBy(now, EXCEPTION_LOOKAHEAD_DAYS),
        },
      },
      select: { date: true, closed: true, opensAt: true, closesAt: true },
    }),
  ]);

  if (!branch) throw new Error('PUBLIC_STORE_BRANCH_NOT_FOUND');
  const timezone = branch.timezone;

  /*
   * O TURNO SO E CONSULTADO QUANDO DECIDE ALGUMA COISA — a filial que cadastrou
   * horario nao paga por ele. Nao e microtuning: e a diferenca entre a rota de
   * status custar tres ou quatro consultas em cada uma das 120 chamadas por
   * minuto que o teto permite por IP.
   */
  const hasOpenShift =
    windows.length > 0
      ? false
      : (await prisma.shift.count({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            status: 'OPEN',
          },
        })) > 0;

  // A pausa da FILIAL vale para todas as lojas. Por cima dela, a loja de uma
  // marca tem a propria pausa e a loja principal (sem marca) tem a dela: vale
  // a que acaba mais tarde. So a loja de uma marca paga a leitura extra.
  const brandPause = scope.brandId
    ? await prisma.brand.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: scope.brandId,
        },
        select: { publicPausedUntil: true },
      })
    : null;
  const pausedUntil = laterOf(
    settings?.publicStorePausedUntil ?? null,
    scope.brandId
      ? (brandPause?.publicPausedUntil ?? null)
      : (settings?.mainStorePausedUntil ?? null),
  );

  return {
    now,
    timezone,
    windows,
    exceptions: exceptions.map((exception) => ({
      // A coluna e `@db.Date` e o Prisma devolve meia-noite UTC. Formatar com o
      // fuso da filial moveria o feriado um dia para tras em todo o Brasil.
      date: exception.date.toISOString().slice(0, 10),
      closed: exception.closed,
      opensAt: exception.opensAt,
      closesAt: exception.closesAt,
    })),
    pausedUntil,
    hasOpenShift,
    ...(scope.brandClosed ? { brandClosed: true } : {}),
  };
}

function laterOf(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}

function midnightUtcOffsetBy(reference: Date, days: number): Date {
  return new Date(
    Date.UTC(
      reference.getUTCFullYear(),
      reference.getUTCMonth(),
      reference.getUTCDate() + days,
    ),
  );
}

/**
 * O horario de funcionamento visto de fora — status publico e validacao de
 * agendamento.
 *
 * A DECISAO NAO MORA AQUI. Este servico so busca as linhas e chama o modulo
 * puro; toda a regra (faixa, excecao, meia-noite, fuso, pausa) e testavel sem
 * banco em `branch-opening-hours.spec.ts`. Um servico que decidisse por si so
 * poderia ser exercitado com Postgres de pe, e a virada da meia-noite num
 * domingo de feriado nao seria provada nunca.
 */
@Injectable()
export class BranchOpeningHoursService {
  constructor(private readonly prisma: PrismaService) {}

  async state(
    scope: PublicStoreScope,
    now: Date = new Date(),
  ): Promise<StoreOpenState> {
    return decideStoreOpen(await readStoreOpenInput(this.prisma, scope, now));
  }

  /** O corpo de `GET /public/v1/s/:slug/status`. */
  async publicStatus(
    scope: PublicStoreScope,
    now: Date = new Date(),
  ): Promise<PublicStoreStatus> {
    return readPublicStoreStatus(this.prisma, scope, now);
  }

  /** A agenda aceita um pedido PARA aquele instante? Ver `scheduleAcceptsAt`. */
  async acceptsScheduleAt(
    scope: PublicStoreScope,
    instant: Date,
    now: Date = new Date(),
  ): Promise<boolean> {
    return scheduleAcceptsAt(
      await readStoreOpenInput(this.prisma, scope, now),
      instant,
    );
  }

  /** "AAAA-MM-DD" no fuso da filial — o formato das excecoes por data. */
  async localDate(scope: PublicStoreScope, at: Date = new Date()) {
    const branch = await this.prisma.branch.findUnique({
      where: {
        tenantId_id: { tenantId: scope.tenantId, id: scope.branchId },
      },
      select: { timezone: true },
    });
    if (!branch) throw new Error('PUBLIC_STORE_BRANCH_NOT_FOUND');
    return localDateKey(at, branch.timezone);
  }
}
