import {
  FACTORY_WITHHELD_PERMISSIONS,
  PERMISSION_KEYS,
  SEED_ROLES,
  factoryWithheldPermissionKeys,
  seedRolePermissionKeys,
} from './rbac-catalog';

/**
 * A POSTURA DE FÁBRICA DA SEGREGAÇÃO DE FUNÇÃO NO CAIXA (P0-06, item 10).
 *
 * A separação de `cash_register.manage` em três chaves entregou a FACULDADE de
 * revogar sangria e ajuste. Faculdade que ninguém exerce não protege ninguém:
 * enquanto o cargo `Caixa` de fábrica nascesse com as três chaves, toda conta
 * criada amanhã nasceria com o defeito que motivou o achado — um único par de
 * mãos confere a gaveta, tira dinheiro dela e reescreve o saldo esperado.
 *
 * A DECISÃO, e o motivo de ela ser esta e não outra:
 *
 *   - `cash_register.manage`   FICA. Abrir, fechar, reabrir e conferir é o
 *                              trabalho do cargo.
 *   - `cash_register.withdraw` FICA. Sangria é ato rotineiro de quem opera a
 *                              gaveta, e ela MOVE o saldo esperado: o dinheiro
 *                              some do caixa e some da conta — a diferença de
 *                              fechamento continua honesta. Quem quiser a
 *                              postura estrita (`conferente_puro`) revoga em um
 *                              clique na tela de Cargos.
 *   - `cash_register.adjust`   SAI. `ADJUSTMENT` não move dinheiro nenhum:
 *                              reescreve o que o sistema ESPERA encontrar na
 *                              gaveta. É a chave que transforma um furo em
 *                              "conferido" — a única cujo propósito inteiro é
 *                              calar a diferença que a conferência deveria
 *                              acusar. Ela é supervisão, não operação: Dono e
 *                              Gerente continuam com ela.
 *
 * O resultado é que o laço se quebra POR PADRÃO: quem sangra não silencia o
 * fechamento. E é por isso que a matriz negativa
 * (`role-negative-authority.spec.ts`) passa a afirmar `cashier` NÃO pode
 * ajustar — se alguém devolver o ajuste ao cargo, o vermelho aparece lá também.
 *
 * FRONTEIRA: esta é a postura de tenant NOVO. Tenant que já existe não perde
 * poder — a migração `20260807230000` é deliberadamente compatível e concede as
 * duas chaves a quem já tinha `manage`. As duas decisões são separadas de
 * propósito: compatibilidade para quem está no meio do turno, postura correta
 * para quem ainda não abriu a porta.
 */
describe('catálogo de RBAC — postura de fábrica', () => {
  it('o cargo Caixa NASCE sem a chave de ajuste, mantendo fechamento e sangria', () => {
    const cashier = seedRolePermissionKeys('cashier');
    expect(cashier).toContain('cash_register.manage');
    expect(cashier).toContain('cash_register.withdraw');
    expect(cashier).not.toContain('cash_register.adjust');
  });

  it('quem ajusta por padrão é a supervisão — Dono e Gerente, ninguém mais', () => {
    const comAjuste = SEED_ROLES.filter((role) =>
      role.permissions.includes('cash_register.adjust'),
    ).map((role) => role.key);
    expect(comAjuste.sort()).toEqual(['manager', 'owner']);
  });

  it('nenhum cargo de fábrica sangra sem poder conferir, nem ajusta sem conferir', () => {
    // Chave de dinheiro solta, sem `manage`, seria um cargo que tira da gaveta
    // sem nunca prestar contas dela.
    for (const role of SEED_ROLES) {
      const podeConferir = role.permissions.includes('cash_register.manage');
      for (const chave of ['cash_register.withdraw', 'cash_register.adjust']) {
        if (role.permissions.includes(chave)) {
          expect({ role: role.key, chave, podeConferir }).toEqual({
            role: role.key,
            chave,
            podeConferir: true,
          });
        }
      }
    }
  });

  it('toda chave de todo cargo de fábrica existe no catálogo', () => {
    const catalogo = new Set(PERMISSION_KEYS);
    for (const role of SEED_ROLES) {
      for (const key of role.permissions) {
        expect({ role: role.key, key, existe: catalogo.has(key) }).toEqual({
          role: role.key,
          key,
          existe: true,
        });
      }
    }
  });
});

/**
 * A OUTRA METADE DA DECISÃO: o clone da conta-modelo.
 *
 * `TenantsService` não lê `SEED_ROLES` para criar uma conta nova — ele CLONA os
 * cargos da conta-modelo (o tenant mais antigo com cargos, que numa instalação
 * de produção é uma conta real, já corrigida pela migração compatível e,
 * portanto, com `adjust` no Caixa). Sem esta lista, tirar a chave do seed não
 * mudaria nada onde importa: a conta criada amanhã continuaria nascendo com o
 * defeito, herdado do molde.
 */
describe('catálogo de RBAC — chaves retidas no provisionamento', () => {
  it('o Caixa de conta nova não herda o ajuste da conta-modelo', () => {
    expect([...factoryWithheldPermissionKeys('cashier')]).toEqual([
      'cash_register.adjust',
    ]);
  });

  it('o Garçom de conta nova não herda autoridade financeira da conta-modelo', () => {
    expect([...factoryWithheldPermissionKeys('waiter')]).toEqual([
      'bill.close',
      'bill.payment.register',
      'bill.payment.reverse',
      'bill.discount.apply',
      'bill.courtesy.apply',
      'cash_register.manage',
      'cash_register.withdraw',
      'cash_register.adjust',
      'delivery.deliver',
      'delivery.return',
    ]);
    expect(seedRolePermissionKeys('waiter')).toContain('bill.request_payment');
  });

  it('cargo sem retenção declarada clona tudo', () => {
    expect(factoryWithheldPermissionKeys('owner')).toEqual([]);
    expect(factoryWithheldPermissionKeys('manager')).toEqual([]);
    expect(factoryWithheldPermissionKeys('cargo-que-o-dono-criou')).toEqual([]);
  });

  it('seed e clone dizem a MESMA coisa — chave retida não pode estar no cargo de fábrica', () => {
    // As duas metades poderiam divergir em silêncio: alguém devolve a chave ao
    // seed e a retenção do clone passa a mentir (ou vice-versa). Aqui elas são
    // conferidas uma contra a outra.
    for (const [roleKey, chaves] of Object.entries(
      FACTORY_WITHHELD_PERMISSIONS,
    )) {
      const doSeed = seedRolePermissionKeys(roleKey);
      for (const chave of chaves) {
        expect({ roleKey, chave, noSeed: doSeed.includes(chave) }).toEqual({
          roleKey,
          chave,
          noSeed: false,
        });
      }
    }
  });

  it('toda chave retida existe no catálogo — retenção de chave inexistente é letra morta', () => {
    const catalogo = new Set(PERMISSION_KEYS);
    for (const chaves of Object.values(FACTORY_WITHHELD_PERMISSIONS)) {
      for (const chave of chaves) {
        expect({ chave, existe: catalogo.has(chave) }).toEqual({
          chave,
          existe: true,
        });
      }
    }
  });
});
