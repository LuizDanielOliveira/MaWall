import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  flush,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * A TELA QUE JA CARREGOU NAO VOLTA A TELA DE ABERTURA QUANDO A ARVORE REMONTA
 * (`lib/retryable-lazy.ts`: `settledLazyState` + `useSettledLazyScreen`,
 * usados pelo `LazyScreen` de `app/App.tsx` — a raiz de TODA rota: login,
 * definir senha, codigos de recuperacao, troca de senha, cadastro, Ajuda,
 * plataforma, garcom, quiosque da cozinha e painel).
 *
 * O reaproveitamento nasceu na campanha config-abas (11/10/2026): trocar
 * fuso, moeda ou idioma remonta o app, e um `React.lazy` novo suspende mesmo
 * com o modulo em memoria — a tela de abertura piscava ~330 ms. A
 * reverificacao da aba 01 cobrou o que este arquivo prova (achado R1): o
 * caminho feliz tinha guarda no gate de navegador, mas o que NAO pode quebrar
 * — rejeicao nunca guardada, "tentar de novo" pede o modulo outra vez, um
 * carregador nao vaza para outro, e so o TIPO e reaproveitado (props e estado
 * nascem de novo) — nao tinha teste nenhum.
 *
 * A tela de teste abaixo e o `LazyScreen` de `App.tsx` com dubles minimos da
 * tela de abertura e da fronteira de erro (mesmo contrato: `resetKey` zera o
 * erro, `onRetry` e o botao). A regra exercitada e a de verdade.
 */
const { useSettledLazyScreen, settledLazyState } = loadComponent(
  "lib/retryable-lazy.ts",
);

const counters = { boot: 0 };
function BootScreen({ routePath }) {
  counters.boot += 1;
  return React.createElement("div", { "data-boot": routePath }, "ABERTURA");
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, key: props.resetKey };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  static getDerivedStateFromProps(props, state) {
    return props.resetKey !== state.key
      ? { error: null, key: props.resetKey }
      : null;
  }
  componentDidCatch() {}
  render() {
    return this.state.error
      ? React.createElement(
          "button",
          { type: "button", "data-retry": "", onClick: this.props.onRetry },
          "tentar de novo",
        )
      : this.props.children;
  }
}

/** O `LazyScreen` de `app/App.tsx`, linha a linha, com os dois dubles. */
function LazyScreen({ loader, render, routePath }) {
  const { screen, retry } = useSettledLazyScreen(loader);
  const Component = screen.Component;
  return React.createElement(
    ErrorBoundary,
    { resetKey: `${routePath}:${screen.generation}`, onRetry: retry },
    React.createElement(
      React.Suspense,
      { fallback: React.createElement(BootScreen, { routePath }) },
      render(Component),
    ),
  );
}

/** Um carregador de teste: conta as chamadas e resolve ou rejeita por plano. */
function loaderOf(name, plan = []) {
  const state = { calls: 0 };
  // A tela tem estado proprio: e por ele que se ve que so o TIPO e guardado.
  function Screen({ label }) {
    const [taps, setTaps] = React.useState(0);
    return React.createElement(
      "button",
      {
        type: "button",
        "data-screen": name,
        "data-taps": taps,
        onClick: () => setTaps((value) => value + 1),
      },
      label ?? name,
    );
  }
  const loader = () => {
    const outcome = plan[state.calls] ?? "ok";
    state.calls += 1;
    return new Promise((resolve, reject) =>
      setTimeout(
        () =>
          outcome === "ok"
            ? resolve({ default: Screen })
            : reject(new Error(`falha ${state.calls}`)),
        10,
      ),
    );
  };
  return { loader, state };
}
const screenProps = (loader, label) => ({
  loader,
  routePath: "/rota",
  render: (Component) => React.createElement(Component, { label }),
});
const shown = (screen, name) =>
  screen.element.querySelector(`[data-screen="${name}"]`);
const settle = (ms = 30) =>
  act(async () => {
    await new Promise((done) => setTimeout(done, ms));
  });

test("a loaded screen comes back WITHOUT the boot screen: the type is reused, props and state are new", async () => {
  const a = loaderOf("A");
  let screen = await mount(LazyScreen, screenProps(a.loader, "primeira"));
  assert.ok(counters.boot >= 1, "a primeira carga mostra a tela de abertura");
  await waitFor(() => shown(screen, "A"), "a tela A chega");
  assert.equal(a.state.calls, 1);
  // A pessoa mexe na tela: estado dela.
  await click(shown(screen, "A"));
  await click(shown(screen, "A"));
  assert.equal(shown(screen, "A").dataset.taps, "2");
  await screen.unmount();

  const before = counters.boot;
  screen = await mount(LazyScreen, screenProps(a.loader, "segunda"));
  assert.equal(
    counters.boot,
    before,
    "a remontagem nao desenha a tela de abertura",
  );
  assert.ok(shown(screen, "A"), "a tela esta la no primeiro render");
  assert.equal(a.state.calls, 1, "o modulo nao e pedido de novo");
  assert.equal(
    shown(screen, "A").textContent,
    "segunda",
    "as props sao as novas",
  );
  assert.equal(
    shown(screen, "A").dataset.taps,
    "0",
    "o estado nasce de novo: so o TIPO foi reaproveitado",
  );
  // O estado guardado e o MESMO objeto para o mesmo carregador.
  assert.equal(settledLazyState(a.loader), settledLazyState(a.loader));
  await screen.unmount();
});

