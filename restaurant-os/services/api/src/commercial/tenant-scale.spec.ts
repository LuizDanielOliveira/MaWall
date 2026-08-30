import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { TenantContextService } from '../database/tenant-context.service';
import { CommercialPlatformController } from './commercial-platform.controller';
import {
  TENANT_SCALE_BASELINE_MONTHS,
  TENANT_SCALE_FLOOR_BILLS,
  baselineWindow,
  lastClosedMonth,
  revenueBand,
  tenantScale,
} from './tenant-scale';
import { TenantScaleService } from './tenant-scale.service';

/**
 * O PORTE DO CLIENTE ATRAVESSA; O FATURAMENTO DELE NAO.
 *
 * Este arquivo e o criterio de aceite da unica leitura do dinheiro DO
 * RESTAURANTE que cruza a fronteira da conta. Cada bloco abaixo reprova um
 * defeito concreto que a implementacao obvia teria — e cada um deles publica
 * numero de gente de verdade quando erra:
 *
 *   1. Faixa publicada sem piso  -> o mes com UMA conta e aquela conta.
 *   2. Janela de "ultimos N dias" -> duas leituras subtraidas isolam um dia.
 *   3. Centavo no payload         -> a copia do livro-caixa do cliente.
 *   4. Tendencia em porcentagem   -> o centavo por outro caminho.
 *   5. Consulta sem `tenantId`    -> o faturamento da conta errada.
 *   6. Sem autoridade             -> qualquer autenticado le todo mundo.
 *
 * Unitario de proposito: roda em todo PR, em segundos, sem banco. Uma prova
 * desta classe que so rodasse na suite de banco (que e `workflow_dispatch`)
 * chegaria depois da fusao.
 */

/** 15/07/2026 — qualquer instante dentro de julho serve. */
const MEIO_DE_JULHO = new Date('2026-07-15T13:45:00.000Z');
const JUNHO = {
  start: new Date('2026-06-01T00:00:00.000Z'),
  end: new Date('2026-07-01T00:00:00.000Z'),
};

/** Um mes cheio de operacao: bem acima do piso, em qualquer cenario. */
const MES_OPERANDO = TENANT_SCALE_FLOOR_BILLS * 10;
const TRIMESTRE_OPERANDO = MES_OPERANDO * TENANT_SCALE_BASELINE_MONTHS;

type AggregateArgs = {
  where: {
    tenantId?: string;
    status?: string;
    closedAt?: { gte: Date; lt: Date };
  };
  _sum: Record<string, boolean>;
  _count: Record<string, boolean>;
};

/**
 * Prisma de mentira que GUARDA os argumentos. As provas mais importantes deste
 * arquivo nao olham o que voltou: olham o que foi PEDIDO ao banco.
 */
function fakePrisma(
  byWindow: (start: Date) => { totalCents: number; bills: number },
) {
  const calls: AggregateArgs[] = [];
  const prisma = {
    bill: {
      aggregate: (args: AggregateArgs) => {
        calls.push(args);
        const start = args.where.closedAt?.gte ?? new Date(0);
        const row = byWindow(start);
        return Promise.resolve({
          _sum: { totalCents: row.totalCents },
          _count: { _all: row.bills },
        });
      },
    },
  };
  return { prisma, calls };
}

/** Um mes medido e um trimestre de base, ambos declarados pelo teste. */
function serviceWith(
  medido: { totalCents: number; bills: number },
  base: { totalCents: number; bills: number },
) {
  const { prisma, calls } = fakePrisma((start) =>
    start.getTime() === JUNHO.start.getTime() ? medido : base,
  );
  return {
    service: new TenantScaleService(prisma as never),
    calls,
  };
}

