import { fleetProblemsFrom } from "./fleet-problems.mjs";

const SHA_40 = /^[a-f0-9]{40}$/u;
const HEX_64 = /^[a-f0-9]{64}$/u;
const UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const SAFE_OBJECT_KEY = /^[A-Za-z0-9._/-]+$/u;
const SAFE_DEPLOYMENT_ID = /^[A-Za-z0-9._:-]{1,80}$/u;
const OFFSET_INSTANT = /(?:Z|[+-]\d{2}:\d{2})$/u;
const SENSITIVE_KEY =
  /(?:authorization|password|secret|token|phone|email|address|customer|qr)/iu;
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const INTEGER_TEXT = /^-?\d+$/u;
const MD5 = /^[a-f0-9]{32}$/u;
const FINANCIAL_CATALOG_KEYS = Object.freeze([
  "columns",
  "group",
  "identity",
  "money",
  "moneyArrays",
  "scope",
  "table",
]);
const SENTINEL_KEYS = Object.freeze([
  "migrations",
  "tenants",
  "users",
  "orders",
  "bills",
  "payments",
  "cashRegisters",
  "stockMovements",
  "outboxEvents",
  "auditLogs",
]);

const VERSION_KEYS = Object.freeze([
  "builtAt",
  "commit",
  "configFingerprint",
  "service",
]);
const PUBLIC_STATUS_KEYS = Object.freeze([
  "nextOpenAt",
  "open",
  "reason",
  "serverNow",
  "staleAfter",
]);
/**
 * CATALOGO FINANCEIRO VERSIONADO (10/10/2026), espelho do servico de backup
 * (`services/db-backup/src/financial-fingerprint.mjs`).
 *
 * Manifesto SEM `financialCatalogVersion` e v1 (todo backup anterior a
 * 10/10/2026): dinheiro so por nome (`*Cents` e `payPercentBps`). Com o campo,
 * so `2` existe: o v2 acrescenta a lista FECHADA abaixo (pontos do clube, nota
 * publica materializada, regras e preco em pontos, taxas em bps). Qualquer
 * outro valor — `1` explicito, `3`, `"2"` — e manifesto que este leitor nao
 * sabe conferir, e reprova como BACKUP_CORRUPT, como reprovaria um campo
 * desconhecido.
 *
 * O Worker e empacotado sozinho pelo wrangler e nao importa o pacote de
 * backup; por isso a lista e COPIA. O teste
 * `test/ops-backup-001-r2.test.mjs` compara esta copia com a do servico de
 * backup e reprova se divergirem — um leitor com lista menor acusaria
 * "backup corrompido" num backup saudavel.
 *
 * ORDEM DE DEPLOY: este Worker vai ANTES do `mawall-backup` (leitores antes de
 * escritores); a versao anterior recusa o campo novo.
 */
export const FINANCIAL_EQUIVALENT_COLUMNS = Object.freeze({
  BranchSettings: Object.freeze(["publicRatingSum", "publicRatingCount"]),
  ChannelOrderLink: Object.freeze([
    "commissionBpsApplied",
    "paymentFeeBpsApplied",
  ]),
  Coupon: Object.freeze(["percentOff"]),
  LoyaltyLedgerEntry: Object.freeze(["deltaPoints"]),
  LoyaltyProgram: Object.freeze([
    "pointsPerReal",
    "ratingBonusPoints",
    "maxPointsPerDay",
  ]),
  LoyaltyReward: Object.freeze(["costPoints"]),
  Modifier: Object.freeze(["priceMultiplierBps"]),
  StoreCustomerAccount: Object.freeze(["pointsBalance"]),
});
const SUPPORTED_EXPLICIT_CATALOG_VERSIONS = Object.freeze([2]);

/** Versao do catalogo do manifesto; `null` = valor que este leitor recusa. */
function manifestCatalogVersion(value) {
  if (!Object.hasOwn(value, "financialCatalogVersion")) return 1;
  return SUPPORTED_EXPLICIT_CATALOG_VERSIONS.includes(
    value.financialCatalogVersion,
  )
    ? value.financialCatalogVersion
    : null;
}

function isMoneyColumn(table, column, catalogVersion) {
  return (
    column.endsWith("Cents") ||
    column === "payPercentBps" ||
    (catalogVersion >= 2 &&
      Object.hasOwn(FINANCIAL_EQUIVALENT_COLUMNS, table) &&
      FINANCIAL_EQUIVALENT_COLUMNS[table].includes(column))
  );
}

