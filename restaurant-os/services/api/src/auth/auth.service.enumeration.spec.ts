import * as argon2 from 'argon2';
import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';

/**
 * Enumeracao de usuarios no login (achados A9 e A10 da auditoria).
 *
 * Antes: o caminho de "conta existe mas nunca foi ativada" devolvia
 * 'Credenciais invalidas' (sem acento) enquanto os demais devolviam
 * 'Credenciais inválidas' — corpo distinguivel BYTE A BYTE. E os caminhos sem
 * senha real nao pagavam o custo do Argon2, criando um oraculo de TIMING de uma
 * ordem de magnitude (1ms vs 50-200ms).
 *
 * Estes testes travam as duas propriedades juntas, porque corrigir so a mensagem
 * deixaria o vazamento aberto pelo tempo de resposta.
 */
describe('AuthService login enumeration', () => {
  const ACTIVE_PASSWORD = 'senha-correta-do-usuario';

  function setup(overrides: { findByEmail: jest.Mock }) {
    const usersService = {
      findByEmail: overrides.findByEmail,
      findAuthUserById: jest.fn().mockResolvedValue(null),
    };
    const configService = {
      get: jest.fn((_key: string, fallback?: unknown) => fallback),
      getOrThrow: jest.fn().mockReturnValue('secret'),
    };
    const prisma = {
      user: { update: jest.fn().mockResolvedValue({ failedLoginAttempts: 1 }) },
      refreshToken: { create: jest.fn().mockResolvedValue(undefined) },
    };
    const service = new AuthService(
      usersService as never,
      { signAsync: jest.fn().mockResolvedValue('token') } as never,
      configService as never,
      { create: jest.fn().mockResolvedValue(undefined) } as never,
      prisma as never,
      { createLoginChallenge: jest.fn().mockResolvedValue(null) } as never,
    );
    return { service, usersService };
  }

  async function captureFailure(findByEmail: jest.Mock) {
    const { service } = setup({ findByEmail });
    const startedAt = process.hrtime.bigint();
    let message = '(nenhuma excecao)';
    try {
      await service.login(
        'alvo@example.invalid',
        'senha-tentada',
        false,
        '::1',
      );
    } catch (error) {
      expect(error).toBeInstanceOf(UnauthorizedException);
      message = (error as UnauthorizedException).message;
    }
    const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    return { message, elapsedMs };
  }

  let realHash: string;

  beforeAll(async () => {
    realHash = await argon2.hash(ACTIVE_PASSWORD);
  }, 30_000);

  it('devolve a MESMA mensagem para inexistente, ativacao pendente e senha errada', async () => {
    const inexistente = await captureFailure(jest.fn().mockResolvedValue(null));

    const ativacaoPendente = await captureFailure(
      jest.fn().mockResolvedValue({
        id: 'u1',
        tenantId: 't1',
        branchId: 'b1',
        email: 'alvo@example.invalid',
        status: 'ACTIVE',
        authVersion: 1,
        passwordConfiguredAt: null,
        passwordHash: realHash,
        failedLoginAttempts: 0,
        loginLockedUntil: null,
      }),
    );

    const senhaErrada = await captureFailure(
      jest.fn().mockResolvedValue({
        id: 'u1',
        tenantId: 't1',
        branchId: 'b1',
        email: 'alvo@example.invalid',
        status: 'ACTIVE',
        authVersion: 1,
        passwordConfiguredAt: new Date(),
        passwordHash: realHash,
        failedLoginAttempts: 0,
        loginLockedUntil: null,
      }),
    );

    expect(inexistente.message).toBe(senhaErrada.message);
    expect(ativacaoPendente.message).toBe(senhaErrada.message);
    // Igualdade byte a byte: o acento era o vazamento.
    expect(Buffer.from(ativacaoPendente.message)).toEqual(
      Buffer.from(senhaErrada.message),
    );
  }, 30_000);

  it('paga o custo do KDF quando o e-mail nao existe', async () => {
    // Sem o hash-isca, este caminho custaria uma query indexada (~1ms) contra os
    // ~50-200ms do Argon2id — diferenca mensuravel pela rede. O limiar e baixo
    // de proposito: o objetivo e provar que o KDF RODOU, nao cravar latencia.
    const inexistente = await captureFailure(jest.fn().mockResolvedValue(null));
    expect(inexistente.elapsedMs).toBeGreaterThan(5);
  }, 30_000);

  it('paga o custo do KDF quando a conta aguarda ativacao', async () => {
    const pendente = await captureFailure(
      jest.fn().mockResolvedValue({
        id: 'u1',
        tenantId: 't1',
        branchId: 'b1',
        email: 'alvo@example.invalid',
        status: 'ACTIVE',
        authVersion: 1,
        passwordConfiguredAt: null,
        passwordHash: realHash,
        failedLoginAttempts: 0,
        loginLockedUntil: null,
      }),
    );
    expect(pendente.elapsedMs).toBeGreaterThan(5);
  }, 30_000);
});
