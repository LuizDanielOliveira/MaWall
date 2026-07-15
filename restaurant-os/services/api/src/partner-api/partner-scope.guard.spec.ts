import { type ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PartnerScopeGuard } from './partner-scope.guard';

function context(scopes?: string[]) {
  const request = scopes
    ? {
        partner: {
          credentialId: 'credential',
          applicationId: 'application',
          tenantId: 'tenant',
          branchId: null,
          scopes,
        },
      }
    : {};
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => function handler() {},
    getClass: () => class Controller {},
  } as unknown as ExecutionContext;
}

describe('PartnerScopeGuard', () => {
  it('exige todos os scopes declarados', () => {
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValue(['orders:read', 'payments:read']),
    } as unknown as Reflector;
    const guard = new PartnerScopeGuard(reflector);
    try {
      guard.canActivate(context(['orders:read']));
      throw new Error('scope ausente foi aceito');
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      expect(error.getResponse()).toMatchObject({
        title: 'Escopo insuficiente',
      });
    }
    expect(guard.canActivate(context(['orders:read', 'payments:read']))).toBe(
      true,
    );
  });

  it('não aceita contexto sem principal autenticado', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['orders:read']),
    } as unknown as Reflector;
    expect(() =>
      new PartnerScopeGuard(reflector).canActivate(context()),
    ).toThrow('Credencial de aplicação ausente');
  });
});
