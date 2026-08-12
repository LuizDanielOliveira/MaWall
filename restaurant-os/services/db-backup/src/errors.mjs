export class BackupError extends Error {
  constructor(code, message, options = {}) {
    super(message, options);
    this.name = "BackupError";
    this.code = code;
  }
}

export function asBackupError(error, fallbackCode = "BACKUP_FAILED") {
  if (error instanceof BackupError) return error;
  return new BackupError(fallbackCode, "A operacao de backup falhou.", {
    cause: error,
  });
}

export function assertBackup(condition, code, message) {
  if (!condition) throw new BackupError(code, message);
}
