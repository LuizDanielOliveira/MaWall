import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * AS REGRAS DA CASA NA CASA NOVA DA ABA LOJA PUBLICA (R2, SPEC §9).
 *
 * As folhas e os componentes de `components/settings/storefront/` nascem sob
 * as regras que os gates do painel ja cobram em outras telas — e que a aba
 * antiga violava aos poucos (toast a cada campo, checkbox cru como switch,
 * fonte em px, cor literal). Este contrato le os arquivos como TEXTO:
 *  - folhas: so tokens `--ros-*` (nenhuma cor literal), nenhum gradiente,
 *    tipografia em rem, campo de digitacao com 16 px e alvos de 44 px;
 *  - componentes: nenhum aviso flutuante (o estado mora no elemento), nenhum
 *    checkbox cru (o switch e o `Toggle` do design system), nenhum hex;
 *  - o motor (`StorefrontPanel.tsx`) nao dispara mais "Configuracao salva".
 */
const here = fileURLToPath(new URL(".", import.meta.url));
const shellDir = join(here, "..", "components", "settings", "storefront");
const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}
const files = walk(shellDir);
/*
 * A folha da LOJA desenhada dentro do celular da previa (SPEC §9.2,
 * `storefront-store.css`, Agente C) e a unica fora destas regras: ela copia os
 * tokens da loja publica (paridade com apps/menu) e pinta as artes de banner,
 * que sao gradientes de proposito. Ela fica fora do design contract do painel
 * pelo mesmo motivo. Toda outra folha da aba segue as regras abaixo.
 */
const sheets = files.filter(
  (path) => path.endsWith(".css") && !path.endsWith("storefront-store.css"),
);
const sources = files.filter((path) => /\.tsx?$/.test(path));
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

test("the new sheets use only design tokens, no gradient, and rem typography", () => {
  assert.ok(sheets.length >= 2, "as folhas da casca e dos paineis existem");
  for (const path of sheets) {
    const css = noComments(read(path));
    assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, `${path}: cor literal`);
    assert.doesNotMatch(css, /\b(?:rgba?|hsla?)\(/, `${path}: cor literal em funcao`);
    assert.doesNotMatch(css, /gradient\s*\(/, `${path}: gradiente`);
    for (const [, value] of css.matchAll(/font-size:\s*([^;]+);/g))
      assert.match(value.trim(), /^(?:[0-9.]+rem|inherit|1em)$/, `${path}: font-size ${value}`);
    // Toda var() e de token da casa ou variavel local da propria aba.
    for (const [, name] of css.matchAll(/var\(\s*(--[a-z0-9-]+)/g))
      assert.match(name, /^--(?:ros|sfx)-/, `${path}: variavel fora do vocabulario ${name}`);
  }
});

test("typed fields are 16px and the touch targets are 44px", () => {
  const all = sheets.map((path) => noComments(read(path))).join("\n");
  for (const [selector, body] of [...all.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]])) {
    if (/(^|[\s,>])(?:input|textarea|select)\b/.test(selector) && /font-size/.test(body))
      assert.match(body, /font-size:\s*(?:1rem|1\.[0-9]+rem)/, `${selector}: campo abaixo de 16px`);
  }
  // A regra PROPRIA do seletor (no comeco da linha): ".x .sfx-btn {" de outra
  // folha e um ajuste local, nao o corpo do botao.
  const block = (selector) => {
    const at = `\n${all}`.indexOf(`\n${selector} {`);
    assert.notEqual(at, -1, `${selector} nao encontrado`);
    return all.slice(at, all.indexOf("}", at));
  };
  for (const selector of [".sfx-btn", ".sfx-navi", ".sfx-crumb__button", ".sfx-link__url", ".sfx-index__item", ".sfx-index__area", ".sfx-li", ".sfx-linkbtn", ".sfx-drawer__back", ".sfx-switch > .ds-toggle", ".sfx-tabs .ds-tab"]) {
    const min = /min-height:\s*([0-9]+)px/.exec(block(selector));
    assert.ok(min && Number(min[1]) >= 44, `${selector}: alvo abaixo de 44px`);
  }
  assert.match(block(".sfx-index__search input"), /font-size:\s*1rem/);
});

