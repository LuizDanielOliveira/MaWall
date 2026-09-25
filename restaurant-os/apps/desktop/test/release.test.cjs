'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// AWS's published example ("GET Object", Signature Version 4 in the S3 API reference).
test('SigV4 signing matches the AWS S3 reference vector', async () => {
  const { signRequest, sha256Hex } = await import(pathToFileURL(path.join(__dirname, '../scripts/lib/sigv4.mjs')).href);
  const headers = signRequest({ method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt',
    headers: { Range: 'bytes=0-9' }, payloadHash: sha256Hex(''), accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1',
    date: new Date('2013-05-24T00:00:00Z') });
  assert.equal(headers.authorization, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, '
    + 'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, '
    + 'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  assert.equal(headers['x-amz-date'], '20130524T000000Z');
});

// Publishing order, so a shared link never points at a broken or replaced file.
test('publishing refuses to overwrite a version, checks the public link, and only then moves latest.json', () => {
  const script = fs.readFileSync(path.join(__dirname, '../scripts/publish-release.mjs'), 'utf8');
  const head = script.indexOf("request('HEAD', key)");
  const refuse = script.indexOf('existing.status === 200) fail(');
  const put = script.indexOf("request('PUT', key,");
  const verify = script.indexOf('await verifyPublic(url, bytes, sha256)');
  const manifest = script.indexOf("request('PUT', manifestKey,");
  assert.ok(head > 0 && head < refuse && refuse < put && put < verify && verify < manifest);
  assert.equal(script.match(/request\('PUT'/g).length, 2);
  assert.match(script, /const key = `windows\/\$\{version\}\/\$\{name\}`;/);
  assert.match(script, /'cache-control': 'public, max-age=31536000, immutable'/);
  // Secrets come only from the environment, never from arguments, and are never printed.
  assert.doesNotMatch(script, /process\.argv\.(?!includes\('--dry-run'\))/);
  assert.doesNotMatch(script, /console\.(?:log|error)\([^)]*(?:secretAccessKey|accessKeyId|SECRET)/);
  assert.match(script, /signed: false/);
});