const MANIFEST_KEYS = new Set([
  "schemaVersion",
  "status",
  "backupId",
  "environment",
  "startedAt",
  "finishedAt",
  "gitSha",
  "deploymentId",
  "migration",
  "postgresServerVersion",
  "pgDumpVersion",
  "dumpFormat",
  "encryption",
  "recipientFingerprint",
  "retentionClass",
  "objectKey",
  "plaintextBytes",
  "encryptedBytes",
  "plaintextSha256",
  "encryptedSha256",
  "restoreListEntries",
  "sentinels",
  "financialCatalogVersion",
  "financialCatalog",
  "financialCatalogSha256",
  "financialFingerprint",
  "financialFingerprintSha256",
]);
// `financialCatalogVersion` e opcional: ausente = v1 (backups antigos).
const OPTIONAL_MANIFEST_KEYS = new Set([
  "deploymentId",
  "financialCatalogVersion",
]);
const REQUIRED_MANIFEST_KEYS = Object.freeze(
  [...MANIFEST_KEYS].filter((key) => !OPTIONAL_MANIFEST_KEYS.has(key)),
);

/**
 * `expectedReleaseSha` existe porque UMA divergencia sozinha nao e um fato
 * acionavel. Em 26/08/2026 o dono recebeu dois SEV2 dizendo
 * `versão=f4875ba0d63f` e mais nada: aquele SHA era o HEAD de `origin/main`, a
 * API estava exatamente onde deveria estar, e a unica acao que a mensagem
 * sugeria ("concluir ou reverter a publicacao") teria tirado producao de cima
 * da versao certa. Divergencia e uma comparacao; quem so carrega um dos dois
 * lados nao esta relatando a comparacao, esta relatando metade dela — e a
 * metade que falta e justamente a que diz quem ficou para tras.
 */
export class CheckError extends Error {
  constructor(
    code,
    {
      immediate = false,
      releaseSha = undefined,
      expectedReleaseSha = undefined,
      deploymentId = undefined,
      diagnostic = undefined,
      fleetProblems = undefined,
    } = {},
  ) {
    super(code);
    this.name = "CheckError";
    this.code = code;
    this.immediate = immediate;
    this.releaseSha = releaseSha;
    this.expectedReleaseSha = expectedReleaseSha;
    this.deploymentId = deploymentId;
    // `diagnostic` e o motivo POR TRAS do codigo, quando a rota que reprovou
    // sabe dize-lo. Ele nunca e o texto cru da resposta: quem o produz monta a
    // string a partir de campos que ele mesmo reconheceu, e ela ainda passa por
    // um filtro de formato antes de chegar ao canal do dono. Um vigia que
    // repassa texto remoto para o Discord e um vigia que vaza.
    this.diagnostic = diagnostic;
    // QUAL PECA DA FROTA REPROVOU, em tokens `componente:estado` de lista
    // fechada (`fleet-problems.mjs`). Mesma regra do `diagnostic`: nunca o
    // nome que veio da rede, so o token que o vigia reconheceu.
    this.fleetProblems = fleetProblems;
  }
}

/**
 * Heuristica de NOME: um campo chamado `customerEmail` numa resposta de saude
 * quase certamente e dado pessoal escapando. Ela e util, mas e so um palpite
 * sobre o nome — e um palpite nunca pode falar mais alto que o que o campo
 * realmente carrega.
 *
 * POR QUE A EXCECAO DE BOOLEANO EXISTE. Em 16/08/2026 o dono recebeu, na
 * estreia do canal, um SEV1 "URGENTE — Nao da para confirmar a versao do
 * sistema no ar ... erro=POSSIBLE_DATA_LEAK". Nao havia vazamento nenhum:
 * `/api/health/version` passou a publicar o catalogo de capacidades do release
 * e uma delas se chama `PUBLIC_ADDRESS_MAP` — a substring "address" bateu no
 * regex. Medido no ar: o corpo traz `"PUBLIC_ADDRESS_MAP":false`.
 *
 * Um booleano NAO CABE um nome, um telefone, um e-mail ou um endereco: ele e
 * uma chave-liga-desliga, e o catalogo de capacidades e feito inteiro deles.
 * Entao `false`/`true` sob um nome suspeito e flag, nunca payload. Qualquer
 * outro tipo (string, numero, objeto, array, null) continua fail-closed, e o
 * teste do manifesto com `customerToken: "..."` continua vermelho — que e a
 * deteccao real que este scanner existe para dar.
 */
