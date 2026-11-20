import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { resolveViewportAccess } from "./viewport-gate.js";

/*
 * COMO O APP DO DONO SE LIGA AO PAINEL sem cobrar nada dele.
 *
 * O painel vive encostado no teto de bytes (entrada de 165 KiB, rota de 400).
 * O app do dono entra por UM `import()` e nao pode puxar nada do painel para o
 * fecho de entrada nem criar pedaco compartilhado novo. Este contrato le o
 * codigo como texto: e barato e pega a regressao antes do build.
 */

const src = fileURLToPath(new URL("../", import.meta.url));
// CRLF normalizado na leitura: a arvore no Windows pode vir em CRLF.
const read = (path) => readFileSync(join(src, path), "utf8").replace(/\r\n/g, "\n");
const ownerFiles = readdirSync(join(src, "owner"), { recursive: true })
  .map(String)
  .filter((name) => /\.(tsx?|css)$/.test(name))
  .map((name) => name.replace(/\\/g, "/"));

test("o celular abre /dono: a trava de largura nunca bloqueia o app do dono", () => {
  for (const width of [320, 360, 390, 430, 767, 768, 1440]) {
    for (const pathname of ["/dono", "/dono/"]) {
      const access = resolveViewportAccess({ width, pathname });
      assert.ok(access.allowed === true, `${pathname} a ${width}px`);
      assert.ok(access.reason === null);
      assert.ok(access.offerWaiter === false);
    }
  }
  // O prefixo e exato: um caminho parecido continua no aviso de tela pequena.
  assert.ok(resolveViewportAccess({ width: 360, pathname: "/donos" }).allowed === false);
  assert.ok(resolveViewportAccess({ width: 360, pathname: "/app/orders" }).allowed === false);
});

test("o App.tsx conhece o app do dono por UM import() e nada estatico", () => {
  const app = read("app/App.tsx");
  assert.match(app, /import\("\.\.\/owner\/load"\)/);
  assert.ok(!/from\s+"\.\.\/owner\//.test(app), "import estatico de owner/ entraria no fecho de entrada");
  assert.ok(!/from\s+"\.\.\/lib\/owner-/.test(app), "os modelos do dono tambem ficam fora da entrada");

  // Autoridade e sessao vem antes; a tela do dono monta depois da trava.
  const gate = app.indexOf("if (!access.allowed)");
  const owner = app.indexOf("loader={loadOwnerApp}");
  const login = app.indexOf("return <LoginPage />");
  assert.ok(gate > 0 && owner > gate, "o app do dono monta depois da trava de largura");
  assert.ok(login > 0 && login < owner, "sem sessao a pessoa ve o login, nao o app");

  // Quem digita a senha em /dono ja baixa o app, como nas outras portas.
  assert.match(app, /path === "\/dono"[\s\S]{0,80}loadOwnerApp/);
});

test("o app do dono nao importa o painel nem a biblioteca de icones dele", () => {
  assert.ok(ownerFiles.some((name) => name === "OwnerApp.tsx"));
  for (const name of ownerFiles.filter((file) => /\.tsx?$/.test(file))) {
    const code = read(`owner/${name}`);
    const imports = [...code.matchAll(/from\s+"([^"]+)"|import\(\s*"([^"]+)"\s*\)|import\s+"([^"]+)"/g)].map(
      (match) => match[1] ?? match[2] ?? match[3],
    );
    for (const specifier of imports) {
      assert.ok(!/\/(features|pages|components)\//.test(specifier), `${name} importa o painel: ${specifier}`);
      assert.ok(specifier !== "lucide-react", `${name} importa a biblioteca de icones do painel`);
    }
    // O objeto `api` (16 mil linhas) viaja no fecho de toda rota; aqui so `apiFetch` e tipos.
    assert.ok(!/import\s*\{[^}]*\bapi\b[^}]*\}\s*from\s+"\.\.\/lib\/api"/.test(code), `${name} importa o objeto api`);
  }
});

