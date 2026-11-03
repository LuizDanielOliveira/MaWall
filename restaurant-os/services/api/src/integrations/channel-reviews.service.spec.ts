import { BadRequestException, ConflictException } from '@nestjs/common';
import { ProviderCommandStatus, ProviderCommandType } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import {
  IFOOD_REVIEW_ANSWER_MAX_LENGTH,
  IFOOD_REVIEW_ANSWER_MIN_LENGTH,
} from './adapters/ifood.adapter';
import { IntegrationAdapterError } from './contracts/integration-adapter';
import {
  ChannelReviewsService,
  liveHttpError,
  deliveryFromCommand,
  deliveryFromCommandStatus,
  isRecoverableDelivery,
  mergeSummaries,
  normalizePartnerReview,
  normalizePartnerSummary,
  REVIEW_ANSWER_MAX_LENGTH,
  REVIEW_ANSWER_MIN_LENGTH,
} from './channel-reviews.service';

type AnyRecord = Record<string, any>;

const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as JwtPayload;
/** O mesmo usuario, tipado: testes novos nao passam `any` como argumento. */
const TYPED_USER = USER;

const CONNECTION = {
  id: 'conn-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  provider: 'ifood',
  adapterVersion: 1,
  executionRevision: 1,
  status: 'ACTIVE',
  mode: 'READ_ONLY',
  secretRef: null,
  config: { merchantId: 'merchant-1' },
};

/**
 * Prisma de mentira com o pouco que o servico usa. Guardamos as CHAMADAS
 * porque metade do que este spec prova e "o upsert nao encostou na resposta".
 */
/** `id` ausente no filtro casa qualquer linha (a consulta ao vivo nao manda id). */
function sameIdOrAny(row: AnyRecord, id: unknown): boolean {
  return id === undefined || row.id === id;
}

