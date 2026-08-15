/**
 * Argumentos de `cli.mjs verify`.
 *
 * Mora fora do cli.mjs de proposito: argumento mal lido aqui e falha
 * SILENCIOSA. Um `--dep` digitado no lugar de `--deep` nao pode virar uma
 * verificacao rasa que o operador anota como profunda. Sendo funcao pura, ela
 * e provada sem processo, sem rede, sem banco e sem Docker.
 */

import { BackupError } from "./errors.mjs";

const RETENTION_CLASSES = new Set(["daily", "weekly", "monthly"]);
const VALUE_FLAGS = new Set([
  "--manifest",
  "--latest",
  "--max-age-hours",
  "--report",
]);
const BOOLEAN_FLAGS = new Set(["--deep"]);
// Um ano. Verificar um objeto mais velho que isso nao e conferencia de rotina:
// e arqueologia, e merece um comando escrito na mao, nao uma flag distraida.
const MAXIMUM_AGE_HOURS_CEILING = 8_760;

export function parseVerifyOptions(argv) {
  const values = new Map();
  let deep = false;

  for (let index = 0; index < argv.length; index += 1) {
    const raw = String(argv[index]);
    const separator = raw.indexOf("=");
    const flag = separator === -1 ? raw : raw.slice(0, separator);

    if (BOOLEAN_FLAGS.has(flag)) {
      assertVerifyArgument(
        separator === -1,
        `${flag} nao aceita valor.`,
        "VERIFY_ARGUMENT_INVALID",
      );
      assertVerifyArgument(
        !deep,
        `${flag} informado mais de uma vez.`,
        "VERIFY_ARGUMENT_DUPLICATED",
      );
      deep = true;
      continue;
    }

    assertVerifyArgument(
      VALUE_FLAGS.has(flag),
      `Argumento desconhecido em verify: ${flag}.`,
      "VERIFY_ARGUMENT_UNKNOWN",
    );
    let value;
    if (separator === -1) {
      index += 1;
      value = argv[index];
    } else {
      value = raw.slice(separator + 1);
    }
    assertVerifyArgument(
      typeof value === "string" && value !== "" && !value.startsWith("--"),
      `Faltou o valor de ${flag}.`,
      "VERIFY_ARGUMENT_INVALID",
    );
    assertVerifyArgument(
      !values.has(flag),
      `${flag} informado mais de uma vez.`,
      "VERIFY_ARGUMENT_DUPLICATED",
    );
    values.set(flag, String(value));
  }

  const manifestKey = values.get("--manifest") ?? null;
  const latest = values.get("--latest") ?? null;
  assertVerifyArgument(
    Boolean(manifestKey) !== Boolean(latest),
    "verify exige exatamente um de --manifest <chave> ou --latest <daily|weekly|monthly>.",
    "VERIFY_TARGET_REQUIRED",
  );
  assertVerifyArgument(
    latest === null || RETENTION_CLASSES.has(latest),
    "--latest aceita somente daily, weekly ou monthly.",
    "VERIFY_RETENTION_CLASS_INVALID",
  );

  return Object.freeze({
    manifestKey,
    retentionClass: latest,
    deep,
    maxAgeHours: parseMaximumAgeHours(values.get("--max-age-hours")),
    reportPath: values.get("--report") ?? null,
  });
}

function parseMaximumAgeHours(raw) {
  if (raw === undefined) return null;
  const value = Number(raw);
  assertVerifyArgument(
    Number.isSafeInteger(value) &&
      value >= 1 &&
      value <= MAXIMUM_AGE_HOURS_CEILING,
    `--max-age-hours precisa ser inteiro entre 1 e ${MAXIMUM_AGE_HOURS_CEILING}.`,
    "VERIFY_MAX_AGE_INVALID",
  );
  return value;
}

function assertVerifyArgument(condition, message, code) {
  if (!condition) throw new BackupError(code, message);
}
