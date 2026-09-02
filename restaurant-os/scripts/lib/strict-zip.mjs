import { createHash } from "node:crypto";
import { TextDecoder } from "node:util";
import { inflateRawSync } from "node:zlib";

const SIGNATURE = Object.freeze({
  LOCAL_FILE: 0x04034b50,
  CENTRAL_FILE: 0x02014b50,
  DATA_DESCRIPTOR: 0x08074b50,
  END_OF_CENTRAL_DIRECTORY: 0x06054b50,
  ZIP64_END: 0x06064b50,
  ZIP64_LOCATOR: 0x07064b50,
});

const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_DATA_DESCRIPTOR = 0x0008;
const FLAG_STRONG_ENCRYPTION = 0x0040;
const FLAG_UTF8 = 0x0800;
const FLAG_MASKED_HEADERS = 0x2000;
const ZIP64_U16 = 0xffff;
const ZIP64_U32 = 0xffffffff;
const UNIX_FILE_TYPE_MASK = 0xf000;
const UNIX_DIRECTORY = 0x4000;
const UNIX_REGULAR_FILE = 0x8000;
const UNIX_SYMLINK = 0xa000;
const DOS_DIRECTORY = 0x10;
const UTF8 = new TextDecoder("utf-8", { fatal: true });

export const STRICT_ZIP_DEFAULT_LIMITS = Object.freeze({
  maxArchiveBytes: 64 * 1024 * 1024,
  maxFiles: 1024,
  maxFileBytes: 64 * 1024 * 1024,
  maxTotalUncompressedBytes: 256 * 1024 * 1024,
  maxCompressionRatio: 200,
  maxNameBytes: 1024,
});

export class StrictZipError extends Error {
  constructor(code) {
    super(code);
    this.name = "StrictZipError";
    this.code = code;
  }
}

/**
 * Parses a complete, single-disk ZIP archive without writing to disk.
 *
 * Only stored and raw-deflate entries are accepted. The returned file buffers
 * are detached from the archive input. `sha256` authenticates the exact archive
 * bytes; `fileSha256` authenticates each uncompressed file body.
 */
