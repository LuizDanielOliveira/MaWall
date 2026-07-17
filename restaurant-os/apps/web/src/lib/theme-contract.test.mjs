import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relativePath) =>
  readFile(new URL(relativePath, import.meta.url), "utf8");

const [tokens, theme, main, shell, toast, foundations, design100, modal] =
  await Promise.all([
    read("../design-system/v2/tokens.css"),
    read("../design-system/v2/theme.ts"),
    read("../main.tsx"),
    read("../components/layout/AppShell.tsx"),
    read("../ui/components/Toast.tsx"),
    read("../design-system/v2/foundations.css"),
    read("../design-system/v2/design-100.css"),
    read("../ui/components/Modal.tsx"),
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
  assert.match(shell, /useTheme\(\)/);
  assert.match(shell, /Mudar para tema escuro/);
  assert.match(shell, /Mudar para tema claro/);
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
