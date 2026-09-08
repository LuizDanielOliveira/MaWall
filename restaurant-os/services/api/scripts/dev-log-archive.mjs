import {
  closeSync,
  fchmodSync,
  fstatSync,
  mkdirSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { resolve } from 'node:path';

/**
 * Archive only the already sanitized lines selected by the development console.
 * A false return tells the caller to keep the original line visible instead.
 */
export function createDevLogArchive({
  directory,
  onError = () => {},
  maxBytes = 5 * 1024 * 1024,
}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError('maxBytes must be a positive safe integer');
  }

  const filePath = resolve(directory, 'api-dev.log');
  const previousPath = resolve(directory, 'api-dev.previous.log');
  let descriptor = null;
  let bytes = 0;
  let failed = false;
  let closed = false;

  function closeDescriptor() {
    const current = descriptor;
    descriptor = null;
    if (current !== null) closeSync(current);
  }

  function fail() {
    if (failed) return;
    failed = true;
    try {
      closeDescriptor();
    } catch {
      // Console fallback remains available even when closing the archive fails.
    }
    try {
      // Never propagate filesystem errors containing local paths or credentials.
      onError();
    } catch {
      // A reporting callback must not interrupt the child's output stream.
    }
  }

  function open() {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    descriptor = openSync(filePath, 'a', 0o600);
    fchmodSync(descriptor, 0o600);
    bytes = fstatSync(descriptor).size;
  }

  function rotate() {
    closeDescriptor();
    try {
      unlinkSync(previousPath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    renameSync(filePath, previousPath);
    open();
  }

  return {
    filePath,
    write(line) {
      if (failed || closed) return false;
      try {
        const buffer = Buffer.from(line.endsWith('\n') ? line : `${line}\n`);
        if (descriptor === null) open();
        // Rotate between complete lines. An oversized individual line is kept
        // intact, so the two files have a nominal, rather than truncating, cap.
        if (bytes > 0 && bytes + buffer.length > maxBytes) rotate();
        let offset = 0;
        while (offset < buffer.length) {
          const written = writeSync(
            descriptor,
            buffer,
            offset,
            buffer.length - offset,
          );
          if (written <= 0) throw new Error('Archive write did not advance');
          offset += written;
        }
        bytes += buffer.length;
        return true;
      } catch {
        fail();
        return false;
      }
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        closeDescriptor();
      } catch {
        fail();
      }
    },
  };
}
