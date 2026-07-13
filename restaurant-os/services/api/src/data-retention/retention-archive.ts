import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import {
  isRetentionDataClass,
  type RetentionDataClass,
} from './retention-policy';

const MAGIC = Buffer.from('MWRET001', 'ascii');
const HEADER_PREFIX_BYTES = MAGIC.length + 4;
const AUTH_TAG_BYTES = 16;
const MAX_HEADER_BYTES = 1024 * 1024;
const MAX_NDJSON_LINE_BYTES = 64 * 1024 * 1024;

export type RetentionArchiveHeader = {
  format: 'mw-retention-archive-v1';
  algorithm: 'aes-256-gcm';
  policyVersion: string;
  tenantId: string;
  branchId: string | null;
  dataClass: RetentionDataClass;
  createdAt: string;
  keyVersion: string;
  ivBase64: string;
  cutoffByResource: Record<string, string>;
};

export type RetentionArchiveManifest = {
  format: 'mw-retention-manifest-v1';
  archiveFile: string;
  sha256: string;
  bytes: number;
  rowCount: number;
  resourceCounts: Record<string, number>;
  authTagBytes: number;
  header: RetentionArchiveHeader;
};

export type RetentionArchiveRecord = {
  resource: string;
  id: string;
  retentionTimestamp: string;
  /** JSON produzido pelo PostgreSQL com row_to_json(...), sem conversao numerica JS. */
  recordJson: string;
};

export type CreateArchiveOptions = {
  outputDirectory: string;
  encryptionKey: Buffer;
  keyVersion: string;
  policyVersion: string;
  tenantId: string;
  branchId?: string | null;
  dataClass: RetentionDataClass;
  cutoffByResource: Record<string, string>;
  now?: Date;
};

export function decodeRetentionArchiveKey(encoded: string | undefined): Buffer {
  if (!encoded) {
    throw new Error(
      'RETENTION_ARCHIVE_KEY_BASE64 is required for archive operations',
    );
  }
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32 || key.toString('base64') !== encoded) {
    throw new Error(
      'RETENTION_ARCHIVE_KEY_BASE64 must be canonical base64 for exactly 32 bytes',
    );
  }
  return key;
}

export class EncryptedRetentionArchiveWriter {
  private readonly cipher;
  private readonly hash = createHash('sha256');
  private readonly resourceCounts = new Map<string, number>();
  private file: FileHandle | null = null;
  private rowCount = 0;
  private bytes = 0;
  private finished = false;
  private finalArchivePath: string | null = null;
  private finalManifestPath: string | null = null;
  private readonly verificationKey: Buffer;

  private constructor(
    readonly header: RetentionArchiveHeader,
    private readonly partialPath: string,
    private readonly archivePath: string,
    private readonly manifestPath: string,
    encryptionKey: Buffer,
  ) {
    this.verificationKey = Buffer.from(encryptionKey);
    this.cipher = createCipheriv(
      header.algorithm,
      encryptionKey,
      Buffer.from(header.ivBase64, 'base64'),
      { authTagLength: AUTH_TAG_BYTES },
    );
  }

  static async create(
    options: CreateArchiveOptions,
  ): Promise<EncryptedRetentionArchiveWriter> {
    if (options.encryptionKey.length !== 32) {
      throw new Error('Retention archive key must contain exactly 32 bytes');
    }
    if (!options.keyVersion.trim()) {
      throw new Error('Retention archive key version is required');
    }

    const outputDirectory = resolve(options.outputDirectory);
    await mkdir(outputDirectory, { recursive: true, mode: 0o700 });

    const now = options.now ?? new Date();
    const iv = randomBytes(12);
    const suffix = randomBytes(6).toString('hex');
    const scope = [
      safePathSegment(options.tenantId),
      options.branchId ? safePathSegment(options.branchId) : 'all-branches',
      options.dataClass.toLowerCase(),
      now.toISOString().replaceAll(':', '-'),
      suffix,
    ].join('_');
    const archivePath = join(outputDirectory, `${scope}.ndjson.enc`);
    const partialPath = `${archivePath}.partial`;
    const manifestPath = `${archivePath}.manifest.json`;
    const header: RetentionArchiveHeader = {
      format: 'mw-retention-archive-v1',
      algorithm: 'aes-256-gcm',
      policyVersion: options.policyVersion,
      tenantId: options.tenantId,
      branchId: options.branchId ?? null,
      dataClass: options.dataClass,
      createdAt: now.toISOString(),
      keyVersion: options.keyVersion,
      ivBase64: iv.toString('base64'),
      cutoffByResource: options.cutoffByResource,
    };
    const writer = new EncryptedRetentionArchiveWriter(
      header,
      partialPath,
      archivePath,
      manifestPath,
      options.encryptionKey,
    );
    try {
      await writer.initialize();
      return writer;
    } catch (error) {
      await writer.abort();
      throw error;
    }
  }

