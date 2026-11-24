import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  flush,
  loadComponent,
  mount,
} from "../../lib/test-support/component-harness.mjs";

/*
 * PECAS DO APP DO DONO v2 (KIT), montadas com React e jsdom de verdade.
 *
 * O que a v1 fazia de errado e cada prova daqui fixa:
 *  - folha abria com setState + requestAnimationFrame (1 quadro sem
 *    resposta) -> abre com a WAAPI no MESMO commit, sem quadro nenhum;
 *  - arrasto so pela alca de 16 px, sem velocidade -> cabecalho inteiro e
 *    conteudo no topo, fecha por 25% OU 0,5 px/ms, `pointercancel` volta;
 *  - re-render durante o gesto -> nenhum commit do React no arrasto;
 *  - `<main key={tab}>` remontava a aba -> tela montada, inerte e com a
 *    rolagem guardada;
 *  - odometro do zero em toda montagem -> dinheiro nao anima ao montar;
 *  - esqueleto imediato e infinito -> so depois de 300 ms.
 * O jsdom nao tem `element.animate`: um falso grava os keyframes e so
 * termina quando o teste manda (`finishAll`).
 */

const i18nStub = {
  __esModule: true,
  defineTexts: (pt) => (key, vars) =>
    String(pt[key] ?? key).replace(/\{(\w+)\}/g, (whole, name) => (vars && name in vars ? String(vars[name]) : whole)),
  moneyParts: (cents) => ({
    symbol: "R$",
    whole: String(Math.trunc(cents / 100)),
    cents: String(Math.abs(cents) % 100).padStart(2, "0"),
  }),
  money: (cents) => `R$ ${Math.trunc(cents / 100)},${String(Math.abs(cents) % 100).padStart(2, "0")}`,
  clock: () => "20:14",
  currentRegion: () => ({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" }),
};
const stubs = { "../i18n": i18nStub };

/* -------------------------------------------------- animate falso */

const animations = [];
function installAnimate() {
  const proto = window.Element.prototype;
  const before = proto.animate;
  proto.animate = function animate(keyframes, options) {
    const record = {
      element: this,
      keyframes,
      options,
      state: "running",
      onfinish: null,
      oncancel: null,
      cancel() {
        if (record.state !== "running") return;
        record.state = "cancelled";
        record.oncancel?.();
      },
      finish() {
        if (record.state !== "running") return;
        record.state = "finished";
        record.onfinish?.();
      },
    };
    animations.push(record);
    return record;
  };
  return () => {
    if (before) proto.animate = before;
    else delete proto.animate;
    animations.length = 0;
  };
}
async function finishAll() {
  await act(async () => {
    for (const record of [...animations]) record.finish();
    await new Promise((done) => setTimeout(done, 0));
  });
  await flush();
}

/* ------------------------------------------------------- ponteiro */

function pointer(type, target, { x = 100, y = 100, t = 0, id = 7, kind = "touch" } = {}) {
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    clientX: { value: x },
    clientY: { value: y },
    pointerId: { value: id },
    pointerType: { value: kind },
    button: { value: 0 },
    timeStamp: { value: t },
  });
  target.dispatchEvent(event);
  return event;
}
const frame = () => new Promise((done) => setTimeout(done, 40));

/* ---------------------------------------------------------- folha */

const { Sheet } = loadComponent("dono/ui/Sheet.tsx", stubs);

