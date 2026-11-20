import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

/**
 * A CASCATA DA LOJA E DECLARADA, NAO SORTEADA PELA ORDEM DE IMPORT.
 *
 * Auditoria de 02/09/2026: 214 conflitos reais entre as folhas da loja — o
 * mesmo seletor, a mesma condicao e a mesma propriedade com valores
 * diferentes em arquivos diferentes, decididos por "quem importa por ultimo"
 * e por 62 seletores `.shop .shop-*` que so existem para escalar
 * especificidade. Quem edita `shop-checkout.css` nao ve efeito, conclui que
 * "o CSS nao funciona" e abre uma quarta geracao por cima.
 *
 * A resposta e `@layer`: a ordem entre as folhas passa a ser UMA frase no
 * topo de `shop-tokens.css`, e cada folha inteira mora na sua camada. Camada
 * posterior vence camada anterior independente de especificidade — e por isso
 * a escalada `.shop .shop-*` deixa de ter efeito entre arquivos.
 *
 * Este teste guarda tres coisas, cada uma com uma historia:
 *
 *   1. CAMADAS — cada folha esta inteira dentro da camada que este mapa
 *      declara, e a ordem e declarada UMA vez, antes de qualquer regra.
 *      Uma folha nova sem camada seria "fora de camada", e regra fora de
 *      camada vence TODAS as camadas: o defeito voltaria pela porta da frente.
 *   2. ESCALA — nenhum `font-size` literal fora de `shop-tokens.css`. A escala
 *      renderizada media 31/19/16,5/15,5/14/14/14px (seis de sete niveis
 *      entre 14 e 19) porque 198 declaracoes escolhiam o proprio numero.
 *   3. `!important` — o orcamento por folha esta congelado. O piso de 14px
 *      com `!important` em p/li/label era ao mesmo tempo piso E teto, e matava
 *      qualquer tamanho declarado nesses elementos; dentro de camadas ele nao
 *      e necessario, e um `!important` novo inverte a ordem das camadas.
 */

const SRC = fileURLToPath(new URL("./src/", import.meta.url));

const LAYER_ORDER = [
  "reset",
  "tokens",
  "base",
  "primitives",
  "components",
  "screens",
  "a11y",
];

/**
 * A camada de cada folha. `shop-paridade` e `shop-rodada2` sao telas (a onda
 * que copia o mockup e a rodada 2), e por isso ficam ACIMA das folhas de
 * componente; `shop.css` e a geracao v1 e fica abaixo de todas as outras; o
 * invariante de acesso continua com a ultima palavra.
 */
const LAYER_OF = {
  "shop-tokens.css": "tokens",
  "shop.css": "base",
  "shop-v2.css": "components",
  "shop-checkout.css": "components",
  "error-boundary.css": "components",
  "shop-rodada2.css": "screens",
  "shop-paridade.css": "screens",
  "shop-experience.css": "screens",
  "checkout-experience.css": "screens",
  /*
   * LOJA APP v5 (onda 0, 29/09/2026): as tres folhas do app desenhado em
   * docs/mockups/loja-app-v5 — casca (abas, cabecalho, palco), catalogo
   * (home, produto, montador, sacola) e pessoa (pedidos, cupons, conta,
   * login, avaliacao). Registradas VAZIAS antes de qualquer regra, para que a
   * primeira regra escrita ja nasca dentro da camada `screens` em vez de fora
   * de camada — que e o unico lugar de onde uma regra vence tudo.
   */
  "shop-app.css": "screens",
  "shop-catalog.css": "screens",
  // Loja pública 2.0: início (main.tsx), pizza (PizzaStage) e produto por etapas (ProductScreen)
  "shop-home-v6.css": "screens",
  "shop-pizza-v6.css": "screens",
  "shop-product-v6.css": "screens",
  "shop-account.css": "screens",
  "shop-order.css": "screens",
  "shop-checkout-v5.css": "screens",
  "shop-coupons.css": "screens",
  "shop-orders.css": "screens",
  "shop-table.css": "screens",
  "shop-account-address.css": "screens",
  "shop-wallet.css": "screens",
  "shop-bank-confirmation.css": "screens",
  "shop-address-choices.css": "screens",
  "shop-address.css": "screens",
  "shop-loyalty-account.css": "screens",
  "shop-club-visual.css": "screens",
  "shop-payment-card.css": "screens",
  "shop-stories.css": "screens",
  /*
   * REPARO DO GATE (02/10/2026): as tres folhas do #406 entraram sem registro
   * — e o teaser do Clube, fora de qualquer camada, vencia ate a `a11y`. Agora
   * cada uma mora na camada de tela e viaja com o componente que a usa, como
   * a folha do cartao "Nao aplicado" do cupom, nascida no mesmo reparo.
   */
  "shop-approval-motion.css": "screens",
  "shop-order-sent.css": "screens",
  "shop-loyalty-teaser.css": "screens",
  "shop-checkout-privacy.css": "screens",
  "shop-coupon-refusal.css": "screens",
  // O aviso de privacidade 2026-10-02 (X12): um componente, sete folhas.
  "shop-privacy-notice.css": "screens",
  "shop-accessibility.css": "a11y",
};

