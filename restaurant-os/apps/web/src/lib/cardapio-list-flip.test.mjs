import assert from "node:assert/strict";
import test from "node:test";
import { React, act, flush, loadComponent, mount } from "./test-support/component-harness.mjs";

/**
 * O FLIP DAS LISTAS DO CARDAPIO (`features/cardapio/hooks/use-list-flip.ts`:
 * Categorias, Ordem dos produtos, Producao entre bandejas e a tela de antes),
 * montado de verdade (React + jsdom) com o gancho de verdade e o utilitario
 * da casa (`ui/use-flip`, `ui/flip`). A WAAPI, o retangulo de cada linha (que
 * segue a ordem do DOM), o pedido de menos movimento e os tokens computados
 * sao dubles, como em orders-row-flip.behavior.test.mjs. O que se prova:
 *  - no normal, a linha que muda de lugar desliza em 520 ms, a duracao de
 *    --ros-duration-fly (conceito 11, "FLIP de 520"; 4.7), nunca a da mola
 *    (--ros-duration-spring, 480); sem o token, a reserva tambem e 520;
 *  - no modo leve (`html[data-ros-power="lite"]`) a troca e seca: nada anima
 *    e a lista final e a mesma;
 *  - movimento reduzido continua seco;
 *  - o leve que liga com a tela aberta corta o voo no ar, e o que desliga
 *    volta a animar ja na troca seguinte (o atributo e ouvido).
 * So texto, numero e booleano nos asserts: elemento do DOM so por
 * `assert.ok(a === b)` (memoria assert-com-elemento-react).
 */

const { useListFlip, FLIP_ATTRIBUTE } = loadComponent("features/cardapio/hooks/use-list-flip.ts");

const h = React.createElement;
const ALTURA = 60;
const TOKENS_DA_CASA = { "--ros-duration-fly": "520ms", "--ros-duration-spring": "480ms" };

/** Uma lista que reordena, como as da casa: cada linha leva `data-flip-id`. */
function Lista({ ids, modo = "" }) {
  const raiz = React.useRef(null);
  useListFlip(raiz, ids.join("|"), modo);
  return h(
    "ol",
    { ref: raiz },
    ids.map((id) => h("li", { key: id, [FLIP_ATTRIBUTE]: id }, id)),
  );
}

/** Os dubles do navegador, devolvidos no fim do teste. */
function palco(t2, { reduzido = false, tokens = {} } = {}) {
  const prototipo = window.HTMLElement.prototype;
  const animacoes = [];
  const antes = {
    animate: Object.getOwnPropertyDescriptor(prototipo, "animate"),
    rect: Object.getOwnPropertyDescriptor(prototipo, "getBoundingClientRect"),
    media: Object.getOwnPropertyDescriptor(window, "matchMedia"),
    estilo: Object.getOwnPropertyDescriptor(window, "getComputedStyle"),
    computar: window.getComputedStyle,
  };
  const preferencia = new window.EventTarget();
  preferencia.matches = reduzido;
  const outraConsulta = { matches: false, addEventListener: () => undefined, removeEventListener: () => undefined };
  window.matchMedia = (consulta) => (consulta.includes("prefers-reduced-motion") ? preferencia : outraConsulta);
  /* Os tokens como o navegador os computa (os de tokens.css); o resto e o do jsdom. */
  window.getComputedStyle = function estilo(elemento, pseudo) {
    const real = antes.computar.call(window, elemento, pseudo);
    return { getPropertyValue: (nome) => (Object.hasOwn(tokens, nome) ? tokens[nome] : real.getPropertyValue(nome)) };
  };
  /* A raiz mede 400 x 600; cada linha, a sua posicao entre as irmas. */
  prototipo.getBoundingClientRect = function retangulo() {
    const id = this.getAttribute(FLIP_ATTRIBUTE);
    if (!id) return { x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 600, width: 400, height: 600 };
    const irmas = [...this.parentElement.children].filter((filha) => filha.hasAttribute(FLIP_ATTRIBUTE));
    const top = 20 + irmas.indexOf(this) * ALTURA;
    return { x: 0, y: top, left: 0, top, right: 400, bottom: top + ALTURA - 4, width: 400, height: ALTURA - 4 };
  };
  prototipo.animate = function animate(quadros, opcoes) {
    const ouvintes = new Map();
    const animacao = {
      id: this.getAttribute(FLIP_ATTRIBUTE),
      quadros,
      opcoes,
      cancelada: false,
      addEventListener(tipo, ouvinte) {
        ouvintes.set(tipo, [...(ouvintes.get(tipo) ?? []), ouvinte]);
      },
      removeEventListener(tipo, ouvinte) {
        ouvintes.set(tipo, (ouvintes.get(tipo) ?? []).filter((atual) => atual !== ouvinte));
      },
      cancel() {
        this.cancelada = true;
        for (const ouvinte of ouvintes.get("cancel") ?? []) ouvinte();
      },
      finish() {
        for (const ouvinte of ouvintes.get("finish") ?? []) ouvinte();
      },
    };
    animacoes.push(animacao);
    return animacao;
  };
  const devolver = (dono, nome, descritor) => {
    if (descritor) Object.defineProperty(dono, nome, descritor);
    else delete dono[nome];
  };
  const montagens = [];
  /* Desmonta antes de devolver os dubles e o atributo (nada re-renderiza depois). */
  t2.after(async () => {
    for (const montagem of montagens.splice(0)) await montagem.unmount();
    devolver(prototipo, "animate", antes.animate);
    devolver(prototipo, "getBoundingClientRect", antes.rect);
    devolver(window, "matchMedia", antes.media);
    devolver(window, "getComputedStyle", antes.estilo);
    document.documentElement.removeAttribute("data-ros-power");
  });
  return {
    animacoes,
    async montar(props) {
      const montagem = await mount(Lista, props);
      montagens.push(montagem);
      return montagem;
    },
  };
}