  private async initialize(): Promise<void> {
    this.file = await open(this.partialPath, 'wx', 0o600);
    const headerBytes = Buffer.from(JSON.stringify(this.header), 'utf8');
    if (headerBytes.length > MAX_HEADER_BYTES) {
      throw new Error('Retention archive header is too large');
    }
    const prefix = Buffer.alloc(HEADER_PREFIX_BYTES);
    MAGIC.copy(prefix, 0);
    prefix.writeUInt32BE(headerBytes.length, MAGIC.length);
    this.cipher.setAAD(headerBytes);
    await this.writeArchiveBytes(prefix);
    await this.writeArchiveBytes(headerBytes);
  }

  async append(record: RetentionArchiveRecord): Promise<void> {
    this.assertOpen();
    const raw = record.recordJson.trim();
    if (!raw.startsWith('{') || !raw.endsWith('}')) {
      throw new Error(
        `Archive record ${record.resource}/${record.id} is not a JSON object`,
      );
    }
    // Valida a estrutura, mas preserva o texto original para nao arredondar bigint.
    JSON.parse(raw);
    const metadata = JSON.stringify({
      resource: record.resource,
      id: record.id,
      retentionTimestamp: record.retentionTimestamp,
    });
    const line = `${metadata.slice(0, -1)},"record":${raw}}\n`;
    const encrypted = this.cipher.update(line, 'utf8');
    if (encrypted.length > 0) await this.writeArchiveBytes(encrypted);
    this.rowCount += 1;
    this.resourceCounts.set(
      record.resource,
      (this.resourceCounts.get(record.resource) ?? 0) + 1,
    );
  }

