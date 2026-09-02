import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import { parseStrictZip, StrictZipError } from "../lib/strict-zip.mjs";

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const DATA_DESCRIPTOR_SIGNATURE = 0x08074b50;
const EOCD_SIGNATURE = 0x06054b50;
const UTF8 = 0x0800;

test("abre store/deflate, ignora diretorios e autentica archive e arquivos", () => {
  const stored = Buffer.from("stored-body");
  const deflated = Buffer.from("deflated-body".repeat(8));
  const { bytes } = makeZip([
    { name: "reports/", data: Buffer.alloc(0), method: 0 },
    { name: "reports/stored.txt", data: stored, method: 0 },
    { name: "reports/deflated.txt", data: deflated, method: 8 },
  ]);

  const parsed = parseStrictZip(new Uint8Array(bytes));

  assert.deepEqual(
    [...parsed.files.keys()],
    ["reports/stored.txt", "reports/deflated.txt"],
  );
  assert.deepEqual(parsed.files.get("reports/stored.txt"), stored);
  assert.deepEqual(parsed.files.get("reports/deflated.txt"), deflated);
  assert.equal(parsed.entryCount, 3);
  assert.equal(parsed.fileCount, 2);
  assert.equal(parsed.uncompressedBytes, stored.length + deflated.length);
  assert.equal(parsed.sha256, digest(bytes));
  assert.equal(parsed.fileSha256.get("reports/deflated.txt"), digest(deflated));
});

test("recusa traversal, paths absolutos, drive paths e separador Windows", () => {
  const cases = [
    ["../escape.txt", "STRICT_ZIP_PATH_TRAVERSAL"],
    ["safe/../escape.txt", "STRICT_ZIP_PATH_TRAVERSAL"],
    ["/absolute.txt", "STRICT_ZIP_PATH_ABSOLUTE"],
    ["C:/drive.txt", "STRICT_ZIP_PATH_ABSOLUTE"],
    ["safe\\windows.txt", "STRICT_ZIP_PATH_SEPARATOR"],
    ["safe//empty.txt", "STRICT_ZIP_PATH_TRAVERSAL"],
  ];

  for (const [name, code] of cases) {
    const { bytes } = makeZip([{ name, data: Buffer.from("x") }]);
    expectCode(() => parseStrictZip(bytes), code);
  }
});

test("recusa nomes duplicados e colisao arquivo/diretorio", () => {
  expectCode(
    () =>
      parseStrictZip(
        makeZip([
          { name: "same.txt", data: Buffer.from("a") },
          { name: "same.txt", data: Buffer.from("b") },
        ]).bytes,
      ),
    "STRICT_ZIP_DUPLICATE_NAME",
  );

  expectCode(
    () =>
      parseStrictZip(
        makeZip([
          { name: "node", data: Buffer.from("file") },
          { name: "node/child.txt", data: Buffer.from("child") },
        ]).bytes,
      ),
    "STRICT_ZIP_PATH_COLLISION",
  );
});

test("recusa criptografia e aceita somente data descriptor assinado e exato", () => {
  const encrypted = makeZip([
    { name: "encrypted.txt", data: Buffer.from("x"), flags: UTF8 | 0x0001 },
  ]).bytes;
  expectCode(
    () => parseStrictZip(encrypted),
    "STRICT_ZIP_ENCRYPTED_UNSUPPORTED",
  );

  const descriptorBody = Buffer.from("descriptor-body".repeat(8));
  const descriptor = makeZip([
    {
      name: "descriptor.txt",
      data: descriptorBody,
      flags: UTF8 | 0x0008,
    },
  ]).bytes;
  assert.deepEqual(
    parseStrictZip(descriptor).files.get("descriptor.txt"),
    descriptorBody,
  );

  for (const entry of [
    { descriptorSignature: 0, flags: UTF8 | 0x0008 },
    { descriptorCrc: 0, flags: UTF8 | 0x0008 },
    { descriptorCompressedSize: 0, flags: UTF8 | 0x0008 },
    { descriptorUncompressedSize: 0, flags: UTF8 | 0x0008 },
    { emitDescriptor: false, flags: UTF8 | 0x0008 },
  ]) {
    const invalid = makeZip([
      { name: "descriptor.txt", data: descriptorBody, ...entry },
    ]).bytes;
    expectCode(
      () => parseStrictZip(invalid),
      "STRICT_ZIP_DATA_DESCRIPTOR_INVALID",
    );
  }

  const descriptorWithPopulatedLocalHeader = makeZip([
    {
      name: "descriptor.txt",
      data: descriptorBody,
      flags: UTF8 | 0x0008,
      localCrc: crc32(descriptorBody),
    },
  ]).bytes;
  expectCode(
    () => parseStrictZip(descriptorWithPopulatedLocalHeader),
    "STRICT_ZIP_LOCAL_HEADER_MISMATCH",
  );
});

