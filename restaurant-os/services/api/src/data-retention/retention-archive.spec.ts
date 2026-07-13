import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  decodeRetentionArchiveKey,
  EncryptedRetentionArchiveWriter,
  verifyRetentionArchive,
} from './retention-archive';

describe('encrypted retention archive', () => {
  it('writes no plaintext, authenticates the manifest and verifies every row', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'mawall-retention-'));
    const key = randomBytes(32);
    try {
      const writer = await EncryptedRetentionArchiveWriter.create({
        outputDirectory: directory,
        encryptionKey: key,
        keyVersion: 'test-v1',
        policyVersion: 'test-policy',
        tenantId: 'tenant-test',
        dataClass: 'AI_RAW',
        cutoffByResource: {
          'ai-prompt-log': '2026-06-13T00:00:00.000Z',
        },
        now: new Date('2026-07-13T00:00:00.000Z'),
      });
      await writer.append({
        resource: 'ai-prompt-log',
        id: 'row-1',
        retentionTimestamp: '2026-05-01T00:00:00.000Z',
        recordJson: '{"id":"row-1","input":{"secret":"segredo-nao-vazar"}}',
      });

      const archived = await writer.finishVerified();
      const ciphertext = await readFile(archived.archivePath);
      expect(ciphertext.includes(Buffer.from('segredo-nao-vazar'))).toBe(false);
      expect(archived.manifest.rowCount).toBe(1);
      expect(archived.verifiedRows).toBe(1);

      const verified = await verifyRetentionArchive(archived.manifestPath, key);
      expect(verified.verifiedRows).toBe(1);
      await expect(
        verifyRetentionArchive(archived.manifestPath, randomBytes(32)),
      ).rejects.toThrow();
    } finally {
      key.fill(0);
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('requires a canonical 32-byte base64 key', () => {
    const key = randomBytes(32);
    expect(decodeRetentionArchiveKey(key.toString('base64'))).toEqual(key);
    expect(() => decodeRetentionArchiveKey(undefined)).toThrow();
    expect(() => decodeRetentionArchiveKey('c2hvcnQ=')).toThrow();
  });
});
