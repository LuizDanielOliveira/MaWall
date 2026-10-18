import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import {
  FocusNfeError,
  type FiscalIssuerPort,
} from './emission/focus-nfe.port';
import { FiscalEmailService } from './fiscal-email.service';

const user = {
  sub: 'operator',
  tenantId: 'tenant',
  branchId: 'branch',
} as JwtPayload;
const KEY = 'email-test-key';
function setup(status = 'AUTHORIZED', environment = 'HOMOLOGACAO') {
  const document = {
    id: 'document',
    providerRef: 'mw123',
    status,
    sefazEnvironment: environment,
  };
  const prisma = {
    hasAmbientTransaction: jest.fn().mockReturnValue(false),
    fiscalDocument: { findFirst: jest.fn().mockResolvedValue(document) },
    branchFiscalProfile: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ issuerCompanyRef: '42', cnpj: '11222333000181' }),
    },
    fiscalDocumentEvent: { create: jest.fn().mockResolvedValue({}) },
  };
  const issuer = { emailNfce: jest.fn().mockResolvedValue(undefined) };
  const credentials = {
    tokenFor: jest.fn().mockReturnValue({ token: 'fake-company-token' }),
  };
  const idempotency = new IdempotencyService(
    prisma as unknown as PrismaService,
  );
  const run = jest
    .spyOn(idempotency, 'run')
    .mockImplementation((options) => options.handler({ id: 'test-claim' }));
  const service = new FiscalEmailService(
    prisma as unknown as PrismaService,
    issuer as unknown as FiscalIssuerPort,
    credentials,
    idempotency,
  );
  return { service, prisma, issuer, credentials, run };
}

describe('envio da NFC-e por email', () => {
  it('recusa transacao ambiente antes de criar claim ou chamar a Focus', async () => {
    const { service, prisma, issuer, run } = setup();
    prisma.hasAmbientTransaction.mockReturnValue(true);
    await expect(
      service.send(user, 'document', ['cliente@example.com'], KEY),
    ).rejects.toThrow('FISCAL_EMAIL_REQUIRES_DURABLE_CLAIM');
    expect(run).not.toHaveBeenCalled();
    expect(issuer.emailNfce).not.toHaveBeenCalled();
  });

  it('isola filial, usa ambiente da nota e registra apenas quantidade no diario', async () => {
    const { service, prisma, issuer, credentials } = setup(
      'AUTHORIZED',
      'PRODUCAO',
    );
    await expect(
      service.send(
        user,
        'document',
        ['cliente@example.com', 'cliente@example.com'],
        KEY,
      ),
    ).resolves.toEqual({ queued: true });
    expect(prisma.fiscalDocument.findFirst).toHaveBeenCalledWith({
      where: { tenantId: 'tenant', branchId: 'branch', id: 'document' },
    });
    expect(credentials.tokenFor).toHaveBeenCalledWith({
      companyRef: '42',
      environment: 'PRODUCAO',
      expectedCnpj: '11222333000181',
    });
    expect(issuer.emailNfce).toHaveBeenCalledWith(
      { token: 'fake-company-token' },
      'PRODUCAO',
      'mw123',
      ['cliente@example.com'],
    );
    const record = JSON.stringify(prisma.fiscalDocumentEvent.create.mock.calls);
    expect(record).toContain('DANFE_SENT');
    expect(record).not.toContain('cliente@example.com');
    expect(record).not.toContain('fake-company-token');
  });

  it.each(['PENDING', 'PROCESSING', 'REJECTED', 'CONTINGENCY', 'DENIED'])(
    'recusa %s antes de chamar provedor',
    async (status) => {
      const { service, issuer } = setup(status);
      await expect(
        service.send(user, 'document', ['cliente@example.com'], KEY),
      ).rejects.toMatchObject({
        response: { code: 'FISCAL_EMAIL_NOT_AUTHORIZED' },
      });
      expect(issuer.emailNfce).not.toHaveBeenCalled();
    },
  );

  it.each([
    { emails: [] },
    { emails: ['invalido'] },
    { emails: Array<string>(11).fill('a@example.com') },
    { emails: ['x@example.com\r\nBcc: a@example.com'] },
  ])('valida destinatarios antes do banco', async ({ emails }) => {
    const { service, prisma } = setup();
    await expect(
      service.send(user, 'document', emails, KEY),
    ).rejects.toMatchObject({ response: { code: 'FISCAL_EMAIL_INVALID' } });
    expect(prisma.fiscalDocument.findFirst).not.toHaveBeenCalled();
  });

  it('nota de outra filial nao existe e nao envia', async () => {
    const { service, prisma, issuer } = setup();
    prisma.fiscalDocument.findFirst.mockResolvedValue(null);
    await expect(
      service.send(user, 'document', ['cliente@example.com'], KEY),
    ).rejects.toMatchObject({
      response: { code: 'FISCAL_DOCUMENT_NOT_FOUND' },
    });
    expect(issuer.emailNfce).not.toHaveBeenCalled();
  });

  it('resultado incerto nao afirma entrega nem grava sucesso', async () => {
    const { service, issuer, prisma } = setup();
    issuer.emailNfce.mockRejectedValue(new FocusNfeError('UNKNOWN_OUTCOME'));
    await expect(
      service.send(user, 'document', ['cliente@example.com'], KEY),
    ).rejects.toMatchObject({ response: { code: 'FISCAL_EMAIL_UNKNOWN' } });
    expect(prisma.fiscalDocumentEvent.create).not.toHaveBeenCalled();
  });
});