test("a remount by key (the app's regionKey) keeps the screen with no boot screen", async () => {
  const a = loaderOf("K");
  function Keyed({ k }) {
    return React.createElement(
      "div",
      { key: k },
      React.createElement(LazyScreen, screenProps(a.loader, `chave ${k}`)),
    );
  }
  const screen = await mount(Keyed, { k: "pt-BR|BRL|America/Sao_Paulo" });
  await waitFor(() => shown(screen, "K"));
  await click(shown(screen, "K"));
  const node = shown(screen, "K");
  const before = counters.boot;
  await screen.render({ k: "pt-BR|BRL|America/Manaus" });
  assert.equal(
    counters.boot,
    before,
    "trocar a regiao nao mostra a tela de abertura",
  );
  assert.notEqual(shown(screen, "K"), node, "a arvore remontou de verdade");
  assert.equal(
    shown(screen, "K").textContent,
    "chave pt-BR|BRL|America/Manaus",
  );
  assert.equal(shown(screen, "K").dataset.taps, "0");
  assert.equal(a.state.calls, 1);
  await screen.unmount();
});

test("a loader that REJECTS is never kept, and 'try again' asks for the module again", async () => {
  const r = loaderOf("R", ["erro", "erro", "ok"]);
  const quiet = console.error;
  console.error = () => {};
  try {
    let screen = await mount(LazyScreen, screenProps(r.loader));
    await waitFor(
      () => screen.element.querySelector("[data-retry]"),
      "a fronteira mostra o erro",
    );
    assert.equal(r.state.calls, 1);
    await screen.unmount();
    // Remontar depois de uma falha: nada resolvido foi guardado, pede de novo.
    screen = await mount(LazyScreen, screenProps(r.loader));
    await waitFor(
      () => screen.element.querySelector("[data-retry]"),
      "falha de novo",
    );
    assert.equal(
      r.state.calls,
      2,
      "a rejeicao nao foi reaproveitada como 'ja carregada'",
    );
    assert.equal(Boolean(shown(screen, "R")), false);
    // "Tentar de novo" na mesma montagem pede o modulo outra vez e carrega.
    await click(screen.element.querySelector("[data-retry]"));
    await waitFor(() => shown(screen, "R"), "o tentar de novo carrega");
    assert.equal(r.state.calls, 3);
    await screen.unmount();
    /*
     * Depois de um "tentar de novo" que deu certo, a montagem seguinte pede o
     * modulo mais uma vez (o retry usa o carregador cru, como sempre usou) e
     * so entao volta a reaproveitar. E o comportamento de antes da mudanca
     * para a biblioteca, preso aqui para nao mudar sem querer.
     */
    screen = await mount(LazyScreen, screenProps(r.loader));
    await waitFor(() => shown(screen, "R"));
    assert.equal(r.state.calls, 4);
    await screen.unmount();
    const before = counters.boot;
    screen = await mount(LazyScreen, screenProps(r.loader));
    assert.equal(counters.boot, before, "e a seguinte ja volta sem abertura");
    assert.ok(shown(screen, "R"));
    assert.equal(r.state.calls, 4);
    await screen.unmount();
  } finally {
    console.error = quiet;
  }
});

test("two loaders are independent: one screen never shows in place of the other", async () => {
  const a = loaderOf("UM");
  const b = loaderOf("DOIS");
  let screen = await mount(LazyScreen, screenProps(a.loader));
  await waitFor(() => shown(screen, "UM"));
  await screen.unmount();
  const bootsBefore = counters.boot;
  screen = await mount(LazyScreen, screenProps(b.loader));
  assert.equal(
    Boolean(shown(screen, "UM")),
    false,
    "a tela guardada de UM nao vaza para DOIS",
  );
  await waitFor(() => shown(screen, "DOIS"));
  assert.ok(
    counters.boot > bootsBefore,
    "DOIS carregou do zero: passou pela tela de abertura",
  );
  assert.equal(b.state.calls, 1);
  assert.equal(a.state.calls, 1);
  assert.notEqual(settledLazyState(a.loader), settledLazyState(b.loader));
  await screen.unmount();
  // E cada um continua reaproveitando o SEU.
  const before = counters.boot;
  screen = await mount(LazyScreen, screenProps(a.loader));
  assert.ok(shown(screen, "UM"));
  assert.equal(counters.boot, before);
  await screen.unmount();
});

test("two mounts while the load is still in flight both finish, and nothing pending is kept", async () => {
  // Um carregador que so resolve quando o teste manda: a carga fica EM VOO.
  const pending = [];
  function Screen({ label }) {
    return React.createElement("p", { "data-screen": "P" }, label);
  }
  const loader = () =>
    new Promise((resolve) => pending.push(() => resolve({ default: Screen })));
  const first = await mount(LazyScreen, screenProps(loader, "um"));
  const second = await mount(LazyScreen, screenProps(loader, "dois"));
  assert.equal(
    pending.length,
    2,
    "com a carga em voo cada montagem pede o seu: nada pendente e guardado",
  );
  assert.ok(
    first.element.querySelector("[data-boot]") &&
      second.element.querySelector("[data-boot]"),
    "as duas esperam na tela de abertura",
  );
  await act(async () => {
    for (const resolve of pending) resolve();
    await new Promise((done) => setTimeout(done, 0));
  });
  await waitFor(
    () => shown(first, "P") && shown(second, "P"),
    "as duas telas chegam",
  );
  assert.equal(shown(first, "P").textContent, "um");
  assert.equal(shown(second, "P").textContent, "dois");
  await first.unmount();
  await second.unmount();
  // Agora ha uma tela resolvida guardada: a proxima montagem nao pede de novo.
  const before = counters.boot;
  const third = await mount(LazyScreen, screenProps(loader, "tres"));
  assert.equal(pending.length, 2);
  assert.equal(counters.boot, before);
  assert.equal(shown(third, "P").textContent, "tres");
  await third.unmount();
  await flush();
  await settle();
});
