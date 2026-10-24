import type { PrismaService } from '../../database/prisma.service';
import {
  fiscalContentHash,
  type FiscalCalculationContent,
} from './fiscal-calculation-snapshot';
import { resolveFiscalDocumentCredential } from './fiscal-document-identity';
import { FocusNfeError, type FocusNfceSnapshot } from './focus-nfe.port';

const cnpj = '11222333000181';
const key = `352610${cnpj}650010000000011123456789`;
const scope = { tenantId: 'tenant', branchId: 'branch' };
const document = {
  id: 'document',
  providerRef: `mw${'1'.repeat(32)}`,
  sefazEnvironment: 'HOMOLOGACAO',
  accessKey: key,
  status: 'AUTHORIZED',
};
function snapshot(): FocusNfceSnapshot {
  return {
    ref: document.providerRef,
    status: 'AUTHORIZED',
    accessKey: key,
    sefazStatus: '100',
    sefazMessage: null,
    number: 1,
    series: 1,
    protocol: '123456789012345',
    xmlUrl: null,
    danfeUrl: null,
    cancellationXmlUrl: null,
    qrCodeUrl: null,
    consultUrl: null,
    contingency: { offline: false, confirmed: true },
    rejectionFields: [],
  };
}
function revision() {
  const emitter = {
    cnpj,
    state: 'SP',
    taxRegime: 1,
    sefazEnvironment: 'HOMOLOGACAO' as const,
    serviceFeeMode: 'OTHER_EXPENSES' as const,
    deliveryFeeMode: 'OTHER_EXPENSES' as const,
    residualLineMode: 'OTHER_EXPENSES' as const,
    nonProductLineCodes: null,
  };
  const content: FiscalCalculationContent = {
    schemaVersion: 1,
    rulesVersion: 'test-rules',
    periodId: 'test-period',
    emissionDay: '2026-10-23',
    issuer: {
      companyRef: '123456',
      cnpj,
      state: 'SP',
      taxRegime: 1,
      environment: 'HOMOLOGACAO',
    },
    configuration: {
      profileRevisionId: 'profile',
      categoryRevisionIds: {},
      productRevisionIds: {},
      configurationHash: 'b'.repeat(64),
    },
    factsHash: 'a'.repeat(64),
    totalCents: 100,
    presenceIndicator: 1,
    recipientTaxId: null,
    adjustments: [],
    sale: {
      channel: 'COUNTER',
      origin: 'INTERNAL',
      emitter,
      serviceFeeCents: 0,
      discountCents: 0,
      lines: [
        {
          kind: 'PRODUCT',
          productId: 'product',
          sku: null,
          description: 'Produto',
          quantity: 1,
          totalCents: 100,
          productCodes: null,
          categoryCodes: null,
        },
      ],
      payments: [{ method: 'CASH', amountCents: 100 }],
    },
    body: {
      cnpj_emitente: cnpj,
      presenca_comprador: '1',
      items: [{ valor_bruto: '1.00' }],
      formas_pagamento: [{ forma_pagamento: '01', valor_pagamento: '1.00' }],
    },
  };
  return {
    profileRevisionId: 'profile',
    content,
    contentHash: fiscalContentHash(content),
  };
}
function kit(
  saved: ReturnType<typeof revision> | null = revision(),
  original = document,
) {
  const event = jest.fn().mockResolvedValue({ id: 'event' });
  const sameDocument = jest.fn().mockResolvedValue({ id: document.id });
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    fiscalDocument: { findFirst: sameDocument },
    fiscalDocumentEvent: { create: event },
  };
  const database = {
    fiscalCalculationRevision: {
      findFirst: jest.fn().mockResolvedValue(saved),
    },
    branchFiscalProfile: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ cnpj, issuerCompanyRef: '999999' }),
    },
    $transaction: jest.fn(
      async (work: (transaction: typeof tx) => Promise<void>) => work(tx),
    ),
  };
  const credentials = {
    tokenFor: jest.fn().mockResolvedValue({ token: 'synthetic-private-token' }),
  };
  const issuer = { getNfce: jest.fn().mockResolvedValue(snapshot()) };
  const resolve = () =>
    resolveFiscalDocumentCredential(
      database as unknown as PrismaService,
      credentials,
      issuer,
      scope,
      original,
      'actor',
    );
  return { resolve, database, credentials, issuer, event, sameDocument };
}

