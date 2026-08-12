import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { schemaIdentity } from '../lib/schema-identity.mjs';

test('schema identity muda com SQL e publica o ultimo head', () => {
  const directory = mkdtempSync(join(tmpdir(), 'mawall-schema-'));
  try {
    for (const [name, sql] of [
      ['20260101000000_base', 'CREATE TABLE base(id text);'],
      ['20260102000000_next', 'ALTER TABLE base ADD COLUMN name text;'],
    ]) {
      const migration = join(directory, name);
      mkdirSync(migration);
      writeFileSync(join(migration, 'migration.sql'), sql);
    }
    const first = schemaIdentity(directory);
    assert.equal(first.migrationHead, '20260102000000_next');
    assert.equal(first.migrationCount, 2);
    assert.match(first.schemaFingerprint, /^sha256:[0-9a-f]{16}$/);

    writeFileSync(
      join(directory, '20260102000000_next', 'migration.sql'),
      'ALTER TABLE base ADD COLUMN label text;',
    );
    assert.notEqual(schemaIdentity(directory).schemaFingerprint, first.schemaFingerprint);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
