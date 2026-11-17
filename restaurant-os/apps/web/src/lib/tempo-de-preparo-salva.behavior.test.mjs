import assert from "node:assert/strict";
import test from "node:test";
import { React, act, input, loadComponent, mount } from "./test-support/component-harness.mjs";

/*
 * O TEMPO DE PREPARO DA LOJA TEM DE GRAVAR (dono, 17/11/2026: "ali altera, mas
 * nao e salvo, nao consigo salvar"). A faixa dupla mostra o rascunho ao vivo:
 * o painel (TemposPanel) passa `view` = gravado + rascunho de volta para ela.
 * Ao soltar, a faixa comparava o par com essas props (que ja eram o rascunho),
 * achava "nada mudou" e nunca chamava o onCommit. Aqui o anfitriao faz o mesmo
 * que o painel: o rascunho volta como props.
 *
 * E os degraus de 5 comecavam em 1 (1, 6, ... 36, 41): 30, 40 e 60 nao tinham
 * como ser escolhidos arrastando.
 */

const translate = { useTranslation: () => ({ t: (key) => key }) };
const { PrepRange } = loadComponent("components/settings/storefront/panels/PrepRange.tsx", {
  "react-i18next": translate,
});

function Anfitriao({ saved, commits }) {
  const [draft, setDraft] = React.useState(null);
  const view = draft ?? saved;
  return React.createElement(PrepRange, {
    min: view.min,
    max: view.max,
    disabled: false,
    labelledBy: "rotulo",
    onDraft: (min, max) => setDraft({ min, max }),
    onCommit: (min, max) => commits.push([min, max]),
  });
}

function polegares(root) {
  const thumbs = root.querySelectorAll('input[type="range"]');
  assert.ok(thumbs.length === 2, `esperava 2 polegares, achei ${thumbs.length}`);
  return { minimo: thumbs[0], maximo: thumbs[1] };
}

async function soltar(element, tipo = "pointerup") {
  await act(async () => {
    element.dispatchEvent(new window.Event(tipo, { bubbles: true }));
  });
}

test("arrastar o minimo e soltar grava o par no servidor (o rascunho volta como props)", async () => {
  const commits = [];
  const view = await mount(Anfitriao, { saved: { min: 1, max: 40 }, commits });
  const { minimo } = polegares(view.element);
  await input(minimo, "30");
  await soltar(minimo);
  assert.ok(commits.length === 1, `soltar nao gravou: ${JSON.stringify(commits)}`);
  assert.ok(commits[0][0] === 30 && commits[0][1] === 40, `gravou ${JSON.stringify(commits[0])}`);
  await view.unmount();
});

test("arrastar o maximo e sair do campo (blur) tambem grava", async () => {
  const commits = [];
  const view = await mount(Anfitriao, { saved: { min: 30, max: 40 }, commits });
  const { maximo } = polegares(view.element);
  await input(maximo, "60");
  // O onBlur do React escuta o `focusout` (que o navegador dispara junto com o blur).
  await soltar(maximo, "focusout");
  assert.ok(commits.length === 1, `sair do campo nao gravou: ${JSON.stringify(commits)}`);
  assert.ok(commits[0][0] === 30 && commits[0][1] === 60, `gravou ${JSON.stringify(commits[0])}`);
  await view.unmount();
});

test("soltar sem mudar nada nao grava", async () => {
  const commits = [];
  const view = await mount(Anfitriao, { saved: { min: 30, max: 40 }, commits });
  const { minimo } = polegares(view.element);
  await soltar(minimo);
  assert.ok(commits.length === 0, `gravou sem mudanca: ${JSON.stringify(commits)}`);
  await view.unmount();
});

test("os degraus de 5 caem em 30, 40 e 60, e o comeco da trilha vale 1 minuto", async () => {
  const commits = [];
  const view = await mount(Anfitriao, { saved: { min: 30, max: 40 }, commits });
  const { minimo, maximo } = polegares(view.element);
  for (const thumb of [minimo, maximo]) {
    const comeco = Number(thumb.min);
    const degrau = Number(thumb.step);
    for (const alvo of [5, 30, 40, 60]) {
      assert.ok((alvo - comeco) % degrau === 0, `${alvo} min nao e um degrau da trilha (comeco ${comeco}, degrau ${degrau})`);
    }
  }
  await input(minimo, "0");
  await soltar(minimo);
  assert.ok(commits.length === 1 && commits[0][0] === 1 && commits[0][1] === 40, `o comeco da trilha gravou ${JSON.stringify(commits)}`);
  await view.unmount();
});
