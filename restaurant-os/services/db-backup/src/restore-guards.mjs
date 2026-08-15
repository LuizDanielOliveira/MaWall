import { BackupError, assertBackup } from "./errors.mjs";

/**
 * Guardas de preflight do restore: quem pode ser alvo e se ha espaco no scratch.
 *
 * Os dois defeitos que este modulo fecha sairam do PRIMEIRO ensaio real de
 * restore (15/08/2026), onde o backup estava integro e o ferramental e que
 * falhou.
 *
 * ---------------------------------------------------------------------------
 * 1) ALVO DESCARTAVEL (defeito 4)
 *
 * Antes, a unica confirmacao era `RESTORE_CONFIRM_DATABASE === <nome do banco>`.
 * O PostgreSQL de producao no Railway chama-se literalmente `railway`, logo
 * `RESTORE_CONFIRM_DATABASE=railway` apontando a URL de PRODUCAO passava na
 * guarda. Quem impedia o desastre era a checagem seguinte
 * (`assertDatabaseEmpty`) — isso e sorte, nao desenho: basta um banco de
 * producao acidentalmente vazio, ou uma futura mudanca na ordem dos passos,
 * para a sorte acabar.
 *
 * Criterio adotado, fail-closed, com DUAS camadas independentes que precisam
 * valer AO MESMO TEMPO:
 *
 *   Camada A — HOST reconhecido: loopback (127.0.0.0/8, ::1, localhost) ou um
 *   hostname escrito a mao em RESTORE_ALLOWED_HOSTS. O drill do runbook sempre
 *   passa por um tunel local, entao loopback e o caso normal; colar a URL
 *   interna/publica de producao no lugar da do tunel para aqui.
 *
 *   Camada B — NOME reconhecidamente descartavel: o nome do banco precisa
 *   carregar um marcador de descarte (token `drill` delimitado por inicio/fim
 *   ou `_`/`-`) ou o prefixo hermetico `mawall_bkp_test_` que o harness de
 *   integracao ja exige.
 *
 * As duas sao necessarias porque cada uma cobre exatamente o buraco da outra:
 *
 *   - loopback sozinho NAO prova descarte: `railway connect`/proxy abre um
 *     tunel em 127.0.0.1 que aponta para o PostgreSQL de PRODUCAO;
 *   - marcador sozinho ficaria refem de um nome de banco; somado ao host,
 *     acertar producao passa a exigir dois erros independentes.
 *
 * Consequencia desejada e testada: NENHUMA variavel isolada abre o caminho ate
 * producao. RESTORE_ALLOWED_HOSTS afrouxa apenas a camada A; o banco `railway`
 * continua recusado pela camada B, com ou sem allowlist.
 *
 * ---------------------------------------------------------------------------
 * 2) ESPACO DO SCRATCH (defeito 6)
 *
 * O drill mantem no diretorio temporario o ciphertext E o dump claro ao mesmo
 * tempo. O manifest ja publica os dois numeros (`encryptedBytes` e
 * `plaintextBytes`), mas nada os comparava com o disco: o ensaio so descobria a
 * falta de espaco no fundo do processo, depois de baixar centenas de MB e
 * gastar a janela do drill. O preflight abaixo transforma isso em recusa
 * imediata, legivel e com codigo proprio.
 */

const LOOPBACK_HOSTNAMES = new Set([
  "localhost",
  "::1",
  "0:0:0:0:0:0:0:1",
  "0000:0000:0000:0000:0000:0000:0000:0001",
]);
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u;
const ALLOWED_HOST_ENTRY = /^[a-z0-9][a-z0-9._:-]{0,252}$/u;
const MAXIMUM_ALLOWED_HOSTS = 8;
const DATABASE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,62}$/u;

/**
 * Marcadores que tornam um nome de banco reconhecidamente descartavel. Sao
 * poucos de proposito: cada padrao novo e uma forma nova de um banco vivo se
 * disfarcar de rascunho.
 */
const DISPOSABLE_NAME_PATTERNS = Object.freeze([
  /(^|[_-])drill([_-]|$)/u,
  /^mawall_bkp_test_[a-z0-9_]+$/u,
]);

