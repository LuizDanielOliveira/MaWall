import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { loadCompiledFixture } from "./testing/compiled-fixture.mjs";

import {
  MENU_PUBLIC_CONFIG_KEYS,
  publicConfigFingerprint as menuFingerprint,
  publicConfigInputs as menuInputs,
} from "../../../menu/public-config-fingerprint.mjs";
import {
  PUBLIC_CONFIG_FINGERPRINT_PATTERN,
  WEB_PUBLIC_CONFIG_KEYS,
  publicConfigFingerprint,
  publicConfigInputs,
} from "./public-config-fingerprint.mjs";

const csp = "default-src 'self'; connect-src 'self' https://api.example";

test("o carimbo tem o formato que o gate e a sonda esperam", () => {
  const fingerprint = publicConfigFingerprint(
    publicConfigInputs(
      { VITE_API_URL: "https://api.example" },
      WEB_PUBLIC_CONFIG_KEYS,
      csp,
    ),
  );

  assert.match(fingerprint, PUBLIC_CONFIG_FINGERPRINT_PATTERN);
});

test("a mesma configuracao carimba igual, em qualquer ordem de montagem", () => {
  const left = publicConfigFingerprint({
    contentSecurityPolicy: csp,
    VITE_API_URL: "https://api.example",
    VITE_REALTIME_URL: "wss://rt.example",
  });
  const right = publicConfigFingerprint({
    VITE_REALTIME_URL: "wss://rt.example",
    VITE_API_URL: "https://api.example",
    contentSecurityPolicy: csp,
  });

  assert.equal(left, right);
});

test("trocar VITE_API_URL sem tocar no codigo muda o carimbo", () => {
  const before = publicConfigFingerprint(
    publicConfigInputs(
      { VITE_API_URL: "https://api.antiga" },
      WEB_PUBLIC_CONFIG_KEYS,
      csp,
    ),
  );
  const after = publicConfigFingerprint(
    publicConfigInputs(
      { VITE_API_URL: "https://api.nova" },
      WEB_PUBLIC_CONFIG_KEYS,
      csp,
    ),
  );

  assert.notEqual(before, after);
});

test("trocar apenas a CSP muda o carimbo", () => {
  const env = { VITE_API_URL: "https://api.example" };
  const before = publicConfigFingerprint(
    publicConfigInputs(env, WEB_PUBLIC_CONFIG_KEYS, csp),
  );
  const after = publicConfigFingerprint(
    publicConfigInputs(
      env,
      WEB_PUBLIC_CONFIG_KEYS,
      `${csp}; object-src 'none'`,
    ),
  );

  assert.notEqual(before, after);
});

test("remover uma variavel muda o carimbo, e ausente == vazio", () => {
  const withValue = publicConfigFingerprint(
    publicConfigInputs(
      {
        VITE_API_URL: "https://api.example",
        VITE_SOCKET_URL: "wss://s.example",
      },
      WEB_PUBLIC_CONFIG_KEYS,
      csp,
    ),
  );
  const removed = publicConfigFingerprint(
    publicConfigInputs(
      { VITE_API_URL: "https://api.example" },
      WEB_PUBLIC_CONFIG_KEYS,
      csp,
    ),
  );
  const emptied = publicConfigFingerprint(
    publicConfigInputs(
      { VITE_API_URL: "https://api.example", VITE_SOCKET_URL: "" },
      WEB_PUBLIC_CONFIG_KEYS,
      csp,
    ),
  );

  assert.notEqual(withValue, removed);
  assert.equal(removed, emptied);
});

test("o carimbo nunca carrega o valor da configuracao", () => {
  const secretish = "https://api.exemplo-com-um-caminho-muito-especifico";
  const fingerprint = publicConfigFingerprint(
    publicConfigInputs(
      { VITE_API_URL: secretish },
      WEB_PUBLIC_CONFIG_KEYS,
      csp,
    ),
  );

  assert.equal(fingerprint.includes(secretish), false);
  assert.equal(fingerprint.length, "sha256:".length + 16);
});

