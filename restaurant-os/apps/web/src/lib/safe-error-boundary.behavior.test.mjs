import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Teste COMPORTAMENTAL do SafeErrorBoundary — complementa o contrato por regex
 * (http-error-boundary-contract.test.mjs) executando de verdade os ganchos que
 * o React chama quando um filho lança: getDerivedStateFromError,
 * componentDidCatch, render e o retry.
 *
 * Estratégia de ambiente (verificada antes de escrever isto):
 * - Nenhuma biblioteca de DOM (jsdom/happy-dom) nem react-test-renderer está
 *   instalada no workspace, e o runner é `node --test` puro.
 * - O boundary vive num .tsx e importa CSS; o type stripping do Node não cobre
 *   nenhum dos dois. O teste registra um hook de módulo que transpila .tsx com
 *   o esbuild que o Vite já traz e stub-a o CSS — nada novo é instalado.
 * - A árvore de fallback é materializada com react-dom/server (dependência do
 *   app), que roda sem DOM; useTranslation funciona porque o teste inicializa
 *   o i18next global com initReactI18next, como o app faz no bootstrap.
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
    if (url.endsWith(".css")) {
      return { format: "module", source: "export default {};", shortCircuit: true };
    }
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
const { default: i18next } = await import("i18next");
const { initReactI18next } = await import("react-i18next");
const { SafeErrorBoundary, SafeFailureScreen } = await import(
  "../components/errors/SafeErrorBoundary.tsx"
);
const { buildClientErrorDiagnostic } = await import(
  "./client-error-telemetry.ts"
);

// Sem catálogo: cada t(chave, { defaultValue }) resolve para o defaultValue,
// que é exatamente o texto de contingência embutido no componente.
await i18next
  .use(initReactI18next)
  .init({ lng: "en-US", fallbackLng: "en-US", resources: {} });

/**
 * Fora de uma árvore montada, setState delega para um updater inerte. Este
 * updater aplica o estado de forma síncrona — o mesmo contrato observável que
 * o React cumpre — para que componentDidCatch e o retry sejam verificáveis.
 */
function mounted(instance) {
  instance.updater = {
    isMounted: () => true,
    enqueueSetState(component, partial, callback) {
      const next =
        typeof partial === "function"
          ? partial(component.state, component.props)
          : partial;
      component.state = { ...component.state, ...next };
      if (typeof callback === "function") callback();
    },
    enqueueReplaceState(component, next) {
      component.state = next;
    },
    enqueueForceUpdate() {},
  };
  return instance;
}

test("erro no filho entra em estado de captura sem rethrow e sem vazar a mensagem", (t) => {
  t.mock.method(console, "error", () => {});
  const boom = new TypeError("segredo-operacional jamais-neste-log");

  // Contrato estático que o React invoca primeiro ao capturar o throw.
  //
  // CONTRATO ATUALIZADO junto com a recuperação de bundle velho (deploy no meio
  // do serviço com skipWaiting): o boundary passou a classificar, já aqui, se a
  // falha foi de carregamento de módulo. Precisa ser neste gancho porque é o
  // único que recebe o erro antes do primeiro render do fallback — e sem a
  // classificação o botão "Tentar novamente" refazia o mesmo import morto para
  // sempre. `staleBundle` é FALSE para um TypeError comum, como este.
  assert.deepEqual(SafeErrorBoundary.getDerivedStateFromError(boom), {
    failed: true,
    diagnostic: null,
    staleBundle: false,
  });
  assert.equal(
    SafeErrorBoundary.getDerivedStateFromError(
      new TypeError("Failed to fetch dynamically imported module: /assets/x.js"),
    ).staleBundle,
    true,
    "chunk apagado pelo service worker novo precisa ser reconhecido como tal",
  );

  const children = createElement("section", { id: "app" }, "conteúdo");
  const instance = mounted(
    new SafeErrorBoundary({ children, surface: "application" }),
  );

  // Saudável: passthrough exato do filho.
  assert.equal(instance.render(), children);

  instance.state = {
    ...instance.state,
    ...SafeErrorBoundary.getDerivedStateFromError(boom),
  };
  assert.doesNotThrow(() =>
    instance.componentDidCatch(boom, { componentStack: "in Boom" }),
  );
  assert.equal(instance.state.failed, true);
  const diagnostic = instance.state.diagnostic;
  assert.equal(diagnostic.failureType, "TypeError");
  assert.equal(diagnostic.surface, "application");
  assert.match(diagnostic.fingerprint, /^[0-9a-f]{8}$/);
  // Só o diagnóstico saneado sobrevive; a mensagem do erro nunca.
  assert.doesNotMatch(JSON.stringify(diagnostic), /jamais-neste-log/);
});