export function parseStrictZip(input, options = {}) {
  const limits = normalizeLimits(options);
  const archive = asBuffer(input, limits.maxArchiveBytes);
  if (archive.length < 22) fail("STRICT_ZIP_EOCD_MISSING");

  const eocdOffset = findEndOfCentralDirectory(archive);
  const diskNumber = archive.readUInt16LE(eocdOffset + 4);
  const centralDirectoryDisk = archive.readUInt16LE(eocdOffset + 6);
  const entriesOnDisk = archive.readUInt16LE(eocdOffset + 8);
  const totalEntries = archive.readUInt16LE(eocdOffset + 10);
  const centralDirectorySize = archive.readUInt32LE(eocdOffset + 12);
  const centralDirectoryOffset = archive.readUInt32LE(eocdOffset + 16);
  const archiveCommentLength = archive.readUInt16LE(eocdOffset + 20);

  if (archiveCommentLength !== 0) fail("STRICT_ZIP_COMMENT_UNSUPPORTED");
  if (
    totalEntries === ZIP64_U16 ||
    entriesOnDisk === ZIP64_U16 ||
    centralDirectorySize === ZIP64_U32 ||
    centralDirectoryOffset === ZIP64_U32 ||
    hasSignatureAt(archive, eocdOffset - 20, SIGNATURE.ZIP64_LOCATOR)
  ) {
    fail("STRICT_ZIP_ZIP64_UNSUPPORTED");
  }
  if (
    diskNumber !== 0 ||
    centralDirectoryDisk !== 0 ||
    entriesOnDisk !== totalEntries
  ) {
    fail("STRICT_ZIP_MULTIDISK_UNSUPPORTED");
  }
  if (totalEntries > limits.maxFiles) fail("STRICT_ZIP_FILE_COUNT_LIMIT");

  const centralDirectoryEnd = checkedEnd(
    centralDirectoryOffset,
    centralDirectorySize,
    archive.length,
    "STRICT_ZIP_CENTRAL_DIRECTORY_INVALID",
  );
  if (centralDirectoryEnd !== eocdOffset) {
    fail("STRICT_ZIP_LAYOUT_INVALID");
  }

  const entries = [];
  const names = new Set();
  const pathKinds = new Map();
  let centralCursor = centralDirectoryOffset;
  let totalCompressedBytes = 0;
  let totalUncompressedBytes = 0;

  for (let index = 0; index < totalEntries; index += 1) {
    ensureAvailable(
      centralCursor,
      46,
      centralDirectoryEnd,
      "STRICT_ZIP_CENTRAL_DIRECTORY_INVALID",
    );
    if (archive.readUInt32LE(centralCursor) !== SIGNATURE.CENTRAL_FILE) {
      fail("STRICT_ZIP_CENTRAL_DIRECTORY_INVALID");
    }

    const versionMadeBy = archive.readUInt16LE(centralCursor + 4);
    const versionNeeded = archive.readUInt16LE(centralCursor + 6);
    const flags = archive.readUInt16LE(centralCursor + 8);
    const method = archive.readUInt16LE(centralCursor + 10);
    const modifiedTime = archive.readUInt16LE(centralCursor + 12);
    const modifiedDate = archive.readUInt16LE(centralCursor + 14);
    const expectedCrc32 = archive.readUInt32LE(centralCursor + 16);
    const compressedSize = archive.readUInt32LE(centralCursor + 20);
    const uncompressedSize = archive.readUInt32LE(centralCursor + 24);
    const nameLength = archive.readUInt16LE(centralCursor + 28);
    const extraLength = archive.readUInt16LE(centralCursor + 30);
    const commentLength = archive.readUInt16LE(centralCursor + 32);
    const diskStart = archive.readUInt16LE(centralCursor + 34);
    const externalAttributes = archive.readUInt32LE(centralCursor + 38);
    const localHeaderOffset = archive.readUInt32LE(centralCursor + 42);

    if (
      compressedSize === ZIP64_U32 ||
      uncompressedSize === ZIP64_U32 ||
      localHeaderOffset === ZIP64_U32 ||
      diskStart === ZIP64_U16 ||
      versionNeeded >= 45
    ) {
      fail("STRICT_ZIP_ZIP64_UNSUPPORTED");
    }
    if (diskStart !== 0) fail("STRICT_ZIP_MULTIDISK_UNSUPPORTED");
    if (commentLength !== 0) fail("STRICT_ZIP_ENTRY_COMMENT_UNSUPPORTED");
    validateVersionAndFlags(versionNeeded, flags, method);
    if (nameLength === 0 || nameLength > limits.maxNameBytes) {
      fail("STRICT_ZIP_NAME_INVALID");
    }

    const variableLength = nameLength + extraLength + commentLength;
    const nextCentralCursor = checkedEnd(
      centralCursor + 46,
      variableLength,
      centralDirectoryEnd,
      "STRICT_ZIP_CENTRAL_DIRECTORY_INVALID",
    );
    const nameBytes = archive.subarray(
      centralCursor + 46,
      centralCursor + 46 + nameLength,
    );
    const extraBytes = archive.subarray(
      centralCursor + 46 + nameLength,
      centralCursor + 46 + nameLength + extraLength,
    );
    validateExtraFields(extraBytes);

    const name = decodeAndValidateName(nameBytes, flags);
    const isDirectory = name.endsWith("/");
    validateEntryType(name, isDirectory, externalAttributes);
    if (names.has(name)) fail("STRICT_ZIP_DUPLICATE_NAME");
    names.add(name);
    validatePathKind(pathKinds, name, isDirectory);

    if (isDirectory) {
      if (
        (flags & FLAG_DATA_DESCRIPTOR) !== 0 ||
        method !== METHOD_STORE ||
        compressedSize !== 0 ||
        uncompressedSize !== 0 ||
        expectedCrc32 !== 0
      ) {
        fail("STRICT_ZIP_DIRECTORY_INVALID");
      }
    } else {
      if (uncompressedSize > limits.maxFileBytes) {
        fail("STRICT_ZIP_FILE_SIZE_LIMIT");
      }
      validateRatio(
        uncompressedSize,
        compressedSize,
        limits.maxCompressionRatio,
      );
    }

    totalCompressedBytes = checkedTotal(
      totalCompressedBytes,
      compressedSize,
      limits.maxArchiveBytes,
      "STRICT_ZIP_COMPRESSED_SIZE_LIMIT",
    );
    totalUncompressedBytes = checkedTotal(
      totalUncompressedBytes,
      uncompressedSize,
      limits.maxTotalUncompressedBytes,
      "STRICT_ZIP_TOTAL_SIZE_LIMIT",
    );

    entries.push({
      name,
      nameBytes: Buffer.from(nameBytes),
      isDirectory,
      versionNeeded,
      flags,
      method,
      modifiedTime,
      modifiedDate,
      expectedCrc32,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      versionMadeBy,
    });
    centralCursor = nextCentralCursor;
  }

  if (centralCursor !== centralDirectoryEnd) {
    fail("STRICT_ZIP_CENTRAL_DIRECTORY_INVALID");
  }
  validateRatio(
    totalUncompressedBytes,
    totalCompressedBytes,
    limits.maxCompressionRatio,
  );

  const files = new Map();
  const fileSha256 = new Map();
  const localRanges = [];

  for (const entry of entries) {
    const localOffset = entry.localHeaderOffset;
    ensureAvailable(
      localOffset,
      30,
      centralDirectoryOffset,
      "STRICT_ZIP_LOCAL_HEADER_INVALID",
    );
    if (archive.readUInt32LE(localOffset) !== SIGNATURE.LOCAL_FILE) {
      fail("STRICT_ZIP_LOCAL_HEADER_INVALID");
    }

    const localVersionNeeded = archive.readUInt16LE(localOffset + 4);
    const localFlags = archive.readUInt16LE(localOffset + 6);
    const localMethod = archive.readUInt16LE(localOffset + 8);
    const localModifiedTime = archive.readUInt16LE(localOffset + 10);
    const localModifiedDate = archive.readUInt16LE(localOffset + 12);
    const localCrc32 = archive.readUInt32LE(localOffset + 14);
    const localCompressedSize = archive.readUInt32LE(localOffset + 18);
    const localUncompressedSize = archive.readUInt32LE(localOffset + 22);
    const localNameLength = archive.readUInt16LE(localOffset + 26);
    const localExtraLength = archive.readUInt16LE(localOffset + 28);

    if (
      localCompressedSize === ZIP64_U32 ||
      localUncompressedSize === ZIP64_U32 ||
      localVersionNeeded >= 45
    ) {
      fail("STRICT_ZIP_ZIP64_UNSUPPORTED");
    }
    const usesDataDescriptor = (entry.flags & FLAG_DATA_DESCRIPTOR) !== 0;
    if (
      localVersionNeeded !== entry.versionNeeded ||
      localFlags !== entry.flags ||
      localMethod !== entry.method ||
      localModifiedTime !== entry.modifiedTime ||
      localModifiedDate !== entry.modifiedDate ||
      (usesDataDescriptor
        ? localCrc32 !== 0 ||
          localCompressedSize !== 0 ||
          localUncompressedSize !== 0
        : localCrc32 !== entry.expectedCrc32 ||
          localCompressedSize !== entry.compressedSize ||
          localUncompressedSize !== entry.uncompressedSize) ||
      localNameLength !== entry.nameBytes.length
    ) {
      fail("STRICT_ZIP_LOCAL_HEADER_MISMATCH");
    }

    const localVariableEnd = checkedEnd(
      localOffset + 30,
      localNameLength + localExtraLength,
      centralDirectoryOffset,
      "STRICT_ZIP_LOCAL_HEADER_INVALID",
    );
    const localNameBytes = archive.subarray(
      localOffset + 30,
      localOffset + 30 + localNameLength,
    );
    if (!localNameBytes.equals(entry.nameBytes)) {
      fail("STRICT_ZIP_LOCAL_HEADER_MISMATCH");
    }
    const localExtraBytes = archive.subarray(
      localOffset + 30 + localNameLength,
      localVariableEnd,
    );
    validateExtraFields(localExtraBytes);

    const dataEnd = checkedEnd(
      localVariableEnd,
      entry.compressedSize,
      centralDirectoryOffset,
      "STRICT_ZIP_ENTRY_TRUNCATED",
    );
    let localEnd = dataEnd;
    if (usesDataDescriptor) {
      const descriptorEnd = checkedEnd(
        dataEnd,
        16,
        centralDirectoryOffset,
        "STRICT_ZIP_DATA_DESCRIPTOR_INVALID",
      );
      if (
        archive.readUInt32LE(dataEnd) !== SIGNATURE.DATA_DESCRIPTOR ||
        archive.readUInt32LE(dataEnd + 4) !== entry.expectedCrc32 ||
        archive.readUInt32LE(dataEnd + 8) !== entry.compressedSize ||
        archive.readUInt32LE(dataEnd + 12) !== entry.uncompressedSize
      ) {
        fail("STRICT_ZIP_DATA_DESCRIPTOR_INVALID");
      }
      localEnd = descriptorEnd;
    }
    localRanges.push({ start: localOffset, end: localEnd });
    const compressed = archive.subarray(localVariableEnd, dataEnd);
    const body = decompressEntry(compressed, entry, limits);

    if (body.length !== entry.uncompressedSize) {
      fail("STRICT_ZIP_SIZE_MISMATCH");
    }
    if (crc32(body) !== entry.expectedCrc32) {
      fail("STRICT_ZIP_CRC_MISMATCH");
    }
    if (!entry.isDirectory) {
      files.set(entry.name, body);
      fileSha256.set(entry.name, sha256(body));
    }
  }

  localRanges.sort((left, right) => left.start - right.start);
  let localCursor = 0;
  for (const range of localRanges) {
    if (range.start !== localCursor) fail("STRICT_ZIP_LAYOUT_INVALID");
    localCursor = range.end;
  }
  if (localCursor !== centralDirectoryOffset) {
    fail("STRICT_ZIP_LAYOUT_INVALID");
  }

  return Object.freeze({
    files,
    fileSha256,
    sha256: sha256(archive),
    archiveBytes: archive.length,
    entryCount: entries.length,
    fileCount: files.size,
    compressedBytes: totalCompressedBytes,
    uncompressedBytes: totalUncompressedBytes,
  });
}

