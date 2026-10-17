import { PublicOrderFiscalService } from './public-order-fiscal.service';
import { PublicOrderFiscalController } from './public-order-fiscal.controller';
import { hashTrackingToken } from './public-order.service';
import { publicOrderFiscalRecipient } from './public-order-fiscal-recipient';

const scope = { tenantId: 'tenant-a', branchId: 'branch-a' };
function fixture() {
  const document = {
    status: 'AUTHORIZED',
    sefazEnvironment: 'HOMOLOGACAO',
    series: 1,
    number: 42,
    recipientTaxId: '12345678909',
    danfeUrl: 'https://api.focusnfe.com.br/receipt.pdf',
    qrCodeUrl: 'http://nfce.fazenda.sp.gov.br/consulta?p=chave',
  };
  const prisma = {
    publicOrderTicket: {
      findFirst: jest.fn().mockResolvedValue({
        orderId: 'order-a',
        channel: 'DELIVERY',
        fiscalRecipientTaxId: '12345678909',
      }),
    },
    branchFiscalProfile: {
      findFirst: jest.fn().mockResolvedValue({ issuanceEnabledAt: new Date() }),
    },
    bill: { findFirst: jest.fn().mockResolvedValue({ id: 'bill-a' }) },
    fiscalDocument: {
      findFirst: jest.fn().mockResolvedValue(document),
    },
  };
  return {
    prisma,
    document,
    service: new PublicOrderFiscalService(prisma as never),
  };
}
describe('nota fiscal no acompanhamento publico', () => {
  it('vincula token, tenant, filial e pedido; projeta apenas recibo e CPF mascarado', async () => {
    const { prisma, service } = fixture();
    const result = await service.read(scope, 'token-hash');
    expect(prisma.publicOrderTicket.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { ...scope, trackingTokenHash: 'token-hash' },
      }),
    );
    expect(prisma.bill.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ...scope, orderId: 'order-a' } }),
    );
    expect(prisma.fiscalDocument.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ...scope, billId: 'bill-a' } }),
    );
    expect(result).toEqual({
      available: true,
      recipient: { kind: 'CPF', display: '***.456.789-**' },
      document: {
        status: 'AUTHORIZED',
        environment: 'HOMOLOGACAO',
        series: 1,
        number: 42,
        danfeUrl: 'https://api.focusnfe.com.br/receipt.pdf',
        consultationUrl: 'http://nfce.fazenda.sp.gov.br/consulta?p=chave',
      },
    });
    expect(JSON.stringify(result)).not.toContain('12345678909');
  });
  it('token errado ou de outra filial/tenant nao consulta contas nem notas', async () => {
    const { prisma, service } = fixture();
    prisma.publicOrderTicket.findFirst.mockResolvedValue(null);
    for (const candidate of [
      scope,
      { ...scope, branchId: 'branch-b' },
      { ...scope, tenantId: 'tenant-b' },
    ]) {
      await expect(
        service.read(candidate, 'wrong-token'),
      ).rejects.toMatchObject({ status: 404 });
    }
    expect(prisma.bill.findFirst).not.toHaveBeenCalled();
    expect(prisma.fiscalDocument.findFirst).not.toHaveBeenCalled();
  });
  it('token individual da mesa nunca abre a nota da conta compartilhada', async () => {
    const { prisma, service } = fixture();
    prisma.publicOrderTicket.findFirst.mockResolvedValue({
      orderId: 'order-a',
      channel: 'DINE_IN',
      fiscalRecipientTaxId: null,
    });
    expect(await service.read(scope, 'hash')).toEqual({
      available: false,
      recipient: null,
      document: null,
    });
    expect(prisma.bill.findFirst).not.toHaveBeenCalled();
  });
  it('sem conta/nota ainda informa CPF salvo e se emissao esta ligada', async () => {
    const { prisma, service } = fixture();
    prisma.bill.findFirst.mockResolvedValue(null);
    expect(await service.read(scope, 'hash')).toEqual({
      available: true,
      recipient: { kind: 'CPF', display: '***.456.789-**' },
      document: null,
    });
    prisma.branchFiscalProfile.findFirst.mockResolvedValue(null);
    expect((await service.read(scope, 'hash')).available).toBe(false);
  });
  it('nota rejeitada nao abre links; URLs com script ou segredo nunca saem', async () => {
    const { prisma, service, document } = fixture();
    prisma.fiscalDocument.findFirst.mockResolvedValue({
      ...document,
      status: 'REJECTED',
    });
    expect((await service.read(scope, 'hash')).document).toMatchObject({
      danfeUrl: null,
      consultationUrl: null,
    });
    prisma.fiscalDocument.findFirst.mockResolvedValue({
      ...document,
      danfeUrl: 'javascript:alert(1)',
      qrCodeUrl: 'https://secret@example.test',
    });
    expect((await service.read(scope, 'hash')).document).toMatchObject({
      danfeUrl: null,
      consultationUrl: null,
    });
  });
  it('controller envia somente SHA-256 do bearer para a consulta', async () => {
    const read = jest
      .fn()
      .mockResolvedValue({ available: false, recipient: null, document: null });
    const controller = new PublicOrderFiscalController({ read } as never);
    await controller.read(scope as never, 'opaque-token');
    expect(read).toHaveBeenCalledWith(scope, hashTrackingToken('opaque-token'));
  });
});
describe('CPF/CNPJ auxiliar de nota', () => {
  it.each([
    ['123.456.789-09', '12345678909'],
    ['11.222.333/0001-81', '11222333000181'],
    ['12.ABC.345/01DE-35', '12ABC34501DE35'],
  ])('normaliza %s', (input, expected) =>
    expect(publicOrderFiscalRecipient(input)).toBe(expected),
  );
  it.each([undefined, null, ''])('ausente permanece opcional (%s)', (input) =>
    expect(publicOrderFiscalRecipient(input)).toBeNull(),
  );
  it.each(['11111111111', '12345678900', '12ABC34501DE36', {}, 12345678909])(
    'recusa invalido antes do provedor',
    (input) =>
      expect(() => publicOrderFiscalRecipient(input)).toThrow(
        'Confira o CPF ou CNPJ da nota fiscal.',
      ),
  );
});
