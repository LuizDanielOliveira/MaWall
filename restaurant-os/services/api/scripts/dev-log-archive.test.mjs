import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createDevLogArchive } from './dev-log-archive.mjs';

function fixture(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'mawall-dev-log-'));
  const directory = join(root, 'archive');
  const archive = createDevLogArchive({ directory, ...options });
  t.after(() => {
    archive.close();
    rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    directory,
    archive,
    previousPath: join(directory, 'api-dev.previous.log'),
  };
}

test('archives complete UTF-8 lines in order without adding duplicate newlines', (t) => {
  const { archive } = fixture(t);
  const lines = [
    '{"event":"background_job_completed","job":"integration.sync"}',
    '{"event":"system_scope_entered","reason":"Coordenação"}\n',
    '{"event":"background_job_completed","executed":true}\r\n',
  ];
  for (const line of lines) assert.equal(archive.write(line), true);
  assert.equal(
    readFileSync(archive.filePath, 'utf8'),
    lines.map((line) => (line.endsWith('\n') ? line : `${line}\n`)).join(''),
  );
  if (process.platform !== 'win32') {
    assert.equal(statSync(archive.filePath).mode & 0o777, 0o600);
  }
});

test('restarts append to the existing archive', (t) => {
  const { archive, directory } = fixture(t);
  assert.equal(archive.write('first'), true);
  archive.close();
  const restarted = createDevLogArchive({ directory });
  t.after(() => restarted.close());
  assert.equal(restarted.write('second'), true);
  restarted.close();
  assert.equal(readFileSync(archive.filePath, 'utf8'), 'first\nsecond\n');
});

test('counts bytes and rotates only when the next whole line exceeds the boundary', (t) => {
  const { archive, previousPath } = fixture(t, { maxBytes: 5 });
  assert.equal(archive.write('á'), true);
  assert.equal(archive.write('b'), true);
  assert.equal(statSync(archive.filePath).size, 5);
  assert.equal(existsSync(previousPath), false);
  assert.equal(archive.write('c'), true);
  assert.equal(readFileSync(previousPath, 'utf8'), 'á\nb\n');
  assert.equal(readFileSync(archive.filePath, 'utf8'), 'c\n');
});

test('repeated rotation retains two bounded files and leaves unrelated files alone', (t) => {
  const { archive, directory, previousPath } = fixture(t, { maxBytes: 6 });
  mkdirSync(directory, { recursive: true });
  const unrelatedPath = join(directory, 'keep.log');
  writeFileSync(unrelatedPath, 'keep me');
  for (let index = 0; index < 20; index += 1) {
    assert.equal(archive.write(String(index).padStart(2, '0')), true);
    assert.ok(statSync(archive.filePath).size <= 6);
    if (existsSync(previousPath)) assert.ok(statSync(previousPath).size <= 6);
  }
  assert.equal(readFileSync(previousPath, 'utf8'), '16\n17\n');
  assert.equal(readFileSync(archive.filePath, 'utf8'), '18\n19\n');
  assert.equal(readFileSync(unrelatedPath, 'utf8'), 'keep me');
});

test('preserves an oversized individual line without splitting or truncating it', (t) => {
  const { archive, previousPath } = fixture(t, { maxBytes: 5 });
  const line = 'a complete line larger than the nominal size';
  assert.equal(archive.write(line), true);
  assert.equal(readFileSync(archive.filePath, 'utf8'), `${line}\n`);
  assert.equal(archive.write('next'), true);
  assert.equal(readFileSync(previousPath, 'utf8'), `${line}\n`);
  assert.equal(readFileSync(archive.filePath, 'utf8'), 'next\n');
});

test('a real directory error permanently returns false and reports only once without error details', (t) => {
  const reports = [];
  const { archive, directory } = fixture(t, {
    onError: (...args) => {
      reports.push(args);
      throw new Error('reporting failed');
    },
  });
  writeFileSync(directory, 'this is a file');
  assert.equal(archive.write('must stay visible'), false);
  rmSync(directory);
  mkdirSync(directory);
  assert.equal(archive.write('must still stay visible'), false);
  archive.close();
  archive.close();
  assert.deepEqual(reports, [[]]);
  assert.equal(existsSync(archive.filePath), false);
});

test('a real rotation error preserves the current archive and falls back permanently', (t) => {
  const reports = [];
  const { archive, previousPath } = fixture(t, {
    maxBytes: 6,
    onError: (...args) => reports.push(args),
  });
  assert.equal(archive.write('first'), true);
  mkdirSync(previousPath);
  assert.equal(archive.write('next'), false);
  assert.equal(readFileSync(archive.filePath, 'utf8'), 'first\n');
  assert.equal(statSync(previousPath).isDirectory(), true);
  rmSync(previousPath, { recursive: true });
  assert.equal(archive.write('still visible'), false);
  assert.deepEqual(reports, [[]]);
});

test('close is idempotent and no later line can be mistaken for archived output', (t) => {
  const reports = [];
  const { archive } = fixture(t, { onError: () => reports.push(true) });
  assert.equal(archive.write('saved'), true);
  archive.close();
  archive.close();
  assert.equal(archive.write('not saved'), false);
  assert.equal(readFileSync(archive.filePath, 'utf8'), 'saved\n');
  assert.deepEqual(reports, []);
});
