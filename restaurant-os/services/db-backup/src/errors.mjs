/**
 * Codigos sao a UNICA parte de um erro que pode sair do processo. Mensagem,
 * stack e stderr de filho podem conter endpoint, usuario, senha, object key ou
 * token, entao nada disso e exposto: a cadeia de causas vira uma lista de
 * tokens no formato CODIGO_ASSIM, e qualquer elo sem codigo reconhecivel vira
 * UNCLASSIFIED_ERROR em vez de vazar texto livre.
 */
const SAFE_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/u;
const UNCLASSIFIED_CODE = "UNCLASSIFIED_ERROR";
const MAXIMUM_CAUSE_CODES = 12;

export class BackupError extends Error {
  constructor(code, message, options = {}) {
    const { primaryCode, ...errorOptions } = options;
    super(message, errorOptions);
    this.name = "BackupError";
    this.code = code;
    // primaryCode existe quando este erro EMBRULHA outro que interessa mais ao
    // operador (o caso classico e OPERATION_CLEANUP_INCOMPLETE por cima da
    // falha real). Sem ele, o codigo primario e o proprio codigo.
    if (typeof primaryCode === "string") this.primaryCode = primaryCode;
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

/**
 * Reduz um erro (com toda a sua cadeia `cause`, inclusive AggregateError) a
 * tres campos seguros para log, alerta e stdout/stderr do CLI:
 *
 *   code        - o codigo do erro lancado (o que o CLI ja imprimia sozinho);
 *   primaryCode - o codigo do fato primario, quando um wrapper o escondeu;
 *   causes      - a cadeia achatada, do mais proximo ao mais profundo.
 *
 * A travessia e depth-first para que o ramo primario apareca antes dos erros
 * de limpeza que vieram depois dele no AggregateError.
 */
export function describeFailure(error) {
  const safe = asBackupError(error);
  const causes = [];
  const visited = new Set([safe]);
  const pending = causeLinks(safe);

  while (pending.length > 0 && causes.length < MAXIMUM_CAUSE_CODES) {
    const current = pending.shift();
    if (!current || typeof current !== "object" || visited.has(current)) {
      continue;
    }
    visited.add(current);
    const children = aggregateChildren(current);
    // Um AggregateError e so um envelope: ele nao tem codigo proprio que
    // signifique algo para o operador, entao entra so a sua lista.
    if (!children) causes.push(safeCode(current));
    pending.unshift(...(children ?? []), ...causeLinks(current));
  }

  return Object.freeze({
    code: safeCode(safe),
    primaryCode:
      typeof safe.primaryCode === "string" &&
      SAFE_CODE_PATTERN.test(safe.primaryCode)
        ? safe.primaryCode
        : safeCode(safe),
    causes: Object.freeze(causes),
  });
}

function aggregateChildren(error) {
  if (error instanceof BackupError) return null;
  return Array.isArray(error.errors) && error.errors.length > 0
    ? error.errors
    : null;
}

function causeLinks(error) {
  const cause = error.cause;
  return cause === undefined || cause === null ? [] : [cause];
}

function safeCode(error) {
  const value = error?.code;
  return typeof value === "string" && SAFE_CODE_PATTERN.test(value)
    ? value
    : UNCLASSIFIED_CODE;
}
