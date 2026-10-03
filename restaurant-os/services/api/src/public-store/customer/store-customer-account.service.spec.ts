import type { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateMeDto } from './dto/store-customer.dto';
import { anonymizeStoreCustomerAccount } from '../../customers/data-subject.service';
import type { PrismaService } from '../../database/prisma.service';
import type { LoyaltySummaryProvider } from './loyalty-summary.provider';
import {
  INACTIVITY_ANONYMIZE_AFTER_DAYS,
  REACTIVATION_AFTER_MS,
  StoreCustomerAccountService,
} from './store-customer-account.service';
import { STORE_CUSTOMER_CODES } from './store-customer.errors';

const NOW = new Date('2026-09-29T12:00:00.000Z');
const DAY = 86_400_000;

function config(values: Record<string, unknown> = {}): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    ),
  } as unknown as ConfigService;
}

/**
 * Um Prisma de mentira em que o `$transaction` entrega o MESMO objeto como
 * `tx`: o que interessa provar e QUAIS escritas acontecem e com QUAL `where`.
 */
function fakePrisma(overrides: Record<string, unknown> = {}) {
  const account = {
    findFirst: jest.fn<Promise<unknown>, [unknown?]>().mockResolvedValue(null),
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockResolvedValue({
      id: 'conta-nova',
      name: null,
      createdAt: NOW,
    }),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const session = {
    create: jest
      .fn<Promise<{ id: string }>, [{ data: Record<string, unknown> }]>()
      .mockResolvedValue({ id: 'sessao-nova' }),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const address = {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const slug = { findFirst: jest.fn().mockResolvedValue(null) };
  const prisma = {
    storeCustomerAccount: {
      ...account,
      // This fixture owns a single account; a search for another explicit
      // legacy CRM owner has no result. Multi-owner behavior has a PG proof.
      findFirst: (args: { where: { crmCustomerId?: string } }) =>
        args.where.crmCustomerId
          ? Promise.resolve(null)
          : account.findFirst(args),
    },
    storeCustomerSession: session,
    storeCustomerAddress: address,
    storeCustomerBranchContact: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    branchStorefrontSlug: slug,
    // M2: o perfil pergunta se a senha ATUAL veio de um link da equipe.
    storeCustomerAuthToken: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) =>
      fn(prisma),
    ),
    ...overrides,
  };
  return {
    prisma: prisma as unknown as PrismaService,
    account,
    session,
    address,
    slug,
  };
}

const base = {
  tenantId: 'tenant-a',
  branchId: 'branch-1',
  phoneE164: '+5598988770142',
  now: NOW,
};

/** O erro que o Prisma lanca quando o `@@unique([tenantId, phoneE164])` colide. */
function colisaoDeTelefone() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target: ['tenantId', 'phoneE164'] },
  });
}