test("the shell never shows a floating toast, never a raw checkbox switch and never a hex color", () => {
  for (const path of sources) {
    const source = read(path);
    assert.doesNotMatch(source, /\btoast\.|useToast/, `${path}: aviso flutuante`);
    // A caixa "fechar tambem no iFood" nao e interruptor: e uma escolha dentro da
    // pergunta de desligar, ja marcada (decisao do dono), e o design system nao
    // tem caixa. So as duas perguntas passam; qualquer outro checkbox cru reprova.
    const semCaixaDaPergunta = source.replace(
      /<label className="sfx-(?:airconfirm|confirm)__opt">\s*<input\s+type="checkbox"/g,
      "",
    );
    assert.doesNotMatch(semCaixaDaPergunta, /type="checkbox"/, `${path}: checkbox cru (o switch e o Toggle do design system)`);
    assert.doesNotMatch(source, /["'`]#[0-9a-fA-F]{3,8}["'`]/, `${path}: hex no componente`);
  }
  const engine = read(join(here, "..", "components", "settings", "StorefrontPanel.tsx"));
  assert.doesNotMatch(engine, /toast\.success|useToast/, "o motor nao dispara mais aviso flutuante a cada campo");
  // O resumo do trilho e o unico lugar que fala do estado da aba inteira.
  const summary = read(join(shellDir, "SaveSummary.tsx"));
  assert.match(summary, /role="status"/);
});

test("the panel switch is the design-system Toggle, with the confirmation on the card", () => {
  const kit = read(join(shellDir, "panel-kit.tsx"));
  assert.match(kit, /import \{ Toggle \} from "\.\.\/\.\.\/\.\.\/ui\/components\/Toggle";/);
  // O nome do interruptor e so o rotulo (sem a explicacao junto).
  assert.match(kit, /<Toggle\s+checked=\{checked\}\s+disabled=\{disabled\}\s+ariaLabel=\{label\}/);
  assert.match(kit, /className="sfx-confirm"\s+role="group"/);
  // m4 da revisao de fidelidade: Esc dentro da pergunta e "Manter" e nao sobe
  // para a gaveta (que fecharia o painel inteiro).
  assert.match(kit, /event\.key !== "Escape"\) return;\s*event\.preventDefault\(\);\s*event\.stopPropagation\(\);/);
  // O foco vai para "Manter" quando a pergunta aparece.
  assert.match(kit, /if \(asking\) keep\.current\?\.focus\(\);/);
});

test("the slash key has one owner on this tab: the settings index, focused outside the key event", () => {
  // A paleta do app ouve a barra em `window`; a aba ouve em `document` (que a
  // bolha alcanca antes) e para a propagacao, sem tocar a casca do app — o
  // corpo compartilhado que a rota de Entregas baixa.
  const shell = read(join(shellDir, "StorefrontShell.tsx"));
  const key = shell.slice(shell.indexOf('if (event.key !== "/"'), shell.indexOf('document.removeEventListener("keydown", onKey)'));
  assert.match(key, /if \(isEditable\(event\.target\)\) return;/, "a barra digitada num campo e do campo");
  assert.match(key, /event\.preventDefault\(\);\s*event\.stopPropagation\(\);\s*openIndex\(\);/, "sem parar a bolha, a paleta abre por cima do indice");
  assert.match(key, /document\.addEventListener\("keydown", onKey\)/, "em window, este ouvinte correria depois da paleta");
  const appShell = read(join(here, "..", "components", "layout", "AppShell.tsx"));
  assert.match(appShell, /window\.addEventListener\("keydown", openCommand\)/, "a paleta mudou de alvo; a ordem da bolha precisa ser revista");
  const index = read(join(shellDir, "index", "SettingsIndex.tsx"));
  assert.match(index, /requestAnimationFrame\(\(\) =>\s*search\.current\?\.focus/);
});

test("the design contract keeps the new admin sheets free of gradients, and the preview is a lazy chunk", () => {
  const design = read(join(here, "..", "..", "..", "..", "scripts", "check-web-design-contract.mjs"));
  for (const sheet of ["storefront-shell.css", "storefront-panels.css"])
    assert.ok(design.includes(`apps/web/src/components/settings/storefront/${sheet}`), `${sheet} fora do design contract`);
  const budget = read(join(here, "..", "..", "..", "..", "scripts", "check-web-bundle-budget.mjs"));
  assert.match(budget, /"StorefrontPreview-",/);
  const shell = read(join(shellDir, "StorefrontShell.tsx"));
  assert.match(shell, /const StorefrontPreview = lazy\(\(\) => import\("\.\/preview\/StorefrontPreview"\)\);/);
});

test("one focus contour on the fields and the board card opens on a real press (R1+R2 fidelity review M4, B1)", () => {
  const panels = read(join(shellDir, "storefront-panels.css"));
  // M4: o campo dentro do invólucro `.sfk-inp` nao ganha o anel global do
  // design system — quem mostra o foco e a borda do invólucro.
  assert.match(
    panels,
    /\.sfk-inp input:focus-visible,\s*\n\.sfk-inp textarea:focus-visible \{\s*\n\s*outline: none;\s*\n\s*box-shadow: none;/,
  );
  // As horas da semana: a mesma borda engrossa, sem anel separado.
  assert.match(
    panels,
    /\.sfx-range input:focus-visible \{[^}]*box-shadow: inset 0 0 0 1px var\(--ros-brand-action\)/,
  );
  // B1: o "press" global (translateY no :active) nao alcanca o botao-titulo do
  // cartao — com transform ele virava o bloco de contencao do proprio ::after
  // e o clique no meio do cartao caia no <article>.
  // A correcao mora na folha da aba (a legada `styles.css` so pode encolher):
  // a classe repetida passa a especificidade do press global (0,5,1).
  const shellCss = read(join(shellDir, "storefront-shell.css"));
  assert.match(
    shellCss,
    /button\.sfx-card__open\.sfx-card__open\.sfx-card__open\.sfx-card__open:active:not\(:disabled\) \{\s*\n\s*transform: none;/,
  );
  const global = read(join(here, "..", "styles.css"));
  assert.match(global, /button:not\(\[class\*="gmap-"\]\)[^{]*:active:not\(:disabled\) \{\s*\n\s*transform: translateY\(1px\);/);
});
