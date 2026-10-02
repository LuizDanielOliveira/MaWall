import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { HEADERS_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { CouponType } from '@prisma/client';
import type { Server } from 'node:http';
import request from 'supertest';
import { COUPON_ELIGIBILITY } from '../coupons/coupon-rules';
import { handlerOf } from '../testing/controller-metadata';
import { StoreCustomerSessionResolver } from './customer/store-customer.guard';
import { PublicBranchesService } from './public-branches.service';
import {
  PERSONAL_COUPONS_CACHE_CONTROL,
  PublicCatalogController,
} from './public-catalog.controller';
import type { ResolvedStore } from './public-store-resolver.service';
import { PublicStoreGuard } from './public-store.guard';

/**
 * A ABA CUPONS COM A CONTA LOGADA (02/10/2026).
 *
 * O defeito medido (loja `design`, 01/10): a lista mostrava BEMVINDO10 e
 * 10DO10 como "Validos · Aplicar" para a conta do dono, que ja tinha pedido —
 * os dois so no 1o pedido. Agora, com `Authorization` de uma conta, cada
 * cupom ganha `eligibility`.
 *
 * O QUE ESTE ARQUIVO PRENDE, alem do campo: a lista ANONIMA nao muda nada —
 * mesmo corpo, mesmo ETag, mesmo cache publico —, e QUALQUER requisicao com
 * `Authorization` sai `private, no-store` e sem o ETag compartilhado, para um
 * corpo de uma pessoa nunca ser servido a outra por um cache no caminho.
 */

const STORE: ResolvedStore = {
  tenantId: 'tenant-1',
  branchId: 'branch-a',
  slug: 'design',
  name: 'Design',
  logoUrl: null,
  addressLabel: null,
  contactPhone: null,
  coverUrl: null,
  description: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

const BEARER = `Bearer ${'t'.repeat(43)}`;

function linha(patch: Record<string, unknown>) {
  return {
    id: 'cupom-x',
    code: 'CUPOM',
    type: CouponType.PERCENT,
    active: true,
    isPublic: true,
    isWelcome: false,
    firstOrderOnly: true,
    headline: 'Titulo',
    description: null,
    percentOff: 30,
    amountOffCents: null,
    minSubtotalCents: 0,
    appliesToPickup: true,
    appliesToDelivery: true,
    startsAt: null,
    endsAt: null,
    maxRedemptions: 0,
    redeemedCount: 0,
    maxRedemptionsPerPhone: 1,
    storeCustomerAccountId: null,
    ...patch,
  };
}

function montar(
  options: {
    env?: Record<string, unknown>;
    sessao?: { accountId: string; sessionId: string } | null | Error;
    /** `BranchSettings.publicCustomerLoginEnabled` desta filial. */
    loginNaFilial?: boolean;
  } = {},
) {
  const prisma = {
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        publicCustomerLoginEnabled: options.loginNaFilial ?? true,
      }),
    },
    coupon: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          linha({ id: 'c-bemvindo', code: 'BEMVINDO10', isWelcome: true }),
          linha({ id: 'c-10do10', code: '10DO10', percentOff: 15 }),
        ]),
    },
  };
  const coupons = {
    publicEligibility: jest.fn().mockResolvedValue(
      new Map([
        ['c-bemvindo', COUPON_ELIGIBILITY.FIRST_ORDER_USED],
        ['c-10do10', COUPON_ELIGIBILITY.FIRST_ORDER_USED],
      ]),
    ),
  };
  const sessao =
    options.sessao === undefined
      ? { accountId: 'conta-dono', sessionId: 'sessao-1' }
      : options.sessao;
  const sessions = {
    resolve: jest.fn(() =>
      sessao instanceof Error
        ? Promise.reject(sessao)
        : Promise.resolve(sessao),
    ),
  };
  const env: Record<string, unknown> = {
    NODE_ENV: 'test',
    PUBLIC_STORE_ENABLED: 'true',
    PUBLIC_STOREFRONT: 'true',
    PUBLIC_COUPON: 'true',
    // O login por senha so resolve `true` com captcha ATIVO (como em producao).
    PUBLIC_CUSTOMER_PASSWORD_LOGIN: 'true',
    PUBLIC_CHECKOUT_CAPTCHA_PROVIDER: 'turnstile',
    PUBLIC_CHECKOUT_CAPTCHA_SECRET: 'segredo-de-teste',
    PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY: 'site-key-de-teste',
    PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES: 'pedir.exemplo.com.br',
    ...options.env,
  };
  const config = { get: (key: string) => env[key] } as ConfigService;
  const branches = new PublicBranchesService(prisma as never, coupons as never);
  const controller = new PublicCatalogController(
    branches,
    config,
    sessions as never,
  );
  const headers = new Map<string, string>();
  const response = {
    setHeader: jest.fn((name: string, value: string) => {
      headers.set(name, value);
    }),
    vary: jest.fn((field: string) => {
      headers.set('Vary', field);
    }),
  };
  return {
    controller,
    coupons,
    sessions,
    headers,
    response,
    branches,
    config,
  };
}