describe('original fiscal issuer identity', () => {
  it('uses the saved issuer after the current profile changed, with no fallback lookup', async () => {
    const k = kit();
    expect(await k.resolve()).toMatchObject({ snapshot: null });
    expect(k.credentials.tokenFor).toHaveBeenCalledWith({
      companyRef: '123456',
      expectedCnpj: cnpj,
      environment: 'HOMOLOGACAO',
    });
    expect(k.database.branchFiscalProfile.findUnique).not.toHaveBeenCalled();
    expect(k.issuer.getNfce).not.toHaveBeenCalled();
  });
  it('does not try the current credential when the saved credential is missing', async () => {
    const k = kit();
    k.credentials.tokenFor.mockResolvedValue(null);
    expect(await k.resolve()).toBeNull();
    expect(k.database.branchFiscalProfile.findUnique).not.toHaveBeenCalled();
  });
  it('never falls back to legacy/current identity when the immutable revision hash is invalid', async () => {
    const saved = revision();
    saved.contentHash = 'f'.repeat(64);
    const k = kit(saved);
    await expect(k.resolve()).rejects.toThrow('FISCAL_SNAPSHOT_INVALID');
    expect(k.database.branchFiscalProfile.findUnique).not.toHaveBeenCalled();
    expect(k.credentials.tokenFor).not.toHaveBeenCalled();
  });
  it('rejects a changed document environment before resolving any credential', async () => {
    const k = kit(revision(), { ...document, sefazEnvironment: 'PRODUCAO' });
    await expect(k.resolve()).rejects.toThrow('FISCAL_SNAPSHOT_ISSUER_CHANGED');
    expect(k.credentials.tokenFor).not.toHaveBeenCalled();
  });
  it('does not consult a legacy candidate whose CNPJ differs from the original key', async () => {
    const k = kit(null);
    k.database.branchFiscalProfile.findUnique.mockResolvedValue({
      cnpj: '11444777000161',
      issuerCompanyRef: '999999',
    });
    await expect(k.resolve()).rejects.toThrow('FISCAL_SNAPSHOT_LEGACY_REVIEW');
    expect(k.credentials.tokenFor).not.toHaveBeenCalled();
    expect(k.issuer.getNfce).not.toHaveBeenCalled();
  });
  it('binds legacy identity only after a fresh exact-key consultation and scoped audit CAS', async () => {
    const k = kit(null);
    expect(await k.resolve()).toMatchObject({ snapshot: { accessKey: key } });
    expect(k.issuer.getNfce).toHaveBeenCalledWith(
      expect.any(Object),
      'HOMOLOGACAO',
      document.providerRef,
    );
    expect(k.sameDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          ...scope,
          id: document.id,
          providerRef: document.providerRef,
          accessKey: key,
          status: 'AUTHORIZED',
        }) as unknown,
      }),
    );
    expect(k.event).toHaveBeenCalledWith({
      data: expect.objectContaining({
        ...scope,
        type: 'RECONCILED',
        actorId: 'actor',
        detail: expect.objectContaining({
          issuerIdentityVerified: true,
          source: 'PROVIDER_ACCESS_KEY',
          companyRef: '999999',
          issuerCnpj: cnpj,
        }) as unknown,
      }) as unknown,
    });
    expect(JSON.stringify(k.event.mock.calls)).not.toContain(
      'synthetic-private-token',
    );
  });
  it.each([
    { accessKey: null },
    { accessKey: `352610${cnpj}650010000000021123456789` },
    { ref: 'other' },
    { status: 'PROCESSING' },
  ])('rejects insufficient fresh legacy evidence %j', async (changes) => {
    const k = kit(null);
    k.issuer.getNfce.mockResolvedValue({ ...snapshot(), ...changes });
    await expect(k.resolve()).rejects.toThrow('FISCAL_SNAPSHOT_LEGACY_REVIEW');
    expect(k.event).not.toHaveBeenCalled();
  });
  it('never treats a 404 from a candidate account as proof', async () => {
    const k = kit(null);
    k.issuer.getNfce.mockRejectedValue(new FocusNfeError('NOT_FOUND'));
    await expect(k.resolve()).rejects.toThrow('FISCAL_SNAPSHOT_LEGACY_REVIEW');
    expect(k.event).not.toHaveBeenCalled();
  });
  it('rejects a document identity changed while the provider was consulted', async () => {
    const k = kit(null);
    k.sameDocument.mockResolvedValue(null);
    await expect(k.resolve()).rejects.toThrow('FISCAL_SNAPSHOT_ISSUER_CHANGED');
    expect(k.event).not.toHaveBeenCalled();
  });
});
