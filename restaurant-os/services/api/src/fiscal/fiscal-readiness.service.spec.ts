import type { JwtPayload } from '../auth/auth.types';
import { FiscalReadinessService } from './fiscal-readiness.service';
import {
  DisabledFiscalXmlStore,
  InMemoryFiscalXmlStore,
  buildFiscalXmlKey,
  fiscalXmlSha256,
} from './documents/fiscal-xml-storage';
import { authorizedXmlFixture } from './emission/testing/authorized-xml.fixture';

const USER = {
  sub: 'owner',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as JwtPayload;
const NOW = new Date('2026-10-17T12:00:00Z');
const SCOPE = { tenantId: USER.tenantId, branchId: USER.branchId! };
const PROOF_KEY = '35261011222333000181650010000001231123456789';
const PROOF_XML = Buffer.from(authorizedXmlFixture({ accessKey: PROOF_KEY }));
const PROOF = {
  accessKey: PROOF_KEY,
  sefazEnvironment: 'HOMOLOGACAO',
  authorizationProtocol: '135260000000001',
  number: 123,
  series: 1,
  totalCents: 2500,
  recipientTaxId: null,
  xmlStorageKey: buildFiscalXmlKey({
    scope: SCOPE,
    accessKey: PROOF_KEY,
    kind: 'AUTHORIZATION',
  }),
  xmlSha256: fiscalXmlSha256(PROOF_XML),
};

function setup(environment = 'HOMOLOGACAO', storage = true, proof = false) {
  const profile = {
    cnpj: '11222333000181',
    taxRegime: 1,
    stateRegistration: '123456789',
    legalName: 'Restaurante teste',
    addressStreet: 'Rua teste',
    addressNumber: '1',
    addressDistrict: 'Centro',
    addressPostalCode: '01001000',
    cityIbgeCode: '3550308',
    cityName: 'Sao Paulo',
    state: 'SP',
    nfceSeries: 1,
    sefazEnvironment: environment,
    certificateValidUntil: new Date('2027-10-17T12:00:00Z'),
    issuerCompanyRef: '123',
    issuanceEnabledAt: null,
    serviceFeeMode: 'OTHER_EXPENSES',
    deliveryFeeMode: 'FREIGHT',
    residualLineMode: 'BLOCK',
  };
  const prisma = {
    branchFiscalProfile: {
      findUnique: jest
        .fn<Promise<typeof profile>, []>()
        .mockResolvedValue(profile),
    },
    category: { findMany: jest.fn().mockResolvedValue([]) },
    product: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { id: 'product-1', name: 'Prato', categoryId: null, isActive: true },
        ]),
    },
    categoryFiscalCode: { findMany: jest.fn().mockResolvedValue([]) },
    productFiscalCode: {
      findMany: jest.fn().mockResolvedValue([
        {
          productId: 'product-1',
          ncm: '21069090',
          cfop: '5102',
          csosn: '102',
          origin: 0,
          unit: 'UN',
          source: 'MANUAL',
          confirmedAt: NOW,
          updatedAt: NOW,
        },
      ]),
    },
    fiscalDocument: {
      findMany: jest.fn().mockResolvedValue(proof ? [PROOF] : []),
    },
  };
  const env: Record<string, string> = {
    NFCE_ISSUANCE_ENABLED: 'true',
    NFCE_ISSUANCE_ENV: 'production',
    NFCE_CERTIFICATION_STATE: 'PRODUCTION_CERTIFIED',
  };
  const store = new InMemoryFiscalXmlStore();
  const service = new FiscalReadinessService(
    prisma as never,
    { get: (key: string) => env[key] } as never,
    { tokenFor: () => 'test-only-issuer-token' },
    storage ? store : new DisabledFiscalXmlStore(),
  );
  return { prisma, service, store };
}

