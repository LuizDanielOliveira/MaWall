const MIB = 1024 * 1024;
const KINDS = Object.freeze({ store_logo: 2 * MIB, store_cover: 6 * MIB, product_photo: 4 * MIB, product_video: 50 * MIB });
const TYPES = Object.freeze({ jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', mp4: 'video/mp4', webm: 'video/webm' });
const KEY = /^tenants\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}\/branches\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}\/(store_logo|store_cover|product_photo|product_video)\/[a-z0-9]{16,64}\.(jpg|png|webp|avif|mp4|webm)$/;

function headersFor(request, env) {
  const headers = new Headers({
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Cache-Control': 'no-store',
    'Vary': 'Origin',
  });
  const origin = request.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim());
  if (origin && allowed.includes(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Expose-Headers', 'ETag, Content-Length, Content-Range, Accept-Ranges');
  }
  return headers;
}

function empty(status, headers) { return new Response(null, { status, headers }); }
function etagMatches(value, etag, weak = false) {
  return value.split(',').some(part => {
    const candidate = part.trim();
    return candidate === '*' || (weak ? candidate.replace(/^W\//, '') === etag.replace(/^W\//, '') : candidate === etag && !candidate.startsWith('W/'));
  });
}

function rangeFor(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size || (!match[1] && Number(match[2]) === 0)) return null;
  return { offset: start, length: end - start + 1 };
}

export async function serveMedia(request, env) {
  const headers = headersFor(request, env);
  const url = new URL(request.url);
  // Signed writes go directly to S3; this Worker never accepts credentials or bodies.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
    headers.set('Allow', 'GET, HEAD, OPTIONS');
    return empty(405, headers);
  }
  if (url.search || request.headers.has('Authorization') || request.headers.has('Cookie')) return empty(400, headers);
  const key = url.pathname.slice(1);
  // Direct PUTs land in quarantine. Only the API can promote validated bytes
  // into tenants/...; pending objects must never enter the public cache.
  if (key.startsWith('pending/')) return empty(404, headers);
  const shape = KEY.exec(key);
  if (!shape || (shape[1] === 'product_video') !== TYPES[shape[2]].startsWith('video/')) return empty(404, headers);
  if (request.method === 'OPTIONS') {
    if (!headers.has('Access-Control-Allow-Origin') || !['GET', 'HEAD'].includes(request.headers.get('Access-Control-Request-Method'))) return empty(403, headers);
    const requested = (request.headers.get('Access-Control-Request-Headers') ?? '').toLowerCase().split(',').map(h => h.trim()).filter(Boolean);
    if (requested.some(h => !['range', 'if-none-match', 'if-modified-since', 'if-range'].includes(h))) return empty(403, headers);
    headers.set('Access-Control-Allow-Methods', 'GET, HEAD');
    headers.set('Access-Control-Allow-Headers', 'Range, If-None-Match, If-Modified-Since, If-Range');
    headers.set('Access-Control-Max-Age', '3600');
    return empty(204, headers);
  }
  try {
    const object = await env.MEDIA_BUCKET.head(key);
    if (!object) return empty(404, headers);
    if (object.httpMetadata?.contentType !== TYPES[shape[2]] || !Number.isSafeInteger(object.size) || object.size <= 0 || object.size > KINDS[shape[1]]) return empty(404, headers);
    const modified = Math.floor(object.uploaded.getTime() / 1000) * 1000;
    headers.set('Content-Type', TYPES[shape[2]]);
    headers.set('Content-Disposition', 'inline');
    headers.set('ETag', object.httpEtag);
    headers.set('Last-Modified', new Date(modified).toUTCString());
    headers.set('Accept-Ranges', 'bytes');
    // Avoid cross-origin header contamination in a shared cache. Ordinary img/video
    // requests without Origin may use Workers Cache; CORS responses stay private.
    headers.set('Cache-Control', request.headers.has('Origin') ? 'private, max-age=3600' : 'public, max-age=3600');
    const ifMatch = request.headers.get('If-Match');
    const ifUnmodified = Date.parse(request.headers.get('If-Unmodified-Since') ?? '');
    if ((ifMatch && !etagMatches(ifMatch, object.httpEtag)) || (!ifMatch && Number.isFinite(ifUnmodified) && modified > ifUnmodified)) {
      headers.set('Cache-Control', 'no-store');
      return empty(412, headers);
    }
    const ifNone = request.headers.get('If-None-Match');
    const ifModified = Date.parse(request.headers.get('If-Modified-Since') ?? '');
    if ((ifNone && etagMatches(ifNone, object.httpEtag, true)) || (!ifNone && Number.isFinite(ifModified) && modified <= ifModified)) return empty(304, headers);
    // RFC 9110: Range applies to GET; HEAD describes the full representation.
    let range;
    if (request.method === 'GET' && request.headers.has('Range')) {
      const ifRange = request.headers.get('If-Range');
      const ifRangeDate = Date.parse(ifRange ?? '');
      if (!ifRange || ifRange === object.httpEtag || (Number.isFinite(ifRangeDate) && ifRangeDate >= modified)) {
        range = rangeFor(request.headers.get('Range'), object.size);
        if (!range) {
          headers.set('Content-Range', `bytes */${object.size}`);
          headers.set('Cache-Control', 'no-store');
          return empty(416, headers);
        }
      }
    }
    headers.set('Content-Length', String(range?.length ?? object.size));
    if (request.method === 'HEAD') return empty(200, headers);
    // Tie the stream to the metadata checked above if an object changes concurrently.
    const body = await env.MEDIA_BUCKET.get(key, { onlyIf: { etagMatches: object.etag }, ...(range ? { range } : {}) });
    if (!body || !('body' in body)) {
      headers.delete('Content-Length');
      headers.set('Cache-Control', 'no-store');
      return empty(body ? 412 : 404, headers);
    }
    if (range) {
      headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`);
      // A partial response must never replace the cached complete object.
      headers.set('Cache-Control', 'private, max-age=3600');
    }
    return new Response(body.body, { status: range ? 206 : 200, headers });
  } catch {
    // Do not log keys, request URLs, credentials or storage errors.
    console.error(JSON.stringify({ event: 'media_read_failed' }));
    headers.delete('Content-Length');
    headers.set('Cache-Control', 'no-store');
    return empty(503, headers);
  }
}

export default { fetch: serveMedia };