test("estado de captura rende a tela segura com retry e identidade de release — nunca branco", (t) => {
  t.mock.method(console, "error", () => {});
  const boom = new TypeError("boom");
  const children = createElement("section", null, "conteúdo");
  const instance = mounted(
    new SafeErrorBoundary({ children, surface: "application" }),
  );
  instance.state = {
    ...instance.state,
    ...SafeErrorBoundary.getDerivedStateFromError(boom),
  };
  instance.componentDidCatch(boom, { componentStack: "" });

  let fallback;
  assert.doesNotThrow(() => {
    fallback = instance.render();
  });
  assert.ok(fallback, "render() em falha nunca devolve árvore vazia");
  assert.notEqual(fallback, children, "o filho quebrado nunca volta à tela");
  assert.equal(fallback.type, SafeFailureScreen);
  assert.equal(fallback.props.diagnostic, instance.state.diagnostic);
  assert.equal(typeof fallback.props.onRetry, "function");

  const markup = renderToStaticMarkup(fallback);
  assert.ok(markup.length > 0, "a tela segura nunca é branca");
  assert.match(markup, /role="alert"/);
  assert.match(markup, /<button type="button">Try again<\/button>/);
  assert.match(markup, /href="\/app\/help"/);
  // Identidade de release: sem VITE_APP_COMMIT o rótulo declara build local,
  // e a referência é o fingerprint saneado do diagnóstico.
  assert.match(markup, /<dt>Version<\/dt><dd>local build<\/dd>/);
  assert.ok(
    markup.includes(`<dd>${instance.state.diagnostic.fingerprint}</dd>`),
  );

  // Retry padrão: volta ao estado inicial e o filho é renderizado de novo.
  // O estado inicial ganhou os dois campos da recuperação de bundle velho —
  // ambos falsos aqui, porque este erro não é de carregamento de módulo.
  fallback.props.onRetry();
  assert.deepEqual(instance.state, {
    failed: false,
    diagnostic: null,
    staleBundle: false,
    staleBundleExhausted: false,
  });
  assert.equal(instance.render(), children);

  // resetKey novo (navegação) também limpa a falha.
  instance.state = { failed: true, diagnostic: null };
  instance.props = { ...instance.props, resetKey: "rota-2" };
  instance.componentDidUpdate({ ...instance.props, resetKey: "rota-1" });
  assert.equal(instance.state.failed, false);
});

test("bundle velho depois do deploy: retry recarrega UMA vez e depois assume a falha", (t) => {
  t.mock.method(console, "error", () => {});
  // Deploy no meio do serviço: o SW novo apagou o chunk que esta aba ainda
  // pede. Refazer o mesmo loader é comprovadamente inútil — o module map do
  // HTML devolve o registro que já falhou, sem nova requisição —, então o
  // "Tentar novamente" precisa recarregar.
  const store = new Map();
  let reloads = 0;
  const previousWindow = globalThis.window;
  globalThis.window = {
    location: {
      reload: () => {
        reloads += 1;
      },
    },
    sessionStorage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, String(value)),
    },
    addEventListener: () => {},
    dispatchEvent: () => true,
  };

  try {
    let delegated = 0;
    const instance = mounted(
      new SafeErrorBoundary({
        children: createElement("div"),
        surface: "lazy-route",
        onRetry: () => {
          delegated += 1;
        },
      }),
    );
    const dead = new TypeError(
      "Failed to fetch dynamically imported module: /assets/WaiterApp-abc.js",
    );
    instance.state = {
      ...instance.state,
      ...SafeErrorBoundary.getDerivedStateFromError(dead),
    };
    instance.componentDidCatch(dead, { componentStack: "" });

    instance.render().props.onRetry();
    assert.equal(reloads, 1, "a primeira tentativa recarrega de verdade");
    assert.equal(
      delegated,
      0,
      "refazer o mesmo loader morto nunca pode ser o caminho",
    );

    // A recarga não resolveu (asset 404 no servidor também): a tela precisa
    // parar de prometer e mandar fechar e reabrir o app.
    instance.render().props.onRetry();
    assert.equal(reloads, 1, "orçamento de UMA recarga por superfície");
    assert.equal(instance.state.staleBundleExhausted, true);
    const markup = renderToStaticMarkup(instance.render());
    assert.match(markup, /Close the app and open it again/);
  } finally {
    globalThis.window = previousWindow;
  }
});

test("onRetry externo é delegado (rota lazy) e a identidade de release publicada sai truncada em 12 hexas", (t) => {
  t.mock.method(console, "error", () => {});
  let delegated = 0;
  const instance = mounted(
    new SafeErrorBoundary({
      children: createElement("div"),
      surface: "lazy-route",
      onRetry: () => {
        delegated += 1;
      },
    }),
  );
  const boom = new Error("chunk");
  instance.state = {
    ...instance.state,
    ...SafeErrorBoundary.getDerivedStateFromError(boom),
  };
  instance.componentDidCatch(boom, { componentStack: "" });
  instance.render().props.onRetry();
  assert.equal(delegated, 1);
  // Com onRetry externo, quem decide sair da falha é o dono do retry.
  assert.equal(instance.state.failed, true);

  const sha = "aabbccddeeff00112233445566778899aabbccdd";
  const diagnostic = buildClientErrorDiagnostic({
    surface: "application",
    error: boom,
    pathname: "/app/orders",
    releaseSha: sha,
  });
  const markup = renderToStaticMarkup(
    createElement(SafeFailureScreen, { diagnostic, onRetry: () => {} }),
  );
  assert.match(markup, /<dd>aabbccddeeff<\/dd>/u);
  assert.doesNotMatch(markup, /aabbccddeeff0011/u);
});
