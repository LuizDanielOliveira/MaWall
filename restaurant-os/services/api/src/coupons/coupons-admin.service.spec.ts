import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { CouponType } from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import { CouponsAdminService } from './coupons-admin.service';
import { CouponsService, CouponUnavailableException } from './coupons.service';
import { CouponQueryDto } from './dto/coupon-query.dto';

/**
 * =====================================================================
 * O DONO CRIANDO UM CUPOM — a metade que faltava da frente D1.
 * =====================================================================
 *
 * O QUE ESTES CASOS PRENDEM. Nao "o servico chama o Prisma": o duble abaixo e
 * uma tabela de verdade, com filtro por tenant, unique por
 * `(tenant, filial, code)` e comparacao de datas com semantica de SQL (NULL
 * nunca satisfaz `>`). Sem isso, o teste de isolamento seria tautologico — ele
 * afirmaria que o codigo passou `tenantId` adiante, e nao que uma filial nao
 * enxerga a promocao da outra.
 *
 * O CASO MAIS IMPORTANTE E O ULTIMO. Pausar so vale se o RESGATE parar, e quem
 * resgata e `CouponsService` — outro objeto, outra consulta. Os dois falam com
 * a MESMA tabela aqui de proposito: um teste que pausasse e depois relesse pelo
 * proprio servico de administracao provaria apenas que ele grava o que grava.
 */

const ESCOPO = { tenantId: 'tenant-a', branchId: 'filial-1' };

function dono(patch: Partial<JwtPayload> = {}): JwtPayload {
  return {
    sub: 'user-dono',
    tenantId: 'tenant-a',
    branchId: 'filial-1',
    email: 'dono@example.test',
    ...patch,
  };
}

/** O concorrente: outro tenant, outra filial, mesmo formato de id. */
function vizinho(): JwtPayload {
  return dono({
    sub: 'user-vizinho',
    tenantId: 'tenant-b',
    branchId: 'filial-9',
    email: 'vizinho@example.test',
  });
}

type Row = Record<string, unknown>;

/**
 * A tabela em memoria. Cobre so as formas de consulta que este modulo usa — e
 * cobre-as de verdade, incluindo o que o Postgres faz com `NULL` numa
 * comparacao (nunca satisfaz), que e justamente o que separa "vencido" de "sem
 * data de fim" nos filtros da lista.
 */