async function openSheet(t, extra = {}) {
  const restore = installAnimate();
  t.after(restore);
  const opener = document.createElement("button");
  opener.textContent = "abrir";
  document.body.append(opener);
  opener.focus();
  t.after(() => opener.remove());
  const calls = { close: 0, commits: 0 };
  const onClose = () => {
    calls.close += 1;
  };
  function Host({ open, ...more }) {
    return React.createElement(
      React.Profiler,
      {
        id: "folha",
        onRender: () => {
          calls.commits += 1;
        },
      },
      React.createElement(
        Sheet,
        { open, onClose, title: "Lojas", ...extra, ...more },
        React.createElement("p", { className: "conteudo" }, "Todas as lojas"),
      ),
    );
  }
  const view = await mount(Host, { open: false });
  t.after(() => view.unmount());
  assert.ok(document.querySelector(".dn-sheet") === null, "fechada nao monta nada");

  // Nenhum quadro roda enquanto abre: se a folha dependesse de rAF, nao
  // haveria animacao nem foco no fim do commit.
  const realRaf = globalThis.requestAnimationFrame;
  const queued = [];
  globalThis.requestAnimationFrame = (callback) => queued.push(callback);
  try {
    await view.render({ open: true });
  } finally {
    globalThis.requestAnimationFrame = realRaf;
  }
  const panel = document.querySelector(".dn-sheet");
  assert.ok(panel, "a folha montou");
  assert.equal(queued.length, 0, "abrir nao pede quadro");
  panel.getBoundingClientRect = () => ({ height: 600, width: 390, top: 244, bottom: 844, left: 0, right: 390 });
  return { view, panel, calls, opener, Host };
}

test("folha: abre no mesmo commit com a WAAPI, foco nela e o resto do app inerte", async (t) => {
  const { view, panel, opener } = await openSheet(t);
  const enter = animations.find((record) => record.element === panel);
  assert.ok(enter, "o painel animou no commit que abriu");
  assert.match(String(enter.keyframes[0].transform), /translate3d\(0, 100%, 0\)/);
  assert.match(String(enter.keyframes.at(-1).transform), /translate3d\(0, 0%, 0\)/);
  assert.ok(
    enter.keyframes.every((frameValue) => Object.keys(frameValue).every((key) => key === "transform" || key === "offset")),
    "so transform anima",
  );
  assert.ok(document.activeElement === panel, "o foco foi para a folha");
  const root = panel.closest("[data-ui-scope='portal']");
  assert.ok(root && root.parentElement === document.body, "portal no body com data-ui-scope");
  assert.equal(view.element.getAttribute("inert"), "", "o app ficou inerte");
  assert.equal(view.element.getAttribute("aria-hidden"), "true");
  assert.equal(opener.getAttribute("inert"), "", "quem abriu tambem");
  assert.equal(root.getAttribute("inert"), null, "a folha nao");
  assert.equal(panel.getAttribute("role"), "dialog");
  assert.equal(panel.getAttribute("aria-modal"), "true");

  await view.render({ open: false });
  assert.equal(view.element.getAttribute("inert"), null, "fechando: o app volta a responder na hora");
  assert.equal(view.element.getAttribute("aria-hidden"), null);
  assert.ok(document.activeElement === opener, "o foco voltou para quem abriu");
  assert.ok(document.querySelector(".dn-sheet"), "a folha ainda desce");
  await finishAll();
  assert.ok(document.querySelector(".dn-sheet") === null, "desceu e desmontou");
});

test("folha: arrasto lento passando de 25% fecha; nenhum commit do React durante o arrasto", async (t) => {
  const { panel, calls } = await openSheet(t);
  const head = panel.querySelector(".dn-sheet__title");
  const commitsBefore = calls.commits;
  pointer("pointerdown", head, { y: 100, t: 1000 });
  for (let step = 1; step <= 10; step += 1) {
    pointer("pointermove", head, { y: 100 + step * 20, t: 1000 + step * 50 });
  }
  await frame();
  assert.equal(panel.style.transform, "translate3d(0, 200px, 0)", "o painel segue o dedo");
  const scrim = document.querySelector(".dn-sheet__scrim");
  assert.ok(Math.abs(Number(scrim.style.opacity) - (1 - 200 / 600)) < 0.01, "o fundo acompanha");
  assert.equal(calls.commits, commitsBefore, "zero commits do React no arrasto");
  // Dedo parado 300 ms antes de soltar: sem arremesso, so a distancia (200 > 150).
  pointer("pointerup", head, { y: 300, t: 1800 });
  assert.equal(calls.close, 1, "fechou pela distancia");
  const exit = animations.filter((record) => record.element === panel).at(-1);
  assert.match(String(exit.keyframes[0].transform), /200px/, "a saida parte de onde o dedo soltou");
});