describe('a janela que o leitor nao pode deslizar', () => {
  it('mede o ultimo mes de calendario FECHADO, com fim exclusivo', () => {
    expect(lastClosedMonth(MEIO_DE_JULHO)).toEqual(JUNHO);
  });

  it('atravessa a virada do ano sem inventar um mes zero', () => {
    expect(lastClosedMonth(new Date('2026-01-09T03:00:00.000Z'))).toEqual({
      start: new Date('2025-12-01T00:00:00.000Z'),
      end: new Date('2026-01-01T00:00:00.000Z'),
    });
  });

  it('a base sao os 3 meses IMEDIATAMENTE anteriores, sem buraco nem sobra', () => {
    expect(baselineWindow(JUNHO)).toEqual({
      start: new Date('2026-03-01T00:00:00.000Z'),
      end: JUNHO.start,
    });
  });

  it('CONTRA A SUBTRACAO: dois instantes do mesmo mes leem o MESMO mes', async () => {
    /*
     * O DEFEITO REPROVADO. Uma janela de "ultimos 30 dias" — que e o que
     * qualquer implementacao apressada escreve — devolveria periodos
     * diferentes para estas duas chamadas. Com faixa isso ja seria ruim; com
     * a contagem de contas publicada ao lado, subtrair as duas leituras entrega
     * quantas contas fecharam naquele dia. Repetido com paciencia, isola uma.
     *
     * A janela de calendario nao se mexe: o leitor pode consultar mil vezes em
     * julho e recebe junho, identico, mil vezes.
     */
    const primeiro = serviceWith(
      { totalCents: 9_000_000, bills: MES_OPERANDO },
      { totalCents: 27_000_000, bills: TRIMESTRE_OPERANDO },
    );
    const segundo = serviceWith(
      { totalCents: 9_000_000, bills: MES_OPERANDO },
      { totalCents: 27_000_000, bills: TRIMESTRE_OPERANDO },
    );

    const cedo = await primeiro.service.forTenant(
      'tenant-a',
      new Date('2026-07-01T00:00:00.001Z'),
    );
    const tarde = await segundo.service.forTenant(
      'tenant-a',
      new Date('2026-07-31T23:59:59.999Z'),
    );

    expect(cedo).toEqual(tarde);
    expect(cedo.window).toEqual(JUNHO);
  });
});

describe('o piso: a conta-de-um nunca vira faixa', () => {
  it('UMA conta fechada no mes NAO publica faixa nenhuma', () => {
    /*
     * O DEFEITO REPROVADO, e o unico desta frente que publica dado de uma
     * PESSOA. Um mes com uma conta fechada de R$ 900 e, literalmente, aquela
     * compra. Sem o piso, `revenueBand(90_000)` responde `UP_TO_50K` e a tela
     * do dono da plataforma passa a exibir a faixa de UMA transacao de um
     * consumidor — que na entrega o MaWall guarda com nome, telefone e
     * endereco.
     */
    const porte = tenantScale({
      window: JUNHO,
      measuredCents: 90_000,
      measuredBills: 1,
      baselineCents: 27_000_000,
      baselineBills: TRIMESTRE_OPERANDO,
    });

    expect(porte.band).toBeNull();
    expect(porte.withheld).toBe('BELOW_FLOOR');
    expect(porte.closedBills).toBe(1);
  });

  it('a tendencia tambem cala abaixo do piso', () => {
    /*
     * Um `RISING` sobre tres contas seria a mesma transacao dita de outro
     * jeito: com a base conhecida, "subiu mais de 10%" limita o valor do mes.
     */
    expect(
      tenantScale({
        window: JUNHO,
        measuredCents: 90_000,
        measuredBills: 1,
        baselineCents: 27_000_000,
        baselineBills: TRIMESTRE_OPERANDO,
      }).trend,
    ).toBe('NO_BASELINE');
  });

  it('publica a faixa exatamente A PARTIR do piso, nao um antes', () => {
    const base = {
      window: JUNHO,
      measuredCents: 9_000_000,
      baselineCents: 27_000_000,
      baselineBills: TRIMESTRE_OPERANDO,
    };
    expect(
      tenantScale({ ...base, measuredBills: TENANT_SCALE_FLOOR_BILLS - 1 })
        .band,
    ).toBeNull();
    expect(
      tenantScale({ ...base, measuredBills: TENANT_SCALE_FLOOR_BILLS }).band,
    ).toBe('FROM_50K_TO_150K');
  });

  it('ZERO E UM FATO, e o piso viaja junto para a tela poder explica-lo', () => {
    /*
     * `apps/web/src/lib/platform-kpi.ts` existe porque a tira de KPIs exibia
     * travessao para zero de verdade e o super-admin lia "nao sei" onde o
     * sistema sabia. Aqui a mesma armadilha teria outra forma: faixa vazia sem
     * motivo publicado vira "esta quebrado" na cabeca de quem olha, quando na
     * verdade e o sinal de churn que ele procurava.
     */
    const parada = tenantScale({
      window: JUNHO,
      measuredCents: 0,
      measuredBills: 0,
      baselineCents: 27_000_000,
      baselineBills: TRIMESTRE_OPERANDO,
    });
    expect(parada.closedBills).toBe(0);
    expect(parada.withheld).toBe('BELOW_FLOOR');
    expect(parada.floorBills).toBe(TENANT_SCALE_FLOOR_BILLS);
  });
});

