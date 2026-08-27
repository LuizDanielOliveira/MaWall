import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import {
  PaymentProviderAccountStatus,
  PublicOrderOnlinePixMode,
} from '@prisma/client';
import { Client } from 'pg';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { PrismaService } from './prisma.service';

/**
 * Prova do reparo 20260827120000_pix_ligado_so_onde_ha_conta.
 *
 * O DEFEITO QUE ELE FECHA E DE DEPLOY, NAO DE LOGICA, e por isso merece prova
 * de banco em vez de prova de unidade. A migracao de 26/08 ligou o Pix em toda
 * filial ja existente, e o comentario dela justificava isso dizendo que "a
 * trava foi escrita junto" — `online-pix-policy.ts`, que fecha o Pix na filial
 * sem conta vinculada. A justificativa valia para o codigo e nao para o mundo:
 * no Railway o `preDeployCommand` roda migracao ANTES do healthcheck, aquele
 * deploy reprovou no healthcheck, e producao ficou com o BANCO da release nova
 * e o CODIGO da anterior — que decidia o Pix sem conhecer trava nenhuma. Toda
 * filial com linha de settings passou a anunciar Pix, inclusive as que nunca
 * autorizaram o provedor.
 *
 * O reparo move a mesma pergunta para o banco, e o que este spec prova e
 * exatamente isso — que a regra passa a valer INDEPENDENTE de qual metade da
 * release esta no ar:
 *
 *   1. a filial com conta ACTIVE completa mantem `OFFERED` (o Pix de quem
 *      vinculou nao e desligado por tabela);
 *   2. as quatro formas de "nao tem conta" caem para `DISABLED` — sem linha
 *      nenhuma, vinculo pela metade, vinculo revogado e vinculo suspenso;
 *   3. `REQUIRED` nao e tocado em hipotese alguma;
 *   4. a conta de UMA filial nao credita a vizinha, nem dentro do mesmo tenant
 *      nem entre tenants — o `NOT EXISTS` casa `tenantId` E `branchId`;
 *   5. rodar o arquivo de novo nao move nenhuma linha;
 *   6. o invariante, medido no banco inteiro e nao caso a caso: depois do
 *      reparo nao sobra nenhuma linha `OFFERED` sem conta capaz de receber.
 *
 * SEED CRU DE PROPOSITO: o estado que a migracao repara nasceu de um `UPDATE`
 * de migracao, nao de codigo de producao — nenhum servico de hoje consegue
 * produzi-lo, entao semear pelos servicos reais seria semear outra coisa.
 */

const MIGRATION_SQL = readFileSync(
  join(
    __dirname,
    '..',
    '..',
    'prisma',
    'migrations',
    '20260827120000_pix_ligado_so_onde_ha_conta',
    'migration.sql',
  ),
  'utf8',
);

/** Um `credentialRef` tem a forma selada com escopo; aqui so o formato importa. */
const CREDENTIAL = 'scoped:v1:0000000000000000:ciphertext-de-teste';
/** `collector_id` do provedor. Nao e segredo — e endereco de recebimento. */
const COLLECTOR = '111111111';

type Cenario = {
  readonly chave: string;
  readonly modo: PublicOrderOnlinePixMode;
  readonly conta: PaymentProviderAccountStatus | null;
  readonly esperado: PublicOrderOnlinePixMode;
  readonly porque: string;
};

const CENARIOS: readonly Cenario[] = [
  {
    chave: 'vinculada',
    modo: PublicOrderOnlinePixMode.OFFERED,
    conta: PaymentProviderAccountStatus.ACTIVE,
    esperado: PublicOrderOnlinePixMode.OFFERED,
    porque: 'conta ACTIVE com credencial e collector: pode receber, fica',
  },
  {
    chave: 'sem-conta',
    modo: PublicOrderOnlinePixMode.OFFERED,
    conta: null,
    esperado: PublicOrderOnlinePixMode.DISABLED,
    porque: 'nunca vinculou nada — o caso do backfill de 26/08',
  },
  {
    chave: 'pendente',
    modo: PublicOrderOnlinePixMode.OFFERED,
    conta: PaymentProviderAccountStatus.PENDING_AUTHORIZATION,
    esperado: PublicOrderOnlinePixMode.DISABLED,
    porque: 'comecou o OAuth e nao terminou: nao ha token para cobrar',
  },
  {
    chave: 'revogada',
    modo: PublicOrderOnlinePixMode.OFFERED,
    conta: PaymentProviderAccountStatus.REVOKED,
    esperado: PublicOrderOnlinePixMode.DISABLED,
    porque: 'o lojista desfez o vinculo no painel do provedor',
  },
  {
    chave: 'suspensa',
    modo: PublicOrderOnlinePixMode.OFFERED,
    conta: PaymentProviderAccountStatus.SUSPENDED,
    esperado: PublicOrderOnlinePixMode.DISABLED,
    porque: 'suspensa nao e ACTIVE, e `availableFor` so aceita ACTIVE',
  },
  {
    chave: 'exige-sem-conta',
    modo: PublicOrderOnlinePixMode.REQUIRED,
    conta: null,
    esperado: PublicOrderOnlinePixMode.REQUIRED,
    porque: 'escolha forte e explicita: o lugar de gritar e o painel',
  },
  {
    chave: 'exige-com-conta',
    modo: PublicOrderOnlinePixMode.REQUIRED,
    conta: PaymentProviderAccountStatus.ACTIVE,
    esperado: PublicOrderOnlinePixMode.REQUIRED,
    porque: 'REQUIRED nunca e tocado, com conta ou sem',
  },
  {
    chave: 'ja-desligada',
    modo: PublicOrderOnlinePixMode.DISABLED,
    conta: PaymentProviderAccountStatus.ACTIVE,
    esperado: PublicOrderOnlinePixMode.DISABLED,
    porque: 'quem desligou a mao continua desligado — o reparo nao liga nada',
  },
];