  async finish(): Promise<{
    manifest: RetentionArchiveManifest;
    archivePath: string;
    manifestPath: string;
  }> {
    this.assertOpen();
    const finalCiphertext = this.cipher.final();
    if (finalCiphertext.length > 0) {
      await this.writeArchiveBytes(finalCiphertext);
    }
    await this.writeArchiveBytes(this.cipher.getAuthTag());
    await this.file!.sync();
    await this.file!.close();
    this.file = null;

    const manifest: RetentionArchiveManifest = {
      format: 'mw-retention-manifest-v1',
      archiveFile: basename(this.archivePath),
      sha256: this.hash.digest('hex'),
      bytes: this.bytes,
      rowCount: this.rowCount,
      resourceCounts: Object.fromEntries(this.resourceCounts),
      authTagBytes: AUTH_TAG_BYTES,
      header: this.header,
    };
    const partialManifest = `${this.manifestPath}.partial`;
    await rename(this.partialPath, this.archivePath);
    this.finalArchivePath = this.archivePath;
    await writeFile(partialManifest, `${JSON.stringify(manifest, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    });
    await rename(partialManifest, this.manifestPath);
    this.finalManifestPath = this.manifestPath;
    this.finished = true;
    return {
      manifest,
      archivePath: this.archivePath,
      manifestPath: this.manifestPath,
    };
  }

  async finishVerified(): Promise<{
    manifest: RetentionArchiveManifest;
    archivePath: string;
    manifestPath: string;
    verifiedRows: number;
  }> {
    const result = await this.finish();
    try {
      const verification = await verifyRetentionArchive(
        result.manifestPath,
        this.verificationKey,
      );
      return { ...result, verifiedRows: verification.verifiedRows };
    } finally {
      this.verificationKey.fill(0);
    }
  }

  async abort(): Promise<void> {
    this.verificationKey.fill(0);
    if (this.file) {
      await this.file.close().catch(() => undefined);
      this.file = null;
    }
    await Promise.all([
      rm(this.partialPath, { force: true }),
      this.finalArchivePath
        ? rm(this.finalArchivePath, { force: true })
        : Promise.resolve(),
      this.finalManifestPath
        ? rm(this.finalManifestPath, { force: true })
        : Promise.resolve(),
      rm(`${this.manifestPath}.partial`, { force: true }),
    ]);
  }

  private assertOpen(): void {
    if (!this.file || this.finished) {
      throw new Error('Retention archive writer is not open');
    }
  }

  private async writeArchiveBytes(bytes: Buffer): Promise<void> {
    this.assertOpen();
    let offset = 0;
    while (offset < bytes.length) {
      const result = await this.file!.write(
        bytes,
        offset,
        bytes.length - offset,
      );
      if (result.bytesWritten < 1)
        throw new Error('Unable to write retention archive');
      offset += result.bytesWritten;
    }
    this.hash.update(bytes);
    this.bytes += bytes.length;
  }
}

export async function verifyRetentionArchive(
  manifestPathInput: string,
  encryptionKey: Buffer,
): Promise<{
  manifest: RetentionArchiveManifest;
  verifiedRows: number;
  archivePath: string;
}> {
  if (encryptionKey.length !== 32) {
    throw new Error('Retention archive key must contain exactly 32 bytes');
  }
  const manifestPath = resolve(manifestPathInput);
  const manifest = parseManifest(await readFile(manifestPath, 'utf8'));
  const manifestDirectory = await realpath(dirname(manifestPath));
  const archivePath = resolve(manifestDirectory, manifest.archiveFile);
  if (dirname(archivePath) !== manifestDirectory) {
    throw new Error('Archive manifest contains a path outside its directory');
  }

  const archiveStats = await stat(archivePath);
  if (archiveStats.size !== manifest.bytes) {
    throw new Error('Archive byte length does not match manifest');
  }
  const actualHash = createHash('sha256');
  for await (const chunk of createReadStream(archivePath)) {
    actualHash.update(chunk as Buffer);
  }
  if (actualHash.digest('hex') !== manifest.sha256) {
    throw new Error('Archive SHA-256 does not match manifest');
  }

  const file = await open(archivePath, 'r');
  try {
    const prefix = await readExactly(file, HEADER_PREFIX_BYTES, 0);
    if (!prefix.subarray(0, MAGIC.length).equals(MAGIC)) {
      throw new Error('Unknown retention archive format');
    }
    const headerLength = prefix.readUInt32BE(MAGIC.length);
    if (headerLength < 2 || headerLength > MAX_HEADER_BYTES) {
      throw new Error('Invalid retention archive header length');
    }
    const headerBytes = await readExactly(
      file,
      headerLength,
      HEADER_PREFIX_BYTES,
    );
    const header = parseHeader(headerBytes.toString('utf8'));
    if (JSON.stringify(header) !== JSON.stringify(manifest.header)) {
      throw new Error('Archive header does not match manifest');
    }
    const ciphertextStart = HEADER_PREFIX_BYTES + headerLength;
    const ciphertextEnd = archiveStats.size - AUTH_TAG_BYTES;
    if (ciphertextEnd < ciphertextStart) {
      throw new Error('Retention archive is truncated');
    }
    const tag = await readExactly(file, AUTH_TAG_BYTES, ciphertextEnd);
    const decipher = createDecipheriv(
      header.algorithm,
      encryptionKey,
      Buffer.from(header.ivBase64, 'base64'),
      { authTagLength: AUTH_TAG_BYTES },
    );
    decipher.setAAD(headerBytes);
    decipher.setAuthTag(tag);

    const decoder = new StringDecoder('utf8');
    let carry = '';
    let verifiedRows = 0;
    let position = ciphertextStart;
    const chunkSize = 256 * 1024;
    while (position < ciphertextEnd) {
      const length = Math.min(chunkSize, ciphertextEnd - position);
      const ciphertext = await readExactly(file, length, position);
      position += length;
      carry += decoder.write(decipher.update(ciphertext));
      ({ carry, verifiedRows } = consumeNdjson(carry, verifiedRows));
    }
    carry += decoder.write(decipher.final());
    carry += decoder.end();
    ({ carry, verifiedRows } = consumeNdjson(carry, verifiedRows));
    if (carry.length > 0) {
      throw new Error('Archive contains a truncated NDJSON record');
    }
    if (verifiedRows !== manifest.rowCount) {
      throw new Error('Archive row count does not match manifest');
    }
    return { manifest, verifiedRows, archivePath };
  } finally {
    await file.close();
  }
}

function consumeNdjson(
  value: string,
  initialCount: number,
): { carry: string; verifiedRows: number } {
  let carry = value;
  let verifiedRows = initialCount;
  let newline = carry.indexOf('\n');
  while (newline >= 0) {
    const line = carry.slice(0, newline);
    carry = carry.slice(newline + 1);
    if (line.length > 0) {
      const record = JSON.parse(line) as Record<string, unknown>;
      if (
        typeof record.resource !== 'string' ||
        typeof record.id !== 'string' ||
        typeof record.retentionTimestamp !== 'string' ||
        !record.record ||
        typeof record.record !== 'object'
      ) {
        throw new Error('Archive contains an invalid NDJSON envelope');
      }
      verifiedRows += 1;
    }
    newline = carry.indexOf('\n');
  }
  if (Buffer.byteLength(carry, 'utf8') > MAX_NDJSON_LINE_BYTES) {
    throw new Error('Archive contains an oversized NDJSON record');
  }
  return { carry, verifiedRows };
}

async function readExactly(
  file: FileHandle,
  length: number,
  position: number,
): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const result = await file.read(
      buffer,
      offset,
      length - offset,
      position + offset,
    );
    if (result.bytesRead < 1) throw new Error('Retention archive is truncated');
    offset += result.bytesRead;
  }
  return buffer;
}

function parseManifest(value: string): RetentionArchiveManifest {
  const parsed = JSON.parse(value) as Partial<RetentionArchiveManifest>;
  if (
    parsed.format !== 'mw-retention-manifest-v1' ||
    typeof parsed.archiveFile !== 'string' ||
    basename(parsed.archiveFile) !== parsed.archiveFile ||
    typeof parsed.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(parsed.sha256) ||
    typeof parsed.bytes !== 'number' ||
    !Number.isSafeInteger(parsed.bytes) ||
    parsed.bytes < HEADER_PREFIX_BYTES + AUTH_TAG_BYTES ||
    typeof parsed.rowCount !== 'number' ||
    !Number.isSafeInteger(parsed.rowCount) ||
    parsed.rowCount < 0 ||
    !isValidResourceCounts(parsed.resourceCounts, parsed.rowCount) ||
    parsed.authTagBytes !== AUTH_TAG_BYTES ||
    !parsed.header
  ) {
    throw new Error('Invalid retention archive manifest');
  }
  return parsed as RetentionArchiveManifest;
}

function parseHeader(value: string): RetentionArchiveHeader {
  const parsed = JSON.parse(value) as Partial<RetentionArchiveHeader>;
  if (
    parsed.format !== 'mw-retention-archive-v1' ||
    parsed.algorithm !== 'aes-256-gcm' ||
    typeof parsed.policyVersion !== 'string' ||
    typeof parsed.tenantId !== 'string' ||
    typeof parsed.dataClass !== 'string' ||
    !isRetentionDataClass(parsed.dataClass) ||
    typeof parsed.keyVersion !== 'string' ||
    typeof parsed.ivBase64 !== 'string' ||
    Buffer.from(parsed.ivBase64, 'base64').length !== 12
  ) {
    throw new Error('Invalid retention archive header');
  }
  return parsed as RetentionArchiveHeader;
}

function isValidResourceCounts(value: unknown, expectedTotal: number): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const counts = Object.values(value as Record<string, unknown>);
  return (
    counts.every(
      (count) =>
        typeof count === 'number' && Number.isSafeInteger(count) && count >= 0,
    ) &&
    counts.reduce<number>((sum, count) => sum + Number(count), 0) ===
      expectedTotal
  );
}

function safePathSegment(value: string): string {
  const safe = value.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
  return safe || 'scope';
}
