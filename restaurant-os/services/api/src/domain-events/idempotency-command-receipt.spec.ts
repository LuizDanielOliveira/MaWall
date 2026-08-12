import {
  decodeIdempotencyCommandReceipt,
  encodeIdempotencyCommandReceipt,
} from './idempotency-command-receipt';

describe('idempotency command receipt', () => {
  it('survives JSON persistence and reload without refetching mutable state', () => {
    const receipt = encodeIdempotencyCommandReceipt('command-1', 2, {
      orderId: 'order-1',
      totalCents: 4_500,
      status: 'CREATED',
      lines: [{ productId: 'burger', quantity: 1 }],
    });
    const reloaded = JSON.parse(JSON.stringify(receipt)) as unknown;

    expect(
      decodeIdempotencyCommandReceipt(reloaded, {
        commandId: 'command-1',
        version: 2,
      }),
    ).toEqual({
      orderId: 'order-1',
      totalCents: 4_500,
      status: 'CREATED',
      lines: [{ productId: 'burger', quantity: 1 }],
    });
  });

  it('rejects a receipt copied from another command or schema version', () => {
    const receipt = encodeIdempotencyCommandReceipt('command-1', 1, {
      ok: true,
    });

    expect(() =>
      decodeIdempotencyCommandReceipt(receipt, {
        commandId: 'command-2',
        version: 1,
      }),
    ).toThrow('IDEMPOTENCY_RECEIPT_INVALID');
    expect(() =>
      decodeIdempotencyCommandReceipt(receipt, {
        commandId: 'command-1',
        version: 2,
      }),
    ).toThrow('IDEMPOTENCY_RECEIPT_INVALID');
  });

  it('rejects non-JSON results before any transaction may commit', () => {
    expect(() =>
      encodeIdempotencyCommandReceipt('command-1', 1, BigInt(42)),
    ).toThrow();
  });
});