describe('StoreCustomerAccountService.loginVerified', () => {
  it('conta NOVA sem privacyNoticeVersion → 400 CUSTOMER_PRIVACY_NOTICE_REQUIRED, nada gravado', async () => {
    const { prisma, account, session } = fakePrisma();
    const service = new StoreCustomerAccountService(prisma, config());
    await expect(service.loginVerified(base)).rejects.toMatchObject({
      status: 400,
      response: {
        code: STORE_CUSTOMER_CODES.PRIVACY_NOTICE_REQUIRED,
        reactivated: false,
      },
    });
    expect(account.create).not.toHaveBeenCalled();
    expect(session.create).not.toHaveBeenCalled();
  });

  it('conta NOVA com o aceite: cria com carimbo do SERVIDOR, emite sessao (hash hex64, validade absoluta) e devolve isNew', async () => {
    const { prisma, account, session } = fakePrisma();
    const service = new StoreCustomerAccountService(
      prisma,
      config({ CUSTOMER_SESSION_DAYS: 30 }),
    );
    const out = await service.loginVerified({
      ...base,
      privacyNoticeVersion: '2026-09-29',
    });
    expect(account.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          tenantId: 'tenant-a',
          phoneE164: '+5598988770142',
          privacyNoticeVersion: '2026-09-29',
          privacyConsentAt: NOW,
          preferredBranchId: 'branch-1',
          lastLoginAt: NOW,
        },
      }),
    );
    const created = session.create.mock.calls[0][0];
    expect(created.data).toMatchObject({
      tenantId: 'tenant-a',
      accountId: 'conta-nova',
      expiresAt: new Date(NOW.getTime() + 30 * DAY),
      lastSeenAt: NOW,
      rotatedFromId: null,
    });
    expect(created.data.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(out).toEqual({
      sessionToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) as unknown,
      account: {
        customerContextRef: 'account:v1:conta-nova',
        name: null,
        phoneMasked: '+55 98 •••••-0142',
        since: NOW.toISOString(),
        isNew: true,
      },
      reactivated: false,
    });
    // O token cru nunca e o que foi gravado.
    expect(created.data.tokenHash).not.toBe(out.sessionToken);
  });

  it('conta existente e recente: sem aviso obrigatorio, carimba lastLoginAt e REVOGA a sessao apresentada (rotacao)', async () => {
    const { prisma, account, session } = fakePrisma();
    account.findFirst.mockResolvedValue({
      id: 'conta-1',
      name: 'Ana',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      lastLoginAt: new Date(NOW.getTime() - DAY),
      erasedAt: null,
    });
    const service = new StoreCustomerAccountService(prisma, config());
    const out = await service.loginVerified({
      ...base,
      rotateSessionId: 'sessao-velha',
    });
    expect(out.account.isNew).toBe(false);
    expect(out.reactivated).toBe(false);
    expect(account.updateMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-a', id: 'conta-1' },
      data: { lastLoginAt: NOW },
    });
    expect(session.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-a',
        id: 'sessao-velha',
        accountId: 'conta-1',
        revokedAt: null,
      },
      data: { revokedAt: NOW },
    });
    expect(session.create.mock.calls[0][0]).toMatchObject({
      data: { rotatedFromId: 'sessao-velha' },
    });
  });

  it('REATIVACAO (S-08): 180 d sem login exige o aviso de novo e APAGA os enderecos', async () => {
    const { prisma, account, address } = fakePrisma();
    account.findFirst.mockResolvedValue({
      id: 'conta-1',
      name: 'Ana',
      createdAt: new Date('2025-01-01T00:00:00.000Z'),
      lastLoginAt: new Date(NOW.getTime() - REACTIVATION_AFTER_MS - 1),
      erasedAt: null,
    });
    const service = new StoreCustomerAccountService(prisma, config());
    await expect(service.loginVerified(base)).rejects.toMatchObject({
      response: {
        code: STORE_CUSTOMER_CODES.PRIVACY_NOTICE_REQUIRED,
        reactivated: true,
      },
    });
    expect(address.deleteMany).not.toHaveBeenCalled();

    const out = await service.loginVerified({
      ...base,
      privacyNoticeVersion: '2026-09-29',
    });
    expect(out.reactivated).toBe(true);
    expect(address.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-a', accountId: 'conta-1' },
    });
    expect(account.updateMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-a', id: 'conta-1' },
      data: {
        lastLoginAt: NOW,
        privacyNoticeVersion: '2026-09-29',
        privacyConsentAt: NOW,
      },
    });
  });

  /*
   * A CORRIDA DA CRIACAO (revisao adversarial 1b, M4b). Dois `verify` para o
   * mesmo telefone NOVO ao mesmo tempo: ambos leem `existing = null`, ambos
   * chamam `create`, o segundo estoura o `@@unique([tenantId, phoneE164])`.
   * No Postgres o erro aborta a transacao — reler "dentro" nao funciona —
   * entao o servico refaz a decisao INTEIRA uma vez e cai no ramo `existing`.
   */
  it('P2002 do telefone no create: refaz a decisao UMA vez, encontra a conta do vencedor e emite a sessao nela (isNew false), sem 500', async () => {
    const { prisma, account, session } = fakePrisma();
    account.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'conta-vencedora',
      name: null,
      createdAt: NOW,
      lastLoginAt: NOW,
      erasedAt: null,
    });
    account.create.mockRejectedValueOnce(colisaoDeTelefone());
    const beforeIssue = jest.fn().mockResolvedValue(undefined);
    const service = new StoreCustomerAccountService(prisma, config());

    const out = await service.loginVerified({
      ...base,
      privacyNoticeVersion: '2026-09-29',
      beforeIssue,
    });

    expect(out.account.isNew).toBe(false);
    expect(account.create).toHaveBeenCalledTimes(1);
    // O consumo do codigo (CAS no gancho) e refeito: o rollback o desfez.
    expect(beforeIssue).toHaveBeenCalledTimes(2);
    expect(session.create).toHaveBeenCalledTimes(1);
    expect(session.create.mock.calls[0][0]).toMatchObject({
      data: { accountId: 'conta-vencedora' },
    });
    expect(account.updateMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-a', id: 'conta-vencedora' },
      data: {
        lastLoginAt: NOW,
        privacyNoticeVersion: '2026-09-29',
        privacyConsentAt: NOW,
      },
    });
  });

  it('P2002 de OUTRO indice, ou P2002 na segunda passagem, sobe intacto — a repeticao e uma so e so para o telefone', async () => {
    const outro = fakePrisma();
    outro.session.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { target: ['tenantId', 'tokenHash'] },
      }),
    );
    await expect(
      new StoreCustomerAccountService(outro.prisma, config()).loginVerified({
        ...base,
        privacyNoticeVersion: '2026-09-29',
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(outro.account.findFirst).toHaveBeenCalledTimes(1);

    const teimoso = fakePrisma();
    teimoso.account.create.mockRejectedValue(colisaoDeTelefone());
    await expect(
      new StoreCustomerAccountService(teimoso.prisma, config()).loginVerified({
        ...base,
        privacyNoticeVersion: '2026-09-29',
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(teimoso.account.create).toHaveBeenCalledTimes(2);
    expect(teimoso.session.create).not.toHaveBeenCalled();
  });

  it('CUSTOMER_SESSION_DAYS fora de 7..365 ou ausente cai no padrao/limites', () => {
    const { prisma } = fakePrisma();
    expect(
      new StoreCustomerAccountService(prisma, config()).sessionAbsoluteDays(),
    ).toBe(90);
    expect(
      new StoreCustomerAccountService(
        prisma,
        config({ CUSTOMER_SESSION_DAYS: '1' }),
      ).sessionAbsoluteDays(),
    ).toBe(7);
    expect(
      new StoreCustomerAccountService(
        prisma,
        config({ CUSTOMER_SESSION_DAYS: 9_999 }),
      ).sessionAbsoluteDays(),
    ).toBe(365);
    expect(
      new StoreCustomerAccountService(
        prisma,
        config({ CUSTOMER_SESSION_DAYS: 'abc' }),
      ).sessionAbsoluteDays(),
    ).toBe(90);
  });
});

describe('StoreCustomerAccountService.profile / updateProfile', () => {
  const row = {
    name: 'Ana',
    phoneE164: '+5598988770142',
    createdAt: NOW,
    preferredBranchId: 'branch-1',
    erasedAt: null,
  };

  it('devolve o perfil com telefone mascarado, slug da filial preferida, loyalty null sem provedor e notificacoes desligadas', async () => {
    const { prisma, account, slug } = fakePrisma();
    account.findFirst.mockResolvedValue(row);
    slug.findFirst.mockResolvedValue({ slug: 'loja-centro' });
    const service = new StoreCustomerAccountService(prisma, config());
    await expect(
      service.profile({ tenantId: 'tenant-a', accountId: 'conta-1' }),
    ).resolves.toEqual({
      customerContextRef: 'account:v1:conta-1',
      name: 'Ana',
      phoneMasked: '+55 98 •••••-0142',
      phone: '+5598988770142',
      phone: row.phoneE164,
      since: NOW.toISOString(),
      preferredBranchSlug: 'loja-centro',
      loyalty: null,
      notifications: { whatsapp: false, push: false },
      recoveryEmailVerified: false,
      recoveryEmailMasked: null,
      marketingOptIn: false,
      // D5 (onda R1): sem prova do telefone, nada de marketing utilizavel.
      marketingOptInUsable: false,
      phoneVerified: false,
      // m1/M2: sem `passwordChangedAt` no select dublado, sem senha a pedir.
      hasPassword: false,
      passwordResetByStoreAt: null,
    });
  });

  it('D5: o opt-in da conta de SENHA fica gravado e NAO utilizavel; o da conta do CODIGO e utilizavel', async () => {
    const { prisma, account } = fakePrisma();
    const service = new StoreCustomerAccountService(prisma, config());
    // Conta de senha: `passwordChangedAt` preenchido = telefone so declarado.
    account.findFirst.mockResolvedValueOnce({
      ...row,
      marketingOptInAt: NOW,
      passwordChangedAt: NOW,
    });
    await expect(
      service.profile({ tenantId: 'tenant-a', accountId: 'conta-1' }),
    ).resolves.toMatchObject({
      marketingOptIn: true,
      marketingOptInUsable: false,
      phoneVerified: false,
    });
    // Conta nascida pelo codigo: nunca teve senha, o telefone foi provado.
    account.findFirst.mockResolvedValueOnce({
      ...row,
      marketingOptInAt: NOW,
      passwordChangedAt: null,
    });
    await expect(
      service.profile({ tenantId: 'tenant-a', accountId: 'conta-1' }),
    ).resolves.toMatchObject({
      marketingOptIn: true,
      marketingOptInUsable: true,
      phoneVerified: true,
    });
    // O select pede a prova (nunca o hash da senha).
    expect(account.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ passwordChangedAt: true }) as unknown,
      }),
    );
    expect(JSON.stringify(account.findFirst.mock.calls)).not.toContain(
      'passwordHash',
    );
  });

  it('a TOMADA do clube (B3): provedor presente preenche loyalty; provedor que lanca vira null', async () => {
    const { prisma, account } = fakePrisma();
    account.findFirst.mockResolvedValue({ ...row, preferredBranchId: null });
    const summaryFor = jest
      .fn()
      .mockResolvedValue({ points: 120, level: 'Prata', nextReward: null });
    const ok: LoyaltySummaryProvider = { summaryFor };
    await expect(
      new StoreCustomerAccountService(prisma, config(), ok).profile({
        tenantId: 'tenant-a',
        accountId: 'conta-1',
      }),
    ).resolves.toMatchObject({
      loyalty: { points: 120, level: 'Prata', nextReward: null },
      preferredBranchSlug: null,
    });
    expect(summaryFor).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      accountId: 'conta-1',
    });

    const quebrado: LoyaltySummaryProvider = {
      summaryFor: jest.fn().mockRejectedValue(new Error('clube caiu')),
    };
    await expect(
      new StoreCustomerAccountService(prisma, config(), quebrado).profile({
        tenantId: 'tenant-a',
        accountId: 'conta-1',
      }),
    ).resolves.toMatchObject({ loyalty: null });
  });

  it('conta lapide (erasedAt) nao tem perfil', async () => {
    const { prisma, account } = fakePrisma();
    account.findFirst.mockResolvedValue({ ...row, erasedAt: NOW });
    await expect(
      new StoreCustomerAccountService(prisma, config()).profile({
        tenantId: 'tenant-a',
        accountId: 'conta-1',
      }),
    ).resolves.toBeNull();
  });

  it('updateProfile: nome normalizado, slug desconhecido → 400, null limpa a filial', async () => {
    const { prisma, account, slug } = fakePrisma();
    account.findFirst.mockResolvedValue(row);
    const service = new StoreCustomerAccountService(prisma, config());

    await expect(
      service.updateProfile({
        tenantId: 'tenant-a',
        accountId: 'conta-1',
        dto: { preferredBranchSlug: 'nao-existe' },
      }),
    ).rejects.toMatchObject({
      response: { code: STORE_CUSTOMER_CODES.PREFERRED_BRANCH_UNKNOWN },
    });

    slug.findFirst.mockResolvedValue({
      branchId: 'branch-2',
      slug: 'loja-norte',
    });
    await service.updateProfile({
      tenantId: 'tenant-a',
      accountId: 'conta-1',
      dto: { name: '  Ana   Maria  ', preferredBranchSlug: 'loja-norte' },
    });
    expect(account.updateMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-a', id: 'conta-1', erasedAt: null },
      data: { name: 'Ana Maria', preferredBranchId: 'branch-2' },
    });

    await service.updateProfile({
      tenantId: 'tenant-a',
      accountId: 'conta-1',
      dto: { name: '', preferredBranchSlug: null },
    });
    expect(account.updateMany).toHaveBeenLastCalledWith({
      where: { tenantId: 'tenant-a', id: 'conta-1', erasedAt: null },
      data: { name: null, preferredBranchId: null },
    });
  });
});

