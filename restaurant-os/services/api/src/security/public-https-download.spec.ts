import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ClientRequest, IncomingMessage } from 'node:http';
import type { RequestOptions } from 'node:https';
import {
  downloadPublicHttps,
  requestPublicHttps,
} from './public-https-download';

const limits = { maxBytes: 8, timeoutMs: 1_000 };

function harness(
  serve: (response: IncomingMessage & PassThrough) => void = (res) =>
    res.end('image'),
) {
  const response = new PassThrough() as IncomingMessage & PassThrough;
  response.statusCode = 200;
  response.headers = { 'content-type': 'image/png' };
  const req = new EventEmitter() as ClientRequest;
  const destroy = jest.fn(() => req);
  req.destroy = destroy;
  const end = jest.fn<ClientRequest, [Buffer?]>(() => req);
  req.end = end as typeof req.end;
  const resolve = jest.fn(() =>
    Promise.resolve([{ address: '93.184.216.34', family: 4 }]),
  );
  const request = jest.fn(
    (_options: RequestOptions, onResponse: (res: IncomingMessage) => void) => {
      end.mockImplementation(() => {
        queueMicrotask(() => {
          onResponse(response);
          if (!response.destroyed) serve(response);
        });
        return req;
      });
      return req;
    },
  );
  return { response, req, destroy, end, io: { resolve, request } };
}

