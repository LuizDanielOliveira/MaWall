/**
 * RECIBO GO LOCAL ASSINADO PELO DONO (11/10/2026).
 *
 * POR QUE EXISTE. O executor GO do GitHub Actions (`go-promotion.yml`) prende
 * a promocao a um token OIDC emitido dentro de um job, a um ambiente protegido
 * e a CodeQL — e o Actions nao roda neste repositorio desde 28/09/2026. O dono
 * decidiu em 11/10/2026: "github actions nao sera liberado agora, só daqui 1
 * mes, mas precisa ficar go SEM ELE!" (docs/releases/
 * go-local-sem-actions-decisao-do-dono-2026-10-11.md). Este modulo define a
 * raiz de assinatura que substitui o OIDC: um recibo JSON CANONICO, versionado
 * em `docs/releases/evidence/go/<commit>/receipt.json`, assinado com a chave
 * SSH ed25519 do dono (`ssh-keygen -Y sign`, namespace `mawall-go-local`) e
 * conferido contra `docs/releases/go-local-allowed-signers`, versionado no
 * proprio candidato.
 *
 * POR QUE SSHSIG. E um formato aberto e estavel (PROTOCOL.sshsig do OpenSSH),
 * a ferramenta ja existe em toda maquina com Git (Windows inclusive), a chave
 * privada nunca sai da maquina do dono e a verificacao nao precisa de rede nem
 * de servico de terceiro. A verificacao aqui e FEITA DUAS VEZES quando da: em
 * Node puro (ed25519 do `node:crypto`, sem dependencia) e pelo `ssh-keygen -Y
 * verify` quando ele esta instalado — as duas precisam concordar.
 *
 * O SUJEITO. Como a atestacao do gate, o recibo nao pode conter o SHA do
 * commit que o carrega. A ligacao e o sujeito GO: sha256 de `git ls-tree -r -z
 * --full-tree` SEM os diretorios `evidence/gate/` (atestacoes) e
 * `evidence/go/` (recibos). Qualquer byte fora deles — codigo, escopo,
 * manifesto, inventario, provas de producao, allowed_signers — muda o sujeito
 * e invalida o recibo.
 *
 * LIMITE HONESTO. A assinatura prova QUEM declarou (a chave do dono) e O QUE
 * foi declarado (os bytes); nao prova que a maquina do dono estava limpa nem
 * que cada leitura de producao nao foi forjada antes de ser registrada. E a
 * mesma confianca que o dono ja da a atestacao local, agora com assinatura.
 */

import { execFileSync, spawnSync } from "node:child_process";
import {
  createHash,
  createPublicKey,
  verify as verifySignature,
} from "node:crypto";

import { ATTESTATION_PREFIX } from "./gate-attestation.mjs";

export const GO_RECEIPT_KIND = "mawall.go-local.receipt";
export const GO_RECEIPT_SCHEMA_VERSION = 1;
export const GO_RECEIPT_DIR = "restaurant-os/docs/releases/evidence/go";
export const GO_RECEIPT_PREFIX = `${GO_RECEIPT_DIR}/`;
export const GO_SIGNATURE_NAMESPACE = "mawall-go-local";
export const ALLOWED_SIGNERS_PATH =
  "restaurant-os/docs/releases/go-local-allowed-signers";
export const GO_DECISION_PATH =
  "restaurant-os/docs/releases/go-local-sem-actions-decisao-do-dono-2026-10-11.md";
export const GO_SUBJECT_EXCLUDED_PREFIXES = Object.freeze([
  ATTESTATION_PREFIX,
  GO_RECEIPT_PREFIX,
]);
export const GO_SUBJECT_ALGORITHM =
  "sha256(git ls-tree -r -z --full-tree) sem restaurant-os/docs/releases/evidence/gate/ e restaurant-os/docs/releases/evidence/go/";

