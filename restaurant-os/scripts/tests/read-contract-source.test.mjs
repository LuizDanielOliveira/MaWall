import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readFile, readFileSync } from '../lib/read-contract-source.mjs';

test('contratos UTF-8 recebem a mesma fonte em LF e CRLF sem alterar espaços ou literais', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mawall-source-eol-'));
  try {
    const text = 'const ação = "\\r\\n";\n  // conservar espaços  \n';
    writeFileSync(join(dir, 'lf'), text);
    writeFileSync(join(dir, 'crlf'), text.replaceAll('\n', '\r\n'));
    for (const name of ['lf', 'crlf']) {
      assert.equal(readFileSync(join(dir, name)), text);
      assert.equal(await readFile(join(dir, name)), text);
    }
    assert.throws(() => readFileSync(join(dir, 'lf'), null), /REQUIRES_UTF8/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