test("folha: arrasto lento abaixo de 25% volta ao lugar", async (t) => {
  const { panel, calls } = await openSheet(t);
  const head = panel.querySelector(".dn-sheet__head");
  pointer("pointerdown", head, { y: 100, t: 1000 });
  for (let step = 1; step <= 5; step += 1) pointer("pointermove", head, { y: 100 + step * 20, t: 1000 + step * 60 });
  await frame();
  pointer("pointerup", head, { y: 200, t: 1600 });
  assert.equal(calls.close, 0, "100 px de 600 nao fecha");
  assert.equal(panel.style.transform, "", "o repouso e o lugar original");
  const settle = animations.filter((record) => record.element === panel).at(-1);
  assert.match(String(settle.keyframes[0].transform), /100px/, "a volta parte de onde o dedo soltou");
});

test("folha: arremesso rapido fecha antes de 25%, herdando a velocidade", async (t) => {
  const { panel, calls } = await openSheet(t);
  const head = panel.querySelector(".dn-sheet__head");
  pointer("pointerdown", head, { y: 100, t: 2000 });
  pointer("pointermove", head, { y: 120, t: 2015 });
  pointer("pointermove", head, { y: 140, t: 2030 });
  pointer("pointermove", head, { y: 160, t: 2045 });
  pointer("pointerup", head, { y: 160, t: 2050 });
  assert.equal(calls.close, 1, "60 px a ~1,2 px/ms fecha");
  const exit = animations.filter((record) => record.element === panel).at(-1);
  const ys = exit.keyframes.map((frameValue) => Number(/,\s*(-?[\d.]+)px/.exec(frameValue.transform)[1]));
  assert.equal(ys[0], 60);
  assert.ok(ys[1] - ys[0] > 12, `o primeiro quadro ja anda com a velocidade do dedo (${ys[1] - ys[0]} px)`);
  for (let index = 1; index < ys.length; index += 1) assert.ok(ys[index] >= ys[index - 1], "a saida nunca volta");
});

test("folha: pointercancel volta ao lugar e nao fecha", async (t) => {
  const { panel, calls } = await openSheet(t);
  const head = panel.querySelector(".dn-sheet__head");
  pointer("pointerdown", head, { y: 100, t: 1000 });
  for (let step = 1; step <= 10; step += 1) pointer("pointermove", head, { y: 100 + step * 30, t: 1000 + step * 16 });
  await frame();
  pointer("pointercancel", head, { y: 400, t: 1170 });
  assert.equal(calls.close, 0, "cancelado pelo sistema nao fecha, mesmo rapido e longe");
  assert.equal(panel.style.transform, "");
});

