import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import type { FiscalSefazEnvironment } from '../documents/fiscal-document.vocabulary';
import {
  FiscalSnapshotError,
  readFiscalCalculation,
} from './fiscal-calculation-snapshot';
import { isValidCnpj } from '../fiscal-profile-rules';
import type { FiscalIssuerCredentials } from './fiscal-issuer-credentials';
import {
  FocusNfeError,
  type FiscalIssuerPort,
  type FocusNfeCredential,
  type FocusNfceSnapshot,
} from './focus-nfe.port';

/** No current-profile fallback: a different Focus account cannot prove origin. */
export async function loadFiscalDocumentIssuer(
  db: PrismaService | Prisma.TransactionClient,
  scope: { tenantId: string; branchId: string },
  document: { id: string; sefazEnvironment: string; accessKey?: string | null },
): Promise<{
  companyRef: string;
  expectedCnpj: string;
  environment: FiscalSefazEnvironment;
}> {
  const revision = await db.fiscalCalculationRevision.findFirst({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      documentId: document.id,
    },
    orderBy: { sequence: 'desc' },
  });
  if (!revision) throw new FiscalSnapshotError('FISCAL_SNAPSHOT_LEGACY_REVIEW');
  const calculation = readFiscalCalculation(
    revision.content,
    revision.contentHash,
    revision.profileRevisionId,
  );
  const environment = calculation.issuer.environment;
  if (
    (environment !== 'HOMOLOGACAO' && environment !== 'PRODUCAO') ||
    environment !== document.sefazEnvironment ||
    (document.accessKey &&
      document.accessKey.slice(6, 20) !== calculation.issuer.cnpj)
  )
    throw new FiscalSnapshotError('FISCAL_SNAPSHOT_ISSUER_CHANGED');
  return {
    companyRef: calculation.issuer.companyRef,
    expectedCnpj: calculation.issuer.cnpj,
    environment,
  };
}

type IdentityDocument = {
  id: string;
  providerRef: string;
  sefazEnvironment: string;
  accessKey: string | null;
  status: string;
};

/**
 * New documents use immutable issuer evidence. Legacy authorized documents
 * need a fresh read proving the EXACT stored access key before any mutation.
 * A 404, matching CNPJ alone, or the current profile never proves identity.
 * This helper accepts PrismaService, not TransactionClient: no HTTP under locks.
 */
export async function resolveFiscalDocumentCredential(
  db: PrismaService,
  credentials: FiscalIssuerCredentials,
  issuer: Pick<FiscalIssuerPort, 'getNfce'>,
  scope: { tenantId: string; branchId: string },
  document: IdentityDocument,
  actorId: string | null,
): Promise<{
  credential: FocusNfeCredential;
  snapshot: FocusNfceSnapshot | null;
} | null> {
  try {
    const identity = await loadFiscalDocumentIssuer(db, scope, document);
    const credential = await credentials.tokenFor(identity);
    return credential ? { credential, snapshot: null } : null;
  } catch (error) {
    if (
      !(error instanceof FiscalSnapshotError) ||
      error.code !== 'FISCAL_SNAPSHOT_LEGACY_REVIEW'
    )
      throw error;
  }
  const environment = document.sefazEnvironment;
  const accessKey = document.accessKey;
  if (
    (environment !== 'HOMOLOGACAO' && environment !== 'PRODUCAO') ||
    !accessKey ||
    !/^[0-9]{6}[0-9A-Z]{12}[0-9]{2}65[0-9]{22}$/u.test(accessKey) ||
    !['AUTHORIZED', 'CONTINGENCY', 'CANCELLED'].includes(document.status)
  )
    throw new FiscalSnapshotError('FISCAL_SNAPSHOT_LEGACY_REVIEW');
  const cnpj = accessKey.slice(6, 20);
  const profile = await db.branchFiscalProfile.findUnique({
    where: {
      tenantId_branchId: { tenantId: scope.tenantId, branchId: scope.branchId },
    },
    select: { issuerCompanyRef: true, cnpj: true },
  });
  if (!isValidCnpj(cnpj) || profile?.cnpj !== cnpj || !profile.issuerCompanyRef)
    throw new FiscalSnapshotError('FISCAL_SNAPSHOT_LEGACY_REVIEW');
  const credential = await credentials.tokenFor({
    companyRef: profile.issuerCompanyRef,
    expectedCnpj: cnpj,
    environment,
  });
  if (!credential) return null;
  let snapshot: FocusNfceSnapshot;
  try {
    snapshot = await issuer.getNfce(
      credential,
      environment,
      document.providerRef,
    );
  } catch (error) {
    if (error instanceof FocusNfeError && error.kind === 'NOT_FOUND')
      throw new FiscalSnapshotError('FISCAL_SNAPSHOT_LEGACY_REVIEW');
    throw error;
  }
  if (
    snapshot.ref !== document.providerRef ||
    snapshot.accessKey !== accessKey ||
    !['AUTHORIZED', 'CONTINGENCY', 'CANCELLED'].includes(snapshot.status)
  )
    throw new FiscalSnapshotError('FISCAL_SNAPSHOT_LEGACY_REVIEW');
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT "id" FROM "FiscalDocument"
      WHERE "id" = ${document.id} AND "tenantId" = ${scope.tenantId}
        AND "branchId" = ${scope.branchId} FOR UPDATE
    `;
    const same = await tx.fiscalDocument.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id: document.id,
        providerRef: document.providerRef,
        sefazEnvironment: environment,
        accessKey,
        status: document.status,
      },
      select: { id: true },
    });
    if (!same) throw new FiscalSnapshotError('FISCAL_SNAPSHOT_ISSUER_CHANGED');
    await tx.fiscalDocumentEvent.create({
      data: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        documentId: document.id,
        type: 'RECONCILED',
        actorId,
        detail: {
          issuerIdentityVerified: true,
          source: 'PROVIDER_ACCESS_KEY',
          companyRef: profile.issuerCompanyRef,
          issuerCnpj: cnpj,
          environment,
          accessKeyHash: createHash('sha256').update(accessKey).digest('hex'),
        },
      },
    });
  });
  return { credential, snapshot };
}
