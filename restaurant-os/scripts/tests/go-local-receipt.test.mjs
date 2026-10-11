import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { ATTESTATION_DIR } from "../lib/gate-attestation.mjs";
import {
  GO_RECEIPT_DIR,
  canonicalJson,
  computeGoSubject,
  goDirectoryProblems,
  parseAllowedSigners,
  parseSshSignature,
  receiptBytes,
  receiptShapeProblems,
  sshKeygenAvailable,
  verifySshSignatureNative,
  verifyWithSshKeygen,
} from "../lib/go-local-receipt.mjs";
import { createSandbox } from "./helpers/git-sandbox.mjs";
import { generateEd25519, sshsigSign } from "./helpers/sshsig.mjs";

/*
 * RECIBO GO LOCAL (11/10/2026): JSON canonico, sujeito GO e assinatura SSHSIG
 * ed25519 do dono, conferida em Node e — onde existe — pelo ssh-keygen.
 */

const SSH_KEYGEN = sshKeygenAvailable();

test("JSON canonico: chaves ordenadas em todo nivel, sem forma ambigua", () => {
  assert.equal(
    canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: null } }),
    '{"a":{"c":null,"d":[3,{"y":2,"z":1}]},"b":1}',
  );
  assert.equal(
    receiptBytes({ b: "ç", a: true }).toString("utf8"),
    '{"a":true,"b":"ç"}\n',
  );
  assert.throws(() => canonicalJson({ a: undefined }), /indefinida/u);
  assert.throws(() => canonicalJson({ a: Number.NaN }), /nao finito/u);
  assert.throws(() => canonicalJson({ a: new Date(0) }), /sem forma canonica/u);
});

test("sujeito GO ignora so atestacoes e recibos; o diretorio de recibos so aceita o pacote", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  const before = computeGoSubject(sandbox.git, sandbox.initial).digest;
  const sha = "a".repeat(40);
  const evidenceOnly = sandbox.commit("so atestacao e recibo", {
    [`${ATTESTATION_DIR}/20261014T000000Z-${sha}.json`]: "{}\n",
    [`${GO_RECEIPT_DIR}/${sha}/receipt.json`]: "{}\n",
    [`${GO_RECEIPT_DIR}/${sha}/receipt.json.sig`]: "x\n",
  });
  const after = computeGoSubject(sandbox.git, evidenceOnly);
  assert.equal(after.digest, before);
  assert.deepEqual(goDirectoryProblems(after.excluded), []);

  const sibling = sandbox.commit("vizinho", {
    "restaurant-os/docs/releases/evidence/gox/a.json": "{}\n",
  });
  assert.notEqual(computeGoSubject(sandbox.git, sibling).digest, before);
  const proof = sandbox.commit("prova de producao", {
    "restaurant-os/docs/releases/evidence/go-w1/frota/20261014T100000Z.json":
      "{}\n",
  });
  assert.notEqual(
    computeGoSubject(sandbox.git, proof).digest,
    computeGoSubject(sandbox.git, sibling).digest,
  );

  const stray = sandbox.commit("codigo no diretorio de recibos", {
    [`${GO_RECEIPT_DIR}/${sha}/run.mjs`]: "export {};\n",
  });
  assert.match(
    goDirectoryProblems(computeGoSubject(sandbox.git, stray).excluded).join(
      "\n",
    ),
    /arquivo nao permitido/u,
  );
});