function normalizeLimits(options) {
  if (
    options === null ||
    typeof options !== "object" ||
    Array.isArray(options)
  ) {
    fail("STRICT_ZIP_OPTIONS_INVALID");
  }
  const allowed = new Set(Object.keys(STRICT_ZIP_DEFAULT_LIMITS));
  for (const key of Object.keys(options)) {
    if (!allowed.has(key)) fail("STRICT_ZIP_OPTIONS_INVALID");
  }

  const limits = {};
  for (const [name, fallback] of Object.entries(STRICT_ZIP_DEFAULT_LIMITS)) {
    const value = options[name] ?? fallback;
    if (name === "maxCompressionRatio") {
      if (!Number.isFinite(value) || value < 1) {
        fail("STRICT_ZIP_OPTIONS_INVALID");
      }
    } else if (!Number.isSafeInteger(value) || value < 0) {
      fail("STRICT_ZIP_OPTIONS_INVALID");
    }
    limits[name] = value;
  }
  return Object.freeze(limits);
}

function asBuffer(input, maximumBytes) {
  if (!Buffer.isBuffer(input) && !(input instanceof Uint8Array)) {
    fail("STRICT_ZIP_INPUT_INVALID");
  }
  if (input.byteLength > maximumBytes) fail("STRICT_ZIP_ARCHIVE_LIMIT");
  return Buffer.from(input);
}

