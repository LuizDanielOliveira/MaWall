import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  React,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

/*
 * O BOTAO DA SINAPSE CEDE O CANTO A ABA LOJA ONLINE (relatorio 01/10, X23).
 *
 * Tres coisas precisam ser verdade ao mesmo tempo, e cada uma quebra sozinha:
 * o ref marca e desmarca o shell pelo ciclo de vida do no; a folha do shell
 * transforma a marca em `display: none`; e Configuracoes so passa o ref com a
 * aba da loja aberta. Sem a terceira o botao sumiria de Configuracoes inteira.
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

test("Settings passes the yield ref only while the storefront tab is open", () => {
  const source = readFileSync(
    new URL("../components/settings/SettingsCenter.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /ref=\{\s*active === "storefront" && canManageStorefront\s*\?\s*sinapseLauncherYieldRef\s*:\s*undefined\s*\}/,
  );
});