const sheets = readdirSync(SRC)
  .filter((name) => name.endsWith(".css"))
  .sort();

/** Comentarios viram espaco (mesmo numero de linhas) para o parser nao ler
 *  `font-size` dentro de prosa. */
function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (comment) =>
    comment.replace(/[^\n]/g, " "),
  );
}

function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

test("toda folha da loja tem camada declarada no mapa deste teste", () => {
  for (const sheet of sheets) {
    assert.ok(
      LAYER_OF[sheet],
      `${sheet} nao esta em LAYER_OF: uma folha fora de camada vence TODAS as camadas`,
    );
    assert.ok(
      LAYER_ORDER.includes(LAYER_OF[sheet]),
      `${sheet} aponta para a camada desconhecida "${LAYER_OF[sheet]}"`,
    );
  }
});

test("a ordem das camadas e declarada uma vez, no topo de shop-tokens.css", () => {
  const css = stripComments(readFileSync(join(SRC, "shop-tokens.css"), "utf8"));
  const expected = `@layer ${LAYER_ORDER.join(", ")};`;
  const statement = css.indexOf(expected);
  assert.ok(statement >= 0, `shop-tokens.css precisa abrir com "${expected}"`);
  // Nada de regra ANTES da declaracao: a ordem das camadas e fixada pela
  // primeira mencao, e uma regra antes dela ja seria a cascata antiga.
  assert.equal(
    css.slice(0, statement).trim(),
    "",
    "a declaracao de ordem tem de ser o primeiro statement da folha",
  );
  for (const sheet of sheets) {
    const text = stripComments(readFileSync(join(SRC, sheet), "utf8"));
    const occurrences = text.match(/@layer\s+[a-z0-9, ]+;/g) ?? [];
    assert.deepEqual(
      occurrences,
      sheet === "shop-tokens.css" ? [expected] : [],
      `${sheet}: a ordem das camadas so pode ser declarada em shop-tokens.css`,
    );
  }
});

