import { lookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { request, type RequestOptions } from 'node:https';
import { isIP } from 'node:net';
import { isPrivateOrReservedAddress } from '../webhooks/webhook-url.policy';

type DownloadErrorCode =
  | 'DOWNLOAD_URL_BLOCKED'
  | 'DOWNLOAD_TIMEOUT'
  | 'DOWNLOAD_TOO_LARGE'
  | 'DOWNLOAD_HTTP_ERROR'
  | 'DOWNLOAD_ENCODING_UNSUPPORTED'
  | 'DOWNLOAD_FAILED';

export class PublicDownloadError extends Error {
  constructor(
    readonly code: DownloadErrorCode,
    readonly status?: number,
  ) {
    // Never include URLs, signed query strings, DNS answers or remote bodies.
    super(code);
    this.name = 'PublicDownloadError';
  }
}

type DownloadDependencies = {
  resolve: (hostname: string) => Promise<LookupAddress[]>;
  request: (
    options: RequestOptions,
    onResponse: (response: IncomingMessage) => void,
  ) => ClientRequest;
};

const dependencies: DownloadDependencies = {
  resolve: (hostname) => lookup(hostname, { all: true, verbatim: true }),
  request,
};

const BODY_BLOCK_BYTES = 64 * 1024;

/** Untrusted downloads: public HTTPS only, pinned DNS, no redirects, bounded body. */
export function downloadPublicHttps(
  value: string,
  limits: { maxBytes: number; timeoutMs: number },
  io: DownloadDependencies = dependencies,
): Promise<{ bytes: Buffer; contentType: string | null }> {
  return requestPublicHttps({ url: value, method: 'GET' }, limits, io);
}

/** Headers and body must come from trusted application code, never a DTO. */
export function requestPublicHttps(
  input: {
    url: string;
    method: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: Buffer;
  },
  limits: { maxBytes: number; timeoutMs: number },
  io: DownloadDependencies = dependencies,
): Promise<{ bytes: Buffer; contentType: string | null }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let req: ClientRequest | undefined;
    let incoming: IncomingMessage | undefined;
    let chunks: Buffer[] = [];
    let block: Buffer | undefined;
    let blockOffset = 0;
    let size = 0;
    const fail = (error: PublicDownloadError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chunks = [];
      block = undefined;
      incoming?.destroy();
      req?.destroy();
      reject(error);
    };
    // One deadline includes DNS, TCP/TLS, headers and every body chunk.
    const timer = setTimeout(
      () => fail(new PublicDownloadError('DOWNLOAD_TIMEOUT')),
      limits.timeoutMs,
    );
    timer.unref?.();

    void (async () => {
      const url = parsePublicHttpsUrl(input.url);
      const hostname = url.hostname.replace(/^\[|\]$/g, '');
      const addresses = isIP(hostname)
        ? [{ address: hostname, family: isIP(hostname) }]
        : await io.resolve(hostname);
      if (settled) return;
      if (
        addresses.length === 0 ||
        addresses.some(
          ({ address, family }) =>
            (family !== 4 && family !== 6) ||
            isPrivateOrReservedAddress(address),
        )
      ) {
        throw new PublicDownloadError('DOWNLOAD_URL_BLOCKED');
      }
      const target = addresses[0];
      req = io.request(
        {
          protocol: 'https:',
          hostname,
          port: 443,
          path: `${url.pathname}${url.search}`,
          method: input.method,
          // A fresh socket must use the address checked above, including SNI
          // and certificate verification for the ORIGINAL hostname.
          agent: false,
          family: target.family,
          ...(isIP(hostname) ? {} : { servername: hostname }),
          lookup: (_hostname, _options, callback) =>
            callback(null, target.address, target.family),
          maxHeaderSize: 16 * 1024,
          headers: { ...input.headers, 'accept-encoding': 'identity' },
        },
        (response) => {
          incoming = response;
          response.once('error', () =>
            fail(new PublicDownloadError('DOWNLOAD_FAILED')),
          );
          if (settled) {
            response.destroy();
            return;
          }
          const status = response.statusCode ?? 0;
          // In particular, never follow a redirect to a new unchecked target.
          if (status < 200 || status >= 300) {
            fail(new PublicDownloadError('DOWNLOAD_HTTP_ERROR', status));
            return;
          }
          const encoding = response.headers['content-encoding'];
          if (encoding && encoding.toLowerCase() !== 'identity') {
            fail(new PublicDownloadError('DOWNLOAD_ENCODING_UNSUPPORTED'));
            return;
          }
          const announced = Number(response.headers['content-length']);
          if (Number.isFinite(announced) && announced > limits.maxBytes) {
            fail(new PublicDownloadError('DOWNLOAD_TOO_LARGE'));
            return;
          }
          response.on('data', (chunk: Buffer) => {
            if (settled) return;
            if (size + chunk.length > limits.maxBytes) {
              fail(new PublicDownloadError('DOWNLOAD_TOO_LARGE'));
              return;
            }
            // HTTP chunk boundaries are attacker-controlled. Retaining each
            // tiny Buffer can exhaust the heap long before the byte cap.
            let offset = 0;
            while (offset < chunk.length) {
              if (!block || blockOffset === block.length) {
                block = Buffer.allocUnsafe(
                  Math.min(BODY_BLOCK_BYTES, limits.maxBytes - size),
                );
                blockOffset = 0;
                chunks.push(block);
              }
              const copied = chunk.copy(block, blockOffset, offset);
              blockOffset += copied;
              offset += copied;
              size += copied;
            }
          });
          response.once('aborted', () =>
            fail(new PublicDownloadError('DOWNLOAD_FAILED')),
          );
          response.once('end', () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({
              bytes: Buffer.concat(chunks, size),
              contentType: response.headers['content-type'] ?? null,
            });
            chunks = [];
            block = undefined;
          });
        },
      );
      req.maxHeadersCount = 100;
      req.once('error', () => fail(new PublicDownloadError('DOWNLOAD_FAILED')));
      req.end(input.body);
    })().catch((error: unknown) =>
      fail(
        error instanceof PublicDownloadError
          ? error
          : new PublicDownloadError('DOWNLOAD_FAILED'),
      ),
    );
  });
}

export function parsePublicHttpsUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new PublicDownloadError('DOWNLOAD_URL_BLOCKED');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    (url.port && url.port !== '443')
  ) {
    throw new PublicDownloadError('DOWNLOAD_URL_BLOCKED');
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(hostname) && isPrivateOrReservedAddress(hostname)) {
    throw new PublicDownloadError('DOWNLOAD_URL_BLOCKED');
  }
  return url;
}
