import { BadRequestException, NotFoundException } from '@nestjs/common';
import { OrderChannel, OrderOrigin, OrderStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import { renderEnvelopeToEscPos } from '../printing/escpos-documents';
import { encodeCp860 } from '../printing/escpos-encoder';
import { buildOrderReceipt } from './order-receipt';

const user: JwtPayload = {
  sub: 'printer-operator',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'operator@example.test',
};
const branch = {
  name: 'Restaurante',
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

function harness() {
  const order = {
    id: 'abcdef-order',
    code: '#M-123',
    origin: OrderOrigin.INTERNAL,
    channel: OrderChannel.DINE_IN,
    customerName: ' Maria ',
    fulfillmentNote: ' Atendimento no jardim ',
    createdBy: 'original-waiter',
    sentAt: new Date('2026-10-17T01:30:00.000Z'),
    status: OrderStatus.DELIVERED as OrderStatus,
    cancelledAt: null as Date | null,
    session: { table: { code: '12' }, bill: { id: 'fedcba-bill' } },
    bill: null as { id: string } | null,
    items: [
      {
        quantity: 2,
        notes: ' Para a segunda pessoa\nSem embalagem ',
        product: { name: 'Couvert artístico' },
        modifiers: [
          { groupNameSnapshot: 'Área', nameSnapshot: 'Varanda', quantity: 2 },
        ],
      },
    ],
  };
  const mocks = {
    order: { findFirst: jest.fn().mockResolvedValue(order) },
    branch: { findFirst: jest.fn().mockResolvedValue(branch) },
    user: { findUnique: jest.fn().mockResolvedValue({ name: 'João Garçom' }) },
  };
  return {
    order,
    mocks,
    read: (scope = user) =>
      buildOrderReceipt(mocks as unknown as PrismaService, scope, order.id),
  };
}

describe('service order receipt', () => {
  it('identifies the accepted round, original author and cashier destination without payment state', async () => {
    const h = harness();
    const receipt = await h.read();
    expect(receipt.type).toBe('ORDER_RECEIPT');
    expect(receipt.layout).toBe('thermal-80mm');
    expect(receipt.branch).toEqual(branch);
    expect(receipt.data).toEqual({
      orderId: 'abcdef-order',
      receiptCode: 'A-ABCDEF',
      orderCode: '#M-123',
      billId: 'fedcba-bill',
      billCode: 'B-FEDCBA',
      table: '12',
      registeredBy: 'João Garçom',
      origin: 'INTERNAL',
      channelType: 'DINE_IN',
      customerName: 'Maria',
      orderNotes: 'Atendimento no jardim',
      sentAt: '2026-10-17T01:30:00.000Z',
      itemCount: 2,
      items: [
        {
          quantity: 2,
          name: 'Couvert artístico',
          notes: 'Para a segunda pessoa\nSem embalagem',
          modifiers: [{ group: 'Área', name: '2x Varanda' }],
        },
      ],
    });
    expect(receipt.data).not.toHaveProperty('payments');
    expect(receipt.data).not.toHaveProperty('paidCents');
    expect(receipt.data).not.toHaveProperty('totalCents');
    expect(h.mocks.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'original-waiter', tenantId: 'tenant-1' },
      select: { name: true },
    });
  });

  it('queries only sent active manual service lines from this scoped order, never a whole bill', async () => {
    const h = harness();
    await h.read();
    const calls = h.mocks.order.findFirst.mock.calls as unknown[][];
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toMatchObject({
      where: {
        id: 'abcdef-order',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
      },
      select: {
        bill: { select: { id: true } },
        session: {
          select: {
            table: { select: { code: true } },
            bill: { select: { id: true } },
          },
        },
        items: {
          where: {
            tenantId: 'tenant-1',
            branchId: 'branch-1',
            kitchenStationId: null,
            product: { type: 'SERVICE' },
            cancelledAt: null,
            status: { notIn: ['DRAFT', 'QUEUED', 'CANCELLED'] },
            sentAt: { not: null },
          },
          select: {
            modifiers: {
              where: { tenantId: 'tenant-1', branchId: 'branch-1' },
            },
          },
        },
      },
    });
    expect(h.mocks.branch.findFirst).toHaveBeenCalledWith({
      where: { id: 'branch-1', tenantId: 'tenant-1' },
      select: { name: true, timezone: true, currency: true, locale: true },
    });
  });

  it('preserves an unknown original author instead of attributing the order to the printer operator', async () => {
    const h = harness();
    h.mocks.user.findUnique.mockResolvedValue(null);
    expect((await h.read()).data.registeredBy).toBeNull();
  });

  it('uses a direct order bill and no invented table for counter service', async () => {
    const h = harness();
    h.mocks.order.findFirst.mockResolvedValue({
      ...h.order,
      code: null,
      channel: OrderChannel.COUNTER,
      session: null,
      bill: { id: 'direct-bill' },
      customerName: ' ',
      fulfillmentNote: null,
    });
    expect((await h.read()).data).toMatchObject({
      table: null,
      orderCode: '#ABCDEF',
      billId: 'direct-bill',
      billCode: 'B-DIRECT',
      channelType: 'COUNTER',
      customerName: null,
      orderNotes: null,
    });
  });

  it('does not replace the session bill with a direct bill', async () => {
    const h = harness();
    h.order.bill = { id: 'unrelated-direct' };
    expect((await h.read()).data.billId).toBe('fedcba-bill');
  });

  it.each([
    { status: OrderStatus.CANCELLED },
    { cancelledAt: new Date() },
    { status: OrderStatus.DRAFT },
    { sentAt: null },
    { items: [] },
  ])(
    'rejects an unaccepted, cancelled or empty service round: %j',
    async (change) => {
      const h = harness();
      h.mocks.order.findFirst.mockResolvedValue({ ...h.order, ...change });
      await expect(h.read()).rejects.toBeInstanceOf(BadRequestException);
      expect(h.mocks.user.findUnique).not.toHaveBeenCalled();
    },
  );

  it('rejects an order outside the scope without reading author or branch', async () => {
    const h = harness();
    h.mocks.order.findFirst.mockResolvedValue(null);
    await expect(h.read()).rejects.toBeInstanceOf(NotFoundException);
    expect(h.mocks.branch.findFirst).not.toHaveBeenCalled();
    expect(h.mocks.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects a missing active branch before reading any order', async () => {
    const h = harness();
    await expect(h.read({ ...user, branchId: null })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(h.mocks.order.findFirst).not.toHaveBeenCalled();
  });
});

describe('service receipt ESC/POS', () => {
  const encoded = (value: string) =>
    Buffer.from(encodeCp860(value)).toString('latin1');
  it('prints readable provenance and service details without asserting payment', async () => {
    const receipt = await harness().read();
    const text = Buffer.from(renderEnvelopeToEscPos(receipt)).toString(
      'latin1',
    );
    for (const expected of [
      'Comanda de atendimento',
      'MESA 12',
      // A praca agora: "Praça: Caixa" (o "Destino" confundia com endereco).
      'Praça: Caixa',
      'A-ABCDEF',
      '#M-123',
      'Comanda: B-FEDCBA',
      'Origem: Equipe da loja',
      'Registrado por: João Garçom',
      // O nome sai na faixa CLIENTE, em maiusculas (06/11/2026).
      'CLIENTE',
      'MARIA',
      'Atendimento no jardim',
      '2x Couvert artístico',
      '+ Área: 2x Varanda',
      'Obs: Para a segunda pessoa',
      'Sem embalagem',
      'Total de itens',
    ])
      expect(text).toContain(encoded(expected));
    expect(text).not.toMatch(
      /PAGO|QUITAD|R\$|paidCents|orderId|SERVICE|PAYMENT/,
    );
  });

  it.each(['COUNTER', 'TAKEAWAY', 'DELIVERY'] as const)(
    'never labels %s as a table',
    async (channelType) => {
      const receipt = await harness().read();
      receipt.data.channelType = channelType;
      receipt.data.table = null;
      const text = Buffer.from(renderEnvelopeToEscPos(receipt)).toString(
        'latin1',
      );
      expect(text).not.toContain('MESA');
      expect(text).toContain(encoded('Praça: Caixa'));
    },
  );

  it('removes printer control bytes from user supplied provenance and multiline observations', async () => {
    const receipt = await harness().read();
    receipt.data.registeredBy = 'Ana\x1b\x70\x00';
    receipt.data.orderNotes = 'Sem pacote\n\x1dV\x00Conferir';
    receipt.data.items[0].notes = 'Primeira\n\x1b\x70\x00Segunda';
    const bytes = Buffer.from(renderEnvelopeToEscPos(receipt));
    expect(bytes.includes(Buffer.from([0x1b, 0x70, 0x00]))).toBe(false);
    expect(bytes.includes(Buffer.from([0x1d, 0x56, 0x00]))).toBe(false);
    expect(bytes.toString('latin1')).toContain('Primeira\n');
    expect(bytes.toString('latin1')).toContain('Conferir');
  });
});
