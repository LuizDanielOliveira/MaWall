import { readFileSync, writeFileSync } from "node:fs";
const path = "services/external-watchdog/test/rel-sha-001-release-window.test.mjs";
let src = readFileSync(path, "utf8");
const replaceOnce = (from, to) => {
  const idx = src.indexOf(from);
  if (idx < 0 || src.indexOf(from, idx + 1) >= 0) throw new Error("bloco nao unico: " + from.slice(0, 60));
  src = src.slice(0, idx) + to + src.slice(idx + from.length);
};
replaceOnce(`/** As superficies cuja resposta CARREGA identidade de release. */
const IDENTITY_BEARING = [
  "api-version",
  "api-fleet",
  "admin-health",
  "admin-version",
  "menu-health",
  "menu-version",
  "backup-r2",
];
`, `/**
 * As superficies cuja resposta CARREGA identidade de release. O backup saiu
 * daqui em 02/09/2026: o contrato de deploy exclui \`db-backup\` do rollout, e a
 * versao do manifest virou log (ver \`runBackupProbe\` e probes.test.mjs).
 */
const IDENTITY_BEARING = [
  "api-version",
  "api-fleet",
  "admin-health",
  "admin-version",
  "menu-health",
  "menu-version",
];
`);
replaceOnce(`    for (const check of IDENTITY_BEARING) {
      const result = results.find((entry) => entry.check === check);
      assert.ok(result, \`\${check} nao rodou\`);
      assert.equal(result.ok, true, \`\${check}: \${result.code}\`);
      assert.equal(result.code, "OK");
    }
  });
`, `    for (const check of IDENTITY_BEARING) {
      const result = results.find((entry) => entry.check === check);
      assert.ok(result, \`\${check} nao rodou\`);
      assert.equal(result.ok, true, \`\${check}: \${result.code}\`);
      assert.equal(result.code, "OK");
    }
    // O backup continua verde e, por nao portar identidade, nao expoe versao
    // ao alerta: nenhum "versão=" para um sinal que o contrato nao cobra.
    const backup = results.find((entry) => entry.check === "backup-r2");
    assert.equal(backup.ok, true);
    assert.equal(backup.releaseSha, undefined);
  });
`);
writeFileSync(path, src);
console.log("rel-sha-001 editado");