test("cada folha esta INTEIRA dentro da sua camada", () => {
  for (const sheet of sheets) {
    const layer = LAYER_OF[sheet];
    const css = stripComments(readFileSync(join(SRC, sheet), "utf8"));
    const body = css.replace(/@layer\s+[a-z0-9, ]+;/, "").trim();
    const open = `@layer ${layer} {`;
    assert.ok(
      body.startsWith(open),
      `${sheet}: o primeiro statement tem de ser "${open}"`,
    );
    assert.ok(body.endsWith("}"), `${sheet}: a camada tem de fechar no fim`);
    // O bloco aberto pelo `@layer` so pode fechar na ULTIMA chave do arquivo.
    // Se fechar antes, o que vem depois esta fora de camada — e fora de camada
    // vence tudo.
    let depth = 0;
    for (let index = open.length; index < body.length; index += 1) {
      const char = body[index];
      if (char === "{") depth += 1;
      if (char === "}") {
        if (depth === 0) {
          assert.equal(
            index,
            body.length - 1,
            `${sheet}: a camada "${layer}" fecha na linha ${lineOf(body, index)} e deixa regras fora de camada depois dela`,
          );
        }
        depth -= 1;
      }
    }
    assert.equal(depth, -1, `${sheet}: chaves desbalanceadas`);
    // Uma camada aninhada com outro nome (ex.: `@layer screens` dentro de
    // `components`) criaria uma sub-camada que este mapa nao conhece.
    const nested = body.slice(open.length).match(/@layer\s+[a-z0-9]+\s*\{/g);
    assert.deepEqual(
      nested,
      null,
      `${sheet}: camada aninhada encontrada — cada folha tem exatamente uma`,
    );
  }
});

test("main.tsx importa shop-tokens.css antes de qualquer outra folha", () => {
  const main = readFileSync(join(SRC, "main.tsx"), "utf8");
  const imports = [...main.matchAll(/import\s+"\.\/([^"]+\.css)";/g)].map(
    (match) => match[1],
  );
  assert.equal(
    imports[0],
    "shop-tokens.css",
    "a ordem das camadas e fixada pela primeira mencao: tokens tem de vir primeiro",
  );
  for (const sheet of sheets) {
    const componentOwner = { "shop-club-visual.css": "ClubArtwork", "shop-payment-card.css": "PaymentBrand", "shop-bank-confirmation.css": "BankConfirmation", "shop-wallet.css": "AccountWallet", "shop-account-address.css": "AccountAddressManager", "shop-address-choices.css": "SavedAddressChoices", "shop-loyalty-account.css": "AccountLoyalty", "shop-stories.css": "StoryViewer", "shop-approval-motion.css": "PaymentApproved", "shop-order-sent.css": "OrderSent", "shop-loyalty-teaser.css": "LoyaltyTeaser", "shop-checkout-privacy.css": "PrivacyNotice", "shop-coupon-refusal.css": "CouponRefusalNotice", "shop-privacy-notice.css": "PrivacyNotice", "shop-pizza-v6.css": "PizzaStage" }[sheet];
    if (componentOwner) {
      const source = readFileSync(join(SRC, 'components/' + componentOwner + '.tsx'), 'utf8');
      assert.ok(source.includes('../' + sheet), sheet + ' must be imported by its component');
      assert.equal(imports.includes(sheet), false, sheet + ' belongs to its lazy component');
      continue;
    }
    const lazyOwner = { "shop-address.css": "AddressStep", "shop-checkout-v5.css": "CheckoutScreen", "shop-coupons.css": "CouponsScreen", "shop-orders.css": "OrdersScreen", "shop-table.css": "TableCheckoutScreen", "shop-product-v6.css": "ProductScreen" }[sheet];
    if (lazyOwner) {
      // This screen is loaded on demand. The token layer order is already fixed
      // by main; requiring its CSS in the entry would charge every visitor.
      const checkout = readFileSync(join(SRC, `screens/${lazyOwner}.tsx`), "utf8");
      const lazy = readFileSync(join(SRC, "state/lazy-screens.ts"), "utf8");
      assert.match(checkout, new RegExp(`import ["']\\.\\./${sheet.replaceAll(".", "\\.")}["'];`));
      assert.match(lazy, new RegExp(`export const ${lazyOwner} = recoverableLazy\\([\\s\\S]{0,80}import\\("\\.\\./screens/${lazyOwner}"\\)`));
      assert.equal(imports.includes(sheet), false, `${sheet} belongs to its lazy screen`);
    } else assert.ok(imports.includes(sheet), `${sheet} nao e importada por main.tsx`);
  }
});

/* ── 2. A escala: papel, nunca numero ──────────────────────────────────── */

/**
 * O que uma folha pode escrever em `font-size`: um PAPEL da escala
 * (`--store-text-*`), um GRAFISMO (`--store-glyph-*`, letras que nao sao
 * texto: inicial-fantasma, relogio do ETA) ou `inherit`. Qualquer numero e
 * o defeito voltando — inclusive `0.875rem`, que era o valor "inofensivo"
 * que 52 declaracoes escolhiam sozinhas.
 */
const ALLOWED_FONT_SIZE = /^(?:var\(--store-(?:text|glyph)-[a-z-]+\)|inherit)$/;

