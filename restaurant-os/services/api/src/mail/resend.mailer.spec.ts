import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type {
  EmailDeliveryStatus,
  EmailSuppressionReason,
} from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { FakeMailerAdapter } from './fake.mailer';
import { MailProviderCredentialsService } from './mail-provider.factory';
import { MailSuppressionService } from './mail-suppression.service';
import {
  MailAuthError,
  MailConfigurationError,
  MailMalformedResponseError,
  MailProviderUnavailableError,
  MailRateLimitedError,
  MailRejectedError,
  MailTimeoutError,
  MailTransportError,
} from './mail-transport.errors';
import { MAIL_SEND_TIMEOUT_MS, MailService } from './mail.service';
import type { MailerPort, OutboundMail } from './mailer.port';
import {
  buildResendPayload,
  mapResendFailure,
  RESEND_DEFAULT_TIMEOUT_MS,
  RESEND_ENDPOINT,
  RESEND_MAX_TIMEOUT_MS,
  RESEND_SHARED_SENDER,
  ResendMailerAdapter,
  type MailHttpFetch,
  type MailHttpRequest,
  type MailHttpResponse,
} from './resend.mailer';

/**
 * MAIL-001 — provas do provedor REAL (Resend) como adapter externo.
 *
 * Nenhum teste aqui toca a rede: o `fetch` global e substituido por uma
 * armadilha que EXPLODE se for chamado, e o adapter so fala com o fake
 * injetado. O que esta em prova e o contrato do que sai (forma da requisicao,
 * cabecalho de idempotencia, remetente), o mapa de falha do que volta
 * (401/403/422/429/5xx, timeout, corpo malformado) e a garantia de que
 * nenhuma dessas falhas deixa o journal mentir "enviado" nem carrega chave ou
 * endereco de destinatario.
 */

const API_KEY = 'RESEND_API_KEY_PLACEHOLDER_VALUE';
const MASTER_KEY = 'a'.repeat(64);
const TENANT_A = 'tenant-a';
const RECIPIENT = 'dona@exemplo.dev';

// ─── Fake de fetch: registra cada chamada, roteiriza cada resposta ──────────

interface RecordedCall {
  url: string;
  request: MailHttpRequest;
}

type ScriptedResponse =
  | {
      kind: 'response';
      status: number;
      body: string;
      headers?: Record<string, string>;
    }
  | { kind: 'network'; error: Error }
  | { kind: 'never' };

class FetchRecorder {
  readonly calls: RecordedCall[] = [];
  private script: ScriptedResponse[] = [];
  private fallback: ScriptedResponse = {
    kind: 'response',
    status: 200,
    body: JSON.stringify({ id: 'resend-message-id' }),
  };

  readonly fetch: MailHttpFetch = (url, request) => {
    this.calls.push({ url, request: { ...request } });
    const next = this.script.shift() ?? this.fallback;
    if (next.kind === 'never') {
      return new Promise<MailHttpResponse>(() => undefined);
    }
    if (next.kind === 'network') return Promise.reject(next.error);
    return Promise.resolve({
      status: next.status,
      headers: next.headers,
      text: () => Promise.resolve(next.body),
    });
  };

  reply(status: number, body: string, headers?: Record<string, string>) {
    this.script.push({ kind: 'response', status, body, headers });
    return this;
  }

  failWithNetworkError(error: Error) {
    this.script.push({ kind: 'network', error });
    return this;
  }

  hang() {
    this.script.push({ kind: 'never' });
    return this;
  }
}

// ─── Stub do fetch GLOBAL: o transporte que roda em producao ───────────────

/**
 * Forma minima do segundo argumento de `fetch` que o adapter monta. Declarada
 * aqui (em vez de usar RequestInit) para que o teste falhe se o adapter parar
 * de mandar um destes campos, sem depender das libs de DOM.
 */
interface GlobalFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

interface GlobalFetchCall {
  url: string;
  init: GlobalFetchInit;
}

/**
 * Troca o `fetch` GLOBAL por um stub com forma de Response.
 *
 * Este e o unico transporte que roda em producao: `mail.module.ts` NAO fornece
 * o token MAIL_HTTP_FETCH e a injecao e @Optional, entao o adapter cai sempre
 * no `transport()` de fallback. O `http` injetado nos outros testes e atalho
 * de teste; sem este stub, o codigo que traduz Response -> MailHttpResponse
 * (status, minusculizacao de header, corpo, signal) nunca seria executado.
 *
 * O `afterEach` recoloca a armadilha de rede.
 */