describe('pix online account gate backfill migration', () => {
  let prisma: PrismaService;
  let migrationRunner: Client;

  let tenantId: string;
  let vizinhoTenantId: string;
  let vizinhoBranchId: string;
  const branchPorChave = new Map<string, string>();

  const tenantHarness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      tenantHarness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }

    prisma = tenantHarness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();

    // Client pg cru para rodar o arquivo VERBATIM, como o `migrate deploy`
    // roda, e para medir o invariante fora do escopo de tenant.
    const url = new URL(databaseUrl);
    url.searchParams.delete('schema');
    migrationRunner = new Client({ connectionString: url.toString() });
    await migrationRunner.connect();
    await migrationRunner.query('SET search_path TO public');

    tenantId = randomUUID();
    vizinhoTenantId = randomUUID();
    await tenantHarness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Pix Gate Proof',
        slug: `pix-gate-${tenantId.slice(0, 8)}`,
      },
    });
    await tenantHarness.createTenant(prisma, {
      data: {
        id: vizinhoTenantId,
        name: 'Pix Gate Neighbour',
        slug: `pix-gate-viz-${vizinhoTenantId.slice(0, 8)}`,
      },
    });

    await tenantFixture.runInTenant(async () => {
      for (const cenario of CENARIOS) {
        branchPorChave.set(
          cenario.chave,
          await seedBranch({
            tenantIdDaFilial: tenantId,
            chave: cenario.chave,
            modo: cenario.modo,
            conta: cenario.conta,
          }),
        );
      }
    });

    // A VIZINHA DE OUTRO TENANT: `OFFERED`, sem conta propria, enquanto o
    // tenant ao lado tem conta ACTIVE de sobra. Se o `NOT EXISTS` esquecer
    // `tenantId`, ela sobrevive ao reparo — e o Pix de um tenant estaria
    // sendo autorizado pela conta de outro.
    await tenantHarness.runInTenant(vizinhoTenantId, async () => {
      vizinhoBranchId = await seedBranch({
        tenantIdDaFilial: vizinhoTenantId,
        chave: 'vizinha',
        modo: PublicOrderOnlinePixMode.OFFERED,
        conta: null,
      });
    });
  });

  afterAll(async () => {
    for (const alvo of [tenantId, vizinhoTenantId]) {
      await tenantHarness.runInTenant(alvo, async () => {
        await prisma.paymentProviderAccount.deleteMany({
          where: { tenantId: alvo },
        });
        await prisma.branchSettings.deleteMany({ where: { tenantId: alvo } });
        await prisma.branch.deleteMany({ where: { tenantId: alvo } });
        await prisma.tenant.deleteMany({ where: { id: alvo } });
      });
    }
    await migrationRunner.end();
    await prisma.onModuleDestroy();
  });

  ti('leaves every seeded branch in the pre-repair state', async () => {
    // O sintoma, medido antes de qualquer reparo: sete das oito filiais deste
    // tenant anunciam Pix (`OFFERED` ou `REQUIRED`) e apenas UMA delas tem
    // conta capaz de receber. Era esse o estado de producao.
    const anunciando = CENARIOS.filter(
      (c) => c.modo !== PublicOrderOnlinePixMode.DISABLED,
    );
    const comConta = anunciando.filter(
      (c) => c.conta === PaymentProviderAccountStatus.ACTIVE,
    );
    expect(anunciando).toHaveLength(7);
    expect(comConta).toHaveLength(2);

    for (const cenario of CENARIOS) {
      await expect(modoDe(cenario.chave)).resolves.toBe(cenario.modo);
    }
  });

  ti('disables online pix exactly where no account can receive', async () => {
    await migrationRunner.query(MIGRATION_SQL);

    for (const cenario of CENARIOS) {
      await expect(modoDe(cenario.chave)).resolves.toBe(cenario.esperado);
    }
  });

  ti('never credits one branch with a neighbour tenant account', async () => {
    const vizinha = await tenantHarness.runInTenant(vizinhoTenantId, () =>
      prisma.branchSettings.findUniqueOrThrow({
        where: { branchId: vizinhoBranchId },
        select: { publicOrderOnlinePixMode: true },
      }),
    );
    expect(vizinha.publicOrderOnlinePixMode).toBe(
      PublicOrderOnlinePixMode.DISABLED,
    );
  });

  ti('is idempotent: a second run moves no row', async () => {
    const antes = await instantaneo();
    const resultado = await migrationRunner.query(MIGRATION_SQL);
    expect(resultado.rowCount).toBe(0);
    await expect(instantaneo()).resolves.toEqual(antes);
  });

  ti('leaves no OFFERED row anywhere without a receiving account', async () => {
    // O INVARIANTE, e nao mais um caso: a mesma pergunta do `availableFor`,
    // feita contra o banco inteiro. Qualquer linha que sobre aqui e uma
    // vitrine prometendo Pix que ninguem consegue emitir.
    const orfas = await migrationRunner.query<{ branchId: string }>(`
      SELECT s."branchId"
        FROM "BranchSettings" AS s
       WHERE s."publicOrderOnlinePixMode" = 'OFFERED'
         AND NOT EXISTS (
           SELECT 1
             FROM "PaymentProviderAccount" AS a
            WHERE a."tenantId" = s."tenantId"
              AND a."branchId" = s."branchId"
              AND a."provider" = 'mercadopago'
              AND a."status" = 'ACTIVE'
              AND a."credentialRef" IS NOT NULL
              AND a."externalAccountRef" IS NOT NULL
         )
    `);
    expect(orfas.rows).toEqual([]);
  });

  async function modoDe(chave: string): Promise<PublicOrderOnlinePixMode> {
    const branchId = branchPorChave.get(chave);
    if (!branchId) throw new Error(`Cenario nao semeado: ${chave}`);
    const linha = await prisma.branchSettings.findUniqueOrThrow({
      where: { branchId },
      select: { publicOrderOnlinePixMode: true },
    });
    return linha.publicOrderOnlinePixMode;
  }

  /** Foto ordenada das linhas deste tenant, para comparar antes/depois. */
  async function instantaneo(): Promise<
    ReadonlyArray<{ branchId: string; publicOrderOnlinePixMode: string }>
  > {
    const { rows } = await migrationRunner.query<{
      branchId: string;
      publicOrderOnlinePixMode: string;
    }>(
      `SELECT "branchId", "publicOrderOnlinePixMode"
         FROM "BranchSettings"
        WHERE "tenantId" = ANY($1::text[])
        ORDER BY "branchId"`,
      [[tenantId, vizinhoTenantId]],
    );
    return rows;
  }

  async function seedBranch(input: {
    tenantIdDaFilial: string;
    chave: string;
    modo: PublicOrderOnlinePixMode;
    conta: PaymentProviderAccountStatus | null;
  }): Promise<string> {
    const branchId = randomUUID();
    await prisma.branch.create({
      data: {
        id: branchId,
        tenantId: input.tenantIdDaFilial,
        name: `Filial ${input.chave}`,
        slug: `pix-gate-${input.chave}-${branchId.slice(0, 8)}`,
      },
    });
    await prisma.branchSettings.create({
      data: {
        tenantId: input.tenantIdDaFilial,
        branchId,
        publicOrderOnlinePixMode: input.modo,
      },
    });
    if (input.conta) {
      /*
       * O BANCO JA RECUSA `ACTIVE` SEM CREDENCIAL — a constraint
       * `PaymentProviderAccount_active_requires_credential_check` exige
       * `credentialRef` e `externalAccountRef` juntos. Por isso o vinculo pela
       * metade so pode ser semeado como PENDING/REVOKED/SUSPENDED, e por isso
       * as duas condicoes `IS NOT NULL` da migracao sao hoje redundantes
       * diante de `status = 'ACTIVE'`. Ficam escritas assim mesmo: a migracao
       * copia `availableFor` LITERALMENTE, e se um dia a constraint afrouxar a
       * regra do Pix nao afrouxa junto.
       */
      const completa = input.conta === PaymentProviderAccountStatus.ACTIVE;
      await prisma.paymentProviderAccount.create({
        data: {
          tenantId: input.tenantIdDaFilial,
          branchId,
          provider: 'mercadopago',
          status: input.conta,
          credentialRef: completa ? CREDENTIAL : null,
          externalAccountRef: completa ? COLLECTOR : null,
        },
      });
    }
    return branchId;
  }
});

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