function buildPrisma(state: {
  reviews?: AnyRecord[];
  connections?: AnyRecord[];
  commands?: AnyRecord[];
}) {
  const reviews = state.reviews ?? [];
  const connections = state.connections ?? [CONNECTION];
  const commands = state.commands ?? [];
  const calls = {
    created: [] as AnyRecord[],
    updated: [] as Array<{ where: AnyRecord; data: AnyRecord }>,
    journal: [] as AnyRecord[],
    /** Escritas do estado do espelho na conexao (reviewSyncedAt/skipReason). */
    mirror: [] as AnyRecord[],
  };
  const match = (row: AnyRecord, where: AnyRecord) =>
    Object.entries(where).every(([key, value]) => {
      if (value && typeof value === 'object' && 'in' in value) {
        return (value as { in: unknown[] }).in.includes(row[key]);
      }
      if (value && typeof value === 'object' && 'gte' in value) {
        return row[key] !== null && row[key] >= (value as AnyRecord).gte;
      }
      if (value instanceof Date)
        return (
          row[key] instanceof Date && row[key].getTime() === value.getTime()
        );
      return row[key] === value;
    });

  const prisma = {
    $queryRaw: jest.fn(() => Promise.resolve(connections)),
    $transaction: jest.fn(
      (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(prisma),
    ),
    channelReview: {
      findFirst: jest.fn(({ where }: { where: AnyRecord }) =>
        Promise.resolve(reviews.find((row) => match(row, where)) ?? null),
      ),
      findMany: jest.fn(({ where }: { where: AnyRecord }) =>
        Promise.resolve(reviews.filter((row) => match(row, where))),
      ),
      count: jest.fn(({ where }: { where: AnyRecord }) =>
        Promise.resolve(reviews.filter((row) => match(row, where)).length),
      ),
      create: jest.fn(({ data }: { data: AnyRecord }) => {
        calls.created.push(data);
        reviews.push({ id: `review-${reviews.length + 1}`, ...data });
        return Promise.resolve(reviews.at(-1));
      }),
      updateMany: jest.fn(
        ({ where, data }: { where: AnyRecord; data: AnyRecord }) => {
          const hits = reviews.filter((row) => match(row, where));
          calls.updated.push({ where, data });
          for (const hit of hits) Object.assign(hit, data);
          return Promise.resolve({ count: hits.length });
        },
      ),
    },
    integrationConnection: {
      findFirst: jest.fn(({ where }: { where: AnyRecord }) =>
        Promise.resolve(
          connections.find(
            (row) =>
              row.tenantId === where.tenantId &&
              // A consulta ao vivo procura a conexao da filial SEM id.
              sameIdOrAny(row, where.id),
          ) ?? null,
        ),
      ),
      findMany: jest.fn(() => Promise.resolve(connections)),
      updateMany: jest.fn(
        ({ where, data }: { where: AnyRecord; data: AnyRecord }) => {
          const hits = connections.filter(
            (row) => row.tenantId === where.tenantId && row.id === where.id,
          );
          calls.mirror.push({ where, data });
          for (const hit of hits) Object.assign(hit, data);
          return Promise.resolve({ count: hits.length });
        },
      ),
    },
    providerCommandJournal: {
      findMany: jest.fn(() => Promise.resolve(commands)),
      // `answer()` le o estado de envio da avaliacao antes de decidir entre
      // 409 e reenvio: sem este duplo o servico quebraria com TypeError, que
      // e um jeito de o teste passar sem provar nada.
      findFirst: jest.fn(({ where }: { where: AnyRecord }) =>
        Promise.resolve(
          commands.find(
            (row) =>
              (where.connectionId === undefined ||
                row.connectionId === where.connectionId) &&
              (where.externalId === undefined ||
                row.externalId === where.externalId) &&
              (where.idempotencyKey === undefined ||
                row.idempotencyKey === where.idempotencyKey),
          ) ?? null,
        ),
      ),
      updateMany: jest.fn(
        ({ where, data }: { where: AnyRecord; data: AnyRecord }) => {
          const hits = commands.filter((row) => match(row, where));
          hits.forEach((row) => {
            Object.assign(row, data);
          });
          return Promise.resolve({ count: hits.length });
        },
      ),
      upsert: jest.fn((args: { create: AnyRecord; update: AnyRecord }) => {
        calls.journal.push(structuredClone(args));
        const previous = commands.find(
          (row) =>
            row.connectionId === args.create.connectionId &&
            row.idempotencyKey === args.create.idempotencyKey,
        );
        if (previous) {
          Object.assign(previous, args.update);
          return Promise.resolve(previous);
        }
        const row = { id: `command-${commands.length + 1}`, ...args.create };
        commands.push(row);
        return Promise.resolve(row);
      }),
    },
  };
  return { prisma, calls, reviews, commands };
}

function buildService(prisma: AnyRecord, adapter: AnyRecord | null = {}) {
  const connections: AnyRecord = {
    context: jest.fn(() => ({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      secretRef: null,
      config: { merchantId: 'merchant-1' },
    })),
  };
  const registry: AnyRecord = {
    get: jest.fn(() => {
      if (adapter === null) throw new Error('adapter indisponivel');
      return adapter;
    }),
  };
  const emitted: AnyRecord[] = [];
  const realtime: AnyRecord = {
    emitToBranch: jest.fn(
      (tenantId: string, branchId: string, event: string, data: unknown) =>
        emitted.push({ tenantId, branchId, event, data }),
    ),
  };
  const audits: AnyRecord[] = [];
  const audit: AnyRecord = {
    create: jest.fn((input: AnyRecord) => {
      audits.push(input);
      return Promise.resolve(input);
    }),
  };
  const killSwitch = { assert: jest.fn().mockResolvedValue({ allowed: true }) };
  const service = new ChannelReviewsService(
    prisma as never,
    connections as never,
    registry as never,
    realtime as never,
    audit as never,
    killSwitch as never,
  );
  return { service, emitted, audits, registry, killSwitch };
}

describe('normalizePartnerReview', () => {
  it('descarta item sem id: sem chave nao existe upsert', () => {
    expect(normalizePartnerReview({ rating: 5 })).toBeNull();
    expect(normalizePartnerReview(null)).toBeNull();
  });

  it('nota ausente vira null, NUNCA zero', () => {
    const parsed = normalizePartnerReview({ id: 'r1', comment: 'ok' });
    expect(parsed?.rating).toBeNull();
  });

  it('nota fora de 0..5 e recusada em vez de virar numero real', () => {
    expect(normalizePartnerReview({ id: 'r1', rating: 9 })?.rating).toBeNull();
    expect(normalizePartnerReview({ id: 'r1', rating: 0 })?.rating).toBe(0);
  });

  it('data ilegivel vira null (nunca Invalid Date na tela)', () => {
    expect(
      normalizePartnerReview({ id: 'r1', createdAt: 'ontem' })?.publishedAt,
    ).toBeNull();
  });

  it('sem `orderId` achatado, o pedido vem de `order.id` do Review v2', () => {
    expect(
      normalizePartnerReview({
        id: 'r1',
        orderId: null,
        order: { id: 'order-9', shortId: '1234', createdAt: null },
      })?.orderId,
    ).toBe('order-9');
  });

  it('o payload guarda o objeto CRU do parceiro, nao a versao ja interpretada', () => {
    // O shape dos campos de avaliacao ainda nao esta confirmado (loja de teste
    // sem avaliacoes): guardar o cru e o que vai permitir ajustar o parser com
    // evidencia quando a primeira avaliacao real chegar.
    const parsed = normalizePartnerReview({
      id: 'r1',
      rating: 5,
      raw: { id: 'r1', score: 5, campoQueAindaNaoConhecemos: 'x' },
    });
    expect(parsed?.payload).toEqual({
      id: 'r1',
      score: 5,
      campoQueAindaNaoConhecemos: 'x',
    });
  });
});

describe('normalizePartnerSummary', () => {
  it('resumo vazio e INDISPONIVEL, nao um resumo zerado', () => {
    expect(normalizePartnerSummary({})).toEqual({
      unavailable: true,
      reason: 'REVIEW_SUMMARY_EMPTY',
    });
  });

  it('preserva o motivo quando o adapter ja diz indisponivel', () => {
    expect(
      normalizePartnerSummary({
        unavailable: true,
        reason: 'REVIEW_FORBIDDEN',
      }),
    ).toEqual({ unavailable: true, reason: 'REVIEW_FORBIDDEN' });
  });

  it('zero na distribuicao e valor REAL e sobrevive', () => {
    expect(
      normalizePartnerSummary({
        average: 4.5,
        count: 10,
        distribution: { '1': 0, '5': 10 },
      }),
    ).toEqual({ average: 4.5, count: 10, distribution: { '1': 0, '5': 10 } });
  });

  it('validReviewsCount do parceiro sobrevive como validCount (e ausente nao vira zero)', () => {
    expect(
      normalizePartnerSummary({
        average: 4.2,
        count: 30,
        distribution: null,
        validCount: 25,
      }),
    ).toEqual({ average: 4.2, count: 30, distribution: null, validCount: 25 });
    expect(
      normalizePartnerSummary({ average: 4.2, count: 30, distribution: null }),
    ).not.toHaveProperty('validCount');
  });
});

describe('mergeSummaries', () => {
  it('pondera pela quantidade — media das medias mentiria', () => {
    expect(
      mergeSummaries([
        { average: 5, count: 90, distribution: null },
        { average: 1, count: 10, distribution: null },
      ]),
    ).toEqual({ average: 4.6, count: 100, distribution: null });
  });

  it('sem quantidade em alguma parte nao ha media', () => {
    expect(
      mergeSummaries([
        { average: 5, count: null, distribution: null },
        { average: 1, count: 10, distribution: null },
      ]),
    ).toEqual({ average: null, count: null, distribution: null });
  });

  it('validCount so soma quando TODAS as partes trazem o numero', () => {
    expect(
      mergeSummaries([
        { average: 5, count: 90, distribution: null, validCount: 80 },
        { average: 1, count: 10, distribution: null, validCount: 7 },
      ]),
    ).toMatchObject({ count: 100, validCount: 87 });
    expect(
      mergeSummaries([
        { average: 5, count: 90, distribution: null, validCount: 80 },
        { average: 1, count: 10, distribution: null },
      ]),
    ).not.toHaveProperty('validCount');
  });
});

describe('ChannelReviewsService.syncDueConnections', () => {
  it('cria a avaliacao nova e anuncia por realtime SO com ids', async () => {
    const { prisma, calls } = buildPrisma({ reviews: [] });
    const fetchReviews = jest.fn(() =>
      Promise.resolve({
        items: [
          {
            id: 'ext-1',
            rating: 4,
            comment: 'demorou mas chegou quente',
            customerName: 'Ana',
            orderId: 'order-ext-1',
            createdAt: '2026-07-30T12:00:00.000Z',
            answered: false,
            answer: null,
          },
        ],
        page: 1,
        size: 50,
        hasNextPage: false,
      }),
    );
    const h = buildService(prisma, { fetchReviews });

    const result = await h.service.syncDueConnections(new Date());

    expect(result).toMatchObject({ connections: 1, created: 1, updated: 0 });
    expect(calls.created[0]).toMatchObject({
      tenantId: 'tenant-1',
      connectionId: 'conn-1',
      externalId: 'ext-1',
      rating: 4,
      answered: false,
    });
    // O payload do evento nao carrega comentario nem nome do cliente: a sala
    // do socket nao tem a permissao desta tela.
    expect(h.emitted).toEqual([
      {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        event: 'channel.review',
        data: { reviewId: 'ext-1', connectionId: 'conn-1' },
      },
    ]);
  });

  it('NUNCA sobrescreve a resposta local ja escrita', async () => {
    const answeredAt = new Date('2026-07-31T10:00:00.000Z');
    const { prisma, calls, reviews } = buildPrisma({
      reviews: [
        {
          id: 'review-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          connectionId: 'conn-1',
          externalId: 'ext-1',
          orderId: null,
          rating: 4,
          comment: 'antigo',
          customerName: 'Ana',
          publishedAt: null,
          answered: true,
          answerText: 'Obrigado! Vamos melhorar o tempo.',
          answeredAt,
        },
      ],
    });
    // O parceiro ainda devolve a avaliacao SEM resposta (a pagina dele demora
    // a refletir) e com o comentario atualizado.
    const fetchReviews = jest.fn(() =>
      Promise.resolve({
        items: [
          {
            id: 'ext-1',
            rating: 4,
            comment: 'novo texto',
            customerName: 'Ana',
            orderId: null,
            createdAt: null,
            answered: false,
            answer: null,
          },
        ],
        page: 1,
        size: 50,
        hasNextPage: false,
      }),
    );
    const h = buildService(prisma, { fetchReviews });

    await h.service.syncDueConnections(new Date());

    // O update existe (o comentario mudou) mas NAO toca nos campos de resposta.
    expect(calls.updated).toHaveLength(1);
    expect(Object.keys(calls.updated[0].data)).not.toContain('answered');
    expect(Object.keys(calls.updated[0].data)).not.toContain('answerText');
    expect(Object.keys(calls.updated[0].data)).not.toContain('answeredAt');
    expect(reviews[0].answered).toBe(true);
    expect(reviews[0].answerText).toBe('Obrigado! Vamos melhorar o tempo.');
    expect(reviews[0].answeredAt).toBe(answeredAt);
  });

  it('403 do modulo Review e execucao PULADA com motivo, nao erro', async () => {
    const { prisma } = buildPrisma({ reviews: [] });
    const forbidden = Object.assign(new Error('sem modulo'), {
      code: 'IFOOD_REVIEW_FORBIDDEN',
    });
    const fetchReviews = jest.fn(() => Promise.reject(forbidden));
    const h = buildService(prisma, { fetchReviews });

    const result = await h.service.syncDueConnections(new Date());

    expect(result.skipped).toEqual([
      { connectionId: 'conn-1', reason: 'IFOOD_REVIEW_FORBIDDEN' },
    ]);
    expect(result.created).toBe(0);
  });

  it('adapter sem o modulo pula com nome proprio (nunca quebra o ciclo)', async () => {
    const { prisma } = buildPrisma({ reviews: [] });
    const h = buildService(prisma, {});

    const result = await h.service.syncDueConnections(new Date());

    expect(result.skipped).toEqual([
      { connectionId: 'conn-1', reason: 'ADAPTER_WITHOUT_REVIEWS' },
    ]);
  });

  it('APRENDE a resposta que o dono escreveu no app do parceiro', async () => {
    // A linha ja existe sem resposta e sem autor local. Sem adotar a resposta
    // do parceiro, o filtro "nao respondidas" cobraria para sempre uma
    // avaliacao ja respondida — e responder de novo geraria uma segunda
    // resposta que o parceiro recusa.
    const { prisma, calls, reviews } = buildPrisma({
      reviews: [
        {
          id: 'review-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          connectionId: 'conn-1',
          externalId: 'ext-1',
          orderId: null,
          rating: 4,
          comment: 'ok',
          customerName: 'Ana',
          publishedAt: null,
          answered: false,
          answerText: null,
          answeredAt: null,
          answeredByUserId: null,
        },
      ],
    });
    const fetchReviews = jest.fn(() =>
      Promise.resolve({
        items: [
          {
            id: 'ext-1',
            rating: 4,
            comment: 'ok',
            customerName: 'Ana',
            orderId: null,
            createdAt: null,
            answered: true,
            answer: {
              text: 'Obrigado pelo retorno!',
              createdAt: '2026-07-31T10:00:00.000Z',
            },
          },
        ],
        page: 1,
        size: 50,
        hasNextPage: false,
      }),
    );
    const h = buildService(prisma, { fetchReviews });

    const result = await h.service.syncDueConnections(new Date());

    expect(result).toMatchObject({ updated: 1 });
    expect(calls.updated[0].data).toMatchObject({
      answered: true,
      answerText: 'Obrigado pelo retorno!',
    });
    expect(reviews[0].answered).toBe(true);
    // Continua sem autor local: quem respondeu foi a loja no app do parceiro.
    expect(reviews[0].answeredByUserId).toBeNull();
  });

  it('pede so a JANELA nova depois que o espelho ja tem avaliacao', async () => {
    // Sem `dateFrom`, uma loja com milhares de avaliacoes refaz as mesmas 20
    // paginas a cada rodada e nunca alcanca as seguintes.
    const publishedAt = new Date('2026-07-30T12:00:00.000Z');
    const { prisma } = buildPrisma({
      reviews: [
        {
          id: 'review-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          connectionId: 'conn-1',
          externalId: 'ext-1',
          orderId: null,
          rating: 5,
          comment: null,
          customerName: null,
          publishedAt,
          answered: false,
          answerText: null,
          answeredAt: null,
          answeredByUserId: null,
        },
      ],
    });
    const fetchReviews = jest.fn(() =>
      Promise.resolve({
        items: [],
        page: 1,
        size: 50,
        hasNextPage: false,
      }),
    );
    const h = buildService(prisma, { fetchReviews });

    // Mantem a avaliacao recente: o clamp real de 90 dias usa Date.now().
    const now = Date.parse('2026-07-31T12:00:00.000Z');
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await h.service.syncDueConnections(new Date(now));

      const query = fetchReviews.mock.calls[0][1] as Record<string, unknown>;
      expect(typeof query.dateFrom).toBe('string');
      // Com folga para tras: `publishedAt` e a hora do PARCEIRO, e pedir a
      // partir da mais nova conhecida perderia o que chegou com carimbo anterior.
      expect(Date.parse(query.dateFrom as string)).toBeLessThan(
        publishedAt.getTime(),
      );
    } finally {
      clock.mockRestore();
    }
  });

  it('a janela elege a mais nova COM data: publishedAt e nullable e no Postgres DESC e NULLS FIRST', async () => {
    // UMA avaliacao sem data reconhecida vencia o `findFirst` (o shape do
    // item nao esta confirmado — IFOOD_REVIEW_ITEM_SHAPE), o guard
    // `if (!newest?.publishedAt) return null` disparava e a janela
    // incremental ficava DESLIGADA para sempre: a varredura voltava a bater
    // no teto de 20 paginas e as avaliacoes novas nunca entravam.
    const { prisma } = buildPrisma({ reviews: [] });
    const fetchReviews = jest.fn(() =>
      Promise.resolve({
        items: [],
        page: 1,
        size: 50,
        hasNextPage: false,
      }),
    );
    const h = buildService(prisma, { fetchReviews });

    await h.service.syncDueConnections(new Date());

    const args = prisma.channelReview.findFirst.mock.calls.at(-1)?.[0];
    expect(args?.orderBy).toEqual({
      publishedAt: { sort: 'desc', nulls: 'last' },
    });
  });

  it('espelho mais velho que 90 dias: a janela sai com FOLGA, nunca colada no piso', async () => {
    // O piso e recalculado do outro lado (`fetchReviews`) alguns instantes
    // depois, com a MESMA regra de 90 dias e comparacao ESTRITA. Devolver o
    // piso cru fazia a chamada estourar IFOOD_REVIEW_WINDOW_TOO_OLD por um
    // milissegundo decorrido, e a rodada inteira daquela conexao se perdia
    // num skip logado uma unica vez.
    const publishedAt = new Date(Date.now() - 118 * 24 * 60 * 60 * 1_000);
    const { prisma } = buildPrisma({
      reviews: [
        {
          id: 'review-antiga',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          connectionId: 'conn-1',
          externalId: 'ext-1',
          orderId: null,
          rating: 5,
          comment: null,
          customerName: null,
          publishedAt,
          answered: false,
          answerText: null,
          answeredAt: null,
          answeredByUserId: null,
        },
      ],
    });
    const fetchReviews = jest.fn(() =>
      Promise.resolve({
        items: [],
        page: 1,
        size: 50,
        hasNextPage: false,
      }),
    );
    const h = buildService(prisma, { fetchReviews });

    await h.service.syncDueConnections(new Date());

    const query = fetchReviews.mock.calls[0][1] as Record<string, unknown>;
    const floor = Date.now() - 90 * 24 * 60 * 60 * 1_000;
    // Estritamente DEPOIS do piso: e a folga que remove a corrida de relogios.
    expect(Date.parse(query.dateFrom as string)).toBeGreaterThan(floor);
  });

  it('primeira varredura da conexao vai SEM janela (nao ha espelho para partir)', async () => {
    const { prisma } = buildPrisma({ reviews: [] });
    const fetchReviews = jest.fn(() =>
      Promise.resolve({
        items: [],
        page: 1,
        size: 50,
        hasNextPage: false,
      }),
    );
    const h = buildService(prisma, { fetchReviews });

    await h.service.syncDueConnections(new Date());

    expect(fetchReviews.mock.calls[0][1]).toEqual({ page: 1, size: 50 });
  });

  it('P2002 de outra instancia NAO aborta a rodada da conexao', async () => {
    // Duas instancias ficam "due" na mesma janela e criam a mesma avaliacao.
    // Antes, a perdedora levava a excecao ate o catch por conexao e as
    // avaliacoes seguintes daquela pagina nao eram espelhadas.
    const { prisma } = buildPrisma({ reviews: [] });
    let first = true;
    prisma.channelReview.create = jest.fn(({ data }: { data: AnyRecord }) => {
      if (first) {
        first = false;
        return Promise.reject(
          Object.assign(new Error('unique'), { code: 'P2002' }),
        );
      }
      return Promise.resolve({ id: 'review-2', ...data });
    });
    const fetchReviews = jest.fn(() =>
      Promise.resolve({
        items: [
          { id: 'ext-1', rating: 5, answered: false, answer: null },
          { id: 'ext-2', rating: 1, answered: false, answer: null },
        ],
        page: 1,
        size: 50,
        hasNextPage: false,
      }),
    );
    const h = buildService(prisma, { fetchReviews });

    const result = await h.service.syncDueConnections(new Date());

    expect(result.skipped).toEqual([]);
    // A segunda avaliacao da pagina foi espelhada mesmo com a colisao na
    // primeira, e a colisao nao virou "motivo de negocio" no resumo.
    expect(result.created).toBe(1);
    expect(prisma.channelReview.create).toHaveBeenCalledTimes(2);
  });

  it('respeita o intervalo: a segunda rodada seguida nao chama o parceiro', async () => {
    const { prisma } = buildPrisma({ reviews: [] });
    const fetchReviews = jest.fn(() =>
      Promise.resolve({
        items: [],
        page: 1,
        size: 50,
        hasNextPage: false,
      }),
    );
    const h = buildService(prisma, { fetchReviews });
    const now = new Date('2026-07-31T12:00:00.000Z');

    await h.service.syncDueConnections(now);
    await h.service.syncDueConnections(new Date(now.getTime() + 1_000));

    expect(fetchReviews).toHaveBeenCalledTimes(1);
  });
});