describe('a faixa e larga, e a tendencia e direcao — nunca um valor', () => {
  it.each([
    [5_000_000, 'UP_TO_50K'],
    [5_000_001, 'FROM_50K_TO_150K'],
    [15_000_000, 'FROM_50K_TO_150K'],
    [15_000_001, 'FROM_150K_TO_400K'],
    [40_000_000, 'FROM_150K_TO_400K'],
    [40_000_001, 'FROM_400K_TO_1M'],
    [100_000_000, 'FROM_400K_TO_1M'],
    [100_000_001, 'ABOVE_1M'],
  ])('%d centavos cai em %s, com o teto INCLUSIVO', (cents, band) => {
    expect(revenueBand(cents)).toBe(band);
  });

  it('a zona morta de 10% impede a tendencia de virar taxa', () => {
    const base = {
      window: JUNHO,
      measuredBills: MES_OPERANDO,
      baselineCents: 30_000_000,
      baselineBills: TRIMESTRE_OPERANDO,
    };
    // Base mensal = 10.000.000.
    expect(tenantScale({ ...base, measuredCents: 10_900_000 }).trend).toBe(
      'STEADY',
    );
    expect(tenantScale({ ...base, measuredCents: 9_100_000 }).trend).toBe(
      'STEADY',
    );
    expect(tenantScale({ ...base, measuredCents: 13_000_000 }).trend).toBe(
      'RISING',
    );
    expect(tenantScale({ ...base, measuredCents: 7_000_000 }).trend).toBe(
      'FALLING',
    );
  });

  it('base fraca responde NO_BASELINE, e nao um veredito inventado', () => {
    /*
     * O DEFEITO REPROVADO: comparar um mes cheio contra um trimestre em que a
     * conta mal operou. A divisao responde "cresceu 5000%" — que nao e um fato
     * sobre o negocio, e sim sobre a implantacao ter terminado. O piso da base
     * e o mesmo do mes medido, multiplicado pelos meses que ela cobre.
     */
    const piso = TENANT_SCALE_FLOOR_BILLS * TENANT_SCALE_BASELINE_MONTHS;
    const base = {
      window: JUNHO,
      measuredCents: 9_000_000,
      measuredBills: MES_OPERANDO,
      baselineCents: 500_000,
    };
    expect(tenantScale({ ...base, baselineBills: piso - 1 }).trend).toBe(
      'NO_BASELINE',
    );
    expect(tenantScale({ ...base, baselineBills: piso }).trend).toBe('RISING');
  });

  it('CONTROLE NEGATIVO: nenhum centavo apurado sobrevive ao retorno', async () => {
    /*
     * O DEFEITO REPROVADO: qualquer campo a mais no retorno — um
     * `revenueCents` "so para depurar", um `averageTicketCents` "que e
     * inofensivo" — republica o livro-caixa do cliente. A prova nao confere
     * campo a campo (uma lista assim envelhece calada): serializa o payload
     * inteiro e procura os digitos que entraram.
     */
    const { service } = serviceWith(
      { totalCents: 87_654_321, bills: MES_OPERANDO },
      { totalCents: 210_000_000, bills: TRIMESTRE_OPERANDO },
    );
    const porte = await service.forTenant('tenant-a', MEIO_DE_JULHO);
    const serializado = JSON.stringify(porte);

    expect(serializado).not.toContain('87654321');
    expect(serializado).not.toContain('210000000');
    expect(porte.band).toBe('FROM_400K_TO_1M');
    expect(porte.trend).toBe('RISING');
  });
});