function findEndOfCentralDirectory(archive) {
  const minimum = Math.max(0, archive.length - (22 + 0xffff));
  const candidates = [];
  for (let offset = archive.length - 22; offset >= minimum; offset -= 1) {
    if (archive.readUInt32LE(offset) === SIGNATURE.END_OF_CENTRAL_DIRECTORY) {
      const commentLength = archive.readUInt16LE(offset + 20);
      if (offset + 22 + commentLength === archive.length) {
        candidates.push(offset);
      }
    }
  }
  if (candidates.length === 0) fail("STRICT_ZIP_EOCD_MISSING");
  if (candidates.length !== 1) fail("STRICT_ZIP_EOCD_AMBIGUOUS");
  return candidates[0];
}

function validateVersionAndFlags(versionNeeded, flags, method) {
  if (method !== METHOD_STORE && method !== METHOD_DEFLATE) {
    fail("STRICT_ZIP_METHOD_UNSUPPORTED");
  }
  const minimumVersion = method === METHOD_DEFLATE ? 20 : 10;
  if (versionNeeded < minimumVersion || versionNeeded > 20) {
    fail("STRICT_ZIP_VERSION_UNSUPPORTED");
  }
  if (
    (flags & FLAG_ENCRYPTED) !== 0 ||
    (flags & FLAG_STRONG_ENCRYPTION) !== 0 ||
    (flags & FLAG_MASKED_HEADERS) !== 0
  ) {
    fail("STRICT_ZIP_ENCRYPTED_UNSUPPORTED");
  }
  const methodFlags = method === METHOD_DEFLATE ? 0x0006 : 0;
  const allowedFlags = FLAG_UTF8 | FLAG_DATA_DESCRIPTOR | methodFlags;
  if ((flags & ~allowedFlags) !== 0) {
    fail("STRICT_ZIP_FLAGS_UNSUPPORTED");
  }
}