test("recusa ZIP64 por sentinela ou extra field", () => {
  const sentinel = makeZip([{ name: "file.txt", data: Buffer.from("x") }]);
  sentinel.bytes.writeUInt16LE(0xffff, sentinel.eocdOffset + 10);
  expectCode(
    () => parseStrictZip(sentinel.bytes),
    "STRICT_ZIP_ZIP64_UNSUPPORTED",
  );

  const zip64Extra = extraField(0x0001, Buffer.alloc(0));
  const withExtra = makeZip([
    {
      name: "file.txt",
      data: Buffer.from("x"),
      localExtra: zip64Extra,
      centralExtra: zip64Extra,
    },
  ]).bytes;
  expectCode(() => parseStrictZip(withExtra), "STRICT_ZIP_ZIP64_UNSUPPORTED");
});

test("recusa archives multi-disk", () => {
  const { bytes } = makeZip([{ name: "file.txt", data: Buffer.from("x") }], {
    diskNumber: 1,
  });
  expectCode(() => parseStrictZip(bytes), "STRICT_ZIP_MULTIDISK_UNSUPPORTED");
});

test("recusa symlink e outros tipos Unix especiais", () => {
  const symlink = makeZip([
    {
      name: "link",
      data: Buffer.from("target"),
      method: 0,
      externalAttributes: unixAttributes(0o120777),
    },
  ]).bytes;
  expectCode(() => parseStrictZip(symlink), "STRICT_ZIP_SYMLINK_UNSUPPORTED");

  const fifo = makeZip([
    {
      name: "fifo",
      data: Buffer.alloc(0),
      method: 0,
      externalAttributes: unixAttributes(0o010644),
    },
  ]).bytes;
  expectCode(() => parseStrictZip(fifo), "STRICT_ZIP_FILE_TYPE_UNSUPPORTED");
});

test("central directory e local header precisam concordar byte a byte", () => {
  const methodMismatch = makeZip([
    {
      name: "file.txt",
      data: Buffer.from("body"),
      method: 8,
      localMethod: 0,
    },
  ]).bytes;
  expectCode(
    () => parseStrictZip(methodMismatch),
    "STRICT_ZIP_LOCAL_HEADER_MISMATCH",
  );

  const nameMismatch = makeZip([
    {
      name: "file.txt",
      localName: "evil.txt",
      data: Buffer.from("body"),
    },
  ]).bytes;
  expectCode(
    () => parseStrictZip(nameMismatch),
    "STRICT_ZIP_LOCAL_HEADER_MISMATCH",
  );
});

test("recusa CRC e tamanho descompactado divergentes", () => {
  const body = Buffer.from("verified-body");
  const crcMismatch = makeZip([
    { name: "file.txt", data: body, crc: (crc32(body) ^ 1) >>> 0 },
  ]).bytes;
  expectCode(() => parseStrictZip(crcMismatch), "STRICT_ZIP_CRC_MISMATCH");

  const sizeMismatch = makeZip([
    { name: "file.txt", data: body, uncompressedSize: body.length + 1 },
  ]).bytes;
  expectCode(() => parseStrictZip(sizeMismatch), "STRICT_ZIP_SIZE_MISMATCH");
});

test("recusa deflate invalido e bytes escondidos depois do stream", () => {
  const body = Buffer.from("body");
  const invalid = makeZip([
    {
      name: "invalid.txt",
      data: body,
      method: 8,
      compressed: Buffer.from([0xff, 0xff, 0xff]),
    },
  ]).bytes;
  expectCode(() => parseStrictZip(invalid), "STRICT_ZIP_DEFLATE_INVALID");

  const trailing = makeZip([
    {
      name: "trailing.txt",
      data: body,
      method: 8,
      compressed: Buffer.concat([deflateRawSync(body), Buffer.from([0x00])]),
    },
  ]).bytes;
  expectCode(
    () => parseStrictZip(trailing),
    "STRICT_ZIP_DEFLATE_TRAILING_DATA",
  );
});

test("limites bloqueiam archive, arquivos, total, contagem e compression ratio", () => {
  const one = makeZip([
    { name: "one.txt", data: Buffer.from("12345678"), method: 0 },
  ]).bytes;
  expectCode(
    () => parseStrictZip(one, { maxArchiveBytes: one.length - 1 }),
    "STRICT_ZIP_ARCHIVE_LIMIT",
  );
  expectCode(
    () => parseStrictZip(one, { maxFileBytes: 7 }),
    "STRICT_ZIP_FILE_SIZE_LIMIT",
  );

  const two = makeZip([
    { name: "one.txt", data: Buffer.from("1234"), method: 0 },
    { name: "two.txt", data: Buffer.from("5678"), method: 0 },
  ]).bytes;
  expectCode(
    () => parseStrictZip(two, { maxFiles: 1 }),
    "STRICT_ZIP_FILE_COUNT_LIMIT",
  );
  expectCode(
    () => parseStrictZip(two, { maxTotalUncompressedBytes: 7 }),
    "STRICT_ZIP_TOTAL_SIZE_LIMIT",
  );

  const compressible = makeZip([
    { name: "bomb.txt", data: Buffer.alloc(16 * 1024), method: 8 },
  ]).bytes;
  expectCode(
    () => parseStrictZip(compressible, { maxCompressionRatio: 2 }),
    "STRICT_ZIP_COMPRESSION_RATIO_LIMIT",
  );
});