test("entrada que nao e configuracao publica LANCA em vez de ser carimbada", () => {
  assert.throws(
    () => publicConfigFingerprint({ DATABASE_URL: "postgresql://u@h/db" }),
    /PUBLIC_CONFIG_FINGERPRINT_INPUT_NOT_PUBLIC:DATABASE_URL/,
  );
});

test("credencial de servidor da Mapbox derruba o build em vez de virar hash", () => {
  assert.throws(
    () =>
      publicConfigFingerprint({
        VITE_MAPBOX_PUBLIC_TOKEN: "sk.eyJhbGciOiJIUzI1NiJ9.assinatura",
      }),
    /PUBLIC_CONFIG_FINGERPRINT_INPUT_IS_SERVER_CREDENTIAL:VITE_MAPBOX_PUBLIC_TOKEN/,
  );
  assert.throws(
    () =>
      publicConfigFingerprint({
        VITE_MAPBOX_PUBLIC_TOKEN: "tk.eyJhIjoiYiJ9.x",
      }),
    /PUBLIC_CONFIG_FINGERPRINT_INPUT_IS_SERVER_CREDENTIAL/,
  );
});

test("conjunto vazio LANCA: um carimbo constante nao provaria nada", () => {
  assert.throws(
    () => publicConfigFingerprint({}),
    /PUBLIC_CONFIG_FINGERPRINT_EMPTY/,
  );
});

test("valor que nao e texto LANCA em vez de virar '[object Object]'", () => {
  assert.throws(
    () => publicConfigFingerprint({ VITE_API_URL: { host: "api" } }),
    /PUBLIC_CONFIG_FINGERPRINT_INPUT_NOT_STRING:VITE_API_URL:object/,
  );
});

/**
 * A prova de que a duplicacao entre `apps/web` e `apps/menu` nao derivou. Os
 * dois arquivos sao copias deliberadas (os apps nao compartilham dependencia —
 * ver o cabecalho de apps/menu/vite.config.ts), e uma copia sem prova de
 * igualdade e so uma divergencia que ainda nao aconteceu.
 */
test("as duas implementacoes carimbam identico para a mesma entrada", () => {
  const inputs = {
    contentSecurityPolicy: csp,
    VITE_API_URL: "https://api.example",
    VITE_MAPBOX_PUBLIC_TOKEN: "pk.eyJhIjoiYiJ9.assinatura",
  };

  assert.equal(publicConfigFingerprint(inputs), menuFingerprint(inputs));
});

test("as duas implementacoes rejeitam as mesmas entradas", () => {
  for (const invalid of [
    { DATABASE_URL: "postgresql://u@h/db" },
    { VITE_MAPBOX_PUBLIC_TOKEN: "sk.eyJhIjoiYiJ9.x" },
    {},
  ]) {
    assert.throws(() => publicConfigFingerprint(invalid));
    assert.throws(() => menuFingerprint(invalid));
  }
});

test("cada app declara a propria lista, e listas diferentes carimbam diferente", () => {
  // Listas diferentes precisam produzir carimbos diferentes para o MESMO env:
  // e isso que impede alguem de comparar a loja com o admin e achar que sao o
  // mesmo artefato.
  const env = { VITE_API_URL: "https://api.example" };
  assert.notEqual(
    publicConfigFingerprint(
      publicConfigInputs(env, WEB_PUBLIC_CONFIG_KEYS, csp),
    ),
    menuFingerprint(menuInputs(env, MENU_PUBLIC_CONFIG_KEYS, csp)),
  );
});

/**
 * O CABECALHO DE `public-config-fingerprint.mjs` AFIRMA que a lista "nao tem
 * como ficar fora de sincronia com o que o artefato realmente pode alcancar".
 * Ate 07/08/2026 nada sustentava essa frase: a lista era congelada por
 * `assert.deepEqual` contra ela mesma, entao ela concordava consigo em vez de
 * concordar com o app — e ja estava ERRADA quando foi escrita
 * (`VITE_STOREFRONT_ORIGIN`, lida em `components/settings/StorefrontPanel.tsx`,
 * ficou de fora: trocar o dominio da loja e rebuildar produzia fingerprint
 * IDENTICO, que e exatamente o estado que o carimbo existe para tornar
 * perguntavel).
 *
 * Agora a lista e mantida por VARREDURA: toda `import.meta.env.VITE_*` que o
 * codigo-fonte do app consome precisa estar declarada, e toda chave declarada
 * precisa ser consumida. Identidade gerada pelo build e verificada separadamente:
 * seu SHA precisa coincidir com version.json, sem virar configuracao do ambiente.
 * Qualquer outra variavel de build fora do carimbo derruba este teste.
 */
