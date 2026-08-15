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

  it('encodes handler results that carry Prisma Decimal-like fields', () => {
    // Regressao do 500 de `PUT /floor-maps/:id/layout`: o resultado do handler
    // e a planta relida, cujos FloorObject.x/y/width/height sao Decimal. O
    // receipt precisa armazenar a MESMA projecao JSON que a resposta HTTP.
    class DecimalLike {
      constructor(private readonly text: string) {}
      toJSON() {
        return this.text;
      }
    }
    const receipt = encodeIdempotencyCommandReceipt('command-1', 1, {
      id: 'map-1',
      version: 2,
      objects: [
        {
          id: 'object-1',
          x: new DecimalLike('80'),
          y: new DecimalLike('100'),
          width: new DecimalLike('86'),
          height: new DecimalLike('86'),
          rotation: new DecimalLike('0'),
        },
      ],
    });

    expect(
      decodeIdempotencyCommandReceipt(receipt, {
        commandId: 'command-1',
        version: 1,
      }),
    ).toEqual({
      id: 'map-1',
      version: 2,
      objects: [
        {
          id: 'object-1',
          x: '80',
          y: '100',
          width: '86',
          height: '86',
          rotation: '0',
        },
      ],
    });
  });
});
