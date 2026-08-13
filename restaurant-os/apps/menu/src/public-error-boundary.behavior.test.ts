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
const { PublicErrorBoundary, PublicFailureScreen } = await import(
  "./components/PublicErrorBoundary.tsx"
);
const { buildClientErrorDiagnostic } = await import(
  "./client-error-telemetry.ts"
);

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
  assert.ok(markup.includes(`referência ${instance.state.diagnostic.fingerprint}`));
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
