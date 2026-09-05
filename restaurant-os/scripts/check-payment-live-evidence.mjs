#!/usr/bin/env node
/**
 * VALIDADOR DO EVIDENCE PACK DA PROVA AO VIVO — `payments-live.json`.
 *
 * Uso, a partir de `restaurant-os/`:
 *
 *   pnpm check:payment-live-evidence -- --file=<pack-v2.json>
 *     --expect-sha=<SHA40> --expect-branch=<Branch.id>
 *     --expect-profile=<beta-online|online-with-point>
 *     --release-manifest=<manifest.json> --expect-manifest-sha256=<SHA256>
 *
 * FAIL-CLOSED: arquivo ausente, ilegivel, grande demais, JSON com chave
 * duplicada, schema fora do contrato, caso obrigatorio faltando, id no formato
 * errado, segredo/PAN/CPF em qualquer string — tudo termina em exit 1 com a
 * lista completa de problemas. Exit 0 so quando a lista esta vazia, e ai a
 * saida separa casos financeiros reais de cenarios controlados. Exit 0 valida
 * estrutura/bindings; nunca declara GO nem autentica sozinho fontes remotas.
 *
 * As regras moram em `scripts/lib/payment-live-evidence.mjs`; o roteiro que
 * produz o arquivo e `docs/runbooks/mercadopago-go.md`. Este arquivo so cuida
 * de argumento, disco e exit code.
 */
import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  PAYMENT_LIVE_EVIDENCE_MAX_BYTES,
  PAYMENT_EVIDENCE_PROFILES,
  paymentEvidenceProfileFromManifest,
  paymentLiveEvidenceProblems,
} from "./lib/payment-live-evidence.mjs";
import { parseStrictJson } from "./lib/strict-json.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DEFAULT_FILE = "docs/releases/evidence/payments-live.json";

function argumentValue(name) {
  const prefix = `--${name}=`;
  const found = process.argv
    .slice(2)
    .find((argument) => argument.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() : undefined;
}

const filePath = resolve(root, argumentValue("file") ?? DEFAULT_FILE);
const expectedSha = argumentValue("expect-sha");
const expectedBranchId = argumentValue("expect-branch");
const expectedProfile = argumentValue("expect-profile");
const expectedManifestSha256 = argumentValue("expect-manifest-sha256");
const releaseManifestPath = argumentValue("release-manifest");
const failures = [];

// The producer document must not select which required rails it can omit.
// The caller supplies the reviewed candidate manifest digest independently.
const argumentNames = new Set([
  "file",
  "expect-sha",
  "expect-branch",
  "expect-profile",
  "expect-manifest-sha256",
  "release-manifest",
]);
const seenArguments = new Set();
for (const argument of process.argv.slice(2)) {
  if (argument === "--") continue;
  const match = /^--([a-z0-9-]+)=.+$/u.exec(argument);
  if (!match || !argumentNames.has(match[1]) || seenArguments.has(match[1])) {
    failures.push(
      `argumento desconhecido, vazio ou duplicado: ${argument.split("=")[0]}`,
    );
  } else seenArguments.add(match[1]);
}
if (!/^[0-9a-f]{40}$/iu.test(expectedSha ?? ""))
  failures.push("--expect-sha: SHA completo obrigatorio");
if (
  !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(
    expectedBranchId ?? "",
  )
)
  failures.push("--expect-branch: UUID obrigatorio");
if (!PAYMENT_EVIDENCE_PROFILES.includes(expectedProfile))
  failures.push("--expect-profile: perfil aprovado obrigatorio");
if (!/^[0-9a-f]{64}$/u.test(expectedManifestSha256 ?? ""))
  failures.push("--expect-manifest-sha256: digest revisado obrigatorio");
if (!releaseManifestPath)
  failures.push("--release-manifest: manifesto do candidato obrigatorio");
let manifestProfile;
if (releaseManifestPath) {
  try {
    const manifestBytes = await readFile(resolve(root, releaseManifestPath));
    if (manifestBytes.length > PAYMENT_LIVE_EVIDENCE_MAX_BYTES)
      throw new Error("MANIFEST_TOO_LARGE");
    if (
      createHash("sha256").update(manifestBytes).digest("hex") !==
      expectedManifestSha256
    ) {
      throw new Error("MANIFEST_DIGEST_MISMATCH");
    }
    manifestProfile = paymentEvidenceProfileFromManifest(
      parseStrictJson(manifestBytes.toString("utf8")),
    );
    if (manifestProfile !== expectedProfile)
      throw new Error("MANIFEST_PROFILE_MISMATCH");
  } catch (error) {
    failures.push(
      `manifesto de release rejeitado (${error?.code ?? error?.message ?? "INVALID"})`,
    );
  }
}

let document = null;
try {
  const info = await stat(filePath);
  if (info.size > PAYMENT_LIVE_EVIDENCE_MAX_BYTES) {
    failures.push(
      `${filePath}: ${info.size} bytes excede o teto de ${PAYMENT_LIVE_EVIDENCE_MAX_BYTES}; um pack real tem poucos KB`,
    );
  } else {
    const text = await readFile(filePath, "utf8");
    try {
      document = parseStrictJson(text);
    } catch (error) {
      failures.push(
        `${filePath}: JSON invalido ou com chave duplicada (${error?.code ?? "STRICT_JSON_INVALID"})`,
      );
    }
  }
} catch (error) {
  failures.push(
    `${filePath}: arquivo ausente ou ilegivel (${error instanceof Error ? error.message : String(error)})`,
  );
}

if (document !== null) {
  failures.push(
    ...paymentLiveEvidenceProblems(document, {
      expectedSha,
      expectedBranchId,
      expectedProfile: manifestProfile,
    }),
  );
}

if (failures.length > 0) {
  console.error("PAYMENT_LIVE_EVIDENCE_REJECTED");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(
  JSON.stringify(
    {
      gate: "payment-live-evidence",
      status: "accepted",
      validation: "structure-and-bindings-only",
      promotionEligible: false,
      file: filePath,
      candidateSha: document.candidateSha,
      branchId: document.branchId,
      environment: document.environment,
      releaseProfile: document.releaseProfile,
      manifestSha256: expectedManifestSha256,
      liveMoneyCases: document.cases
        .filter((entry) => entry.environment === "production")
        .map((entry) => entry.id),
      controlledCases: document.cases
        .filter((entry) => entry.environment !== "production")
        .map((entry) => ({ id: entry.id, environment: entry.environment })),
      executedAt: document.executedAt,
      cases: document.cases.map((entry) => `${entry.id}:${entry.outcome}`),
    },
    null,
    2,
  ),
);
