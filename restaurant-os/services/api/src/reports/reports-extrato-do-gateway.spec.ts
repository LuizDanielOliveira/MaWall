import { PaymentChargeRail, PaymentMethod } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import { ReportsService } from './reports.service';

/*
 * TAXA E LÍQUIDO DO GATEWAY — dados gravados há meses, lidos por ninguém.
 *
 * `feeCents`, `netCents` e `settlementDate` são escritos por cobrança desde que
 * a conciliação existe. O relatório de pagamentos até separa as linhas por
 * extrato de provedor — com comentários dizendo que cada uma "bate contra o
 * extrato" — e exibia só o BRUTO. As duas perguntas que fecham o mês ("quanto o
 * gateway reteve" e "quanto cai, e quando") não tinham resposta em lugar nenhum
 * do sistema, com a resposta inteira dentro do banco.
 *
 * O que este arquivo protege, além da soma: a recusa em INVENTAR. Cobrança sem
 * taxa informada não vira taxa zero — zero afirmaria "o gateway não reteve
 * nada", que é a mentira mais cara possível num relatório de taxa.
 */

const USER: JwtPayload = {
  sub: 'u1',
  tenantId: 't1',
  branchId: 'b1',
  email: 'financeiro@example.test',
};

type Cobranca = {
  amountCents: number;
  feeCents: number | null;
  netCents: number | null;
  settlementDate: Date | null;
  rail: PaymentChargeRail;
  terminalKind: string | null;
};

function cobranca(
  input: Partial<Cobranca> & { amountCents: number },
): Cobranca {
  return {
    feeCents: null,
    netCents: null,
    settlementDate: null,
    rail: PaymentChargeRail.PIX,
    terminalKind: null,
    ...input,
  };
}

function subject(
  charges: Cobranca[],
  grouped: Array<{
    method: PaymentMethod;
    _sum: { amountCents: number };
    _count: { _all: number };
  }> = [],
) {
  const prisma = {
    branch: {
      findUnique: jest.fn().mockResolvedValue({
        id: USER.branchId,
        tenantId: USER.tenantId,
        locale: 'pt-BR',
        currency: 'BRL',
        timezone: 'America/Sao_Paulo',
      }),
    },
    externalPaymentRecord: {
      groupBy: jest.fn().mockResolvedValue(grouped),
      aggregate: jest.fn().mockResolvedValue({ _sum: { amountCents: 0 } }),
    },
    paymentReversal: { findMany: jest.fn().mockResolvedValue([]) },
    paymentCharge: { findMany: jest.fn().mockResolvedValue(charges) },
  } as unknown as PrismaService;
  return new ReportsService(prisma);
}

