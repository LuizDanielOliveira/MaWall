import type { IncomingMessage } from 'node:http';
import { PassThrough } from 'node:stream';
import {
  consumeWebhookResponse,
  WebhookFairScheduler,
} from './webhook-http.client';

function response(headers: Record<string, string> = {}) {
  const stream = new PassThrough() as PassThrough &
    Pick<IncomingMessage, 'headers' | 'statusCode'>;
  stream.headers = headers;
  stream.statusCode = 204;
  return stream as unknown as IncomingMessage;
}

describe('WebhookHttpClient bounded response', () => {
  afterEach(() => jest.useRealTimers());

  it('aborta resposta acima do limite anunciado sem ler o corpo', async () => {
    const incoming = response({ 'content-length': '2048' });

    await expect(
      consumeWebhookResponse(incoming, Date.now() + 1_000, 1_024),
    ).rejects.toThrow('WEBHOOK_RESPONSE_TOO_LARGE');
    expect(incoming.destroyed).toBe(true);
  });

  it('aplica deadline absoluto mesmo quando o servidor envia slow-drip', async () => {
    jest.useFakeTimers({ now: new Date('2026-07-14T12:00:00.000Z') });
    const incoming = response();
    const result = consumeWebhookResponse(incoming, Date.now() + 100, 1_024);

    incoming.emit('data', Buffer.from('a'));
    jest.advanceTimersByTime(90);
    incoming.emit('data', Buffer.from('b'));
    jest.advanceTimersByTime(11);

    await expect(result).rejects.toThrow('WEBHOOK_TIMEOUT');
    expect(incoming.destroyed).toBe(true);
  });
});

describe('WebhookFairScheduler', () => {
  it('impede um tenant de ocupar toda a capacidade global', async () => {
    const scheduler = new WebhookFairScheduler(2, 1);
    const started: string[] = [];
    const releases = new Map<string, () => void>();
    const task = (name: string) => async () => {
      started.push(name);
      await new Promise<void>((resolve) => releases.set(name, resolve));
      return name;
    };
    const deadline = Date.now() + 5_000;

    const tenantA1 = scheduler.run('tenant-a', deadline, task('a1'));
    const tenantA2 = scheduler.run('tenant-a', deadline, task('a2'));
    const tenantB1 = scheduler.run('tenant-b', deadline, task('b1'));
    await new Promise((resolve) => setImmediate(resolve));

    expect(started).toEqual(['a1', 'b1']);
    releases.get('a1')?.();
    await new Promise((resolve) => setImmediate(resolve));
    expect(started).toEqual(['a1', 'b1', 'a2']);
    releases.get('a2')?.();
    releases.get('b1')?.();
    await expect(Promise.all([tenantA1, tenantA2, tenantB1])).resolves.toEqual([
      'a1',
      'a2',
      'b1',
    ]);
  });
});
