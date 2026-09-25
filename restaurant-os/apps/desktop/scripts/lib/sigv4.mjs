// AWS Signature Version 4 for single S3 requests (Cloudflare R2 speaks the S3 API).
// Pure and dependency-free so the signing can be tested against AWS's published vector.

import { createHash, createHmac } from 'node:crypto';

const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

/** RFC 3986 encoding as S3 expects it; '/' kept in paths. */
export function encodePath(path) {
  return path.split('/').map((part) => encodeURIComponent(part)
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join('/');
}

/**
 * Returns the headers to send (including Authorization) for one request.
 * `payloadHash` is the hex SHA-256 of the body ('UNSIGNED-PAYLOAD' is not used here).
 */
export function signRequest({ method, host, path, headers = {}, payloadHash, accessKeyId, secretAccessKey,
  region = 'auto', service = 's3', date = new Date() }) {
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const all = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])),
    host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  const names = Object.keys(all).sort();
  const canonical = [method, encodePath(path), '', names.map((n) => `${n}:${all[n]}`).join('\n') + '\n',
    names.join(';'), payloadHash].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), service), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  const { host: _host, ...rest } = all;
  return { ...rest, authorization:
    `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` };
}

export { sha256Hex };
