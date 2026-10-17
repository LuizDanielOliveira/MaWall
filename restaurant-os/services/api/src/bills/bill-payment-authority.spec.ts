import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { ExecutionContext } from '@nestjs/common';
import { PaymentMethod } from '@prisma/client';
import type { AuthUser, JwtPayload } from '../auth/auth.types';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import {
  FACTORY_WITHHELD_PERMISSIONS,
  PERMISSION_KEYS,
  seedRolePermissionKeys,
} from '../auth/rbac-catalog';
import {
  BILL_PAYMENT_PERMISSIONS,
  isCourtesyPayment,
  requiredPermissionForBillPayment,
} from './bill-payment-authority';
import { BillPaymentAuthorityGuard } from './bill-payment-authority.guard';
import { BillsController } from './bills.controller';

/**
 * PERDOAR DINHEIRO NAO PODE MORAR NA CHAVE DE RECEBER DINHEIRO.
 *
 * O vermelho que originou este arquivo: o cargo de fabrica Garcom nao tem
 * `bill.discount.apply` — nao consegue dar R$ 1,00 de desconto, e desconto alto
 * ainda exige step-up. Mas tinha `bill.payment.register`, e com ela registrava
 * um pagamento COURTESY de R$ 500,00 liquidando a conta inteira: sem step-up,
 * sem segunda chave, sem aprovacao.
 *
 * As tres primeiras `describe` provam o modelo novo; a ultima prova que ele
 * esta LIGADO no controller real, lendo os metadados que o Nest usa em
 * producao — se alguem tirar o guard ou mexer na permissao da rota, cai aqui.
 */

const RECEIVE_ONLY: readonly string[] = [
  'table.view',
  'order.item.add',
  BILL_PAYMENT_PERMISSIONS.register,
];
const COURTESY_ONLY: readonly string[] = [
  BILL_PAYMENT_PERMISSIONS.register,
  BILL_PAYMENT_PERMISSIONS.courtesy,
];

describe('bill-payment-authority — mapa de metodo para permissao', () => {
  it('COURTESY exige a chave de perdao; todo metodo que recebe fica na de registro', () => {
    expect(requiredPermissionForBillPayment(PaymentMethod.COURTESY)).toBe(
      BILL_PAYMENT_PERMISSIONS.courtesy,
    );
    for (const method of [
      PaymentMethod.CASH,
      PaymentMethod.PIX_EXTERNAL,
      PaymentMethod.DEBIT_MACHINE,
      PaymentMethod.CREDIT_MACHINE,
      PaymentMethod.VOUCHER,
      PaymentMethod.PENDING,
      PaymentMethod.CHANNEL_PREPAID,
      // A maquininha cobrada pelo sistema tambem recebe dinheiro, entao mora na
      // chave de receber. A parede que a torna inalcancavel hoje e de TRILHO
      // (`assertManualOnlinePaymentEnabled`), nao de permissao: escondida numa
      // chave, ela viraria uma linha que o dono liga sem saber o que abriu.
      PaymentMethod.CARD_TERMINAL_CREDIT,
      PaymentMethod.CARD_TERMINAL_DEBIT,
    ]) {
      expect(requiredPermissionForBillPayment(method)).toBe(
        BILL_PAYMENT_PERMISSIONS.register,
      );
    }
  });

  it('cobre TODO metodo do schema — chave nova nao pode nascer sem dono', () => {
    // Se um `PaymentMethod` entrar no schema sem decisao de autoridade, o
    // `Record` exaustivo ja quebra a compilacao; isto guarda o runtime tambem.
    for (const method of Object.values(PaymentMethod)) {
      expect(requiredPermissionForBillPayment(method)).not.toBeNull();
    }
  });

  it('metodo ausente, torto ou inventado nao tem chave alguma', () => {
    for (const method of [
      'CORTESIA',
      'COURTESY ',
      '',
      null,
      undefined,
      42,
      ['COURTESY'],
      { method: 'COURTESY' },
    ]) {
      expect(requiredPermissionForBillPayment(method)).toBeNull();
    }
  });

  it('reconhece a cortesia sem depender de frase traduzivel', () => {
    expect(isCourtesyPayment(PaymentMethod.COURTESY)).toBe(true);
    expect(isCourtesyPayment(PaymentMethod.CASH)).toBe(false);
    expect(isCourtesyPayment('Cortesia')).toBe(false);
  });
});