test("recusa metodo, versao, comments e layout nao modelados", () => {
  const method = makeZip([
    { name: "method.txt", data: Buffer.from("x"), method: 99 },
  ]).bytes;
  expectCode(() => parseStrictZip(method), "STRICT_ZIP_METHOD_UNSUPPORTED");

  const version = makeZip([
    { name: "version.txt", data: Buffer.from("x"), versionNeeded: 30 },
  ]).bytes;
  expectCode(() => parseStrictZip(version), "STRICT_ZIP_VERSION_UNSUPPORTED");

  const deflateWithStoreVersion = makeZip([
    {
      name: "old-version.txt",
      data: Buffer.from("x"),
      method: 8,
      versionNeeded: 10,
    },
  ]).bytes;
  expectCode(
    () => parseStrictZip(deflateWithStoreVersion),
    "STRICT_ZIP_VERSION_UNSUPPORTED",
  );

  const archiveComment = makeZip(
    [{ name: "file.txt", data: Buffer.from("x") }],
    { comment: Buffer.from("comment") },
  ).bytes;
  expectCode(
    () => parseStrictZip(archiveComment),
    "STRICT_ZIP_COMMENT_UNSUPPORTED",
  );

  const entryComment = makeZip([
    {
      name: "commented.txt",
      data: Buffer.from("x"),
      comment: Buffer.from("comment"),
    },
  ]).bytes;
  expectCode(
    () => parseStrictZip(entryComment),
    "STRICT_ZIP_ENTRY_COMMENT_UNSUPPORTED",
  );

  const valid = makeZip([{ name: "file.txt", data: Buffer.from("x") }]);
  valid.bytes.writeUInt32LE(
    valid.bytes.readUInt32LE(valid.eocdOffset + 12) + 1,
    valid.eocdOffset + 12,
  );
  expectCode(() => parseStrictZip(valid.bytes), "STRICT_ZIP_LAYOUT_INVALID");
});

test("opcoes e tipos de entrada invalidos falham fechados", () => {
  const bytes = makeZip([{ name: "file.txt", data: Buffer.from("x") }]).bytes;
  expectCode(() => parseStrictZip("not-bytes"), "STRICT_ZIP_INPUT_INVALID");
  expectCode(
    () => parseStrictZip(bytes, { unknownLimit: 1 }),
    "STRICT_ZIP_OPTIONS_INVALID",
  );
  expectCode(
    () => parseStrictZip(bytes, { maxCompressionRatio: 0 }),
    "STRICT_ZIP_OPTIONS_INVALID",
  );
});

test("toda truncagem estrutural vira erro tipado, nunca RangeError nativo", () => {
  const bytes = makeZip([
    { name: "first.txt", data: Buffer.from("first") },
    { name: "second.txt", data: Buffer.from("second"), method: 0 },
  ]).bytes;

  for (let length = 0; length < bytes.length; length += 1) {
    assert.throws(
      () => parseStrictZip(bytes.subarray(0, length)),
      (error) => {
        assert.ok(error instanceof StrictZipError, `length=${length}`);
        return true;
      },
    );
  }
});