/**
 * O executor de retencao (`retention-policy.ts` → `anonymizeInactiveAccounts`)
 * e a rotina compartilhada com o pedido do titular. Provado aqui com um `tx`
 * de mentira que registra cada escrita.
 */
describe('preferencia opcional de ofertas', () => {
  const profile = {
    name: 'Ana',
    phoneE164: '+5598988770142',
    createdAt: NOW,
    preferredBranchId: null,
    erasedAt: null,
  };

  it('DTO aceita apenas booleano verdadeiro/falso ou ausencia, nunca null, texto ou numero', async () => {
    for (const marketingOptIn of [true, false, undefined]) {
      expect(
        await validate(plainToInstance(UpdateMeDto, { marketingOptIn })),
      ).toEqual([]);
    }
    for (const marketingOptIn of [null, 'true', 'false', 0, 1]) {
      expect(
        await validate(plainToInstance(UpdateMeDto, { marketingOptIn })),
      ).not.toEqual([]);
    }
  });

  it.each([true, false])(
    'persiste %s na conta e somente no CRM explicitamente vinculado, preservando outros metadados',
    async (enabled) => {
      const customer = {
        findFirst: jest.fn().mockResolvedValue({
          id: 'crm-explicito',
          branchId: 'filial-do-cadastro',
          updatedAt: NOW,
          preferences: {
            source: 'PUBLIC_CUSTOMER_PASSWORD',
            phoneVerified: false,
            favorite: 'peixe',
          },
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      };
      const { prisma, account } = fakePrisma({ customer });
      account.findFirst.mockResolvedValue({
        ...profile,
        marketingOptInAt: enabled ? NOW : null,
        crmCustomerId: 'crm-explicito',
        crmCustomer: {
          branchId: 'filial-do-cadastro',
          updatedAt: NOW,
          preferences: {
            source: 'PUBLIC_CUSTOMER_PASSWORD',
            phoneVerified: false,
            favorite: 'peixe',
          },
        },
      });
      const service = new StoreCustomerAccountService(prisma, config());
      await expect(
        service.updateProfile({
          tenantId: 'tenant-a',
          accountId: 'conta-1',
          dto: { marketingOptIn: enabled },
        }),
      ).resolves.toMatchObject({ marketingOptIn: enabled });
      expect(account.updateMany).toHaveBeenCalledWith({
        where: { tenantId: 'tenant-a', id: 'conta-1', erasedAt: null },
        data: {
          marketingOptInAt: enabled ? (expect.any(Date) as unknown) : null,
        },
      });
      expect(customer.updateMany).toHaveBeenCalledWith({
        where: {
          tenantId: 'tenant-a',
          branchId: 'filial-do-cadastro',
          id: 'crm-explicito',
          updatedAt: NOW,
        },
        data: {
          phone: profile.phoneE164,
          preferences: {
            source: 'PUBLIC_CUSTOMER_PASSWORD',
            phoneVerified: false,
            favorite: 'peixe',
            marketingOptIn: enabled,
            // D5: a conta deste teste nao provou o telefone; o espelho no CRM
            // grava a escolha e a marca como nao utilizavel.
            marketingOptInUsable: false,
            marketingConsentAt: enabled
              ? (expect.any(String) as unknown)
              : null,
            marketingRevokedAt: enabled
              ? null
              : (expect.any(String) as unknown),
            marketingNoticeVersion: 'store-offers-v1',
          },
        },
      });
      expect(JSON.stringify(customer.updateMany.mock.calls)).not.toContain(
        'phoneE164',
      );
    },
  );

  it('conta sem CRM salva preferencia sem procurar nem adotar um contato por telefone', async () => {
    const customer = { findFirst: jest.fn(), updateMany: jest.fn() };
    const { prisma, account } = fakePrisma({ customer });
    account.findFirst.mockResolvedValue({
      ...profile,
      marketingOptInAt: null,
      crmCustomerId: null,
      crmCustomer: null,
    });
    await new StoreCustomerAccountService(prisma, config()).updateProfile({
      tenantId: 'tenant-a',
      accountId: 'conta-1',
      dto: { marketingOptIn: false },
    });
    expect(customer.findFirst).not.toHaveBeenCalled();
    expect(customer.updateMany).not.toHaveBeenCalled();
  });

  it('conta apagada ou alheia nao atualiza CRM; conflito de metadata falha dentro da mesma transacao', async () => {
    const customer = {
      findFirst: jest.fn().mockResolvedValue({
        id: 'crm-1',
        branchId: 'branch-1',
        updatedAt: NOW,
        preferences: {},
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    };
    const { prisma, account } = fakePrisma({ customer });
    const service = new StoreCustomerAccountService(prisma, config());
    account.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.updateProfile({
        tenantId: 'outro-tenant',
        accountId: 'conta-1',
        dto: { marketingOptIn: true },
      }),
    ).rejects.toMatchObject({ status: 401 });
    expect(customer.updateMany).not.toHaveBeenCalled();
    account.findFirst.mockResolvedValue({
      ...profile,
      crmCustomerId: 'crm-1',
      crmCustomer: { branchId: 'branch-1', updatedAt: NOW, preferences: {} },
    });
    await expect(
      service.updateProfile({
        tenantId: 'tenant-a',
        accountId: 'conta-1',
        dto: { marketingOptIn: false },
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'CUSTOMER_PREFERENCE_CHANGED' },
    });
  });
});

function fakeTx(
  account: { pointsBalance: number; erasedAt: Date | null } | null,
) {
  const mocks = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    storeCustomerDeviceSession: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    storeCustomerBranchContact: { findMany: jest.fn().mockResolvedValue([]) },
    storeCustomerAuthToken: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    storeCustomerAccount: {
      findFirst: jest.fn().mockResolvedValue(
        account
          ? {
              ...account,
              passwordHash: null,
              lastLoginAt: new Date('2020-01-01'),
            }
          : null,
      ),
      updateMany: jest
        .fn<
          Promise<{ count: number }>,
          [{ where: Record<string, unknown>; data: Record<string, unknown> }]
        >()
        .mockResolvedValue({ count: account ? 1 : 0 }),
    },
    storeCustomerSession: {
      updateMany: jest.fn().mockResolvedValue({ count: 2 }),
    },
    storeCustomerAddress: {
      deleteMany: jest.fn().mockResolvedValue({ count: 3 }),
    },
    publicOrderTicket: {
      updateMany: jest.fn().mockResolvedValue({ count: 4 }),
    },
    storeOrderReview: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    loyaltyLedgerEntry: {
      create: jest.fn().mockResolvedValue({ id: 'ledger' }),
    },
  };
  // `client` e o que a rotina recebe; os `jest.fn` ficam expostos como
  // PROPRIEDADES (nao metodos do delegate do Prisma) para as assercoes.
  return { client: mocks as unknown as Prisma.TransactionClient, ...mocks };
}

describe('anonymizeStoreCustomerAccount (rotina compartilhada)', () => {
  it('inactivity sweep rechecks password ownership and a concurrent return under the account lock', async () => {
    for (const account of [
      {
        pointsBalance: 5,
        erasedAt: null,
        passwordHash: 'argon-digest',
        lastLoginAt: new Date('2020-01-01'),
      },
      {
        pointsBalance: 5,
        erasedAt: null,
        passwordHash: null,
        lastLoginAt: NOW,
      },
    ]) {
      const tx = fakeTx(account);
      tx.storeCustomerAccount.findFirst.mockResolvedValue(account);
      await expect(
        anonymizeStoreCustomerAccount(tx.client, {
          tenantId: 'tenant-a',
          accountId: 'account-a',
          now: NOW,
          ledgerKind: 'EXPIRE',
          inactivityCutoff: new Date('2024-01-01'),
        }),
      ).resolves.toMatchObject({ skipped: true });
      expect(tx.storeCustomerAccount.updateMany).not.toHaveBeenCalled();
      expect(tx.storeCustomerDeviceSession.updateMany).not.toHaveBeenCalled();
    }
  });
  it('conta ativa: lapide no telefone (CAS erasedAt: null), nome/opt-in nulos, sessoes revogadas, enderecos fora, tickets desligados, comentarios redigidos, EXPIRE do saldo', async () => {
    const tx = fakeTx({ pointsBalance: 150, erasedAt: null });
    const out = await anonymizeStoreCustomerAccount(tx.client, {
      tenantId: 'tenant-a',
      accountId: 'conta-1',
      now: NOW,
      ledgerKind: 'EXPIRE',
    });
    expect(out).toEqual({
      skipped: false,
      revokedSessions: 2,
      deletedAddresses: 3,
      unlinkedTickets: 4,
      redactedReviews: 1,
      pointsZeroed: 150,
    });
    const claim = tx.storeCustomerAccount.updateMany.mock.calls[0][0];
    expect(claim.where).toEqual({
      tenantId: 'tenant-a',
      id: 'conta-1',
      erasedAt: null,
    });
    expect(claim.data).toMatchObject({
      name: null,
      marketingOptInAt: null,
      preferredBranchId: null,
      pointsBalance: 0,
      erasedAt: NOW,
    });
    // A lapide e a UNICA forma fora do E.164 que o CHECK aceita.
    expect(claim.data.phoneE164).toMatch(/^#[0-9a-f]{15}$/);
    expect(tx.storeCustomerSession.updateMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-a', accountId: 'conta-1', revokedAt: null },
      data: { revokedAt: NOW },
    });
    expect(tx.storeCustomerAddress.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-a', accountId: 'conta-1' },
    });
    expect(tx.publicOrderTicket.updateMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-a', storeCustomerAccountId: 'conta-1' },
      data: { storeCustomerAccountId: null },
    });
    expect(tx.storeOrderReview.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-a',
        accountId: 'conta-1',
        comment: { not: null },
      },
      data: { comment: null, commentRedactedAt: NOW },
    });
    expect(tx.loyaltyLedgerEntry.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant-a',
        accountId: 'conta-1',
        branchId: null,
        deltaPoints: -150,
        kind: 'EXPIRE',
        availableAt: NOW,
      },
      select: { id: true },
    });
  });

  it('saldo zero nao gera linha na razao (o CHECK deltaPoints <> 0); a pedido do titular a linha e ADJUST', async () => {
    const semSaldo = fakeTx({ pointsBalance: 0, erasedAt: null });
    await anonymizeStoreCustomerAccount(semSaldo.client, {
      tenantId: 't',
      accountId: 'c',
      now: NOW,
      ledgerKind: 'ADJUST',
    });
    expect(semSaldo.loyaltyLedgerEntry.create).not.toHaveBeenCalled();

    const titular = fakeTx({ pointsBalance: 7, erasedAt: null });
    await anonymizeStoreCustomerAccount(titular.client, {
      tenantId: 't',
      accountId: 'c',
      now: NOW,
      ledgerKind: 'ADJUST',
    });
    expect(titular.loyaltyLedgerEntry.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'ADJUST',
          deltaPoints: -7,
        }) as unknown,
      }),
    );
  });

  it('conta ja lapide ou inexistente: skipped, NENHUMA escrita', async () => {
    for (const row of [null, { pointsBalance: 10, erasedAt: NOW }]) {
      const tx = fakeTx(row);
      const out = await anonymizeStoreCustomerAccount(tx.client, {
        tenantId: 't',
        accountId: 'c',
        now: NOW,
        ledgerKind: 'EXPIRE',
      });
      expect(out.skipped).toBe(true);
      expect(tx.storeCustomerAccount.updateMany).not.toHaveBeenCalled();
      expect(tx.storeCustomerSession.updateMany).not.toHaveBeenCalled();
      expect(tx.loyaltyLedgerEntry.create).not.toHaveBeenCalled();
    }
  });

  it('perde a corrida do CAS (outro processo anonimizou entre a leitura e a escrita): skipped', async () => {
    const tx = fakeTx({ pointsBalance: 10, erasedAt: null });
    tx.storeCustomerAccount.updateMany.mockResolvedValue({ count: 0 });
    const out = await anonymizeStoreCustomerAccount(tx.client, {
      tenantId: 't',
      accountId: 'c',
      now: NOW,
      ledgerKind: 'EXPIRE',
    });
    expect(out.skipped).toBe(true);
    expect(tx.storeCustomerSession.updateMany).not.toHaveBeenCalled();
  });
});

