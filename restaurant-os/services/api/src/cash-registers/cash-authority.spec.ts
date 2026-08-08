import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { ExecutionContext } from '@nestjs/common';
import { CashMovementType } from '@prisma/client';
import type { AuthUser, JwtPayload } from '../auth/auth.types';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import {
  CASH_PERMISSIONS,
  requiredPermissionForCashMovement,
} from './cash-authority';
import { CashMovementAuthorityGuard } from './cash-movement-authority.guard';
import { CashRegistersController } from './cash-registers.controller';

/**
 * SEPARAR SANGRAR DE FECHAR (P0-06, item 10).
 *
 * O vermelho que originou este arquivo: com `cash_register.manage` sozinha,
 * quem confere a gaveta lançava `WITHDRAWAL` e `ADJUSTMENT` sem nenhuma chave
 * extra — sangria e conferência no mesmo par de mãos. As três primeiras
 * `describe` provam o modelo novo; a última prova que ele está LIGADO no
 * controller real, lendo os metadados que o Nest usa em produção (se alguém
 * tirar o guard ou devolver `manage` para a rota de movimento, cai aqui).
 */

const MANAGE_ONLY: readonly string[] = [
  CASH_PERMISSIONS.view,
  CASH_PERMISSIONS.manage,
];
const WITHDRAW_ONLY: readonly string[] = [
  CASH_PERMISSIONS.view,
  CASH_PERMISSIONS.withdraw,
];
const ADJUST_ONLY: readonly string[] = [
  CASH_PERMISSIONS.view,
  CASH_PERMISSIONS.adjust,
];

describe('cash-authority — mapa de tipo de movimento para permissão', () => {
  it('sangria e saída exigem cash_register.withdraw; ajuste exige cash_register.adjust', () => {
    expect(requiredPermissionForCashMovement(CashMovementType.WITHDRAWAL)).toBe(
      CASH_PERMISSIONS.withdraw,
    );
    // `OUT` é o mesmo fato físico da sangria (dinheiro sai da gaveta); se
    // ficasse em `manage`, revogar `withdraw` não tiraria poder nenhum.
    expect(requiredPermissionForCashMovement(CashMovementType.OUT)).toBe(
      CASH_PERMISSIONS.withdraw,
    );
    expect(requiredPermissionForCashMovement(CashMovementType.ADJUSTMENT)).toBe(
      CASH_PERMISSIONS.adjust,
    );
  });

  it('entrada continua em cash_register.manage', () => {
    expect(requiredPermissionForCashMovement(CashMovementType.IN)).toBe(
      CASH_PERMISSIONS.manage,
    );
  });

  it('tipo que só o serviço escreve, ou tipo inventado, não tem chave alguma', () => {
    for (const type of [
      CashMovementType.OPENING,
      CashMovementType.CLOSING,
      'SANGRIA',
      '',
      null,
      undefined,
      42,
      { type: 'WITHDRAWAL' },
    ]) {
      expect(requiredPermissionForCashMovement(type)).toBeNull();
    }
  });
});