test("nenhum font-size literal fora de shop-tokens.css", () => {
  const offenders = [];
  for (const sheet of sheets) {
    const css = stripComments(readFileSync(join(SRC, sheet), "utf8"));
    for (const match of css.matchAll(/font-size\s*:\s*([^;{}]+);/g)) {
      const value = match[1].trim();
      if (sheet === "shop-tokens.css") {
        // Tokens sao `--store-text-*:`; um `font-size:` aqui seria uma regra
        // de componente escondida no arquivo de sistema.
        offenders.push(`${sheet}:${lineOf(css, match.index)} ${value}`);
        continue;
      }
      if (!ALLOWED_FONT_SIZE.test(value)) {
        offenders.push(`${sheet}:${lineOf(css, match.index)} ${value}`);
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `font-size fora da escala (use var(--store-text-*)):\n${offenders.join("\n")}`,
  );
});

/**
 * `!important` DENTRO de camadas inverte a ordem delas (o importante da
 * primeira camada vence o da ultima), entao cada um que sobra e uma excecao
 * nomeada, nao um recurso. Os que ficam sao os de preferencia do aparelho
 * (`prefers-reduced-motion`, `forced-colors`) e a revelacao instantanea do
 * skip link — nenhum deles em tipografia. Um `!important` novo reprova aqui;
 * um a menos e uma melhoria, e o numero desce junto.
 */
const IMPORTANT_BUDGET = {
  "shop-experience.css": 0,
  "checkout-experience.css": 0,
  "shop-tokens.css": 0,
  "shop.css": 3,
  "shop-v2.css": 1,
  "shop-checkout.css": 0,
  "error-boundary.css": 0,
  "shop-rodada2.css": 0,
  "shop-paridade.css": 1,
  // Loja App v5: nascem com zero e ficam com zero — um `!important` novo
  // dentro de `screens` inverteria a ordem das camadas contra `a11y`.
  "shop-app.css": 0,
  "shop-catalog.css": 0,
  "shop-home-v6.css": 0,
  "shop-pizza-v6.css": 0,
  "shop-product-v6.css": 0,
  "shop-account.css": 0,
  "shop-order.css": 0,
  "shop-checkout-v5.css": 0,
  "shop-coupons.css": 0,
  "shop-orders.css": 0,
  "shop-table.css": 0,
  "shop-account-address.css": 0,
  "shop-wallet.css": 0,
  "shop-bank-confirmation.css": 0,
  "shop-address-choices.css": 0,
  "shop-address.css": 0,
  "shop-loyalty-account.css": 0,
  "shop-club-visual.css": 0,
  "shop-payment-card.css": 0,
  "shop-stories.css": 0,
  "shop-approval-motion.css": 0,
  "shop-order-sent.css": 0,
  "shop-loyalty-teaser.css": 0,
  "shop-checkout-privacy.css": 0,
  "shop-coupon-refusal.css": 0,
  "shop-privacy-notice.css": 0,
  "shop-accessibility.css": 5,
};

test("o orcamento de !important por folha esta congelado", () => {
  for (const sheet of sheets) {
    const css = stripComments(readFileSync(join(SRC, sheet), "utf8"));
    const found = (css.match(/!important/g) ?? []).length;
    assert.ok(
      found <= IMPORTANT_BUDGET[sheet],
      `${sheet}: ${found} !important, orcamento ${IMPORTANT_BUDGET[sheet]} — remova em vez de somar`,
    );
    assert.equal(
      found,
      IMPORTANT_BUDGET[sheet],
      `${sheet}: ${found} !important, o orcamento diz ${IMPORTANT_BUDGET[sheet]} — atualize o teste para o numero MENOR`,
    );
    for (const match of css.matchAll(/font-size\s*:[^;{}]*!important/g)) {
      assert.fail(
        `${sheet}:${lineOf(css, match.index)}: tamanho de fonte com !important e piso E teto ao mesmo tempo`,
      );
    }
  }
});

/* ── 3. Os cinco degraus, medidos ──────────────────────────────────────── */

/** Le `--store-text-*` e `--store-glyph-*` do arquivo de tokens. */
function textTokens() {
  const css = stripComments(readFileSync(join(SRC, "shop-tokens.css"), "utf8"));
  const tokens = new Map();
  // `--store-text`, `--store-text-muted` e `--store-text-faint` sao TINTA,
  // nao tamanho — e mudam por tema. Ficam fora da escala.
  const INK = new Set([
    "--store-text",
    "--store-text-muted",
    "--store-text-faint",
  ]);
  for (const match of css.matchAll(
    /(--store-(?:text|glyph)-[a-z-]+)\s*:\s*([^;]+);/g,
  )) {
    if (INK.has(match[1])) continue;
    assert.ok(
      !tokens.has(match[1]),
      `${match[1]} declarado duas vezes: tamanho de texto nao muda por tema`,
    );
    tokens.set(match[1], match[2].trim());
  }
  return tokens;
}

/**
 * Avalia um tamanho em pixels para uma largura de janela: rem, px, vw, somas
 * e `clamp(min, preferido, max)`. E o bastante para a escala inteira — se um
 * token um dia usar outra coisa, o teste falha em vez de fingir que mediu.
 */
function pxAt(expression, tokens, viewportWidth, seen = new Set()) {
  const text = expression.trim();
  const reference = text.match(/^var\((--[a-z-]+)\)$/);
  if (reference) {
    assert.ok(tokens.has(reference[1]), `${reference[1]} nao existe`);
    assert.ok(!seen.has(reference[1]), `${reference[1]} referencia circular`);
    return pxAt(
      tokens.get(reference[1]),
      tokens,
      viewportWidth,
      new Set(seen).add(reference[1]),
    );
  }
  const clamp = text.match(/^clamp\((.+)\)$/);
  if (clamp) {
    const parts = clamp[1].split(",").map((part) => part.trim());
    assert.equal(
      parts.length,
      3,
      `clamp com ${parts.length} argumentos: ${text}`,
    );
    const [min, preferred, max] = parts.map((part) =>
      pxAt(part, tokens, viewportWidth, seen),
    );
    return Math.min(max, Math.max(min, preferred));
  }
  let total = 0;
  let consumed = "";
  for (const term of text.matchAll(/([+-]?)\s*(\d*\.?\d+)(rem|px|vw)/g)) {
    const sign = term[1] === "-" ? -1 : 1;
    const amount = Number.parseFloat(term[2]);
    const unit = { rem: 16, px: 1, vw: viewportWidth / 100 }[term[3]];
    total += sign * amount * unit;
    consumed += term[0];
  }
  assert.equal(
    consumed.replace(/\s/g, ""),
    text.replace(/\s/g, ""),
    `expressao que este teste nao sabe medir: ${text}`,
  );
  return total;
}

// 18/11/2026: a escala passou a ser a do prototipo v6 aprovado (era 32/24/18/16/15).
test("a escala tem cinco degraus e mede 30/20/17/16/14 em 390px", () => {
  const tokens = textTokens();
  const steps = [
    ["--store-text-display", 30],
    ["--store-text-title", 20],
    ["--store-text-item", 17],
    ["--store-text-body", 16],
    ["--store-text-support", 14],
  ];
  let previous = Number.POSITIVE_INFINITY;
  for (const [token, expected] of steps) {
    assert.ok(tokens.has(token), `${token} nao esta em shop-tokens.css`);
    const measured = pxAt(tokens.get(token), tokens, 390);
    assert.ok(
      Math.abs(measured - expected) <= 0.5,
      `${token} mede ${measured.toFixed(1)}px em 390px, esperava ${expected}`,
    );
    assert.ok(
      measured < previous,
      `${token} (${measured}px) nao e menor que o degrau acima (${previous}px)`,
    );
    previous = measured;
  }
});

test("texto respeita piso de 14px; papeis usam escala ou displays exatos do canvas v5", () => {
  const tokens = textTokens();
  const steps = new Set([
    "--store-text-display",
    "--store-text-title",
    "--store-text-item",
    "--store-text-body",
    "--store-text-support",
  ]);
  // Excecoes visuais nomeadas do canvas v5, sem alterar a escala de leitura.
  // Valor exato impede que qualquer papel novo escape pelo nome desta lista.
  const canvasDisplays = new Map([
    // Canvas 1j: section headings measured in the live original on 2026-09-30.
    ["--store-text-checkout-title", "1.0625rem"],
    ["--store-text-loyalty-points", "3.25rem"],
    ["--store-text-order-amount", "3.125rem"],
    ["--store-text-order-eta", "clamp(3rem, 20vw, 4.875rem)"],
    ["--store-text-order-heading", "1.9375rem"],
    ["--store-text-order-header", "1.3125rem"],
    // Card 1c: destaque do desconto e alternativa compacta para moeda/200%.
    ["--store-text-offer", "clamp(5.25rem, 3rem + 12vw, 7.5rem)"],
    ["--store-text-offer-compact", "clamp(2.625rem, 1.5rem + 6vw, 3.75rem)"],
  ]);
  for (const [token, value] of tokens) {
    if (!token.startsWith("--store-text-")) continue;
    for (const width of [320, 390, 1280]) {
      const measured = pxAt(value, tokens, width);
      assert.ok(
        measured >= 14,
        `${token} mede ${measured.toFixed(1)}px em ${width}px — abaixo do piso de 14px`,
      );
    }
    if (steps.has(token)) continue;
    if (canvasDisplays.has(token)) { assert.equal(value, canvasDisplays.get(token), `${token}: display do canvas mudou`); continue; }
    // Papel (hero, section, price, label...) e um NOME para um degrau, nunca
    // um sexto tamanho. A unica excecao e a etiqueta, que E o piso.
    const isStep = /^var\(--store-text-[a-z-]+\)$/.test(value);
    assert.ok(
      isStep || token === "--store-text-label",
      `${token}: "${value}" introduz um tamanho fora dos cinco degraus`,
    );
  }
  assert.equal(
    pxAt(tokens.get("--store-text-label"), tokens, 390),
    14,
    "a etiqueta e o piso: 14px, em caixa alta e com entreletra",
  );
});

/* ── 4. Afordancia: cursor de acao so em quem responde ao toque ────────── */

/**
 * `cursor: pointer` (ou `grab`) e uma PROMESSA de que o toque faz alguma
 * coisa. Quando ela mora num elemento que nao e controle, o cliente toca e
 * nada acontece — e o gate de navegador conta isso como "controle morto"
 * (`scripts/check-menu-browser-quality.mjs`, sonda 1: qualquer elemento com
 * cursor de acao que nao seja nem esteja dentro de um controle).
 *
 * A baseline de 02/09/2026 registrava 2 controles mortos no desktop e 3 no
 * celular, e dois dos tres eram o MESMO defeito: `<article.shop-card>` e
 * `<article.shop-card.is-soldout>`. O card ja tinha o botao que cobre a
 * celula inteira (`.shop-card__hit`); o que sobrava era a promessa duplicada
 * no `<article>` que a envolve — e no esgotado, onde o botao esta `disabled`,
 * a promessa era pura mentira.
 *
 * O precedente da casa e `.shop-pay__card.is-off` (shop-v2.css:1865): a forma
 * de pagamento indisponivel e um `<div>` sem input e RESETA o cursor, com o
 * comentario dizendo por que. Este teste generaliza aquele gesto.
 */
const CONTROL_TAGS = new Set([
  "a",
  "button",
  "input",
  "label",
  "select",
  "summary",
  "textarea",
]);

/**
 * As unicas classes de cursor de acao que um elemento NAO-controle pode
 * carregar, cada uma com o motivo. Entrar aqui e uma decisao, nao um atalho.
 */
const NON_CONTROL_AFFORDANCE = {
  "shop-pay__card":
    "o <div> da forma indisponivel carrega a classe e RESETA o cursor em .is-off (shop-v2.css)",
  "shop-sheet__grab":
    "alca de arrasto: <div> com onPointerDown/Move/Up em Sheet.tsx, aria-hidden porque Escape, o X e o fundo ja fecham",
  "shop-map__grab":
    "a mesma alca no ajuste do pino do mapa de endereco (AddressStep)",
};

/** Ultimo compound do seletor, sem pseudo-classe e sem atributo. */
function affordanceKey(selector) {
  const compound = selector
    .trim()
    .split(/\s*[>+~]\s*|\s+/)
    .pop();
  const bare = compound.replace(/\[[^\]]*\]/g, "").replace(/:[^.:[]*/g, "");
  if (bare.startsWith(".")) {
    return { kind: "class", name: bare.split(".").filter(Boolean).pop() };
  }
  return { kind: "tag", name: bare.toLowerCase() };
}

/** Comentarios de JS/JSX fora: `.shop-order__link` citado em prosa nao e uso. */
function stripCode(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/[^\n]*/g, (_, before) => before);
}

const tsxSources = readdirSync(SRC, { recursive: true })
  .filter((name) => String(name).endsWith(".tsx"))
  .map((name) => stripCode(readFileSync(join(SRC, String(name)), "utf8")));

/**
 * As tags MINUSCULAS em que o TSX aplica esta classe. Nome de componente
 * (`<StoreContact className="shop-btn ...">`) e valor de prop padrao ficam de
 * fora: quem decide a tag ali e o componente, e ele aparece na varredura pelo
 * proprio JSX.
 */
function tagsRendering(className) {
  const tags = new Set();
  for (const source of tsxSources) {
    let index = -1;
    while ((index = source.indexOf(className, index + 1)) >= 0) {
      const before = source[index - 1] ?? "";
      const after = source[index + className.length] ?? "";
      if (/[A-Za-z0-9_-]/.test(before) || /[A-Za-z0-9_-]/.test(after)) continue;
      const open = source.lastIndexOf("<", index);
      if (open < 0) continue;
      const tag = source.slice(open, open + 24).match(/^<\/?([a-z][a-z0-9]*)/);
      if (tag) tags.add(tag[1]);
    }
  }
  return tags;
}

test("cursor de acao so em elemento que o TSX renderiza como controle", () => {
  const offenders = [];
  for (const sheet of sheets) {
    const css = stripComments(readFileSync(join(SRC, sheet), "utf8"));
    for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/cursor:\s*(?:pointer|grab)\s*[;}]/.test(rule[2])) continue;
      // A linha do "{" e a linha do seletor; `rule.index` pode comecar bem
      // antes, logo depois do "}" da regra anterior.
      const at = rule.index + rule[1].length;
      for (const selector of rule[1].split(",")) {
        if (!selector.trim()) continue;
        const key = affordanceKey(selector);
        if (key.kind === "tag") {
          if (!CONTROL_TAGS.has(key.name)) {
            offenders.push(
              `${sheet}:${lineOf(css, at)} ${selector.trim()} — <${key.name}> nao e controle`,
            );
          }
          continue;
        }
        if (NON_CONTROL_AFFORDANCE[key.name]) continue;
        for (const tag of tagsRendering(key.name)) {
          if (CONTROL_TAGS.has(tag)) continue;
          offenders.push(
            `${sheet}:${lineOf(css, at)} ${selector.trim()} — o TSX aplica .${key.name} em <${tag}>`,
          );
        }
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `cursor de acao em quem nao responde ao toque (o gate conta isso como controle morto):\n${offenders.join("\n")}`,
  );
});