function fakePrisma() {
  const coupons: Row[] = [];
  const redemptions: Row[] = [];
  let sequence = 0;

  const time = (value: unknown): number | null => {
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'number') return value;
    return null;
  };

  const matches = (row: Row, where: unknown): boolean => {
    if (!where || typeof where !== 'object') return true;
    for (const [key, condition] of Object.entries(where as Row)) {
      if (condition === undefined) continue;
      if (key === 'AND') {
        if (!(condition as unknown[]).every((item) => matches(row, item))) {
          return false;
        }
        continue;
      }
      if (key === 'OR') {
        if (!(condition as unknown[]).some((item) => matches(row, item))) {
          return false;
        }
        continue;
      }

      const value = row[key];
      if (condition === null) {
        if (value !== null && value !== undefined) return false;
        continue;
      }
      if (condition instanceof Date) {
        if (time(value) !== condition.getTime()) return false;
        continue;
      }
      if (typeof condition === 'object') {
        for (const [operator, operand] of Object.entries(condition as Row)) {
          if (operator === 'mode') continue;
          if (operator === 'contains') {
            if (typeof value !== 'string' || !value.includes(String(operand))) {
              return false;
            }
            continue;
          }
          const left = time(value);
          const right = time(operand);
          // `NULL` nunca satisfaz comparacao — e por isso que um cupom sem
          // `endsAt` NAO aparece no filtro de vencidos.
          if (left === null || right === null) return false;
          if (operator === 'lt' && !(left < right)) return false;
          if (operator === 'lte' && !(left <= right)) return false;
          if (operator === 'gt' && !(left > right)) return false;
          if (operator === 'gte' && !(left >= right)) return false;
        }
        continue;
      }
      if (value !== condition) return false;
    }
    return true;
  };

  const sort = (rows: Row[], orderBy: unknown): Row[] => {
    const keys = (Array.isArray(orderBy) ? orderBy : [orderBy]).filter(Boolean);
    return [...rows].sort((left, right) => {
      for (const key of keys) {
        const [field, direction] = Object.entries(key as Row)[0];
        const a = time(left[field]) ?? left[field];
        const b = time(right[field]) ?? right[field];
        if (a === b) continue;
        const smaller = (a as never) < (b as never) ? -1 : 1;
        return direction === 'desc' ? -smaller : smaller;
      }
      return 0;
    });
  };

  const collection = (rows: Row[]) => ({
    // Devolve COPIA, como o Prisma: sem isto o `before` que a auditoria guardou
    // seria a mesma referencia que o `updateMany` acabou de alterar, e o diff da
    // trilha sairia com o depois nos dois lados.
    findFirst: (args: Row = {}) => {
      const found = sort(
        rows.filter((row) => matches(row, args.where)),
        args.orderBy,
      )[0];
      return Promise.resolve(found ? { ...found } : null);
    },
    findMany: (args: Row = {}) => {
      const found = sort(
        rows.filter((row) => matches(row, args.where)),
        args.orderBy,
      );
      const skip = (args.skip as number) ?? 0;
      const take = (args.take as number) ?? found.length;
      return Promise.resolve(
        found.slice(skip, skip + take).map((row) => ({ ...row })),
      );
    },
    count: (args: Row = {}) =>
      Promise.resolve(rows.filter((row) => matches(row, args.where)).length),
  });

  const prisma = {
    $transaction: (operations: Promise<unknown>[]) => Promise.all(operations),
    coupon: {
      ...collection(coupons),
      create: (args: Row) => {
        const data = args.data as Row;
        const duplicate = coupons.some(
          (row) =>
            row.tenantId === data.tenantId &&
            row.branchId === data.branchId &&
            row.code === data.code,
        );
        if (duplicate) {
          // O que o indice unico devolveria. O servico traduz para 409.
          const error = new Error('Unique constraint failed') as Error & {
            code: string;
          };
          error.code = 'P2002';
          throw error;
        }
        const row: Row = {
          id: `cupom-${++sequence}`,
          percentOff: null,
          amountOffCents: null,
          minSubtotalCents: 0,
          startsAt: null,
          endsAt: null,
          active: true,
          maxRedemptions: 0,
          maxRedemptionsPerPhone: 1,
          redeemedCount: 0,
          appliesToPickup: true,
          appliesToDelivery: true,
          createdAt: new Date(1_700_000_000_000 + sequence),
          updatedAt: new Date(1_700_000_000_000 + sequence),
          ...data,
        };
        coupons.push(row);
        return Promise.resolve({ ...row });
      },
      updateMany: (args: Row) => {
        const alvos = coupons.filter((row) => matches(row, args.where));
        for (const row of alvos) {
          for (const [field, value] of Object.entries(args.data as Row)) {
            row[field] =
              value && typeof value === 'object' && 'increment' in value
                ? (row[field] as number) +
                  ((value as { increment: number }).increment ?? 0)
                : value;
          }
          row.updatedAt = new Date();
        }
        return Promise.resolve({ count: alvos.length });
      },
    },
    couponRedemption: collection(redemptions),
  };

  return {
    prisma: prisma as unknown as PrismaService,
    coupons,
    redemptions,
  };
}

/** O que o servico entrega a trilha. Tipado para o teste ler o `before`. */
type LinhaDeTrilha = {
  action: string;
  entity: string;
  entityId?: string | null;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
};

function montar(env: Record<string, string> = {}) {
  const banco = fakePrisma();
  const trilhas: LinhaDeTrilha[] = [];
  const audit = {
    create: jest.fn((input: LinhaDeTrilha) => {
      trilhas.push(input);
      return Promise.resolve(undefined);
    }),
  };
  const config = { get: (key: string) => env[key] };
  const admin = new CouponsAdminService(
    banco.prisma,
    audit as unknown as AuditLogService,
    config as unknown as ConfigService,
  );
  const loja = new CouponsService(banco.prisma);
  return { ...banco, audit, trilhas, admin, loja };
}

function consulta(patch: Partial<CouponQueryDto> = {}): CouponQueryDto {
  return Object.assign(new CouponQueryDto(), patch);
}

/**
 * O CODIGO da recusa, e nao so o tipo do erro.
 *
 * Um `rejects.toThrow(BadRequestException)` passaria com a mensagem errada — e
 * a mensagem e justamente o motivo de esta validacao existir em vez de deixar o
 * CHECK do banco falar.
 */