/** Os unicos arquivos que podem morar em `evidence/go/<commit>/`. */
export const GO_BUNDLE_FILES = Object.freeze({
  "receipt.json": "recibo canonico",
  "receipt.json.sig": "assinatura SSHSIG do recibo",
  "release-preflight.json": "evidencia do release:preflight",
  "release-verify.json": "evidencia do release:verify",
  "security-local.json": "resumo do security:local --todas",
  "navegador-loja-1.json": "relatorio do check:menu:browser",
  "navegador-loja-2.json": "relatorio do check:menu:browser",
  "navegador-loja-3.json": "relatorio do check:menu:browser",
});

const FULL_SHA = /^[0-9a-f]{40}$/u;
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const SIGNATURE_ARMOR =
  /^-----BEGIN SSH SIGNATURE-----\r?\n([A-Za-z0-9+/=\r\n]+?)\r?\n-----END SSH SIGNATURE-----\r?\n?$/u;

// ─────────────────────────────────────────────────────── JSON canonico ──

/**
 * JSON canonico: chaves em ordem lexicografica em todo nivel, sem espaco,
 * listas na ordem dada. Recusa o que nao tem forma unica (undefined, NaN,
 * funcao, objeto que nao e plano).
 */
export function canonicalJson(value) {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string"
  ) {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new TypeError("numero nao finito no recibo");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => {
        if (value[key] === undefined)
          throw new TypeError(`chave ${key} indefinida no recibo`);
        return `${JSON.stringify(key)}:${canonicalJson(value[key])}`;
      })
      .join(",")}}`;
  }
  throw new TypeError(`valor sem forma canonica no recibo: ${typeof value}`);
}

/** Os bytes exatos que o dono assina. */
export function receiptBytes(receipt) {
  return Buffer.from(`${canonicalJson(receipt)}\n`, "utf8");
}

export function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

// ───────────────────────────────────────────────────────────── sujeito ──

/** Sujeito GO de um commit (ver o cabecalho). `git` e o executor sincrono. */
export function computeGoSubject(git, commit) {
  const raw = git.buffer(["ls-tree", "-r", "-z", "--full-tree", commit]);
  const prefixes = GO_SUBJECT_EXCLUDED_PREFIXES.map((prefix) =>
    Buffer.from(prefix, "utf8"),
  );
  const hash = createHash("sha256");
  const excluded = [];
  let start = 0;
  while (start < raw.length) {
    let end = raw.indexOf(0, start);
    if (end < 0) end = raw.length;
    const entry = raw.subarray(start, end);
    start = end + 1;
    if (entry.length === 0) continue;
    const tab = entry.indexOf(9);
    if (tab < 0) throw new Error(`ls-tree inesperado em ${commit}`);
    const path = entry.subarray(tab + 1);
    const skip = prefixes.some(
      (prefix) =>
        path.length > prefix.length &&
        path.subarray(0, prefix.length).equals(prefix),
    );
    if (skip) {
      const [mode, type, oid] = entry
        .subarray(0, tab)
        .toString("utf8")
        .split(" ");
      excluded.push({ mode, type, oid, path: path.toString("utf8") });
      continue;
    }
    hash.update(entry);
    hash.update(Buffer.from([0]));
  }
  return {
    algorithm: GO_SUBJECT_ALGORITHM,
    digest: hash.digest("hex"),
    tree: git.text(["rev-parse", `${commit}^{tree}`]),
    excluded,
  };
}

/**
 * O diretorio de recibos so pode ter `<commit de 40 hex>/<arquivo conhecido>`,
 * modo 100644. O que fica fora do sujeito nunca pode ser codigo.
 */
export function goDirectoryProblems(excluded) {
  const problems = [];
  for (const entry of excluded) {
    if (!entry.path.startsWith(GO_RECEIPT_PREFIX)) continue;
    const relative = entry.path.slice(GO_RECEIPT_PREFIX.length);
    const [commit, name, ...rest] = relative.split("/");
    if (
      rest.length > 0 ||
      !FULL_SHA.test(commit ?? "") ||
      !Object.hasOwn(GO_BUNDLE_FILES, name ?? "")
    ) {
      problems.push(`arquivo nao permitido em ${GO_RECEIPT_DIR}: ${relative}`);
    } else if (entry.mode !== "100644" || entry.type !== "blob") {
      problems.push(`${relative}: modo ${entry.mode} (${entry.type})`);
    }
  }
  return problems;
}

// ────────────────────────────────────────────────────── allowed_signers ──

/**
 * `allowed_signers` do OpenSSH, so com o que este recibo usa: principal(is),
 * opcoes opcionais (`namespaces="..."`, `valid-after`, `valid-before`), tipo e
 * chave. So ed25519 e aceito: e o que `ssh-keygen -t ed25519` gera e o que a
 * verificacao em Node confere sem dependencia.
 */
export function parseAllowedSigners(text) {
  const entries = [];
  const problems = [];
  String(text ?? "")
    .split(/\r?\n/u)
    .forEach((rawLine, index) => {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) return;
      const tokens = line.match(/(?:[^\s"]+|"[^"]*")+/gu) ?? [];
      const principals = tokens.shift();
      let options = null;
      if (tokens[0] && !/^(ssh-|sk-|ecdsa-)/u.test(tokens[0]))
        options = tokens.shift();
      const keyType = tokens.shift();
      const keyBase64 = tokens.shift();
      if (!principals || !keyType || !keyBase64) {
        problems.push(`linha ${index + 1}: entrada incompleta`);
        return;
      }
      if (keyType !== "ssh-ed25519") {
        problems.push(
          `linha ${index + 1}: so ssh-ed25519 e aceito (achei ${keyType})`,
        );
        return;
      }
      const blob = Buffer.from(keyBase64, "base64");
      const parsed = readSshString(blob, 0);
      const key = parsed && readSshString(blob, parsed.next);
      if (
        !parsed ||
        parsed.value.toString("utf8") !== "ssh-ed25519" ||
        !key ||
        key.value.length !== 32
      ) {
        problems.push(`linha ${index + 1}: chave ssh-ed25519 malformada`);
        return;
      }
      let namespaces = null;
      for (const option of String(options ?? "")
        .split(",")
        .filter(Boolean)) {
        const match = option.match(/^namespaces="([^"]*)"$/u);
        if (match) namespaces = match[1].split(",").map((item) => item.trim());
      }
      entries.push({
        principals: principals.split(","),
        namespaces,
        options,
        keyType,
        publicKeyBlob: blob,
        fingerprint: sshFingerprint(blob),
      });
    });
  return { entries, problems };
}

export function sshFingerprint(publicKeyBlob) {
  return `SHA256:${createHash("sha256").update(publicKeyBlob).digest("base64").replace(/=+$/u, "")}`;
}

// ─────────────────────────────────────────────────────────── SSHSIG ──

function readSshString(buffer, offset) {
  if (offset + 4 > buffer.length) return null;
  const length = buffer.readUInt32BE(offset);
  const start = offset + 4;
  if (start + length > buffer.length) return null;
  return {
    value: buffer.subarray(start, start + length),
    next: start + length,
  };
}

function sshString(bytes) {
  const value = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, "utf8");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(value.length);
  return Buffer.concat([length, value]);
}

/** Desarma e decodifica uma assinatura `-----BEGIN SSH SIGNATURE-----`. */
export function parseSshSignature(armored) {
  const match = String(armored ?? "").match(SIGNATURE_ARMOR);
  if (!match) throw new Error("assinatura sem a armadura SSH SIGNATURE");
  const blob = Buffer.from(match[1].replace(/\s+/gu, ""), "base64");
  if (blob.subarray(0, 6).toString("latin1") !== "SSHSIG")
    throw new Error("assinatura sem o preambulo SSHSIG");
  if (blob.length < 10 || blob.readUInt32BE(6) !== 1)
    throw new Error("versao SSHSIG desconhecida");
  let offset = 10;
  const fields = [];
  for (let index = 0; index < 5; index += 1) {
    const field = readSshString(blob, offset);
    if (!field) throw new Error("assinatura SSHSIG truncada");
    fields.push(field.value);
    offset = field.next;
  }
  if (offset !== blob.length)
    throw new Error("bytes sobrando na assinatura SSHSIG");
  const [publicKeyBlob, namespace, reserved, hashAlgorithm, signatureBlob] =
    fields;
  return {
    publicKeyBlob,
    namespace: namespace.toString("utf8"),
    reserved,
    hashAlgorithm: hashAlgorithm.toString("utf8"),
    signatureBlob,
  };
}

/** O que o SSHSIG assina de fato (PROTOCOL.sshsig, "Signed Data"). */
export function sshsigSignedData({
  message,
  namespace,
  hashAlgorithm,
  reserved = Buffer.alloc(0),
}) {
  const digest = createHash(hashAlgorithm).update(message).digest();
  return Buffer.concat([
    Buffer.from("SSHSIG", "latin1"),
    sshString(namespace),
    sshString(reserved),
    sshString(hashAlgorithm),
    sshString(digest),
  ]);
}

/**
 * Verificacao SSHSIG em Node, sem `ssh-keygen`: namespace exato, hash sha512
 * ou sha256, chave ed25519 listada para o principal (e, se a linha restringe,
 * para o namespace) e assinatura ed25519 valida sobre os dados SSHSIG.
 */
export function verifySshSignatureNative({
  message,
  armored,
  allowedSigners,
  principal,
  namespace = GO_SIGNATURE_NAMESPACE,
}) {
  const problems = [];
  let signature;
  try {
    signature = parseSshSignature(armored);
  } catch (error) {
    return { valid: false, problems: [error.message], fingerprint: null };
  }
  if (signature.namespace !== namespace)
    problems.push(`namespace ${signature.namespace} != ${namespace}`);
  if (!["sha512", "sha256"].includes(signature.hashAlgorithm)) {
    problems.push(`hash ${signature.hashAlgorithm} nao aceito`);
  }
  const keyType = readSshString(signature.publicKeyBlob, 0);
  const rawKey =
    keyType && readSshString(signature.publicKeyBlob, keyType.next);
  if (
    !keyType ||
    keyType.value.toString("utf8") !== "ssh-ed25519" ||
    !rawKey ||
    rawKey.value.length !== 32
  ) {
    problems.push("a assinatura nao e de chave ssh-ed25519");
  }
  const sigType = readSshString(signature.signatureBlob, 0);
  const rawSig =
    sigType && readSshString(signature.signatureBlob, sigType.next);
  if (
    !sigType ||
    sigType.value.toString("utf8") !== "ssh-ed25519" ||
    !rawSig ||
    rawSig.value.length !== 64
  ) {
    problems.push("bloco de assinatura ed25519 malformado");
  }
  const fingerprint = sshFingerprint(signature.publicKeyBlob);
  const listed = (allowedSigners?.entries ?? []).find(
    (entry) =>
      entry.publicKeyBlob.equals(signature.publicKeyBlob) &&
      entry.principals.includes(principal) &&
      (entry.namespaces === null || entry.namespaces.includes(namespace)),
  );
  if (!listed)
    problems.push(
      `chave ${fingerprint} nao esta em allowed_signers para ${principal} no namespace ${namespace}`,
    );
  if (problems.length > 0) return { valid: false, problems, fingerprint };
  const publicKey = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, rawKey.value]),
    format: "der",
    type: "spki",
  });
  const data = sshsigSignedData({
    message,
    namespace,
    hashAlgorithm: signature.hashAlgorithm,
    reserved: signature.reserved,
  });
  const valid = verifySignature(null, data, publicKey, rawSig.value);
  return {
    valid,
    problems: valid ? [] : ["assinatura ed25519 invalida para estes bytes"],
    fingerprint,
  };
}

// ──────────────────────────────────────────────────────── ssh-keygen ──

export function sshKeygenAvailable(command = "ssh-keygen") {
  const result = spawnSync(command, ["-Y", "check-novalidate", "-n", "x"], {
    input: "",
    encoding: "utf8",
  });
  return !result.error;
}

/**
 * A segunda opiniao: `ssh-keygen -Y verify`. Devolve `available: false`
 * quando a ferramenta nao existe; o chamador decide se isso e aceitavel.
 */
export function verifyWithSshKeygen({
  message,
  signaturePath,
  allowedSignersPath,
  principal,
  namespace = GO_SIGNATURE_NAMESPACE,
  command = "ssh-keygen",
}) {
  if (!sshKeygenAvailable(command))
    return { available: false, valid: false, output: "" };
  const result = spawnSync(
    command,
    [
      "-Y",
      "verify",
      "-f",
      allowedSignersPath,
      "-I",
      principal,
      "-n",
      namespace,
      "-s",
      signaturePath,
    ],
    { input: message, encoding: "utf8" },
  );
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  return { available: true, valid: result.status === 0, output };
}

/** `ssh-keygen -Y sign`: grava `<arquivo>.sig`. A senha da chave e pedida no terminal. */
export function signWithSshKeygen({
  keyPath,
  filePath,
  namespace = GO_SIGNATURE_NAMESPACE,
  command = "ssh-keygen",
  interactive = true,
}) {
  execFileSync(
    command,
    ["-Y", "sign", "-f", keyPath, "-n", namespace, filePath],
    {
      stdio: interactive ? "inherit" : ["ignore", "pipe", "pipe"],
    },
  );
  return `${filePath}.sig`;
}

// ──────────────────────────────────────────────────── forma do recibo ──

const RECEIPT_KEYS = Object.freeze([
  "candidate",
  "decision",
  "decisions",
  "gates",
  "inventory",
  "kind",
  "manifest",
  "production",
  "programTruth",
  "promotedAt",
  "promotion",
  "proofs",
  "residualRisks",
  "schemaVersion",
  "scope",
  "signer",
]);

/** Forma minima do recibo; o conteudo e conferido contra a arvore por quem verifica. */
export function receiptShapeProblems(receipt) {
  const problems = [];
  if (
    receipt === null ||
    typeof receipt !== "object" ||
    Array.isArray(receipt)
  ) {
    return ["recibo deve ser um objeto"];
  }
  const keys = Object.keys(receipt).sort();
  if (keys.join("\n") !== [...RECEIPT_KEYS].sort().join("\n")) {
    problems.push(
      `recibo deve ter exatamente as chaves ${JSON.stringify(RECEIPT_KEYS)}`,
    );
    return problems;
  }
  if (receipt.schemaVersion !== GO_RECEIPT_SCHEMA_VERSION)
    problems.push("recibo schemaVersion invalido");
  if (receipt.kind !== GO_RECEIPT_KIND)
    problems.push(`recibo kind deve ser ${GO_RECEIPT_KIND}`);
  if (receipt.decision !== "GO") problems.push('recibo decision deve ser "GO"');
  if (!FULL_SHA.test(String(receipt.candidate?.commit ?? "")))
    problems.push("recibo candidate.commit invalido");
  if (receipt.candidate?.subject?.algorithm !== GO_SUBJECT_ALGORITHM) {
    problems.push("recibo candidate.subject.algorithm diverge");
  }
  if (
    !/^[0-9a-f]{64}$/u.test(String(receipt.candidate?.subject?.digest ?? ""))
  ) {
    problems.push("recibo candidate.subject.digest invalido");
  }
  if (receipt.signer?.namespace !== GO_SIGNATURE_NAMESPACE)
    problems.push("recibo signer.namespace diverge");
  if (receipt.signer?.allowedSigners?.path !== ALLOWED_SIGNERS_PATH) {
    problems.push("recibo signer.allowedSigners.path diverge");
  }
  if (
    typeof receipt.signer?.principal !== "string" ||
    !receipt.signer.principal
  ) {
    problems.push("recibo signer.principal vazio");
  }
  if (
    !Array.isArray(receipt.residualRisks) ||
    receipt.residualRisks.length === 0
  ) {
    problems.push("recibo sem riscos residuais declarados");
  }
  return problems;
}
