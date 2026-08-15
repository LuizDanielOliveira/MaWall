import { ConflictException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Prisma, SignupAttemptStatus } from '@prisma/client';
import { commercialOperationFingerprint } from '../commercial/commercial-idempotency';
import type { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import type { MailService } from '../mail/mail.service';
import type { TenantsService } from '../tenants/tenants.service';
import { SelfSignupGuard } from './self-signup.guard';
import {
  SELF_SIGNUP_ACTOR,
  SIGNUP_PROVISION_ATTEMPTS,
  SIGNUP_RETRY_EXHAUSTED,
  SelfSignupService,
  type SelfSignupInput,
} from './self-signup.service';

/**
 * ONB-SELF-001 — contratos do funil publico (unidade; corridas reais estao em
 * self-signup.integration.spec.ts):
 *  - kill switch: desligado responde 404 indistinguivel de rota inexistente;
 *  - isca: sucesso indistinguivel sem persistir NADA (aqui o service e chamado
 *    direto; a prova de que o valor ATRAVESSA o ValidationPipe global esta em
 *    self-signup.controller.spec.ts);
 *  - handoff: provisiona pelos valores canonicos e NUNCA duplica logica;
 *  - idempotencia: chave reutilizada com payload divergente e 409; desfecho
 *    REJECTED replayado devolve o mesmo recibo sem tocar o provisionamento;
 *  - enumeracao: e-mail ja em uso responde o MESMO recibo de sucesso;
 *  - e-mail: o desfecho do MailService (inclusive SKIPPED_DISABLED do modo
 *    noop/desligado) fica registrado no journal do signup.
 */

type SignupAttemptUpdateArgs = {
  data: {
    status: SignupAttemptStatus;
    journal: Array<{ step: string; details?: Record<string, unknown> }>;
  };
};

function uniqueViolation(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('unique', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

function baseInput(): SelfSignupInput {
  return {
    clientRequestId: 'client-key-12345678',
    restaurantName: 'Cantina da Prova',
    ownerName: 'Dona Fundadora',
    email: 'Dona@Exemplo.Invalid',
    website: '',
  };
}

type PrismaMock = {
  signupAttempt: {
    create: jest.Mock;
    findUnique: jest.Mock;
    update: jest.Mock;
  };
  branch: {
    findFirst: jest.Mock;
  };
};

function buildService(overrides?: {
  provision?: jest.Mock;
  mailSend?: jest.Mock;
}) {
  const prisma: PrismaMock = {
    signupAttempt: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue(undefined),
    },
    branch: {
      // MONEY-01: a regionalizacao do convite vem da primeira filial do
      // tenant provisionado, nunca de um default do processo.
      findFirst: jest.fn().mockResolvedValue({
        locale: 'pt-BR',
        timezone: 'America/Sao_Paulo',
      }),
    },
  };
  const provision =
    overrides?.provision ??
    jest.fn().mockResolvedValue({
      id: 'tenant-1',
      name: 'Cantina da Prova',
      slug: 'cantina-da-prova',
      ownerEmail: 'dona@exemplo.invalid',
      onboardingRunId: 'self-signup-run',
      replayed: false,
      activation: {
        expiresAt: new Date('2026-08-08T12:00:00.000Z'),
        actionUrl: 'http://localhost:5173/conta/ativar?token=segredo',
      },
    });
  const mailSend =
    overrides?.mailSend ??
    jest.fn().mockResolvedValue({
      status: 'SKIPPED_DISABLED',
      attemptId: 'mail-attempt-1',
      idempotencyKey: 'k'.repeat(64),
      providerMessageId: null,
    });
  const service = new SelfSignupService(
    prisma as unknown as PrismaService,
    { provision } as unknown as TenantsService,
    { send: mailSend } as unknown as MailService,
    new TenantContextService(),
  );
  return { service, prisma, provision, mailSend };
}

function createdRow(over?: Partial<Record<string, unknown>>) {
  return {
    id: 'attempt-1',
    clientRequestId: 'client-key-12345678',
    operationFingerprint: 'f'.repeat(64),
    status: SignupAttemptStatus.RECEIVED,
    email: 'dona@exemplo.invalid',
    restaurantName: 'Cantina da Prova',
    ownerName: 'Dona Fundadora',
    onboardingRunId: 'self-signup-run',
    journal: [],
    provisionedAt: null,
    ...over,
  };
}

describe('SelfSignupGuard — kill switch default-off', () => {
  function guardWith(
    canonical?: string,
    legacy: string | undefined = canonical,
  ) {
    const config = {
      get: jest.fn((key: string, fallback?: unknown) => {
        if (key === 'SELF_SERVICE_ONBOARDING') return canonical ?? fallback;
        if (key === 'SELF_SIGNUP_ENABLED') return legacy ?? fallback;
        return fallback;
      }),
    } as unknown as ConfigService;
    return new SelfSignupGuard(config);
  }

  it('desligado (default) responde 404 — indistinguivel de rota inexistente', () => {
    expect(() => guardWith(undefined).canActivate()).toThrow(NotFoundException);
    expect(() => guardWith('false').canActivate()).toThrow(NotFoundException);
    expect(() => guardWith(undefined, 'true').canActivate()).toThrow(
      NotFoundException,
    );
  });

  it('so libera com os gates canonico e legado explicitamente ligados', () => {
    expect(guardWith('true').canActivate()).toBe(true);
  });
});

describe('SelfSignupService — funil publico', () => {
  it('isca preenchida: sucesso indistinguivel e NADA persistido', async () => {
    const { service, prisma, provision } = buildService();

    const outcome = await service.signup(
      { ...baseInput(), website: 'http://spam.tld' },
      '203.0.113.9',
    );

    expect(outcome.status).toBe('RECEIVED');
    expect(outcome.clientRequestId).toBe('client-key-12345678');
    expect(prisma.signupAttempt.create).not.toHaveBeenCalled();
    expect(prisma.signupAttempt.update).not.toHaveBeenCalled();
    expect(provision).not.toHaveBeenCalled();
  });

  it('signup novo: reserva a chave, faz handoff pelo run da linha e registra o desfecho do e-mail', async () => {
    const { service, prisma, provision, mailSend } = buildService();
    prisma.signupAttempt.create.mockResolvedValue(createdRow());

    const outcome = await service.signup(baseInput(), '203.0.113.9');

    expect(outcome).toMatchObject({
      status: 'RECEIVED',
      clientRequestId: 'client-key-12345678',
    });
    // O e-mail e normalizado ANTES da reserva: a linha e canonica.
    const createCalls = prisma.signupAttempt.create.mock.calls as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0][0].data).toMatchObject({
      clientRequestId: 'client-key-12345678',
      email: 'dona@exemplo.invalid',
    });
    expect(String(createCalls[0][0].data.onboardingRunId)).toMatch(
      /^self-signup-/,
    );
    // Handoff SEM logica duplicada: o run e o da linha, o ator e o sintetico.
    expect(provision).toHaveBeenCalledWith(
      {
        name: 'Cantina da Prova',
        ownerName: 'Dona Fundadora',
        ownerEmail: 'dona@exemplo.invalid',
        onboardingRunId: 'self-signup-run',
      },
      SELF_SIGNUP_ACTOR,
    );
    // Verificacao de e-mail = convite de titular via MailService (MAIL-001).
    const mailCalls = mailSend.mock.calls as Array<[Record<string, unknown>]>;
    expect(mailCalls).toHaveLength(1);
    expect(mailCalls[0][0]).toMatchObject({
      template: 'owner-invite',
      tenantId: 'tenant-1',
      recipient: 'dona@exemplo.invalid',
    });
    expect(String(mailCalls[0][0].referenceId)).toContain(
      'self-signup:client-key-12345678:',
    );
    // Journal do signup registra o desfecho do envio — inclusive o
    // SKIPPED_DISABLED do default noop/desligado — e vira PROVISIONED.
    const updateCalls = prisma.signupAttempt.update.mock.calls as Array<
      [SignupAttemptUpdateArgs]
    >;
    const update = updateCalls[0][0];
    expect(update.data.status).toBe(SignupAttemptStatus.PROVISIONED);
    const mailEntry = update.data.journal.find(
      (entry) => entry.step === 'verification_mail.recorded',
    );
    expect(mailEntry?.details).toMatchObject({ outcome: 'SKIPPED_DISABLED' });
    // O actionUrl (segredo de uso unico) NUNCA entra no journal do signup.
    expect(JSON.stringify(update.data.journal)).not.toContain('token=segredo');
  });

  it('mesma chave com payload divergente e 409, sem handoff', async () => {
    const { service, prisma, provision } = buildService();
    prisma.signupAttempt.create.mockRejectedValue(uniqueViolation());
    prisma.signupAttempt.findUnique.mockResolvedValue(
      createdRow({ operationFingerprint: 'a'.repeat(64) }),
    );

    const attempt = service.signup(
      { ...baseInput(), restaurantName: 'Outro Nome' },
      '203.0.113.9',
    );
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    const error = await attempt.catch((caught: ConflictException) => caught);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'SIGNUP_IDEMPOTENCY_KEY_REUSED',
    });
    expect(provision).not.toHaveBeenCalled();
  });

  it('replay de desfecho REJECTED devolve o mesmo recibo sem tocar o provisionamento', async () => {
    const { service, prisma, provision } = buildService();
    prisma.signupAttempt.create.mockRejectedValue(uniqueViolation());
    const input = baseInput();
    prisma.signupAttempt.findUnique.mockResolvedValue(
      createdRow({
        status: SignupAttemptStatus.REJECTED,
        operationFingerprint: freshFingerprint(input),
      }),
    );

    const outcome = await service.signup(input, '203.0.113.9');

    expect(outcome.status).toBe('RECEIVED');
    expect(provision).not.toHaveBeenCalled();
    expect(prisma.signupAttempt.update).not.toHaveBeenCalled();
  });

  it('e-mail ja em uso: REJECTED no journal, recibo publico IDENTICO ao de sucesso', async () => {
    const provisionMock = jest.fn().mockRejectedValue(
      new ConflictException({
        code: 'PROVISION_OWNER_EMAIL_TAKEN',
        message: 'Ja existe um usuario com esse e-mail.',
      }),
    );
    const { service, prisma } = buildService({ provision: provisionMock });
    prisma.signupAttempt.create.mockResolvedValue(createdRow());

    const rejected = await service.signup(baseInput(), '203.0.113.9');

    // Mesmo shape do caminho feliz: nada aqui confirma a um estranho que o
    // e-mail digitado ja possui conta.
    expect(rejected).toMatchObject({
      status: 'RECEIVED',
      clientRequestId: 'client-key-12345678',
    });
    const updateCalls = prisma.signupAttempt.update.mock.calls as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0][0].data).toMatchObject({
      status: SignupAttemptStatus.REJECTED,
      rejectionReason: 'PROVISION_OWNER_EMAIL_TAKEN',
    });
  });

  /**
   * O CENARIO DA CORRIDA DE SLUG — dois restaurantes com o mesmo nome
   * cadastrando quase ao mesmo tempo.
   *
   * Ate a onda anterior o conflito transitorio virava recibo de sucesso e a
   * linha ficava RECEIVED para SEMPRE: nada reprocessava (o resume so acontece
   * se o proprio cliente repostar com a mesma chave, o que uma pessoa real
   * nunca faz), nao havia job de reconciliacao, e o journal nao registrava nem
   * que a tentativa existiu. O candidato esperava um e-mail que nunca saia.
   */
  it('corrida de slug: a segunda tentativa resolve, e o journal registra a primeira', async () => {
    const provisionMock = jest
      .fn()
      .mockRejectedValueOnce(
        new ConflictException({
          code: 'PROVISION_CONCURRENT_RETRY',
          message: 'Provisionamento concorrente detectado; tente novamente.',
        }),
      )
      .mockResolvedValueOnce({
        id: 'tenant-1',
        name: 'Cantina da Prova',
        slug: 'cantina-da-prova-9f2a',
        ownerEmail: 'dona@exemplo.invalid',
        onboardingRunId: 'self-signup-run',
        replayed: false,
        activation: {
          expiresAt: new Date('2026-08-08T12:00:00.000Z'),
          actionUrl: 'http://localhost:5173/conta/ativar?token=segredo',
        },
      });
    const { service, prisma } = buildService({ provision: provisionMock });
    prisma.signupAttempt.create.mockResolvedValue(createdRow());
    prisma.signupAttempt.findUnique.mockResolvedValue({ journal: [] });

    const outcome = await service.signup(baseInput(), '203.0.113.9');

    expect(outcome.status).toBe('RECEIVED');
    expect(provisionMock).toHaveBeenCalledTimes(2);
    const updates = prisma.signupAttempt.update.mock.calls as Array<
      [{ data: Record<string, unknown> }]
    >;
    // Duas escritas: o journal da retentativa e o desfecho PROVISIONED.
    const journalDaRetentativa = updates[0][0].data.journal as Array<{
      step: string;
      details?: { attempt?: number };
    }>;
    expect(journalDaRetentativa.at(-1)).toMatchObject({
      step: 'provision.retry',
      details: { attempt: 1 },
    });
    expect(updates.at(-1)?.[0].data).toMatchObject({
      status: SignupAttemptStatus.PROVISIONED,
    });
  });

  it('conflito transitorio que nao resolve vira desfecho TERMINAL, nunca linha muda', async () => {
    const provisionMock = jest.fn().mockRejectedValue(
      new ConflictException({
        code: 'PROVISION_CONCURRENT_RETRY',
        message: 'Provisionamento concorrente detectado; tente novamente.',
      }),
    );
    const { service, prisma } = buildService({ provision: provisionMock });
    prisma.signupAttempt.create.mockResolvedValue(createdRow());
    prisma.signupAttempt.findUnique.mockResolvedValue({ journal: [] });

    const outcome = await service.signup(baseInput(), '203.0.113.9');

    // O recibo publico continua identico (contrato antienumeracao intacto)...
    expect(outcome.status).toBe('RECEIVED');
    // ...mas a linha NAO fica presa em RECEIVED sem ninguem para reprocessa-la.
    expect(provisionMock).toHaveBeenCalledTimes(SIGNUP_PROVISION_ATTEMPTS);
    const updates = prisma.signupAttempt.update.mock.calls as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(updates.at(-1)?.[0].data).toMatchObject({
      status: SignupAttemptStatus.REJECTED,
      rejectionReason: SIGNUP_RETRY_EXHAUSTED,
      // O CHECK `SignupAttempt_status_shape_check` exige provisionedAt NULL
      // para REJECTED: o desfecho terminal cabe no schema atual, sem migracao.
      provisionedAt: null,
    });
  });

  /**
   * O DEFAULT DA CLASSIFICACAO PRECISA SER FAIL-CLOSED.
   *
   * O codigo antigo tratava como transitorio TODO 409 que nao fosse um dos dois
   * codigos conhecidos — inclusive um 409 novo que ninguem previu. O resultado
   * era o pior desfecho possivel: recibo de sucesso e linha presa em RECEIVED.
   */
  it('409 desconhecido nao vira "vou tentar depois": e terminal e o motivo fica no journal', async () => {
    const provisionMock = jest
      .fn()
      .mockRejectedValue(new ConflictException('conflito que ninguem previu'));
    const { service, prisma } = buildService({ provision: provisionMock });
    prisma.signupAttempt.create.mockResolvedValue(createdRow());

    const outcome = await service.signup(baseInput(), '203.0.113.9');

    expect(outcome.status).toBe('RECEIVED');
    expect(provisionMock).toHaveBeenCalledTimes(1);
    const updates = prisma.signupAttempt.update.mock.calls as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(updates.at(-1)?.[0].data).toMatchObject({
      status: SignupAttemptStatus.REJECTED,
      rejectionReason: 'PROVISION_CONFLICT_UNCLASSIFIED',
    });
  });

  /**
   * Journal falho e best-effort; o erro ORIGINAL e a verdade. Se a escrita do
   * journal substituisse a causa, o diagnostico apontaria para o lugar errado.
   */
  it('falha crua propaga a causa REAL, mesmo quando o journal tambem estoura', async () => {
    const causaReal = new Error('connection terminated unexpectedly');
    const provisionMock = jest.fn().mockRejectedValue(causaReal);
    const { service, prisma } = buildService({ provision: provisionMock });
    prisma.signupAttempt.create.mockResolvedValue(createdRow());
    prisma.signupAttempt.findUnique.mockRejectedValue(
      new Error('o banco tambem esta fora'),
    );

    await expect(service.signup(baseInput(), '203.0.113.9')).rejects.toBe(
      causaReal,
    );
  });
});

/**
 * Recalcula o fingerprint exatamente como o servico faz, para que o teste de
 * replay REJECTED passe pela checagem de payload sem acoplar o hash literal.
 */
function freshFingerprint(input: SelfSignupInput): string {
  return commercialOperationFingerprint({
    operation: 'self-signup',
    clientRequestId: input.clientRequestId.trim(),
    email: input.email.trim().toLowerCase(),
    restaurantName: input.restaurantName.trim(),
    ownerName: input.ownerName.trim(),
  });
}
