import type { FiscalDocument } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import { validateAuthorizationXml } from './fiscal-authorization-xml';
import type { FiscalXmlScope, FiscalXmlStore } from './fiscal-xml-storage';

/** No customer data or XML contents enter the append-only recovery journal. */
export async function validateStoredAuthorization(
  prisma: PrismaService,
  store: FiscalXmlStore,
  scope: FiscalXmlScope,
  document: FiscalDocument,
) {
  if (!document.xmlStorageKey || !document.xmlSha256) return null;
  // A transport/hash failure is not proof of invalid fiscal content: preserve
  // the pointer and retry normally instead of quarantining an unavailable file.
  const bytes = await store.get(
    scope,
    document.xmlStorageKey,
    document.xmlSha256,
  );
  try {
    return validateAuthorizationXml(bytes, document);
  } catch {
    await prisma.$transaction(async (tx) => {
      const moved = await tx.fiscalDocument.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: document.id,
          accessKey: document.accessKey,
          xmlStorageKey: document.xmlStorageKey,
          xmlSha256: document.xmlSha256,
        },
        data: { xmlStorageKey: null, xmlSha256: null },
      });
      if (moved.count === 1)
        await tx.fiscalDocumentEvent.create({
          data: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            documentId: document.id,
            type: 'RECONCILED',
            detail: {
              reason: 'XML_IDENTITY_INVALID',
              previousKey: document.xmlStorageKey,
              previousSha256: document.xmlSha256,
            },
          },
        });
    });
    return null;
  }
}