describe('untrusted public HTTPS downloads', () => {
  it.each([
    'http://example.com/image',
    'file:///etc/passwd',
    'https://user:password@example.com/image',
    'https://example.com:8443/image',
    'https://127.0.0.1/image',
    'https://2130706433/image',
    'https://0x7f000001/image',
    'https://10.0.0.1/image',
    'https://169.254.169.254/latest/meta-data/',
    'https://100.100.100.200/image',
    'https://[::1]/image',
    'https://[::ffff:7f00:1]/image',
    'https://[fe80::1]/image',
    'https://[fd00::1]/image',
  ])('rejects %s before opening a socket', async (url) => {
    const h = harness();
    await expect(downloadPublicHttps(url, limits, h.io)).rejects.toMatchObject({
      code: 'DOWNLOAD_URL_BLOCKED',
    });
    expect(h.io.request).not.toHaveBeenCalled();
  });

  it('rejects a hostname when ANY DNS answer is private', async () => {
    const h = harness();
    h.io.resolve.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ]);
    await expect(
      downloadPublicHttps('https://images.example/file', limits, h.io),
    ).rejects.toMatchObject({ code: 'DOWNLOAD_URL_BLOCKED' });
    expect(h.io.request).not.toHaveBeenCalled();
  });

  it('pins validated DNS while preserving the TLS hostname and signed query', async () => {
    const h = harness();
    const result = await downloadPublicHttps(
      'https://images.example/file?signature=synthetic',
      limits,
      h.io,
    );
    expect(result.bytes.toString()).toBe('image');
    expect(result.contentType).toBe('image/png');
    expect(h.io.resolve).toHaveBeenCalledTimes(1);
    const options = h.io.request.mock.calls[0][0];
    expect(options).toMatchObject({
      hostname: 'images.example',
      servername: 'images.example',
      family: 4,
      agent: false,
      path: '/file?signature=synthetic',
    });
    // A second DNS result would be private; the socket never resolves again.
    h.io.resolve.mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);
    const lookup = options.lookup as (
      host: string,
      options: object,
      callback: (...args: unknown[]) => void,
    ) => void;
    const callback = jest.fn();
    lookup('images.example', {}, callback);
    expect(callback).toHaveBeenCalledWith(null, '93.184.216.34', 4);
    expect(h.io.resolve).toHaveBeenCalledTimes(1);
  });

  it('does not follow redirects, even to a link-local metadata URL', async () => {
    const h = harness();
    h.response.statusCode = 302;
    h.response.headers.location = 'http://169.254.169.254/latest/meta-data/';
    await expect(
      downloadPublicHttps('https://images.example/file', limits, h.io),
    ).rejects.toMatchObject({ code: 'DOWNLOAD_HTTP_ERROR', status: 302 });
    expect(h.io.request).toHaveBeenCalledTimes(1);
    expect(h.response.destroyed).toBe(true);
    expect(h.destroy).toHaveBeenCalled();
  });

  it('rejects announced oversized bodies before reading and closes the socket', async () => {
    const serve = jest.fn();
    const h = harness(serve);
    h.response.headers['content-length'] = '9';
    await expect(
      downloadPublicHttps('https://images.example/file', limits, h.io),
    ).rejects.toMatchObject({ code: 'DOWNLOAD_TOO_LARGE' });
    expect(serve).not.toHaveBeenCalled();
    expect(h.destroy).toHaveBeenCalled();
  });

  it.each([undefined, '1'])(
    'bounds chunked bodies even with length %s',
    async (declared) => {
      const h = harness((res) => {
        res.write(Buffer.alloc(4));
        res.write(Buffer.alloc(5));
        // Deliberately never end: the byte limit must reject immediately.
      });
      h.response.headers['content-length'] = declared;
      await expect(
        downloadPublicHttps('https://images.example/file', limits, h.io),
      ).rejects.toMatchObject({ code: 'DOWNLOAD_TOO_LARGE' });
      expect(h.response.destroyed).toBe(true);
      expect(h.destroy).toHaveBeenCalled();
    },
  );

  it('keeps the absolute timeout alive after headers and partial body', async () => {
    const h = harness((res) => {
      res.write('x');
    });
    await expect(
      downloadPublicHttps(
        'https://images.example/file',
        { ...limits, timeoutMs: 25 },
        h.io,
      ),
    ).rejects.toMatchObject({ code: 'DOWNLOAD_TIMEOUT' });
    expect(h.response.destroyed).toBe(true);
    expect(h.destroy).toHaveBeenCalled();
  });

  it('coalesces tiny HTTP chunks before final assembly without changing the body', async () => {
    const expected = Buffer.alloc(100_000);
    for (let index = 0; index < expected.length; index += 1) {
      expected[index] = index % 251;
    }
    const h = harness((res) => {
      for (let index = 0; index < expected.length; index += 1) {
        res.write(expected.subarray(index, index + 1));
      }
      res.end();
    });
    const concat = jest.spyOn(Buffer, 'concat');
    try {
      const result = await downloadPublicHttps(
        'https://images.example/file',
        { maxBytes: expected.length, timeoutMs: 5_000 },
        h.io,
      );
      expect(result.bytes).toEqual(expected);
      // HTTP framing is attacker-controlled: the final assembly must not retain
      // one Buffer object for each one-byte chunk, even below the byte limit.
      expect(concat).toHaveBeenCalledTimes(1);
      expect(concat.mock.calls[0][0].length).toBeLessThanOrEqual(2);
    } finally {
      concat.mockRestore();
    }
  });

  it('times out DNS and never dispatches after a late resolution', async () => {
    const h = harness();
    let finish!: (value: Array<{ address: string; family: number }>) => void;
    h.io.resolve.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await expect(
      downloadPublicHttps(
        'https://images.example/file',
        { ...limits, timeoutMs: 25 },
        h.io,
      ),
    ).rejects.toMatchObject({ code: 'DOWNLOAD_TIMEOUT' });
    finish([{ address: '93.184.216.34', family: 4 }]);
    await Promise.resolve();
    expect(h.io.request).not.toHaveBeenCalled();
  });

  it('rejects unsolicited transport compression without inflating it', async () => {
    const h = harness();
    h.response.headers['content-encoding'] = 'gzip';
    await expect(
      downloadPublicHttps('https://images.example/file', limits, h.io),
    ).rejects.toMatchObject({ code: 'DOWNLOAD_ENCODING_UNSUPPORTED' });
    expect(h.response.destroyed).toBe(true);
  });

  it('does not leak signed URLs or resolver error messages', async () => {
    const h = harness();
    h.io.resolve.mockRejectedValue(new Error('secret query and internal IP'));
    await expect(
      downloadPublicHttps(
        'https://images.example/file?secret=value',
        limits,
        h.io,
      ),
    ).rejects.toMatchObject({ message: 'DOWNLOAD_FAILED' });
  });

  it('sends a prepared POST once and never forwards credentials on redirect', async () => {
    const h = harness();
    h.response.statusCode = 307;
    h.response.headers.location = 'https://different.example/push';
    const body = Buffer.from('encrypted');
    await expect(
      requestPublicHttps(
        {
          url: 'https://push.example/subscription',
          method: 'POST',
          headers: { authorization: 'synthetic-vapid-token' },
          body,
        },
        limits,
        h.io,
      ),
    ).rejects.toMatchObject({ status: 307 });
    expect(h.io.request).toHaveBeenCalledTimes(1);
    expect(h.io.request.mock.calls[0][0]).toMatchObject({
      method: 'POST',
      hostname: 'push.example',
      headers: { authorization: 'synthetic-vapid-token' },
    });
    expect(h.end).toHaveBeenCalledWith(body);
  });
});
