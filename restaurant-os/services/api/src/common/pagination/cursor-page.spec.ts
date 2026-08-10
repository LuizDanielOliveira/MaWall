import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { OpaqueCursorCodec } from './cursor-page';

const NOW = new Date('2026-08-09T12:00:00.000Z');
const SCOPE = {
  tenantId: 'tenant-a',
  branchId: 'branch-a',
  resource: 'integration-runs',
  connectionId: 'connection-a',
};

function codec() {
  return new OpaqueCursorCodec({
    getOrThrow: () => 'cursor-test-secret-with-more-than-32-bytes',
  } as unknown as ConfigService);
}

describe('OpaqueCursorCodec', () => {
  it('creates a bounded page and preserves the snapshot across pages', () => {
    const subject = codec();
    const request = subject.prepare(
      { pagination: 'cursor', limit: 2 },
      SCOPE,
      NOW,
    );
    const first = subject.page(
      [
        { id: '3', createdAt: new Date('2026-08-09T11:00:00.000Z') },
        { id: '2', createdAt: new Date('2026-08-09T10:00:00.000Z') },
        { id: '1', createdAt: new Date('2026-08-09T09:00:00.000Z') },
      ],
      request,
      (row) => row,
    );

    expect(first.items.map(({ id }) => id)).toEqual(['3', '2']);
    expect(first.hasMore).toBe(true);
    expect(first.asOf).toBe(NOW.toISOString());

    const resumed = subject.prepare(
      { pagination: 'cursor', limit: 2, cursor: first.nextCursor! },
      SCOPE,
      new Date('2026-08-09T12:01:00.000Z'),
    );
    expect(resumed.asOf).toEqual(NOW);
    expect(resumed.after).toEqual({
      id: '2',
      createdAt: new Date('2026-08-09T10:00:00.000Z'),
    });
  });

  it('rejects tampering and reuse by another tenant', () => {
    const subject = codec();
    const request = subject.prepare(
      { pagination: 'cursor', limit: 1 },
      SCOPE,
      NOW,
    );
    const page = subject.page(
      [
        { id: '2', createdAt: new Date('2026-08-09T11:00:00.000Z') },
        { id: '1', createdAt: new Date('2026-08-09T10:00:00.000Z') },
      ],
      request,
      (row) => row,
    );
    const tampered = `${page.nextCursor!.slice(0, -1)}x`;

    expect(() =>
      subject.prepare({ pagination: 'cursor', cursor: tampered }, SCOPE, NOW),
    ).toThrow(BadRequestException);
    expect(() =>
      subject.prepare(
        { pagination: 'cursor', cursor: page.nextCursor! },
        { ...SCOPE, tenantId: 'tenant-b' },
        NOW,
      ),
    ).toThrow(BadRequestException);
  });

  it('rejects cursor pages above the hard maximum', () => {
    expect(() =>
      codec().prepare({ pagination: 'cursor', limit: 101 }, SCOPE, NOW),
    ).toThrow(BadRequestException);
  });
});
