import { Readable } from 'node:stream';
import { createHash, createHmac } from 'node:crypto';
import {
  CopyObjectCommand,
  GetObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { R2StorageAdapter } from './r2-storage.adapter';
import { MediaStorageError } from './media-storage';

const config = {
  accountId: 'test-account',
  bucket: 'catalog-media',
  accessKeyId: 'local-test-key',
  secretAccessKey: 'local-test-secret',
  publicBaseUrl: 'https://media.example.com',
};

// Independent SigV4 verifier: validates the SDK URL against the actual HTTP
// header values. This is local cryptographic evidence, not an R2 acceptance test.
function signatureFor(url: URL, length: number) {
  const encode = (value: string) =>
    encodeURIComponent(value).replace(
      /[!'()*]/g,
      (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  const query = [...url.searchParams]
    .filter(([key]) => key !== 'X-Amz-Signature')
    .map(([key, value]) => [encode(key), encode(value)])
    .sort(([ak, av], [bk, bv]) =>
      ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0,
    )
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  const names = url.searchParams.get('X-Amz-SignedHeaders')!;
  const headers: Record<string, string> = {
    host: url.host,
    'content-type': 'video/mp4',
    'content-length': String(length),
    'if-none-match': '*',
  };
  const canonical = [
    'PUT',
    url.pathname,
    query,
    names
      .split(';')
      .map((name) => `${name}:${headers[name]}\n`)
      .join(''),
    names,
    'UNSIGNED-PAYLOAD',
  ].join('\n');
  const [, date, region, service, terminal] = url.searchParams
    .get('X-Amz-Credential')!
    .split('/');
  const hmac = (key: string | Buffer, value: string) =>
    createHmac('sha256', key).update(value).digest();
  const key = hmac(
    hmac(hmac(hmac(`AWS4${config.secretAccessKey}`, date), region), service),
    terminal,
  );
  return createHmac('sha256', key)
    .update(
      [
        'AWS4-HMAC-SHA256',
        url.searchParams.get('X-Amz-Date')!,
        `${date}/${region}/${service}/${terminal}`,
        createHash('sha256').update(canonical).digest('hex'),
      ].join('\n'),
    )
    .digest('hex');
}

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
  it('signs exact content-length, content-type and non-overwrite condition', async () => {
    // Signing uses explicit fake credentials and has no network operation.
    const adapter = new R2StorageAdapter(config);
    const signed = await adapter.createUploadUrl({
      storageKey: 'tenants/t/branches/b/product_video/file.mp4',
      contentType: 'video/mp4',
      byteSize: 12345,
    });
    const url = new URL(signed.uploadUrl);
    expect(url.searchParams.get('X-Amz-SignedHeaders')?.split(';')).toEqual(
      expect.arrayContaining([
        'content-type',
        'content-length',
        'if-none-match',
      ]),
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
    expect(signatureFor(url, 12345)).toBe(
      url.searchParams.get('X-Amz-Signature'),
    );
    expect(signatureFor(url, 12346)).not.toBe(
      url.searchParams.get('X-Amz-Signature'),
    );
    expect(signatureFor(url, 0)).not.toBe(
      url.searchParams.get('X-Amz-Signature'),
    );
  });

  it('promotes only the exact inspected quarantine version', async () => {
    const client = new S3Client({ region: 'auto' });
    const send = jest.spyOn(client, 'send').mockResolvedValue({} as never);
    await new R2StorageAdapter(config, client).promoteObject(
      'pending/tenants/t/image.png',
      'tenants/t/image.png',
      'v1',
    );
    expect(send).toHaveBeenCalledWith(expect.any(CopyObjectCommand));
    expect((send.mock.calls[0][0] as CopyObjectCommand).input).toEqual({
      Bucket: 'catalog-media',
      Key: 'tenants/t/image.png',
      CopySource: 'catalog-media/pending/tenants/t/image.png',
      CopySourceIfMatch: '"v1"',
      MetadataDirective: 'COPY',
    });
    client.destroy();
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
