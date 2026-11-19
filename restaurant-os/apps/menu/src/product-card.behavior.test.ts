import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * O CARD DE PRODUTO INTEIRO É O ALVO DO TOQUE — medido no HTML, não afirmado
 * em comentário.
 *
 * A auditoria de 02/09/2026 registrou "o card do produto não responde ao
 * toque, só o `+`", com o gate de navegador contando `<article.shop-card>` e
 * `<article.shop-card.is-soldout>` como controles mortos. O que o gate viu foi
 * a AFORDÂNCIA (o `cursor: pointer` no `<article>`, corrigido em shop.css); o
 * que este teste prende é a outra metade da mesma frase: que o botão de dentro
 * cobre o card inteiro, com nome de verdade, e que o "+" continua sendo o
 * único ponto que não abre o produto.
 *
 * Estratégia de ambiente: a mesma de public-error-boundary.behavior.test.ts —
 * nenhuma biblioteca de DOM está instalada, então o .tsx é transpilado pelo
 * esbuild que o Vite já traz e materializado com react-dom/server, que roda
 * sem DOM. O HTML final é inspecionado como texto.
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
const { ProductCard } = await import("./components/ProductCard.tsx");

const item = {
  id: "prod-1",
  name: "Sanduíche Simples",
  description: "Pão, queijo e presunto.",
  priceCents: 3200,
  priceFromCents: 3200,
  available: true,
  imageUrl: null,
  prepMinutes: 12,
  modifierGroups: [],
} as never;

function render(overrides: Record<string, unknown> = {}) {
  return renderToStaticMarkup(
    createElement(
      ProductCard as never,
      {
        item,
        currency: "BRL",
        locale: "pt-BR",
        quantityInOrder: 0,
        disabled: false,
        onOpen: () => {},
        onQuickAdd: () => true,
        ...overrides,
      } as never,
    ),
  );
}

/** O trecho entre a abertura da tag do botão e o fecho dele. */
function hitRegion(html: string) {
  const open = html.indexOf('<button type="button" class="shop-card__hit"');
  assert.ok(open >= 0, `o card nao tem botao .shop-card__hit:\n${html}`);
  const end = html.indexOf("</button>", open);
  return html.slice(open, end);
}

test("o corpo inteiro do card mora DENTRO do botao, e nao ao lado dele", () => {
  const html = render();
  const hit = hitRegion(html);
  // Nome, descrição, preço e a foto (ou o que a substitui) são o card inteiro.
  // Se qualquer um deles saísse do botão, aquela faixa do card ficaria muda ao
  // toque — que é exatamente o defeito que a auditoria descreveu.
  for (const inside of [
    "shop-card__name",
    "shop-card__desc",
    "shop-card__price",
    "shop-card__media",
    "shop-card__thumb",
  ]) {
    assert.ok(
      hit.includes(inside),
      `.${inside} esta FORA do botao do card — aquela faixa nao responde ao toque`,
    );
  }
  // O card é um <article> rotulado pelo nome do prato: quem navega por
  // referências ouve o prato, não "botão, Sanduíche Simples Pão queijo…".
  const articleAttributes = html.match(/^<article\b([^>]*)>/)?.[1];
  assert.ok(articleAttributes, "o card precisa ser um article");
  const articleClasses = articleAttributes.match(/\sclass="([^"]+)"/)?.[1];
  assert.ok(articleClasses?.split(/\s+/).includes("shop-card"));
  assert.equal(
    articleAttributes.match(/\sdata-product-id="([^"]+)"/)?.[1],
    "prod-1",
    "a identidade do produto precisa sobreviver a remontagem para restaurar o foco",
  );
  const titleId = articleAttributes.match(/\saria-labelledby="([^"]+)"/)?.[1];
  assert.ok(titleId, "o article precisa apontar para o nome do prato");
  const nameAttributes = [...hit.matchAll(/<span\b([^>]*)>/g)].find(
    (match) => match[1].match(/\sclass="([^"]+)"/)?.[1]
      .split(/\s+/).includes("shop-card__name"),
  )?.[1];
  assert.ok(nameAttributes, "o nome do prato precisa estar dentro do botao");
  assert.equal(nameAttributes.match(/\sid="([^"]+)"/)?.[1], titleId);
  assert.equal(
    [...html.matchAll(/\sid="([^"]+)"/g)].filter((match) => match[1] === titleId).length,
    1,
    "aria-labelledby precisa referenciar um unico nome neste card",
  );
});

test('o "+" e um botao IRMAO, com nome proprio, e a unica saida que nao abre o produto', () => {
  const html = render();
  const hit = hitRegion(html);
  assert.ok(
    !hit.includes("shop-card__add"),
    'o "+" dentro do hit seria um botao dentro de outro botao',
  );
  assert.match(
    html,
    /<button type="button" class="shop-card__add" aria-label="[^"]*Sandu/,
    'o "+" precisa de nome acessivel proprio: "adicionar" sozinho nao diz o que',
  );
});

test("esgotado: o botao do card fica desabilitado e o + nem existe", () => {
  const html = render({ item: { ...(item as object), available: false } });
  assert.match(html, /class="shop-card is-soldout"/);
  assert.match(html, /<button type="button" class="shop-card__hit" disabled/);
  assert.ok(
    !html.includes("shop-card__add"),
    'esgotado nao pode oferecer o "+": adicionar o que nao existe e a promessa que o gate cassa',
  );
});

test("o mesmo produto em destaques e categoria tem rotulos independentes", () => {
  const props = {
    item,
    currency: "BRL",
    locale: "pt-BR",
    quantityInOrder: 0,
    disabled: false,
    onOpen() {},
    onQuickAdd: () => true,
  };
  const html = renderToStaticMarkup(
    createElement(
      "div",
      {},
      createElement(ProductCard, props),
      createElement(ProductCard, props),
    ),
  );
  const labels = [...html.matchAll(/aria-labelledby="([^"]+)"/g)].map(
    (match) => match[1],
  );
  assert.equal(labels.length, 2);
  assert.equal(new Set(labels).size, 2);
  for (const label of labels)
    assert.equal(html.split(`id="${label}"`).length - 1, 1);
});

test("favoritar nao aninha botoes e nao remove o caminho para adicionar", () => {
  const html = render({ saved: true, onToggleSaved() {} });
  assert.ok(!hitRegion(html).includes("shop-card__save"));
  assert.match(html, /class="shop-card__save" aria-pressed="true"/);
  assert.ok(html.includes("shop-card__add"));
});

test("preco de antes riscado, Economize e Mais pedido moram DENTRO do alvo, e a frase sai da descricao", () => {
  const html = render({ item: { ...(item as object), priceCents: 6990, priceFromCents: 6990, popular: true, description: "Duas pizzas. De R$ 89,90 por R$ 69,90!" } });
  const hit = hitRegion(html);
  assert.match(hit, /<s class="shop-card__was">[^<]*<span class="shop-sr">Antes <\/span>R\$\s89,90<\/s>/);
  assert.match(hit, /class="shop-card__economy">Economize R\$\s20,00</);
  assert.match(hit, /22% OFF/);
  assert.match(hit, /Mais pedido/);
  assert.match(hit, /class="shop-card__desc">Duas pizzas\.</);
  assert.doesNotMatch(html, /De R\$ 89,90/);
});

test("o selo NOVO obedece a tela: com metade do cardapio nova ele cala", () => {
  const fresh = { ...(item as object), isNew: true };
  assert.match(render({ item: fresh }), />Novo</);
  assert.doesNotMatch(render({ item: fresh, showNew: false }), />Novo</);
});
