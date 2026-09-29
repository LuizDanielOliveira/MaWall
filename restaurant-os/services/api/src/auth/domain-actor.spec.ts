import { BadRequestException } from '@nestjs/common';
import {
  courierDomainActor,
  systemDomainActor,
  userDomainActor,
} from './domain-actor';

describe('DomainActor: identidade estreita, nunca um JWT fabricado', () => {
  it('o motoboy vira `courier:<id>` com o escopo da corrida, e nada mais', () => {
    const actor = courierDomainActor({
      tenantId: 't-1',
      branchId: 'b-1',
      courierId: 'c-9',
    });
    expect(actor).toEqual({
      kind: 'COURIER',
      sub: 'courier:c-9',
      tenantId: 't-1',
      branchId: 'b-1',
    });
    // Nada de e-mail, permissao, versao de sessao ou fator: nao e um token.
    expect(Object.keys(actor).sort()).toEqual([
      'branchId',
      'kind',
      'sub',
      'tenantId',
    ]);
    expect(Object.isFrozen(actor)).toBe(true);
  });

  it('o operador leva so sub/tenant/filial do token', () => {
    const actor = userDomainActor({
      sub: 'u-1',
      tenantId: 't-1',
      branchId: 'b-1',
    });
    expect(actor).toEqual({
      kind: 'USER',
      sub: 'u-1',
      tenantId: 't-1',
      branchId: 'b-1',
    });
  });

  it('operador sem filial ativa e recusado com ACTIVE_BRANCH_REQUIRED', () => {
    let erro: unknown;
    try {
      userDomainActor({ sub: 'u-1', tenantId: 't-1', branchId: null });
    } catch (error) {
      erro = error;
    }
    expect(erro).toBeInstanceOf(BadRequestException);
    expect((erro as BadRequestException).getResponse()).toMatchObject({
      code: 'ACTIVE_BRANCH_REQUIRED',
    });
  });

  it('processo de sistema e sempre nomeado: `system:<job>`', () => {
    expect(systemDomainActor('t-1', 'b-1', 'delivery-physical-repair')).toEqual(
      {
        kind: 'SYSTEM',
        sub: 'system:delivery-physical-repair',
        tenantId: 't-1',
        branchId: 'b-1',
      },
    );
    for (const nome of ['', 'X', 'Com Espaco', 'a'.repeat(80)]) {
      expect(() => systemDomainActor('t-1', 'b-1', nome)).toThrow(TypeError);
    }
  });

  it('escopo vazio nunca vira ator', () => {
    expect(() =>
      courierDomainActor({ tenantId: '', branchId: 'b', courierId: 'c' }),
    ).toThrow(TypeError);
    expect(() =>
      courierDomainActor({ tenantId: 't', branchId: ' ', courierId: 'c' }),
    ).toThrow(TypeError);
    expect(() =>
      courierDomainActor({ tenantId: 't', branchId: 'b', courierId: '' }),
    ).toThrow(TypeError);
    expect(() => systemDomainActor('t', '', 'reparo-legado')).toThrow(
      TypeError,
    );
  });
});