describe('GET /coupons sem Authorization: nada muda', () => {
  it('declara o mesmo cache publico revalidavel de antes', () => {
    const declared = (Reflect.getMetadata(
      HEADERS_METADATA,
      handlerOf(PublicCatalogController.prototype, 'couponsOf'),
    ) ?? []) as Array<{ name: string; value: string }>;
    expect(declared).toEqual(
      expect.arrayContaining([
        { name: 'Cache-Control', value: 'public, max-age=0, must-revalidate' },
      ]),
    );
  });

  it('lista anonima: sem `eligibility`, com ETag, sem tocar sessao nem elegibilidade', async () => {
    const { controller, coupons, sessions, headers, response } = montar();
    const payload = await controller.couponsOf(STORE, response as never);

    expect(payload.coupons.map((c) => c.code)).toEqual([
      'BEMVINDO10',
      '10DO10',
    ]);
    for (const coupon of payload.coupons) {
      expect(coupon).not.toHaveProperty('eligibility');
      expect(coupon).not.toHaveProperty('id');
    }
    expect(headers.get('ETag')).toMatch(/^"[^"]+"$/);
    expect(headers.has('Cache-Control')).toBe(false);
    // A lista anonima e `public`: o cache precisa saber que ela NAO serve a
    // quem pergunta com `Authorization`.
    expect(headers.get('Vary')).toBe('Authorization');
    expect(sessions.resolve).not.toHaveBeenCalled();
    expect(coupons.publicEligibility).not.toHaveBeenCalled();
  });
});

describe('GET /coupons com a conta logada', () => {
  it('o caso do dono: os dois cupons de 1o pedido saem FIRST_ORDER_USED, e a resposta e privada', async () => {
    const { controller, coupons, sessions, headers, response } = montar();
    const payload = await controller.couponsOf(
      STORE,
      response as never,
      BEARER,
    );

    expect(payload.coupons.map((c) => [c.code, c.eligibility])).toEqual([
      ['BEMVINDO10', 'FIRST_ORDER_USED'],
      ['10DO10', 'FIRST_ORDER_USED'],
    ]);
    for (const coupon of payload.coupons) {
      expect(coupon).not.toHaveProperty('id');
    }
    expect(headers.get('Cache-Control')).toBe(PERSONAL_COUPONS_CACHE_CONTROL);
    expect(PERSONAL_COUPONS_CACHE_CONTROL).toBe('private, no-store');
    // Nunca o ETag da lista anonima: um 304 nao pode trocar um corpo pelo outro.
    expect(headers.has('ETag')).toBe(false);
    // Leitura nao estende a sessao (sem UPDATE por visita).
    expect(sessions.resolve).toHaveBeenCalledWith(
      STORE,
      BEARER,
      undefined,
      false,
    );
    expect(coupons.publicEligibility).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', branchId: 'branch-a' },
      'conta-dono',
      expect.arrayContaining([
        expect.objectContaining({ id: 'c-bemvindo', firstOrderOnly: true }),
      ]),
      expect.any(Date),
    );
  });

  it.each([
    ['Bearer invalido', { sessao: null }],
    ['resolvedor que falha', { sessao: new Error('banco caiu') }],
    [
      'login desligado na plataforma',
      { env: { PUBLIC_CUSTOMER_PASSWORD_LOGIN: 'false' } },
    ],
    // Achado m9 (02/10/2026): a sessao de uma filial irma nao personaliza a
    // lista de uma filial cujo dono desligou o login — a mesma regra da cotacao.
    ['login desligado NESTA filial', { loginNaFilial: false }],
  ])(
    '%s: corpo anonimo, mas ainda `private, no-store`',
    async (_label, options) => {
      const anon = montar();
      const anonimo = await anon.controller.couponsOf(
        STORE,
        anon.response as never,
      );

      const { controller, coupons, headers, response } = montar(options);
      const payload = await controller.couponsOf(
        STORE,
        response as never,
        BEARER,
      );
      expect(payload).toEqual(anonimo);
      expect(coupons.publicEligibility).not.toHaveBeenCalled();
      expect(headers.get('Cache-Control')).toBe('private, no-store');
      expect(headers.has('ETag')).toBe(false);
    },
  );

  it('PUBLIC_COUPON desligada: lista vazia, privada, sem consultar a sessao', async () => {
    const { controller, sessions, headers, response } = montar({
      env: { PUBLIC_COUPON: 'false' },
    });
    const payload = await controller.couponsOf(
      STORE,
      response as never,
      BEARER,
    );
    expect(payload).toEqual({ coupons: [] });
    expect(sessions.resolve).not.toHaveBeenCalled();
    expect(headers.get('Cache-Control')).toBe('private, no-store');
  });
});

