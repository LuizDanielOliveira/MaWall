'use strict';
// External, local-only visual helper. No stdout, writes, network, app state or tokens.
const jsQR = require('./qr-decoder-deps/node_modules/jsqr');
const sharp = require('C:/Users/Luiz/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/sharp');
const { createHash } = require('node:crypto');
const EXPECTED_ORIGIN = 'https://pedir.mawall.com.br';
const EXPECTED_PATH = '/pedir/design';

function inputBytes(image) {
  if (Buffer.isBuffer(image) || image instanceof Uint8Array) return Buffer.from(image);
  if (typeof image === 'string') {
    const match = /^data:image\/(?:png|gif|jpeg|webp);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(image);
    if (match) return Buffer.from(match[1], 'base64');
    if (/^[A-Za-z0-9+/=\r\n]+$/.test(image)) return Buffer.from(image, 'base64');
  }
  if (image && typeof image === 'object' && image.type === 'image' && typeof image.data === 'string') return Buffer.from(image.data, 'base64');
  throw Error('QR_PIXEL_INPUT_REQUIRED');
}

function checkedUrl(value, options = {}) {
  let parsed;
  try { parsed = new URL(value); } catch { throw Error('QR_URL_INVALID'); }
  if (parsed.origin !== (options.origin ?? EXPECTED_ORIGIN) || parsed.pathname !== (options.path ?? EXPECTED_PATH) || parsed.username || parsed.password || parsed.search || !/^#mesa=[A-Za-z0-9_-]{43}$/.test(parsed.hash)) throw Error('QR_STORE_CONTEXT_MISMATCH');
  return parsed.href;
}

/** Decodes only supplied visible image pixels. Keep the returned URL in RAM. */
async function decodeTableQrPixels(image, options = {}) {
  const input = inputBytes(image);
  if (!input.length || input.length > 20 * 1024 * 1024) throw Error('QR_PIXEL_SIZE_INVALID');
  let result;
  try {
    result = await sharp(input, { limitInputPixels: 20_000_000 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const code = jsQR(new Uint8ClampedArray(result.data.buffer, result.data.byteOffset, result.data.length), result.info.width, result.info.height, { inversionAttempts: 'dontInvert' });
    if (!code) throw Error('QR_NOT_READABLE_AT_THIS_PIXEL_RESOLUTION');
    return checkedUrl(code.data, options);
  } finally {
    input.fill(0);
    result?.data.fill(0);
  }
}

/** Safe audit metadata only; never includes the place credential or fragment. */
function tableQrSummary(value, options = {}) {
  const url = new URL(checkedUrl(value, options));
  return {
    origin: url.origin,
    path: url.pathname,
    tokenShapeValid: true,
    tokenHashPrefix: createHash('sha256').update(url.hash.slice(6)).digest('hex').slice(0, 12),
  };
}

module.exports = { decodeTableQrPixels, tableQrSummary };
