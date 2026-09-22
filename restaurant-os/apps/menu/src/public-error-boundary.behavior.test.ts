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
const { recoverableLazy, retryFailedLazyImports } =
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
  assert.deepEqual(instance.state, { failed: false, diagnostic: null });
  assert.equal(instance.render(), children);

  // resetKey novo (navegação) também limpa a falha.
  instance.state = { failed: true, diagnostic: null };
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
    const button = container.querySelector("button");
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
    assert.match(container.textContent ?? "", /Esta tela encontrou uma falha/);
    assert.equal(normalImports, 1);
    assert.deepEqual(
      freshImports,
      [],
      "failure does not start an automatic import loop",
    );
    await retry();
    assert.equal(
      normalImports,
      1,
      "cached rejected loader is bypassed only for its own chunk",
    );
    assert.deepEqual(freshImports, [`${chunk}?mawall_retry=1`]);
    assert.match(container.textContent ?? "", /Esta tela encontrou uma falha/);
    await act(async () => {
      await Promise.resolve();
    });
    assert.equal(
      freshImports.length,
      1,
      "a failed explicit attempt waits for another click",
    );
    healthy = true;
    await retry();
    assert.deepEqual(freshImports, [
      `${chunk}?mawall_retry=1`,
      `${chunk}?mawall_retry=2`,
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
      2,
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