describe('CONTROLE NEGATIVO: o que a consulta tem permissao de tocar', () => {
  it('so pede quatro coisas ao banco, e uma delas e o tenantId', async () => {
    /*
     * O DEFEITO REPROVADO: um `include: { session: { include: { customer } } }`
     * acrescentado depois "para saber quem comprou". A prova le os argumentos
     * que chegaram ao Prisma, e nao o resultado — porque o vazamento acontece
     * no PEDIDO, muito antes de alguem decidir o que exibir.
     */
    const { service, calls } = serviceWith(
      { totalCents: 9_000_000, bills: MES_OPERANDO },
      { totalCents: 27_000_000, bills: TRIMESTRE_OPERANDO },
    );
    await service.forTenant('tenant-a', MEIO_DE_JULHO);

    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(Object.keys(call).sort()).toEqual(['_count', '_sum', 'where']);
      expect(Object.keys(call.where).sort()).toEqual([
        'closedAt',
        'status',
        'tenantId',
      ]);
      expect(call.where.tenantId).toBe('tenant-a');
      expect(call.where.status).toBe('CLOSED');
      expect(Object.keys(call._sum)).toEqual(['totalCents']);
    }
  });

  it('o codigo do servico nao alcanca modelo nenhum alem de `bill`', () => {
    /*
     * A prova acima cobre o caminho que os testes exercitam. Esta cobre o
     * arquivo: um `prisma.tableSession`, `prisma.order`, `prisma.customer` ou
     * `prisma.deliveryOrder` escrito aqui amanha reprova, mesmo que nenhum
     * teste novo o chame.
     */
    const fonte = readFileSync(
      join(__dirname, 'tenant-scale.service.ts'),
      'utf8',
    );
    const modelos = [...fonte.matchAll(/this\.prisma\.([A-Za-z]+)\./g)].map(
      (match) => match[1],
    );
    expect([...new Set(modelos)]).toEqual(['bill']);
  });

  it('NAO e exportado do modulo: fora de /platform ele nem se injeta', () => {
    /*
     * O escopo de sistema que faz esta consulta funcionar e aberto pelo
     * `SuperAdminGuard`. Exportar o servico ofereceria a qualquer modulo o
     * caminho de chama-lo de uma rota de tenant — onde o guard do Prisma recusa
     * `Bill` sem `branchId`, e a cura obvia de quem nao conhece esta frente
     * seria abrir um escopo de sistema por fora da auditoria de rota.
     */
    const modulo = readFileSync(
      join(__dirname, 'commercial.module.ts'),
      'utf8',
    );
    const exports = /exports:\s*\[([\s\S]*?)\]/.exec(modulo)?.[1] ?? '';
    expect(modulo).toContain('TenantScaleService,');
    expect(exports).not.toContain('TenantScaleService');
  });
});

