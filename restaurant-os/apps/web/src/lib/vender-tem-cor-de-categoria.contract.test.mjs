import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * A VENDER TEM COR DE CATEGORIA (17/09/2026).
 *
 * O dono olhou as telas em producao e disse que so Mesas "parece nova". A
 * auditoria confirmou: Mesas tem cor SEMANTICA por estado que se propaga
 * (borda, selo, botao); a Vender tinha todo ladrilho no mesmo cinza, a
 * categoria como texto apagado em caixa alta e o chip selecionado virando a
 * MESMA pilula preta para qualquer categoria. Nao existia um token de
 * categoria sequer.
 *
 * A REGRA DO DESIGN APROVADO ("Cor que Significa"): borda ESQUERDA e ESTADO;
 * borda de CIMA e CATEGORIA. Uma venda de balcao nao tem estado por item — o
 * que ela tem e categoria, e ela mora no trilho de cima, num trilho DIFERENTE
 * do de estado de proposito, para que a cor de Bebidas nunca seja lida como
 * "ok" nem a de Sobremesas como "alerta".
 *
 * Este contrato prova quatro coisas, e cada uma reprova sozinha:
 *   1. os seis tokens existem nos DOIS temas (o escuro nao pode cair no claro
 *      por omissao: o tom claro sobre superficie escura some);
 *   2. a folha poe `--sell-cat` no trilho de CIMA e NUNCA na borda esquerda;
 *   3. a tela emite `data-cat` pela ORDEM do cardapio, nunca pelo nome;
 *   4. o contraste e MEDIDO pela aritmetica da WCAG, nao estimado: o rotulo
 *      de 10 px em tinta, o selo com texto invertido e o chip selecionado, nos
 *      dois temas, sobre cada superficie em que aparecem.
 */

const lib = dirname(fileURLToPath(import.meta.url));
const semComentarios = (texto) =>
  texto
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//"))
    .join("\n");

const tokens = readFileSync(
  join(lib, "..", "design-system", "v2", "tokens.css"),
  "utf8",
);
const folha = semComentarios(
  readFileSync(join(lib, "..", "components", "sell", "sell.css"), "utf8"),
);
const tela = semComentarios(
  readFileSync(join(lib, "..", "components", "sell", "SellCenter.tsx"), "utf8"),
);

// O bloco escuro comeca no seletor de tema; tudo antes e o claro.
const inicioEscuro = tokens.indexOf('[data-theme="dark"]');
assert.ok(inicioEscuro > 0, "tokens.css perdeu o bloco do tema escuro");
const temas = {
  claro: semComentarios(tokens.slice(0, inicioEscuro)),
  escuro: semComentarios(tokens.slice(inicioEscuro)),
};
const TONS = [1, 2, 3, 4, 5, 6];

/* --- a mesma matematica da WCAG, reimplementada aqui de proposito --- */

function canal(valor) {
  const n = valor / 255;
  return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
}

function luminancia([r, g, b]) {
  return 0.2126 * canal(r) + 0.7152 * canal(g) + 0.0722 * canal(b);
}

