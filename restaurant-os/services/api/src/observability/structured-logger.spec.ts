import { RequestContextService } from './request-context.service';
import { SafeStructuredLogger } from './structured-logger';

describe('SafeStructuredLogger', () => {
  const releaseSha = 'a'.repeat(40);
  const pseudonymKey = 'k'.repeat(32);

  function harness() {
    const lines: string[] = [];
    const logger = new SafeStructuredLogger({
      environment: {
        APP_GIT_SHA: releaseSha,
        LOG_PSEUDONYM_KEY: pseudonymKey,
      },
      now: () => new Date('2026-08-12T12:00:00.000Z'),
      write: (line) => lines.push(line),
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
});
