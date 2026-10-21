import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PaymentChargeStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import {
  ATTENTION_KINDS,
  attentionOf,
  listChargesNeedingAttention,
  REFUND_ATTEMPT_PREFIX,
  REFUND_UNSETTLED_PREFIX,
} from './payment-attention.query';
import {
  AMOUNT_MISMATCH_PREFIX,
  AMOUNT_UNREADABLE_PREFIX,
} from './payment-charges.service';
import type { PaymentChargesService } from './payment-charges.service';
import { PaymentsController } from './payments.controller';

/*
 * O DINHEIRO PRESO PASSA A TER PORTA.
 *
 * O serviço de cobranças classifica quatro formas de dinheiro que exigem um
 * humano — pago e não registrado, valor não confirmado, estorno interrompido,
 * devolução morta em dead-letter — e nenhuma delas tinha rota de leitura. Tudo
 * vivia no retorno do job de varredura, isto é, numa linha de log do BullMQ, e
 * numa métrica. O operador descobria dinheiro preso quando o cliente ligava.
 */

const USER: JwtPayload = {
  sub: 'u1',
  tenantId: 't1',
  branchId: 'b1',
  email: 'operador@example.test',
};

function fonteDoServico() {
  return readFileSync(join(__dirname, 'payment-charges.service.ts'), 'utf8');
}

describe('marcadores de estorno — a cópia é medida', () => {
  /*
   * `REFUND_ATTEMPT:` e `REFUND_UNSETTLED:` são privados do módulo de
   * cobranças; a listagem precisa deles e os copia. Uma cópia silenciosa de
   * prefixo é a duplicação que envelhece pior: no dia em que o formato mudar,
   * a rota devolve vazio e o sintoma é "não há dinheiro preso" — que ninguém
   * distingue de boa notícia.
   */
  it.each([
    ['REFUND_ATTEMPT_PREFIX', REFUND_ATTEMPT_PREFIX],
    ['REFUND_UNSETTLED_PREFIX', REFUND_UNSETTLED_PREFIX],
  ])('%s continua idêntico ao que o serviço escreve', (nome, copia) => {
    const declarado = new RegExp(`const ${nome} = '([^']*)'`).exec(
      fonteDoServico(),
    );

    expect(declarado?.[1]).toBe(copia);
  });
});

describe('classificação da linha', () => {
  type Linha = Parameters<typeof attentionOf>[0];

  function linha(over: Partial<Linha>): Linha {
    return {
      settleError: null,
      refundIntent: null,
      ...over,
    } as Linha;
  }

  it('pago e não registrado é SETTLE_BLOCKED', () => {
    expect(attentionOf(linha({ settleError: 'Caixa fechado.' }))).toBe(
      'SETTLE_BLOCKED',
    );
  });

  it('valor divergente e valor ilegível caem na mesma classe', () => {
    expect(
      attentionOf(linha({ settleError: `${AMOUNT_MISMATCH_PREFIX}900!=1000` })),
    ).toBe('AMOUNT_UNVERIFIED');
    expect(
      attentionOf(linha({ settleError: `${AMOUNT_UNREADABLE_PREFIX}1000` })),
    ).toBe('AMOUNT_UNVERIFIED');
  });

  it('estorno interrompido é REFUND_IN_FLIGHT', () => {
    expect(
      attentionOf(linha({ settleError: `${REFUND_ATTEMPT_PREFIX}1000` })),
    ).toBe('REFUND_IN_FLIGHT');
  });

  it.each(['PENDING', 'PROCESSING', 'RETRYING'] as const)(
    'estorno tardio Orders %s aparece em andamento antes do marcador antigo',
    (status) => {
      expect(
        attentionOf(
          linha({
            terminalProtocol: 'orders',
            status: PaymentChargeStatus.CANCELLED,
            settleError: 'TERMINAL_LATE_PAYMENT',
            refundIntent: {
              status,
              deadLetteredAt: null,
            } as Linha['refundIntent'],
          }),
        ),
      ).toBe('REFUND_IN_FLIGHT');
    },
  );

  it('cobrança em disputa ou com chargeback é DISPUTE, antes de qualquer marcador', () => {
    /*
     * O STATUS decide, e decide primeiro: DISPUTED/CHARGED_BACK é um fato do
     * provedor sobre o dinheiro, não um marcador nosso. Uma cobrança com
     * chargeback consumado e um marcador velho de estorno ainda é, antes de
     * tudo, uma cobrança cujo dinheiro saiu por força.
     */
    expect(attentionOf(linha({ status: PaymentChargeStatus.DISPUTED }))).toBe(
      'DISPUTE',
    );
    expect(
      attentionOf(
        linha({
          status: PaymentChargeStatus.CHARGED_BACK,
          settleError: `${REFUND_ATTEMPT_PREFIX}1000`,
        }),
      ),
    ).toBe('DISPUTE');
    expect(ATTENTION_KINDS).toContain('DISPUTE');
  });

  it('dead-letter vence o marcador de estorno na mesma linha', () => {
    /*
     * As duas condições convivem: a cobrança fica SETTLED com o marcador de
     * tentativa E a intenção morre depois de oito. Mostrar "em trânsito" para
     * uma devolução que já desistiu diria ao operador para esperar por algo que
     * não vem mais.
     */
    expect(
      attentionOf(
        linha({
          settleError: `${REFUND_ATTEMPT_PREFIX}1000`,
          refundIntent: {
            deadLetteredAt: new Date('2026-08-27T12:00:00.000Z'),
          } as Linha['refundIntent'],
        }),
      ),
    ).toBe('REFUND_DEAD_LETTER');
  });
});

