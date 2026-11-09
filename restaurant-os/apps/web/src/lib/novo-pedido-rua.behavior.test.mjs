import assert from "node:assert/strict";
import test from "node:test";
import { React, loadComponent, mount } from "./test-support/component-harness.mjs";

/*
 * M6 (critico, 09/11/2026): A RUA NUNCA VIRA OUTRA RUA.
 *
 * `streetCandidates` tirava palavras do meio sem marca: "Avenida Doutor
 * Antonio Carlos Comitre, 1500" virava "Av. Doutor Comitre, 1500" na lista e
 * "Av. Comitre, 1500" no cartao do "Conferi rua e numero"; duas ruas com o
 * mesmo sobrenome ficavam iguais. Agora a forma inteira (ou com o tipo
 * abreviado) vai numa linha ou em duas; so quando nem em duas cabe, as
 * palavras do meio saem COM a reticencia no lugar delas.
 *
 * O jsdom nao mede texto: aqui cada letra tem 8 px, a linha tem 20 px e a
 * caixa tem a largura que o caso pede.
 */
const CHAR = 8;
const LINE = 20;
let width = 200;
const textWidth = (element) => element.textContent.length * CHAR;
const lines = (element) => Math.max(1, Math.ceil(textWidth(element) / width));
const proto = window.HTMLElement.prototype;
Object.defineProperty(proto, "clientWidth", { configurable: true, get: () => width });
Object.defineProperty(proto, "clientHeight", {
  configurable: true,
  get() {
    return this.hasAttribute("data-wrap") ? 2 * LINE : LINE;
  },
});
Object.defineProperty(proto, "scrollWidth", {
  configurable: true,
  get() {
    return this.hasAttribute("data-wrap") ? Math.min(textWidth(this), width) : textWidth(this);
  },
});
Object.defineProperty(proto, "scrollHeight", {
  configurable: true,
  get() {
    return this.hasAttribute("data-wrap") ? lines(this) * LINE : LINE;
  },
});

const { streetCandidates, STREET_CUT } = loadComponent("features/novo-pedido/model/entrega.ts");
const { FitStreet } = loadComponent("features/novo-pedido/ui/bits.tsx");

const COMITRE = "Avenida Doutor Antônio Carlos Comitre";
const PANNUNZIO = "Avenida Doutor Armando Pannunzio";

test("M6: as formas curtas da rua levam a reticencia; duas ruas nunca viram iguais", () => {
  const comitre = streetCandidates(COMITRE);
  assert.deepEqual(comitre, [
    COMITRE,
    "Av. Doutor Antônio Carlos Comitre",
    `Av. Doutor Antônio ${STREET_CUT} Comitre`,
    `Av. Doutor ${STREET_CUT} Comitre`,
  ]);
  const pannunzio = streetCandidates(PANNUNZIO);
  for (const option of [...comitre.slice(2), ...pannunzio.slice(2)]) {
    assert.ok(option.includes(STREET_CUT), `forma cortada sem reticencia: ${option}`);
  }
  assert.deepEqual(comitre.filter((option) => pannunzio.includes(option)), []);
  // Duas palavras depois do tipo: nada a tirar do meio.
  assert.deepEqual(streetCandidates("Estrada do Ipatinga"), ["Estrada do Ipatinga", "Estr. do Ipatinga"]);
});

async function fit(street, tail, boxWidth) {
  width = boxWidth;
  const view = await mount(() => React.createElement(FitStreet, { street, tail }));
  const host = view.element.querySelector(".np-fit");
  const shown = { text: host.textContent, wrap: host.hasAttribute("data-wrap"), title: host.getAttribute("title") };
  await view.unmount();
  return shown;
}

test("M6: sem caber numa linha, a rua inteira vai em duas (nunca 'Av. Doutor Comitre')", async () => {
  // 210 px: 26 letras por linha. A forma inteira tem 43 com o numero e cabe
  // em duas; "Av. Doutor ... Comitre, 1500" (26) caberia numa so, e mesmo
  // assim a inteira vence: cortar e o ultimo recurso.
  const shown = await fit(COMITRE, ", 1500", 210);
  assert.equal(shown.text, `${COMITRE}, 1500`);
  assert.equal(shown.wrap, true);
  assert.ok(!shown.text.includes(STREET_CUT));
});

test("M6: so quando nem em duas linhas cabe, as palavras do meio saem com a reticencia", async () => {
  // 100 px: 12 letras por linha; nem a forma mais curta cabe em duas.
  const shown = await fit(COMITRE, ", 1500", 100);
  assert.ok(shown.text.includes(STREET_CUT), `cortou sem reticencia: ${shown.text}`);
  assert.ok(shown.text.endsWith("Comitre, 1500"));
  assert.equal(shown.title, `${COMITRE}, 1500`, "o nome inteiro sumiu do title");
});

test("M6: o que cabe numa linha fica numa linha, inteiro", async () => {
  const shown = await fit(PANNUNZIO, ", 1200", 400);
  assert.equal(shown.text, `${PANNUNZIO}, 1200`);
  assert.equal(shown.wrap, false);
});