describe('BillPaymentAuthorityGuard — a recusa por metodo', () => {
  const guard = new BillPaymentAuthorityGuard();

  it('recusa a CORTESIA de quem so tem bill.payment.register', () => {
    // Receber dinheiro não autoriza conceder cortesia.
    expect(() =>
      guard.canActivate(
        contextWith(RECEIVE_ONLY, {
          method: PaymentMethod.COURTESY,
          amountCents: 50_000,
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('nao tira o recebimento normal de quem so recebe', () => {
    // A correcao nao pode parar o turno de ninguem: quem recebia cartao ontem
    // recebe cartao hoje.
    for (const method of [
      PaymentMethod.CASH,
      PaymentMethod.DEBIT_MACHINE,
      PaymentMethod.PIX_EXTERNAL,
    ]) {
      expect(
        guard.canActivate(
          contextWith(RECEIVE_ONLY, { method, amountCents: 8_700 }),
        ),
      ).toBe(true);
    }
  });

  it('aceita a cortesia de quem tem a chave de perdao', () => {
    expect(
      guard.canActivate(
        contextWith(COURTESY_ONLY, {
          method: PaymentMethod.COURTESY,
          amountCents: 50_000,
        }),
      ),
    ).toBe(true);
  });

  it('nao deixa o corpo escapar da decisao: sem metodo, sem passe', () => {
    const todoPoder = [
      BILL_PAYMENT_PERMISSIONS.register,
      BILL_PAYMENT_PERMISSIONS.courtesy,
    ];
    for (const body of [
      {},
      { method: 'COURTESY ' },
      { method: ['COURTESY'] },
      { method: 'cortesia' },
    ]) {
      expect(() => guard.canActivate(contextWith(todoPoder, body))).toThrow(
        ForbiddenException,
      );
    }
  });

  it('fora da cadeia de guards (sem authUser) e 401, nunca passe livre', () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ body: { method: PaymentMethod.COURTESY } }),
      }),
    } as unknown as ExecutionContext;
    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });
});

describe('catalogo — a chave existe e o garcom nao a recebe', () => {
  it('bill.courtesy.apply e uma chave REAL do catalogo', () => {
    // Havia uma chave FANTASMA "bill.courtesy" na tela de Cargos do front, que
    // nunca existiu no backend: alguem projetou esta autoridade e ela nunca foi
    // implementada.
    expect(PERMISSION_KEYS).toContain(BILL_PAYMENT_PERMISSIONS.courtesy);
  });

  it('o cargo Garcom de fabrica NAO nasce podendo perdoar', () => {
    const waiter = seedRolePermissionKeys('waiter');
    expect(waiter).not.toContain(BILL_PAYMENT_PERMISSIONS.register);
    expect(waiter).toContain('bill.request_payment');
    expect(waiter).not.toContain(BILL_PAYMENT_PERMISSIONS.courtesy);
  });

  it('quem decide desconto continua podendo cortesia', () => {
    // Separar as duas AQUI so criaria atrito sem proteger ninguem: o corte que
    // importa e o do garcom.
    for (const role of ['owner', 'manager', 'cashier']) {
      expect(seedRolePermissionKeys(role)).toContain(
        BILL_PAYMENT_PERMISSIONS.courtesy,
      );
    }
  });

  it('o clone da conta-modelo tambem retem a chave do garcom', () => {
    // Sem esta metade a retirada seria decorativa a partir do segundo tenant:
    // numa instalacao viva a conta-modelo e uma conta REAL, alcancada pela
    // migracao de compatibilidade.
    expect(FACTORY_WITHHELD_PERMISSIONS.waiter).toContain(
      BILL_PAYMENT_PERMISSIONS.courtesy,
    );
  });
});

describe('BillsController — a fiacao real da autoridade', () => {
  it('a rota de pagamento delega ao BillPaymentAuthorityGuard', () => {
    expect(handlerGuards('registerPayment')).toContain(
      BillPaymentAuthorityGuard,
    );
  });

  it('a base da rota continua sendo a chave de RECEBER', () => {
    // Trocar por `bill.courtesy.apply` tiraria do caixa o recebimento normal;
    // exigir as duas juntas pediria a chave de perdao para receber dinheiro.
    // A decisao por metodo e o guard acima.
    expect(handlerPermissions('registerPayment')).toEqual([
      BILL_PAYMENT_PERMISSIONS.register,
    ]);
  });

  it('o desconto continua com a propria chave, intocado', () => {
    expect(handlerPermissions('applyDiscount')).toEqual([
      'bill.discount.apply',
    ]);
  });
});

function handlerOf(name: string): (...args: never[]) => unknown {
  const handler: unknown = Reflect.get(BillsController.prototype, name);
  if (typeof handler !== 'function') {
    throw new Error(`Handler inexistente em BillsController: ${name}`);
  }
  return handler as (...args: never[]) => unknown;
}

function handlerPermissions(name: string): string[] {
  return (
    (Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handlerOf(name)) as
      string[] | undefined) ?? []
  );
}

function handlerGuards(name: string): unknown[] {
  return (
    (Reflect.getMetadata(GUARDS_METADATA, handlerOf(name)) as
      unknown[] | undefined) ?? []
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
    email: 'caixa@mawall.invalid',
    name: 'Caixa',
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
    getHandler: () => handlerOf('registerPayment'),
    getClass: () => BillsController,
    switchToHttp: () => ({ getRequest: () => ({ user, authUser, body }) }),
  } as unknown as ExecutionContext;
}
