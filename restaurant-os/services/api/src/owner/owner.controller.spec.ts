import { HttpStatus, RequestMethod } from '@nestjs/common';
import {
  EXCEPTION_FILTERS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { ThrottlerException } from '@nestjs/throttler';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { REQUIRE_IDEMPOTENCY } from '../domain-events/require-idempotency.decorator';
import { handlerOf } from '../testing/controller-metadata';
import { OwnerPauseDto, OwnerReopenDto } from './dto/owner.dto';
import {
  OWNER_READ_CACHE_CONTROL,
  OwnerThrottleFilter,
  etagMatches,
  ownerEtag,
  ownerRead,
  retryMessage,
} from './owner-http';
import { OwnerController } from './owner.controller';

const handler = (method: keyof OwnerController) =>
  handlerOf(OwnerController.prototype, method);

describe('rotas do app do dono', () => {
  it('moram em /owner com os caminhos do contrato', () => {
    expect(Reflect.getMetadata(PATH_METADATA, OwnerController)).toBe('owner');
    const route = (method: keyof OwnerController): [number, string] => [
      Reflect.getMetadata(METHOD_METADATA, handler(method)) as number,
      Reflect.getMetadata(PATH_METADATA, handler(method)) as string,
    ];
    expect(route('bootstrap')).toEqual([RequestMethod.GET, 'bootstrap']);
    expect(route('home')).toEqual([RequestMethod.GET, 'home']);
    expect(route('stores')).toEqual([RequestMethod.GET, 'stores']);
    expect(route('pause')).toEqual([RequestMethod.POST, 'stores/pause']);
    expect(route('reopen')).toEqual([RequestMethod.POST, 'stores/reopen']);
  });

  it.each([
    ['bootstrap', undefined],
    ['home', undefined],
    ['stores', ['settings.view']],
    ['pause', ['branch.manage']],
    ['reopen', ['branch.manage']],
  ] as Array<[keyof OwnerController, string[] | undefined]>)(
    '%s exige %p',
    (method, permissions) => {
      expect(
        Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler(method)),
      ).toEqual(permissions);
    },
  );

  it('pausar e reabrir exigem Idempotency-Key com execucao de dominio', () => {
    for (const [method, scope] of [
      ['pause', 'owner.stores-pause'],
      ['reopen', 'owner.stores-reopen'],
    ] as const) {
      expect(
        Reflect.getMetadata(REQUIRE_IDEMPOTENCY, handler(method)),
      ).toMatchObject({
        scope,
        execution: 'domain',
      });
      expect(
        Reflect.getMetadata(EXCEPTION_FILTERS_METADATA, handler(method)),
      ).toContain(OwnerThrottleFilter);
    }
  });
});

describe('corpo das escritas', () => {
  const errorsOf = async (cls: new () => object, body: object) =>
    (await validate(plainToInstance(cls, body))).map((error) => error.property);

  it('aceita o corpo do contrato', async () => {
    expect(
      await errorsOf(OwnerPauseDto, {
        storeIds: ['main', '11111111-1111-4111-8111-111111111111'],
        channels: ['online', 'ifood', 'ninetynine'],
        minutes: 60,
      }),
    ).toEqual([]);
    expect(
      await errorsOf(OwnerPauseDto, {
        storeIds: ['main'],
        channels: ['online'],
        untilClose: true,
      }),
    ).toEqual([]);
    expect(
      await errorsOf(OwnerReopenDto, {
        storeIds: ['main'],
        channels: ['ifood'],
      }),
    ).toEqual([]);
  });

  it('recusa canal desconhecido, loja malformada, prazo acima de 7 dias e "untilClose" falso', async () => {
    expect(
      await errorsOf(OwnerPauseDto, {
        storeIds: ['../x'],
        channels: ['rappi'],
        minutes: 10_081,
        untilClose: false,
      }),
    ).toEqual(
      expect.arrayContaining(['storeIds', 'channels', 'minutes', 'untilClose']),
    );
    expect(
      await errorsOf(OwnerReopenDto, { storeIds: [], channels: [] }),
    ).toEqual(expect.arrayContaining(['storeIds', 'channels']));
  });
});

describe('cabecalhos das leituras', () => {
  function fakeResponse() {
    const headers = new Map<string, string>();
    let status = 200;
    return {
      headers,
      get status() {
        return status;
      },
      setHeader: (name: string, value: string) => {
        headers.set(name, value);
      },
      statusFn: (code: number) => {
        status = code;
      },
    };
  }

  it('ETag forte ignora so os carimbos de leitura', () => {
    const a = ownerEtag({ asOf: '2026-11-24T22:00:00Z', live: { active: 1 } });
    const b = ownerEtag({ asOf: '2026-11-24T22:00:05Z', live: { active: 1 } });
    const c = ownerEtag({ asOf: '2026-11-24T22:00:05Z', live: { active: 2 } });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^"[A-Za-z0-9_-]{32}"$/);
  });

  it('responde 304 sem corpo quando o If-None-Match casa', () => {
    const body = { asOf: 'x', stores: [] };
    const etag = ownerEtag(body);
    const res = fakeResponse();
    const out = ownerRead(
      { headers: { 'if-none-match': `"outro", ${etag}` } },
      { setHeader: res.setHeader, status: res.statusFn as never },
      body,
    );
    expect(out).toBeUndefined();
    expect(res.status).toBe(HttpStatus.NOT_MODIFIED);
    expect(res.headers.get('ETag')).toBe(etag);
    expect(res.headers.get('Cache-Control')).toBe(OWNER_READ_CACHE_CONTROL);
  });

  it('sem If-None-Match (ou com ETag fraco) devolve o corpo com os cabecalhos', () => {
    const body = { asOf: 'x', stores: [] };
    const res = fakeResponse();
    const out = ownerRead(
      { headers: { 'if-none-match': `W/${ownerEtag(body)}` } },
      { setHeader: res.setHeader, status: res.statusFn as never },
      body,
    );
    expect(out).toBe(body);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-cache');
    expect(etagMatches(undefined, ownerEtag(body))).toBe(false);
  });
});

describe('limite de escrita', () => {
  it('a frase usa o Retry-After real', () => {
    expect(retryMessage(42)).toBe(
      'Muitas mudanças seguidas. Tente de novo em 42 s.',
    );
    expect(retryMessage(241)).toBe(
      'Muitas mudanças seguidas. Tente de novo em 5 min.',
    );
  });

  it('o filtro do 429 le o Retry-After que o ThrottlerGuard pos', () => {
    const json = jest.fn();
    const response = {
      getHeader: jest.fn(() => '300'),
      setHeader: jest.fn(),
      status: jest.fn(() => ({ json })),
    };
    new OwnerThrottleFilter().catch(new ThrottlerException(), {
      switchToHttp: () => ({ getResponse: () => response }),
    } as never);
    expect(response.status).toHaveBeenCalledWith(429);
    expect(json).toHaveBeenCalledWith({
      statusCode: 429,
      code: 'OWNER_WRITE_RATE_LIMITED',
      message: 'Muitas mudanças seguidas. Tente de novo em 5 min.',
      retryAfterSeconds: 300,
    });
    expect(response.setHeader).not.toHaveBeenCalled();
  });
});
