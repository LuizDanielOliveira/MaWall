import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relativePath) =>
  readFile(new URL(relativePath, import.meta.url), "utf8");

const [
  tokens,
  theme,
  main,
  shell,
  toast,
  foundations,
  design100,
  modal,
  themeTransition,
  dsIndex,
  themeControlsScope,
] = await Promise.all([
  read("../design-system/v2/tokens.css"),
  read("../design-system/v2/theme.ts"),
  read("../main.tsx"),
  read("../components/layout/AppShell.tsx"),
  read("../ui/components/Toast.tsx"),
  read("../design-system/v2/foundations.css"),
  read("../design-system/v2/design-100.css"),
  read("../ui/components/Modal.tsx"),
  read("../design-system/v2/theme-transition.css"),
  read("../design-system/v2/index.ts"),
  read("../components/layout/ThemeControlsScope.tsx"),
]);

test("dark theme block exists, scoped to data-theme on an ancestor", () => {
  assert.match(tokens, /\[data-theme="dark"\] \[data-ui-version="2"\]/);
  assert.match(tokens, /\[data-theme="dark"\]\[data-ui-version="2"\]/);
  // color-scheme precisa flipar junto (inputs, scrollbars nativos).
  const darkBlock = tokens.slice(tokens.indexOf('[data-theme="dark"]'));
  assert.match(darkBlock, /color-scheme: dark/);
});

test("dark theme redefines the semantic aliases the app consumes", () => {
  const darkBlock = tokens.slice(tokens.indexOf('[data-theme="dark"]'));
  for (const token of [
    "--ros-canvas:",
    "--ros-surface:",
    "--ros-surface-raised:",
    "--ros-text:",
    "--ros-text-muted:",
    "--ros-border:",
    "--ros-brand-action:",
    "--ros-on-brand:",
    "--ros-success-soft:",
    "--ros-warning-soft:",
    "--ros-danger-soft:",
    "--ros-info-soft:",
    "--ros-focus-ring:",
    // Primitivos usados como quase-semânticos pela migração D1 — precisam
    // flipar junto (dívida de nomenclatura assumida em tokens.css).
    "--ros-color-ivory-100:",
    "--ros-color-graphite-950:",
  ]) {
    assert.match(
      darkBlock,
      new RegExp(token.replace(/[-[\]/{}()*+?.\\^$|]/g, "\\$&")),
      `dark theme must redefine ${token}`,
    );
  }
});

test("theme preference defaults to system now that both themes pass the gate", () => {
  assert.match(theme, /return "system";\s*\}/);
  assert.match(theme, /localStorage/);
  assert.match(theme, /prefers-color-scheme: dark/);
  // Boot estampa o tema antes do primeiro render (sem flash).
  assert.match(main, /initTheme\(\);/);
});

