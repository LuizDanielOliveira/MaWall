import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PERMISSION_CATALOG, SEED_ROLES } from '../auth/rbac-catalog';
import { factoryRoleId, resolveFactoryRoles } from './factory-roles';

/**
 * A FABRICA DE CARGOS NAO PODE SER "O TENANT MAIS ANTIGO QUE TEM CARGOS".
 *
 * O defeito: `tenant.findFirst({ where: { roles: { some: {} } }, orderBy: {
 * createdAt: 'asc' } })`. Sem ancora nenhuma — nem slug, nem flag, nem
 * constante. Bastava a conta semeada sair do banco (rollback do demo, limpeza,
 * retencao de dados) para que o proximo tenant mais antigo, uma conta de
 * CLIENTE REAL, passasse a ser copiado: os cargos inventados por aquele
 * cliente, com o conjunto de permissoes dele, nascendo em toda conta nova da
 * plataforma, inclusive nas dos concorrentes dele.
 *
 * Ancorar por slug seria escolher uma ancora melhor. Aqui a consulta SOME: a
 * fabrica passa a ser `SEED_ROLES`, codigo versionado que `rbac-catalog.spec`
 * ja confere nos dois sentidos, e a unica leitura restante e do catalogo GLOBAL
 * de permissoes (`Permission` nao tem `tenantId` no schema).
 */

const TODAS_AS_CHAVES = [
  ...new Set(SEED_ROLES.flatMap((role) => [...role.permissions])),
];

function fakeDb(existing: readonly string[]) {
  const idByKey = new Map(existing.map((key, index) => [key, `perm-${index}`]));
  const upserts: string[] = [];
  return {
    idByKey,
    upserts,
    permission: {
      findMany: jest.fn((args: { where: { key: { in: string[] } } }) =>
        Promise.resolve(
          args.where.key.in
            .filter((key) => idByKey.has(key))
            .map((key) => ({ id: idByKey.get(key) as string, key })),
        ),
      ),
      upsert: jest.fn(
        (args: {
          where: { key: string };
          create: { key: string; name: string; module: string };
        }) => {
          upserts.push(args.where.key);
          const id = `perm-novo-${upserts.length}`;
          idByKey.set(args.where.key, id);
          return Promise.resolve({ id, key: args.where.key });
        },
      ),
    },
  };
}

/** Traduz os ids materializados de volta em chaves, para asserir sobre chaves. */
function keysOf(
  db: ReturnType<typeof fakeDb>,
  permissions: readonly { permissionId: string }[],
): string[] {
  const keyById = new Map([...db.idByKey].map(([key, id]) => [id, key]));
  return permissions
    .map((entry) => keyById.get(entry.permissionId) as string)
    .sort();
}

