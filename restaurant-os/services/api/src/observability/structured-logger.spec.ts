import { RequestContextService } from './request-context.service';
import {
  SafeStructuredLogger,
  type SpanCorrelation,
} from './structured-logger';

describe('SafeStructuredLogger', () => {
  const releaseSha = 'a'.repeat(40);
  const pseudonymKey = 'k'.repeat(32);

  function harness(activeSpan?: () => SpanCorrelation | undefined) {
    const lines: string[] = [];
    const logger = new SafeStructuredLogger({
      environment: {
        APP_GIT_SHA: releaseSha,
        LOG_PSEUDONYM_KEY: pseudonymKey,
      },
      now: () => new Date('2026-08-12T12:00:00.000Z'),
      write: (line) => lines.push(line),
      ...(activeSpan ? { activeSpan } : {}),
    });
    return { logger, lines };
  }

  it('writes JSON with release identity and no free-form content', () => {
    const { logger, lines } = harness();
    logger.log('cliente maria@example.com telefone +55 11 99999-0000');

    const result = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(result).toEqual(
      expect.objectContaining({
        timestamp: '2026-08-12T12:00:00.000Z',
        level: 'info',
        releaseSha,
        event: 'application.message',
      }),
    );
    expect(lines[0]).not.toContain('maria@example.com');
    expect(lines[0]).not.toContain('99999-0000');
  });

  it('pseudonymizes tenant identifiers and redacts payload-like fields', () => {
    const { logger, lines } = harness();
    logger.warn(
      JSON.stringify({
        event: 'order.failed',
        tenantId: 'tenant-secret',
        branchId: 'branch-secret',
        phone: '+5511999990000',
        prompt: 'conteudo de conversa',
        statusCode: 503,
      }),
    );

    const result = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(result.event).toBe('order.failed');
    expect(result.statusCode).toBe(503);
    expect(result.tenantRef).toMatch(/^[0-9a-f]{24}$/);
    expect(result.branchRef).toMatch(/^[0-9a-f]{24}$/);
    expect(result.phoneRedacted).toBe(true);
    expect(result.promptRedacted).toBe(true);
    expect(lines[0]).not.toContain('tenant-secret');
    expect(lines[0]).not.toContain('conteudo de conversa');
  });

  it('turns errors into safe descriptors without stack or message', () => {
    const { logger, lines } = harness();
    logger.error(new Error('DATABASE_URL=postgres://secret@host/db'));

    expect(lines[0]).toContain('errorFingerprint');
    expect(lines[0]).not.toContain('postgres://');
    expect(lines[0]).not.toContain('DATABASE_URL');
  });

  it('carries request and trace correlation without request payload', () => {
    const { logger, lines } = harness();
    const context = new RequestContextService();

    context.run(
      {
        requestId: 'req-01HSAFE',
        traceId: 'a'.repeat(32),
        spanId: 'b'.repeat(16),
        traceFlags: '01',
        traceparent: `00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`,
      },
      () => logger.log({ event: 'request.completed', statusCode: 204 }),
    );

    expect(JSON.parse(lines[0] ?? '{}')).toEqual(
      expect.objectContaining({
        requestId: 'req-01HSAFE',
        traceId: 'a'.repeat(32),
        event: 'request.completed',
        statusCode: 204,
      }),
    );
  });

  /*
   * CACE-09. Fora do caminho HTTP nao existe interceptor, entao o
   * AsyncLocalStorage esta vazio e o log do worker saia sem NADA que o ligue a
   * requisicao de origem. O span de execucao ja existia (`background.<job>`) e
   * o logger simplesmente nao olhava para ele.
   */
  it('cai para o span ativo quando nao ha escopo de requisicao', () => {
    const traceId = 'c'.repeat(32);
    const spanId = 'd'.repeat(16);
    const { logger, lines } = harness(() => ({ traceId, spanId }));

    logger.log({ event: 'job.failed', job: 'outbox.relay' });

    expect(JSON.parse(lines[0] ?? '{}')).toEqual(
      expect.objectContaining({ event: 'job.failed', traceId, spanId }),
    );
  });

  it('ignora span com contexto invalido em vez de publicar trace zerado', () => {
    // Sem SDK OTel o span ativo e nao-gravante e o contexto e todo zero.
    // Publicar isso casaria TODOS os logs de todos os processos num rastro
    // unico e inexistente — ausencia e mais honesta que um id falso.
    const { logger, lines } = harness(() => ({
      traceId: '0'.repeat(32),
      spanId: '0'.repeat(16),
    }));

    logger.log({ event: 'job.failed', job: 'outbox.relay' });

    const record = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(record.event).toBe('job.failed');
    expect(record.traceId).toBeUndefined();
    expect(record.spanId).toBeUndefined();
  });

  it('prefere o escopo de requisicao ao span quando os dois existem', () => {
    // O escopo carrega TAMBEM o `requestId`, que e o unico id que o operador
    // tem em maos (cabecalho `x-request-id` da resposta).
    const { logger, lines } = harness(() => ({
      traceId: 'c'.repeat(32),
      spanId: 'd'.repeat(16),
    }));
    const context = new RequestContextService();

    context.run(
      {
        requestId: 'req-01HSAFE',
        traceId: 'a'.repeat(32),
        spanId: 'b'.repeat(16),
        traceFlags: '01',
        traceparent: `00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`,
      },
      () => logger.log({ event: 'request.completed' }),
    );

    expect(JSON.parse(lines[0] ?? '{}')).toEqual(
      expect.objectContaining({
        requestId: 'req-01HSAFE',
        traceId: 'a'.repeat(32),
      }),
    );
  });
});
