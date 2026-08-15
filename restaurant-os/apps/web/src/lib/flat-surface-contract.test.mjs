import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [waiterStyles, platformStyles, waiterApp, waiterShell] =
  await Promise.all([
    // REAPONTADO em 2026-08: `waiter/waiter.css` e folha morta; o app carrega
    // `waiter-v3.css` (ver `WaiterApp.tsx`). As assercoes de identidade foram
    // RE-DERIVADAS logo abaixo — os hex verdes que estavam aqui pertenciam a
    // uma paleta que a identidade terracota substituiu.
    readFile(new URL("../waiter/waiter-v3.css", import.meta.url), "utf8"),
    readFile(
      new URL("../pages/platform-accounts.css", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../waiter/WaiterApp.tsx", import.meta.url), "utf8"),
    readFile(new URL("../waiter/WaiterShell.tsx", import.meta.url), "utf8"),
  ]);

const forbiddenGradient =
  /(?:linear|radial|conic|repeating-linear|repeating-radial)-gradient\s*\(/i;
const forbiddenMask = /(?:-webkit-)?mask(?:-image)?\s*:/i;

test("waiter cockpit and platform console use flat surfaces without gradient masks", () => {
  for (const [name, stylesheet] of [
    ["waiter", waiterStyles],
    ["platform", platformStyles],
  ]) {
    assert.doesNotMatch(
      stylesheet,
      forbiddenGradient,
      `${name} must not reintroduce gradients`,
    );
    assert.doesNotMatch(
      stylesheet,
      forbiddenMask,
      `${name} must not hide content with masks`,
    );
  }
});

test("waiter roots opt into UI V2 and take their identity from shared tokens", () => {
  assert.match(waiterApp, /className="wt-runtime" data-ui-version="2"/);
  assert.match(waiterApp, /className="wt-denied" data-ui-version="2"/);
  assert.match(waiterShell, /className="wt-app" data-ui-version="2"/);

  /*
   * O que este teste protegia era um hex: `--wt-blue: #2c7766` e amigos, da
   * paleta verde-floresta. A identidade terracota substituiu aquela paleta e os
   * hex sumiram — mas o contrato continuou verde porque lia a folha morta.
   *
   * A garantia RE-DERIVADA e mais forte que a original: o garcom nao PINA cor
   * nenhuma, ele espelha os tokens do sistema. Assim uma troca de identidade
   * feita nos tokens chega ao garcom sozinha, em vez de deixa-lo para tras — que
   * foi exatamente o que aconteceu com a folha morta.
   */
  for (const token of [
    ["--wt-accent", "--ros-brand-action"],
    ["--wt-accent-strong", "--ros-brand-strong"],
    ["--wt-on-accent", "--ros-on-brand"],
    ["--wt-canvas", "--ros-canvas"],
    ["--wt-surface", "--ros-surface"],
    ["--wt-text", "--ros-text"],
    ["--wt-danger", "--ros-danger"],
  ]) {
    const [local, compartilhado] = token;
    assert.match(
      waiterStyles,
      new RegExp(`${local}:\\s*var\\(${compartilhado}\\b`),
      `${local} deixou de espelhar ${compartilhado}: o garcom sai da paleta compartilhada e a proxima troca de identidade nao chega nele`,
    );
  }
});

test("platform universe preserves depth with solid color and light", () => {
  assert.match(
    platformStyles,
    /\.pc-canvas-wrap\s*\{[^}]*background:\s*#0e1320/s,
  );
  assert.match(platformStyles, /\.pu-vignette\s*\{[^}]*box-shadow:\s*inset/s);
  assert.match(
    platformStyles,
    /\.pu-panel\s*\{[^}]*background:\s*rgba\(12, 17, 31, 0\.72\)/s,
  );
});