export function assertNoSensitiveKeys(value) {
  const pending = [value];
  let visited = 0;
  while (pending.length) {
    const current = pending.pop();
    if (!current || typeof current !== "object") continue;
    visited += 1;
    if (visited > 2_000) throw new CheckError("CONTRACT_INVALID");
    for (const [key, child] of Object.entries(current)) {
      if (SENSITIVE_KEY.test(key) && typeof child !== "boolean") {
        throw new CheckError("POSSIBLE_DATA_LEAK", { immediate: true });
      }
      if (child && typeof child === "object") pending.push(child);
    }
  }
}

export function validateApiLive(value, now) {
  assertNoSensitiveKeys(value);
  if (
    !isRecord(value) ||
    value.status !== "ok" ||
    value.service !== "restaurant-os-api" ||
    !isFreshInstant(value.timestamp, now)
  ) {
    throw new CheckError("CONTRACT_INVALID");
  }
  return {};
}

export function validateApiReady(value, now) {
  assertNoSensitiveKeys(value);
  if (
    !isRecord(value) ||
    value.status !== "ok" ||
    value.service !== "restaurant-os-api" ||
    value.database !== "connected" ||
    !isFreshInstant(value.timestamp, now)
  ) {
    throw new CheckError("CONTRACT_INVALID");
  }
  return {};
}

export function validateApiVersion(value, now) {
  assertNoSensitiveKeys(value);
  if (
    !isRecord(value) ||
    value.service !== "restaurant-os-api" ||
    !SHA_40.test(value.commit ?? "") ||
    !isInstant(value.builtAt) ||
    !isFreshInstant(value.timestamp, now)
  ) {
    throw new CheckError("RELEASE_IDENTITY_INVALID");
  }
  return releaseIdentity(value);
}

export function validateApiFleet(value, now) {
  assertNoSensitiveKeys(value);
  if (
    !isRecord(value) ||
    value.service !== "restaurant-os-api" ||
    value.ok !== true ||
    !SHA_40.test(value.commit ?? "") ||
    !Array.isArray(value.members) ||
    value.members.length === 0 ||
    !Array.isArray(value.problems) ||
    value.problems.length !== 0 ||
    !isFreshInstant(value.timestamp, now)
  ) {
    // A API responde 503 quando ha problema (e ai quem le e `classifyFleet`),
    // entao um 200 com `problems` e contrato quebrado. Mesmo assim, se a lista
    // veio, o dono merece saber QUAL peca — pela mesma peneira.
    throw new CheckError("FLEET_UNHEALTHY", {
      fleetProblems: isRecord(value) ? fleetProblemsFrom(value) : undefined,
    });
  }
  return releaseIdentity(value);
}

export function validateFrontendVersion(value, service) {
  assertNoSensitiveKeys(value);
  if (
    !isRecord(value) ||
    !sameKeys(value, VERSION_KEYS) ||
    value.service !== service ||
    !SHA_40.test(value.commit ?? "") ||
    !isInstant(value.builtAt) ||
    !/^sha256:[a-f0-9]{16}$/u.test(value.configFingerprint ?? "")
  ) {
    throw new CheckError("RELEASE_IDENTITY_INVALID");
  }
  return releaseIdentity(value);
}

export function validatePublicStatus(value, now) {
  // Scan before the exact-key assertion so a newly leaked field pages on the
  // first observation instead of waiting for the ordinary two-failure rule.
  assertNoSensitiveKeys(value);
  if (
    !isRecord(value) ||
    !sameKeys(value, PUBLIC_STATUS_KEYS) ||
    typeof value.open !== "boolean" ||
    !(value.reason === null || typeof value.reason === "string") ||
    !(value.nextOpenAt === null || isInstant(value.nextOpenAt)) ||
    !isInstant(value.serverNow) ||
    !isInstant(value.staleAfter) ||
    !isFreshInstant(value.serverNow, now)
  ) {
    throw new CheckError("STOREFRONT_STATUS_INVALID");
  }
  if (
    Date.parse(value.staleAfter) <= Date.parse(value.serverNow) ||
    Date.parse(value.staleAfter) <= now.getTime()
  ) {
    throw new CheckError("STOREFRONT_STATUS_INVALID");
  }
  return {};
}

