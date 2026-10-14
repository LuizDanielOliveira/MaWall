import { UnauthorizedException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { AuthService } from './auth.service';
import {
  mustChangePassword,
  PROVISIONAL_CREDENTIAL_TTL_HOURS,
  provisionalCredentialVerdict,
} from './provisional-credential';

/**
 * O RELOGIO DA CREDENCIAL QUE A PLATAFORMA CONHECE.
 *
 * Uma senha que o operador conhece e que nunca vence e uma senha compartilhada
 * para sempre. A rotacao nao pode depender de a tela pedir com jeitinho: ela e
 * a VALIDADE da propria credencial, e quem a aplica e a porta do login.
 */
describe('validade da credencial provisoria', () => {
  it('vale dentro da janela', () => {
    expect(provisionalCredentialVerdict(new Date())).toBe('USABLE');
  });

  it('vence depois da janela', () => {
    const nascida = new Date(
      Date.now() - (PROVISIONAL_CREDENTIAL_TTL_HOURS + 1) * 3_600_000,
    );
    expect(provisionalCredentialVerdict(nascida)).toBe('EXPIRED');
  });

  it('ausente e ausente — e nao "usavel por omissao"', () => {
    expect(provisionalCredentialVerdict(null)).toBe('ABSENT');
    expect(provisionalCredentialVerdict(undefined)).toBe('ABSENT');
  });

  it('a troca pendente e DERIVADA, e some sozinha quando o titular assume', () => {
    expect(
      mustChangePassword({
        passwordConfiguredAt: null,
        provisionalPasswordAt: new Date(),
      }),
    ).toBe(true);
    // O titular escolheu a dele: nao ha mais nada pendente, mesmo que a marca
    // antiga tivesse sobrado por qualquer caminho.
    expect(
      mustChangePassword({
        passwordConfiguredAt: new Date(),
        provisionalPasswordAt: new Date(),
      }),
    ).toBe(false);
    expect(
      mustChangePassword({
        passwordConfiguredAt: null,
        provisionalPasswordAt: null,
      }),
    ).toBe(false);
  });
});

/**
 * A PORTA DO LOGIN, e os dois significados do mesmo nulo.
 *
 * `AuthService.login` recusava TODA identidade com `passwordConfiguredAt` nulo
 * porque, ate aqui, nulo so podia significar "convidado, sem credencial". Estas
 * provas existem para que a abertura da porta NAO afrouxe o primeiro caso: uma
 * identidade meramente convidada continua sem entrar, hoje e depois.
 */
describe('login com credencial entregue pela plataforma', () => {
  const SENHA = 'trombone-azul-cavalo-9';
  const EMAIL = 'dono@restaurante.com.br';

  /** O contrato que a tela le para levar a pessoa direto a troca. */
  function pendingChange(result: { user?: unknown }): unknown {
    const user = result.user;
    return typeof user === 'object' && user !== null
      ? (user as Record<string, unknown>).mustChangePassword
      : undefined;
  }

  function setup(user: Record<string, unknown> | null) {
    const usersService = {
      findByEmail: jest.fn().mockResolvedValue(user),
      findAuthUserById: jest.fn().mockResolvedValue({
        id: 'u1',
        tenantId: 't1',
        branchId: 'b1',
        email: EMAIL,
        name: 'Dono',
        authVersion: 1,
        status: 'ACTIVE',
        operationalView: 'FULL',
        roles: [],
        permissions: [],
      }),
    };
    const jwtService = { signAsync: jest.fn().mockResolvedValue('token') };
    const configService = {
      get: jest.fn((_key: string, fallback?: unknown) => fallback),
      getOrThrow: jest.fn().mockReturnValue('segredo'),
    };
    /** O motivo que a trilha guardou — sem `expect.objectContaining` (any). */
    const reasons: Array<string | undefined> = [];
    const auditLogService = {
      create: jest.fn((row: { metadata?: { reason?: string } }) => {
        reasons.push(row.metadata?.reason);
        return Promise.resolve(undefined);
      }),
    };
    const auditedReasons = () => reasons;
    const prisma = {
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ authVersion: 1, status: 'ACTIVE' }]),
      $transaction: jest.fn(
        (operation: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
          operation(prisma),
      ),
      user: { update: jest.fn().mockResolvedValue(undefined) },
      refreshToken: { create: jest.fn().mockResolvedValue(undefined) },
    };
    const mfaService = {
      createLoginChallenge: jest.fn().mockResolvedValue(null),
    };
    const tenantContext = {
      bindAuthenticatedTenant: jest.fn(),
      runWithSystemScope: (_scope: unknown, run: () => unknown) => run(),
    };

    const service = new AuthService(
      usersService as never,
      jwtService as never,
      configService as never,
      auditLogService as never,
      prisma as never,
      mfaService as never,
      tenantContext as never,
    );
    return { service, auditedReasons };
  }

  async function identity(overrides: Record<string, unknown>) {
    return {
      id: 'u1',
      tenantId: 't1',
      branchId: 'b1',
      email: EMAIL,
      name: 'Dono',
      status: 'ACTIVE',
      authVersion: 1,
      failedLoginAttempts: 0,
      loginLockedUntil: null,
      passwordHash: await argon2.hash(SENHA),
      passwordConfiguredAt: null,
      provisionalPasswordAt: null,
      roles: [],
      ...overrides,
    };
  }

  it('CONTINUA recusando a identidade apenas convidada', async () => {
    const { service, auditedReasons } = setup(await identity({}));

    await expect(service.login(EMAIL, SENHA)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(auditedReasons()).toContain('activation_pending');
  });

  it('aceita a credencial provisoria dentro da janela, marcando a troca pendente', async () => {
    const { service } = setup(
      await identity({ provisionalPasswordAt: new Date() }),
    );

    const result = await service.login(EMAIL, SENHA);
    expect(result.mfaRequired).toBe(false);
    expect(pendingChange(result)).toBe(true);
  });

  it('RECUSA a credencial provisoria VENCIDA, com a mesma resposta do caminho errado', async () => {
    const { service, auditedReasons } = setup(
      await identity({
        provisionalPasswordAt: new Date(
          Date.now() - (PROVISIONAL_CREDENTIAL_TTL_HOURS + 1) * 3_600_000,
        ),
      }),
    );

    await expect(service.login(EMAIL, SENHA)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    // A distincao entre "convidado" e "vencida" existe SO na trilha, que
    // apenas quem esta autenticado le. Na resposta HTTP as duas sao iguais.
    expect(auditedReasons()).toContain('provisional_credential_expired');
  });

  it('senha errada sobre credencial provisoria continua sendo senha errada', async () => {
    const { service } = setup(
      await identity({ provisionalPasswordAt: new Date() }),
    );

    await expect(service.login(EMAIL, 'outra-coisa')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('quem ja escolheu a propria senha entra sem nada pendente', async () => {
    const { service } = setup(
      await identity({ passwordConfiguredAt: new Date('2026-08-01') }),
    );

    const result = await service.login(EMAIL, SENHA);
    expect(result.mfaRequired).toBe(false);
    expect(pendingChange(result)).toBe(false);
  });
});
