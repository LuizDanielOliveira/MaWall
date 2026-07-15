import type { ClientRequest, IncomingMessage } from 'node:http';
import { Agent, request } from 'node:https';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolveWebhookTarget } from './webhook-url.policy';

const MAX_PAYLOAD_BYTES = 256 * 1024;

export type WebhookHttpRequest = {
  tenantId: string;
  url: string;
  body: string;
  headers: Record<string, string>;
};

@Injectable()
export class WebhookHttpClient {
  private readonly agent: Agent;
  private readonly scheduler: WebhookFairScheduler;

  constructor(private readonly config: ConfigService) {
    const globalConcurrency = this.config.get<number>(
      'WEBHOOK_GLOBAL_CONCURRENCY',
      20,
    );
    const tenantConcurrency = this.config.get<number>(
      'WEBHOOK_TENANT_CONCURRENCY',
      2,
    );
    this.agent = new Agent({
      keepAlive: true,
      maxSockets: globalConcurrency,
      maxFreeSockets: Math.min(5, globalConcurrency),
      timeout: 30_000,
    });
    this.scheduler = new WebhookFairScheduler(
      globalConcurrency,
      tenantConcurrency,
    );
  }

  async post(input: WebhookHttpRequest) {
    const body = Buffer.from(input.body, 'utf8');
    if (body.length > MAX_PAYLOAD_BYTES) {
      throw new Error('WEBHOOK_PAYLOAD_TOO_LARGE');
    }
    const timeoutMs = this.config.get<number>(
      'WEBHOOK_DELIVERY_TIMEOUT_MS',
      5_000,
    );
    const deadlineAt = Date.now() + timeoutMs;
    return this.scheduler.run(input.tenantId, deadlineAt, async () => {
      const target = await beforeDeadline(
        resolveWebhookTarget(input.url),
        deadlineAt,
      );
      return this.request(target, input, body, deadlineAt);
    });
  }

  private request(
    target: Awaited<ReturnType<typeof resolveWebhookTarget>>,
    input: WebhookHttpRequest,
    body: Buffer,
    deadlineAt: number,
  ): Promise<number> {
    return new Promise<number>((resolve, reject) => {
      let settled = false;
      let response: IncomingMessage | null = null;
      let req: ClientRequest | null = null;
      const remainingMs = Math.max(1, deadlineAt - Date.now());
      const deadline = setTimeout(() => {
        const error = new Error('WEBHOOK_TIMEOUT');
        response?.destroy(error);
        req?.destroy(error);
        fail(error);
      }, remainingMs);
      deadline.unref?.();

      const cleanup = () => clearTimeout(deadline);
      const done = (status: number) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(status);
      };
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(
          error instanceof Error ? error : new Error('WEBHOOK_REQUEST_FAILED'),
        );
      };

      req = request(
        {
          protocol: 'https:',
          hostname: target.url.hostname,
          port: 443,
          path: `${target.url.pathname}${target.url.search}`,
          method: 'POST',
          agent: this.agent,
          servername: target.url.hostname,
          maxHeaderSize: 16 * 1024,
          headers: {
            ...input.headers,
            'content-type': 'application/json',
            'content-length': String(body.length),
            'user-agent': 'Restaurant-OS-Webhooks/1.0',
          },
          lookup: (_hostname, _options, callback) =>
            callback(null, target.address, target.family),
        },
        (incoming) => {
          response = incoming;
          consumeWebhookResponse(
            incoming,
            deadlineAt,
            this.config.get<number>('WEBHOOK_MAX_RESPONSE_BYTES', 64 * 1024),
          ).then(done, fail);
        },
      );
      req.maxHeadersCount = 100;
      req.once('error', fail);
      req.end(body);
    });
  }
}

export async function consumeWebhookResponse(
  response: IncomingMessage,
  deadlineAt: number,
  maximumBytes: number,
): Promise<number> {
  const contentLength = Number(response.headers['content-length'] ?? 0);
  if (Number.isFinite(contentLength) && contentLength > maximumBytes) {
    const error = new Error('WEBHOOK_RESPONSE_TOO_LARGE');
    response.destroy();
    throw error;
  }
  return new Promise<number>((resolve, reject) => {
    let bytes = 0;
    let settled = false;
    const timer = setTimeout(
      () => fail(new Error('WEBHOOK_TIMEOUT')),
      Math.max(1, deadlineAt - Date.now()),
    );
    timer.unref?.();
    const cleanup = () => {
      clearTimeout(timer);
      response.off('data', onData);
      response.off('end', onEnd);
      response.off('aborted', onAborted);
      response.off('error', fail);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      const candidate =
        error instanceof Error ? error : new Error('WEBHOOK_RESPONSE_ABORTED');
      response.destroy();
      reject(candidate);
    };
    const onData = (chunk: Buffer | string) => {
      bytes += Buffer.byteLength(chunk);
      if (bytes > maximumBytes) fail(new Error('WEBHOOK_RESPONSE_TOO_LARGE'));
    };
    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(response.statusCode ?? 0);
    };
    const onAborted = () => fail(new Error('WEBHOOK_RESPONSE_ABORTED'));
    response.on('data', onData);
    response.once('end', onEnd);
    response.once('aborted', onAborted);
    response.once('error', fail);
  });
}

export class WebhookFairScheduler {
  private readonly global: Semaphore;
  private readonly tenants = new Map<
    string,
    { semaphore: Semaphore; refs: number }
  >();

  constructor(
    globalConcurrency: number,
    private readonly tenantConcurrency: number,
  ) {
    this.global = new Semaphore(globalConcurrency);
  }

  async run<T>(tenantId: string, deadlineAt: number, task: () => Promise<T>) {
    const entry = this.tenants.get(tenantId) ?? {
      semaphore: new Semaphore(this.tenantConcurrency),
      refs: 0,
    };
    entry.refs += 1;
    this.tenants.set(tenantId, entry);
    let releaseTenant: (() => void) | null = null;
    let releaseGlobal: (() => void) | null = null;
    try {
      releaseTenant = await entry.semaphore.acquire(deadlineAt);
      releaseGlobal = await this.global.acquire(deadlineAt);
      return await task();
    } finally {
      releaseGlobal?.();
      releaseTenant?.();
      entry.refs -= 1;
      if (entry.refs === 0) this.tenants.delete(tenantId);
    }
  }
}

class Semaphore {
  private active = 0;
  private readonly waiters: Array<{
    resolve: (release: () => void) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];

  constructor(private readonly limit: number) {}

  acquire(deadlineAt: number): Promise<() => void> {
    if (this.active < this.limit) {
      this.active += 1;
      return Promise.resolve(this.releaseHandle());
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve,
        reject,
        timer: setTimeout(
          () => {
            const index = this.waiters.indexOf(waiter);
            if (index >= 0) this.waiters.splice(index, 1);
            reject(new Error('WEBHOOK_TIMEOUT'));
          },
          Math.max(1, deadlineAt - Date.now()),
        ),
      };
      waiter.timer.unref?.();
      this.waiters.push(waiter);
    });
  }

  private releaseHandle(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) {
        clearTimeout(next.timer);
        next.resolve(this.releaseHandle());
      } else {
        this.active -= 1;
      }
    };
  }
}

function beforeDeadline<T>(
  promise: Promise<T>,
  deadlineAt: number,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('WEBHOOK_TIMEOUT')),
      Math.max(1, deadlineAt - Date.now()),
    );
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(
          error instanceof Error ? error : new Error('WEBHOOK_REQUEST_FAILED'),
        );
      },
    );
  });
}