describe('fabrica de cargos de conta nova', () => {
  it('produz exatamente os cargos de SEED_ROLES, sem ler tenant nenhum', async () => {
    const db = fakeDb(TODAS_AS_CHAVES);

    const { roles, ownerRoleTemplate } = await resolveFactoryRoles(db);

    expect(roles.map((role) => role.key)).toEqual(
      SEED_ROLES.map((role) => role.key),
    );
    expect(ownerRoleTemplate.id).toBe(factoryRoleId('owner'));
    // UMA consulta, ao catalogo global. Nenhum `tenant.findFirst`.
    expect(db.permission.findMany).toHaveBeenCalledTimes(1);
    expect(db.permission.upsert).not.toHaveBeenCalled();

    for (const role of SEED_ROLES) {
      const built = roles.find((candidate) => candidate.key === role.key);
      expect(built).toBeDefined();
      expect(built?.isSystem).toBe(true);
      expect(built?.name).toBe(role.name);
      expect(keysOf(db, built?.permissions ?? [])).toEqual(
        [...role.permissions].sort(),
      );
    }
  });

  it('a postura de fabrica do Caixa atravessa: nasce sem `cash_register.adjust`', async () => {
    const db = fakeDb(TODAS_AS_CHAVES);

    const { roles } = await resolveFactoryRoles(db);
    const caixa = roles.find((role) => role.key === 'cashier');
    const chaves = keysOf(db, caixa?.permissions ?? []);

    expect(chaves).toContain('cash_register.manage');
    expect(chaves).toContain('cash_register.withdraw');
    expect(chaves).not.toContain('cash_register.adjust');
  });

  it('catalogo do banco atras do codigo: a chave que falta e materializada, nunca descartada', async () => {
    // Ambiente que rodou so as migracoes, sem o seed: a linha nao existe em
    // `Permission`. Descartar a chave produziria um cargo mutilado em silencio
    // — o gerente sem uma faculdade que o codigo afirma que ele tem.
    const db = fakeDb(
      TODAS_AS_CHAVES.filter((key) => key !== 'cash_register.manage'),
    );

    const { roles } = await resolveFactoryRoles(db);

    expect(db.upserts).toEqual(['cash_register.manage']);
    const definicao = PERMISSION_CATALOG.find(
      (permission) => permission.key === 'cash_register.manage',
    );
    const chamada = db.permission.upsert.mock.calls[0][0];
    expect(chamada.where).toEqual({ key: 'cash_register.manage' });
    // A linha nasce com o nome e o modulo do catalogo VERSIONADO, nao com um
    // rotulo improvisado a partir da chave.
    expect(chamada.create).toEqual({
      key: 'cash_register.manage',
      name: definicao?.name,
      module: definicao?.module,
    });
    const caixa = roles.find((role) => role.key === 'cashier');
    expect(keysOf(db, caixa?.permissions ?? [])).toContain(
      'cash_register.manage',
    );
  });

  it('banco sem catalogo nenhum ainda produz cargos completos', async () => {
    // Banco que so rodou migracoes recentes: a tabela `Permission` esta vazia.
    // O provisionamento nao pode nem quebrar nem entregar cargos vazios.
    const db = fakeDb([]);

    const { roles } = await resolveFactoryRoles(db);

    expect(db.upserts.sort()).toEqual([...TODAS_AS_CHAVES].sort());
    for (const role of SEED_ROLES) {
      const built = roles.find((candidate) => candidate.key === role.key);
      expect(keysOf(db, built?.permissions ?? [])).toEqual(
        [...role.permissions].sort(),
      );
    }
  });

  it('SEED_ROLES so pede chaves que o PERMISSION_CATALOG define', () => {
    // Este invariante e o que mantem o ramo de recusa (`BadRequestException`
    // por chave desconhecida) inalcancavel em producao. Se ele quebrar, a
    // fabrica recusa provisionar — que e o comportamento certo, porque o cargo
    // sairia incompleto.
    const catalogo = new Set(PERMISSION_CATALOG.map((p) => p.key));
    expect(TODAS_AS_CHAVES.filter((key) => !catalogo.has(key))).toEqual([]);
  });
});

describe('guarda de regressao — a ancora do molde', () => {
  const fonte = readFileSync(join(__dirname, 'tenants.service.ts'), 'utf8')
    // A arvore no Windows e CRLF e no CI e LF.
    .replace(/\r\n/g, '\n');

  it('tenants.service nao volta a eleger molde entre os tenants existentes', () => {
    // As duas metades da consulta antiga: "qualquer tenant que tenha cargos" e
    // "o mais antigo". Se alguem reintroduzir uma delas, este teste fica
    // vermelho antes de qualquer conta nascer com os cargos do vizinho.
    expect(fonte).not.toMatch(/roles:\s*\{\s*some:\s*\{\}\s*\}/);
    expect(fonte).not.toMatch(/tenant\.findFirst\(/);
    // `createdAt: 'asc'` continua legitimo para ORDENAR filiais e usuarios de
    // UM tenant; o que nao pode e ordenar TENANTS para eleger um molde.
    expect(fonte).toContain('resolveFactoryRoles(this.prisma)');
  });

  it('dono sem cargo aborta a transacao, em vez de nascer mutilado', () => {
    // O `if (ownerRoleId)` antigo deixava a conta nascer com um dono que nao
    // podia nada — e ninguem descobria antes do primeiro botao cinza.
    expect(fonte).not.toContain('if (ownerRoleId) {');
    expect(fonte).toContain('if (!ownerRoleId) {');
  });

  it('nao ha mais fallback para o primeiro cargo do molde', () => {
    expect(fonte).not.toContain('?? template.roles[0]');
  });
});
