import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Teste COMPORTAMENTAL do PublicErrorBoundary — complementa o contrato por
 * regex existente executando de verdade os ganchos que o React chama quando um
 * filho lança: getDerivedStateFromError, componentDidCatch, render e o retry.
 *
 * Estratégia de ambiente (verificada antes de escrever isto):
 * - Nenhuma biblioteca de DOM (jsdom/happy-dom) nem react-test-renderer está
 *   instalada no workspace, e o runner é `node --test` puro.
 * - O boundary vive num .tsx e o type stripping do Node não transforma JSX;
 *   por isso o teste registra um hook de módulo que transpila .tsx com o
 *   esbuild que o Vite já traz — nada novo é instalado.
 * - A árvore de fallback é materializada com react-dom/server (dependência do
 *   app), que roda sem DOM: o HTML final é inspecionado como texto.
 */

const requireFromApp = createRequire(import.meta.url);
const esbuild = createRequire(requireFromApp.resolve("vite/package.json"))(
  "esbuild",
);

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (specifier.startsWith("./") || specifier.startsWith("../")) {
        for (const extension of [".ts", ".tsx"]) {
          try {
            return nextResolve(`${specifier}${extension}`, context);
          } catch {
            // tenta a próxima extensão
          }
        }
      }
      throw error;
    }
  },
  load(url, context, nextLoad) {
    if (url.endsWith(".tsx")) {
      const file = fileURLToPath(url);
      const { code } = esbuild.transformSync(readFileSync(file, "utf8"), {
        loader: "tsx",
        format: "esm",
        jsx: "automatic",
        sourcefile: file,
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { PublicErrorBoundary, PublicFailureScreen } =
  await import("./components/PublicErrorBoundary.tsx");
const { buildClientErrorDiagnostic } =
  await import("./client-error-telemetry.ts");
const { recoverableLazy, retryFailedLazyImports, guardDeployReload, reloadForNewRelease, releaseIsStale } =
  await import("./state/lazy-recovery.ts");

/**
 * Fora de uma árvore montada, setState delega para um updater inerte. Este
 * updater aplica o estado de forma síncrona — o mesmo contrato observável que
 * o React cumpre — para que componentDidCatch e o retry sejam verificáveis.
 */
function mounted(instance: any) {
  instance.updater = {
    isMounted: () => true,
    enqueueSetState(component: any, partial: any, callback: any) {
      const next =
        typeof partial === "function"
          ? partial(component.state, component.props)
          : partial;
      component.state = { ...component.state, ...next };
      if (typeof callback === "function") callback();
    },
    enqueueReplaceState(component: any, next: any) {
      component.state = next;
    },
    enqueueForceUpdate() {},
  };
  return instance;
}

test("erro no filho entra em estado de captura sem rethrow e sem vazar a mensagem", (t) => {
  t.mock.method(console, "error", () => {});
  const boom = new RangeError("token do cliente jamais-neste-log");

  // Contrato estático que o React invoca primeiro ao capturar o throw.
  assert.deepEqual(PublicErrorBoundary.getDerivedStateFromError(boom), {
    failed: true,
    diagnostic: null,
    // Erro de render nao e falha de BUSCA de tela (X13): sem o "Recarregar".
    chunk: false,
  });

  const children = createElement("div", { id: "menu" }, "cardápio");
  const instance = mounted(
    new PublicErrorBoundary({
      children,
      surface: "storefront",
      contactPhone: "+55 11 98765-4321",
    }),
  );

  // Saudável: passthrough exato do filho.
  assert.equal(instance.render(), children);

  instance.state = {
    ...instance.state,
    ...PublicErrorBoundary.getDerivedStateFromError(boom),
  };
  assert.doesNotThrow(() =>
    instance.componentDidCatch(boom, { componentStack: "in Boom" }),
  );
  assert.equal(instance.state.failed, true);
  const diagnostic = instance.state.diagnostic;
  assert.equal(diagnostic.failureType, "RangeError");
  assert.equal(diagnostic.surface, "storefront");
  assert.match(diagnostic.fingerprint, /^[0-9a-f]{8}$/);
  // Só o diagnóstico saneado sobrevive; a mensagem do erro nunca.
  assert.doesNotMatch(JSON.stringify(diagnostic), /jamais-neste-log/);
});

test("estado de captura rende a tela segura com retry e identidade de release — nunca branco", (t) => {
  t.mock.method(console, "error", () => {});
  const boom = new RangeError("boom");
  const children = createElement("div", null, "cardápio");
  const instance = mounted(
    new PublicErrorBoundary({
      children,
      surface: "storefront",
      contactPhone: "+55 11 98765-4321",
    }),
  );
  instance.state = {
    ...instance.state,
    ...PublicErrorBoundary.getDerivedStateFromError(boom),
  };
  instance.componentDidCatch(boom, { componentStack: "" });

  let fallback: any;
  assert.doesNotThrow(() => {
    fallback = instance.render();
  });
  assert.ok(fallback, "render() em falha nunca devolve árvore vazia");
  assert.notEqual(fallback, children, "o filho quebrado nunca volta à tela");
  assert.equal(fallback.type, PublicFailureScreen);
  assert.equal(fallback.props.diagnostic, instance.state.diagnostic);
  assert.equal(typeof fallback.props.onRetry, "function");

  const markup = renderToStaticMarkup(fallback);
  assert.ok(markup.length > 0, "a tela segura nunca é branca");
  assert.match(markup, /role="alert"/);
  assert.match(markup, /<button[^>]*>Tentar novamente<\/button>/);
  assert.match(markup, /Versão/);
  assert.ok(
    markup.includes(`referência ${instance.state.diagnostic.fingerprint}`),
  );
  assert.match(markup, /tel:\+5511987654321/);

  // Retry: volta ao estado inicial e o filho é renderizado de novo.
  fallback.props.onRetry();
  assert.deepEqual(instance.state, { failed: false, diagnostic: null, chunk: false });
  assert.equal(instance.render(), children);

  // resetKey novo (navegação) também limpa a falha.
  instance.state = { failed: true, diagnostic: null, chunk: false };
  instance.props = { ...instance.props, resetKey: "rota-2" };
  instance.componentDidUpdate({ ...instance.props, resetKey: "rota-1" });
  assert.equal(instance.state.failed, false);
});

test("a identidade de release publicada aparece truncada em 12 hexas na tela segura", () => {
  const sha = "aabbccddeeff00112233445566778899aabbccdd";
  const diagnostic = buildClientErrorDiagnostic({
    surface: "storefront",
    error: new Error("boom"),
    pathname: "/pedir/loja",
    releaseSha: sha,
  });
  const markup = renderToStaticMarkup(
    createElement(PublicFailureScreen, { diagnostic, onRetry: () => {} }),
  );
  assert.match(markup, /Versão aabbccddeeff /u);
  assert.doesNotMatch(markup, /aabbccddeeff0011/u);
});

test("retry recovers a rejected lazy screen without remounting the App or losing checkout choices", async (t) => {
  t.mock.method(console, "error", () => {});
  const { JSDOM } = createRequire(
    new URL("../../web/package.json", import.meta.url),
  )("jsdom");
  const dom = new JSDOM("<!doctype html><div id='root'></div>", {
    url: "https://pedir.mawall.com.br/pedir/canalle/endereco",
  });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value,
      writable: true,
    });
  }
  const { createRoot } = await import("react-dom/client");
  const { act, Suspense, useState, useEffect } = await import("react");
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  let mounts = 0;
  let normalImports = 0;
  const freshImports: string[] = [];
  let healthy = false;
  const chunk = "https://pedir.mawall.com.br/assets/AddressStep-j8IwwKwm.js";
  const Address = ({ draft }: { draft: string }) =>
    createElement("p", { id: "address-step" }, draft);
  const LazyAddress = recoverableLazy(
    async (): Promise<{ Address: typeof Address }> => {
      normalImports++;
      throw new TypeError(
        `Failed to fetch dynamically imported module: ${chunk}`,
      );
    },
    (module: { Address: typeof Address }) => module.Address,
    "AddressStep",
    {
      origin: () => "https://pedir.mawall.com.br",
      importModule: async (url) => {
        freshImports.push(url);
        if (!healthy)
          throw new TypeError(
            `Failed to fetch dynamically imported module: ${url}`,
          );
        return { Address };
      },
    },
  );
  let changeDraft!: (value: string) => void;
  let openAddress!: (value: boolean) => void;
  function App() {
    const [draft, setDraft] = useState("cash:exact;cart:one");
    const [open, setOpen] = useState(false);
    changeDraft = setDraft;
    openAddress = setOpen;
    useEffect(() => {
      mounts++;
    }, []);
    return createElement(
      PublicErrorBoundary,
      { surface: "public-address", children: null },
      open
        ? createElement(
            Suspense,
            { fallback: "Carregando" },
            createElement(LazyAddress, { draft }),
          )
        : createElement("p", null, "Sacola"),
    );
  }
  const retry = async () => {
    // "Tentar novamente" e o SEGUNDO botao desde 02/10 (X13): falha de BUSCA
    // de tela poe "Recarregar" na frente.
    const button = [...container.querySelectorAll("button")].find((item) => item.textContent === "Tentar novamente");
    assert.ok(button);
    await act(async () => {
      button.click();
    });
  };
  try {
    await act(async () => {
      root.render(createElement(App));
    });
    await act(async () => {
      changeDraft("card;cart:two;schedule:19h;coupon:CASA");
      openAddress(true);
    });
    // X13 (02/10/2026): a PRIMEIRA falha de busca ganha UMA nova tentativa
    // automatica com URL nova (sem como saber a versao publicada, este
    // ambiente nao recarrega). Falhou de novo: a tela de falha, com
    // "Recarregar" — e daqui em diante so com o toque da pessoa.
    assert.match(container.textContent ?? "", /Não conseguimos abrir esta etapa/);
    assert.ok([...container.querySelectorAll("button")].some((item) => item.textContent === "Recarregar"));
    assert.equal(normalImports, 1);
    assert.deepEqual(
      freshImports,
      [`${chunk}?mawall_retry=1`],
      "one automatic attempt, never a loop",
    );
    await act(async () => {
      await Promise.resolve();
    });
    assert.equal(freshImports.length, 1, "no second automatic attempt");
    await retry();
    assert.equal(
      normalImports,
      1,
      "cached rejected loader is bypassed only for its own chunk",
    );
    assert.deepEqual(freshImports, [`${chunk}?mawall_retry=1`, `${chunk}?mawall_retry=2`]);
    assert.match(container.textContent ?? "", /Não conseguimos abrir esta etapa/);
    await act(async () => {
      await Promise.resolve();
    });
    assert.equal(
      freshImports.length,
      2,
      "a failed explicit attempt waits for another click",
    );
    healthy = true;
    await retry();
    assert.deepEqual(freshImports, [
      `${chunk}?mawall_retry=1`,
      `${chunk}?mawall_retry=2`,
      `${chunk}?mawall_retry=3`,
    ]);
    assert.equal(
      container.querySelector("#address-step")?.textContent,
      "card;cart:two;schedule:19h;coupon:CASA",
    );
    assert.equal(mounts, 1, "the checkout's parent App never remounts");
    assert.equal(container.querySelector("[role=alert]"), null);
    await act(async () => {
      changeDraft("pix;cart:two");
    });
    assert.equal(
      container.querySelector("#address-step")?.textContent,
      "pix;cart:two",
    );
    assert.equal(
      freshImports.length,
      3,
      "ordinary rerenders do not refetch a recovered module",
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    retryFailedLazyImports();
    dom.window.close();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});

test("deploy novo com a aba aberta: o pedaco velho que sumiu vira UMA recarga, sem tela de falha (X13)", async (t) => {
  t.mock.method(console, "error", () => {});
  const { JSDOM } = createRequire(
    new URL("../../web/package.json", import.meta.url),
  )("jsdom");
  const dom = new JSDOM("<!doctype html><div id='root'></div>", {
    url: "https://pedir.mawall.com.br/pedir/canalle/sacola",
  });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value, writable: true });
  }
  const { createRoot } = await import("react-dom/client");
  const { act, Suspense } = await import("react");
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  const reloads: number[] = [];
  const freshImports: string[] = [];
  const marks = new Map<string, string>();
  const chunk = "https://pedir.mawall.com.br/assets/CartScreen-C0tHVBju.js";
  const LazyCart = recoverableLazy(
    async (): Promise<{ Cart: () => null }> => {
      throw new TypeError(`Failed to fetch dynamically imported module: ${chunk}`);
    },
    (module: { Cart: () => null }) => module.Cart,
    "CartScreen",
    {
      origin: () => "https://pedir.mawall.com.br",
      importModule: async (url) => { freshImports.push(url); throw new TypeError(`Failed to fetch dynamically imported module: ${url}`); },
      published: async () => "2026-10-02T15:00:00.000Z",
      current: () => "2026-10-02T09:00:00.000Z",
      reload: () => { reloads.push(1); },
      storage: () => ({ getItem: (key: string) => marks.get(key) ?? null, setItem: (key: string, value: string) => { marks.set(key, value); } }),
    },
  );
  try {
    await act(async () => {
      root.render(createElement(PublicErrorBoundary, { surface: "public-cart", children: createElement(Suspense, { fallback: createElement("p", { id: "loading" }, "Carregando") }, createElement(LazyCart)) }));
    });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    assert.equal(reloads.length, 1, "a versao publicada mudou: recarrega uma vez");
    assert.deepEqual(freshImports, [], "o arquivo velho nao existe mais: nao adianta repetir a URL");
    assert.equal(marks.get("shop:release-reload:v1"), "2026-10-02T15:00:00.000Z");
    assert.doesNotMatch(container.textContent ?? "", /Não conseguimos abrir|encontrou uma falha/);
    assert.ok(container.querySelector("#loading"), "ate a pagina ir embora, o quadro e o de carregando");
  } finally {
    await act(async () => { root.unmount(); });
    retryFailedLazyImports();
    dom.window.close();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});

/*
 * M7 e m10 (revisao de UX da R1): depois de um deploy, a tela de falha de
 * pedaco tem saida — "Recarregar" e "Voltar ao cardapio" —, e "Tentar
 * novamente" so fica quando a loja publicada NAO mudou (a falha pode ter sido
 * a rede). No envio do pedido (CAPTCHA) a frase diz o que a recarga faz. O
 * `role="alert"` embrulha so o titulo e a frase. FICA POR ULTIMO neste arquivo:
 * a marca de "versao nova" e do modulo e vale para o resto do processo.
 */
test("falha de pedaco depois de um deploy: Recarregar e Voltar ao cardapio; no envio, so recarregar, com a frase certa", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", { configurable: true, value: { pathname: "/pedir/canalle/sacola" } });
  try {
    // Mesma versao (ou sem como saber): a nova tentativa no lugar continua.
    let markup = renderToStaticMarkup(createElement(PublicFailureScreen, { onRetry: () => {}, chunk: true, surface: "public-cart", stale: false }));
    assert.match(markup, />Tentar novamente</);
    assert.match(markup, /<a href="\/pedir\/canalle">Voltar ao cardápio<\/a>/);
    // Frases em ate duas linhas a 360 px desde 03/10/2026 (pedido do dono).
    assert.match(markup, /Sua sacola está guardada\./);
    assert.doesNotMatch(markup, /dados já preenchidos/);
    assert.match(markup, /<div role="alert"><h2 class="shop-state__title">/);
    assert.doesNotMatch(markup, /<main[^>]*role="alert"/);
    // A recuperacao descobriu a versao nova (e nao pode recarregar: envio no ar).
    guardDeployReload(() => false);
    const reloaded = await reloadForNewRelease({
      origin: () => null, importModule: async () => ({}),
      published: async () => "2026-10-02T20:00:00Z", current: () => "2026-10-02T12:00:00Z",
      reload: () => { throw new Error("nunca recarrega com o envio no ar"); },
      storage: () => ({ getItem: () => null, setItem: () => {} }),
    });
    guardDeployReload(() => true);
    assert.equal(reloaded, false);
    assert.equal(releaseIsStale(), true);
    markup = renderToStaticMarkup(createElement(PublicFailureScreen, { onRetry: () => {}, chunk: true, surface: "public-cart" }));
    assert.doesNotMatch(markup, /Tentar novamente/, "com versao nova a tentativa so repetiria o pedaco apagado");
    assert.match(markup, />Recarregar</);
    assert.match(markup, /Voltar ao cardápio/);
    // No CAPTCHA do envio: a pagina nova retoma o pedido gravado e o envia uma vez.
    markup = renderToStaticMarkup(createElement(PublicFailureScreen, { onRetry: () => {}, chunk: true, surface: "public-captcha" }));
    assert.match(markup, /Atualizamos a loja/);
    assert.match(markup, /Toque em Recarregar para continuar o pedido\. Ele é enviado uma vez só\./);
    assert.doesNotMatch(markup, /Voltar ao cardápio|Tentar novamente/);
    // Erro de RENDER (nao de busca): o "Tentar novamente" de sempre.
    markup = renderToStaticMarkup(createElement(PublicFailureScreen, { onRetry: () => {} }));
    assert.match(markup, />Tentar novamente</);
    assert.doesNotMatch(markup, /Recarregar|Voltar ao cardápio/);
  } finally {
    if (previous) Object.defineProperty(globalThis, "location", previous);
    else delete (globalThis as { location?: unknown }).location;
  }
});