test("o voltar do celular: o tratador de popstate e registrado UMA vez", () => {
  /*
   * Defeito real, achado no navegador a 360 px (20/11/2026): a trava de largura
   * do painel tambem escuta `popstate`, roda antes e redesenha o app na hora.
   * Com dependencias no efeito, o tratador do dono era removido e recolocado no
   * meio do disparo, e o navegador nao chama tratador trocado durante o
   * disparo: o endereco voltava e a aba nao. So um efeito sem dependencias
   * mantem o MESMO tratador registrado do comeco ao fim.
   */
  // A rota mora no provedor do app (`owner-context.tsx`) desde a F1.
  const shell = read("owner/owner-context.tsx");
  const efeito =/useEffect\(\(\) => \{\s*const sync = [\s\S]*?addEventListener\("popstate", sync\);[\s\S]*?\}, \[([^\]]*)\]\);/.exec(shell);
  assert.ok(efeito, "o efeito do popstate mudou de forma: revise este contrato");
  assert.ok(efeito[1].trim() === "", `o efeito do popstate nao pode ter dependencias (tem: ${efeito[1]})`);
  assert.match(shell, /parseOwnerRoute\(window\.location\.search, tabsRef\.current\)/);
});

const cssFiles = ownerFiles.filter((name) => name.endsWith(".css"));
const allCss = () => cssFiles.map((name) => read(`owner/${name}`)).join("\n");

