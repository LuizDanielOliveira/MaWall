import {
  PERMISSION_KEYS,
  seedRolePermissionKeys,
} from '../../auth/rbac-catalog';
import {
  FISCAL_DOCUMENT_AUTHORITY,
  fiscalDocumentPermission,
  type FiscalDocumentAction,
} from './fiscal-document.permissions';

/**
 * A ESCOLHA DE PERMISSAO DA NOTA FISCAL (F2), registrada como prova: as
 * quatro acoes usam chaves que o RBAC ja tem, e a autoridade de cancelar e a
 * do estorno, que o gerente tem e o garcom nao.
 */
describe('permissoes da nota fiscal (F2)', () => {
  const acoes = Object.keys(
    FISCAL_DOCUMENT_AUTHORITY,
  ) as FiscalDocumentAction[];

  it('cobre ver, configurar, cancelar e reemitir', () => {
    expect(acoes.sort()).toEqual(['cancel', 'configure', 'reissue', 'view']);
  });

  it('toda acao aponta para uma chave que existe no catalogo do RBAC', () => {
    const ausentes = acoes
      .map((acao) => fiscalDocumentPermission(acao))
      .filter((chave) => !PERMISSION_KEYS.includes(chave));
    expect(ausentes).toEqual([]);
  });

  it('nao criou permissao fiscal nova no catalogo', () => {
    // Chave nova pediria migracao de dados para os cargos que ja existem;
    // a decisao do F2 e reusar. Uma chave `fiscal.*` aqui e outra decisao.
    expect(
      PERMISSION_KEYS.filter((chave) => chave.startsWith('fiscal')),
    ).toEqual([]);
  });

  it('o gerente e o dono fazem tudo; o garcom ve, mas nao cancela nem reemite', () => {
    for (const cargo of ['owner', 'manager']) {
      const chaves = seedRolePermissionKeys(cargo);
      expect({
        cargo,
        faltam: acoes.filter(
          (acao) => !chaves.includes(fiscalDocumentPermission(acao)),
        ),
      }).toEqual({ cargo, faltam: [] });
    }
    const garcom = seedRolePermissionKeys('waiter');
    expect(garcom).toContain(fiscalDocumentPermission('view'));
    expect(garcom).not.toContain(fiscalDocumentPermission('cancel'));
    expect(garcom).not.toContain(fiscalDocumentPermission('reissue'));
    expect(garcom).not.toContain(fiscalDocumentPermission('configure'));
  });

  it('cancelar a nota e a mesma autoridade do estorno, nao a de fechar conta', () => {
    expect(fiscalDocumentPermission('cancel')).toBe('bill.payment.reverse');
    expect(fiscalDocumentPermission('reissue')).toBe(
      fiscalDocumentPermission('cancel'),
    );
    // Quem so fecha conta (o caixa de fabrica) nao cancela nota.
    const caixa = seedRolePermissionKeys('cashier');
    expect(caixa).toContain('bill.close');
    expect(caixa).not.toContain(fiscalDocumentPermission('cancel'));
  });
});
