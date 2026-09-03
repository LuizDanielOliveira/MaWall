import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * A CONTA E O "CONTINUAR" NÃO MORAM DENTRO DO ROLO DA SACOLA.
 *
 * Gate de navegador, `desktop:cart-eight-items` (baseline de 02/09/2026):
 * `ctaBelowFold` 1 — "CTA da sacola: bottom 1.729px contra janela de 800px".
 * O painel lateral inteiro era o `overflow-y: auto`, e o botão que decide a
 * compra nascia no fim desse rolo interno, atrás dos oito itens. Com o pedido
 * de família — o de maior ticket — o cliente tinha de rolar dentro de um
 * painel para achar o único caminho adiante.
 *
 * A correção separa as duas coisas: a LISTA rola, o RODAPÉ (conta + CTA) pousa
 * na borda do cartão. Medido depois: 1.104px — o CTA passa a nascer na borda
 * visível do painel, e um único rolo de página o traz.
 *
 * Estratégia de ambiente: a mesma de public-error-boundary.behavior.test.ts —
 * o .tsx é transpilado pelo esbuild que o Vite já traz e materializado com
 * react-dom/server, que roda sem DOM.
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
const { OrderPanel } = await import("./components/OrderPanel.tsx");

const css = readFileSync(new URL("./shop-v2.css", import.meta.url), "utf8")
  // Comentário não é regra: sem isto o teste leria a própria história.
  .replace(/\/\*[\s\S]*?\*\//g, " ");

function ruleOf(selector: string) {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, `shop-v2.css nao declara "${selector}"`);
  return css.slice(at, css.indexOf("}", at));
}

function render(overrides: Record<string, unknown> = {}) {
  return renderToStaticMarkup(
    createElement(
      OrderPanel as never,
      {
        lines: [
          {
            productId: "p1",
            name: "Sanduíche Simples",
            priceCents: 3200,
            quantity: 2,
          },
        ],
        currency: "BRL",
        locale: "pt-BR",
        subtotalCents: 6400,
        minimum: { required: false, reached: true, missingCents: 0 },
        disabled: false,
        onEdit: () => {},
        onRemove: () => {},
        onStepQuantity: () => {},
        onCheckout: () => {},
        fulfillment: "PICKUP",
        ...overrides,
      } as never,
    ),
  );
}

test("conta e CTA saem da lista e viajam juntos num rodape proprio", () => {
  const html = render();
  const at = html.indexOf('<div class="shop-order__foot">');
  assert.ok(at >= 0, `a sacola nao tem rodape proprio:\n${html}`);
  const list = html.indexOf('<ul class="shop-order__list"');
  assert.ok(
    list >= 0 && list < at,
    "a lista tem de vir ANTES do rodape: e ela que rola",
  );
  const foot = html.slice(at);
  for (const inside of ["shop-order__totals", "shop-order__cta"]) {
    assert.ok(
      foot.includes(inside),
      `.${inside} ficou fora do rodape — a conta e o CTA sao uma peca so`,
    );
  }
  // O rodapé não pode engolir a lista: se a `<ul>` estivesse dentro dele, o
  // rolo voltaria para o painel inteiro.
  assert.ok(
    !foot.includes("shop-order__list"),
    "a lista nao pode viver dentro do rodape",
  );
});

test("o rodape so existe no layout onde alguem precisa dele", () => {
  // Em toda superfície (camada do celular, resumo somente-leitura) o wrapper
  // é `display: contents`: nenhuma caixa nova, layout idêntico ao anterior.
  assert.match(ruleOf(".shop-order__foot"), /display: contents/);
});

test("no painel do desktop quem rola e a LISTA, nunca o painel", () => {
  const panel = ruleOf(".shop-aside__panel");
  assert.doesNotMatch(
    panel,
    /overflow-y:\s*auto/,
    "com o painel rolando, a conta e o CTA nascem no fim de um rolo interno (gate: bottom 1.729px numa janela de 800px)",
  );
  assert.match(panel, /display: flex/);
  assert.match(panel, /max-height: calc\(100dvh - 6rem\)/);
  assert.match(
    ruleOf(".shop-aside__panel .shop-order__list"),
    /overflow-y: auto/,
    "alguem precisa rolar: se nao for a lista, os itens de baixo somem",
  );
  assert.match(
    ruleOf(".shop-aside__panel .shop-order"),
    /min-block-size: 0/,
    "sem isto o item de flex nao encolhe e a lista nunca rola",
  );
});