function contraste(a, b) {
  const la = luminancia(a);
  const lb = luminancia(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** `color-mix(in srgb, a p%, b)`: interpolacao linear dos canais sRGB. */
function mistura(a, b, proporcao) {
  return a.map((valor, i) => valor * proporcao + b[i] * (1 - proporcao));
}

/**
 * Le `--nome: valor;` de um bloco e resolve ate chegar numa cor: `var(--x)`
 * segue a referencia; `rgba(r, g, b, a)` e composto sobre `fundo`, porque e
 * assim que o navegador pinta um veu translucido.
 */
function cor(bloco, nome, fundo = [255, 255, 255]) {
  const bruto = new RegExp(`--${nome}:\\s*([^;]+);`).exec(bloco)?.[1]?.trim();
  assert.ok(bruto, `--${nome} nao existe neste bloco de tokens.css`);
  const ref = /^var\(--([a-z0-9-]+)\)$/.exec(bruto);
  if (ref) return cor(bloco, ref[1], fundo);
  const hex = /^#([0-9a-f]{6})$/i.exec(bruto);
  if (hex) {
    return [0, 2, 4].map((i) => Number.parseInt(hex[1].slice(i, i + 2), 16));
  }
  const rgba = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/.exec(bruto);
  assert.ok(rgba, `--${nome} tem um valor que este contrato nao sabe ler: ${bruto}`);
  const alfa = Number(rgba[4]);
  return mistura([rgba[1], rgba[2], rgba[3]].map(Number), fundo, alfa);
}

test("os seis tons de categoria existem nos dois temas, e so eles", () => {
  for (const [tema, bloco] of Object.entries(temas)) {
    for (const n of TONS) {
      assert.match(
        bloco,
        new RegExp(`--ros-cat-${n}:\\s*#[0-9a-f]{6};`, "i"),
        `--ros-cat-${n} falta no tema ${tema}: a categoria ficaria sem cor (ou com a cor do outro tema) nesse tema`,
      );
    }
    // Um setimo tom aqui e um tom que a tela nunca emite: SellCenter roda
    // `index % 6 + 1` e a folha so resolve de 1 a 6.
    assert.doesNotMatch(bloco, /--ros-cat-[07-9]\b/, `tom fora de 1..6 no tema ${tema}`);
    assert.doesNotMatch(bloco, /--ros-cat-\d-(ink|soft)\b/, [
      "a tinta e o fundo suave sao calculados com color-mix na folha;",
      "um token a mais aqui e um token que ninguem consome",
    ].join(" "));
  }
});

test("a folha poe a categoria no trilho de CIMA, nunca na borda esquerda", () => {
  assert.match(
    folha,
    /\.sell-product\[data-cat\] \{[^}]*border-block-start: 3px solid var\(--sell-cat\);/,
    "o trilho de categoria e a borda de cima do ladrilho",
  );
  // "Na sacola" e estado: a marca pode pintar as bordas, mas a de cima
  // continua dizendo a categoria por cima do estado.
  assert.match(
    folha,
    /\.sell-product\[data-cat\]\.in-cart \{[^}]*border-block-start-color: var\(--sell-cat\);/,
    "o item na sacola perdia o trilho de categoria quando a marca pintava as quatro bordas",
  );
  for (const propriedade of ["border-inline-start", "border-left"]) {
    assert.doesNotMatch(
      folha,
      new RegExp(`${propriedade}[a-z-]*:[^;]*--sell-cat`),
      `\`${propriedade}\` com o tom de categoria: borda esquerda e ESTADO em todo o V2 (Mesas, Entregas); categoria nela viraria "ok"/"alerta"`,
    );
  }
  for (const n of TONS) {
    assert.match(
      folha,
      new RegExp(`\\[data-cat="${n}"\\] \\{ --sell-cat: var\\(--ros-cat-${n}\\); \\}`),
      `data-cat="${n}" nao resolve para --ros-cat-${n}: a tela emitiria um numero que a folha ignora`,
    );
  }
  assert.match(
    folha,
    /--sell-cat-ink: color-mix\(in srgb, var\(--sell-cat\) 80%, var\(--ros-text\)\);/,
    "a tinta e 80% de tom + 20% de texto — e ela que sustenta AA sobre o fundo de 'na sacola'",
  );
  // Zero hex cru: e assim que os dois temas vem de graca.
  assert.doesNotMatch(folha, /#[0-9a-f]{3,8}\b/i, "hex cru em sell.css: a cor nao flipa com o tema");
  // Cada seletor com `data-cat` na folha precisa de quem o emita na tela.
  for (const seletor of [
    ".sell-categories button[data-cat]",
    ".sell-group[data-cat]",
    ".sell-product[data-cat]",
  ]) {
    assert.ok(folha.includes(seletor), `a folha perdeu ${seletor}`);
  }
  assert.ok(folha.includes(".sell-cart-cat"), "a linha da sacola perdeu o rotulo de categoria");
});

test("a tela emite data-cat pela ordem do cardapio, no chip, no grupo, no ladrilho e na sacola", () => {
  assert.match(tela, /const CATEGORY_TONES = 6;/);
  assert.match(
    tela,
    /tones\.set\(chip\.id as string, \(index % CATEGORY_TONES\) \+ 1\);/,
    "o tom sai da POSICAO na ordem do cardapio, nunca do nome da categoria",
  );
  assert.doesNotMatch(
    tela,
    /name\.toLowerCase\(\)[^\n]*(cat|tone)|(cat|tone)[^\n]*name\.toLowerCase\(\)/,
    "tom por nome de categoria: 'Bebidas' e 'bebidas' virariam cores diferentes",
  );
  const emissoes = tela.match(/data-cat=\{/g) ?? [];
  assert.equal(
    emissoes.length,
    4,
    "sao quatro pontos de emissao: chip, grupo, ladrilho e linha da sacola — a mesma categoria com o mesmo tom em todo o balcao",
  );
  assert.match(tela, /<li key=\{line\.id\} data-cat=\{toneOfProduct\(line\.productId\)\}>/);
  assert.match(tela, /data-cat=\{group\.tone\}/);
  // O cabecalho de grupo e o de Mesas: marca, rotulo, divisor, contagem.
  assert.match(
    tela,
    /<h3 className="sell-group-head">\s*<span className="sell-swatch" aria-hidden="true" \/>\s*<span>\{group\.name\}<\/span>\s*<i aria-hidden="true" \/>\s*<b>\{group\.products\.length\}<\/b>/,
  );
  // A contagem e verdadeira porque a consulta e uma so, sem pagina.
  assert.match(tela, /api\.products\(token as string, \{ isActive: true \}\)/);
  assert.doesNotMatch(tela, /api\.products\([^)]*(page|limit|cursor)/, [
    "a consulta de produtos passou a ser paginada: a contagem do cabecalho",
    "deixou de ser o conjunto verdadeiro e precisa sair",
  ].join(" "));
});

test("o contraste da cor de categoria e medido nos dois temas, em cada superficie", () => {
  for (const [tema, bloco] of Object.entries(temas)) {
    const elevada = cor(bloco, "ros-surface-raised");
    const superficie = cor(bloco, "ros-surface");
    const tela = cor(bloco, "ros-canvas");
    const texto = cor(bloco, "ros-text");
    const invertido = cor(bloco, "ros-text-inverse");
    // "Na sacola": o ladrilho troca o fundo pela marca suave (sell.css).
    const naSacola = cor(bloco, "ros-brand-soft", elevada);
    for (const n of TONS) {
      const tom = cor(bloco, `ros-cat-${n}`);
      const tinta = mistura(tom, texto, 0.8);
      const chip = mistura(tom, superficie, 0.16);
      const medidas = {
        "rotulo em tinta sobre a superficie elevada": contraste(tinta, elevada),
        "rotulo em tinta sobre 'na sacola'": contraste(tinta, naSacola),
        "cabecalho de grupo em tinta sobre a tela": contraste(tinta, tela),
        "chip selecionado: tinta sobre o veu de 16%": contraste(tinta, chip),
        "selo de quantidade: texto invertido sobre o tom": contraste(invertido, tom),
      };
      for (const [onde, razao] of Object.entries(medidas)) {
        // 4,5:1 e o AA de texto pequeno: o rotulo tem 10 px e o chip 13 px.
        assert.ok(
          razao >= 4.5,
          `${tema}, --ros-cat-${n}, ${onde}: ${razao.toFixed(2)}:1, abaixo de 4,5:1`,
        );
      }
      // O trilho e o quadradinho nao sao texto: 3:1 (WCAG 1.4.11) sobre a
      // superficie elevada basta, e o tom puro tem de cumprir sozinho.
      const trilho = contraste(tom, elevada);
      assert.ok(
        trilho >= 3,
        `${tema}, --ros-cat-${n}: trilho de cima a ${trilho.toFixed(2)}:1 sobre a superficie elevada`,
      );
    }
  }
});

test("o painel de recebimento le em AA nos dois temas e tem foco visivel", () => {
  for (const [tema, bloco] of Object.entries(temas)) {
    const superficie = cor(bloco, "ros-surface");
    const medidas = {
      "titulo do painel (texto suave)": contraste(cor(bloco, "ros-text-soft", superficie), superficie),
      "saldo a receber (marca)": contraste(cor(bloco, "ros-brand"), superficie),
      "'Recebida' (verde forte)": contraste(cor(bloco, "ros-success-strong"), superficie),
      "botao primario: texto sobre a marca": contraste(cor(bloco, "ros-on-brand"), cor(bloco, "ros-brand-action")),
    };
    for (const [onde, razao] of Object.entries(medidas)) {
      assert.ok(razao >= 4.5, `${tema}, ${onde}: ${razao.toFixed(2)}:1, abaixo de 4,5:1`);
    }
  }
  assert.match(
    folha,
    /\.sell-receive :where\(button, input\):focus-visible \{[^}]*box-shadow: var\(--ros-focus-ring\);/,
    "o anel de foco do sistema (--ros-focus-color) precisa alcancar os controles do painel de recebimento",
  );
  assert.match(folha, /\.sell-receive-head span\.is-settled \{ color: var\(--ros-success-strong\); \}/);
});

test("o movimento da troca de chip respeita o movimento reduzido nos dois lados", () => {
  assert.match(tela, /prefers-reduced-motion: reduce/, "a tela precisa checar a preferencia antes de abrir a transicao");
  assert.match(tela, /doc\.startViewTransition\(\(\) => flushSync\(update\)\)/);
  assert.match(tela, /withQueueTransition\(groupsRef\.current, \(\) => setCategoryIdState\(next\)\)/);
  const reduzido = folha.slice(folha.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reduzido, /::view-transition-group\(\.sell-queue-tile\),[\s\S]*?animation: none;/);
  assert.match(folha, /\.sell-groups\[data-vt="on"\] \.sell-grid > li \{[^}]*view-transition-name: var\(--sell-vt, none\);/);
  assert.match(tela, /"--sell-vt": `produto-\$\{product\.id\}`/);
  // Duracao e curva sao tokens reais de tokens.css, nao numeros soltos.
  assert.match(folha, /::view-transition-group\(\.sell-queue-tile\) \{[^}]*var\(--ros-duration-base\)[^}]*var\(--ros-ease-spring\)/);
});