describe('relatório de pagamentos — o extrato do gateway', () => {
  it('agrega taxa e líquido do período, e o percentual retido', async () => {
    const { gateway } = await subject([
      cobranca({
        amountCents: 10_000,
        feeCents: 399,
        netCents: 9_601,
        rail: PaymentChargeRail.PIX,
      }),
      cobranca({
        amountCents: 20_000,
        feeCents: 798,
        netCents: 19_202,
        rail: PaymentChargeRail.PIX,
      }),
    ]).payments(USER, {});

    expect(gateway.chargesCount).toBe(2);
    expect(gateway.grossCents).toBe(30_000);
    expect(gateway.feeCents).toBe(1_197);
    expect(gateway.netCents).toBe(28_803);
    expect(gateway.feePercent).toBe(4);
  });

  it('cada trilho tem a sua linha, com a taxa dele', async () => {
    const { gateway } = await subject([
      cobranca({
        amountCents: 10_000,
        feeCents: 99,
        netCents: 9_901,
        rail: PaymentChargeRail.PIX,
      }),
      cobranca({
        amountCents: 50_000,
        feeCents: 2_000,
        netCents: 48_000,
        rail: PaymentChargeRail.CARD,
      }),
      cobranca({
        amountCents: 30_000,
        feeCents: 600,
        netCents: 29_400,
        rail: PaymentChargeRail.TERMINAL,
        terminalKind: 'debit',
      }),
      cobranca({
        amountCents: 40_000,
        feeCents: 1_600,
        netCents: 38_400,
        rail: PaymentChargeRail.TERMINAL,
        terminalKind: 'credit',
      }),
    ]).payments(USER, {});

    // O mesmo vocabulário das linhas de método logo acima no relatório: quem
    // confere o extrato do gateway lê "Pix integrado" e "crédito na
    // maquininha", não "PIX" e "TERMINAL".
    const porMetodo = Object.fromEntries(
      gateway.byMethod.map((m) => [m.method, m]),
    );
    expect(porMetodo[PaymentMethod.PIX_ONLINE]).toMatchObject({
      grossCents: 10_000,
      feeCents: 99,
      netCents: 9_901,
    });
    expect(porMetodo[PaymentMethod.CARD_ONLINE]).toMatchObject({
      grossCents: 50_000,
      feeCents: 2_000,
    });
    // Débito (D+1) e crédito (D+30) em linhas separadas, pela mesma razão que
    // os separa no resto do relatório: uma linha só somaria dinheiro que já
    // está na conta com dinheiro que o gateway ainda deve.
    expect(porMetodo[PaymentMethod.CARD_TERMINAL_DEBIT]).toMatchObject({
      grossCents: 30_000,
      netCents: 29_400,
    });
    expect(porMetodo[PaymentMethod.CARD_TERMINAL_CREDIT]).toMatchObject({
      grossCents: 40_000,
      netCents: 38_400,
    });
  });

  it('maquininha sem `terminalKind` cai em CRÉDITO, o trilho mais lento', async () => {
    const { gateway } = await subject([
      cobranca({
        amountCents: 5_000,
        rail: PaymentChargeRail.TERMINAL,
        terminalKind: null,
      }),
    ]).payments(USER, {});

    // Errar para o lado do crédito atrasa um reconhecimento; errar para o do
    // débito antecipa dinheiro que ainda não chegou.
    expect(gateway.byMethod[0].method).toBe(PaymentMethod.CARD_TERMINAL_CREDIT);
  });

  it('cobrança sem taxa informada NÃO vira taxa zero', async () => {
    const { gateway } = await subject([
      cobranca({ amountCents: 10_000, feeCents: 400, netCents: 9_600 }),
      cobranca({ amountCents: 90_000 }),
    ]).payments(USER, {});

    expect(gateway.grossCents).toBe(100_000);
    expect(gateway.unreportedCount).toBe(1);
    expect(gateway.unreportedGrossCents).toBe(90_000);
    // A taxa só fala das 10.000 que têm taxa informada. Diluir os 4% no bruto
    // inteiro devolveria 0,4% — um MDR inventado, e inventado justamente para
    // baixo, que é a direção em que ninguém desconfia.
    expect(gateway.feeCents).toBe(400);
    expect(gateway.netCents).toBe(9_600);
    expect(gateway.feePercent).toBe(4);
  });

  it('o previsto a receber é agrupado por data de repasse, no fuso da filial', async () => {
    const { gateway } = await subject([
      cobranca({
        amountCents: 10_000,
        feeCents: 100,
        netCents: 9_900,
        // 28/08 às 23h em São Paulo. Agrupar em UTC jogaria este repasse para
        // o dia 29 — e o dono confere o extrato pelo dia dele.
        settlementDate: new Date('2026-08-29T02:00:00.000Z'),
      }),
      cobranca({
        amountCents: 20_000,
        feeCents: 200,
        netCents: 19_800,
        settlementDate: new Date('2026-08-29T12:00:00.000Z'),
      }),
      cobranca({
        amountCents: 30_000,
        feeCents: 300,
        netCents: 29_700,
        settlementDate: new Date('2026-08-29T15:00:00.000Z'),
      }),
    ]).payments(USER, {});

    expect(gateway.expectedSettlements).toEqual([
      { date: '2026-08-28', count: 1, netCents: 9_900, unreportedCount: 0 },
      { date: '2026-08-29', count: 2, netCents: 49_500, unreportedCount: 0 },
    ]);
  });

  it('liquidada sem data de repasse é contada à parte, sem data inventada', async () => {
    const { gateway } = await subject([
      cobranca({
        amountCents: 10_000,
        feeCents: 100,
        netCents: 9_900,
        settlementDate: null,
      }),
    ]).payments(USER, {});

    expect(gateway.expectedSettlements).toEqual([]);
    expect(gateway.unscheduledCount).toBe(1);
    expect(gateway.unscheduledNetCents).toBe(9_900);
  });

  it('o bruto do gateway cai na MESMA linha de método que o razão registrou', async () => {
    /*
     * A prova que amarra as duas metades. O mapeamento trilho→método vive em
     * duas casas: em `payment-charges.service.ts`, que escolhe o método ao
     * LIQUIDAR, e no relatório, que escolhe a linha ao LER. Enquanto forem
     * duas, podem divergir — e a divergência não quebra compilação nenhuma: o
     * dono simplesmente leria a taxa do Pix na linha do cartão.
     */
    const { gateway, methods } = await subject(
      [
        cobranca({
          amountCents: 10_000,
          feeCents: 100,
          netCents: 9_900,
          rail: PaymentChargeRail.PIX,
        }),
        cobranca({
          amountCents: 50_000,
          feeCents: 2_000,
          netCents: 48_000,
          rail: PaymentChargeRail.CARD,
        }),
      ],
      [
        {
          method: PaymentMethod.PIX_ONLINE,
          _sum: { amountCents: 10_000 },
          _count: { _all: 1 },
        },
        {
          method: PaymentMethod.CARD_ONLINE,
          _sum: { amountCents: 50_000 },
          _count: { _all: 1 },
        },
      ],
    ).payments(USER, {});

    for (const linha of gateway.byMethod) {
      const registrado = methods.find((m) => m.method === linha.method);
      expect(registrado?.amountCents).toBe(linha.grossCents);
    }
  });
});
