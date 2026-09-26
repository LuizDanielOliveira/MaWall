/**
 * ASSET DO ACTIONLINT POR PLATAFORMA, COM DIGEST PINADO POR ASSET.
 *
 * POR QUE EXISTE. Ate 26/09/2026 o portao de lint de workflows baixava sempre
 * `linux_amd64` e extraia com `tar`: em Windows e macOS a etapa 11 do
 * `gate:local` reprovava por ferramenta ausente, e quem desenvolve nessas
 * maquinas rodava o portao com uma etapa a menos do que o CI. Esta biblioteca
 * escolhe o asset da release pela plataforma/arquitetura do Node e devolve o
 * sha256 pinado DAQUELE asset.
 *
 * DE ONDE VEM CADA DIGEST. Do arquivo `actionlint_<versao>_checksums.txt`
 * publicado na propria release (https://github.com/rhysd/actionlint/releases),
 * lido em 26/09/2026 para a 1.7.12. O digest de `linux_amd64` tem de ser o
 * MESMO que `ACTIONLINT_SHA256` em `.github/workflows/ci.yml` — o portao confere
 * essa igualdade em toda plataforma, para a tabela e o CI nao poderem divergir
 * em silencio. Subir a versao no CI sem trazer os digests novos para ca faz a
 * etapa reprovar com instrucao, nunca baixar sem conferir.
 *
 * Esta biblioteca e pura: nao le ambiente, nao toca rede nem disco.
 */

export const ACTIONLINT_ASSET_DIGESTS = Object.freeze({
  "1.7.12": Object.freeze({
    linux_amd64:
      "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8",
    linux_arm64:
      "325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6",
    darwin_amd64:
      "5b44c3bc2255115c9b69e30efc0fecdf498fdb63c5d58e17084fd5f16324c644",
    darwin_arm64:
      "aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f",
    windows_amd64:
      "6e7241b51e6817ea6a047693d8e6fed13b31819c9a0dd6c5a726e1592d22f6e9",
  }),
});

/** O asset que o CI confere: a tabela acima tem de concordar com ele. */
export const ACTIONLINT_CI_TARGET = "linux_amd64";

const OS_BY_PLATFORM = Object.freeze({
  linux: "linux",
  darwin: "darwin",
  win32: "windows",
});

const CPU_BY_ARCH = Object.freeze({
  x64: "amd64",
  arm64: "arm64",
});

/**
 * Nome do alvo da release (`linux_amd64`, `windows_amd64`, ...) para a
 * plataforma/arquitetura do Node, ou `null` quando a release nao publica um
 * asset que este portao saiba usar.
 */
export function actionlintTarget({ platform, arch }) {
  const os = OS_BY_PLATFORM[platform];
  const cpu = CPU_BY_ARCH[arch];
  if (!os || !cpu) return null;
  return {
    target: `${os}_${cpu}`,
    // O Windows e distribuido em .zip; os demais em .tar.gz.
    extension: os === "windows" ? "zip" : "tar.gz",
    binary: os === "windows" ? "actionlint.exe" : "actionlint",
  };
}

/**
 * Resolve o asset a baixar para `version` na plataforma dada. Lanca com a
 * instrucao quando nao ha asset pinado: a ausencia de digest NUNCA vira
 * download sem conferencia.
 *
 * `ciSha256` e o `ACTIONLINT_SHA256` lido de `ci.yml`; quando informado, tem de
 * ser igual ao digest de `linux_amd64` da tabela, em qualquer plataforma.
 */
export function actionlintAsset({ version, platform, arch, ciSha256 }) {
  const digests = ACTIONLINT_ASSET_DIGESTS[version];
  if (!digests) {
    throw new Error(
      `actionlint ${version} nao tem digests pinados em scripts/lib/actionlint-asset.mjs ` +
        `(versoes conhecidas: ${Object.keys(ACTIONLINT_ASSET_DIGESTS).join(", ") || "nenhuma"}). ` +
        `Traga os sha256 de actionlint_${version}_checksums.txt da release antes de subir a versao no CI.`,
    );
  }
  if (ciSha256 !== undefined && ciSha256 !== digests[ACTIONLINT_CI_TARGET]) {
    throw new Error(
      `ci.yml pina ACTIONLINT_SHA256=${ciSha256} para ${ACTIONLINT_CI_TARGET} ${version}, ` +
        `mas scripts/lib/actionlint-asset.mjs tem ${digests[ACTIONLINT_CI_TARGET]}. ` +
        "Os dois tem de concordar; corrija um deles a partir do checksums.txt da release.",
    );
  }
  const target = actionlintTarget({ platform, arch });
  if (!target) {
    throw new Error(
      `nao ha asset do actionlint ${version} para ${platform}/${arch} neste portao. ` +
        "Instale o actionlint e aponte ACTIONLINT_BIN.",
    );
  }
  const sha256 = digests[target.target];
  if (!sha256) {
    throw new Error(
      `actionlint ${version} para ${target.target} nao tem digest pinado em scripts/lib/actionlint-asset.mjs ` +
        "(traga o sha256 do checksums.txt da release) ou instale o actionlint e aponte ACTIONLINT_BIN.",
    );
  }
  const name = `actionlint_${version}_${target.target}.${target.extension}`;
  return {
    ...target,
    version,
    sha256,
    name,
    url: `https://github.com/rhysd/actionlint/releases/download/v${version}/${name}`,
  };
}