test("folha: conteudo arrasta so no topo e so para baixo; o toque no X depois do arrasto nao clica", async (t) => {
  const { panel, calls } = await openSheet(t);
  const body = panel.querySelector(".dn-sheet__body");
  const content = panel.querySelector(".conteudo");
  let top = 40;
  Object.defineProperty(body, "scrollTop", { get: () => top, set: (value) => (top = value), configurable: true });

  // Rolado: o conteudo rola, a folha nao se mexe.
  pointer("pointerdown", content, { y: 300, t: 1000 });
  pointer("pointermove", content, { y: 340, t: 1016 });
  await frame();
  assert.equal(panel.style.transform, "", "rolado: nao arrasta");
  pointer("pointerup", content, { y: 340, t: 1020 });

  // No topo, gesto para cima: e rolagem.
  top = 0;
  pointer("pointerdown", content, { y: 300, t: 2000 });
  pointer("pointermove", content, { y: 280, t: 2016 });
  pointer("pointermove", content, { y: 380, t: 2032 });
  await frame();
  assert.equal(panel.style.transform, "", "decidido no primeiro movimento: para cima nao arrasta");
  pointer("pointerup", content, { y: 380, t: 2040 });

  // No topo, para baixo: a folha assume, e o touchmove nativo e cancelado.
  pointer("pointerdown", content, { y: 300, t: 3000 });
  pointer("pointermove", content, { y: 330, t: 3016 });
  const touch = new window.Event("touchmove", { bubbles: true, cancelable: true });
  Object.defineProperty(touch, "touches", { value: [{ clientX: 100, clientY: 330 }] });
  content.dispatchEvent(touch);
  assert.equal(touch.defaultPrevented, true, "o iOS nao rola (e nao manda pointercancel)");
  await frame();
  assert.equal(panel.style.transform, "translate3d(0, 30px, 0)");
  pointer("pointerup", content, { y: 330, t: 3400 });
  assert.equal(calls.close, 0);

  // O clique que o navegador manda depois do arrasto e engolido.
  const close = panel.querySelector("button[aria-label='Fechar']");
  pointer("pointerdown", close, { y: 120, t: 4000 });
  pointer("pointermove", close, { y: 140, t: 4016 });
  pointer("pointerup", close, { y: 140, t: 4400 });
  close.click();
  assert.equal(calls.close, 0, "o X arrastado nao fecha por clique");
  close.click();
  assert.equal(calls.close, 1, "o toque seguinte no X fecha");
});

test("folha: Esc fecha, Tab fica preso nela", async (t) => {
  const { panel, calls } = await openSheet(t, {
    footer: React.createElement("button", { type: "button", className: "pe" }, "Pausar"),
  });
  const buttons = panel.querySelectorAll("button");
  const last = buttons[buttons.length - 1];
  last.focus();
  const tab = new window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
  document.dispatchEvent(tab);
  assert.ok(document.activeElement === buttons[0], "do ultimo volta ao primeiro");
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  assert.equal(calls.close, 1);
});