/**
 * Nomes que nunca podem ser alvo, mesmo que alguem os confirme letra por letra.
 * `railway` esta aqui porque e o nome literal do banco de producao; os demais
 * sao administrativos ou obviamente vivos. A camada B ja recusaria todos (nenhum
 * carrega marcador), mas o codigo dedicado deixa o operador ver o que quase fez.
 */
const NEVER_RESTORE_TARGETS = new Set([
  "railway",
  "postgres",
  "template0",
  "template1",
  "prod",
  "production",
  "producao",
  "main",
  "defaultdb",
  "restaurant_os",
]);

/** Folga sobre ciphertext + dump claro exigida no diretorio temporario. */
const SCRATCH_HEADROOM_RATIO = 0.2;
/**
 * Piso absoluto de folga: um filesystem levado ao ultimo bloco quebra muito
 * alem deste drill (log, temporario do pg_restore, o proprio SO), e 256 MiB e
 * barato em qualquer estacao onde o runbook manda rodar o ensaio.
 */
const SCRATCH_MINIMUM_HEADROOM_BYTES = 256 * 1024 * 1024;

export function parseRestoreDatabaseUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new BackupError(
      "RESTORE_DATABASE_URL_INVALID",
      "RESTORE_DATABASE_URL precisa ser uma URL PostgreSQL valida.",
    );
  }
  assertBackup(
    new Set(["postgres:", "postgresql:"]).has(parsed.protocol) &&
      parsed.hostname &&
      parsed.pathname.length > 1,
    "RESTORE_DATABASE_URL_INVALID",
    "RESTORE_DATABASE_URL precisa identificar host e banco PostgreSQL.",
  );
  let database;
  try {
    database = decodeURIComponent(parsed.pathname.slice(1));
  } catch {
    throw new BackupError(
      "RESTORE_DATABASE_URL_INVALID",
      "O nome do banco de restore possui encoding invalido.",
    );
  }
  assertBackup(
    DATABASE_NAME.test(database) && !database.includes(".."),
    "RESTORE_DATABASE_NAME_INVALID",
    "O nome do banco de restore possui formato inseguro.",
  );
  return Object.freeze({
    hostname: normalizeHost(parsed.hostname),
    port: parsed.port || "5432",
    database,
  });
}

/**
 * Le RESTORE_ALLOWED_HOSTS. Entrada explicita, exata e curta: sem curinga, sem
 * faixa, sem espaco em branco escondido. A allowlist so pode ampliar a camada A;
 * ela nunca alcanca a camada B.
 */
export function parseAllowedRestoreHosts(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === "") {
    return Object.freeze([]);
  }
  const entries = String(raw)
    .split(",")
    .map((entry) => normalizeHost(entry.trim()));
  assertBackup(
    entries.length <= MAXIMUM_ALLOWED_HOSTS,
    "RESTORE_ALLOWED_HOSTS_INVALID",
    `RESTORE_ALLOWED_HOSTS aceita no maximo ${MAXIMUM_ALLOWED_HOSTS} hosts exatos.`,
  );
  for (const entry of entries) {
    assertBackup(
      entry.length > 0 &&
        ALLOWED_HOST_ENTRY.test(entry) &&
        !entry.includes("*") &&
        !entry.includes("..") &&
        !new Set(["0.0.0.0", "::", "any", "all"]).has(entry),
      "RESTORE_ALLOWED_HOSTS_INVALID",
      "RESTORE_ALLOWED_HOSTS precisa listar hostnames exatos, sem curinga nem faixa.",
    );
  }
  return Object.freeze([...new Set(entries)]);
}

/**
 * Recusa qualquer alvo de restore que nao seja reconhecidamente descartavel.
 * Retorna o descritor do alvo (sem credencial) para quem quiser registrar.
 */