export async function validateBackupManifest(
  value,
  { environment, manifestKey, backupPrefix, now },
) {
  if (!isRecord(value)) {
    throw new CheckError("BACKUP_CORRUPT", { immediate: true });
  }
  for (const key of Object.keys(value)) {
    if (!MANIFEST_KEYS.has(key)) {
      if (SENSITIVE_KEY.test(key)) {
        throw new CheckError("POSSIBLE_DATA_LEAK", { immediate: true });
      }
      throw new CheckError("BACKUP_CORRUPT", { immediate: true });
    }
  }
  if (!REQUIRED_MANIFEST_KEYS.every((key) => Object.hasOwn(value, key))) {
    throw new CheckError("BACKUP_CORRUPT", { immediate: true });
  }
  const finishedAt = Date.parse(value.finishedAt);
  const catalogVersion = manifestCatalogVersion(value);
  if (
    catalogVersion === null ||
    value.schemaVersion !== 1 ||
    value.status !== "COMMITTED" ||
    value.environment !== environment ||
    value.retentionClass !== "daily" ||
    value.dumpFormat !== "custom" ||
    value.encryption !== "age" ||
    !UUID.test(value.backupId ?? "") ||
    !SHA_40.test(value.gitSha ?? "") ||
    !isInstant(value.startedAt) ||
    !isInstant(value.finishedAt) ||
    Date.parse(value.startedAt) > finishedAt ||
    finishedAt > now.getTime() + 10 * 60 * 1_000 ||
    !Number.isSafeInteger(value.encryptedBytes) ||
    value.encryptedBytes <= 0 ||
    !Number.isSafeInteger(value.plaintextBytes) ||
    value.plaintextBytes <= 0 ||
    !Number.isSafeInteger(value.restoreListEntries) ||
    value.restoreListEntries <= 0 ||
    !HEX_64.test(value.encryptedSha256 ?? "") ||
    !HEX_64.test(value.plaintextSha256 ?? "") ||
    !HEX_64.test(value.financialCatalogSha256 ?? "") ||
    !HEX_64.test(value.financialFingerprintSha256 ?? "") ||
    !/^sha256:[a-f0-9]{24}$/u.test(value.recipientFingerprint ?? "") ||
    !isSafeText(value.migration) ||
    !isSafeText(value.postgresServerVersion) ||
    !isSafeText(value.pgDumpVersion) ||
    !validSentinels(value.sentinels) ||
    !validFinancialEvidence(
      value.financialCatalog,
      value.financialFingerprint,
      catalogVersion,
    ) ||
    !isRecord(value.financialFingerprint) ||
    !SAFE_OBJECT_KEY.test(value.objectKey ?? "") ||
    value.objectKey.includes("..") ||
    !value.objectKey.startsWith(backupPrefix) ||
    value.objectKey.replace(/\.dump\.age$/u, ".manifest.json") !==
      manifestKey ||
    (value.deploymentId !== undefined && !isSafeText(value.deploymentId))
  ) {
    throw new CheckError("BACKUP_CORRUPT", { immediate: true });
  }
  const expectedObjectKey = canonicalBackupObjectKey(value, backupPrefix);
  if (
    value.objectKey !== expectedObjectKey ||
    !(await hashMatches(
      value.financialCatalog,
      value.financialCatalogSha256,
    )) ||
    !(await hashMatches(
      value.financialFingerprint,
      value.financialFingerprintSha256,
    ))
  ) {
    throw new CheckError("BACKUP_CORRUPT", { immediate: true });
  }
  return {
    backupId: value.backupId,
    deploymentId: SAFE_DEPLOYMENT_ID.test(value.deploymentId ?? "")
      ? value.deploymentId
      : undefined,
    releaseSha: value.gitSha,
    finishedAt,
    objectKey: value.objectKey,
    encryptedBytes: value.encryptedBytes,
    encryptedSha256: value.encryptedSha256,
  };
}

function isSafeText(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 200 &&
    !/[\u0000-\u001f\u007f]/u.test(value)
  );
}

function validSentinels(value) {
  return (
    isRecord(value) &&
    sameKeys(value, SENTINEL_KEYS) &&
    Object.values(value).every(
      (entry) => typeof entry === "string" && /^\d+$/u.test(entry),
    )
  );
}