function validateExtraFields(extra) {
  const identifiers = new Set();
  let cursor = 0;
  while (cursor < extra.length) {
    ensureAvailable(cursor, 4, extra.length, "STRICT_ZIP_EXTRA_FIELD_INVALID");
    const identifier = extra.readUInt16LE(cursor);
    const size = extra.readUInt16LE(cursor + 2);
    cursor += 4;
    const next = checkedEnd(
      cursor,
      size,
      extra.length,
      "STRICT_ZIP_EXTRA_FIELD_INVALID",
    );
    if (identifier === 0x0001) fail("STRICT_ZIP_ZIP64_UNSUPPORTED");
    if (identifier === 0x9901) fail("STRICT_ZIP_ENCRYPTED_UNSUPPORTED");
    if (identifiers.has(identifier)) fail("STRICT_ZIP_EXTRA_FIELD_INVALID");
    identifiers.add(identifier);
    cursor = next;
  }
}

function decodeAndValidateName(nameBytes, flags) {
  let name;
  if ((flags & FLAG_UTF8) !== 0) {
    try {
      name = UTF8.decode(nameBytes);
    } catch {
      fail("STRICT_ZIP_NAME_ENCODING_INVALID");
    }
  } else {
    for (const byte of nameBytes) {
      if (byte < 0x20 || byte > 0x7e) {
        fail("STRICT_ZIP_NAME_ENCODING_INVALID");
      }
    }
    name = nameBytes.toString("ascii");
  }

  if (
    name.length === 0 ||
    name.normalize("NFC") !== name ||
    /[\u0000-\u001f\u007f]/u.test(name)
  ) {
    fail("STRICT_ZIP_NAME_INVALID");
  }
  if (
    name.startsWith("/") ||
    name.startsWith("\\") ||
    /^[A-Za-z]:/u.test(name)
  ) {
    fail("STRICT_ZIP_PATH_ABSOLUTE");
  }
  if (name.includes("\\")) fail("STRICT_ZIP_PATH_SEPARATOR");

  const directory = name.endsWith("/");
  const segments = name.split("/");
  if (directory) segments.pop();
  if (
    segments.length === 0 ||
    segments.some(
      (segment) => segment.length === 0 || segment === "." || segment === "..",
    )
  ) {
    fail("STRICT_ZIP_PATH_TRAVERSAL");
  }
  return name;
}