const CONSUMED_KEY_PATTERN = /import\.meta\.env\??\.(VITE_[A-Z0-9_]+)/g;
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs"]);

function consumedViteKeysFromSource(source) {
  return new Set(
    [...source.matchAll(CONSUMED_KEY_PATTERN)].map((match) => match[1]),
  );
}

/**
 * Chaves declaradas que o `src/**` NAO consome — so entram aqui com motivo
 * escrito. Uma variavel resolvida apenas em `vite.config.ts` (por exemplo, uma
 * que so alimenta a CSP) e legitima; uma que ninguem usa em lugar nenhum e
 * lixo que faz o carimbo mudar sem que nada mude.
 */
const DECLARED_WITHOUT_SOURCE_USE = Object.freeze({
  web: Object.freeze({}),
  menu: Object.freeze({}),
});

async function consumedViteKeys(directoryUrl) {
  const found = new Set();
  const entries = await readdir(directoryUrl, { withFileTypes: true });
  for (const entry of entries) {
    const child = new URL(
      `${entry.name}${entry.isDirectory() ? "/" : ""}`,
      directoryUrl,
    );
    if (entry.isDirectory()) {
      for (const key of await consumedViteKeys(child)) found.add(key);
      continue;
    }
    const dot = entry.name.lastIndexOf(".");
    if (dot < 0 || !SOURCE_EXTENSIONS.has(entry.name.slice(dot))) continue;
    const source = await readFile(child, "utf8");
    for (const key of consumedViteKeysFromSource(source)) {
      found.add(key);
    }
  }
  return found;
}

test("a varredura reconhece acesso direto e optional chaining ao env", () => {
  const envAccess = ["import", "meta", "env"].join(".");
  const consumed = consumedViteKeysFromSource(`
    const direct = ${envAccess}.VITE_DIRECT;
    const optional = ${envAccess}?.VITE_OPTIONAL;
  `);

  assert.deepEqual([...consumed].sort(), ["VITE_DIRECT", "VITE_OPTIONAL"]);
});

const APPS = [
  {
    id: "web",
    declared: WEB_PUBLIC_CONFIG_KEYS,
    sourceRoot: new URL("../", import.meta.url),
  },
  {
    id: "menu",
    declared: MENU_PUBLIC_CONFIG_KEYS,
    sourceRoot: new URL("../../../menu/src/", import.meta.url),
  },
];

test("a varredura enxerga codigo de verdade — nao um diretorio vazio", async () => {
  for (const app of APPS) {
    const consumed = await consumedViteKeys(app.sourceRoot);
    assert.ok(
      consumed.size > 0,
      `${app.id}: nenhuma import.meta.env.VITE_* encontrada em ${app.sourceRoot.pathname}; ` +
        "a varredura esta olhando para o lugar errado e este teste passaria vazio",
    );
  }
});

test("toda VITE_* consumida e configuracao declarada ou identidade gerada e verificada", async () => {
  const missing = [];
  for (const app of APPS) {
    for (const key of await consumedViteKeys(app.sourceRoot)) {
      // This value is generated from the release stamp, not configurable by
      // a VITE_* environment variable. Its identity is already manifest.commit.
      if (key === "VITE_APP_COMMIT") {
        const vite = await readFile(new URL("../vite.config.ts", app.sourceRoot), "utf8");
        assert.ok(vite.includes("'import.meta.env.VITE_APP_COMMIT': JSON.stringify(stamp.commit ?? '')"));
        continue;
      }
      if (!app.declared.includes(key)) missing.push(`${app.id}: ${key}`);
    }
  }

  assert.deepEqual(
    missing,
    [],
    "config publica congelada no bundle que o carimbo nao ve: trocar essas variaveis e rebuildar " +
      "produz o MESMO fingerprint, e a pergunta 'o rebuild aconteceu?' volta a nao ter resposta",
  );
});