function makeZip(entries, archiveOptions = {}) {
  const locals = [];
  const centrals = [];
  const metadata = [];
  let localOffset = 0;

  for (const entry of entries) {
    const centralName = encodedName(entry.name);
    const localName = encodedName(entry.localName ?? entry.name);
    const directory = String(entry.name).endsWith("/");
    const data = Buffer.from(entry.data ?? Buffer.alloc(0));
    const method = entry.method ?? (directory ? 0 : 8);
    const localMethod = entry.localMethod ?? method;
    const flags = entry.flags ?? UTF8;
    const localFlags = entry.localFlags ?? flags;
    const versionNeeded = entry.versionNeeded ?? 20;
    const localVersionNeeded = entry.localVersionNeeded ?? versionNeeded;
    const compressed = Buffer.from(
      entry.compressed ??
        (method === 8 ? deflateRawSync(data) : Buffer.from(data)),
    );
    const compressedSize = entry.compressedSize ?? compressed.length;
    const uncompressedSize = entry.uncompressedSize ?? data.length;
    const checksum = entry.crc ?? crc32(data);
    const usesDataDescriptor = (flags & 0x0008) !== 0;
    const localExtra = Buffer.from(entry.localExtra ?? Buffer.alloc(0));
    const centralExtra = Buffer.from(entry.centralExtra ?? Buffer.alloc(0));
    const comment = Buffer.from(entry.comment ?? Buffer.alloc(0));
    const externalAttributes =
      entry.externalAttributes ??
      unixAttributes(directory ? 0o040755 : 0o100644);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL_SIGNATURE, 0);
    local.writeUInt16LE(localVersionNeeded, 4);
    local.writeUInt16LE(localFlags, 6);
    local.writeUInt16LE(localMethod, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(
      entry.localCrc ?? (usesDataDescriptor ? 0 : checksum),
      14,
    );
    local.writeUInt32LE(
      entry.localCompressedSize ?? (usesDataDescriptor ? 0 : compressedSize),
      18,
    );
    local.writeUInt32LE(
      entry.localUncompressedSize ??
        (usesDataDescriptor ? 0 : uncompressedSize),
      22,
    );
    local.writeUInt16LE(localName.length, 26);
    local.writeUInt16LE(localExtra.length, 28);
    let descriptor = Buffer.alloc(0);
    if (usesDataDescriptor && entry.emitDescriptor !== false) {
      descriptor = Buffer.alloc(16);
      descriptor.writeUInt32LE(
        entry.descriptorSignature ?? DATA_DESCRIPTOR_SIGNATURE,
        0,
      );
      descriptor.writeUInt32LE(entry.descriptorCrc ?? checksum, 4);
      descriptor.writeUInt32LE(
        entry.descriptorCompressedSize ?? compressedSize,
        8,
      );
      descriptor.writeUInt32LE(
        entry.descriptorUncompressedSize ?? uncompressedSize,
        12,
      );
    }
    locals.push(local, localName, localExtra, compressed, descriptor);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL_SIGNATURE, 0);
    central.writeUInt16LE(entry.versionMadeBy ?? 0x0314, 4);
    central.writeUInt16LE(versionNeeded, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressedSize, 20);
    central.writeUInt32LE(uncompressedSize, 24);
    central.writeUInt16LE(centralName.length, 28);
    central.writeUInt16LE(centralExtra.length, 30);
    central.writeUInt16LE(comment.length, 32);
    central.writeUInt16LE(entry.diskStart ?? 0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(externalAttributes >>> 0, 38);
    central.writeUInt32LE(entry.localHeaderOffset ?? localOffset, 42);
    centrals.push(central, centralName, centralExtra, comment);

    metadata.push({ localOffset });
    localOffset +=
      local.length + localName.length + localExtra.length + compressed.length;
    localOffset += descriptor.length;
  }

  const localBytes = Buffer.concat(locals);
  const centralBytes = Buffer.concat(centrals);
  const comment = Buffer.from(archiveOptions.comment ?? Buffer.alloc(0));
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIGNATURE, 0);
  eocd.writeUInt16LE(archiveOptions.diskNumber ?? 0, 4);
  eocd.writeUInt16LE(archiveOptions.centralDirectoryDisk ?? 0, 6);
  eocd.writeUInt16LE(archiveOptions.entriesOnDisk ?? entries.length, 8);
  eocd.writeUInt16LE(archiveOptions.totalEntries ?? entries.length, 10);
  eocd.writeUInt32LE(
    archiveOptions.centralDirectorySize ?? centralBytes.length,
    12,
  );
  eocd.writeUInt32LE(
    archiveOptions.centralDirectoryOffset ?? localBytes.length,
    16,
  );
  eocd.writeUInt16LE(comment.length, 20);

  return {
    bytes: Buffer.concat([localBytes, centralBytes, eocd, comment]),
    eocdOffset: localBytes.length + centralBytes.length,
    metadata,
  };
}

function encodedName(value) {
  return Buffer.isBuffer(value)
    ? Buffer.from(value)
    : Buffer.from(value, "utf8");
}

function extraField(identifier, body) {
  const bytes = Buffer.alloc(4 + body.length);
  bytes.writeUInt16LE(identifier, 0);
  bytes.writeUInt16LE(body.length, 2);
  body.copy(bytes, 4);
  return bytes;
}

function unixAttributes(mode) {
  return (mode << 16) >>> 0;
}

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

const CRC32_TABLE = new Uint32Array(256);
for (let index = 0; index < CRC32_TABLE.length; index += 1) {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  CRC32_TABLE[index] = value >>> 0;
}

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value = CRC32_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function expectCode(action, code) {
  assert.throws(action, (error) => {
    assert.ok(error instanceof StrictZipError);
    assert.equal(error.code, code);
    assert.equal(error.message, code);
    return true;
  });
}
