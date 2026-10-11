import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const read = (relativePath) =>
  readFile(new URL(relativePath, import.meta.url), "utf8");

/*
 * Auditoria de testes (item 12, fase 2, continuacao): o que aqui era regex
 * sobre comportamento virou execucao — o `theme-boot.js` roda num documento
 * novo, o `LoadingPanel` monta, o `OperationalDashboard` real recebe a
 * intencao de uma secao proibida e de uma permitida, o `FloorSection` real
 * entra no editor com o chunk pendente e o `BrainCenter` real abre e fecha
 * cada gaveta (`loading-performance.behavior`); o `AppShell` real espera 140
 * ms pela intencao, diz a falha da busca em alerta e guarda as teclas
 * digitadas enquanto ela carrega (`shell-palette-intent.behavior`); a lista
 * de precache do service worker e conferida em
 * `realtime-resync-bundle.behavior`. Ficam a ordem dos scripts no
 * `index.html`, as folhas, e a fiacao que pede o painel inteiro montado (o
 * cancelamento da busca pendente, colar e compor texto enquanto ela carrega,
 * a volta do foco, a politica do Workbox no `vite.config.ts`).
 */
const [
  indexHtml,
  bootStyles,
  styles,
  theme,
  themeTransition,
  loginStyles,
  dashboard,
  shell,
  vite,
] = await Promise.all([
  read("../../index.html"),
  read("../components/boot/restaurant-boot-screen.css"),
  read("../styles.css"),
  read("../design-system/v2/theme.ts"),
  read("../design-system/v2/theme-transition.css"),
  read("../login.css"),
  read("../pages/OperationalDashboard.tsx"),
  read("../components/layout/AppShell.tsx"),
  read("../../vite.config.ts"),
]);

test("theme and a visible shell exist before the application module starts", () => {
  const themeScript = indexHtml.indexOf('src="/theme-boot.js"');
  const applicationModule = indexHtml.indexOf('src="/src/main.tsx"');

  assert.ok(themeScript >= 0 && applicationModule > themeScript);
  assert.match(indexHtml, /class="app-bootstrap"/);
  assert.match(indexHtml, /prefers-color-scheme:\s*dark/);
});

test("boot and route loading never inherit the legacy light panel", () => {
  assert.match(bootStyles, /\[data-theme="dark"\] \.ros-boot-screen/);
  assert.match(bootStyles, /background:\s*var\(--ros-boot-canvas\)/);
  assert.match(styles, /\.route-loading\s*\{[\s\S]*?color-mix/);
  assert.match(
    themeTransition,
    /html\[data-theme="dark"\] body,[\s\S]*html\[data-theme="dark"\] #root/,
  );
});

test("auth and theme view transitions own separate root snapshots", () => {
  assert.match(theme, /ros-theme-transition/);
  assert.match(
    themeTransition,
    /html\.ros-theme-transition::view-transition-old\(root\)/,
  );
  assert.match(
    themeTransition,
    /html\.ros-theme-transition::view-transition-new\(root\)/,
  );
  assert.match(
    loginStyles,
    /html\.ros-auth-transition::view-transition-old\(root\)/,
  );
  assert.match(
    loginStyles,
    /html\.ros-auth-transition::view-transition-new\(root\)/,
  );
  assert.doesNotMatch(themeTransition, /(?:^|\n)::view-transition-old\(root\)/);
  assert.doesNotMatch(loginStyles, /(?:^|\n)::view-transition-old\(root\)/);
});

test("navigation warms likely chunks and unrelated routes do not wait for tables", () => {
  assert.match(
    dashboard,
    /activeSection === "floor" \|\| activeSection === "tables"/,
  );
  assert.match(
    shell,
    /const CommandPalette = retryableLazyComponent\(loadCommandPalette\)/,
  );
  assert.doesNotMatch(shell, /<Suspense fallback=\{null\}>/);
  assert.match(shell, /className="ros-command-palette-loading"/);
  assert.match(shell, /const cancelPendingPaletteLoad = useCallback/);
  assert.match(shell, /paletteLoadRequestRef\.current \+= 1/);
  assert.match(
    shell,
    /document\.addEventListener\("pointerdown", onPointer, true\)/,
  );
  assert.match(shell, /document\.addEventListener\("paste", onPaste, true\)/);
  assert.match(shell, /useLayoutEffect\(\(\) => \{[\s\S]*paletteBufferRef/);
  assert.match(shell, /event\.stopPropagation\(\)/);
  assert.match(shell, /if \(paletteBufferComposingRef\.current\)/);
  assert.match(shell, /onCompositionEnd=\{\(\) => \{/);
  assert.match(shell, /onClose=\{closePalette\}/);
  assert.match(shell, /suppressPaletteFocusRestoreRef\.current = true/);
  assert.match(
    shell,
    /cancelPendingPaletteLoad\(\);\s*modulesOpenerRef\.current = event\.currentTarget/,
  );
  assert.match(vite, /workbox: webWorkboxPolicy/);
});
