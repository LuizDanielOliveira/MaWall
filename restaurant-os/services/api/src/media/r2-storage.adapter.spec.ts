import { Readable } from 'node:stream';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { R2StorageAdapter } from './r2-storage.adapter';
import { MediaStorageError } from './media-storage';

const config = {
  accountId: 'test-account',
  bucket: 'catalog-media',
  accessKeyId: 'local-test-key',
  secretAccessKey: 'local-test-secret',
  publicBaseUrl: 'https://media.example.com',
};

function rangedResponse(
  body: Readable,
  overrides: Record<string, unknown> = {},
) {
  return {
    Body: body,
    ContentLength: 4096,
    ContentRange: 'bytes 0-4095/10000',
    ETag: '"v1"',
    $metadata: { httpStatusCode: 206 },
    ...overrides,
  };
}

describe('R2 direct uploads and bounded inspection', () => {
  it('signs content-type and non-overwrite condition, with no checksum for the absent body', async () => {
    // Signing uses explicit fake credentials and has no network operation.
    const adapter = new R2StorageAdapter(config);
    const signed = await adapter.createUploadUrl({
      storageKey: 'tenants/t/branches/b/product_video/file.mp4',
      contentType: 'video/mp4',
    });
    const url = new URL(signed.uploadUrl);
    expect(url.searchParams.get('X-Amz-SignedHeaders')?.split(';')).toEqual(
      expect.arrayContaining(['content-type', 'if-none-match']),
    );
    expect(
      [...url.searchParams.keys()].some((key) =>
        key.toLowerCase().includes('checksum'),
      ),
    ).toBe(false);
    expect(signed.requiredHeaders).toEqual({
      'Content-Type': 'video/mp4',
      'If-None-Match': '*',
    });
    expect(signed.expiresInSeconds).toBe(300);
  });

  it('reads at most4096bytes from the exact object version observed by HEAD', async () => {
    const client = new S3Client({
      region: 'auto',
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    });
    const body = Readable.from([Buffer.alloc(2048, 1), Buffer.alloc(2048, 2)]);
    const send = jest
      .spyOn(client, 'send')
      .mockResolvedValue(rangedResponse(body) as never);
    const result = await new R2StorageAdapter(config, client).readObjectHeader(
      'scoped.mp4',
      { checksum: 'v1', byteSize: 10000 },
    );
    expect(result.byteLength).toBe(4096);
    expect(send).toHaveBeenCalledWith(expect.any(GetObjectCommand));
    expect((send.mock.calls[0][0] as GetObjectCommand).input).toEqual({
      Bucket: 'catalog-media',
      Key: 'scoped.mp4',
      Range: 'bytes=0-4095',
      IfMatch: '"v1"',
    });
    expect(body.destroyed).toBe(true);
    client.destroy();
  });

  it.each([
    { $metadata: { httpStatusCode: 200 } },
    { ContentLength: 10000 },
    { ContentRange: 'bytes 0-4095/10001' },
    { ETag: '"v2"' },
  ])(
    'refuses a provider response that changed or ignored the range: %j',
    async (override) => {
      const client = new S3Client({ region: 'auto' });
      const body = Readable.from([Buffer.alloc(4096)]);
      jest
        .spyOn(client, 'send')
        .mockResolvedValue(rangedResponse(body, override) as never);
      await expect(
        new R2StorageAdapter(config, client).readObjectHeader('scoped.mp4', {
          checksum: 'v1',
          byteSize: 10000,
        }),
      ).rejects.toThrow(MediaStorageError);
      expect(body.destroyed).toBe(true);
      client.destroy();
    },
  );

  it.each([4095, 4097])(
    'refuses a body of%dbytes despite correct response headers',
    async (length) => {
      const client = new S3Client({ region: 'auto' });
      const body = Readable.from([Buffer.alloc(length)]);
      jest
        .spyOn(client, 'send')
        .mockResolvedValue(rangedResponse(body) as never);
      await expect(
        new R2StorageAdapter(config, client).readObjectHeader('scoped.mp4', {
          checksum: 'v1',
          byteSize: 10000,
        }),
      ).rejects.toThrow(MediaStorageError);
      expect(body.destroyed).toBe(true);
      client.destroy();
    },
  );

  it('accepts an object smaller than the range without waiting for4096bytes', async () => {
    const client = new S3Client({ region: 'auto' });
    const body = Readable.from([Buffer.alloc(20)]);
    jest.spyOn(client, 'send').mockResolvedValue(
      rangedResponse(body, {
        ContentLength: 20,
        ContentRange: 'bytes 0-19/20',
      }) as never,
    );
    await expect(
      new R2StorageAdapter(config, client).readObjectHeader('scoped.mp4', {
        checksum: 'v1',
        byteSize: 20,
      }),
    ).resolves.toHaveLength(20);
    client.destroy();
  });

  it('returns a named mismatch when If-Match fails between HEAD and GET', async () => {
    const client = new S3Client({ region: 'auto' });
    jest
      .spyOn(client, 'send')
      .mockRejectedValue({ $metadata: { httpStatusCode: 412 } });
    await expect(
      new R2StorageAdapter(config, client).readObjectHeader('scoped.mp4', {
        checksum: 'v1',
        byteSize: 10000,
      }),
    ).rejects.toThrow(MediaStorageError);
    client.destroy();
  });
});