describe('StoreCustomerAccountService.anonymizeInactiveAccounts (executor de retencao)', () => {
  function withCandidates(candidates: string[]) {
    const tx = fakeTx({ pointsBalance: 0, erasedAt: null });
    const { prisma, account } = fakePrisma({
      $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) =>
        fn(tx.client),
      ),
    });
    account.findMany.mockResolvedValue(candidates.map((id) => ({ id })));
    return { prisma, account, tx };
  }

  it('varre por lastLoginAt < 730 d e erasedAt null, anonimiza cada uma numa transacao propria', async () => {
    const { prisma, account, tx } = withCandidates(['a', 'b']);
    const service = new StoreCustomerAccountService(prisma, config());
    const out = await service.anonymizeInactiveAccounts({
      tenantId: 'tenant-a',
      now: NOW,
    });
    expect(out).toEqual({ scanned: 2, anonymized: 2, failures: 0 });
    expect(account.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-a',
          erasedAt: null,
          passwordHash: null,
          lastLoginAt: {
            lt: new Date(NOW.getTime() - INACTIVITY_ANONYMIZE_AFTER_DAYS * DAY),
          },
        },
      }),
    );
    expect(tx.storeCustomerAccount.updateMany).toHaveBeenCalledTimes(2);
  });

  it('conta ativa (fora do corte) nao aparece na varredura; segunda passagem e no-op', async () => {
    const { prisma, tx } = withCandidates([]);
    const service = new StoreCustomerAccountService(prisma, config());
    await expect(
      service.anonymizeInactiveAccounts({ tenantId: 'tenant-a', now: NOW }),
    ).resolves.toEqual({ scanned: 0, anonymized: 0, failures: 0 });
    expect(tx.storeCustomerAccount.updateMany).not.toHaveBeenCalled();
  });

  it('uma conta que falha nao derruba as outras e conta como failure', async () => {
    const { prisma, tx } = withCandidates(['a', 'b']);
    tx.storeCustomerAccount.findFirst
      .mockRejectedValueOnce(new Error('lock'))
      .mockResolvedValue({
        pointsBalance: 0,
        erasedAt: null,
        passwordHash: null,
        lastLoginAt: new Date('2020-01-01'),
      });
    const service = new StoreCustomerAccountService(prisma, config());
    await expect(
      service.anonymizeInactiveAccounts({ tenantId: 'tenant-a', now: NOW }),
    ).resolves.toEqual({ scanned: 2, anonymized: 1, failures: 1 });
  });
});