async function motivoDaRecusa(acao: () => Promise<unknown>): Promise<string> {
  try {
    await acao();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    const body = (error as BadRequestException).getResponse() as {
      code?: string;
    };
    return body.code ?? '';
  }
  throw new Error('o cadastro impossivel foi aceito');
}

const CUPOM_VALIDO = {
  code: 'bemvindo 10',
  type: CouponType.PERCENT,
  percentOff: 10,
  minSubtotalCents: 3_000,
};

describe('cadastro de cupom', () => {
  it('cria a promocao que o dono descreveu, com o codigo normalizado', async () => {
    const { admin, audit } = montar();

    const created = await admin.create(dono(), { ...CUPOM_VALIDO });

    // O cliente vai digitar no celular: a mesma normalizacao da leitura vale na
    // escrita, senao a chave unica `(tenant, filial, code)` deixa de significar
    // uma promocao so.
    expect(created.code).toBe('BEMVINDO10');
    expect(created.type).toBe(CouponType.PERCENT);
    expect(created.percentOff).toBe(10);
    expect(created.minSubtotalCents).toBe(3_000);
    expect(created.active).toBe(true);
    expect(created.status).toBe('ACTIVE');
    // Sem teto global, `remaining` e nulo e nao zero: zero afirmaria que a
    // promocao acabou no instante em que nasceu.
    expect(created.usage).toEqual({ redeemed: 0, cap: 0, remaining: null });
    // O default da coluna, e ele NAO e "sem limite": vale uma vez por telefone.
    expect(created.maxRedemptionsPerPhone).toBe(1);

    expect(audit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'coupon.created',
        entity: 'Coupon',
        tenantId: 'tenant-a',
        branchId: 'filial-1',
        userId: 'user-dono',
      }),
    );
  });

  it('recusa o segundo cupom com o mesmo codigo na mesma filial', async () => {
    const { admin } = montar();
    await admin.create(dono(), { ...CUPOM_VALIDO });

    await expect(
      admin.create(dono(), { ...CUPOM_VALIDO, code: 'BemVindo10' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('conta o consumo contra o teto que o dono autorizou', async () => {
    const { admin, coupons, redemptions } = montar();
    const created = await admin.create(dono(), {
      ...CUPOM_VALIDO,
      maxRedemptions: 10,
    });

    // Tres aceites ja debitaram o contador e escreveram no livro.
    const row = coupons.find((item) => item.id === created.id)!;
    row.redeemedCount = 3;
    for (let index = 0; index < 3; index += 1) {
      redemptions.push({
        id: `resgate-${index}`,
        tenantId: 'tenant-a',
        branchId: 'filial-1',
        couponId: created.id,
        ticketId: `ticket-${index}`,
        customerPhone: '5511999999999',
        createdAt: new Date(1_700_000_100_000 + index),
      });
    }

    const detail = await admin.findOne(dono(), created.id);
    expect(detail.usage.redeemed).toBe(3);
    expect(detail.usage.cap).toBe(10);
    expect(detail.usage.remaining).toBe(7);
    // O contador e o LIVRO nascem na mesma transacao de `redeemOnAccept`. Os
    // dois numeros juntos sao a unica forma de o dono ver que eles batem.
    expect(detail.usage.ledger).toBe(3);
    expect(detail.usage.lastRedeemedAt).toEqual(new Date(1_700_000_100_002));
  });
});

describe('cupom impossivel: a recusa e legivel antes do banco', () => {
  it('desconto percentual acima do teto de 100%', async () => {
    const { admin, coupons } = montar();

    await expect(
      admin.create(dono(), { ...CUPOM_VALIDO, percentOff: 150 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    // E nao nasceu nada: o CHECK do banco recusaria, mas com uma mensagem que a
    // tela do dono nao consegue mostrar.
    expect(coupons).toHaveLength(0);
  });

  it('valor fixo acima do teto de dinheiro da plataforma', async () => {
    const { admin } = montar();

    const motivo = await motivoDaRecusa(() =>
      admin.create(dono(), {
        code: 'CARO',
        type: CouponType.FIXED,
        amountOffCents: 10_000_001,
      }),
    );
    expect(motivo).toBe('AMOUNT_OUT_OF_RANGE');
  });

  it('validade invertida: fim antes do inicio', async () => {
    const { admin } = montar();

    const motivo = await motivoDaRecusa(() =>
      admin.create(dono(), {
        ...CUPOM_VALIDO,
        startsAt: '2026-09-10T00:00:00.000Z',
        endsAt: '2026-09-01T00:00:00.000Z',
      }),
    );
    expect(motivo).toBe('WINDOW_INVERTED');
  });

  it('percentual sem percentual e o desconto de zero que o dono acha que criou', async () => {
    const { admin } = montar();

    const motivo = await motivoDaRecusa(() =>
      admin.create(dono(), { code: 'VAZIO', type: CouponType.PERCENT }),
    );
    expect(motivo).toBe('PERCENT_REQUIRED');
  });

  it('cupom que nao vale em modalidade nenhuma nao vale para ninguem', async () => {
    const { admin } = montar();

    const motivo = await motivoDaRecusa(() =>
      admin.create(dono(), {
        ...CUPOM_VALIDO,
        appliesToPickup: false,
        appliesToDelivery: false,
      }),
    );
    expect(motivo).toBe('NO_FULFILLMENT');
  });

  it('codigo de duas letras e um espaco de busca que se varre a mao', async () => {
    const { admin } = montar();

    const motivo = await motivoDaRecusa(() =>
      admin.create(dono(), { ...CUPOM_VALIDO, code: 'X1' }),
    );
    expect(motivo).toBe('CODE_TOO_SHORT');
  });
});

describe('isolamento entre filiais', () => {
  it('a promocao de uma loja nao aparece, nao abre e nao muda na outra', async () => {
    const { admin } = montar();
    const meu = await admin.create(dono(), { ...CUPOM_VALIDO });

    const lista = await admin.list(vizinho(), consulta());
    expect(lista.data).toEqual([]);
    expect(lista.total).toBe(0);

    // 404 e nao 403: dizer "existe, mas nao e seu" ja e responder sobre a
    // promocao do concorrente.
    await expect(admin.findOne(vizinho(), meu.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      admin.update(vizinho(), meu.id, { percentOff: 90 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      admin.setActive(vizinho(), meu.id, false),
    ).rejects.toBeInstanceOf(NotFoundException);

    // E a tentativa nao encostou na linha do vizinho de escopo.
    const depois = await admin.findOne(dono(), meu.id);
    expect(depois.percentOff).toBe(10);
    expect(depois.active).toBe(true);
  });

  it('o mesmo codigo pode rodar em duas lojas com regras diferentes', async () => {
    const { admin } = montar();

    const meu = await admin.create(dono(), { ...CUPOM_VALIDO });
    const dele = await admin.create(vizinho(), {
      ...CUPOM_VALIDO,
      percentOff: 25,
    });

    // A unicidade e por `(tenant, filial, code)` — duas lojas da mesma rede
    // podem rodar "BEMVINDO10" com descontos diferentes.
    expect(meu.code).toBe('BEMVINDO10');
    expect(dele.code).toBe('BEMVINDO10');
    expect(meu.id).not.toBe(dele.id);
    expect((await admin.list(dono(), consulta())).total).toBe(1);
  });
});

describe('a lista que o dono abre', () => {
  it('o filtro e o rotulo concordam: pausado e vencido e VENCIDO', async () => {
    const { admin, coupons } = montar();
    const ontem = new Date(Date.now() - 86_400_000).toISOString();

    await admin.create(dono(), { ...CUPOM_VALIDO, code: 'VIVO' });
    const vencido = await admin.create(dono(), {
      ...CUPOM_VALIDO,
      code: 'VENCIDO',
      endsAt: ontem,
    });
    await admin.setActive(dono(), vencido.id, false);
    const pausado = await admin.create(dono(), {
      ...CUPOM_VALIDO,
      code: 'PAUSADO',
    });
    await admin.setActive(dono(), pausado.id, false);

    // O cupom pausado E vencido aparece uma vez so, no filtro cujo rotulo a
    // linha exibe. Uma tela em que o dono clica em "pausados", acha a promocao
    // e le "vencida" ao lado dela ensina a nao confiar na tela.
    const vencidos = await admin.list(dono(), consulta({ status: 'EXPIRED' }));
    expect(vencidos.data.map((item) => item.code)).toEqual(['VENCIDO']);
    expect(vencidos.data[0].status).toBe('EXPIRED');

    const pausados = await admin.list(dono(), consulta({ status: 'PAUSED' }));
    expect(pausados.data.map((item) => item.code)).toEqual(['PAUSADO']);

    const ativos = await admin.list(dono(), consulta({ status: 'ACTIVE' }));
    expect(ativos.data.map((item) => item.code)).toEqual(['VIVO']);

    expect((await admin.list(dono(), consulta())).total).toBe(3);
    expect(coupons).toHaveLength(3);
  });

  it('pagina, e a busca por codigo passa pela mesma normalizacao do cliente', async () => {
    const { admin } = montar();
    await admin.create(dono(), { ...CUPOM_VALIDO, code: 'PROMO1' });
    await admin.create(dono(), { ...CUPOM_VALIDO, code: 'PROMO2' });
    await admin.create(dono(), { ...CUPOM_VALIDO, code: 'NATAL' });

    const pagina = await admin.list(dono(), consulta({ page: 2, limit: 2 }));
    expect(pagina.total).toBe(3);
    expect(pagina.data).toHaveLength(1);

    // O dono procura do jeito que ele fala, minusculo e com espaco.
    const busca = await admin.list(dono(), consulta({ search: ' promo ' }));
    expect(busca.data.map((item) => item.code).sort()).toEqual([
      'PROMO1',
      'PROMO2',
    ]);
  });
});

describe('a parede de release viaja junto da lista', () => {
  it('cadastrar continua permitido, e a tela sabe que o cupom nao vale hoje', async () => {
    const { admin } = montar();
    await admin.create(dono(), { ...CUPOM_VALIDO });

    // `PUBLIC_COUPON` nasce `false` (safeDefault). Sem este campo, o dono
    // cadastraria a promocao, anunciaria no Instagram e a loja recusaria o
    // codigo em silencio — `public-store.controller.ts` responde 409 para
    // `couponCode` com a capacidade off.
    const lista = await admin.list(dono(), consulta());
    expect(lista.capabilities).toEqual({ coupon: false });
    expect(lista.data).toHaveLength(1);
  });

  it('com a capacidade ligada, a mesma lista diz que vale', async () => {
    const { admin } = montar({
      PUBLIC_COUPON: 'true',
      PUBLIC_STOREFRONT: 'true',
      PUBLIC_STORE_ENABLED: 'true',
    });

    // Sao TRES chaves e nao uma: `PUBLIC_COUPON` depende da cascata do link
    // publico.
    const lista = await admin.list(dono(), consulta());
    expect(lista.capabilities).toEqual({ coupon: true });
  });

  it('em producao as mesmas tres chaves bastam, e a tela diz que vale', async () => {
    // Ate 14/09/2026 este comentario dizia que em `NODE_ENV=production` nem as
    // tres chaves bastavam: a capacidade estava em
    // `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` (`PUBLIC_LINK_NOT_REVALIDATED`) e
    // o resolver a derrubava depois de ler a env. A trava caiu, e o dono decidiu
    // em 24/09/2026 (tarefa 22) que ele liga pela env. A verdade nova fica
    // AFIRMADA aqui, e nao so descrita: se a trava voltar ao catalogo, este caso
    // fica vermelho e a tela volta a dizer "nao vale" — que e o que ela deve
    // dizer nesse dia.
    const producao = {
      NODE_ENV: 'production',
      PUBLIC_STORE_ENABLED: 'true',
      PUBLIC_STOREFRONT: 'true',
    };
    const ligada = montar({ ...producao, PUBLIC_COUPON: 'true' });
    expect((await ligada.admin.list(dono(), consulta())).capabilities).toEqual({
      coupon: true,
    });

    // O freio: a mesma producao com a env desligada volta a avisar.
    const desligada = montar({ ...producao, PUBLIC_COUPON: 'false' });
    expect(
      (await desligada.admin.list(dono(), consulta())).capabilities,
    ).toEqual({ coupon: false });
  });
});

describe('edicao', () => {
  it('trocar o tipo limpa o valor do tipo antigo', async () => {
    const { admin } = montar();
    const cupom = await admin.create(dono(), { ...CUPOM_VALIDO });

    const virado = await admin.update(dono(), cupom.id, {
      type: CouponType.FREE_SHIPPING,
    });

    // `Coupon_value_matches_type` proibe FREE_SHIPPING carregando percentual —
    // nao ha segunda leitura possivel para "agora este cupom e frete gratis".
    expect(virado.type).toBe(CouponType.FREE_SHIPPING);
    expect(virado.percentOff).toBeNull();
    expect(virado.amountOffCents).toBeNull();
  });

  it('o codigo trava depois do primeiro resgate', async () => {
    const { admin, coupons } = montar();
    const cupom = await admin.create(dono(), { ...CUPOM_VALIDO });

    // Enquanto ninguem usou, corrigir a digitacao e legitimo.
    const corrigido = await admin.update(dono(), cupom.id, {
      code: 'bemvindo15',
    });
    expect(corrigido.code).toBe('BEMVINDO15');

    coupons.find((row) => row.id === cupom.id)!.redeemedCount = 1;

    // Depois do primeiro resgate o codigo e a identidade da promocao no
    // relatorio: renomear faria os resgates de uma virarem resgates da outra.
    await expect(
      admin.update(dono(), cupom.id, { code: 'NATAL50' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('audita o antes e o depois do que mexe em dinheiro', async () => {
    const { admin, trilhas } = montar();
    const cupom = await admin.create(dono(), { ...CUPOM_VALIDO });

    await admin.update(dono(), cupom.id, { percentOff: 40 });

    const trilha = trilhas.at(-1);
    expect(trilha?.action).toBe('coupon.updated');
    expect(trilha?.entityId).toBe(cupom.id);
    // O ANTES precisa ser o antes: o `findFirst` do duble devolve copia, e sem
    // isso o retrato guardado seria a mesma linha que o `updateMany` alterou.
    expect(trilha?.before?.percentOff).toBe(10);
    expect(trilha?.after?.percentOff).toBe(40);
  });
});

describe('pausar tem efeito no RESGATE, e nao so na tela', () => {
  it('o desconto some da cotacao no instante em que o dono pausa', async () => {
    const { admin, loja, audit } = montar();
    const cupom = await admin.create(dono(), { ...CUPOM_VALIDO });

    const antes = await loja.resolveForQuote(ESCOPO, {
      code: 'bemvindo10',
      fulfillment: 'DELIVERY',
      subtotalCents: 10_000,
      deliveryFeeCents: 800,
    });
    expect(antes).toMatchObject({ couponId: cupom.id, discountCents: 1_000 });

    await admin.setActive(dono(), cupom.id, false);

    // `decideCoupon` recusa `active: false` antes de qualquer outra pergunta, e
    // a cotacao releu do banco — o cupom pausado simplesmente nao existe mais
    // para quem digita o codigo.
    const depois = await loja.resolveForQuote(ESCOPO, {
      code: 'bemvindo10',
      fulfillment: 'DELIVERY',
      subtotalCents: 10_000,
      deliveryFeeCents: 800,
    });
    expect(depois).toBeNull();

    expect(audit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'coupon.paused',
        before: { active: true },
        after: { active: false },
      }),
    );
  });

  it('o token ja assinado tambem nao salva: o envio relê o cupom', async () => {
    const { admin, loja } = montar();
    const cupom = await admin.create(dono(), { ...CUPOM_VALIDO });

    // A cotacao aconteceu (ate 30 minutos antes) e o token viajou com o cupom.
    await admin.setActive(dono(), cupom.id, false);

    await expect(
      loja.resolveForOrder(ESCOPO, {
        couponId: cupom.id,
        fulfillment: 'DELIVERY',
        subtotalCents: 10_000,
        deliveryFeeCents: 800,
        customerPhone: '5511999999999',
      }),
    ).rejects.toBeInstanceOf(CouponUnavailableException);
  });

  it('reativar devolve a promocao, e o gesto e o mesmo endpoint', async () => {
    const { admin, loja } = montar();
    const cupom = await admin.create(dono(), { ...CUPOM_VALIDO });
    await admin.setActive(dono(), cupom.id, false);

    const revivido = await admin.setActive(dono(), cupom.id, true);
    expect(revivido.active).toBe(true);
    expect(revivido.status).toBe('ACTIVE');

    const cotacao = await loja.resolveForQuote(ESCOPO, {
      code: 'BEMVINDO10',
      fulfillment: 'PICKUP',
      subtotalCents: 10_000,
      deliveryFeeCents: 0,
    });
    expect(cotacao).toMatchObject({ discountCents: 1_000 });
  });
});