describe('prontidao fiscal exige guarda e ensaio antes de producao', () => {
  it('antecipa a atualizacao sem bloquear a ativacao no periodo implementado', async () => {
    const { service } = setup();
    const result = await service.readiness(USER, NOW);
    expect(result.state).toBe('READY_TO_ENABLE');
    expect(result.blockers).toEqual([]);
    expect(result.taxRules).toMatchObject({
      version: 'nfce-rtc-periods-20261023-v2',
      supportedThrough: '2026-12-31',
      changesFrom: '2027-01-01',
      emissionDate: '2026-10-17',
      status: 'UPDATE_DUE',
      owner: 'MAWALL',
    });
  });

  it('distingue publicacao normativa e implementacao sem pedir ao contador parametros de2026', async () => {
    const { service } = setup();
    const result = await service.readiness(
      USER,
      new Date('2027-01-01T12:00:00Z'),
    );
    expect(result.blockers).toContainEqual({
      code: 'RTC_2027_CALCULATION_PENDING',
      owner: 'MAWALL',
    });
    expect(result.state).toBe('NOT_ENABLED');
    expect(result.blockers).toContainEqual({
      code: 'RTC_2027_REGIME_RULES_PENDING',
      owner: 'REGULATOR',
    });
    expect(result.taxRules.status).toBe('BLOCKED');
    expect(result.taxRules.emissionDate).toBe('2027-01-01');
    expect(result.taxRules.rates).toEqual({
      ibsUf: '0.0500',
      ibsMun: '0.0500',
      cbs: null,
    });
    expect(
      result.blockers.some(
        (blocker) => blocker.code === 'TAX_CONFIGURATION_INVALID',
      ),
    ).toBe(false);
  });

  it('filial ja habilitada deixa de estar ENABLED ao vencer a matriz, sem desabilitar o cadastro', async () => {
    const { service, prisma } = setup();
    const profile = await prisma.branchFiscalProfile.findUnique();
    prisma.branchFiscalProfile.findUnique.mockResolvedValue({
      ...profile,
      state: 'AC',
      issuanceEnabledAt: NOW,
    } as never);
    const before = await service.readiness(
      USER,
      new Date('2027-01-01T04:59:59Z'),
    );
    const after = await service.readiness(
      USER,
      new Date('2027-01-01T05:00:00Z'),
    );
    expect(before.state).toBe('ENABLED');
    expect(after.state).toBe('NOT_ENABLED');
    expect(after.cadastroComplete).toBe(true);
    expect(after.profile.issuanceEnabledAt).toEqual(NOW);
    expect(after.blockers).toEqual([
      { code: 'RTC_2027_REGIME_RULES_PENDING', owner: 'REGULATOR' },
      { code: 'RTC_2027_CALCULATION_PENDING', owner: 'MAWALL' },
    ]);
  });

  it('CRT3 identifica CBS sem fonte oficial e conserva metadata sem liberar emissao', async () => {
    const { service, prisma } = setup();
    const profile = await prisma.branchFiscalProfile.findUnique();
    prisma.branchFiscalProfile.findUnique.mockResolvedValue({
      ...profile,
      taxRegime: 3,
    });
    const result = await service.readiness(
      USER,
      new Date('2027-01-01T12:00:00Z'),
    );
    expect(result.blockers).toContainEqual({
      code: 'CBS_REFERENCE_RATE_PENDING',
      owner: 'REGULATOR',
    });
    expect(result.taxRules).toMatchObject({
      periodId: 'RTC_2027_2028',
      contributions: 'ENDED_2027',
      totalComposition: 'RTC_INCLUDED_IN_PRODUCT',
      rates: { ibsUf: '0.0500', ibsMun: '0.0500', cbs: null },
      status: 'BLOCKED',
    });
    expect(result.state).toBe('NOT_ENABLED');
  });
  it('cadastro de codigos sem parametros de calculo bloqueia prontidao e reduz cobertura', async () => {
    const { service, prisma } = setup();
    const profile = await prisma.branchFiscalProfile.findUnique();
    prisma.branchFiscalProfile.findUnique.mockResolvedValue({
      ...profile,
      taxRegime: 3,
      issuanceEnabledAt: NOW,
    });
    prisma.productFiscalCode.findMany.mockResolvedValue([
      {
        productId: 'product-1',
        ncm: '21069090',
        cfop: '5102',
        cstIcms: '00',
        origin: 0,
        unit: 'UN',
        cstIbsCbs: '000',
        cClassTrib: '000001',
        source: 'MANUAL',
        confirmedAt: NOW,
        updatedAt: NOW,
      },
    ] as never);
    const result = await service.readiness(USER, NOW);
    const taxBlocker = result.blockers.find(
      (blocker) => blocker.code === 'TAX_CONFIGURATION_INVALID',
    );
    expect(taxBlocker).toMatchObject({
      code: 'TAX_CONFIGURATION_INVALID',
      count: 1,
      products: [{ productId: 'product-1' }],
    });
    expect(taxBlocker?.products[0].issues).toContainEqual({
      field: 'icmsRate',
      reason: 'TAX_PARAMETER_REQUIRED',
    });
    expect(result.state).not.toBe('ENABLED');
    expect(result.products.covered).toBe(0);
  });

  it('readinessWithin usa o cliente transacional recebido e preserva escopo da filial', async () => {
    const { service, prisma } = setup();
    const tx = {
      ...prisma,
      productFiscalCode: { findMany: jest.fn().mockResolvedValue([]) },
    };
    await service.readinessWithin(
      tx as never,
      { tenantId: USER.tenantId, branchId: USER.branchId! },
      NOW,
    );
    expect(tx.productFiscalCode.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: USER.tenantId, branchId: USER.branchId },
      }),
    );
    expect(prisma.productFiscalCode.findMany).not.toHaveBeenCalled();
  });

  it('homologacao pode ligar antes da primeira nota, com XML configurado', async () => {
    const { service, prisma } = setup();
    const result = await service.readiness(USER, NOW);
    expect(result.blockers).not.toContainEqual({
      code: 'HOMOLOGATION_REQUIRED',
      owner: 'BRANCH',
    });
    expect(result.blockers).not.toContainEqual({
      code: 'XML_STORAGE_UNAVAILABLE',
      owner: 'MAWALL',
    });
    expect(prisma.fiscalDocument.findMany).not.toHaveBeenCalled();
  });

  it('nao permite ligar emissao sem armazenamento privado de XML', async () => {
    const { service } = setup('HOMOLOGACAO', false);
    expect((await service.readiness(USER, NOW)).blockers).toContainEqual({
      code: 'XML_STORAGE_UNAVAILABLE',
      owner: 'MAWALL',
    });
  });

  it('producao sem uma nota de homologacao autorizada e guardada fica bloqueada', async () => {
    const { service, prisma } = setup('PRODUCAO');
    expect((await service.readiness(USER, NOW)).blockers).toContainEqual({
      code: 'HOMOLOGATION_REQUIRED',
      owner: 'BRANCH',
    });
    expect(prisma.fiscalDocument.findMany).toHaveBeenCalledWith({
      where: {
        tenantId: USER.tenantId,
        branchId: USER.branchId,
        sefazEnvironment: 'HOMOLOGACAO',
        status: { in: ['AUTHORIZED', 'CANCELLED'] },
        accessKey: { contains: '11222333000181' },
        authorizationProtocol: { not: null },
        xmlStorageKey: { not: null },
        xmlSha256: { not: null },
      },
      select: {
        accessKey: true,
        sefazEnvironment: true,
        authorizationProtocol: true,
        number: true,
        series: true,
        totalCents: true,
        recipientTaxId: true,
        xmlStorageKey: true,
        xmlSha256: true,
      },
      orderBy: [{ authorizedAt: 'desc' }, { id: 'desc' }],
      take: 5,
    });
  });

  it('aceita a prova guardada da mesma filial e CNPJ', async () => {
    const { service, store } = setup('PRODUCAO', true, true);
    await store.put(SCOPE, PROOF.xmlStorageKey, PROOF_XML);
    expect((await service.readiness(USER, NOW)).blockers).not.toContainEqual({
      code: 'HOMOLOGATION_REQUIRED',
      owner: 'BRANCH',
    });
  });

  it.each([
    ['HTML legado', Buffer.from('<html>gateway error</html>')],
    [
      'XML de outra nota',
      Buffer.from(
        authorizedXmlFixture({
          accessKey: PROOF_KEY.replace('00000123', '00000124'),
        }),
      ),
    ],
  ])(
    'nao libera producao por uma referencia a %s, mesmo com hash correto',
    async (_, bytes) => {
      const { service, prisma, store } = setup('PRODUCAO', true, true);
      const saved = await store.put(SCOPE, PROOF.xmlStorageKey, bytes);
      prisma.fiscalDocument.findMany.mockResolvedValue([
        { ...PROOF, xmlSha256: saved.sha256 },
      ]);
      const result = await service.readiness(USER, NOW);
      expect(result.state).toBe('NOT_ENABLED');
      expect(result.blockers).toContainEqual({
        code: 'HOMOLOGATION_REQUIRED',
        owner: 'BRANCH',
      });
      expect(await store.get(SCOPE, saved.key, saved.sha256)).toEqual(bytes);
    },
  );

  it('nao libera producao quando a referencia existe mas os bytes nao estao disponiveis', async () => {
    const { service } = setup('PRODUCAO', true, true);
    expect((await service.readiness(USER, NOW)).blockers).toContainEqual({
      code: 'HOMOLOGATION_REQUIRED',
      owner: 'BRANCH',
    });
  });

  it('uma prova valida posterior a uma invalida continua liberando producao', async () => {
    const { service, prisma, store } = setup('PRODUCAO', true, true);
    await store.put(SCOPE, PROOF.xmlStorageKey, PROOF_XML);
    prisma.fiscalDocument.findMany.mockResolvedValue([
      { ...PROOF, xmlSha256: '0'.repeat(64) },
      PROOF,
    ]);
    const result = await service.readiness(USER, NOW);
    expect(result.state).toBe('READY_TO_ENABLE');
    expect(result.blockers).toEqual([]);
  });

  it('uma prova valida nao espera o timeout de outro objeto indisponivel', async () => {
    const { service, prisma, store } = setup('PRODUCAO', true, true);
    await store.put(SCOPE, PROOF.xmlStorageKey, PROOF_XML);
    prisma.fiscalDocument.findMany.mockResolvedValue([
      { ...PROOF, xmlSha256: '0'.repeat(64) },
      PROOF,
    ]);
    let failPending!: (reason: Error) => void;
    const pending = new Promise<Buffer>((_, reject) => {
      failPending = reject;
    });
    const get = store.get.bind(store);
    jest
      .spyOn(store, 'get')
      .mockImplementation((scope, key, hash) =>
        hash === '0'.repeat(64) ? pending : get(scope, key, hash),
      );
    try {
      expect((await service.readiness(USER, NOW)).state).toBe(
        'READY_TO_ENABLE',
      );
    } finally {
      failPending(new Error('FISCAL_XML_UNAVAILABLE'));
    }
  });
});