function stubGlobalFetch(response: {
  status: number;
  body: string;
  headers?: Record<string, string>;
  hang?: boolean;
}): GlobalFetchCall[] {
  const calls: GlobalFetchCall[] = [];
  const stub = (url: string, init: GlobalFetchInit) => {
    calls.push({ url, init });
    if (response.hang) return new Promise<never>(() => undefined);
    return Promise.resolve({
      status: response.status,
      headers: {
        forEach(visit: (value: string, key: string) => void) {
          for (const [key, value] of Object.entries(response.headers ?? {})) {
            visit(value, key);
          }
        },
      },
      text: () => Promise.resolve(response.body),
    });
  };
  globalThis.fetch = stub as unknown as typeof fetch;
  return calls;
}

// ─── Journal em memoria com a semantica do Postgres que o servico usa ───────

interface AttemptRow {
  id: string;
  tenantId: string;
  template: string;
  templateVersion: number;
  recipient: string;
  referenceId: string;
  idempotencyKey: string;
  status: EmailDeliveryStatus;
  claimEpoch: number;
  provider: string;
  providerMessageId: string | null;
  subject: string | null;
  error: string | null;
  sentAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface SuppressionRow {
  id: string;
  email: string;
  reason: EmailSuppressionReason;
  source: string;
  notes: string | null;
}

class InMemoryJournal {
  readonly attempts: AttemptRow[] = [];
  readonly suppressions: SuppressionRow[] = [];