test("folha: troca de pagina entra de lado; altura nunca anima", async (t) => {
  const { view, panel } = await openSheet(t, { pageKey: "lojas", depth: 0 });
  animations.length = 0;
  await view.render({ open: true });
  assert.equal(animations.length, 0, "re-render sem troca nao anima nada");
  await view.render({ open: true, pageKey: "pausa", depth: 1, back: () => undefined });
  const page = panel.querySelector(".dn-sheet__page");
  const enter = animations.find((record) => record.element === page);
  assert.ok(enter, "a pagina nova entrou animada");
  assert.match(String(enter.keyframes[0].transform), /translate3d\(24px/, "mais fundo: entra da direita");
  assert.ok(panel.querySelector("button[aria-label='Voltar']"), "a seta de voltar apareceu");
  await view.render({ open: true, pageKey: "lojas", depth: 0 });
  const back = animations.filter((record) => record.element === panel.querySelector(".dn-sheet__page")).at(-1);
  assert.match(String(back.keyframes[0].transform), /translate3d\(-24px/, "voltando: entra da esquerda");
  for (const record of animations) {
    for (const keyframe of record.keyframes) {
      assert.ok(!("height" in keyframe) && !("maxHeight" in keyframe), "altura nunca anima");
    }
  }
});

/* ----------------------------------------------------------- tela */

const { Screen } = loadComponent("dono/ui/Screen.tsx", stubs);

test("tela: inativa fica hidden + inert, montada; a rolagem volta; so a 1a ativacao esmaece", async (t) => {
  const restore = installAnimate();
  t.after(restore);
  let mounts = 0;
  function Content({ name }) {
    React.useEffect(() => {
      mounts += 1;
    }, []);
    return React.createElement("p", null, name);
  }
  function Tabs({ tab }) {
    return React.createElement(
      React.Fragment,
      null,
      React.createElement(Screen, { active: tab === "a", label: "A" }, React.createElement(Content, { name: "a" })),
      React.createElement(Screen, { active: tab === "b", label: "B" }, React.createElement(Content, { name: "b" })),
    );
  }
  const view = await mount(Tabs, { tab: "a" });
  t.after(() => view.unmount());
  const [a, b] = view.element.querySelectorAll(".dn-screen");
  assert.equal(mounts, 2, "as duas telas montam uma vez");
  assert.equal(b.hidden, true);
  assert.equal(b.getAttribute("inert"), "");
  assert.equal(a.getAttribute("inert"), null);
  assert.equal(animations.length, 0, "a tela que nasce ativa nao anima");

  const scroller = a.querySelector(".dn-scroll");
  let top = 0;
  Object.defineProperty(scroller, "scrollTop", { get: () => top, set: (value) => (top = value), configurable: true });
  top = 120;
  scroller.dispatchEvent(new window.Event("scroll"));

  await view.render({ tab: "b" });
  assert.equal(a.hidden, true);
  assert.equal(a.getAttribute("inert"), "");
  assert.equal(b.hidden, false);
  const fades = animations.filter((record) => record.element === b.querySelector(".dn-scroll"));
  assert.equal(fades.length, 1, "1a ativacao de B esmaece");
  assert.equal(fades[0].options.duration, 120);
  assert.deepEqual(Object.keys(fades[0].keyframes[0]), ["opacity"]);

  top = 0; // o navegador zerou a rolagem da tela escondida
  await view.render({ tab: "a" });
  assert.equal(top, 120, "A volta onde estava");
  await view.render({ tab: "b" });
  assert.equal(
    animations.filter((record) => record.element === b.querySelector(".dn-scroll")).length,
    1,
    "2a ativacao nao anima",
  );
  assert.equal(mounts, 2, "trocar de aba nao remonta nada");
});

/* ---------------------------------------------------- barra de abas */

const { TabBar } = loadComponent("dono/ui/TabBar.tsx", stubs);

test("abas: o realce muda no mesmo quadro do toque, antes do conteudo renderizar", async (t) => {
  let renders = 0;
  function Host() {
    const [tab, setTab] = React.useState("agora");
    renders += 1;
    return React.createElement(TabBar, {
      value: tab,
      onChange: setTab,
      label: "Abas",
      tabs: [
        { key: "agora", label: "Agora", icon: "bolt" },
        { key: "cardapio", label: "Cardapio", icon: "menu" },
        { key: "numeros", label: "Numeros", icon: "chart", badge: 3 },
      ],
    });
  }
  const view = await mount(Host);
  t.after(() => view.unmount());
  const list = view.element.querySelector("[role='tablist']");
  const tabs = view.element.querySelectorAll("[role='tab']");
  assert.equal(tabs[0].getAttribute("aria-selected"), "true");
  const rendersBefore = renders;

  const previous = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    tabs[2].click();
    // Sincrono, sem quadro nem commit: o realce ja andou.
    assert.equal(list.style.getPropertyValue("--dn-tab-i"), "2");
    assert.equal(tabs[2].getAttribute("aria-selected"), "true");
    assert.equal(tabs[0].getAttribute("aria-selected"), "false");
    assert.equal(renders, rendersBefore, "quem usa ainda nao renderizou (troca em transicao)");
    await new Promise((done) => setTimeout(done, 30));
  } finally {
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous;
  }
  await flush();
  assert.ok(renders > rendersBefore, "o conteudo trocou depois");
  assert.equal(tabs[2].getAttribute("aria-selected"), "true");
  assert.match(tabs[2].textContent, /3 para ver/, "o selo tem nome para o leitor de tela");
});

/* ------------------------------------------------------- esqueleto */

const { Skeleton } = loadComponent("dono/ui/Skeleton.tsx", stubs);

test("esqueleto: lugar reservado e invisivel ate 300 ms; depois aparece", async (t) => {
  const view = await mount(Skeleton, { width: "5rem", height: "2rem" });
  t.after(() => view.unmount());
  const skeleton = view.element.querySelector(".dn-skel");
  assert.ok(skeleton.querySelector(".dn-skel__bone"), "o lugar existe desde o inicio");
  assert.equal(skeleton.classList.contains("dn-skel--shown"), false);
  await act(async () => {
    await new Promise((done) => setTimeout(done, 200));
  });
  assert.equal(skeleton.classList.contains("dn-skel--shown"), false, "200 ms: ainda invisivel");
  await act(async () => {
    await new Promise((done) => setTimeout(done, 160));
  });
  assert.equal(skeleton.classList.contains("dn-skel--shown"), true, "passou de 300 ms: aparece");
});

/* -------------------------------------------------------- dinheiro */

const { Money } = loadComponent("dono/ui/Money.tsx", stubs);

test("dinheiro: nao anima ao montar; ao mudar, esmaecer cruzado de 120 ms", async (t) => {
  const restore = installAnimate();
  t.after(restore);
  const view = await mount(Money, { cents: 486250, size: "hero" });
  t.after(() => view.unmount());
  assert.equal(animations.length, 0, "montar nao anima (sem odometro)");
  assert.match(view.element.querySelector(".dn-sr").textContent, /R\$ 4862,50/);
  assert.equal(view.element.querySelector(".dn-money__cents").textContent, ",50");
  await view.render({ cents: 486250, size: "hero" });
  assert.equal(animations.length, 0, "mesmo valor nao anima");
  await view.render({ cents: 490040, size: "hero" });
  assert.equal(animations.length, 2, "valor novo: o antigo some e o novo aparece");
  for (const record of animations) {
    assert.equal(record.options.duration, 120);
    assert.deepEqual(Object.keys(record.keyframes[0]), ["opacity"]);
  }
  const ghost = view.element.querySelector(".dn-money__ghost");
  assert.ok(ghost, "a copia do valor antigo esta por cima");
  assert.match(ghost.textContent, /4862/);
  await finishAll();
  assert.ok(view.element.querySelector(".dn-money__ghost") === null, "a copia sai no fim");
});

/* ---------------------------------------------- orcamento e mola */

const motion = loadComponent("dono/ui/motion.ts", stubs);

test("movimento: no maximo 6 animando; a 7a vai direto ao fim", (t) => {
  const restore = installAnimate();
  t.after(restore);
  const played = [];
  for (let index = 0; index < 7; index += 1) {
    const element = document.createElement("div");
    played.push(motion.play(element, [{ opacity: 0 }, { opacity: 1 }], { duration: 100 }));
  }
  assert.equal(played.filter((item) => item.animated).length, 6);
  assert.equal(motion.animatingNow(), 6);
  assert.equal(played[0].animated && played[0].cancel(), undefined);
  assert.equal(motion.animatingNow(), 5, "cancelar devolve a vaga");
  for (const item of played) item.cancel();
  assert.equal(motion.animatingNow(), 0);
});

test("mola: parte da velocidade, chega no alvo e, cortada no alvo, nunca passa", () => {
  const still = motion.sampleSpring(0, 600, 0, { stiffness: 340, damping: 37 }, { stopAtTarget: true });
  const fast = motion.sampleSpring(0, 600, 2, { stiffness: 340, damping: 37 }, { stopAtTarget: true });
  assert.equal(still.values.at(-1), 600);
  assert.ok(fast.duration < still.duration, "com velocidade chega antes");
  assert.ok(fast.values[1] > still.values[1] + 20, "o primeiro quadro ja carrega a velocidade");
  assert.ok(fast.values.every((value) => value <= 600));
  const enter = motion.sampleSpring(100, 0, 0, { stiffness: 520, damping: 44 }, { precision: 0.25 });
  assert.equal(enter.values.at(-1), 0);
  assert.ok(enter.duration < 600, `subida curta (${enter.duration} ms)`);
});
