import assert from "node:assert/strict";
import test from "node:test";
import {
  browserCandidates,
  findBrowserExecutable,
} from "../lib/headless-browser.mjs";

/*
 * BUSCA DO NAVEGADOR SEM CABECA POR PLATAFORMA (26/09/2026).
 *
 * O portao do salao 3D so conhecia caminhos de Linux e macOS; em Windows
 * parava em HEADLESS_BROWSER_NOT_FOUND com o Chrome instalado no lugar
 * padrao. Estas provas dublam `platform`, `env` e `exists`: nada aqui depende
 * do disco nem de navegador instalado.
 */
const windowsEnv = {
  ProgramFiles: "C:\\Program Files",
  "ProgramFiles(x86)": "C:\\Program Files (x86)",
  LOCALAPPDATA: "C:\\Users\\luiz\\AppData\\Local",
  PATH: "C:\\Windows\\system32;C:\\tools",
};

test("no Windows procura chrome.exe e msedge.exe nos tres lugares padrao, CHROME_BIN primeiro", () => {
  assert.deepEqual(
    browserCandidates({
      platform: "win32",
      env: { ...windowsEnv, CHROME_BIN: "D:\\chrome\\chrome.exe" },
    }),
    [
      "D:\\chrome\\chrome.exe",
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Users\\luiz\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Users\\luiz\\AppData\\Local\\Microsoft\\Edge\\Application\\msedge.exe",
    ],
  );
});

test("no Windows sem as variaveis de pasta usa Program Files por default e pula LocalAppData", () => {
  assert.deepEqual(browserCandidates({ platform: "win32", env: {} }), [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ]);
});

test("em Linux e macOS a lista anterior continua a mesma, sem caminho de Windows", () => {
  const expected = [
    "/opt/pw-browsers/chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ];
  assert.deepEqual(browserCandidates({ platform: "linux", env: {} }), expected);
  assert.deepEqual(
    browserCandidates({ platform: "darwin", env: {} }),
    expected,
  );
  assert.deepEqual(
    browserCandidates({
      platform: "linux",
      env: { CHROME_BIN: "/opt/chrome" },
    }),
    ["/opt/chrome", ...expected],
  );
});

test("devolve o primeiro candidato que existe, na ordem da lista", () => {
  const edge =
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
  assert.equal(
    findBrowserExecutable({
      platform: "win32",
      env: windowsEnv,
      exists: (candidate) => candidate === edge,
    }),
    edge,
  );
  assert.equal(
    findBrowserExecutable({
      platform: "linux",
      env: {},
      exists: (candidate) => candidate === "/usr/bin/chromium",
    }),
    "/usr/bin/chromium",
  );
});

test("CHROME_BIN sem separador e procurado no PATH da plataforma", () => {
  assert.equal(
    findBrowserExecutable({
      platform: "win32",
      env: { ...windowsEnv, CHROME_BIN: "chrome.exe" },
      exists: (candidate) => candidate === "C:\\tools\\chrome.exe",
    }),
    "C:\\tools\\chrome.exe",
  );
  assert.equal(
    findBrowserExecutable({
      platform: "linux",
      env: { PATH: "/usr/local/bin:/usr/bin", CHROME_BIN: "chromium" },
      exists: (candidate) => candidate === "/usr/bin/chromium",
    }),
    "/usr/bin/chromium",
  );
});

test("sem navegador, o erro cita CHROME_BIN e os caminhos olhados", () => {
  assert.throws(
    () =>
      findBrowserExecutable({
        platform: "win32",
        env: windowsEnv,
        exists: () => false,
      }),
    (error) =>
      error.message.startsWith("HEADLESS_BROWSER_NOT_FOUND") &&
      error.message.includes("configure CHROME_BIN") &&
      error.message.includes(
        "C:\\Users\\luiz\\AppData\\Local\\Microsoft\\Edge\\Application\\msedge.exe",
      ),
  );
});