  asPrisma(): PrismaService {
    const attempts = this.attempts;
    const suppressions = this.suppressions;
    const database = {
      emailDeliveryAttempt: {
        create(args: { data: Omit<AttemptRow, DerivedColumns> }) {
          const duplicate = attempts.some(
            (row) => row.idempotencyKey === args.data.idempotencyKey,
          );
          if (duplicate) {
            return Promise.reject(
              Object.assign(new Error('Unique constraint failed'), {
                code: 'P2002',
              }),
            );
          }
          const now = new Date();
          const row: AttemptRow = {
            id: randomUUID(),
            ...args.data,
            claimEpoch: 0,
            providerMessageId: null,
            subject: null,
            error: null,
            sentAt: null,
            createdAt: now,
            updatedAt: now,
          };
          attempts.push(row);
          return Promise.resolve({ id: row.id });
        },
        findFirst(args: {
          where: { tenantId: string; idempotencyKey: string };
        }) {
          const row = attempts.find(
            (candidate) =>
              candidate.tenantId === args.where.tenantId &&
              candidate.idempotencyKey === args.where.idempotencyKey,
          );
          return Promise.resolve(row ? { ...row } : null);
        },
        updateMany(args: {
          where: {
            tenantId: string;
            id: string;
            status?: EmailDeliveryStatus;
            claimEpoch?: number;
          };
          data: Partial<AttemptRow>;
        }) {
          let count = 0;
          for (const row of attempts) {
            if (row.tenantId !== args.where.tenantId) continue;
            if (row.id !== args.where.id) continue;
            if (
              args.where.status !== undefined &&
              row.status !== args.where.status
            ) {
              continue;
            }
            if (
              args.where.claimEpoch !== undefined &&
              row.claimEpoch !== args.where.claimEpoch
            ) {
              continue;
            }
            Object.assign(row, args.data);
            row.updatedAt = new Date(row.updatedAt.getTime() + 1);
            count += 1;
          }
          return Promise.resolve({ count });
        },
      },
      emailSuppression: {
        findUnique(args: { where: { email: string } }) {
          const row = suppressions.find(
            (candidate) => candidate.email === args.where.email,
          );
          return Promise.resolve(row ? { id: row.id } : null);
        },
      },
    };
    return database as unknown as PrismaService;
  }
}

type DerivedColumns =
  | 'id'
  | 'claimEpoch'
  | 'providerMessageId'
  | 'subject'
  | 'error'
  | 'sentAt'
  | 'createdAt'
  | 'updatedAt';

// ─── Montagem ──────────────────────────────────────────────────────────────

function configStub(values: Record<string, string | number>): ConfigService {
  const stub = {
    get(key: string, fallback?: unknown) {
      return values[key] ?? fallback;
    },
  };
  return stub as unknown as ConfigService;
}

function vault(): SecretResolverService {
  return new SecretResolverService(
    configStub({
      SECRETS_MASTER_KEY: MASTER_KEY,
      SECRETS_MASTER_KEY_VERSION: 1,
    }),
  );
}

function credentials(options?: { withSecret?: boolean }) {
  const secrets = vault();
  const values: Record<string, string> = {};
  if (options?.withSecret !== false) {
    values.MAIL_PROVIDER_SECRET_REF = secrets.seal(API_KEY);
  }
  return new MailProviderCredentialsService(configStub(values), secrets);
}

/**
 * O default de MAIL_FROM_ADDRESS aqui e DIFERENTE do `from` de `outboundMail`
 * de proposito: com a env configurada quem manda e o `message.from` (que o
 * MailService ja resolveu), e so com dois literais distintos a assercao
 * distingue "usou a mensagem" de "usou a env".
 */
const ENV_SENDER = 'remetente-da-env@exemplo.dev';

function buildAdapter(options?: {
  http?: MailHttpFetch;
  config?: Record<string, string | number>;
  withSecret?: boolean;
}) {
  return new ResendMailerAdapter(
    configStub(options?.config ?? { MAIL_FROM_ADDRESS: ENV_SENDER }),
    credentials({ withSecret: options?.withSecret }),
    options?.http,
  );
}

function outboundMail(overrides?: Partial<OutboundMail>): OutboundMail {
  return {
    to: RECIPIENT,
    from: 'plataforma@exemplo.dev',
    subject: 'Seu convite',
    text: 'texto',
    html: '<p>texto</p>',
    idempotencyKey: 'f'.repeat(64),
    signal: new AbortController().signal,
    ...overrides,
  };
}

function buildService(options: {
  mailer: MailerPort;
  journal?: InMemoryJournal;
  enabled?: boolean;
}) {
  const journal = options.journal ?? new InMemoryJournal();
  const prisma = journal.asPrisma();
  const config = configStub({
    MAIL_ENABLED: options.enabled === false ? 'false' : 'true',
    MAIL_FROM_ADDRESS: 'plataforma@exemplo.dev',
  });
  const service = new MailService(
    prisma,
    config,
    options.mailer,
    new MailSuppressionService(prisma),
  );
  return { service, journal };
}

function inviteInput(referenceId = 'token-1') {
  return {
    template: 'owner-invite' as const,
    tenantId: TENANT_A,
    recipient: RECIPIENT,
    referenceId,
    regionalization: { locale: 'pt-BR', timeZone: 'America/Sao_Paulo' },
    data: {
      tenantName: 'Cantina da Alice',
      recipientName: 'Alice Prado',
      actionUrl: 'http://localhost:5173/auth/set-password#token=tok-secreto',
      expiresAt: new Date('2026-08-08T15:00:00Z'),
    },
  };
}

/**
 * Armadilha de rede: qualquer teste que esqueca de injetar o fake cai aqui em
 * vez de sair para a internet com uma credencial de placeholder.
 */
const realFetch = globalThis.fetch;
const networkTrap = (() => {
  throw new Error('REDE_PROIBIDA_NESTA_SUITE');
}) as unknown as typeof fetch;
beforeAll(() => {
  globalThis.fetch = networkTrap;
});
// Quem usa `stubGlobalFetch` (caminho de producao) devolve a armadilha ao
// terminar: nenhum teste seguinte herda um fetch que responde.
afterEach(() => {
  globalThis.fetch = networkTrap;
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

describe('ResendMailerAdapter (MAIL-001)', () => {
  it('CONTRACT: monta POST no endpoint do Resend com Bearer, Idempotency-Key do journal e corpo do contrato', async () => {
    const http = new FetchRecorder();
    const adapter = buildAdapter({ http: http.fetch });

    const receipt = await adapter.send(
      outboundMail({ fromName: 'Restaurant OS' }),
    );

    expect(http.calls).toHaveLength(1);
    const [call] = http.calls;
    expect(call.url).toBe(RESEND_ENDPOINT);
    expect(RESEND_ENDPOINT).toBe('https://api.resend.com/emails');
    expect(call.request.method).toBe('POST');
    expect(call.request.headers.Authorization).toBe(`Bearer ${API_KEY}`);
    expect(call.request.headers['Content-Type']).toBe('application/json');
    expect(call.request.headers['Idempotency-Key']).toBe('f'.repeat(64));

    const body: unknown = JSON.parse(call.request.body);
    expect(body).toEqual({
      // Com MAIL_FROM_ADDRESS configurada quem vale e o `message.from`
      // resolvido pelo MailService, NAO o valor lido da env pelo adapter
      // (ENV_SENDER) — dois literais distintos justamente para separar os dois.
      from: 'Restaurant OS <plataforma@exemplo.dev>',
      to: [RECIPIENT],
      subject: 'Seu convite',
      html: '<p>texto</p>',
      text: 'texto',
    });
    expect(call.request.body).not.toContain(ENV_SENDER);
    expect(receipt).toEqual({
      provider: 'resend',
      providerMessageId: 'resend-message-id',
    });
  });

  it('CONTRACT: sem cliente injetado o adapter usa o fetch do runtime — o transporte que roda em producao', async () => {
    // Os demais testes injetam MailHttpFetch, um token que o mail.module.ts
    // nao fornece: em producao a injecao @Optional fica vazia e SEMPRE roda o
    // fallback `transport()`. Este teste e o unico que atravessa esse codigo.
    const calls = stubGlobalFetch({
      status: 429,
      body: '{"name":"rate_limit_exceeded"}',
      // Nome de cabecalho HTTP e case-INSENSITIVE: o servidor pode devolver
      // qualquer caixa. Esta (nem a canonica nem a minuscula) so vira
      // retryAfterMs se o transporte normalizar a chave.
      headers: { 'RETRY-AFTER': '7' },
    });

    const error = await buildAdapter({})
      .send(outboundMail({ fromName: 'Restaurant OS' }))
      .catch((e: unknown) => e);

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call.url).toBe(RESEND_ENDPOINT);
    expect(call.init.method).toBe('POST');
    expect(call.init.headers?.Authorization).toBe(`Bearer ${API_KEY}`);
    expect(call.init.headers?.['Content-Type']).toBe('application/json');
    expect(call.init.headers?.['Idempotency-Key']).toBe('f'.repeat(64));
    expect(JSON.parse(String(call.init.body))).toEqual({
      from: 'Restaurant OS <plataforma@exemplo.dev>',
      to: [RECIPIENT],
      subject: 'Seu convite',
      html: '<p>texto</p>',
      text: 'texto',
    });
    // O corpo vai UMA vez serializado: um JSON.stringify a mais entregaria
    // uma string com aspas escapadas e o provedor recusaria tudo.
    expect(typeof call.init.body).toBe('string');
    // O signal repassado e o do adapter (deadline + aborto do orquestrador),
    // ainda vivo enquanto o request esta em voo.
    expect(call.init.signal).toBeInstanceOf(AbortSignal);
    expect(call.init.signal?.aborted).toBe(false);

    // Volta traduzida: o status vira classe tipada e o `Retry-After` em caixa
    // mista so vira retryAfterMs porque este caminho minusculiza os headers.
    expect(error).toBeInstanceOf(MailRateLimitedError);
    expect((error as MailRateLimitedError).retryAfterMs).toBe(7_000);
  });

  it('FAULT_INJECTION: no caminho de producao o timeout aborta o signal que foi para o fetch do runtime', async () => {
    const calls = stubGlobalFetch({ status: 200, body: '{}', hang: true });
    const adapter = buildAdapter({
      config: {
        MAIL_FROM_ADDRESS: ENV_SENDER,
        MAIL_RESEND_TIMEOUT_MS: 1_000,
      },
    });

    jest.useFakeTimers();
    try {
      const pending = adapter.send(outboundMail()).catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(1_001);
      const error = await pending;

      expect(error).toBeInstanceOf(MailTimeoutError);
      // O abort atravessa o adapter e chega ao cliente HTTP do runtime: e ele
      // que corta o socket, e sem isso o request seguiria vivo depois que o
      // MailService ja tivesse desistido.
      expect(calls[0].init.signal?.aborted).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('CONTRACT: sem MAIL_FROM_ADDRESS usa o remetente compartilhado do Resend, e ele e configuravel', async () => {
    const semDominio = new FetchRecorder();
    await buildAdapter({ http: semDominio.fetch, config: {} }).send(
      outboundMail(),
    );
    expect(
      (JSON.parse(semDominio.calls[0].request.body) as { from: string }).from,
    ).toBe(RESEND_SHARED_SENDER);
    expect(RESEND_SHARED_SENDER).toBe('onboarding@resend.dev');

    const configurado = new FetchRecorder();
    await buildAdapter({
      http: configurado.fetch,
      config: { MAIL_RESEND_FROM_FALLBACK: 'avisos@outro-dominio.dev' },
    }).send(outboundMail());
    expect(
      (JSON.parse(configurado.calls[0].request.body) as { from: string }).from,
    ).toBe('avisos@outro-dominio.dev');
  });

  it('CONTRACT: mapeia 401/403/422/429/5xx para classes tipadas com retryabilidade explicita', () => {
    const naoAutorizado = mapResendFailure(
      401,
      '{"name":"restricted_api_key"}',
    );
    expect(naoAutorizado).toBeInstanceOf(MailAuthError);
    expect(naoAutorizado.code).toBe('MAIL_PROVIDER_UNAUTHORIZED');
    expect(naoAutorizado.retryable).toBe(false);

    const proibido = mapResendFailure(403, '{"name":"forbidden"}');
    expect(proibido).toBeInstanceOf(MailAuthError);
    expect(proibido.code).toBe('MAIL_PROVIDER_FORBIDDEN');
    expect(proibido.retryable).toBe(false);

    const recusado = mapResendFailure(422, '{"name":"validation_error"}');
    expect(recusado).toBeInstanceOf(MailRejectedError);
    expect(recusado.kind).toBe('PERMANENT');
    expect(recusado.status).toBe(422);

    const limitado = mapResendFailure(429, '{"name":"rate_limit_exceeded"}', {
      'retry-after': '2',
    });
    expect(limitado).toBeInstanceOf(MailRateLimitedError);
    expect(limitado.retryable).toBe(true);
    expect((limitado as MailRateLimitedError).retryAfterMs).toBe(2_000);

    for (const status of [500, 502, 503]) {
      const indisponivel = mapResendFailure(status, '{"name":"internal"}');
      expect(indisponivel).toBeInstanceOf(MailProviderUnavailableError);
      expect(indisponivel.kind).toBe('RETRYABLE');
      expect(indisponivel.status).toBe(status);
    }
  });

  it('CONTRACT: nenhum erro tipado carrega a chave, o destinatario nem o corpo cru do provedor', async () => {
    const hostileBody = JSON.stringify({
      name: 'validation_error',
      // Corpo hostil: o provedor devolve eco do que mandamos. Nada disto pode
      // sobreviver para dentro da mensagem de erro.
      message: `chave ${API_KEY} destinatario ${RECIPIENT}`,
      to: [RECIPIENT],
    });
    const http = new FetchRecorder().reply(422, hostileBody);
    const adapter = buildAdapter({ http: http.fetch });

    const error = await adapter.send(outboundMail()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MailRejectedError);
    const message = (error as MailTransportError).message;
    expect(message).toContain('validation_error');
    expect(message).not.toContain(API_KEY);
    expect(message).not.toContain(RECIPIENT);
    expect(message).not.toContain('chave ');

    // Nome de erro fora do formato curto vira 'unknown' em vez de virar canal
    // de vazamento por texto livre.
    const vazando = mapResendFailure(
      422,
      JSON.stringify({ name: `${API_KEY} ${RECIPIENT}` }),
    );
    expect(vazando.message).toContain('unknown');
    expect(vazando.message).not.toContain(API_KEY);
  });

  it('CONTRACT: o teto EFETIVO do request e limitado a 30s e cai no default quando a env nao e numero', async () => {
    // A relacao entre as constantes nao basta: quem produz o teto em runtime e
    // `timeoutMs()`. Sem o clamp, uma env de 120s deixaria o request do
    // provedor vivo depois que o MailService (60s) ja desistiu — e um retry ja
    // teria reivindicado a linha do journal.
    expect(RESEND_MAX_TIMEOUT_MS).toBeLessThan(MAIL_SEND_TIMEOUT_MS);

    jest.useFakeTimers();
    try {
      for (const caso of [
        { env: 120_000, efetivo: RESEND_MAX_TIMEOUT_MS },
        { env: 'nao-e-numero', efetivo: RESEND_DEFAULT_TIMEOUT_MS },
      ]) {
        const http = new FetchRecorder().hang();
        const adapter = buildAdapter({
          http: http.fetch,
          config: {
            MAIL_FROM_ADDRESS: ENV_SENDER,
            MAIL_RESEND_TIMEOUT_MS: caso.env,
          },
        });

        let desistiu = false;
        const pending = adapter.send(outboundMail()).catch((error: unknown) => {
          desistiu = true;
          return error;
        });

        await jest.advanceTimersByTimeAsync(caso.efetivo - 1);
        expect(desistiu).toBe(false);
        await jest.advanceTimersByTimeAsync(2);

        const error = await pending;
        expect(error).toBeInstanceOf(MailTimeoutError);
        expect((error as MailTransportError).message).toContain(
          `${caso.efetivo}ms`,
        );
        expect(caso.efetivo).toBeLessThan(MAIL_SEND_TIMEOUT_MS);
      }
    } finally {
      jest.useRealTimers();
    }
  });

  it('FAKE_ADAPTER: o fetch fake registra cada chamada e nenhuma rede real e tocada', async () => {
    const http = new FetchRecorder();
    const adapter = buildAdapter({ http: http.fetch });

    await adapter.send(outboundMail({ idempotencyKey: 'a'.repeat(64) }));
    await adapter.send(outboundMail({ idempotencyKey: 'b'.repeat(64) }));

    expect(
      http.calls.map((call) => call.request.headers['Idempotency-Key']),
    ).toEqual(['a'.repeat(64), 'b'.repeat(64)]);

    // A armadilha do beforeAll vive no fetch GLOBAL. Um adapter sem cliente
    // injetado cai nela — o que prova as duas metades de uma vez: o caminho
    // sem injecao (o de producao) realmente usa o fetch do runtime, e nenhuma
    // das duas chamadas acima passou por ele. A explosao da armadilha ainda
    // sai tipada e sanitizada, sem o texto original.
    const semInjecao = await buildAdapter({})
      .send(outboundMail())
      .catch((error: unknown) => error);
    expect(semInjecao).toBeInstanceOf(MailProviderUnavailableError);
    expect((semInjecao as MailTransportError).code).toBe(
      'MAIL_PROVIDER_NETWORK',
    );
    expect((semInjecao as MailTransportError).message).not.toContain(
      'REDE_PROIBIDA_NESTA_SUITE',
    );
    expect(http.calls).toHaveLength(2);
  });

  it('FAKE_ADAPTER: o servico so fala com a porta — fake e resend sao intercambiaveis', async () => {
    const fake = new FakeMailerAdapter();
    const comFake = buildService({ mailer: fake });
    const comFakeOutcome = await comFake.service.send(inviteInput());

    const http = new FetchRecorder();
    const comResend = buildService({
      mailer: buildAdapter({ http: http.fetch }),
    });
    const comResendOutcome = await comResend.service.send(inviteInput());

    // Mesmo desfecho, mesma forma: o orquestrador nao sabe qual transporte
    // esta embaixo. So o `provider` gravado no journal muda.
    expect(comFakeOutcome.status).toBe('SENT');
    expect(comResendOutcome.status).toBe('SENT');
    expect(comFake.journal.attempts[0].provider).toBe('fake');
    expect(comResend.journal.attempts[0].provider).toBe('resend');
    expect(comResend.journal.attempts[0].providerMessageId).toBe(
      'resend-message-id',
    );
    expect(fake.sentMessages).toHaveLength(1);
    expect(http.calls).toHaveLength(1);
  });

  it('FAULT_INJECTION: 5xx marca falha RETRYABLE no journal e nunca "enviado"', async () => {
    const http = new FetchRecorder().reply(503, '{"name":"internal_error"}');
    const { service, journal } = buildService({
      mailer: buildAdapter({ http: http.fetch }),
    });

    const outcome = await service.send(inviteInput());

    expect(outcome.status).toBe('FAILED');
    expect(journal.attempts).toHaveLength(1);
    expect(journal.attempts[0].status).toBe('FAILED');
    expect(journal.attempts[0].sentAt).toBeNull();
    expect(journal.attempts[0].providerMessageId).toBeNull();
    expect(journal.attempts[0].error).toContain('MAIL_PROVIDER_UNAVAILABLE');
    expect(journal.attempts[0].error).toContain('RETRYABLE');
  });

  it('FAULT_INJECTION: resposta 2xx malformada marca falha RETRYABLE, nunca "enviado"', async () => {
    const naoJson = new FetchRecorder().reply(200, '<html>gateway</html>');
    const primeiro = buildService({
      mailer: buildAdapter({ http: naoJson.fetch }),
    });
    const semId = new FetchRecorder().reply(200, '{"ok":true}');
    const segundo = buildService({
      mailer: buildAdapter({ http: semId.fetch }),
    });

    for (const caso of [primeiro, segundo]) {
      const outcome = await caso.service.send(inviteInput());
      expect(outcome.status).toBe('FAILED');
      expect(caso.journal.attempts[0].status).toBe('FAILED');
      expect(caso.journal.attempts[0].sentAt).toBeNull();
      expect(caso.journal.attempts[0].error).toContain(
        'MAIL_PROVIDER_MALFORMED_RESPONSE',
      );
      expect(caso.journal.attempts[0].error).toContain('RETRYABLE');
    }

    // Erro tipado tambem na fronteira do adapter, sem passar pelo servico.
    await expect(
      buildAdapter({
        http: new FetchRecorder().reply(200, 'nao-json').fetch,
      }).send(outboundMail()),
    ).rejects.toBeInstanceOf(MailMalformedResponseError);
  });

  it('FAULT_INJECTION: timeout do provedor marca falha RETRYABLE e aborta o request', async () => {
    const http = new FetchRecorder().hang();
    const adapter = buildAdapter({
      http: http.fetch,
      config: {
        MAIL_FROM_ADDRESS: 'plataforma@exemplo.dev',
        MAIL_RESEND_TIMEOUT_MS: 1_000,
      },
    });
    const { service, journal } = buildService({ mailer: adapter });

    jest.useFakeTimers();
    try {
      const pending = service.send(inviteInput());
      await jest.advanceTimersByTimeAsync(1_001);
      const outcome = await pending;

      expect(outcome.status).toBe('FAILED');
      expect(journal.attempts[0].status).toBe('FAILED');
      expect(journal.attempts[0].sentAt).toBeNull();
      expect(journal.attempts[0].error).toContain('MAIL_PROVIDER_TIMEOUT');
      expect(journal.attempts[0].error).toContain('RETRYABLE');
      // O request foi cancelado no fio: nada continua vivo depois que o
      // adapter desistiu.
      expect(http.calls[0].request.signal.aborted).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('FAULT_INJECTION: falha de rede vira erro tipado retryable sem detalhe de socket', async () => {
    const http = new FetchRecorder().failWithNetworkError(
      Object.assign(new Error(`ECONNREFUSED ${RECIPIENT}`), {
        name: 'TypeError',
      }),
    );
    const error = await buildAdapter({ http: http.fetch })
      .send(outboundMail())
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MailProviderUnavailableError);
    expect((error as MailTransportError).retryable).toBe(true);
    expect((error as MailTransportError).message).not.toContain(RECIPIENT);
    expect((error as MailTransportError).message).not.toContain('ECONNREFUSED');
  });

  it('FAULT_INJECTION: cliente HTTP que falha de forma SINCRONA vira erro tipado e nao deixa timer vivo', async () => {
    // Nem toda falha de transporte chega como promessa rejeitada: `fetch`
    // ausente no runtime ou cliente que explode ao montar o request lancam
    // sincronamente. Fora do try isso escaparia sem taxonomia e ainda deixaria
    // o timer do deadline segurando o processo.
    const explode: MailHttpFetch = () => {
      throw new Error(`cliente http quebrado falando com ${RECIPIENT}`);
    };

    jest.useFakeTimers();
    try {
      const error = await buildAdapter({ http: explode })
        .send(outboundMail())
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(MailProviderUnavailableError);
      expect((error as MailTransportError).code).toBe('MAIL_PROVIDER_NETWORK');
      expect((error as MailTransportError).retryable).toBe(true);
      expect((error as MailTransportError).message).not.toContain(RECIPIENT);
      expect((error as MailTransportError).message).not.toContain('quebrado');
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('FAULT_INJECTION: credencial recusada (401) grava PERMANENT no journal e o reenvio nao vira laco', async () => {
    // Chave errada ou revogada e a falha mais provavel em producao. O journal
    // precisa dizer "nao adianta repetir" — e nao pode dizer "enviado".
    const http = new FetchRecorder()
      .reply(401, '{"name":"restricted_api_key"}')
      .reply(401, '{"name":"restricted_api_key"}');
    const { service, journal } = buildService({
      mailer: buildAdapter({ http: http.fetch }),
    });

    const primeiro = await service.send(inviteInput());

    expect(primeiro.status).toBe('FAILED');
    expect(journal.attempts).toHaveLength(1);
    expect(journal.attempts[0].status).toBe('FAILED');
    expect(journal.attempts[0].sentAt).toBeNull();
    expect(journal.attempts[0].providerMessageId).toBeNull();
    expect(journal.attempts[0].error).toContain('MAIL_PROVIDER_UNAUTHORIZED');
    expect(journal.attempts[0].error).toContain('PERMANENT');
    expect(journal.attempts[0].error).not.toContain('RETRYABLE');
    expect(journal.attempts[0].error).not.toContain(API_KEY);

    // Reenvio com a mesma credencial recusada: a MESMA linha, a MESMA chave e
    // o mesmo desfecho — sem segunda linha e sem "enviado" no meio do caminho.
    const segundo = await service.send(inviteInput());
    expect(segundo.status).toBe('FAILED');
    expect(segundo.attemptId).toBe(primeiro.attemptId);
    expect(journal.attempts).toHaveLength(1);
    expect(journal.attempts[0].sentAt).toBeNull();
    expect(http.calls).toHaveLength(2);
    expect(
      new Set(http.calls.map((call) => call.request.headers['Idempotency-Key']))
        .size,
    ).toBe(1);
  });

  it('FAULT_INJECTION: 422 marca falha PERMANENT no journal', async () => {
    const http = new FetchRecorder().reply(422, '{"name":"validation_error"}');
    const { service, journal } = buildService({
      mailer: buildAdapter({ http: http.fetch }),
    });

    const outcome = await service.send(inviteInput());

    expect(outcome.status).toBe('FAILED');
    expect(journal.attempts[0].status).toBe('FAILED');
    expect(journal.attempts[0].sentAt).toBeNull();
    expect(journal.attempts[0].error).toContain('MAIL_MESSAGE_REJECTED');
    expect(journal.attempts[0].error).toContain('PERMANENT');
    expect(journal.attempts[0].error).not.toContain('RETRYABLE');
  });

  it('FAULT_INJECTION: sem credencial no cofre falha PERMANENT e nao chega a chamar o provedor', async () => {
    const http = new FetchRecorder();
    const adapter = buildAdapter({ http: http.fetch, withSecret: false });
    const { service, journal } = buildService({ mailer: adapter });

    const outcome = await service.send(inviteInput());

    expect(outcome.status).toBe('FAILED');
    expect(http.calls).toHaveLength(0);
    expect(journal.attempts[0].error).toContain('MAIL_PROVIDER_NOT_CONFIGURED');
    expect(journal.attempts[0].error).toContain('PERMANENT');
    await expect(adapter.send(outboundMail())).rejects.toBeInstanceOf(
      MailConfigurationError,
    );
  });

  it('FAULT_INJECTION: sinal ja abortado pelo orquestrador nao deixa o request sair', async () => {
    const http = new FetchRecorder();
    const controller = new AbortController();
    controller.abort();

    await expect(
      buildAdapter({ http: http.fetch }).send(
        outboundMail({ signal: controller.signal }),
      ),
    ).rejects.toBeInstanceOf(MailTimeoutError);
    expect(http.calls).toHaveLength(0);
  });

  it('REPLAY_IDEMPOTENCY: reenviar o mesmo journal 5x faz 1 chamada com a mesma Idempotency-Key', async () => {
    const http = new FetchRecorder();
    const { service, journal } = buildService({
      mailer: buildAdapter({ http: http.fetch }),
    });

    const outcomes: Awaited<ReturnType<MailService['send']>>[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      outcomes.push(await service.send(inviteInput()));
    }

    expect(http.calls).toHaveLength(1);
    expect(journal.attempts).toHaveLength(1);
    expect(outcomes[0].status).toBe('SENT');
    expect(outcomes.slice(1).map((outcome) => outcome.status)).toEqual([
      'DEDUPLICATED',
      'DEDUPLICATED',
      'DEDUPLICATED',
      'DEDUPLICATED',
    ]);
    // Todos apontam para a MESMA linha e para o MESMO id do provedor.
    for (const outcome of outcomes) {
      expect(outcome.attemptId).toBe(outcomes[0].attemptId);
      expect(outcome.idempotencyKey).toBe(outcomes[0].idempotencyKey);
      expect(outcome.providerMessageId).toBe('resend-message-id');
    }
    expect(http.calls[0].request.headers['Idempotency-Key']).toBe(
      outcomes[0].idempotencyKey,
    );
  });

  it('REPLAY_IDEMPOTENCY: retry apos falha reusa a MESMA linha e a MESMA Idempotency-Key', async () => {
    const http = new FetchRecorder().reply(503, '{"name":"internal_error"}');
    const { service, journal } = buildService({
      mailer: buildAdapter({ http: http.fetch }),
    });

    const falhou = await service.send(inviteInput());
    expect(falhou.status).toBe('FAILED');

    const reenviado = await service.send(inviteInput());
    expect(reenviado.status).toBe('SENT');
    expect(reenviado.attemptId).toBe(falhou.attemptId);
    expect(journal.attempts).toHaveLength(1);
    expect(journal.attempts[0].error).toBeNull();

    // Duas chamadas ao provedor, UMA chave: se o 503 tiver escondido um envio
    // bem-sucedido, o proprio Resend dedupe pela chave em vez de mandar dois.
    expect(http.calls).toHaveLength(2);
    const chaves = new Set(
      http.calls.map((call) => call.request.headers['Idempotency-Key']),
    );
    expect(chaves.size).toBe(1);
    expect([...chaves][0]).toBe(falhou.idempotencyKey);
  });

  it('REPLAY_IDEMPOTENCY: reenvio em estado terminal SENT e no-op, sem tocar o provedor', async () => {
    const http = new FetchRecorder();
    const journal = new InMemoryJournal();
    const primeiro = buildService({
      mailer: buildAdapter({ http: http.fetch }),
      journal,
    });
    await primeiro.service.send(inviteInput());
    expect(http.calls).toHaveLength(1);

    // Processo NOVO (outro servico, mesmo journal): estado terminal continua
    // terminal e ninguem manda um segundo e-mail fisico.
    const segundo = buildService({
      mailer: buildAdapter({ http: http.fetch }),
      journal,
    });
    const replay = await segundo.service.send(inviteInput());

    expect(replay.status).toBe('DEDUPLICATED');
    expect(http.calls).toHaveLength(1);
    expect(journal.attempts[0].status).toBe('SENT');
  });

  it('CONTRACT: buildResendPayload nao inventa campo nem manda mais de um destinatario', () => {
    const payload = buildResendPayload(outboundMail(), 'x@exemplo.dev');
    expect(Object.keys(payload).sort()).toEqual([
      'from',
      'html',
      'subject',
      'text',
      'to',
    ]);
    expect(payload.to).toEqual([RECIPIENT]);
  });
});