describe('CONTROLE NEGATIVO: sem autoridade, nenhum numero', () => {
  /*
   * Acesso por indice, e nao `Controller.prototype.subscription`: a segunda
   * forma carrega o metodo DESLIGADO do objeto dele, que e o que
   * `@typescript-eslint/unbound-method` acusa com razao. E a mesma travessia
   * que `testing/module-route-graph.ts` faz sobre o prototipo — aqui o guard so
   * precisa de uma referencia estavel para o `getHandler`, nunca de chamar.
   */
  const HANDLER = (
    CommercialPlatformController.prototype as unknown as Record<string, unknown>
  ).subscription;

  function contexto(email: string | undefined): ExecutionContext {
    const request = {
      method: 'GET',
      authUser: email ? { id: 'operador-1', email } : undefined,
    } as unknown as AuthenticatedRequest;
    return {
      getType: () => 'http',
      getClass: () => CommercialPlatformController,
      getHandler: () => HANDLER,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
  }

  function guard() {
    return new SuperAdminGuard(
      { get: () => 'dono@mawall.test' } as unknown as ConfigService,
      new TenantContextService(),
    );
  }

  it('a rota que carrega o porte esta atras do SuperAdminGuard', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, CommercialPlatformController),
    ).toContain(SuperAdminGuard);
  });

  it('gerente do proprio restaurante nao le o porte de ninguem', () => {
    /*
     * O DEFEITO REPROVADO: a rota nasce com `JwtAuthGuard` so. Qualquer conta
     * autenticada — inclusive um gerente de um cliente — passaria a ler o porte
     * de TODOS os concorrentes dele, porque o handler recebe o `tenantId` pela
     * URL e o escopo de plataforma ja estaria aberto.
     */
    expect(() =>
      guard().canActivate(contexto('gerente@restaurante.test')),
    ).toThrow(ForbiddenException);
  });

  it('sem identidade resolvida tambem recusa, antes de qualquer consulta', () => {
    expect(() => guard().canActivate(contexto(undefined))).toThrow(
      UnauthorizedException,
    );
  });

  it('o super-admin passa, e a elevacao carrega a rota que ele executou', () => {
    const tenantContext = new TenantContextService();
    const permitido = new SuperAdminGuard(
      { get: () => 'dono@mawall.test' } as unknown as ConfigService,
      tenantContext,
    );
    tenantContext.open(() => {
      tenantContext.bindTenant('tenant-do-super-admin');
      expect(permitido.canActivate(contexto('dono@mawall.test'))).toBe(true);
    });
  });
});

describe('os dois dinheiros continuam separados na resposta', () => {
  it('o porte do NEGOCIO vem em chave propria, fora da assinatura', async () => {
    /*
     * O que o cliente DEVE (plano, ciclo, carencia) e o que o cliente VENDE
     * (porte) sao coisas de donos diferentes. Misturar `band` dentro de
     * `subscription` faria a tela — e o proximo leitor deste codigo — tratar as
     * duas como a mesma classe de dado, que e o comeco de um relatorio da
     * MaWall somando faturamento de restaurante como receita propria
     * (`dois-dinheiros.spec.ts`).
     */
    const { prisma } = fakePrisma(() => ({
      totalCents: 9_000_000,
      bills: MES_OPERANDO,
    }));
    const entitlements = {
      subscriptionSummary: jest
        .fn()
        .mockResolvedValue({ subscription: null, access: { granted: false } }),
    };
    const controller = new CommercialPlatformController(
      entitlements as never,
      {} as never,
      new TenantScaleService(prisma as never),
    );

    const resposta = (await controller.subscription('tenant-a')) as Record<
      string,
      unknown
    >;

    expect(Object.keys(resposta)).toContain('scale');
    expect(resposta.subscription).toBeNull();
    expect(JSON.stringify(resposta.subscription)).not.toContain('band');
    expect(entitlements.subscriptionSummary).toHaveBeenCalledWith('tenant-a');
  });
});
