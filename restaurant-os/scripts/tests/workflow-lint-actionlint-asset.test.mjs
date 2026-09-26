import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ACTIONLINT_ASSET_DIGESTS,
  ACTIONLINT_CI_TARGET,
  actionlintAsset,
  actionlintTarget,
} from "../lib/actionlint-asset.mjs";

/*
 * ASSET DO ACTIONLINT POR PLATAFORMA, DIGEST PINADO POR ASSET (26/09/2026).
 *
 * A etapa de lint de workflows do `gate:local` baixava sempre `linux_amd64`;
 * em Windows e macOS reprovava por ferramenta ausente. Estas provas prendem a
 * selecao por plataforma/arquitetura dublada, o digest de cada asset, a recusa
 * a baixar sem digest, e a igualdade entre a tabela e o `ACTIONLINT_SHA256` do
 * CI — nada aqui toca rede.
 */
const ci = readFileSync(
  new URL("../../../.github/workflows/ci.yml", import.meta.url),
  "utf8",
);
const ciVersion = ci.match(
  /ACTIONLINT_VERSION:\s*([0-9]+\.[0-9]+\.[0-9]+)/u,
)?.[1];
const ciSha256 = ci.match(/ACTIONLINT_SHA256:\s*([0-9a-f]{64})/u)?.[1];

test("o CI pina uma versao com digests nesta tabela, e o linux_amd64 e o mesmo", () => {
  assert.ok(ciVersion, "ci.yml sem ACTIONLINT_VERSION");
  assert.ok(ciSha256, "ci.yml sem ACTIONLINT_SHA256");
  const digests = ACTIONLINT_ASSET_DIGESTS[ciVersion];
  assert.ok(digests, `tabela sem a versao ${ciVersion} pinada no CI`);
  assert.equal(digests[ACTIONLINT_CI_TARGET], ciSha256);
});

test("todo digest da tabela e um sha256 em hex minusculo", () => {
  for (const [version, digests] of Object.entries(ACTIONLINT_ASSET_DIGESTS)) {
    for (const [target, sha256] of Object.entries(digests)) {
      assert.match(sha256, /^[0-9a-f]{64}$/u, `${version} ${target}`);
    }
  }
});

test("seleciona o asset pela plataforma e arquitetura do Node", () => {
  const cases = [
    ["linux", "x64", "linux_amd64", "tar.gz", "actionlint"],
    ["linux", "arm64", "linux_arm64", "tar.gz", "actionlint"],
    ["darwin", "x64", "darwin_amd64", "tar.gz", "actionlint"],
    ["darwin", "arm64", "darwin_arm64", "tar.gz", "actionlint"],
    ["win32", "x64", "windows_amd64", "zip", "actionlint.exe"],
  ];
  for (const [platform, arch, target, extension, binary] of cases) {
    const asset = actionlintAsset({
      version: "1.7.12",
      platform,
      arch,
      ciSha256: ACTIONLINT_ASSET_DIGESTS["1.7.12"].linux_amd64,
    });
    assert.equal(asset.target, target, `${platform}/${arch}`);
    assert.equal(asset.extension, extension);
    assert.equal(asset.binary, binary);
    assert.equal(asset.name, `actionlint_1.7.12_${target}.${extension}`);
    assert.equal(
      asset.url,
      `https://github.com/rhysd/actionlint/releases/download/v1.7.12/${asset.name}`,
    );
    assert.equal(asset.sha256, ACTIONLINT_ASSET_DIGESTS["1.7.12"][target]);
  }
});

test("plataforma ou arquitetura sem asset conhecido nao vira download", () => {
  assert.equal(actionlintTarget({ platform: "freebsd", arch: "x64" }), null);
  assert.equal(actionlintTarget({ platform: "linux", arch: "ia32" }), null);
  assert.equal(
    actionlintTarget({ platform: "win32", arch: "arm64" }).target,
    "windows_arm64",
  );
  assert.throws(
    () =>
      actionlintAsset({ version: "1.7.12", platform: "freebsd", arch: "x64" }),
    /freebsd\/x64 .*ACTIONLINT_BIN/u,
  );
  // windows_arm64 existe na release, mas nao esta pinado: sem digest, sem download.
  assert.throws(
    () =>
      actionlintAsset({ version: "1.7.12", platform: "win32", arch: "arm64" }),
    /windows_arm64 nao tem digest pinado/u,
  );
});

test("versao sem digests pinados reprova com a instrucao do checksums.txt", () => {
  assert.throws(
    () => actionlintAsset({ version: "9.9.9", platform: "linux", arch: "x64" }),
    /9\.9\.9 nao tem digests pinados .*checksums\.txt/u,
  );
});

test("tabela e ci.yml discordando reprovam em qualquer plataforma", () => {
  for (const [platform, arch] of [
    ["linux", "x64"],
    ["win32", "x64"],
    ["darwin", "arm64"],
  ]) {
    assert.throws(
      () =>
        actionlintAsset({
          version: "1.7.12",
          platform,
          arch,
          ciSha256: "0".repeat(64),
        }),
      /ci\.yml pina ACTIONLINT_SHA256=0{64}/u,
      `${platform}/${arch}`,
    );
  }
});