describe('ChannelReviewsService.answer', () => {
  const review = () => ({
    id: 'review-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    connectionId: 'conn-1',
    externalId: 'ext-1',
    answered: false,
  });

  it('grava local, enfileira ANSWER_REVIEW e devolve PENDING (nao "enviado")', async () => {
    const { prisma, calls } = buildPrisma({ reviews: [review()] });
    const h = buildService(prisma, {});

    const result = await h.service.answer(
      USER,
      'review-1',
      '  Obrigado pelo retorno!  ',
    );

    expect(result.ok).toBe(true);
    // PENDING e a verdade: ninguem falou com o parceiro ainda.
    expect(result.answerDelivery).toBe('PENDING');
    expect(calls.updated[0].where).toMatchObject({
      id: 'review-1',
      tenantId: 'tenant-1',
      answered: false,
    });
    expect(calls.updated[0].data).toMatchObject({
      answered: true,
      answerText: 'Obrigado pelo retorno!',
      answeredByUserId: 'user-1',
    });
    const journal = calls.journal[0];
    expect(journal.create).toMatchObject({
      tenantId: 'tenant-1',
      connectionId: 'conn-1',
      merchantRef: 'merchant-1',
      externalId: 'ext-1',
      type: ProviderCommandType.ANSWER_REVIEW,
      payload: { text: 'Obrigado pelo retorno!', reviewId: 'ext-1' },
    });
    expect(h.audits[0]).toMatchObject({
      action: 'channel.review.answered',
      entity: 'ChannelReview',
      entityId: 'review-1',
    });
  });

  it('segunda resposta e 409', async () => {
    const answered = { ...review(), answered: true };
    const { prisma } = buildPrisma({ reviews: [answered] });
    const h = buildService(prisma, {});

    await expect(
      h.service.answer(USER, 'review-1', 'resposta valida do lojista'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('resposta RECUSADA pelo parceiro pode ser reenviada — nao trava para sempre', async () => {
    // Enquanto o modulo Review nao tem homologacao, o comando volta 403 e o
    // diario marca REJECTED. Antes, a avaliacao ficava `answered: true` para
    // sempre: sumia do filtro "nao respondidas", o formulario nunca reaparecia
    // e todo POST novo era 409 — uma avaliacao publica sem resposta e sem
    // nenhum caminho de recuperacao em rota nenhuma.
    const answeredAt = new Date('2026-07-31T10:00:00.000Z');
    const rejected = {
      ...review(),
      answered: true,
      answerText: 'texto anterior que nunca saiu daqui',
      answeredAt,
      answeredByUserId: 'user-1',
    };
    const { prisma, calls, reviews } = buildPrisma({
      reviews: [rejected],
      commands: [
        {
          connectionId: 'conn-1',
          externalId: 'ext-1',
          status: ProviderCommandStatus.REJECTED,
          lastError: 'HTTP 403',
        },
      ],
    });
    const h = buildService(prisma, {});

    await expect(
      h.service.answer(USER, 'review-1', 'resposta nova depois da homologacao'),
    ).resolves.toMatchObject({ ok: true, answerDelivery: 'PENDING' });

    // O claim usa o carimbo anterior como token: duas tentativas simultaneas
    // de reenvio nao viram dois comandos.
    expect(calls.updated[0].where).toMatchObject({
      answered: true,
      answeredAt,
    });
    expect(reviews[0].answerText).toBe('resposta nova depois da homologacao');
    // O ramo `update` do diario deixa de ser codigo morto: a linha residual
    // volta a PENDING com o texto novo.
    expect(calls.journal[0].update).toMatchObject({
      status: ProviderCommandStatus.PENDING,
      payload: { text: 'resposta nova depois da homologacao' },
    });
  });

  it('parceiro respondeu 409/422 ("ja respondida"): estado FINAL, sem "envie de novo" — novo POST e 409', async () => {
    // O diario guarda REJECTED com o codigo do adapter no lastError. Antes,
    // REJECTED era sempre recuperavel e a tela oferecia o formulario de novo
    // — e o parceiro respondia 409 de novo, para sempre.
    const { prisma } = buildPrisma({
      reviews: [{ ...review(), answered: true, answeredAt: new Date() }],
      commands: [
        {
          connectionId: 'conn-1',
          externalId: 'ext-1',
          status: ProviderCommandStatus.REJECTED,
          lastError:
            'IFOOD_REVIEW_ALREADY_ANSWERED: O iFood ja tem uma resposta publicada para esta avaliacao (HTTP 409).',
        },
      ],
    });
    const h = buildService(prisma, {});

    await expect(
      h.service.answer(USER, 'review-1', 'resposta valida do lojista'),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_REVIEW_ALREADY_ANSWERED' },
    });

    // E a lista mostra o estado proprio, sem o erro tecnico ao lado.
    const page = await h.service.list(USER, {});
    expect(page.items[0]).toMatchObject({
      answered: true,
      answerDelivery: 'ALREADY_ANSWERED',
      answerError: null,
    });
  });

  it('estado da avaliacao no iFood nao aceita resposta (NOT_ANSWERABLE): 409 proprio, sem reenvio, e a lista mostra o motivo', async () => {
    // O 409 do ESTADO (so NOT_REPLIED aceita resposta) nao e "ja respondida":
    // a tela precisa dizer o motivo do parceiro, e reenviar so repetiria a
    // recusa.
    const lastError =
      'IFOOD_REVIEW_STATUS_NOT_ANSWERABLE: O iFood nao aceita resposta nesta avaliacao (HTTP 409): Review must have status NOT_REPLIED to receive an answer';
    const { prisma, calls } = buildPrisma({
      reviews: [{ ...review(), answered: true, answeredAt: new Date() }],
      commands: [
        {
          connectionId: 'conn-1',
          externalId: 'ext-1',
          status: ProviderCommandStatus.REJECTED,
          lastError,
        },
      ],
    });
    const h = buildService(prisma, {});

    await expect(
      h.service.answer(TYPED_USER, 'review-1', 'resposta valida do lojista'),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'CHANNEL_REVIEW_STATUS_NOT_ANSWERABLE' },
    });
    expect(calls.updated).toHaveLength(0);
    expect(calls.journal).toHaveLength(0);

    const page = await h.service.list(TYPED_USER, {});
    expect(page.items[0]).toMatchObject({
      answerDelivery: 'NOT_ANSWERABLE',
      answerError: lastError,
    });
  });

  it('resposta ainda EM VOO continua sendo 409 (reenviar geraria duas)', async () => {
    const { prisma } = buildPrisma({
      reviews: [{ ...review(), answered: true, answeredAt: new Date() }],
      commands: [
        {
          connectionId: 'conn-1',
          externalId: 'ext-1',
          status: ProviderCommandStatus.IN_FLIGHT,
          lastError: null,
        },
      ],
    });
    const h = buildService(prisma, {});

    await expect(
      h.service.answer(USER, 'review-1', 'resposta valida do lojista'),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_REVIEW_ALREADY_ANSWERED' },
    });
  });

  it('corrida de dois cliques: quem perde o updateMany recebe 409', async () => {
    const { prisma } = buildPrisma({ reviews: [review()] });
    // Simula o perdedor: o updateMany condicionado a `answered:false` nao
    // alcanca linha nenhuma porque o vencedor ja commitou.
    prisma.channelReview.updateMany = jest.fn(() =>
      Promise.resolve({ count: 0 }),
    );
    const h = buildService(prisma, {});

    await expect(
      h.service.answer(USER, 'review-1', 'resposta valida do lojista'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  // Os limites sao os do PARCEIRO (10..300), medidos pela sonda do adapter e
  // importados de la — nao os 1..1000 que o contrato entre agentes supunha.
  it('os limites vem do adapter, nao de um numero escolhido aqui', () => {
    expect(REVIEW_ANSWER_MIN_LENGTH).toBe(IFOOD_REVIEW_ANSWER_MIN_LENGTH);
    expect(REVIEW_ANSWER_MAX_LENGTH).toBe(IFOOD_REVIEW_ANSWER_MAX_LENGTH);
  });

  it.each([
    ['', 'vazio'],
    ['   ', 'so espaco'],
    ['curto', 'abaixo do minimo do parceiro'],
    ['x'.repeat(IFOOD_REVIEW_ANSWER_MAX_LENGTH + 1), 'acima do maximo'],
  ])('texto %s e 400 (%s)', async (text) => {
    const { prisma } = buildPrisma({ reviews: [review()] });
    const h = buildService(prisma, {});
    await expect(
      h.service.answer(USER, 'review-1', text),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([IFOOD_REVIEW_ANSWER_MIN_LENGTH, IFOOD_REVIEW_ANSWER_MAX_LENGTH])(
    'exatamente %i caracteres passa (o limite e inclusivo dos dois lados)',
    async (length) => {
      const { prisma } = buildPrisma({ reviews: [review()] });
      const h = buildService(prisma, {});
      await expect(
        h.service.answer(USER, 'review-1', 'x'.repeat(length)),
      ).resolves.toMatchObject({ ok: true });
    },
  );
});

describe('estado do ESPELHO de avaliacoes (lista vazia nao e "nada pendente")', () => {
  it('403 do modulo Review grava o motivo NA CONEXAO, nao so num log em memoria', async () => {
    // O `noteSkip` deduplica em memoria e some no restart: nenhuma tela via o
    // motivo. Sem esta linha no banco, a rota devolvia `items: []` e o painel
    // afirmava "nada pendente com o cliente" enquanto a loja acumulava
    // avaliacoes 1-2 estrelas sem resposta no app do parceiro.
    const { prisma, calls } = buildPrisma({ reviews: [] });
    const fetchReviews = jest.fn(() =>
      Promise.reject(
        Object.assign(new Error('403'), {
          code: 'IFOOD_REVIEWS_FORBIDDEN',
        }),
      ),
    );
    const h = buildService(prisma, { fetchReviews });

    const result = await h.service.syncDueConnections(new Date());

    expect(result.skipped).toEqual([
      { connectionId: 'conn-1', reason: 'IFOOD_REVIEWS_FORBIDDEN' },
    ]);
    expect(calls.mirror.at(-1)?.data).toMatchObject({
      reviewSyncSkipReason: 'IFOOD_REVIEWS_FORBIDDEN',
    });
  });

  it('rodada bem-sucedida LIMPA o motivo e carimba a hora', async () => {
    const { prisma, calls } = buildPrisma({ reviews: [] });
    const fetchReviews = jest.fn(() =>
      Promise.resolve({
        items: [],
        page: 1,
        size: 50,
        hasNextPage: false,
      }),
    );
    const h = buildService(prisma, { fetchReviews });
    const now = new Date('2026-08-01T12:00:00.000Z');

    await h.service.syncDueConnections(now);

    expect(calls.mirror.at(-1)?.data).toEqual({
      reviewSyncSkipReason: null,
      reviewSyncedAt: now,
    });
  });

  it('list() diz que o espelho esta PARADO quando alguma conexao pulou', async () => {
    const { prisma } = buildPrisma({
      reviews: [],
      connections: [
        {
          ...CONNECTION,
          status: 'ACTIVE',
          reviewSyncedAt: null,
          reviewSyncSkipReason: 'IFOOD_REVIEWS_FORBIDDEN',
        },
      ],
    });
    const h = buildService(prisma, {});

    const result = await h.service.list(USER, {});

    expect(result.items).toEqual([]);
    expect(result.mirror).toEqual({
      ok: false,
      reason: 'IFOOD_REVIEWS_FORBIDDEN',
      syncedAt: null,
    });
  });

  it('list() nao promete lista valida antes da PRIMEIRA varredura completa', async () => {
    const { prisma } = buildPrisma({
      reviews: [],
      connections: [
        {
          ...CONNECTION,
          status: 'ACTIVE',
          reviewSyncedAt: null,
          reviewSyncSkipReason: null,
        },
      ],
    });
    const h = buildService(prisma, {});

    const result = await h.service.list(USER, {});

    expect(result.mirror).toEqual({
      ok: false,
      reason: 'NEVER_SYNCED',
      syncedAt: null,
    });
  });

  it('espelho alimentado e sem skip: a lista vazia PODE ser lida como "nada pendente"', async () => {
    const syncedAt = new Date('2026-08-01T12:00:00.000Z');
    const { prisma } = buildPrisma({
      reviews: [],
      connections: [
        {
          ...CONNECTION,
          status: 'ACTIVE',
          reviewSyncedAt: syncedAt,
          reviewSyncSkipReason: null,
        },
      ],
    });
    const h = buildService(prisma, {});

    const result = await h.service.list(USER, {});

    expect(result.mirror).toEqual({
      ok: true,
      reason: null,
      syncedAt: syncedAt.toISOString(),
    });
  });
});

describe('ChannelReviewsService.list', () => {
  it('sem resumo do parceiro o summary e null — nunca calculado do espelho', async () => {
    const { prisma } = buildPrisma({
      reviews: [
        {
          id: 'review-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          connectionId: 'conn-1',
          externalId: 'ext-1',
          orderId: null,
          rating: 1,
          comment: 'ruim',
          customerName: null,
          publishedAt: null,
          answered: false,
          answerText: null,
          answeredAt: null,
          answeredByUserId: null,
        },
      ],
    });
    // Adapter SEM fetchReviewSummary: o resumo nao existe.
    const h = buildService(prisma, {});

    const result = await h.service.list(USER, {});

    expect(result.summary).toBeNull();
    expect(result.total).toBe(1);
    expect(result.items[0]).toMatchObject({ rating: 1, answered: false });
  });

  it('mostra o estado do ENVIO separado de "respondido aqui"', async () => {
    const { prisma } = buildPrisma({
      reviews: [
        {
          id: 'review-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          connectionId: 'conn-1',
          externalId: 'ext-1',
          orderId: null,
          rating: 5,
          comment: null,
          customerName: null,
          publishedAt: null,
          answered: true,
          answerText: 'valeu',
          answeredAt: new Date('2026-07-31T10:00:00.000Z'),
          answeredByUserId: 'user-1',
        },
      ],
      commands: [
        {
          connectionId: 'conn-1',
          externalId: 'ext-1',
          status: ProviderCommandStatus.PENDING,
          lastError: null,
        },
      ],
    });
    const h = buildService(prisma, {});

    const result = await h.service.list(USER, {});

    expect(result.items[0].answered).toBe(true);
    // Respondido AQUI, ainda nao entregue LA — a distincao que o dono precisa.
    expect(result.items[0].answerDelivery).toBe('PENDING');
  });
});

describe('deliveryFromCommand (status + lastError)', () => {
  it('REJECTED com IFOOD_REVIEW_ALREADY_ANSWERED vira ALREADY_ANSWERED, que NAO e recuperavel', () => {
    expect(
      deliveryFromCommand({
        status: ProviderCommandStatus.REJECTED,
        lastError: 'IFOOD_REVIEW_ALREADY_ANSWERED: ja publicada (HTTP 422)',
      }),
    ).toBe('ALREADY_ANSWERED');
    // Outra recusa continua REJECTED e recuperavel.
    expect(
      deliveryFromCommand({
        status: ProviderCommandStatus.REJECTED,
        lastError: 'IFOOD_REVIEW_ANSWER_FORBIDDEN: 403',
      }),
    ).toBe('REJECTED');
    // O prefixo so conta em REJECTED: SUCCEEDED com lixo no lastError e SENT.
    expect(
      deliveryFromCommand({
        status: ProviderCommandStatus.SUCCEEDED,
        lastError: 'IFOOD_REVIEW_ALREADY_ANSWERED',
      }),
    ).toBe('SENT');
    expect(isRecoverableDelivery('ALREADY_ANSWERED')).toBe(false);
    expect(isRecoverableDelivery('REJECTED')).toBe(true);
  });

  it('REJECTED com IFOOD_REVIEW_STATUS_NOT_ANSWERABLE vira NOT_ANSWERABLE, final e NAO recuperavel', () => {
    expect(
      deliveryFromCommand({
        status: ProviderCommandStatus.REJECTED,
        lastError:
          'IFOOD_REVIEW_STATUS_NOT_ANSWERABLE: O iFood nao aceita resposta nesta avaliacao (HTTP 422): Review must have status NOT_REPLIED to receive an answer',
      }),
    ).toBe('NOT_ANSWERABLE');
    // So em REJECTED: um FAILED com o mesmo texto continua FAILED.
    expect(
      deliveryFromCommand({
        status: ProviderCommandStatus.FAILED,
        lastError: 'IFOOD_REVIEW_STATUS_NOT_ANSWERABLE',
      }),
    ).toBe('FAILED');
    expect(isRecoverableDelivery('NOT_ANSWERABLE')).toBe(false);
  });
});

describe('ChannelReviewsService.fetchPartnerReview', () => {
  const review = () => ({
    id: 'review-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    connectionId: 'conn-1',
    externalId: 'ext-1',
    answered: false,
    answerText: null,
    answeredAt: null,
    answeredByUserId: null,
  });

  it('le o parceiro ao vivo e, se la ja ha resposta, marca o espelho como respondido com o texto DO PARCEIRO', async () => {
    const { prisma, calls, reviews } = buildPrisma({ reviews: [review()] });
    const fetchReview = jest.fn(() =>
      Promise.resolve({
        id: 'ext-1',
        rating: 2,
        comment: 'Frio',
        customerName: 'Ana',
        orderId: 'order-x',
        createdAt: '2026-08-20T12:00:00.000Z',
        answered: true,
        answer: {
          text: 'Sentimos muito.',
          createdAt: '2026-08-21T09:00:00.000Z',
        },
      }),
    );
    const h = buildService(prisma, { fetchReview });

    const view = await h.service.fetchPartnerReview(USER, 'review-1');
    expect(fetchReview).toHaveBeenCalledWith(expect.anything(), 'ext-1');
    expect(view.unavailable).toBe(false);
    expect(view.partner).toMatchObject({
      id: 'ext-1',
      answered: true,
      answer: { text: 'Sentimos muito.' },
    });
    expect(view.mirror).toMatchObject({
      answered: true,
      answerText: 'Sentimos muito.',
      answeredByUserId: null,
    });
    expect(calls.updated[0].where).toMatchObject({
      id: 'review-1',
      tenantId: 'tenant-1',
      answered: false,
    });
    expect(reviews[0].answered).toBe(true);
  });

  it('parceiro SEM resposta nao apaga o texto gravado aqui; 404 la e 404 aqui; adapter sem o metodo degrada com motivo', async () => {
    const local = {
      ...review(),
      answered: true,
      answerText: 'na fila',
      answeredAt: new Date(),
      answeredByUserId: 'user-1',
    };
    const { prisma, calls } = buildPrisma({ reviews: [local] });
    const h = buildService(prisma, {
      fetchReview: jest.fn(() =>
        Promise.resolve({
          id: 'ext-1',
          rating: 5,
          comment: null,
          customerName: null,
          orderId: null,
          createdAt: null,
          answered: false,
          answer: null,
        }),
      ),
    });
    const view = await h.service.fetchPartnerReview(USER, 'review-1');
    expect(view.mirror.answerText).toBe('na fila');
    expect(calls.updated).toHaveLength(0);

    const gone = buildService(prisma, {
      fetchReview: jest.fn(() =>
        Promise.reject(
          Object.assign(new Error('404'), {
            code: 'IFOOD_REVIEW_NOT_FOUND',
          }),
        ),
      ),
    });
    await expect(
      gone.service.fetchPartnerReview(USER, 'review-1'),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_REVIEW_PARTNER_NOT_FOUND' },
    });

    const without = buildService(prisma, {});
    expect(
      await without.service.fetchPartnerReview(USER, 'review-1'),
    ).toMatchObject({
      unavailable: true,
      reason: 'ADAPTER_WITHOUT_REVIEW_DETAIL',
      partner: null,
    });
  });
});

describe('deliveryFromCommandStatus', () => {
  it('so SUCCEEDED vira "enviado"', () => {
    expect(deliveryFromCommandStatus(ProviderCommandStatus.SUCCEEDED)).toBe(
      'SENT',
    );
    expect(deliveryFromCommandStatus(ProviderCommandStatus.FAILED)).toBe(
      'FAILED',
    );
    expect(deliveryFromCommandStatus(ProviderCommandStatus.PENDING)).toBe(
      'PENDING',
    );
  });
});

describe('consulta ao vivo (homologacao do modulo Review)', () => {
  it('publicId selecionado fica limitado ao tenant e filial do usuario', async () => {
    const { prisma } = buildPrisma({});
    const fetchReviews = jest
      .fn()
      .mockResolvedValue({ items: [], page: 1, size: 10, hasNextPage: false });
    const { service } = buildService(prisma, { fetchReviews });
    await service.liveList(TYPED_USER, {
      connectionPublicId: 'store-selected',
    });
    expect(prisma.integrationConnection.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: USER.tenantId,
          branchId: USER.branchId,
          provider: 'ifood',
          status: { in: ['ACTIVE', 'DEGRADED'] },
          publicId: 'store-selected',
        },
      }),
    );
    prisma.integrationConnection.findFirst.mockResolvedValue(null);
    await expect(
      service.liveList(TYPED_USER, { connectionPublicId: 'foreign-store' }),
    ).rejects.toMatchObject({ status: 404 });
    expect(fetchReviews).toHaveBeenCalledTimes(1);
  });

  it('seletor do relatorio retorna somente identificador publico e nome', async () => {
    const { prisma } = buildPrisma({
      connections: [
        {
          ...CONNECTION,
          publicId: 'public-store',
          displayName: 'Store',
          secretRef: 'secret-not-for-ui',
        },
      ],
    });
    const { service } = buildService(prisma, null);
    const result = await service.list(TYPED_USER);
    expect(result.connections).toEqual([
      { publicId: 'public-store', displayName: 'Store' },
    ]);
    expect(prisma.integrationConnection.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: USER.tenantId,
          branchId: USER.branchId,
          provider: 'ifood',
          status: { in: ['ACTIVE', 'DEGRADED'] },
        },
        select: { publicId: true, displayName: true, brandId: true },
      }),
    );
  });
  const LIVE_USER: JwtPayload = TYPED_USER;
  const PARTNER_ITEM = {
    id: 'ext-1',
    rating: 2,
    comment: 'Chegou frio',
    customerName: 'Ana',
    orderId: 'order-9',
    createdAt: '2026-10-08T12:00:00.000Z',
    answered: false,
    answer: null,
    raw: { id: 'ext-1', score: 2 },
  };
  /** Recusa do parceiro como o adapter a lanca: codigo + status + texto DELE. */
  const partnerRefusal = (
    code: string,
    httpStatus: number,
    message: string,
  ) => {
    const refusal = new IntegrationAdapterError(code, message);
    refusal.httpStatus = httpStatus;
    return refusal;
  };

  it('lista: os filtros chegam ao parceiro, o espelho e alimentado e o total do parceiro volta', async () => {
    const { prisma, calls } = buildPrisma({});
    const fetchReviews = jest.fn().mockResolvedValue({
      items: [PARTNER_ITEM],
      page: 2,
      size: 20,
      hasNextPage: true,
      total: 41,
      pageCount: 3,
    });
    const { service } = buildService(prisma, { fetchReviews });

    const result = await service.liveList(LIVE_USER, {
      dateFrom: '2026-10-01T03:00:00.000Z',
      dateTo: '2026-10-09T02:59:59.999Z',
      page: 2,
      pageSize: 20,
    });

    expect(fetchReviews).toHaveBeenCalledWith(expect.anything(), {
      page: 2,
      size: 20,
      dateFrom: '2026-10-01T03:00:00.000Z',
      dateTo: '2026-10-09T02:59:59.999Z',
      partnerValidatesWindow: true,
      partnerValidatesPageSize: true,
    });
    expect(calls.created).toHaveLength(1);
    expect(result).toMatchObject({
      connectionId: 'conn-1',
      page: 2,
      pageSize: 20,
      // Adapter que nao informa o que mandou: vale o que pedimos.
      requestedPageSize: 20,
      returnedCount: 1,
      total: 41,
      pageCount: 3,
      hasNextPage: true,
      items: [
        {
          externalId: 'ext-1',
          mirrorId: 'review-1',
          rating: 2,
          answered: false,
          // Adapter que ainda nao le os campos do Review v2: null/[], nunca
          // um valor inventado.
          status: null,
          visibility: null,
          version: null,
          replies: [],
          order: null,
          questions: [],
          surveyId: null,
        },
      ],
    });
  });

  it('pageSize 100 VAI cru ao parceiro (o teto de 50 e DELE) e a pagina diz o que pedimos e o que voltou', async () => {
    // Cenario "teste de limite (100)": capar em 50 aqui escondia o 400 que o
    // avaliador precisa ver.
    const { prisma } = buildPrisma({});
    const fetchReviews = jest.fn().mockResolvedValue({
      items: [PARTNER_ITEM],
      page: 1,
      size: 50,
      hasNextPage: false,
      requestedSize: 100,
    });
    const { service } = buildService(prisma, { fetchReviews });

    const result = await service.liveList(LIVE_USER, { pageSize: 100 });

    expect(fetchReviews).toHaveBeenCalledWith(expect.anything(), {
      page: 1,
      size: 100,
      partnerValidatesWindow: true,
      partnerValidatesPageSize: true,
    });
    expect(result).toMatchObject({
      pageSize: 50,
      requestedPageSize: 100,
      returnedCount: 1,
    });
  });

  it('teste de limite: o 400 "pageSize must be <= 50" do iFood volta 400 com codigo proprio e o texto DELE', async () => {
    const { prisma } = buildPrisma({});
    const refusal = partnerRefusal(
      'IFOOD_REVIEWS_FAILED',
      400,
      'Avaliacoes recusadas com HTTP 400: pageSize must be <= 50',
    );
    const { service } = buildService(prisma, {
      fetchReviews: jest.fn().mockRejectedValue(refusal),
    });

    await expect(
      service.liveList(LIVE_USER, { pageSize: 100 }),
    ).rejects.toMatchObject({
      status: 400,
      response: {
        code: 'CHANNEL_REVIEW_PAGE_SIZE_REJECTED',
        partnerCode: 'IFOOD_REVIEWS_FAILED',
        partnerStatus: 400,
        message: refusal.message,
      },
    });
  });

  it('outra recusa 400 do parceiro (janela de 90 dias) vira CHANNEL_REVIEW_PARTNER_REJECTED com o texto dele', async () => {
    const { prisma } = buildPrisma({});
    const refusal = partnerRefusal(
      'IFOOD_REVIEWS_FAILED',
      400,
      "Avaliacoes recusadas com HTTP 400: date filters can't exceed 90 days ago",
    );
    const { service } = buildService(prisma, {
      fetchReviews: jest.fn().mockRejectedValue(refusal),
    });
    await expect(service.liveList(LIVE_USER, {})).rejects.toMatchObject({
      status: 400,
      response: {
        code: 'CHANNEL_REVIEW_PARTNER_REJECTED',
        partnerCode: 'IFOOD_REVIEWS_FAILED',
        partnerStatus: 400,
        message: refusal.message,
      },
    });
  });

  it('detalhe pelo id do parceiro funciona sem linha no espelho', async () => {
    const { prisma } = buildPrisma({});
    const fetchReview = jest.fn().mockResolvedValue({
      ...PARTNER_ITEM,
      answered: true,
      answer: { text: 'Sentimos muito, Ana!', createdAt: null },
    });
    const { service } = buildService(prisma, { fetchReview });
    const detail = await service.liveDetail(LIVE_USER, ' ext-1 ');
    expect(fetchReview).toHaveBeenCalledWith(expect.anything(), 'ext-1');
    expect(detail.item).toMatchObject({
      externalId: 'ext-1',
      answered: true,
      answer: { text: 'Sentimos muito, Ana!' },
    });
  });

  it('item ao vivo carrega os campos obrigatorios do Review v2 (status, visibility, version, replies, order, questions)', async () => {
    const { prisma } = buildPrisma({});
    const replies = [
      {
        text: 'Chegou frio',
        from: 'CUSTOMER',
        createdAt: '2026-10-08T12:00:00.000Z',
      },
      {
        text: 'Sentimos muito, Ana! Vamos rever a embalagem.',
        from: 'MERCHANT',
        createdAt: '2026-10-08T13:00:00.000Z',
      },
    ];
    const order = {
      id: 'order-9',
      shortId: '1234',
      createdAt: '2026-10-08T11:00:00.000Z',
    };
    const questions = [
      {
        id: 'q-1',
        type: 'CHOICE',
        title: 'Como estava a comida?',
        answers: [{ id: 'a-1', title: 'Fria' }],
      },
    ];
    const fetchReview = jest.fn().mockResolvedValue({
      ...PARTNER_ITEM,
      // Sem `orderId` achatado: o pedido sai de `order.id`.
      orderId: null,
      status: 'REPLIED',
      visibility: 'PUBLIC',
      version: '3',
      surveyId: 'survey-1',
      replies,
      order,
      questions,
    });
    const { service } = buildService(prisma, { fetchReview });

    const detail = await service.liveDetail(LIVE_USER, 'ext-1');

    expect(detail.item).toMatchObject({
      externalId: 'ext-1',
      orderId: 'order-9',
      status: 'REPLIED',
      visibility: 'PUBLIC',
      version: '3',
      surveyId: 'survey-1',
      replies,
      order,
      questions,
      // Sem `answer` do adapter, a resposta da loja e a ULTIMA MERCHANT.
      answered: true,
      answer: {
        text: 'Sentimos muito, Ana! Vamos rever a embalagem.',
        createdAt: '2026-10-08T13:00:00.000Z',
      },
    });
  });

  it('detalhe com id inexistente (000...): o 404 do iFood volta como CHANNEL_REVIEW_PARTNER_NOT_FOUND', async () => {
    const { prisma } = buildPrisma({});
    const missing = partnerRefusal(
      'IFOOD_REVIEW_NOT_FOUND',
      404,
      'O iFood nao encontrou esta avaliacao (ela pode ter sido removida).',
    );
    const { service } = buildService(prisma, {
      fetchReview: jest.fn().mockRejectedValue(missing),
    });
    await expect(
      service.liveDetail(LIVE_USER, '00000000-0000-0000-0000-000000000000'),
    ).rejects.toMatchObject({
      status: 404,
      response: {
        code: 'CHANNEL_REVIEW_PARTNER_NOT_FOUND',
        partnerCode: 'IFOOD_REVIEW_NOT_FOUND',
        partnerStatus: 404,
        message: missing.message,
      },
    });
  });

  it('resposta: "Obrigado" VAI ao parceiro (ele cobra a regra) e o 400 dele volta legivel', async () => {
    const { prisma, calls } = buildPrisma({});
    const refusal = partnerRefusal(
      'IFOOD_REVIEW_ANSWER_FAILED',
      400,
      'Resposta a avaliacao recusada com HTTP 400: text must be between 10 and 300 characters',
    );
    const answerReview = jest.fn().mockRejectedValue(refusal);
    const { service } = buildService(prisma, { answerReview });
    await expect(
      service.liveAnswer(LIVE_USER, 'ext-1', 'Obrigado'),
    ).rejects.toMatchObject({
      status: 400,
      response: {
        code: 'CHANNEL_REVIEW_PARTNER_REJECTED',
        partnerCode: 'IFOOD_REVIEW_ANSWER_FAILED',
        partnerStatus: 400,
        message: refusal.message,
      },
    });
    expect(answerReview).toHaveBeenCalledWith(
      expect.anything(),
      'ext-1',
      'Obrigado',
      undefined,
      { partnerValidatesLength: true },
    );
    // Recusa nao deixa rastro de "respondida".
    expect(calls.journal).toHaveLength(1);
  });

  it('responder avaliacao PUBLISHED: o 409 do ESTADO volta 409 com codigo proprio, distinto de "ja respondida"', async () => {
    const { prisma, calls } = buildPrisma({});
    const refusal = partnerRefusal(
      'IFOOD_REVIEW_STATUS_NOT_ANSWERABLE',
      409,
      'O iFood nao aceita resposta nesta avaliacao (HTTP 409): Review must have status NOT_REPLIED to receive an answer',
    );
    const { service } = buildService(prisma, {
      answerReview: jest.fn().mockRejectedValue(refusal),
    });
    await expect(
      service.liveAnswer(LIVE_USER, 'ext-1', 'Obrigado pelo retorno, Ana!'),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'CHANNEL_REVIEW_STATUS_NOT_ANSWERABLE',
        partnerCode: 'IFOOD_REVIEW_STATUS_NOT_ANSWERABLE',
        partnerStatus: 409,
        message: refusal.message,
      },
    });
    expect(calls.journal).toHaveLength(1);
  });

  it('conteudo improprio: o 422 do iFood volta 422 com o texto dele', async () => {
    const { prisma } = buildPrisma({});
    const refusal = partnerRefusal(
      'IFOOD_REVIEW_ANSWER_UNPROCESSABLE',
      422,
      'O iFood recusou o conteudo da resposta (HTTP 422): improper content',
    );
    const { service } = buildService(prisma, {
      answerReview: jest.fn().mockRejectedValue(refusal),
    });
    await expect(
      service.liveAnswer(LIVE_USER, 'ext-1', 'Obrigado pelo retorno, Ana!'),
    ).rejects.toMatchObject({
      status: 422,
      response: {
        code: 'CHANNEL_REVIEW_ANSWER_UNPROCESSABLE',
        partnerCode: 'IFOOD_REVIEW_ANSWER_UNPROCESSABLE',
        partnerStatus: 422,
        message: refusal.message,
      },
    });
  });

  it('resposta publicada marca o espelho, grava o diario SUCCEEDED e audita', async () => {
    const { prisma, calls, reviews } = buildPrisma({
      reviews: [
        {
          id: 'review-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          connectionId: 'conn-1',
          externalId: 'ext-1',
          answered: false,
        },
      ],
    });
    const answerReview = jest.fn().mockResolvedValue({ ok: true });
    const { service, audits } = buildService(prisma, { answerReview });
    const result = await service.liveAnswer(
      LIVE_USER,
      'ext-1',
      '  Obrigado pelo retorno, Ana!  ',
    );
    expect(result).toMatchObject({
      ok: true,
      externalId: 'ext-1',
      length: 'Obrigado pelo retorno, Ana!'.length,
    });
    expect(reviews[0]).toMatchObject({
      answered: true,
      answerText: 'Obrigado pelo retorno, Ana!',
      answeredByUserId: 'user-1',
    });
    const [journalCall] = calls.journal as Array<{ create: unknown }>;
    expect(journalCall.create).toMatchObject({
      type: ProviderCommandType.ANSWER_REVIEW,
      status: ProviderCommandStatus.IN_FLIGHT,
      externalId: 'ext-1',
    });
    expect(audits[0]).toMatchObject({ action: 'channel.review.answered' });
  });

  it('reserva o recibo antes da rede e conclui tres avaliacoes distintas', async () => {
    const h = buildPrisma({});
    const answerReview = jest
      .fn()
      .mockImplementation((_context: unknown, id: string) => {
        expect(h.commands.find((row) => row.externalId === id)).toMatchObject({
          status: 'IN_FLIGHT',
          attempts: 1,
          maxAttempts: 1,
        });
        return Promise.resolve({ ok: true });
      });
    const { service } = buildService(h.prisma, { answerReview });
    for (const id of ['review-a', 'review-b', 'review-c'])
      await service.liveAnswer(LIVE_USER, id, 'Obrigado pelo retorno!');
    expect(answerReview).toHaveBeenCalledTimes(3);
    expect(h.commands.map((row) => String(row.status))).toEqual([
      'SUCCEEDED',
      'SUCCEEDED',
      'SUCCEEDED',
    ]);
    expect(h.commands.every((row) => row.executionRevision === 1)).toBe(true);
  });

  it('falha ao reservar o recibo impede qualquer publicacao', async () => {
    const { prisma } = buildPrisma({});
    prisma.providerCommandJournal.upsert.mockRejectedValue(
      new Error('database offline'),
    );
    const answerReview = jest.fn();
    const { service } = buildService(prisma, { answerReview });
    await expect(
      service.liveAnswer(LIVE_USER, 'ext-1', 'Obrigado pelo retorno!'),
    ).rejects.toThrow('database offline');
    expect(answerReview).not.toHaveBeenCalled();
  });

  it('kill switch bloqueado impede o envio e preserva a fila', async () => {
    const { prisma, commands } = buildPrisma({});
    const answerReview = jest.fn();
    const { service, killSwitch } = buildService(prisma, { answerReview });
    killSwitch.assert.mockRejectedValue(
      new ConflictException({ code: 'INTEGRATION_EFFECT_BLOCKED' }),
    );
    await expect(
      service.liveAnswer(LIVE_USER, 'ext-1', 'Obrigado pelo retorno!'),
    ).rejects.toMatchObject({ status: 409 });
    expect(answerReview).not.toHaveBeenCalled();
    expect(commands).toHaveLength(0);
  });

  it('repeticao da mesma resposta confirmada retorna recibo sem publicar novamente', async () => {
    const { prisma } = buildPrisma({});
    const answerReview = jest.fn().mockResolvedValue({ ok: true });
    const { service } = buildService(prisma, { answerReview });
    const first = await service.liveAnswer(
      LIVE_USER,
      'ext-1',
      'Obrigado pelo retorno!',
    );
    expect(
      await service.liveAnswer(LIVE_USER, 'ext-1', 'Obrigado pelo retorno!'),
    ).toEqual(first);
    expect(answerReview).toHaveBeenCalledTimes(1);
    await expect(
      service.liveAnswer(LIVE_USER, 'ext-1', 'Outro texto de resposta!'),
    ).rejects.toMatchObject({ status: 409 });
  });

  it.each([new Error('timeout'), { ok: false }])(
    'resultado incerto fica FAILED, sem resposta local nem reenvio cego (%p)',
    async (outcome) => {
      const { prisma, commands } = buildPrisma({});
      const answerReview = jest.fn().mockImplementation(() => {
        if (outcome instanceof Error) return Promise.reject(outcome);
        return Promise.resolve(outcome);
      });
      const { service } = buildService(prisma, { answerReview });
      await expect(
        service.liveAnswer(LIVE_USER, 'ext-1', 'Obrigado pelo retorno!'),
      ).rejects.toMatchObject({
        response: { code: 'CHANNEL_REVIEW_OUTCOME_UNKNOWN' },
      });
      expect(commands[0]).toMatchObject({
        status: 'FAILED',
        lastError: 'IFOOD_REVIEW_LIVE_OUTCOME_UNKNOWN',
      });
      await expect(
        service.liveAnswer(LIVE_USER, 'ext-1', 'Obrigado pelo retorno!'),
      ).rejects.toMatchObject({ status: 409 });
      expect(answerReview).toHaveBeenCalledTimes(1);
    },
  );

  it('recusa definitiva permite corrigir o texto sem perder o historico da tentativa', async () => {
    const { prisma, commands } = buildPrisma({});
    const answerReview = jest
      .fn()
      .mockRejectedValueOnce(
        partnerRefusal(
          'IFOOD_REVIEW_ANSWER_UNPROCESSABLE',
          422,
          'invalid text',
        ),
      )
      .mockResolvedValueOnce({ ok: true });
    const { service } = buildService(prisma, { answerReview });
    await expect(
      service.liveAnswer(LIVE_USER, 'ext-1', 'Texto recusado aqui'),
    ).rejects.toMatchObject({ status: 422 });
    expect(commands[0].status).toBe('REJECTED');
    await expect(
      service.liveAnswer(LIVE_USER, 'ext-1', 'Obrigado pelo retorno!'),
    ).resolves.toMatchObject({ ok: true });
    expect(commands[0].status).toBe('SUCCEEDED');
  });

  it('detalhe confirmado reconcilia recibo incerto somente quando o texto coincide, sem reenviar', async () => {
    const { prisma, commands } = buildPrisma({});
    const answerReview = jest.fn().mockRejectedValue(new Error('timeout'));
    const fetchReview = jest
      .fn()
      .mockResolvedValue({ id: 'ext-1', answer: null });
    const { service } = buildService(prisma, { answerReview, fetchReview });
    await expect(
      service.liveAnswer(LIVE_USER, 'ext-1', 'Obrigado pelo retorno!'),
    ).rejects.toMatchObject({ status: 502 });
    expect(commands[0].status).toBe('FAILED');
    await service.liveDetail(LIVE_USER, 'ext-1');
    expect(commands[0].status).toBe('FAILED');
    fetchReview.mockResolvedValue({
      id: 'ext-1',
      answer: { text: 'Outra resposta publicada' },
    });
    await service.liveDetail(LIVE_USER, 'ext-1');
    expect(commands[0].status).toBe('FAILED');
    fetchReview.mockResolvedValue({
      id: 'ext-1',
      answer: { text: 'Obrigado pelo retorno!' },
    });
    await service.liveDetail(LIVE_USER, 'ext-1');
    expect(commands[0]).toMatchObject({ status: 'SUCCEEDED', lastError: null });
    await expect(
      service.liveAnswer(LIVE_USER, 'ext-1', 'Obrigado pelo retorno!'),
    ).resolves.toMatchObject({ ok: true });
    expect(answerReview).toHaveBeenCalledTimes(1);
  });

  it('envio em andamento nao pode ser substituido pelo caminho live nem pelo enfileirado', async () => {
    const { prisma, commands } = buildPrisma({
      reviews: [
        {
          id: 'review-1',
          externalId: 'ext-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          connectionId: 'conn-1',
          answered: false,
        },
      ],
    });
    let resolve: (value: { ok: boolean }) => void = () => {};
    const pending = new Promise<{ ok: boolean }>((done) => {
      resolve = done;
    });
    const answerReview = jest.fn().mockReturnValue(pending);
    const { service } = buildService(prisma, { answerReview });
    const first = service.liveAnswer(
      LIVE_USER,
      'ext-1',
      'Obrigado pelo retorno!',
    );
    for (let tick = 0; tick < 20 && !answerReview.mock.calls.length; tick++)
      await Promise.resolve();
    expect(commands[0].status).toBe('IN_FLIGHT');
    await expect(
      service.liveAnswer(LIVE_USER, 'ext-1', 'Outra resposta valida'),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      service.answer(LIVE_USER, 'review-1', 'Outra resposta valida'),
    ).rejects.toMatchObject({ status: 409 });
    resolve({ ok: true });
    await first;
    expect(answerReview).toHaveBeenCalledTimes(1);
    expect(commands[0].status).toBe('SUCCEEDED');
  });

  it('texto vazio nao sai daqui', async () => {
    const { prisma } = buildPrisma({});
    const answerReview = jest.fn();
    const { service } = buildService(prisma, { answerReview });
    await expect(
      service.liveAnswer(LIVE_USER, 'ext-1', '   '),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(answerReview).not.toHaveBeenCalled();
  });

  it('o diario de requisicoes proprio SAIU: os logs vem do Portal do iFood', () => {
    expect(
      Object.getOwnPropertyNames(ChannelReviewsService.prototype),
    ).not.toContain('requestLog');
  });

  it('sem conexao iFood viva a consulta responde 404 com codigo proprio', async () => {
    const { prisma } = buildPrisma({ connections: [] });
    const { service } = buildService(prisma, { fetchReviews: jest.fn() });
    await expect(service.liveList(LIVE_USER, {})).rejects.toMatchObject({
      response: { code: 'CHANNEL_REVIEW_NO_CONNECTION' },
    });
  });
});

