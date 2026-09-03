import { RequestMethod } from '@nestjs/common';
import {
  HEADERS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import type { ConfigService } from '@nestjs/config';
import { handlerOf } from '../testing/controller-metadata';
import { PublicStoreController } from './public-store.controller';
import type { ResolvedStore } from './public-store-resolver.service';

/**
 * O CABECALHO DA LOJA E CACHEAVEL; A SESSAO DE CARRINHO, NUNCA.
 *
 * O achado (PUB-02 e PERF-012, auditoria de 02/09/2026): `GET /s/:storeSlug`
 * era a unica das rotas publicas sem `Cache-Control`, e o corpo dela carregava
 * um `cartSession` assinado novo a cada chamada — token de sessao e resposta
 * cacheavel sao incompativeis por construcao. Um cache intermediario que
 * guardasse aquele corpo devolveria, seis horas depois, o MESMO token vencido
 * para todo cliente atras dele, e o passo de endereco travaria num laco de
 * "recarregue a pagina" que o recarregar nao quebra.
 *
 * A separacao: o cabecalho sai com ETag proprio e `public, max-age=0,
 * must-revalidate` (o mesmo contrato do `/menu`: todo pageview revalida na
 * origem — que e onde a visita e contada — e o navegador recebe 304 quando
 * nada mudou). A sessao nasce numa rota propria, `/session`, com `no-store`.
 *
 * `max-age=0` e deliberado, e nao um `max-age=30` mais ambicioso: a visita do
 * funil e contada nesta requisicao, e um acerto de cache que nao chega a
 * origem seria uma visita que nunca existiu para o dono.
 */

const STORE: ResolvedStore = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  slug: 'loja',
  name: 'Loja',
  logoUrl: null,
  addressLabel: null,
  contactPhone: null,
  coverUrl: null,
  description: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

function headersOf(method: 'store' | 'session') {
  return (Reflect.getMetadata(
    HEADERS_METADATA,
    handlerOf(PublicStoreController.prototype, method),
  ) ?? []) as Array<{ name: string; value: string }>;
}

function buildController() {
  const quotes = {
    issueCartSession: jest.fn().mockReturnValue('sessao-assinada'),
  };
  const prisma = {
    branchSettings: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const controller = new PublicStoreController(
    {} as never,
    {} as never,
    {} as never,
    quotes as never,
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    { get: () => undefined } as ConfigService,
  );
  return { controller, quotes };
}

function responseDouble() {
  const headers = new Map<string, string>();
  return {
    headers,
    response: {
      setHeader: jest.fn((name: string, value: string) => {
        headers.set(name, value);
      }),
    },
  };
}

describe('GET /s/:storeSlug: cacheavel, sem sessao dentro', () => {
  it('declara Cache-Control revalidavel, como o /menu', () => {
    expect(headersOf('store')).toEqual(
      expect.arrayContaining([
        { name: 'Cache-Control', value: 'public, max-age=0, must-revalidate' },
      ]),
    );
  });

  it('nao emite cartSession e nao gasta assinatura por pageview', async () => {
    const { controller, quotes } = buildController();
    const { response } = responseDouble();

    const payload = (await controller.store(
      STORE,
      undefined,
      response as never,
    )) as Record<string, unknown>;

    expect(payload).not.toHaveProperty('cartSession');
    expect(quotes.issueCartSession).not.toHaveBeenCalled();
  });

  it('emite um ETag estavel para o mesmo cabecalho', async () => {
    const { controller } = buildController();
    const primeira = responseDouble();
    const segunda = responseDouble();

    await controller.store(STORE, undefined, primeira.response as never);
    await controller.store(STORE, undefined, segunda.response as never);

    const etag = primeira.headers.get('ETag');
    expect(etag).toMatch(/^"[A-Za-z0-9_-]{16,}"$/);
    // Mesmo conteudo, mesmo ETag: e o que permite o 304 — e e por isso que a
    // sessao, que mudava a cada chamada, precisava sair deste corpo.
    expect(segunda.headers.get('ETag')).toBe(etag);
  });

  it('continua respondendo sem o objeto de resposta (specs antigos)', async () => {
    const { controller } = buildController();

    const payload = (await controller.store(STORE)) as Record<string, unknown>;

    expect(payload.slug).toBe('loja');
  });
});

describe('GET /s/:storeSlug/session: a sessao de carrinho, com no-store', () => {
  it('mora na rota propria, so leitura', () => {
    const handler = handlerOf(PublicStoreController.prototype, 'session');
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(
      's/:storeSlug/session',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
      RequestMethod.GET,
    );
  });

  it('nunca entra em cache', () => {
    expect(headersOf('session')).toEqual(
      expect.arrayContaining([{ name: 'Cache-Control', value: 'no-store' }]),
    );
  });

  it('emite a sessao assinada para a loja resolvida', () => {
    const { controller, quotes } = buildController();

    expect(controller.session(STORE)).toEqual({
      cartSession: 'sessao-assinada',
    });
    expect(quotes.issueCartSession).toHaveBeenCalledWith(STORE);
  });
});
