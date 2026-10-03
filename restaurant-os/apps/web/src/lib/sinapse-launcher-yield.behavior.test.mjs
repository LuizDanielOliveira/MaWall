import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  React,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

/*
 * O BOTAO DA SINAPSE CEDE O CANTO SO A UMA FOLHA CHEIA DO CELULAR.
 *
 * Tres coisas precisam ser verdade ao mesmo tempo, e cada uma quebra sozinha:
 * o ref marca e desmarca o shell pelo ciclo de vida do no; a folha do shell
 * transforma a marca em `display: none`; e QUEM passa o ref e so a folha
 * cheia (gaveta ou previa) da aba Loja publica no celular.
 *
 * Ate 02/10/2026 Configuracoes passava o ref com a aba da loja aberta (X23,
 * feito para o paginador, que trabalhava no canto). A casa nova reserva o
 * canto de 96x96 em todos os estados, e o dono decidiu manter o botao visivel:
 * so a folha cheia, que cobre a tela inteira, cede o canto.
 */
const { sinapseLauncherYieldRef, SINAPSE_LAUNCHER_YIELD_ATTRIBUTE } =
  loadComponent("components/layout/sinapse-launcher-yield.ts");

function Host({ panels }) {
  return React.createElement(
    "div",
    { className: "ros-operations-shell" },
    panels.map((key) =>
      React.createElement("section", { key, ref: sinapseLauncherYieldRef }),
    ),
  );
}

test("the shell yields the corner while any yielding panel is mounted, and only then", async () => {
  const app = await mount(Host, { panels: ["storefront"] });
  try {
    const shell = app.element.querySelector(".ros-operations-shell");
    assert.equal(shell.hasAttribute(SINAPSE_LAUNCHER_YIELD_ATTRIBUTE), true);
    await app.render({ panels: ["storefront", "another"] });
    await app.render({ panels: ["another"] });
    assert.equal(
      shell.hasAttribute(SINAPSE_LAUNCHER_YIELD_ATTRIBUTE),
      true,
      "closing one of two yielding panels keeps the corner free",
    );
    await app.render({ panels: [] });
    assert.equal(shell.hasAttribute(SINAPSE_LAUNCHER_YIELD_ATTRIBUTE), false);
  } finally {
    await app.unmount();
  }
});

test("a panel outside the operations shell is a no-op instead of a crash", async () => {
  function Loose() {
    return React.createElement("section", { ref: sinapseLauncherYieldRef });
  }
  const app = await mount(Loose, {});
  try {
    assert.equal(
      document.querySelector(`[${SINAPSE_LAUNCHER_YIELD_ATTRIBUTE}]`),
      null,
    );
  } finally {
    await app.unmount();
  }
});

test("the shell stylesheet hides the launcher with display none, not opacity", () => {
  const css = readFileSync(
    new URL("../features/shell/operations-shell-v2.css", import.meta.url),
    "utf8",
  );
  const rule = css.match(
    /\.ros-operations-shell\[data-sinapse-yield\] \.sinapse-fab \{([^}]*)\}/,
  );
  assert.ok(rule, "operations-shell-v2.css must hide the yielded launcher");
  assert.match(rule[1], /display:\s*none/);
});

test("only the storefront full-screen phone sheet yields the corner, never the whole Settings tab", () => {
  const read = (path) =>
    readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const center = read("../components/settings/SettingsCenter.tsx");
  assert.doesNotMatch(center, /ref=\{[^}]*sinapseLauncherYieldRef/);
  const drawer = read("../components/settings/storefront/StorefrontDrawer.tsx");
  assert.match(drawer, /const yieldCorner = shell\.mobile && Boolean\(open\);/);
  const shell = read("../components/settings/storefront/StorefrontShell.tsx");
  assert.match(
    shell,
    /ref=\{previewSheet && mobile \? sinapseLauncherYieldRef : undefined\}/,
  );
});