test("allowed_signers: so ed25519, comentarios ignorados, namespaces respeitados", () => {
  const key = generateEd25519();
  const parsed = parseAllowedSigners(
    [
      "# comentario",
      "",
      `dono@mawall namespaces="mawall-go-local" ${key.authorizedLine} luiz`,
      "outro ssh-rsa AAAAB3NzaC1yc2E= velho",
      "incompleto",
    ].join("\n"),
  );
  assert.equal(parsed.entries.length, 1);
  assert.deepEqual(parsed.entries[0].principals, ["dono@mawall"]);
  assert.deepEqual(parsed.entries[0].namespaces, ["mawall-go-local"]);
  assert.match(parsed.problems.join("\n"), /so ssh-ed25519/u);
  assert.match(parsed.problems.join("\n"), /incompleta/u);
  // O arquivo versionado tem UMA chave: a do dono, registrada em 11/10/2026
  // pela etapa `chave-dono` (ate ali este teste prendia o arquivo vazio). A
  // impressao digital e a que o `ssh-keygen` mostrou no terminal dele. Trocar
  // ou acrescentar chave e decisao do dono e muda este valor.
  const versionado = parseAllowedSigners(
    readFileSync(
      new URL("../../docs/releases/go-local-allowed-signers", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(versionado.problems, []);
  assert.deepEqual(
    versionado.entries.map((entry) => ({
      principals: entry.principals,
      namespaces: entry.namespaces,
      fingerprint: entry.fingerprint,
    })),
    [
      {
        principals: ["luiz@mawall"],
        namespaces: ["mawall-go-local"],
        fingerprint: "SHA256:oQci3FyeQFMSlQ9+BqLN1VQ8tZk9tm7iYH0o44+Lcto",
      },
    ],
  );
});

test("SSHSIG em Node: aceita a chave listada e recusa bytes, namespace, principal ou chave trocados", () => {
  const key = generateEd25519();
  const intruder = generateEd25519();
  const allowed = parseAllowedSigners(
    `dono@mawall namespaces="mawall-go-local" ${key.authorizedLine}\n`,
  );
  const message = receiptBytes({ decision: "GO" });
  const armored = sshsigSign({ message, key });
  assert.equal(parseSshSignature(armored).namespace, "mawall-go-local");
  const ok = verifySshSignatureNative({
    message,
    armored,
    allowedSigners: allowed,
    principal: "dono@mawall",
  });
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.valid, true);

  const tampered = verifySshSignatureNative({
    message: receiptBytes({ decision: "NO_GO" }),
    armored,
    allowedSigners: allowed,
    principal: "dono@mawall",
  });
  assert.equal(tampered.valid, false);
  const otherNamespace = sshsigSign({ message, key, namespace: "git" });
  assert.match(
    verifySshSignatureNative({
      message,
      armored: otherNamespace,
      allowedSigners: allowed,
      principal: "dono@mawall",
    }).problems.join("\n"),
    /namespace git/u,
  );
  assert.match(
    verifySshSignatureNative({
      message,
      armored,
      allowedSigners: allowed,
      principal: "outro",
    }).problems.join("\n"),
    /nao esta em allowed_signers/u,
  );
  const byIntruder = sshsigSign({ message, key: intruder });
  assert.equal(
    verifySshSignatureNative({
      message,
      armored: byIntruder,
      allowedSigners: allowed,
      principal: "dono@mawall",
    }).valid,
    false,
  );
  assert.equal(
    verifySshSignatureNative({
      message,
      armored: "lixo",
      allowedSigners: allowed,
      principal: "dono@mawall",
    }).valid,
    false,
  );
});

test(
  "interoperabilidade com o ssh-keygen real (onde ele existe)",
  { skip: SSH_KEYGEN ? false : "ssh-keygen ausente nesta maquina" },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), "mawall-sshsig-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const keyPath = join(dir, "chave");
    assert.equal(
      spawnSync("ssh-keygen", [
        "-q",
        "-t",
        "ed25519",
        "-N",
        "",
        "-C",
        "teste",
        "-f",
        keyPath,
      ]).status,
      0,
    );
    const publicLine = readFileSync(`${keyPath}.pub`, "utf8")
      .trim()
      .split(" ")
      .slice(0, 2)
      .join(" ");
    const allowedPath = join(dir, "allowed");
    writeFileSync(
      allowedPath,
      `dono@mawall namespaces="mawall-go-local" ${publicLine}\n`,
    );
    const messagePath = join(dir, "receipt.json");
    const message = receiptBytes({ decision: "GO", n: 1 });
    writeFileSync(messagePath, message);
    // ssh-keygen assina, Node confere.
    assert.equal(
      spawnSync("ssh-keygen", [
        "-Y",
        "sign",
        "-f",
        keyPath,
        "-n",
        "mawall-go-local",
        messagePath,
      ]).status,
      0,
    );
    const armored = readFileSync(`${messagePath}.sig`, "utf8");
    const allowed = parseAllowedSigners(readFileSync(allowedPath, "utf8"));
    assert.equal(
      verifySshSignatureNative({
        message,
        armored,
        allowedSigners: allowed,
        principal: "dono@mawall",
      }).valid,
      true,
    );
    const keygen = verifyWithSshKeygen({
      message,
      signaturePath: `${messagePath}.sig`,
      allowedSignersPath: allowedPath,
      principal: "dono@mawall",
    });
    assert.deepEqual([keygen.available, keygen.valid], [true, true]);
    // Bytes trocados: os dois recusam.
    const other = receiptBytes({ decision: "GO", n: 2 });
    assert.equal(
      verifySshSignatureNative({
        message: other,
        armored,
        allowedSigners: allowed,
        principal: "dono@mawall",
      }).valid,
      false,
    );
    assert.equal(
      verifyWithSshKeygen({
        message: other,
        signaturePath: `${messagePath}.sig`,
        allowedSignersPath: allowedPath,
        principal: "dono@mawall",
      }).valid,
      false,
    );
  },
);

test("forma do recibo: GO, namespace e allowed_signers fixos, riscos residuais obrigatorios", () => {
  assert.match(
    receiptShapeProblems({ decision: "GO" }).join("\n"),
    /exatamente as chaves/u,
  );
  assert.match(receiptShapeProblems(null).join("\n"), /objeto/u);
});