describe('liveHttpError', () => {
  const make = (code: string, httpStatus?: number, message = 'texto') => {
    const error = new IntegrationAdapterError(code, message);
    if (httpStatus !== undefined) error.httpStatus = httpStatus;
    return error;
  };

  it.each<[string, IntegrationAdapterError, number, string]>([
    [
      '404 do parceiro',
      make('IFOOD_REVIEW_NOT_FOUND', 404),
      404,
      'CHANNEL_REVIEW_PARTNER_NOT_FOUND',
    ],
    [
      '409 do estado',
      make('IFOOD_REVIEW_STATUS_NOT_ANSWERABLE', 409),
      409,
      'CHANNEL_REVIEW_STATUS_NOT_ANSWERABLE',
    ],
    [
      '422 do estado preserva o status do parceiro',
      make('IFOOD_REVIEW_STATUS_NOT_ANSWERABLE', 422),
      422,
      'CHANNEL_REVIEW_STATUS_NOT_ANSWERABLE',
    ],
    [
      'ja respondida',
      make('IFOOD_REVIEW_ALREADY_ANSWERED', 409),
      409,
      'CHANNEL_REVIEW_ALREADY_ANSWERED',
    ],
    [
      '422 de conteudo',
      make('IFOOD_REVIEW_ANSWER_UNPROCESSABLE', 422),
      422,
      'CHANNEL_REVIEW_ANSWER_UNPROCESSABLE',
    ],
    [
      '400 do teto de pagina',
      make('IFOOD_REVIEWS_FAILED', 400, 'HTTP 400: pageSize must be <= 50'),
      400,
      'CHANNEL_REVIEW_PAGE_SIZE_REJECTED',
    ],
    [
      'outro 400 do parceiro',
      make(
        'IFOOD_REVIEW_ANSWER_FAILED',
        400,
        'HTTP 400: text must be between 10 and 300 characters',
      ),
      400,
      'CHANNEL_REVIEW_PARTNER_REJECTED',
    ],
    [
      'validacao local da janela',
      make('IFOOD_REVIEW_WINDOW_INVALID'),
      400,
      'IFOOD_REVIEW_WINDOW_INVALID',
    ],
    [
      'janela velha (local)',
      make('IFOOD_REVIEW_WINDOW_TOO_OLD'),
      400,
      'IFOOD_REVIEW_WINDOW_TOO_OLD',
    ],
    [
      'resto (403 do modulo)',
      make('IFOOD_REVIEWS_FORBIDDEN', 403),
      502,
      'IFOOD_REVIEWS_FORBIDDEN',
    ],
  ])('%s', (_label, error, status, code) => {
    const http = liveHttpError(error);
    expect(http.getStatus()).toBe(status);
    // O corpo carrega o NOSSO codigo, o do adaptador e o texto do parceiro.
    expect(http.getResponse()).toEqual({
      code,
      partnerCode: error.code,
      message: error.message,
      partnerStatus: error.httpStatus ?? null,
    });
  });

  it('HttpException ja pronta passa intacta', () => {
    const ready = new BadRequestException({ code: 'X' });
    expect(liveHttpError(ready)).toBe(ready);
  });
});