const ordemDe = (elemento) => [...elemento.querySelectorAll(`[${FLIP_ATTRIBUTE}]`)].map((linha) => linha.getAttribute(FLIP_ATTRIBUTE)).join(",");

async function modoLeve(ligado) {
  await act(async () => {
    if (ligado) document.documentElement.setAttribute("data-ros-power", "lite");
    else document.documentElement.removeAttribute("data-ros-power");
  });
  await flush();
}

test("no normal, a linha que muda de lugar desliza em 520 ms (--ros-duration-fly), nunca nos 480 da mola; sem o token, a reserva e 520", async (t2) => {
  for (const [caso, tokens] of [
    ["com os tokens da casa", TOKENS_DA_CASA],
    ["sem o token (a reserva)", {}],
  ]) {
    await t2.test(caso, async (t3) => {
      const { animacoes, montar } = palco(t3, { tokens });
      const lista = await montar({ ids: ["a", "b", "c"] });
      assert.equal(animacoes.length, 0, "montar nao anima");

      await lista.render({ ids: ["c", "a", "b"] });
      assert.equal(ordemDe(lista.element), "c,a,b");
      assert.deepEqual(animacoes.map((animacao) => animacao.id).sort(), ["a", "b", "c"], "as tres linhas que mudaram de lugar deslizam");
      assert.deepEqual([...new Set(animacoes.map((animacao) => animacao.opcoes.duration))], [520], "a duracao do FLIP e 520, a de --ros-duration-fly");
      const doC = animacoes.find((animacao) => animacao.id === "c");
      assert.equal(doC.quadros[0].transform, `translate(0px, ${2 * ALTURA}px)`, "o C sai do lugar antigo (duas linhas abaixo)");
      assert.equal(doC.quadros.at(-1).transform, "none", "e chega ao lugar novo");
    });
  }
});

test("no modo leve a troca e seca: so mede, nada anima, e a lista final e a mesma", async (t2) => {
  const { animacoes, montar } = palco(t2, { tokens: TOKENS_DA_CASA });
  document.documentElement.setAttribute("data-ros-power", "lite");
  const lista = await montar({ ids: ["a", "b", "c"] });

  await lista.render({ ids: ["c", "a", "b"] });
  assert.equal(ordemDe(lista.element), "c,a,b");
  await lista.render({ ids: ["b", "c", "a"] });
  assert.equal(ordemDe(lista.element), "b,c,a");
  await lista.render({ ids: ["b", "c", "a"], modo: "aberta" });
  await lista.render({ ids: ["a", "b", "c"], modo: "aberta" });
  assert.equal(ordemDe(lista.element), "a,b,c");
  assert.equal(animacoes.length, 0, "no leve nenhuma linha desliza");
});

test("movimento reduzido continua seco", async (t2) => {
  const { animacoes, montar } = palco(t2, { reduzido: true, tokens: TOKENS_DA_CASA });
  const lista = await montar({ ids: ["a", "b", "c"] });
  await lista.render({ ids: ["c", "a", "b"] });
  assert.equal(ordemDe(lista.element), "c,a,b");
  assert.equal(animacoes.length, 0, "no reduzido nenhuma linha desliza");
});

test("o leve que liga com a tela aberta corta o voo no ar, e a troca seguinte ja e seca", async (t2) => {
  const { animacoes, montar } = palco(t2, { tokens: TOKENS_DA_CASA });
  const lista = await montar({ ids: ["a", "b", "c"] });
  await lista.render({ ids: ["c", "a", "b"] });
  assert.equal(animacoes.length, 3, "no normal, as tres deslizam");
  assert.ok(animacoes.every((animacao) => !animacao.cancelada), "e estao no ar");

  await modoLeve(true);
  assert.ok(animacoes.every((animacao) => animacao.cancelada), "ligar o leve corta o voo no ar: as linhas pousam no lugar novo");

  await lista.render({ ids: ["b", "c", "a"] });
  assert.equal(ordemDe(lista.element), "b,c,a");
  assert.equal(animacoes.length, 3, "a troca seguinte, ja no leve, e seca");
});

test("o leve que desliga com a tela aberta volta a animar ja na troca seguinte, em 520", async (t2) => {
  const { animacoes, montar } = palco(t2, { tokens: TOKENS_DA_CASA });
  document.documentElement.setAttribute("data-ros-power", "lite");
  const lista = await montar({ ids: ["a", "b", "c"] });
  await lista.render({ ids: ["c", "a", "b"] });
  assert.equal(animacoes.length, 0, "no leve, seca");

  await modoLeve(false);
  await lista.render({ ids: ["b", "c", "a"] });
  assert.equal(ordemDe(lista.element), "b,c,a");
  assert.deepEqual(animacoes.map((animacao) => animacao.id).sort(), ["a", "b", "c"], "a primeira troca depois de desligar o leve ja desliza");
  assert.deepEqual([...new Set(animacoes.map((animacao) => animacao.opcoes.duration))], [520]);
});