test("o CSS do dono so usa tokens da casa e classes com o prefixo dele", () => {
  // TODOS os arquivos de CSS do app (a casa, as pecas e um por aba).
  assert.ok(cssFiles.length >= 3, `arquivos de CSS: ${cssFiles.join(", ")}`);
  const css = allCss().replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css), "cor literal: use um token --ros-*");
  assert.ok(!/\brgba?\(|\bhsla?\(/.test(css), "cor literal: use um token --ros-*");
  assert.ok(!/text-overflow\s*:\s*ellipsis|line-clamp/.test(css), "texto cortado e vetado: o texto quebra em linha");

  const variables = [...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((match) => match[1]);
  assert.ok(variables.length > 20);
  for (const name of variables) {
    assert.ok(name.startsWith("--ros-") || name.startsWith("--ow-"), `variavel de fora do sistema: ${name}`);
  }
  const classes = [...css.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map((match) => match[1]).filter((name) => !/^\d/.test(name));
  for (const name of classes) {
    assert.ok(name.startsWith("ow-"), `classe sem o prefixo do app: .${name}`);
  }
});

test("todo controle tocavel do app nasce com 48 px ou mais", () => {
  const css = allCss();
  for (const selector of [".ow-tab", ".ow-btn", ".ow-lens", ".ow-btn-soft", ".ow-option"]) {
    const block = new RegExp(`\\${selector} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    const minHeight = /min-height:\s*([\d.]+)rem/.exec(block)?.[1];
    assert.ok(minHeight !== undefined && Number(minHeight) >= 3, `${selector} precisa de min-height >= 3rem`);
  }
  // Botao redondo, chave e seletor: altura FIXA de 3rem.
  for (const selector of [".ow-round", ".ow-switch", ".ow-seg"]) {
    const block = new RegExp(`\\${selector} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    const height = /(?:^|\s)height:\s*([\d.]+)rem/.exec(block)?.[1];
    assert.ok(height !== undefined && Number(height) >= 3, `${selector} precisa de height >= 3rem`);
  }
});

test("UMA ABA, UM PEDACO: cada aba entra por import() proprio", () => {
  const shell = read("owner/OwnerShell.tsx");
  const tabs = [
    ["hoje", "TodayTab"],
    ["cardapio", "MenuTab"],
    ["relatorios", "ReportsTab"],
    ["lojas", "StoresTab"],
  ];
  for (const [tab, file] of tabs) {
    assert.ok(shell.includes(`${tab}: lazy(`) && shell.includes(`import("./tabs/${file}")`), `aba ${tab} sem import() proprio`);
    assert.ok(ownerFiles.includes(`tabs/${file}.tsx`), `falta o arquivo da aba ${file}`);
  }
  // Ninguem importa uma aba de forma estatica: juntaria as abas num pedaco so.
  for (const name of ownerFiles.filter((file) => /\.tsx?$/.test(file))) {
    assert.ok(!/from\s+"[^"]*tabs\/(Today|Menu|Reports|Stores)Tab"/.test(read(`owner/${name}`)), `${name} importa uma aba`);
  }
  // O CSS de cada aba vai no pedaco dela, nunca no do app.
  assert.ok(read("owner/tabs/TodayTab.tsx").includes('import "../today.css";'));
  for (const name of ["OwnerShell.tsx", "OwnerApp.tsx"]) {
    assert.ok(!read(`owner/${name}`).includes("today.css"), `${name} puxa o CSS da aba Hoje`);
  }
});

test("o app le o servidor so por apiFetch, com chaves que o tempo real ja renova", () => {
  const api = read("owner/owner-api.ts");
  assert.ok(/import \{\s*apiFetch,/.test(api));
  const realtime = read("realtime/realtime-query-router.ts");
  const prefixes = [...api.matchAll(/=>\s*\[\s*"([a-z-]+)"/g)].map((match) => match[1]);
  assert.ok(prefixes.length >= 6, `chaves: ${prefixes.join(", ")}`);
  for (const prefix of prefixes) {
    // A lista de marcas usa a MESMA chave da lente do painel (renova pela leitura).
    if (prefix === "storefront-brands") continue;
    assert.ok(realtime.includes(`"${prefix}"`), `a chave "${prefix}" nao e renovada pelo tempo real`);
  }
  // Escrita: a chave de idempotencia vem de quem chama (uma por INTENCAO).
  assert.ok(api.includes("idempotencyKey: options.idempotencyKey"));
  assert.ok(/export type OwnerWriteOptions = \{ idempotencyKey: string/.test(api));
});

test("o texto do app existe nos DOIS idiomas, com as mesmas chaves, e viaja no chunk do app", () => {
  const keysOf = (locale) =>
    [...read(`i18n/locales/parts/${locale}.owner.ts`).matchAll(/^(\s+)([A-Za-z]+):/gm)].map(
      (match) => `${match[1].length}:${match[2]}`,
    );
  const pt = keysOf("pt-BR");
  assert.ok(pt.length > 20);
  assert.deepEqual(keysOf("en-US"), pt);

  // Fora do registro de partes: uma parte registrada custa bytes na entrada do painel.
  const registry = read("i18n/index.ts");
  assert.ok(!/["']owner["']/.test(registry) && !/parts\/pt-BR\.owner/.test(registry));
  const locale = read("owner/owner-locale.ts");
  assert.match(locale, /import\("\.\.\/i18n\/locales\/parts\/pt-BR\.owner"\)/);
  assert.match(locale, /import\("\.\.\/i18n\/locales\/parts\/en-US\.owner"\)/);

  // Toda chave usada na tela existe no catalogo. O catalogo e a SOMA dos pares
  // por area (comum, Hoje, Avisos, Cardapio, Relatorios, Lojas), e cada par
  // precisa estar no carregador do app nos dois idiomas.
  const catalog = new Set();
  const areaFiles = readdirSync(join(src, "i18n/locales/parts")).filter((name) =>
    /^pt-BR\.owner[A-Za-z]*\.ts$/.test(name),
  );
  assert.ok(areaFiles.length >= 6, `pares de texto: ${areaFiles.join(", ")}`);
  for (const file of areaFiles) {
    const stack = [];
    for (const match of read(`i18n/locales/parts/${file}`).matchAll(/^(\s+)([A-Za-z]+):/gm)) {
      const depth = match[1].length / 2 - 1;
      stack.length = depth;
      stack[depth] = match[2];
      catalog.add(stack.join("."));
    }
    const area = file.slice("pt-BR.".length, -".ts".length);
    for (const lang of ["pt-BR", "en-US"]) {
      assert.ok(
        locale.includes(`import("../i18n/locales/parts/${lang}.${area}")`),
        `${lang}.${area} fora do carregador do app`,
      );
    }
  }
  const used = new Set();
  const prefixes = new Set();
  for (const name of ownerFiles.filter((file) => file.endsWith(".tsx"))) {
    for (const match of read(`owner/${name}`).matchAll(/["'`](owner\.[A-Za-z.]+)(["'`]|\$\{)/g)) {
      // `owner.today.hot.sold${...}`: a chave e montada; vale o prefixo existir.
      if (match[2] === "${") prefixes.add(match[1]);
      else used.add(match[1]);
    }
  }
  assert.ok(used.size >= 8);
  for (const key of used) {
    assert.ok(catalog.has(key), `chave usada na tela e ausente do catalogo: ${key}`);
  }
  for (const prefix of prefixes) {
    assert.ok([...catalog].some((key) => key.startsWith(prefix) && key !== prefix.replace(/\.$/, "")), `nenhuma chave comeca com ${prefix}`);
  }
});