/* ── 5. O piso de alvo e piso, nunca teto ──────────────────────────────── */

/**
 * `a11y` e a ULTIMA camada: o que ela declara vence toda folha de componente
 * e de tela, independente de especificidade. Isso e o ponto — e tambem a
 * armadilha. Um piso escrito como `min-block-size: 2.75rem` na ultima camada
 * nao e piso: e PISO E TETO ao mesmo tempo, exatamente como era o
 * `font-size: 0.875rem !important` que esta etapa removeu.
 *
 * Medido em Chromium (02/09/2026, mesma pagina com o CSS de `origin/main` e
 * com o desta etapa), altura minima do controle, ANTES -> DEPOIS das camadas:
 *   barra de envio do checkout ......... 60px -> 44px
 *   "Informe o endereco" (bloqueado) ... 60px -> 44px
 *   barra "Ver sacola" do celular ...... 58px -> 44px
 *   CTA do painel lateral .............. 54px -> 44px
 *   acao da confirmacao ................ 52px -> 44px
 *   textarea do formulario ............. 48px -> 44px
 * Os "bigbtn" do mockup perderam um quarto da altura sem ninguem pedir.
 *
 * A saida e a mesma do `max(1em, ...)` da tipografia: o piso le o PEDIDO do
 * componente. A camada a11y escreve `max(2.75rem, var(--store-target-block,
 * 0px))` e quem quer mais alto declara `--store-target-block`. O piso continua
 * inegociavel; o teto deixa de existir.
 */