test("shell exposes an accessible theme toggle", () => {
  assert.match(themeControlsScope, /useTheme\(\)/);
  assert.doesNotMatch(shell, /\buseTheme\s*\(/);
  assert.equal((shell.match(/<ThemeControlsScope>/g) ?? []).length, 2);
  assert.match(shell, /Mudar para tema escuro/);
  assert.match(shell, /Mudar para tema claro/);
  assert.match(shell, /resolveTheme\(\) === "dark" \? "light" : "dark"/);
});

test("portals stamp the V2 scope so tokens resolve outside the app tree", () => {
  // Tokens --ros-* de cor são escopados a [data-ui-version="2"]; qualquer
  // createPortal para <body> sem o atributo renderiza sem tema.
  assert.match(toast, /data-ui-version="2"/);
});

test("portal carriers never receive root paint or root height", () => {
  // Regressão real (2026-07-17): min-block-size + background de root aplicados
  // a um portal fixed pintaram uma coluna canvas sobre a tela inteira, e o
  // design-100 pintou backdrops de modal com canvas opaco. O contrato:
  // pintura/altura de root exclui [data-ui-scope="portal"]; portais declaram
  // o marcador.
  assert.match(
    foundations,
    /\[data-ui-version="2"\]:not\(\[data-ui-scope="portal"\]\)\s*\{[\s\S]*?min-block-size: 100%/,
  );
  assert.match(
    design100,
    /\[data-ui-version="2"\]:not\(\[data-ui-scope="portal"\]\)\s*\{\s*background-color/,
  );
  assert.match(toast, /data-ui-scope="portal"/);
  assert.match(modal, /data-ui-scope="portal"/);
});

test("premium theme switch preserves the circle in both power modes", () => {
  // theme.ts: API aditiva — a troca sincrona existente permanece intacta.
  assert.match(theme, /export function setThemePreference\(/);
  assert.match(theme, /export function setThemePreferenceAnimated\(/);
  assert.match(theme, /startViewTransition/);
  assert.match(theme, /prefers-reduced-motion: reduce/);
  // Origem em keyframes do pseudo-elemento: nada herdavel no html.
  assert.doesNotMatch(theme, /--ros-vt-(?:x|y|radius)/);
  assert.doesNotMatch(themeTransition, /--ros-vt-(?:x|y|radius)/);
  assert.match(theme, /pseudoElement: NEW_SNAPSHOT/);
  assert.match(theme, /transition\.ready\.then/);
  assert.match(theme, /Math\.hypot/);
  const animatedSetter = theme.slice(theme.indexOf("export function setThemePreferenceAnimated"), theme.indexOf("export function initTheme"));
  assert.doesNotMatch(animatedSetter, /isLowPowerMode\(/);
  assert.doesNotMatch(animatedSetter, /getBoundingClientRect/);
  // Fallback sem View Transitions: classe de crossfade no <html>.
  assert.match(theme, /ros-theme-fading/);
});

test("premium theme switch: 520ms circle and receding snapshot without a full-screen filter", () => {
  // Snapshot antigo nunca some nem pisca: ele recua com escala sutil
  // (opacidade intacta) embaixo do circulo — cada pixel mostra sempre um dos
  // dois temas, nunca o backdrop branco da UA.
  assert.match(
    themeTransition,
    /::view-transition-old\(root\)\s*\{[^}]*ros-theme-recede/,
  );
  assert.doesNotMatch(
    themeTransition,
    /@keyframes ros-theme-recede[\s\S]{0,240}opacity/,
    "the receding snapshot must never fade to transparent",
  );
  const recede = themeTransition.slice(themeTransition.indexOf("@keyframes ros-theme-recede"), themeTransition.indexOf("@keyframes ros-theme-circle-reveal"));
  assert.match(recede, /transform:\s*scale\(0\.984\)/);
  assert.doesNotMatch(recede, /filter|opacity/);
  assert.match(themeTransition, /ros-theme-recede 520ms/);
  assert.match(themeTransition, /ros-theme-circle-reveal 520ms/);
  // WAAPI usa a origem real (teste comportamental). A rede CSS preserva o
  // circulo central mesmo quando o motor rejeita animacao de pseudo-elemento.
  assert.match(themeTransition, /::view-transition-new\(root\)/);
  assert.match(
    themeTransition,
    /clip-path:\s*circle\(12px at 50% 50%\)/,
  );
  assert.match(themeTransition, /clip-path:\s*circle\(142vmax at 50% 50%\)/);
  // Camadas explicitas: o novo sempre por cima do antigo que recua.
  assert.match(themeTransition, /::view-transition-image-pair\(root\)/);
  // Fallback limitado a poucas superficies: nunca anima cada descendente.
  assert.match(
    themeTransition,
    /html\.ros-theme-fading,\s*html\.ros-theme-fading body,\s*html\.ros-theme-fading #root,\s*html\.ros-theme-fading \.ros-operations-shell \.app-topbar\s*\{/,
  );
  const cssRules = themeTransition.replace(/\/\*[\s\S]*?\*\//g, "");
  // Freeze nativo e fallback sao regras separadas: o seletor novo nao pode
  // invalidar a regra de navegadores antigos numa lista de seletores comum.
  const typedFreeze = /html:active-view-transition-type\(ros-theme\)\s+\*\s*\{\s*transition:\s*none\s*!important;\s*\}/g;
  const fallbackFreeze = /html\.ros-theme-freeze\s+\*\s*\{\s*transition:\s*none\s*!important;\s*\}/g;
  assert.equal([...cssRules.matchAll(typedFreeze)].length, 1);
  assert.equal([...cssRules.matchAll(fallbackFreeze)].length, 1);
  assert.doesNotMatch(cssRules, /html\.ros-theme-transition\s+\*/);
  assert.doesNotMatch(cssRules.replace(typedFreeze, "").replace(fallbackFreeze, ""), /\*/);
  assert.doesNotMatch(cssRules, /transition:[^;]*(?:[,\n]\s*color\s|border-color)/);
  // Reduced motion desliga os dois caminhos.
  const reduced = themeTransition.slice(
    themeTransition.indexOf("prefers-reduced-motion"),
  );
  assert.notEqual(themeTransition.indexOf("prefers-reduced-motion"), -1);
  assert.match(reduced, /animation:\s*none !important/);
  assert.match(reduced, /transition:\s*none !important/);
  // O CSS precisa de fato entrar no bundle do design system.
  assert.match(dsIndex, /import "\.\/theme-transition\.css";/);
});

test("design-100 (unlayered) re-declares the dark palette so it cannot silently win over the theme", () => {
  const darkBlock = design100.slice(design100.indexOf('[data-theme="dark"]'));
  assert.notEqual(design100.indexOf('[data-theme="dark"]'), -1);
  for (const token of ["--ros-canvas:", "--ros-surface:", "--ros-brand-action:"]) {
    assert.match(
      darkBlock,
      new RegExp(token.replace(/[-[\]/{}()*+?.\\^$|]/g, "\\$&")),
      `design-100 dark block must redefine ${token}`,
    );
  }
});