export function assertDisposableRestoreTarget({
  databaseUrl,
  allowedHosts = [],
} = {}) {
  const target = parseRestoreDatabaseUrl(databaseUrl);
  const lowered = target.database.toLowerCase();

  assertBackup(
    !NEVER_RESTORE_TARGETS.has(lowered),
    "RESTORE_TARGET_IS_PRODUCTION",
    "O alvo do restore usa um nome de banco vivo ou administrativo; o drill exige um banco descartavel proprio.",
  );

  const allowance = hostAllowance(
    target.hostname,
    normalizeAllowedHosts(allowedHosts),
  );
  assertBackup(
    allowance !== null,
    "RESTORE_TARGET_HOST_FORBIDDEN",
    "O host do restore nao e loopback nem consta em RESTORE_ALLOWED_HOSTS; o drill nunca escreve num host que ninguem declarou.",
  );

  assertBackup(
    DISPOSABLE_NAME_PATTERNS.some((pattern) => pattern.test(lowered)),
    "RESTORE_TARGET_NOT_DISPOSABLE",
    "O nome do banco de restore precisa carregar o marcador de descarte (token drill) ou o prefixo mawall_bkp_test_.",
  );

  return Object.freeze({ ...target, hostAllowance: allowance });
}

/** Quanto de disco o drill precisa antes de baixar o primeiro byte. */
export function restoreScratchRequirement(manifest) {
  const plaintextBytes = manifest?.plaintextBytes;
  const encryptedBytes = manifest?.encryptedBytes;
  assertBackup(
    Number.isSafeInteger(plaintextBytes) &&
      plaintextBytes > 0 &&
      Number.isSafeInteger(encryptedBytes) &&
      encryptedBytes > 0,
    "RESTORE_SCRATCH_REQUIREMENT_UNKNOWN",
    "O manifest nao informa os tamanhos claro e cifrado exigidos pelo preflight de espaco.",
  );
  // Ciphertext e dump claro coexistem no scratch: o age escreve o claro sem
  // apagar o cifrado, que ainda sera conferido por checksum.
  const workingBytes = plaintextBytes + encryptedBytes;
  const headroomBytes = Math.max(
    Math.ceil(workingBytes * SCRATCH_HEADROOM_RATIO),
    SCRATCH_MINIMUM_HEADROOM_BYTES,
  );
  return Object.freeze({
    plaintextBytes,
    encryptedBytes,
    workingBytes,
    headroomBytes,
    requiredBytes: workingBytes + headroomBytes,
  });
}

export function assertRestoreScratchSpace({ manifest, freeBytes }) {
  const requirement = restoreScratchRequirement(manifest);
  assertBackup(
    typeof freeBytes === "number" &&
      Number.isFinite(freeBytes) &&
      freeBytes >= 0,
    "RESTORE_SCRATCH_SPACE_UNMEASURABLE",
    "O preflight nao conseguiu medir o espaco livre do scratch; o restore recusa comecar as cegas.",
  );
  assertBackup(
    freeBytes >= requirement.requiredBytes,
    "RESTORE_SCRATCH_SPACE_INSUFFICIENT",
    `O scratch do restore precisa de ${mebibytes(requirement.requiredBytes)} MiB livres ` +
      `(${mebibytes(requirement.workingBytes)} MiB de cifrado + claro mais folga) e tem ${mebibytes(freeBytes)} MiB.`,
  );
  return Object.freeze({ ...requirement, freeBytes });
}

function hostAllowance(hostname, allowedHosts) {
  if (isLoopbackHost(hostname)) return "loopback";
  if (allowedHosts.includes(hostname)) return "allowlist";
  return null;
}

function isLoopbackHost(hostname) {
  if (LOOPBACK_HOSTNAMES.has(hostname)) return true;
  const octets = IPV4.exec(hostname);
  if (!octets) return false;
  const numbers = octets.slice(1).map((value) => Number(value));
  return (
    numbers.every((value) => Number.isInteger(value) && value <= 255) &&
    numbers[0] === 127
  );
}

function normalizeAllowedHosts(allowedHosts) {
  if (!allowedHosts) return [];
  const list = Array.isArray(allowedHosts)
    ? allowedHosts
    : typeof allowedHosts?.[Symbol.iterator] === "function"
      ? [...allowedHosts]
      : [];
  return list.map((entry) => normalizeHost(String(entry)));
}

function normalizeHost(hostname) {
  const value = String(hostname ?? "")
    .trim()
    .toLowerCase();
  return value.startsWith("[") && value.endsWith("]")
    ? value.slice(1, -1)
    : value;
}

function mebibytes(bytes) {
  return Math.round(bytes / (1024 * 1024));
}