/** O que o `findMany` recebe, tipado: o filtro é a afirmação sob teste. */
type ConsultaDeCobranca = {
  where: Record<string, unknown>;
  skip?: number;
  take?: number;
  orderBy?: unknown;
  select?: { refundIntent?: { select?: { id?: boolean } } };
};

function prismaFake(rows: unknown[] = []) {
  // As consultas ficam guardadas TIPADAS: o filtro é a afirmação sob teste, e
  // lê-lo por `mock.calls` devolveria `any` — o que faria as asserções sobre o
  // escopo de tenant passarem mesmo se o campo mudasse de nome.
  const consultas: ConsultaDeCobranca[] = [];
  const findMany = jest.fn((args: ConsultaDeCobranca) => {
    consultas.push(args);
    return Promise.resolve(rows);
  });
  const count = jest.fn(() => Promise.resolve(rows.length));
  return {
    prisma: {
      paymentCharge: { findMany, count },
    } as unknown as PrismaService,
    consultas,
    count,
  };
}

describe('listagem de cobranças que exigem atenção', () => {
  it('sem filtro, pergunta pelas QUATRO classes, dentro do tenant e da filial', async () => {
    const { prisma, consultas } = prismaFake();

    await listChargesNeedingAttention(prisma, USER, { page: 1, limit: 50 });

    const where = consultas[0].where;
    expect(where.tenantId).toBe('t1');
    expect(where.branchId).toBe('b1');
    expect(where.OR).toHaveLength(ATTENTION_KINDS.length);
    // A cobrança com valor não confirmado NUNCA vira PAID — o razão não copia
    // o pedido quando não há comprovante. Procurá-la em PAID devolveria vazio
    // para sempre, e "vazio" aqui se lê como "nada preso".
    expect(where.OR).toContainEqual({
      status: PaymentChargeStatus.PENDING,
      OR: [
        { settleError: { startsWith: AMOUNT_MISMATCH_PREFIX } },
        { settleError: { startsWith: AMOUNT_UNREADABLE_PREFIX } },
      ],
    });
  });

  it('a classe DISPUTE é filtrada pelo status, nos dois estados', async () => {
    const { prisma, consultas } = prismaFake();

    await listChargesNeedingAttention(prisma, USER, {
      kind: 'DISPUTE',
      page: 1,
      limit: 50,
    });

    expect(consultas[0].where.OR).toEqual([
      {
        status: {
          in: [PaymentChargeStatus.DISPUTED, PaymentChargeStatus.CHARGED_BACK],
        },
      },
    ]);
  });

  it('com filtro, pergunta só pela classe pedida', async () => {
    const { prisma, consultas } = prismaFake();

    await listChargesNeedingAttention(prisma, USER, {
      kind: 'REFUND_DEAD_LETTER',
      page: 1,
      limit: 50,
    });

    expect(consultas[0].where.OR).toEqual([
      { refundIntent: { is: { deadLetteredAt: { not: null } } } },
    ]);
  });

  it('pagina no padrão da casa e ordena pela mais antiga', async () => {
    const { prisma, consultas } = prismaFake();

    const page = await listChargesNeedingAttention(prisma, USER, {
      page: 3,
      limit: 20,
    });

    expect(consultas[0]).toMatchObject({
      skip: 40,
      take: 20,
      orderBy: { updatedAt: 'asc' },
    });
    expect(page).toMatchObject({ page: 3, limit: 20 });
  });

  it('devolve a classe de cada linha e o resumo por classe', async () => {
    const { prisma, count } = prismaFake([
      { id: 'c1', settleError: 'Caixa fechado.', refundIntent: null },
    ]);
    // A contagem total e as quatro por classe saem do mesmo `count`.
    count.mockResolvedValue(1);

    const page = await listChargesNeedingAttention(prisma, USER, {
      page: 1,
      limit: 50,
    });

    expect(page.data[0]).toMatchObject({
      id: 'c1',
      attention: 'SETTLE_BLOCKED',
    });
    // O resumo não encolhe com o filtro: ele é a bússola da tela. Encolhendo,
    // quem abrisse "estornos mortos" leria zero no resto e concluiria que não
    // havia mais nada preso.
    expect(Object.keys(page.summary.byKind).sort()).toEqual(
      [...ATTENTION_KINDS].sort(),
    );
  });

  it('expõe o id vigente do estorno na listagem escopada, sem depender de alertas', async () => {
    const { prisma, consultas } = prismaFake([
      {
        id: 'charge-ticket',
        publicOrderTicketId: 'ticket-1',
        billId: null,
        refundIntent: {
          id: 'refund-1',
          status: 'DEAD_LETTER',
          deadLetteredAt: new Date(),
        },
      },
    ]);
    const page = await listChargesNeedingAttention(prisma, USER, {
      page: 1,
      limit: 50,
    });
    expect(consultas[0].where).toMatchObject({
      tenantId: 't1',
      branchId: 'b1',
    });
    expect(consultas[0].select?.refundIntent?.select?.id).toBe(true);
    expect(page.data[0].refundIntent?.id).toBe('refund-1');
    expect(page.data[0].publicOrderTicketId).toBe('ticket-1');
    expect(consultas[0].where).not.toHaveProperty('operationalAlerts');
  });

  it('usuário sem filial ativa não lista o dinheiro de ninguém', async () => {
    const { prisma } = prismaFake();

    await expect(
      listChargesNeedingAttention(
        prisma,
        { ...USER, branchId: undefined } as JwtPayload,
        { page: 1, limit: 50 },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('a rota, pelo controller', () => {
  const charges = {} as PaymentChargesService;

  it('entrega a listagem com o escopo do usuário autenticado', async () => {
    const { prisma, consultas } = prismaFake();
    const controller = new PaymentsController(
      charges,
      undefined,
      undefined,
      undefined,
      prisma,
    );

    const page = await controller.chargesNeedingAttention(USER, {
      page: 1,
      limit: 50,
    });

    expect(page).toMatchObject({ total: 0, page: 1, limit: 50 });
    expect(consultas[0].where.tenantId).toBe('t1');
  });

  it('sem banco, recusa com nome em vez de estourar', () => {
    const controller = new PaymentsController(charges);

    expect(() =>
      controller.chargesNeedingAttention(USER, { page: 1, limit: 50 }),
    ).toThrow(ServiceUnavailableException);
  });
});