test("a identidade compilada acompanha version.json sem contaminar o fingerprint de configuracao", async t => {
  const names = ["APP_GIT_SHA", "RAILWAY_GIT_COMMIT_SHA", "RELEASE_CANDIDATE", "MAWALL_HERMETIC_VITE_PROFILE_JSON"];
  const previous = new Map(names.map(name => [name, process.env[name]]));
  for (const name of names) delete process.env[name];
  t.after(() => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  const envAccess = ["import", "meta", "env"].join(".");
  const commitDefine = `${envAccess}.VITE_APP_COMMIT`;
  const builtAtDefine = `${envAccess}.VITE_APP_BUILT_AT`;
  for (const app of APPS) {
    let publicEnv = { VITE_API_URL: "https://api.example", VITE_APP_COMMIT: "c".repeat(40) };
    const configUrl = new URL("../vite.config.ts", app.sourceRoot);
    // Execute the real configuration factory. Only plugin setup and env-file IO
    // are replaced; stamp, CSP, fingerprint and manifest emission stay real.
    const source = (await readFile(configUrl, "utf8")).replaceAll("import.meta.url", JSON.stringify(configUrl.href));
    const configModule = await loadCompiledFixture(configUrl, { source, overrides: {
      vite: { defineConfig: config => config, loadEnv: () => publicEnv },
      "@vitejs/plugin-react": () => ({ name: "react-fixture" }),
      "vite-plugin-pwa": { VitePWA: () => ({ name: "pwa-fixture" }) },
    } });
    const resolve = () => {
      const config = configModule.default({ mode: "test", command: "build" });
      const identity = config.plugins.find(plugin => plugin?.name === "build-identity");
      assert.ok(identity, `${app.id}: the real build must emit identity`);
      const assets = [];
      identity.generateBundle.call({ emitFile: asset => assets.push(asset) });
      const manifest = JSON.parse(assets.find(asset => asset.fileName === "version.json").source);
      const html = identity.transformIndexHtml("<title>MaWall</title>");
      const commit = JSON.parse(config.define[commitDefine]);
      assert.equal(commit, manifest.commit, `${app.id}: browser diagnostic and manifest must identify the same artifact`);
      assert.equal(JSON.parse(config.define[builtAtDefine]), manifest.builtAt);
      assert.ok(html.includes(`name="app-commit" content="${commit}"`));
      assert.ok(html.includes(`name="app-config-fingerprint" content="${manifest.configFingerprint}"`));
      return manifest;
    };
    process.env.APP_GIT_SHA = "a".repeat(40);
    const first = resolve();
    assert.equal(first.commit, process.env.APP_GIT_SHA, `${app.id}: VITE_APP_COMMIT cannot override verified build provenance`);
    assert.ok(!app.declared.includes("VITE_APP_COMMIT"));
    process.env.APP_GIT_SHA = "b".repeat(40);
    const second = resolve();
    assert.notEqual(second.commit, first.commit);
    assert.equal(second.configFingerprint, first.configFingerprint, `${app.id}: a code-only release retains its public configuration identity`);
    publicEnv = { ...publicEnv, VITE_API_URL: "https://api.changed.example" };
    const changedConfig = resolve();
    assert.equal(changedConfig.commit, second.commit);
    assert.notEqual(changedConfig.configFingerprint, second.configFingerprint, `${app.id}: a configuration-only rebuild changes its fingerprint`);
  }
});

test("toda chave declarada e consumida — ou tem motivo escrito", async () => {
  const unused = [];
  for (const app of APPS) {
    const consumed = await consumedViteKeys(app.sourceRoot);
    for (const key of app.declared) {
      if (consumed.has(key)) continue;
      if (key in DECLARED_WITHOUT_SOURCE_USE[app.id]) continue;
      unused.push(`${app.id}: ${key}`);
    }
  }

  assert.deepEqual(unused, []);
});
