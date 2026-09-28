import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A TRAVA DE LARGURA VALE NA NAVEGACAO DE DENTRO DO PAINEL (Entregas V3,
 * incremento 7, V3-UX10).
 *
 * O `useViewportAccess` real, montado em jsdom num componente que le a rota
 * como o `App` le: `window.location.pathname` a cada render. O piso de 600 px
 * abre a Central de Entregas com zoom de 200% (720 px CSS). O painel troca de
 * secao por `history.pushState`, que nao avisa ninguem, e a captura mostrou
 * Pedidos aberto a 720 px, por baixo da barra de baixo e do launcher, depois
 * de um toque na barra da Central. A trava tem de ser reavaliada quando a
 * secao muda, e so abaixo de 768 px, porque acima disso a rota nao muda a
 * decisao e nada deve re-renderizar.
 */

registerTsxHooks();

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { useViewportAccess } = await import("./use-viewport-access.ts");
const gate = await import("./viewport-gate.js");

function mount(t, { width, path, allowedSections = [] }) {
  const dom = new JSDOM('<div id="root"></div>', {
    url: `https://mawall.test${path}`,
    pretendToBeVisual: true,
  });
  Object.defineProperty(dom.window, "innerWidth", {
    configurable: true,
    value: width,
  });
  dom.window.matchMedia = (query) => {
    const floor = Number(/min-width:\s*(\d+)px/.exec(query)?.[1] ?? 0);
    return {
      matches: width >= floor,
      addEventListener() {},
      removeEventListener() {},
    };
  };
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = new Map(
    Object.keys(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
    });
  const seen = [];
  function Probe() {
    // O App le a rota assim, a cada render (`app/App.tsx`).
    const pathname = window.location.pathname;
    const { access } = useViewportAccess({
      pathname,
      user: null,
      allowedSections,
    });
    seen.push({ pathname, allowed: access.allowed, scope: access.scope });
    return null;
  }
  const root = createRoot(dom.window.document.getElementById("root"));
  t.after(async () => {
    await React.act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return {
    dom,
    seen,
    last: () => seen.at(-1),
    render: () => React.act(async () => root.render(React.createElement(Probe))),
    /** O que o `navigateDashboard` faz: troca a URL e avisa. */
    navigate: (next) =>
      React.act(async () => {
        dom.window.history.pushState({ restaurantOsDashboard: true }, "", next);
        dom.window.dispatchEvent(
          new dom.window.Event(gate.DASHBOARD_NAVIGATION_EVENT),
        );
      }),
    /** O voltar do navegador. */
    back: (previous) =>
      React.act(async () => {
        dom.window.history.replaceState(null, "", previous);
        dom.window.dispatchEvent(new dom.window.PopStateEvent("popstate"));
      }),
  };
}

test("V3-UX10: com zoom de 200%, sair da Central para Pedidos por dentro do painel mostra o aviso, e voltar reabre a Central", async (t) => {
  const view = mount(t, { width: 720, path: "/app/delivery" });
  await view.render();
  assert.deepEqual(view.last(), {
    pathname: "/app/delivery",
    allowed: true,
    scope: "full",
  });

  await view.navigate("/app/orders");
  assert.deepEqual(
    view.last(),
    { pathname: "/app/orders", allowed: false, scope: "consultation" },
    "Pedidos exige 768 px: o toque na barra da Central nao pode abrir Pedidos espremido",
  );

  await view.back("/app/delivery");
  assert.deepEqual(view.last(), {
    pathname: "/app/delivery",
    allowed: true,
    scope: "full",
  });
});

test("V3-UX10: o celular na consulta tambem cai no aviso ao tocar numa secao de operacao", async (t) => {
  const [consultation] = gate.SMALL_SCREEN_SECTIONS;
  const view = mount(t, {
    width: 390,
    path: `/app/${consultation}`,
    allowedSections: [consultation],
  });
  await view.render();
  assert.equal(view.last().allowed, true);
  assert.equal(view.last().scope, "consultation");

  await view.navigate("/app/delivery");
  assert.deepEqual(
    view.last(),
    { pathname: "/app/delivery", allowed: false, scope: "consultation" },
    "abaixo de 600 px a Central continua fechada, entrando pela URL ou por dentro",
  );
});

test("V3-UX10: de 768 px para cima a troca de secao nao re-renderiza a raiz — a rota nao muda a decisao", async (t) => {
  const view = mount(t, { width: 1366, path: "/app/delivery" });
  await view.render();
  const renders = view.seen.length;
  await view.navigate("/app/orders");
  await view.back("/app/delivery");
  assert.equal(
    view.seen.length,
    renders,
    "no notebook o painel troca de secao sem acordar o App",
  );
  assert.equal(view.last().allowed, true);
});
