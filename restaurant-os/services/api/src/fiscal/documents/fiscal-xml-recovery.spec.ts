import type { FiscalDocument } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import { authorizedXmlFixture } from '../emission/testing/authorized-xml.fixture';
import { validateStoredAuthorization } from './fiscal-xml-recovery';
import type { FiscalXmlStore } from './fiscal-xml-storage';

const scope = { tenantId: 'tenant', branchId: 'branch' };
const document = {
  ...scope,
  id: 'invoice',
  accessKey: '35261011222333000181650010000001231123456789',
  sefazEnvironment: 'HOMOLOGACAO',
  authorizationProtocol: '135260000000001',
  number: 123,
  series: 1,
  totalCents: 2500,
  recipientTaxId: null,
  xmlStorageKey: 'legacy-key',
  xmlSha256: 'a'.repeat(64),
} as FiscalDocument;

describe('legacy authorized XML recovery', () => {
  it('a transport or integrity failure preserves the immutable reference and does not invent quarantine evidence', async () => {
    const prisma = { $transaction: jest.fn() };
    const store = {
      get: jest.fn().mockRejectedValue(new Error('FISCAL_XML_INTEGRITY')),
    };
    await expect(
      validateStoredAuthorization(
        prisma as unknown as PrismaService,
        store as unknown as FiscalXmlStore,
        scope,
        document,
      ),
    ).rejects.toThrow('FISCAL_XML_INTEGRITY');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('valid historical XML needs neither current configuration nor a database write', async () => {
    const prisma = { $transaction: jest.fn() };
    const store = {
      get: jest
        .fn()
        .mockResolvedValue(
          Buffer.from(authorizedXmlFixture({ accessKey: document.accessKey! })),
        ),
    };
    expect(
      await validateStoredAuthorization(
        prisma as unknown as PrismaService,
        store as unknown as FiscalXmlStore,
        scope,
        document,
      ),
    ).toMatchObject({ accessKey: document.accessKey, totalCents: 2500 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a failed compare-and-swap does not clear a newer object or append a false reconciliation', async () => {
    const tx = {
      fiscalDocument: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      fiscalDocumentEvent: { create: jest.fn() },
    };
    const prisma = {
      $transaction: (fn: (client: typeof tx) => unknown) => fn(tx),
    };
    const store = {
      get: jest
        .fn()
        .mockResolvedValue(Buffer.from('<html>legacy failure</html>')),
    };
    expect(
      await validateStoredAuthorization(
        prisma as unknown as PrismaService,
        store as unknown as FiscalXmlStore,
        scope,
        document,
      ),
    ).toBeNull();
    expect(tx.fiscalDocument.updateMany).toHaveBeenCalledWith({
      where: {
        ...scope,
        id: document.id,
        accessKey: document.accessKey,
        xmlStorageKey: document.xmlStorageKey,
        xmlSha256: document.xmlSha256,
      },
      data: { xmlStorageKey: null, xmlSha256: null },
    });
    expect(tx.fiscalDocumentEvent.create).not.toHaveBeenCalled();
  });
});