/*
 * A ORDEM DOS CABECALHOS NA RESPOSTA DE VERDADE. O teste com resposta dublada
 * prova o que o handler PEDE; este prova o que o Nest ENTREGA: o `@Header`
 * estatico (`public, ...`) e aplicado antes do handler, e o `private,
 * no-store` da pessoa precisa vencer. E o `Vary` precisa SOMAR ao `Vary:
 * Origin` do CORS, nunca apaga-lo.
 */
describe('GET /coupons pela pilha HTTP do Nest', () => {
  let app: INestApplication<Server>;

  async function subir(montado: ReturnType<typeof montar>) {
    const module = await Test.createTestingModule({
      controllers: [PublicCatalogController],
      providers: [
        { provide: PublicBranchesService, useValue: montado.branches },
        { provide: ConfigService, useValue: montado.config },
        {
          provide: StoreCustomerSessionResolver,
          useValue: montado.sessions,
        },
      ],
    })
      .overrideGuard(PublicStoreGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest<{ store?: ResolvedStore }>().store =
            STORE;
          return true;
        },
      })
      .compile();
    app = module.createNestApplication<INestApplication<Server>>();
    app.enableCors({ origin: true });
    await app.init();
    return app;
  }

  afterEach(async () => {
    await app?.close();
  });

  it('anonimo: cache publico, ETag, e Vary com Origin E Authorization', async () => {
    const http = await subir(montar());
    const response = await request(http.getHttpServer())
      .get('/public/v1/s/design/coupons')
      .set('Origin', 'https://pedir.exemplo.com.br');
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe(
      'public, max-age=0, must-revalidate',
    );
    expect(response.headers.etag).toMatch(/^"[^"]+"$/);
    const vary = String(response.headers.vary).toLowerCase();
    expect(vary).toContain('origin');
    expect(vary).toContain('authorization');
  });

  it('logado: o `private, no-store` vence o `@Header` publico, e nunca o ETag da lista anonima', async () => {
    const http = await subir(montar());
    const anonimo = montar();
    await anonimo.controller.couponsOf(STORE, anonimo.response as never);
    const response = await request(http.getHttpServer())
      .get('/public/v1/s/design/coupons')
      .set('Origin', 'https://pedir.exemplo.com.br')
      .set('Authorization', BEARER);
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(String(response.headers.vary).toLowerCase()).toContain(
      'authorization',
    );
    // O ETag da lista anonima nunca sai num corpo pessoal.
    expect(response.headers.etag).not.toBe(anonimo.headers.get('ETag'));
    expect(
      (
        response.body as { coupons: Array<{ eligibility?: string }> }
      ).coupons.map((coupon) => coupon.eligibility),
    ).toEqual(['FIRST_ORDER_USED', 'FIRST_ORDER_USED']);
  });
});