function validateEntryType(name, isDirectory, externalAttributes) {
  const unixMode = externalAttributes >>> 16;
  const unixType = unixMode & UNIX_FILE_TYPE_MASK;
  const dosDirectory = (externalAttributes & DOS_DIRECTORY) !== 0;

  if (unixType === UNIX_SYMLINK) fail("STRICT_ZIP_SYMLINK_UNSUPPORTED");
  if (
    unixType !== 0 &&
    unixType !== UNIX_DIRECTORY &&
    unixType !== UNIX_REGULAR_FILE
  ) {
    fail("STRICT_ZIP_FILE_TYPE_UNSUPPORTED");
  }
  if (isDirectory) {
    if (unixType === UNIX_REGULAR_FILE) fail("STRICT_ZIP_FILE_TYPE_MISMATCH");
  } else if (unixType === UNIX_DIRECTORY || dosDirectory) {
    fail("STRICT_ZIP_FILE_TYPE_MISMATCH");
  }

  if (name === "." || name === "./") fail("STRICT_ZIP_PATH_TRAVERSAL");
}

function validatePathKind(pathKinds, name, isDirectory) {
  const canonical = isDirectory ? name.slice(0, -1) : name;
  if (pathKinds.has(canonical)) fail("STRICT_ZIP_DUPLICATE_NAME");

  const segments = canonical.split("/");
  for (let index = 1; index < segments.length; index += 1) {
    const ancestor = segments.slice(0, index).join("/");
    if (pathKinds.get(ancestor) === "file") {
      fail("STRICT_ZIP_PATH_COLLISION");
    }
  }
  if (!isDirectory) {
    const prefix = `${canonical}/`;
    for (const existing of pathKinds.keys()) {
      if (existing.startsWith(prefix)) fail("STRICT_ZIP_PATH_COLLISION");
    }
  }
  pathKinds.set(canonical, isDirectory ? "directory" : "file");
}

function decompressEntry(compressed, entry, limits) {
  if (entry.method === METHOD_STORE) {
    if (entry.compressedSize !== entry.uncompressedSize) {
      fail("STRICT_ZIP_SIZE_MISMATCH");
    }
    return Buffer.from(compressed);
  }

  try {
    const result = inflateRawSync(compressed, {
      info: true,
      maxOutputLength: Math.max(
        1,
        Math.min(entry.uncompressedSize + 1, limits.maxFileBytes + 1),
      ),
    });
    if (
      result === null ||
      typeof result !== "object" ||
      !Buffer.isBuffer(result.buffer) ||
      result.engine?.bytesWritten !== compressed.length
    ) {
      fail("STRICT_ZIP_DEFLATE_TRAILING_DATA");
    }
    return result.buffer;
  } catch (error) {
    if (error instanceof StrictZipError) throw error;
    fail("STRICT_ZIP_DEFLATE_INVALID");
  }
}

function validateRatio(uncompressed, compressed, maximum) {
  if (uncompressed === 0) return;
  if (compressed === 0 || uncompressed / compressed > maximum) {
    fail("STRICT_ZIP_COMPRESSION_RATIO_LIMIT");
  }
}

function checkedTotal(current, increment, maximum, code) {
  const total = current + increment;
  if (!Number.isSafeInteger(total) || total > maximum) fail(code);
  return total;
}

function checkedEnd(start, length, limit, code) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length)) fail(code);
  const end = start + length;
  if (start < 0 || length < 0 || !Number.isSafeInteger(end) || end > limit) {
    fail(code);
  }
  return end;
}

function ensureAvailable(start, length, limit, code) {
  checkedEnd(start, length, limit, code);
}

function hasSignatureAt(bytes, offset, signature) {
  return (
    offset >= 0 &&
    offset + 4 <= bytes.length &&
    bytes.readUInt32LE(offset) === signature
  );
}

function sha256(bytes) {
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

function fail(code) {
  throw new StrictZipError(code);
}