function validFinancialEvidence(catalog, fingerprint, catalogVersion) {
  if (
    !Array.isArray(catalog) ||
    catalog.length < 1 ||
    catalog.length > 200 ||
    !isRecord(fingerprint) ||
    !sameKeys(fingerprint, ["groups", "tables", "version"]) ||
    fingerprint.version !== 2 ||
    !isRecord(fingerprint.tables) ||
    !isRecord(fingerprint.groups)
  ) {
    return false;
  }
  const tables = [];
  const groupedTables = [];
  for (const entry of catalog) {
    if (
      !isRecord(entry) ||
      !sameKeys(entry, FINANCIAL_CATALOG_KEYS) ||
      !IDENTIFIER.test(entry.table ?? "") ||
      tables.includes(entry.table) ||
      !identifierArray(entry.columns, 1) ||
      !identifierArray(entry.identity, 1) ||
      !identifierArray(entry.scope, 0) ||
      !identifierArray(entry.money, 1) ||
      !identifierArray(entry.moneyArrays, 0) ||
      !(entry.group === null || IDENTIFIER.test(entry.group ?? ""))
    ) {
      return false;
    }
    const columns = new Set(entry.columns);
    if (
      ![
        ...entry.identity,
        ...entry.scope,
        ...entry.money,
        ...entry.moneyArrays,
        ...(entry.group ? [entry.group] : []),
      ].every((column) => columns.has(column)) ||
      !entry.money.every((column) =>
        isMoneyColumn(entry.table, column, catalogVersion),
      ) ||
      !entry.moneyArrays.every((column) => entry.money.includes(column))
    ) {
      return false;
    }
    tables.push(entry.table);
    if (entry.group) groupedTables.push(entry.table);
    if (!validAggregate(fingerprint.tables[entry.table], entry.money, true)) {
      return false;
    }
    if (entry.group) {
      const buckets = fingerprint.groups[entry.table];
      if (
        !isRecord(buckets) ||
        Object.keys(buckets).length > 1_000 ||
        !Object.entries(buckets).every(
          ([bucket, aggregate]) =>
            MD5.test(bucket) && validAggregate(aggregate, entry.money, false),
        )
      ) {
        return false;
      }
    }
  }
  return (
    sameKeys(fingerprint.tables, tables) &&
    sameKeys(fingerprint.groups, groupedTables)
  );
}

function validAggregate(value, moneyColumns, includeDigest) {
  if (!isRecord(value)) return false;
  const expected = [
    "rows",
    ...moneyColumns.map((column) => `sum_${column}`),
    ...(includeDigest ? ["digest"] : []),
  ];
  return (
    sameKeys(value, expected) &&
    expected
      .filter((key) => key !== "digest")
      .every(
        (key) =>
          typeof value[key] === "string" && INTEGER_TEXT.test(value[key]),
      ) &&
    (!includeDigest || MD5.test(value.digest ?? ""))
  );
}

function identifierArray(value, minimum) {
  return (
    Array.isArray(value) &&
    value.length >= minimum &&
    value.length <= 500 &&
    new Set(value).size === value.length &&
    value.every((entry) => IDENTIFIER.test(entry ?? ""))
  );
}

function canonicalBackupObjectKey(value, backupPrefix) {
  const started = new Date(value.startedAt);
  const stamp = started
    .toISOString()
    .replace(/[-:]/gu, "")
    .replace(/\.\d{3}Z$/u, "Z");
  const [year, month] = value.startedAt.slice(0, 7).split("-");
  return `${backupPrefix}${year}/${month}/${stamp}_${value.gitSha}_${value.backupId}.dump.age`;
}

async function hashMatches(value, expected) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(stableJson(value)),
  );
  const actual = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return actual === expected;
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function validateBackupObject(head, manifest, environment) {
  const metadata = head?.customMetadata;
  if (
    !head ||
    head.size !== manifest.encryptedBytes ||
    !isRecord(metadata) ||
    metadata["backup-id"] !== manifest.backupId ||
    metadata["encrypted-sha256"] !== manifest.encryptedSha256 ||
    metadata.environment !== environment ||
    metadata["schema-version"] !== "1"
  ) {
    throw new CheckError("BACKUP_CORRUPT", { immediate: true });
  }
}

export function parseJsonBytes(bytes, maxBytes = 64 * 1_024) {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > maxBytes) {
    throw new CheckError("RESPONSE_TOO_LARGE");
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new CheckError("CONTRACT_INVALID");
  }
}

function releaseIdentity(value) {
  return {
    releaseSha: value.commit,
    deploymentId:
      typeof value.deploymentId === "string" &&
      SAFE_DEPLOYMENT_ID.test(value.deploymentId)
        ? value.deploymentId
        : undefined,
  };
}

function isInstant(value) {
  return (
    typeof value === "string" &&
    OFFSET_INSTANT.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function isFreshInstant(value, now) {
  return (
    isInstant(value) &&
    now instanceof Date &&
    Number.isFinite(now.getTime()) &&
    Math.abs(now.getTime() - Date.parse(value)) <= 2 * 60 * 1_000
  );
}

function sameKeys(value, keys) {
  return Object.keys(value).sort().join(",") === [...keys].sort().join(",");
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