test("todo piso de alvo da camada a11y le o pedido do componente", () => {
  const css = stripComments(
    readFileSync(join(SRC, "shop-accessibility.css"), "utf8"),
  );
  const offenders = [];
  for (const match of css.matchAll(/min-(block|inline)-size\s*:\s*([^;]+);/g)) {
    const value = match[2].trim();
    if (!value.includes("2.75rem")) continue;
    const expected = `max(2.75rem, var(--store-target-${match[1]}, 0px))`;
    if (value !== expected) {
      offenders.push(
        `${lineOf(css, match.index)}: "${value}" (esperado ${expected})`,
      );
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `piso de alvo escrito como valor fixo na ULTIMA camada e teto disfarcado:\n${offenders.join("\n")}`,
  );
});

/**
 * PEDIDOS ARQUIVADOS: alvos maiores que o piso que a cascata por ordem de
 * import JA engolia antes das camadas — ninguem nunca os viu na tela. Eles
 * ficam como estao de proposito: dar-lhes `--store-target-block` agora seria
 * ESTREAR um tamanho, e nao restaurar um. Cada um traz o que o navegador
 * media com o CSS de `origin/main` em 02/09/2026.
 */
const ARCHIVED_TARGET_REQUESTS = {
  ".shop-btn--primary":
    "44px na main (o `.shop button` do invariante ja vencia)",
  ".shop-card__hit": "44px na main; a altura real vem da foto de 104px",
  ".shop-field textarea":
    "44px na main; quem decidia era o pedido de 3rem da paridade",
};

test("pedido de alvo maior que o piso viaja em --store-target-block", () => {
  const offenders = [];
  for (const sheet of sheets) {
    if (sheet === "shop-accessibility.css") continue;
    const css = stripComments(readFileSync(join(SRC, sheet), "utf8"));
    for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const ask = rule[2].match(/min-(?:height|block-size)\s*:\s*([\d.]+)rem/);
      if (!ask || Number.parseFloat(ask[1]) <= 2.75) continue;
      if (/--store-target-block/.test(rule[2])) continue;
      const at = rule.index + rule[1].length;
      for (const selector of rule[1].split(",")) {
        const trimmed = selector.trim();
        if (!trimmed) continue;
        if (ARCHIVED_TARGET_REQUESTS[trimmed]) continue;
        const key = affordanceKey(trimmed);
        const tags =
          key.kind === "tag" ? new Set([key.name]) : tagsRendering(key.name);
        // So os alvos que a camada a11y realmente pisa: botao e campo. `<a>`,
        // `<label>` e `<div>` nao tem piso la e continuam mandando sozinhos.
        const floored = ["button", "input", "textarea", "select"].some((tag) =>
          tags.has(tag),
        );
        if (!floored) continue;
        offenders.push(
          `${sheet}:${lineOf(css, at)} ${trimmed} pede ${ask[1]}rem com min-height — a camada a11y engole`,
        );
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `alvo pedido de um jeito que a ultima camada anula:\n${offenders.join("\n")}`,
  );
});

/* ── 4. O artefato: a ordem das camadas sobrevive ao bundle ─────────────── */

/**
 * A ORDEM DECLARADA NA FONTE NAO BASTA (02/10/2026). Os testes acima provam
 * que `shop-tokens.css` abre com a declaracao e que `main.tsx` a importa antes
 * das outras FOLHAS — e o defeito passou assim mesmo: o Vite emite o CSS na
 * ordem do grafo de imports, `main.tsx` importava o App primeiro, e o App
 * importa estaticamente o banner do Clube, cuja folha ganhou `@layer screens`
 * no reparo do gate. O primeiro `@layer` do bundle virou `screens`, a camada de
 * telas foi parar na ULTIMA prioridade e a barra da sacola caiu por cima das
 * abas (o percurso de cupom com conta flagrou, tocando em "Cupons").
 *
 * Por isso a prova aqui e no ARTEFATO: a ordem efetiva e a da PRIMEIRA
 * mencao de cada camada na folha de entrada (o minificador reescreve a frase
 * unica em `@layer reset;@layer tokens{...` — vale a ordem das primeiras
 * mencoes), e ela tem de ser exatamente a declarada em `shop-tokens.css`.
 */
test("o CSS construido declara a ordem das camadas antes de qualquer camada", (context) => {
  const DIST_ASSETS = fileURLToPath(new URL("./dist/assets/", import.meta.url));
  let built;
  try {
    built = readdirSync(DIST_ASSETS).filter((name) => name.endsWith(".css"));
  } catch {
    if (process.env.MENU_ARTIFACT_REQUIRED === "1") {
      assert.fail("dist ausente depois da fase build-storefront");
    }
    context.skip("dist ausente; o gate de build mede o artefato gerado");
    return;
  }
  const entry = built.filter((name) => /^index-[\w-]+\.css$/.test(name));
  assert.equal(entry.length, 1, `esperava UMA folha de entrada, achou ${JSON.stringify(entry)}`);
  const css = readFileSync(join(DIST_ASSETS, entry[0]), "utf8");
  const firstMentions = [];
  for (const match of css.matchAll(/@layer\s+([a-z0-9-]+(?:\s*,\s*[a-z0-9-]+)*)\s*[;{]/g)) {
    for (const name of match[1].split(",").map((part) => part.trim())) {
      if (!firstMentions.includes(name)) firstMentions.push(name);
    }
  }
  assert.deepEqual(
    firstMentions,
    LAYER_ORDER,
    `a ordem efetiva das camadas no bundle de entrada e ${firstMentions.join(" < ")} — ` +
      "quem aparece antes da declaracao rebaixa a propria camada",
  );
});

/*
 * TODA REGRA `:hover` DENTRO DE `@media (hover: hover) and (pointer: fine)`.
 * Regra 5 do dono (docs/mockups/loja-publica-2/IMPLEMENTACAO.md): no iPhone o
 * 1o toque aplica o `:hover` solto e so o 2o clica — o cartao que "so abre com
 * 2 toques". Guarda as folhas da loja 2.0 que tinham `:hover` solto.
 */
test("nenhum :hover solto nas folhas da loja 2.0", () => {
  const loose = [];
  for (const file of ["shop-v2.css", "shop-paridade.css", "shop-coupon-refusal.css"]) {
    const css = readFileSync(join(SRC, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const stack = [];
    let start = 0;
    for (let index = 0; index < css.length; index += 1) {
      const char = css[index];
      if (char === "{") {
        stack.push(css.slice(start, index).trim());
        start = index + 1;
      } else if (char === "}") {
        const prelude = stack.pop() ?? "";
        const guarded = stack.some((open) => open.startsWith("@media") && open.includes("(hover: hover) and (pointer: fine)"));
        if (!prelude.startsWith("@") && prelude.includes(":hover") && !guarded) loose.push(`${file}: ${prelude}`);
        start = index + 1;
      } else if (char === ";") start = index + 1;
    }
  }
  assert.deepEqual(loose, [], "regra :hover fora de @media (hover: hover) and (pointer: fine)");
});
