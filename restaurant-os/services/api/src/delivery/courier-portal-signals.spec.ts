import { EventEmitter } from 'node:events';
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Client } from 'pg';
import { CourierLinkPublicController } from './courier-link-public.controller';
import type { CourierRunContext } from './courier-link.guard';
import {
  COURIER_PORTAL_BUSY_RETRY_AFTER_SECONDS,
  CourierPortalChanges,
  CourierPortalChangesBusy,
} from './courier-portal-changes';
import {
  CourierPortalSignals,
  parseCourierPortalSignal,
} from './courier-portal-signals';

/**
 * O OUVIDO DO PORTAL (Entregas V3 3.6), sem banco: o `pg.Client` e um duble
 * que emite `notification`, `error` e `end` quando o teste manda. O que se
 * trava aqui e a logica de quem espera; o NOTIFY de verdade (so depois do
 * COMMIT, nunca no ROLLBACK, a reconexao depois de o backend cair) esta em
 * `courier-portal-changes.integration.spec.ts`.
 */

class FakeClient extends EventEmitter {
  connected = false;
  ended = false;
  queries: string[] = [];
  constructor(private readonly failConnect = false) {
    super();
  }
  connect() {
    if (this.failConnect) return Promise.reject(new Error('recusada'));
    this.connected = true;
    return Promise.resolve();
  }
  query(text: string) {
    this.queries.push(text);
    return Promise.resolve({ rows: [] });
  }
  end() {
    this.ended = true;
    return Promise.resolve();
  }
  notify(payload: string, channel = 'courier_portal') {
    this.emit('notification', { channel, payload, processId: 1 });
  }
}

const config = {
  get: jest.fn((key: string) =>
    key === 'DATABASE_URL' ? 'postgresql://x:y@127.0.0.1:5432/db' : undefined,
  ),
} as unknown as ConfigService;

const A = { tenantId: 't1', branchId: 'b1', courierId: 'c1', linkId: 'l1' };
const B = { tenantId: 't1', branchId: 'b1', courierId: 'c2', linkId: 'l2' };

