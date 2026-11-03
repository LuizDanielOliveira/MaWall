import type { ConfigService } from '@nestjs/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { DataSubjectService } from '../customers/data-subject.service';
import type { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { COUPON_REFUSAL_REASONS } from './coupon-refusal-counts.service';
import { REVIEW_TAGS } from './reviews/dto/create-review.dto';
import { StorefrontAdminService } from './storefront-admin.service';

/**
 * A FIXTURE DO GATE DE NAVEGADOR DO PAINEL NAO PODE MENTIR SOBRE A API
 * (onda R1, item h, 02/10/2026).
 *
 * `scripts/fixtures/storefront-admin-r1.fixture.json` e o que a aba Loja
 * publica recebe no gate de navegador (`check-web-browser-quality.mjs`), sem
 * API de verdade. Uma fixture que diverge do servico prova uma tela que nao
 * existe — e o gate fica verde desenhando um campo que a API nunca manda. Este
 * spec chama os servicos REAIS (com banco de mentira) e exige o MESMO conjunto
 * de chaves, inclusive nos objetos aninhados.
 */
const FIXTURE = JSON.parse(
  readFileSync(
    join(
      __dirname,
      '..',
      '..',
      '..',
      '..',
      'scripts',
      'fixtures',
      'storefront-admin-r1.fixture.json',
    ),
    'utf8',
  ),
) as Record<string, Record<string, unknown>>;

/*
 * A FIXTURE QUE O GATE DE FATO LE (integracao R1/R2, 02/10/2026). O caso
 * `settings-storefront` do `check-web-browser-quality.mjs` monta a aba com a
 * loja Design (`storefront-design-quality.fixture.json`: o payload publico
 * real + o config do contrato R1), porque o desenho final foi feito sobre ela.
 * Sem esta amarra, as duas fixtures podiam divergir e o gate provaria uma tela
 * alimentada por chaves que a API nao manda — exatamente o defeito que este
 * arquivo existe para impedir.
 */
const DESIGN_FIXTURE = JSON.parse(
  readFileSync(
    join(
      __dirname,
      '..',
      '..',
      '..',
      '..',
      'scripts',
      'fixtures',
      'storefront-design-quality.fixture.json',
    ),
    'utf8',
  ),
) as Record<string, Record<string, unknown>>;

const DONO = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as unknown as JwtPayload;

const keysOf = (value: unknown) => Object.keys(value ?? {}).sort();

describe('fixture do gate do painel x API real (onda R1)', () => {
  it('GET /v1/storefront/config: mesmas chaves, inclusive aninhadas', async () => {
    const prisma = {
      branch: { findFirst: jest.fn().mockResolvedValue({}) },
      tenant: { findUnique: jest.fn().mockResolvedValue({}) },
      brand: { count: jest.fn().mockResolvedValue(0) },
      branchStorefrontSlug: { findMany: jest.fn().mockResolvedValue([]) },
      branchSettings: { findFirst: jest.fn().mockResolvedValue(null) },
      tableQrToken: { count: jest.fn().mockResolvedValue(0) },
      category: { findFirst: jest.fn().mockResolvedValue(null) },
      coupon: { findMany: jest.fn().mockResolvedValue([]) },
      publicOrderTicket: {
        aggregate: jest.fn().mockResolvedValue({
          _avg: { totalCents: null },
          _count: { _all: 0 },
        }),
      },
    };
    const service = new StorefrontAdminService(
      prisma as never,
      {} as AuditLogService,
      {} as never,
      {
        snapshot: jest.fn().mockResolvedValue({
          limit: 0,
          used: 0,
          remaining: null,
          resetInSeconds: 0,
        }),
      } as never,
      {
        summary: jest.fn().mockResolvedValue({
          windowHours: 24,
          visits: 0,
          orders: 0,
          conversionPercent: null,
        }),
      } as never,
      { get: () => undefined } as unknown as ConfigService,
    );
    const real = (await service.get(DONO)) as unknown as Record<
      string,
      unknown
    >;
    // As duas fixtures do painel: a do contrato R1 e a loja Design do gate.
    for (const [label, fixture] of [
      ['storefront-admin-r1', FIXTURE['/api/v1/storefront/config']],
      ['storefront-design-quality', DESIGN_FIXTURE.config],
    ] as const) {
      expect({ label, keys: keysOf(fixture) }).toEqual({
        label,
        keys: keysOf(real),
      });
      for (const nested of [
        'quoteQuota',
        'funnel',
        'rating',
        'coverFocal',
        'loyaltyTeaser',
      ]) {
        expect({ label, nested, keys: keysOf(fixture[nested]) }).toEqual({
          label,
          nested,
          keys: keysOf(real[nested]),
        });
      }
    }
    // As variantes so trocam valores de chaves que existem.
    for (const variant of Object.entries(FIXTURE.variants ?? {})) {
      if (variant[0] === '$comment') continue;
      for (const key of keysOf(variant[1])) {
        expect(keysOf(real)).toContain(key);
      }
    }
  });

  it('GET /v1/storefront/accounts: a linha da busca tem as mesmas chaves', async () => {
    const prisma = {
      storeCustomerAccount: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'conta-1',
          phoneE164: '+5511987654321',
          name: 'Ana',
          createdAt: new Date(),
          lastLoginAt: null,
          erasedAt: null,
          passwordHash: '$argon2id$x',
          passwordChangedAt: new Date(),
          recoveryEmailVerifiedAt: null,
          marketingOptInAt: new Date(),
        }),
      },
    };
    const dataSubject = new DataSubjectService(
      prisma as unknown as PrismaService,
      { create: jest.fn() } as unknown as AuditLogService,
      {} as RealtimeService,
    );
    const real = await dataSubject.searchStoreCustomerAccounts(
      DONO,
      '11987654321',
    );
    const fixture = FIXTURE['/api/v1/storefront/accounts?search=11987654321'];
    const [linha] = fixture.accounts as unknown[];
    expect(keysOf(linha)).toEqual(keysOf(real.accounts[0]));
  });

  it('reset-access e refusals: os contratos c1 e c4', () => {
    expect(
      keysOf(FIXTURE['POST /api/v1/storefront/accounts/:id/reset-access']),
    ).toEqual(['expiresAt', 'resetUrl']);
    const refusals =
      FIXTURE['GET /api/v1/storefront/coupons/:id/refusals?days=7'];
    expect(keysOf(refusals)).toEqual(['byReason', 'days', 'since', 'total']);
    expect(keysOf(refusals.byReason)).toEqual(
      [...COUPON_REFUSAL_REASONS].sort(),
    );
    const reset = String(
      FIXTURE['POST /api/v1/storefront/accounts/:id/reset-access'].resetUrl,
    );
    expect(reset).toMatch(/#redefinir=[A-Za-z0-9_-]{43}$/);
    // A loja Design do gate responde as recusas no MESMO formato (c4).
    const design = DESIGN_FIXTURE.refusals;
    expect(keysOf(design)).toEqual(['byReason', 'days', 'since', 'total']);
    expect(keysOf(design.byReason)).toEqual([...COUPON_REFUSAL_REASONS].sort());
  });

  it('as etiquetas de avaliacao da fixture do gate sao etiquetas que a API aceita', () => {
    // Uma etiqueta inventada ("ENTREGA") virava chave crua no cartao de
    // Avaliacoes e estourava a caixa no gate — defeito da fixture, nao da tela.
    const tags = Object.keys(DESIGN_FIXTURE.reviewsSummary.tags ?? {});
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(REVIEW_TAGS).toContain(tag);
  });

  it('a loja publica da fixture do gate traz o ponto focal da capa (c3)', () => {
    // O payload publico ganhou `coverFocal` {x, y} 0-100 nesta onda; a previa
    // do painel enquadra a capa por ele. Um payload sem o campo provaria uma
    // previa que nao acompanha a loja real.
    const focal = DESIGN_FIXTURE.published.coverFocal as {
      x: unknown;
      y: unknown;
    };
    expect(keysOf(focal)).toEqual(['x', 'y']);
    for (const value of [focal.x, focal.y]) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value as number).toBeGreaterThanOrEqual(0);
      expect(value as number).toBeLessThanOrEqual(100);
    }
  });
});
