import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relativePath) =>
  readFile(new URL(relativePath, import.meta.url), "utf8");

const [tokens, foundations, design100, themeTransition, dsIndex] =
  await Promise.all([
    read("../design-system/v2/tokens.css"),
    read("../design-system/v2/foundations.css"),
    read("../design-system/v2/design-100.css"),
    read("../design-system/v2/theme-transition.css"),
    read("../design-system/v2/index.ts"),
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

/*
 * O resto do contrato antigo virou comportamento (auditoria de testes, item
 * 12, fase 2): preferencia "system" e a salva (theme.behavior), o botao do
 * shell (theme-controls-scope.behavior), o circulo, o movimento reduzido e o
 * crossfade (theme.behavior), o boot antes do primeiro render e os portadores
 * de portal do Toast e do Modal (theme-boot-and-portals.behavior). Aqui ficam
 * as folhas, que o jsdom nao aplica.
 */

test("portal carriers never receive root paint or root height", () => {
  // Regressão real (2026-07-17): min-block-size + background de root aplicados
  // a um portal fixed pintaram uma coluna canvas sobre a tela inteira, e o
  // design-100 pintou backdrops de modal com canvas opaco. O contrato:
  // pintura/altura de root exclui [data-ui-scope="portal"]; que os portais
  // declaram o marcador e comportamento (theme-boot-and-portals.behavior).
  assert.match(
    foundations,
    /\[data-ui-version="2"\]:not\(\[data-ui-scope="portal"\]\)\s*\{[\s\S]*?min-block-size: 100%/,
  );
  assert.match(
    design100,
    /\[data-ui-version="2"\]:not\(\[data-ui-scope="portal"\]\)\s*\{\s*background-color/,
  );
});

test("premium theme switch: 520ms circle and receding snapshot without a full-screen filter", () => {
  // Snapshot antigo nunca some nem pisca: ele recua com escala sutil
  // (opacidade intacta) embaixo do circulo — cada pixel mostra sempre um dos
  // dois temas, nunca o backdrop branco da UA.
  assert.match(
    themeTransition,
    /::view-transition-old\(root\)\s*\{[^}]*ros-theme-recede/,
  );
  // Origem em keyframes do pseudo-elemento: nada herdavel no html.
  assert.doesNotMatch(themeTransition, /--ros-vt-(?:x|y|radius)/);
  assert.doesNotMatch(
    themeTransition,
    /@keyframes ros-theme-recede[\s\S]{0,240}opacity/,
    "the receding snapshot must never fade to transparent",
  );
  const recede = themeTransition.slice(
    themeTransition.indexOf("@keyframes ros-theme-recede"),
    themeTransition.indexOf("@keyframes ros-theme-circle-reveal"),
  );
  assert.match(recede, /transform:\s*scale\(0\.984\)/);
  assert.doesNotMatch(recede, /filter|opacity/);
  assert.match(themeTransition, /ros-theme-recede 520ms/);
  assert.match(themeTransition, /ros-theme-circle-reveal 520ms/);
  // WAAPI usa a origem real (teste comportamental). A rede CSS preserva o
  // circulo central mesmo quando o motor rejeita animacao de pseudo-elemento.
  assert.match(themeTransition, /::view-transition-new\(root\)/);
  assert.match(themeTransition, /clip-path:\s*circle\(12px at 50% 50%\)/);
  assert.match(themeTransition, /clip-path:\s*circle\(142vmax at 50% 50%\)/);
  // Camadas explicitas: o novo sempre por cima do antigo que recua.
  assert.match(themeTransition, /::view-transition-image-pair\(root\)/);
  // Fallback limitado a poucas superficies: nunca anima cada descendente.
  assert.match(
    themeTransition,
    /html\.ros-theme-fading,\s*html\.ros-theme-fading body,\s*html\.ros-theme-fading #root,\s*html\.ros-theme-fading \.ros-operations-shell \.app-topbar\s*\{/,
  );
  const cssRules = themeTransition.replace(/\/\*[\s\S]*?\*\//g, "");
  // O freeze de classe continua cobrindo todos os descendentes na captura.
  // A variante remove por completo o registro do seletor typed; o contrato
  // preserva a cobertura universal unica, sem liberar novos seletores globais.
  const fallbackFreeze =
    /html\.ros-theme-freeze\s+\*\s*\{\s*transition:\s*none\s*!important;\s*\}/g;
  assert.doesNotMatch(cssRules, /:active-view-transition-type\(/);
  assert.equal([...cssRules.matchAll(fallbackFreeze)].length, 1);
  assert.doesNotMatch(cssRules, /html\.ros-theme-transition\s+\*/);
  assert.doesNotMatch(cssRules.replace(fallbackFreeze, ""), /\*/);
  assert.doesNotMatch(
    cssRules,
    /transition:[^;]*(?:[,\n]\s*color\s|border-color)/,
  );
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
  for (const token of [
    "--ros-canvas:",
    "--ros-surface:",
    "--ros-brand-action:",
  ]) {
    assert.match(
      darkBlock,
      new RegExp(token.replace(/[-[\]/{}()*+?.\\^$|]/g, "\\$&")),
      `design-100 dark block must redefine ${token}`,
    );
  }
});
