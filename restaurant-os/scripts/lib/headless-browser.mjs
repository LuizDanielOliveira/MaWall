/**
 * ONDE PROCURAR O NAVEGADOR SEM CABECA, POR PLATAFORMA.
 *
 * POR QUE EXISTE. Ate 26/09/2026 o portao do salao 3D
 * (`check-salon-studio-console.mjs`, etapa 40 do `gate:local`) so conhecia
 * caminhos de Linux e macOS: em Windows a etapa parava em
 * `HEADLESS_BROWSER_NOT_FOUND` mesmo com o Chrome instalado no lugar padrao, e
 * quem desenvolve la rodava o portao com uma etapa a menos do que o CI. Aqui a
 * lista de candidatos e escolhida pela plataforma e a busca fica testavel com
 * `platform`, `env` e `exists` dublados.
 *
 * ORDEM. `CHROME_BIN` vem sempre primeiro: quem escreveu a variavel decide. Um
 * valor sem separador de caminho (`chromium`) e procurado no PATH. Depois vem
 * os lugares padrao da plataforma; no Windows, `Program Files`,
 * `Program Files (x86)` e `LocalAppData` (instalacao por usuario), para
 * `chrome.exe` e `msedge.exe` — o Edge e Chromium e roda o mesmo CDP.
 *
 * Esta biblioteca e pura: nao toca disco a nao ser pelo `exists` recebido.
 */
import { existsSync } from "node:fs";
import { posix, win32 } from "node:path";

const UNIX_CANDIDATES = Object.freeze([
  "/opt/pw-browsers/chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
]);

const WINDOWS_RELATIVE = Object.freeze([
  win32.join("Google", "Chrome", "Application", "chrome.exe"),
  win32.join("Microsoft", "Edge", "Application", "msedge.exe"),
]);

function windowsRoots(env) {
  // Os defaults valem quando o ambiente foi limpo (o teste do lancador roda o
  // portao so com PATH); LocalAppData depende do usuario e nao tem default.
  return [
    env.ProgramFiles || "C:\\Program Files",
    env["ProgramFiles(x86)"] || "C:\\Program Files (x86)",
    env.LOCALAPPDATA,
  ].filter(Boolean);
}

/**
 * Lista ordenada de candidatos a executavel do navegador para a plataforma.
 */
export function browserCandidates({
  platform = process.platform,
  env = process.env,
} = {}) {
  const candidates = [];
  if (env.CHROME_BIN) candidates.push(env.CHROME_BIN);
  if (platform === "win32") {
    for (const root of windowsRoots(env)) {
      for (const relative of WINDOWS_RELATIVE) {
        candidates.push(win32.join(root, relative));
      }
    }
  } else {
    candidates.push(...UNIX_CANDIDATES);
  }
  return [...new Set(candidates)];
}

/**
 * Primeiro candidato que existe; um candidato sem separador e procurado no
 * PATH da plataforma. Lanca `HEADLESS_BROWSER_NOT_FOUND` citando `CHROME_BIN` e
 * os caminhos olhados, para quem le o erro saber o que configurar.
 */
export function findBrowserExecutable({
  platform = process.platform,
  env = process.env,
  exists = existsSync,
} = {}) {
  const path = platform === "win32" ? win32 : posix;
  const hasSeparator = (candidate) =>
    platform === "win32"
      ? /[\\/]/u.test(candidate)
      : candidate.includes(path.sep);
  const directories = (env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const looked = [];
  for (const candidate of browserCandidates({ platform, env })) {
    if (hasSeparator(candidate)) {
      looked.push(candidate);
      if (exists(candidate)) return candidate;
      continue;
    }
    for (const directory of directories) {
      const full = path.resolve(directory, candidate);
      looked.push(full);
      if (exists(full)) return full;
    }
  }
  throw new Error(
    "HEADLESS_BROWSER_NOT_FOUND: nenhum Chrome/Chromium/Edge nos caminhos conhecidos; " +
      "configure CHROME_BIN com o caminho do executavel. Olhado: " +
      (looked.length > 0 ? looked.join("; ") : "nada (PATH vazio)"),
  );
}