function build(options: { maxWaiters?: number; failFirst?: number } = {}) {
  const clients: FakeClient[] = [];
  let failures = options.failFirst ?? 0;
  const signals = new CourierPortalSignals(config, {
    maxWaiters: options.maxWaiters,
    reconnectBaseMs: 1,
    reconnectMaxMs: 2,
    clientFactory: () => {
      const client = new FakeClient(failures-- > 0);
      clients.push(client);
      return client as unknown as Client;
    },
  });
  return { signals, clients };
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

async function until(predicate: () => boolean) {
  for (let i = 0; i < 200 && !predicate(); i += 1)
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  expect(predicate()).toBe(true);
}

describe('o aviso do banco (parse)', () => {
  it('le revisao e revogacao, e ignora o resto', () => {
    expect(parseCourierPortalSignal('t:b:c:12')).toEqual({
      kind: 'revision',
      tenantId: 't',
      branchId: 'b',
      courierId: 'c',
      revision: 12,
    });
    expect(parseCourierPortalSignal('revoked:link-1')).toEqual({
      kind: 'revoked',
      linkId: 'link-1',
    });
    for (const torto of [
      undefined,
      '',
      't:b:c',
      't:b:c:-1',
      't:b:c:1.5',
      't::c:1',
      'revoked:',
      'revoked:a:b',
      `t:b:c:${'9'.repeat(600)}`,
    ])
      expect(parseCourierPortalSignal(torto)).toBeNull();
  });
});

describe('quem espera no ouvido do portal', () => {
  it('e preguicoso: so conecta e faz LISTEN no primeiro esperante', async () => {
    const { signals, clients } = build();
    expect(clients).toHaveLength(0);
    const sub = signals.subscribe(A);
    await expect(signals.ready(1_000)).resolves.toBe(true);
    expect(clients).toHaveLength(1);
    expect(clients[0].queries).toEqual(['LISTEN courier_portal']);
    sub?.close();
    await signals.onModuleDestroy();
    expect(clients[0].ended).toBe(true);
  });

  it('acorda so o escopo do aviso — e a revogacao so o link dela', async () => {
    const { signals, clients } = build();
    const a = signals.subscribe(A)!;
    const b = signals.subscribe(B)!;
    await signals.ready(1_000);
    // A primeira conexao acorda todo mundo uma vez (o que veio antes do
    // LISTEN nao chegou): consome esse despertar.
    await expect(a.wait(1)).resolves.toBe('signal');
    await expect(b.wait(1)).resolves.toBe('signal');

    const esperaA = a.wait(1_000);
    const esperaB = b.wait(50);
    clients[0].notify('t1:b1:c1:7');
    await expect(esperaA).resolves.toBe('signal');
    await expect(esperaB).resolves.toBe('timeout');

    const deNovoA = a.wait(50);
    const deNovoB = b.wait(1_000);
    clients[0].notify('revoked:l2');
    await expect(deNovoB).resolves.toBe('signal');
    await expect(deNovoA).resolves.toBe('timeout');
    // Outro canal e aviso torto nao acordam ninguem.
    const ultima = a.wait(30);
    clients[0].notify('t1:b1:c1:8', 'outro_canal');
    clients[0].notify('lixo');
    await expect(ultima).resolves.toBe('timeout');
    expect(signals.stats()).toMatchObject({ delivered: 2, waiters: 2 });
    a.close();
    b.close();
    await signals.onModuleDestroy();
  });

  it('o aviso que chega ENTRE duas esperas nao se perde', async () => {
    const { signals, clients } = build();
    const a = signals.subscribe(A)!;
    await signals.ready(1_000);
    await a.wait(1);
    clients[0].notify('t1:b1:c1:3');
    await expect(a.wait(1_000)).resolves.toBe('signal');
    a.close();
    await expect(a.wait(1_000)).resolves.toBe('closed');
    await signals.onModuleDestroy();
  });

  it('teto por instancia: cheio devolve null, e a vaga volta quando um sai', async () => {
    const { signals } = build({ maxWaiters: 1 });
    const um = signals.subscribe(A);
    expect(um).not.toBeNull();
    expect(signals.subscribe(B)).toBeNull();
    um?.close();
    const outro = signals.subscribe(B);
    expect(outro).not.toBeNull();
    outro?.close();
    await signals.onModuleDestroy();
  });

  it('caiu: reconecta com recuo, refaz o LISTEN e acorda todo esperante', async () => {
    const { signals, clients } = build({ failFirst: 0 });
    const a = signals.subscribe(A)!;
    await signals.ready(1_000);
    await a.wait(1);
    const espera = a.wait(5_000);
    clients[0].emit('error', new Error('terminating connection'));
    await expect(espera).resolves.toBe('signal');
    await until(() => clients.length === 2 && signals.stats().listening);
    expect(clients[0].ended).toBe(true);
    expect(clients[1].queries).toEqual(['LISTEN courier_portal']);
    expect(signals.stats().reconnects).toBe(1);
    // O ouvido novo entrega.
    await a.wait(1);
    const depois = a.wait(1_000);
    clients[1].notify('t1:b1:c1:9');
    await expect(depois).resolves.toBe('signal');
    a.close();
    await signals.onModuleDestroy();
  });

  it('conexao recusada: tenta de novo sozinho enquanto ha quem espere', async () => {
    const { signals, clients } = build({ failFirst: 2 });
    const a = signals.subscribe(A)!;
    await until(() => signals.stats().listening);
    expect(clients).toHaveLength(3);
    a.close();
    await signals.onModuleDestroy();
  });

  it('parado, ninguem espera nem entra', async () => {
    const { signals } = build();
    const a = signals.subscribe(A)!;
    const espera = a.wait(5_000);
    await signals.onModuleDestroy();
    await expect(espera).resolves.toBe('closed');
    expect(signals.subscribe(B)).toBeNull();
    await expect(signals.ready(10)).resolves.toBe(false);
    await tick();
  });
});

describe('a rota GET :token/changes (controller)', () => {
  const run: CourierRunContext = {
    linkId: 'l1',
    tenantId: 't1',
    branchId: 'b1',
    courierId: 'c1',
  };
  const response = () => {
    const emitter = new EventEmitter() as EventEmitter & {
      writableFinished: boolean;
      setHeader: jest.Mock;
    };
    emitter.writableFinished = false;
    emitter.setHeader = jest.fn();
    return emitter;
  };

  it('teto proprio de 20 por minuto', () => {
    const handler = Object.getOwnPropertyDescriptor(
      CourierLinkPublicController.prototype,
      'changes',
    )?.value as object;
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(20);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(60_000);
  });

  it('o cursor e um inteiro decimal de 0 a 2^31-1; o resto e 400 antes de segurar', async () => {
    const hold = jest.fn().mockResolvedValue({ revision: 1, serverNow: 'x' });
    const controller = new CourierLinkPublicController({} as never, undefined, {
      hold,
    } as unknown as CourierPortalChanges);
    for (const torto of [
      undefined,
      '',
      'abc',
      '-1',
      '1.5',
      '1e3',
      '2147483648',
      '99999999999',
      ['1'],
    ]) {
      await expect(
        controller.changes(run, torto, response() as never),
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(hold).not.toHaveBeenCalled();
    await expect(
      controller.changes(run, '2147483647', response() as never),
    ).resolves.toEqual({ revision: 1, serverNow: 'x' });
    expect(hold).toHaveBeenCalledWith(run, 2_147_483_647, expect.anything());
  });

  it('instancia cheia: 503 com Retry-After', async () => {
    const res = response();
    const controller = new CourierLinkPublicController({} as never, undefined, {
      hold: jest.fn().mockRejectedValue(new CourierPortalChangesBusy()),
    } as unknown as CourierPortalChanges);
    const failure = await controller
      .changes(run, '0', res as never)
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(HttpException);
    expect((failure as HttpException).getStatus()).toBe(503);
    expect(res.setHeader).toHaveBeenCalledWith(
      'Retry-After',
      String(COURIER_PORTAL_BUSY_RETRY_AFTER_SECONDS),
    );
  });

  it('o aparelho que fecha a conexao solta a espera', async () => {
    const res = response();
    let signal: AbortSignal | null = null;
    const controller = new CourierLinkPublicController({} as never, undefined, {
      hold: jest.fn((_run: unknown, _after: unknown, closed: AbortSignal) => {
        signal = closed;
        return new Promise((resolve) =>
          closed.addEventListener('abort', () =>
            resolve({ revision: 0, serverNow: 'x' }),
          ),
        );
      }),
    } as unknown as CourierPortalChanges);
    const pending = controller.changes(run, '3', res as never);
    await tick();
    expect(signal!.aborted).toBe(false);
    res.emit('close');
    await pending;
    expect(signal!.aborted).toBe(true);
  });
});