describe('CashMovementAuthorityGuard — a recusa por tipo', () => {
  const guard = new CashMovementAuthorityGuard();

  it('recusa a SANGRIA de quem só tem cash_register.manage', () => {
    expect(() =>
      guard.canActivate(
        contextWith(MANAGE_ONLY, { type: CashMovementType.WITHDRAWAL }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('recusa o AJUSTE de quem só tem cash_register.manage', () => {
    expect(() =>
      guard.canActivate(
        contextWith(MANAGE_ONLY, { type: CashMovementType.ADJUSTMENT }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('recusa a SAÍDA de quem só tem cash_register.manage', () => {
    // Sem esta linha a separação seria teatro: trocar o rótulo de WITHDRAWAL
    // para OUT tirava o mesmo dinheiro da mesma gaveta.
    expect(() =>
      guard.canActivate(
        contextWith(MANAGE_ONLY, { type: CashMovementType.OUT }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('recusa o AJUSTE de quem tem a chave de sangria (e vice-versa)', () => {
    expect(() =>
      guard.canActivate(
        contextWith(WITHDRAW_ONLY, { type: CashMovementType.ADJUSTMENT }),
      ),
    ).toThrow(ForbiddenException);
    expect(() =>
      guard.canActivate(
        contextWith(ADJUST_ONLY, { type: CashMovementType.WITHDRAWAL }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('autoriza cada chave no seu próprio tipo', () => {
    expect(
      guard.canActivate(
        contextWith(WITHDRAW_ONLY, { type: CashMovementType.WITHDRAWAL }),
      ),
    ).toBe(true);
    expect(
      guard.canActivate(
        contextWith(WITHDRAW_ONLY, { type: CashMovementType.OUT }),
      ),
    ).toBe(true);
    expect(
      guard.canActivate(
        contextWith(ADJUST_ONLY, { type: CashMovementType.ADJUSTMENT }),
      ),
    ).toBe(true);
    expect(
      guard.canActivate(
        contextWith(MANAGE_ONLY, { type: CashMovementType.IN }),
      ),
    ).toBe(true);
  });

  it('não deixa o corpo escapar da decisão: sem tipo, sem passe', () => {
    const todoPoder = [
      CASH_PERMISSIONS.view,
      CASH_PERMISSIONS.manage,
      CASH_PERMISSIONS.withdraw,
      CASH_PERMISSIONS.adjust,
    ];
    for (const body of [
      {},
      { type: 'WITHDRAWAL ' },
      { type: ['WITHDRAWAL'] },
    ]) {
      expect(() => guard.canActivate(contextWith(todoPoder, body))).toThrow(
        ForbiddenException,
      );
    }
  });

  it('fora da cadeia de guards (sem authUser) é 401, nunca passe livre', () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ body: { type: CashMovementType.WITHDRAWAL } }),
      }),
    } as unknown as ExecutionContext;
    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });
});

describe('CashRegistersController — a fiação real da autoridade', () => {
  it('a rota de movimento delega ao CashMovementAuthorityGuard', () => {
    const guards = handlerGuards('createMovement');
    expect(guards).toContain(CashMovementAuthorityGuard);
  });

  it('a rota de movimento NÃO decide dinheiro por permissão estática', () => {
    // A base é só `view`; a chave de dinheiro sai do tipo, no guard acima.
    // Se alguém devolver `manage` aqui achando que "endureceu", quebra a
    // separação: `manage` volta a autorizar sangria.
    expect(handlerPermissions('createMovement')).toEqual([
      CASH_PERMISSIONS.view,
    ]);
  });

  it('a retirada da carteira da filial exige a chave de sangria', () => {
    expect(handlerPermissions('withdrawWallet')).toEqual([
      CASH_PERMISSIONS.withdraw,
    ]);
  });

  it('abrir, fechar, reabrir e conferir continuam em cash_register.manage', () => {
    for (const handler of [
      'open',
      'close',
      'reopen',
      'linkPayments',
      'markReviewedOutside',
      'ignorePayments',
      'holdInWallet',
      'settleWallet',
    ]) {
      expect(handlerPermissions(handler)).toEqual([CASH_PERMISSIONS.manage]);
    }
  });

  it('nenhuma rota de leitura ganhou poder de escrita', () => {
    for (const handler of [
      'findCurrent',
      'findAll',
      'findPendingBills',
      'findUnlinkedPayments',
      'wallet',
      'getSummary',
      'findOne',
    ]) {
      expect(handlerPermissions(handler)).toEqual([CASH_PERMISSIONS.view]);
    }
  });
});

function handlerOf(name: string): (...args: never[]) => unknown {
  const handler: unknown = Reflect.get(CashRegistersController.prototype, name);
  if (typeof handler !== 'function') {
    throw new Error(`Handler inexistente em CashRegistersController: ${name}`);
  }
  return handler as (...args: never[]) => unknown;
}

function handlerPermissions(name: string): string[] {
  return (
    (Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handlerOf(name)) as
      | string[]
      | undefined) ?? []
  );
}

function handlerGuards(name: string): unknown[] {
  return (
    (Reflect.getMetadata(GUARDS_METADATA, handlerOf(name)) as
      | unknown[]
      | undefined) ?? []
  );
}

function contextWith(
  permissions: readonly string[],
  body: unknown,
): ExecutionContext {
  const authUser: AuthUser = {
    id: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'operador@mawall.invalid',
    name: 'Operador',
    authVersion: 1,
    operationalView: 'FULL',
    roles: ['cashier'],
    permissions: [...permissions],
  };
  const user: JwtPayload = {
    sub: authUser.id,
    tenantId: authUser.tenantId,
    branchId: authUser.branchId,
    email: authUser.email,
    authVersion: 1,
  };
  return {
    getHandler: () => handlerOf('createMovement'),
    getClass: () => CashRegistersController,
    switchToHttp: () => ({ getRequest: () => ({ user, authUser, body }) }),
  } as unknown as ExecutionContext;
}
