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
  const rgba = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/.exec(
    bruto,
  );
  assert.ok(
    rgba,
    `--${nome} tem um valor que este contrato nao sabe ler: ${bruto}`,
  );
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
    assert.doesNotMatch(
      bloco,
      /--ros-cat-[07-9]\b/,
      `tom fora de 1..6 no tema ${tema}`,
    );
    assert.doesNotMatch(
      bloco,
      /--ros-cat-\d-(ink|soft)\b/,
      [
        "a tinta e o fundo suave sao calculados com color-mix na folha;",
        "um token a mais aqui e um token que ninguem consome",
      ].join(" "),
    );
  }
});

test("a folha poe a categoria no trilho de CIMA, nunca na borda esquerda", () => {
  // 12/10/2026: o trilho virou filete de 1px. Com 3px sobre lados de 1px e o
  // raio do ladrilho, a borda grossa curvava num "sorriso" nos cantos.
  assert.match(
    folha,
    /\.sell-product\[data-cat\] \{[^}]*border-block-start: 1px solid var\(--sell-cat\);/,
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
      new RegExp(
        `\\[data-cat="${n}"\\] \\{\\s*--sell-cat: var\\(--ros-cat-${n}\\);\\s*\\}`,
      ),
      `data-cat="${n}" nao resolve para --ros-cat-${n}: a tela emitiria um numero que a folha ignora`,
    );
  }
  assert.match(
    folha,
    /--sell-cat-ink: color-mix\(in srgb, var\(--sell-cat\) 80%, var\(--ros-text\)\);/,
    "a tinta e 80% de tom + 20% de texto — e ela que sustenta AA sobre o fundo de 'na sacola'",
  );
  // Zero hex cru: e assim que os dois temas vem de graca.
  assert.doesNotMatch(
    folha,
    /#[0-9a-f]{3,8}\b/i,
    "hex cru em sell.css: a cor nao flipa com o tema",
  );
  // Cada seletor com `data-cat` na folha precisa de quem o emita na tela.
  for (const seletor of [
    ".sell-categories button[data-cat]",
    ".sell-group[data-cat]",
    ".sell-product[data-cat]",
  ]) {
    assert.ok(folha.includes(seletor), `a folha perdeu ${seletor}`);
  }
  assert.ok(
    folha.includes(".sell-cart-cat"),
    "a linha da sacola perdeu o rotulo de categoria",
  );
});

test("a tela emite data-cat pela ordem do cardapio, no chip, no grupo, no ladrilho e na sacola", () => {
  assert.match(tela, /const CATEGORY_TONES = 6;/);
  assert.match(
    tela,
    /tones\.set\(category\.id, \(index % CATEGORY_TONES\) \+ 1\);/,
    "o tom sai da POSICAO na ordem do cardapio, nunca do nome da categoria",
  );
  // A posicao e na lista COMPLETA de categorias, ordenada pelo mesmo
  // comparador dos chips. Derivar dos chips visiveis (so categorias com
  // produto vendavel agora) faria uma categoria esgotada no meio do turno
  // recolorir todas as seguintes — sell-center.behavior.test.mjs prova o
  // sintoma; aqui se prova a fonte.
  assert.match(
    tela,
    /\[\.\.\.\(categoriesQuery\.data \?\? \[\]\)\]\s*\.sort\(compareCategories\)\s*\.forEach\(\(category: Category, index\) => \{\s*tones\.set\(category\.id/,
    "o tom deixou de sair da lista completa de categorias ordenada por compareCategories",
  );
  assert.doesNotMatch(
    tela,
    /categoryChips[\s\S]{0,200}tones\.set|tones\.set\(chip\./,
    "o tom voltou a sair dos chips visiveis: esgotar uma categoria recoloriria as seguintes",
  );
  assert.match(
    tela,
    /const compareCategories = \(a: Category, b: Category\) =>\s*a\.sortOrder - b\.sortOrder \|\| a\.name\.localeCompare\(b\.name\);/,
    "chips e tons precisam do MESMO comparador: sortOrder, depois nome",
  );
  assert.equal(
    (tela.match(/\.sort\(compareCategories\)/g) ?? []).length,
    2,
    "chips e tons ordenam com compareCategories — um comparador so",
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
  // A linha leva o tom E o nome de transicao (a saida da sacola, abaixo).
  assert.match(
    tela,
    /<li\s+key=\{line\.id\}\s+data-cat=\{toneOfProduct\(line\.productId\)\}\s+style=\{\s*\{\s*"--sell-vt": `sacola-\$\{transitionIdent\(line\.id\)\}`,?\s*\} as CSSProperties\s*\}\s*>/,
  );
  assert.match(tela, /data-cat=\{group\.tone\}/);
  // O cabecalho de grupo e o de Mesas: marca, rotulo, divisor, contagem (e
  // leva o nome de transicao do grupo, provado mais abaixo).
  assert.match(
    tela,
    /<h3\s+className="sell-group-head"\s+style=\{[\s\S]*?\}\s*>\s*<span className="sell-swatch" aria-hidden="true" \/>\s*<span>\{group\.name\}<\/span>\s*<i aria-hidden="true" \/>\s*<b>\{group\.products\.length\}<\/b>/,
  );
  // A contagem e verdadeira porque a consulta e uma so, sem pagina.
  assert.match(tela, /api\.products\(token as string, \{ isActive: true \}\)/);
  assert.doesNotMatch(
    tela,
    /api\.products\([^)]*(page|limit|cursor)/,
    [
      "a consulta de produtos passou a ser paginada: a contagem do cabecalho",
      "deixou de ser o conjunto verdadeiro e precisa sair",
    ].join(" "),
  );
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
      // O veu de 16% do chip e translucido e compoe sobre o que ha ATRAS da
      // fileira de chips: o canvas do app (design-100.css pinta o body com
      // --ros-canvas; .sell-page e .sell-catalog nao tem fundo proprio). A
      // superficie entra como segunda base porque o mesmo chip pode vir a
      // morar num cartao — as duas contas tem de fechar.
      const chipNaTela = mistura(tom, tela, 0.16);
      const chipNaSuperficie = mistura(tom, superficie, 0.16);
      const medidas = {
        "rotulo em tinta sobre a superficie elevada": contraste(tinta, elevada),
        "rotulo em tinta sobre 'na sacola'": contraste(tinta, naSacola),
        "cabecalho de grupo em tinta sobre a tela": contraste(tinta, tela),
        "chip selecionado: tinta sobre o veu de 16% na tela (canvas)":
          contraste(tinta, chipNaTela),
        "chip selecionado: tinta sobre o veu de 16% na superficie": contraste(
          tinta,
          chipNaSuperficie,
        ),
        "selo de quantidade: texto invertido sobre o tom": contraste(
          invertido,
          tom,
        ),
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
      "titulo do painel (texto suave)": contraste(
        cor(bloco, "ros-text-soft", superficie),
        superficie,
      ),
      "saldo a receber (marca)": contraste(cor(bloco, "ros-brand"), superficie),
      "'Recebida' (verde forte)": contraste(
        cor(bloco, "ros-success-strong"),
        superficie,
      ),
      "botao primario: texto sobre a marca": contraste(
        cor(bloco, "ros-on-brand"),
        cor(bloco, "ros-brand-action"),
      ),
    };
    for (const [onde, razao] of Object.entries(medidas)) {
      assert.ok(
        razao >= 4.5,
        `${tema}, ${onde}: ${razao.toFixed(2)}:1, abaixo de 4,5:1`,
      );
    }
  }
  assert.match(
    folha,
    /\.sell-receive :where\(button, input, select, textarea\):focus-visible \{[^}]*box-shadow: var\(--ros-focus-ring\);/,
    "o anel de foco do sistema (--ros-focus-color) precisa alcancar TODOS os controles do painel de recebimento: botao, campo, seletor de metodo e observacao",
  );
  assert.match(
    folha,
    /\.sell-receive-head span\.is-settled \{\s*color: var\(--ros-success-strong\);\s*\}/,
  );
});

test("o movimento da troca de chip respeita o movimento reduzido nos dois lados", () => {
  assert.match(
    tela,
    /prefers-reduced-motion: reduce/,
    "a tela precisa checar a preferencia antes de abrir a transicao",
  );
  assert.match(tela, /doc\.startViewTransition\(\(\) => flushSync\(update\)\)/);
  assert.match(
    tela,
    /withQueueTransition\(groupsRef\.current, \(\) => setCategoryIdState\(next\)\)/,
  );
  const reduzido = folha.slice(
    folha.indexOf("@media (prefers-reduced-motion: reduce)"),
  );
  assert.match(
    reduzido,
    /::view-transition-group\(\.sell-queue-tile\),[\s\S]*?animation: none;/,
  );
  // Ladrilho, cabecalho de grupo e linha da sacola: o mesmo nome, a mesma
  // classe de tempo, e so enquanto `data-vt` esta ligado.
  assert.match(
    folha,
    /\.sell-groups\[data-vt="on"\] \.sell-grid > li,\s*\.sell-groups\[data-vt="on"\] \.sell-group-head,\s*\.sell-cart\[data-vt="on"\] li \{[^}]*view-transition-name: var\(--sell-vt, none\);[^}]*view-transition-class: sell-queue-tile;/,
  );
  assert.match(tela, /"--sell-vt": `produto-\$\{product\.id\}`/);
  // Duracao e curva sao tokens reais de tokens.css, nao numeros soltos.
  assert.match(
    folha,
    /::view-transition-group\(\.sell-queue-tile\) \{[^}]*var\(--ros-duration-base\)[^}]*var\(--ros-ease-spring\)/,
  );
});

/* --- 17/09/2026, segunda rodada: o que o critico de completude apontou --- */

/**
 * O bloco de uma regra: do seletor ate a primeira chave que fecha. Ancorado
 * no inicio da linha (coluna zero), porque o mesmo seletor aparece indentado
 * dentro da lista de movimento reduzido — e la ele so desliga a transicao.
 */
function bloco(texto, seletor) {
  const inicio = texto.indexOf(`\n${seletor}`);
  assert.notEqual(inicio, -1, `a folha perdeu \`${seletor}\``);
  return texto.slice(inicio + 1, texto.indexOf("}", inicio) + 1);
}

test("o formulario de receber veste a Vender: 44 px, superficie elevada e cor por token nos dois temas", () => {
  /*
   * `RegisterPaymentForm` e reaproveitado FORA de `.commerce-v2`, entao quem o
   * pintava era o substrato (styles.css): cartao quase branco de tema unico,
   * botoes de 36 px com fonte de 10 px. Tudo o que o veste aqui e escopado a
   * `.sell-receive`; a logica do formulario nao e tocada.
   */
  assert.ok(
    tela.indexOf("<RegisterPaymentForm") >
      tela.indexOf('className="sell-receive"'),
    "o formulario de dinheiro mora dentro de .sell-receive: e esse escopo que a folha veste",
  );
  assert.match(
    bloco(folha, ".sell-receive .register-payment-form {"),
    /background: var\(--ros-surface-raised\);/,
    "o cartao do formulario e a superficie elevada do tema, nao um branco fixo",
  );
  assert.match(
    bloco(folha, ".sell-receive .register-payment-form {"),
    /border: 1px solid var\(--ros-border\);/,
  );
  const botoes = bloco(folha, ".sell-receive .payment-form-actions button {");
  assert.match(
    botoes,
    /min-block-size: 2\.75rem;/,
    "44 px de alvo (WCAG 2.5.8)",
  );
  const fonte = Number(
    /font-size: (\.\d+|\d+(?:\.\d+)?)rem;/.exec(botoes)?.[1],
  );
  assert.ok(
    fonte >= 0.82,
    `fonte do botao de receber em ${fonte}rem: abaixo de .82rem e a fonte de 10 px do substrato de volta`,
  );
  assert.match(botoes, /background: var\(--ros-surface\);/);
  assert.match(botoes, /color: var\(--ros-text\);/);
  const primario = bloco(
    folha,
    ".sell-receive .payment-form-actions button.is-primary {",
  );
  assert.match(primario, /background: var\(--ros-brand-action\);/);
  assert.match(primario, /color: var\(--ros-text-inverse\);/);
  const campos = bloco(
    folha,
    ".sell-receive .register-payment-form :where(select, input) {",
  );
  assert.match(
    campos,
    /block-size: 2\.75rem;/,
    "campo e seletor no mesmo piso de 44 px",
  );
  const pele = bloco(
    folha,
    ".sell-receive .register-payment-form :where(select, input, textarea) {",
  );
  assert.match(pele, /background: var\(--ros-surface\);/);
  assert.match(pele, /color: var\(--ros-text\);/);
  assert.match(
    pele,
    /font-size: 1rem;/,
    "16 px: sem zoom automatico do iOS ao focar",
  );
  // Zero hex no trecho do recebimento (o global ja o exige na folha toda; aqui
  // o recorte diz ONDE se um dia voltar).
  const recebimento = folha.slice(
    folha.indexOf(".sell-receive .register-payment-form {"),
  );
  assert.doesNotMatch(recebimento, /#[0-9a-f]{3,8}\b/i);
  assert.doesNotMatch(
    recebimento,
    /var\(--(?!ros-)[a-z]/,
    "variavel fora de --ros-* no trecho do recebimento: e cor do substrato vazando",
  );

  /* Medido, nao estimado: cada par que a folha declara, nos dois temas. */
  for (const [tema, tokensDoTema] of Object.entries(temas)) {
    const elevada = cor(tokensDoTema, "ros-surface-raised");
    const superficie = cor(tokensDoTema, "ros-surface");
    const medidas = {
      "botao primario: tinta invertida sobre a marca": contraste(
        cor(tokensDoTema, "ros-text-inverse"),
        cor(tokensDoTema, "ros-brand-action"),
      ),
      "botao secundario: texto sobre a superficie": contraste(
        cor(tokensDoTema, "ros-text"),
        superficie,
      ),
      "campo: texto sobre a superficie": contraste(
        cor(tokensDoTema, "ros-text"),
        superficie,
      ),
      "rotulo do campo: texto suave sobre o cartao elevado": contraste(
        cor(tokensDoTema, "ros-text-soft", elevada),
        elevada,
      ),
      "saldo do cabecalho: texto apagado sobre o cartao elevado": contraste(
        cor(tokensDoTema, "ros-text-muted", elevada),
        elevada,
      ),
      "aviso: alerta forte sobre o fundo suave de alerta": contraste(
        cor(tokensDoTema, "ros-warning-strong"),
        cor(tokensDoTema, "ros-warning-soft", elevada),
      ),
      "erro: perigo forte sobre o fundo suave de perigo": contraste(
        cor(tokensDoTema, "ros-danger-strong"),
        cor(tokensDoTema, "ros-danger-soft", elevada),
      ),
    };
    for (const [onde, razao] of Object.entries(medidas)) {
      assert.ok(
        razao >= 4.5,
        `${tema}, ${onde}: ${razao.toFixed(2)}:1, abaixo de 4,5:1`,
      );
    }
  }
});

test("carregar e um esqueleto com a forma dos ladrilhos; vazio e a caixa tracejada das outras telas", () => {
  assert.match(
    tela,
    /import \{ Skeleton \} from "\.\.\/\.\.\/ui\/components\/Skeleton";/,
    "o esqueleto e o do design system, importado direto (o barril e dublado nos testes)",
  );
  assert.match(
    tela,
    /<div className="sell-groups sell-skeleton" role="status">\s*<span className="ros-sr-only">\{t\("sell\.loading"\)\}<\/span>/,
    "o esqueleto e anunciado (role=status) e a frase de carregar fica so para o leitor de tela",
  );
  assert.match(
    tela,
    /sell-skeleton[\s\S]*?<ul className="sell-grid ros-cascade">\s*\{\[0, 1, 2, 3, 4, 5\]\.map/,
    "seis blocos na mesma grade e na mesma cascata dos ladrilhos reais",
  );
  assert.doesNotMatch(
    tela,
    /className="sell-empty">\{t\("sell\.loading"\)\}/,
    "carregar voltou a ser uma frase solta",
  );
  assert.match(
    folha,
    /\.sell-skeleton \.sell-grid > li \{\s*block-size: 5\.6rem;\s*\}/,
  );
  const balcao = folha.slice(folha.indexOf("@media (min-width: 1024px)"));
  assert.match(
    balcao,
    /\.sell-skeleton \.sell-grid > li \{\s*block-size: 6\.6rem;\s*\}/,
    "no balcao o ladrilho tem 6,6 rem e o esqueleto acompanha",
  );
  const vazio = bloco(folha, ".sell-empty {");
  assert.match(vazio, /border: 1px dashed var\(--ros-border\);/);
  assert.match(vazio, /border-radius: var\(--ros-radius-md\);/);
  assert.match(vazio, /padding: var\(--ros-space-6\);/);
  assert.match(vazio, /font-size: var\(--ros-text-sm\);/);
  assert.equal(
    (tela.match(/className="sell-empty"/g) ?? []).length,
    2,
    "dois vazios: sem produto no cardapio e nada nesta categoria",
  );
});

test("toda superficie com brasa tem a regra que a acende, e vice-versa", () => {
  /*
   * A mesma prova de conta-o-que-falta-entrar.contract: cada tag com
   * `onPointerDown={emberPointerDown}` precisa de um `.classe.is-pressed::after`
   * na folha (senao o handler roda para nada), e cada regra dessas precisa de
   * um handler (senao e brasa que nunca acende). Chips e controles da sacola
   * nasceram sem os dois.
   */
  const GATILHO = "onPointerDown={emberPointerDown}";
  const classesComHandler = new Set();
  let handlers = 0;
  let cursor = tela.indexOf(GATILHO);
  while (cursor !== -1) {
    handlers += 1;
    let abre = -1;
    for (const m of tela.slice(0, cursor).matchAll(/<[A-Za-z]/g))
      abre = m.index;
    assert.notEqual(abre, -1, `handler #${handlers} fora de uma tag`);
    let fim = abre;
    let chaves = 0;
    let aspas = null;
    for (let i = abre + 1; i < tela.length; i += 1) {
      const c = tela[i];
      if (aspas) {
        if (c === aspas) aspas = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") aspas = c;
      else if (c === "{") chaves += 1;
      else if (c === "}") chaves -= 1;
      else if (c === ">" && chaves === 0) {
        fim = i;
        break;
      }
    }
    const tag = tela.slice(abre, fim + 1);
    assert.ok(tag.includes(GATILHO), `nao achei a tag do handler #${handlers}`);
    const className = tag.match(
      /className=(?:"([^"]*)"|\{([\s\S]*?)\}\s*(?:\n|\s[a-zA-Z]))/,
    );
    assert.ok(className, `tag com brasa sem className: ${tag.slice(0, 60)}`);
    /* Literal simples, ou os pedacos entre aspas/crase de uma expressao
       (`sell-product${... " in-cart" ...}`). */
    const literais =
      className[1] !== undefined
        ? [className[1]]
        : [...className[2].matchAll(/["`]([a-zA-Z0-9 _-]*)/g)].map((m) => m[1]);
    const classes = literais.flatMap((l) => l.split(/\s+/)).filter(Boolean);
    const acesa = classes.filter((classe) =>
      new RegExp(`\\.${classe}\\.is-pressed::after`).test(folha),
    );
    assert.ok(
      acesa.length > 0,
      `<${tag.slice(1, 40)}...> tem emberPointerDown mas nenhuma de [${classes}] tem .is-pressed::after na folha`,
    );
    for (const classe of acesa) classesComHandler.add(classe);
    cursor = tela.indexOf(GATILHO, cursor + GATILHO.length);
  }
  /* 5 em 17/09/2026: ladrilho, "Todos", chip de categoria, menos/lixeira e
     mais. Menos que isso e handler que alguem tirou sem tirar a brasa. */
  assert.ok(
    handlers >= 5,
    `a tela tinha 5 handlers de brasa; achei ${handlers}`,
  );
  assert.deepEqual([...classesComHandler].sort(), [
    "sell-cart-btn",
    "sell-chip",
    "sell-product",
  ]);

  const regras = [...folha.matchAll(/\.([a-z0-9-]+)\.is-pressed::after/g)].map(
    (m) => m[1],
  );
  assert.equal(regras.length, 3);
  for (const classe of regras) {
    assert.ok(
      classesComHandler.has(classe),
      `.${classe}.is-pressed::after existe na folha, mas nenhum elemento .${classe} tem emberPointerDown`,
    );
    assert.match(
      bloco(folha, `.${classe}.is-pressed::after`),
      /opacity: 1;\s*transition: none;/,
    );
    const reduzido = folha.slice(
      folha.indexOf("@media (prefers-reduced-motion: reduce)"),
    );
    assert.match(
      reduzido,
      new RegExp(`\\.${classe}::after[\\s\\S]*?transition: none;`),
      `.${classe}::after esmaece mesmo com movimento reduzido`,
    );
  }
  /* O trio que recorta a brasa, nas tres superficies. */
  for (const seletor of [
    ".sell-product {",
    ".sell-categories button {",
    ".sell-cart-controls button {",
  ]) {
    const regra = bloco(folha, seletor);
    for (const declaracao of [
      "position: relative;",
      "overflow: hidden;",
      "isolation: isolate;",
    ]) {
      assert.ok(regra.includes(declaracao), `${seletor} sem ${declaracao}`);
    }
  }
  /* No chip com tom, a brasa e da cor da categoria: a legenda acendendo. */
  assert.match(
    bloco(folha, ".sell-chip[data-cat]::after {"),
    /background: color-mix\(in srgb, var\(--sell-cat\) 30%, transparent\);/,
  );
  /* Circulo cheio e desfocado, nao gradiente: a folha e superficie plana. */
  assert.match(
    folha,
    /\.sell-chip::after,\s*\.sell-cart-btn::after \{[^}]*filter: blur\(1rem\);/,
  );
  assert.doesNotMatch(folha, /gradient\(/);
});

test("enquanto a venda registra, o ladrilho desligado tem cara de espera, sem brasa", () => {
  assert.match(
    tela,
    /className=\{`sell-product\$\{[^`]*`\}\s*data-cat=\{group\.tone\}\s*disabled=\{sale\.isPending\s*\|\|\s*completionBusy\}/,
  );
  const desligado = bloco(folha, ".sell-product:disabled {");
  assert.match(desligado, /opacity: 0\.55;/);
  assert.match(
    desligado,
    /cursor: progress;/,
    "espera, nao bloqueio: o cursor diz que vai voltar",
  );
  assert.match(
    folha,
    /\.sell-product:disabled::after \{\s*content: none;\s*\}/,
    "a brasa nao acende num ladrilho desligado",
  );
  assert.doesNotMatch(
    folha,
    /\.sell-product[^{,\n]*:hover/,
    "o ladrilho nao tem :hover: o toque e a unica afordancia, e um hover em ladrilho desligado mentiria",
  );
});

test("o cabecalho de grupo desliza com os ladrilhos, e a linha removida da sacola sai pela mesma transicao", () => {
  assert.match(
    tela,
    /<h3\s+className="sell-group-head"\s+style=\{\s*\{\s*"--sell-vt": `grupo-\$\{transitionIdent\(group\.key\)\}`,?\s*\} as CSSProperties\s*\}\s*>/,
    "o cabecalho de grupo tem nome de transicao por grupo",
  );
  assert.match(
    tela,
    /const transitionIdent = \(id: string\) => id\.replace\(\/\[\^a-zA-Z0-9_-\]\/g, "-"\);/,
    "a assinatura da linha carrega `:` e `|`, que nao cabem num custom-ident",
  );
  assert.match(
    tela,
    /<section\s+className="sell-cart"\s+aria-label=\{t\("sell\.cartAria"\)\}\s+ref=\{cartRef\}\s*>/,
  );
  assert.match(tela, /const cartRef = useRef<HTMLElement \| null>\(null\);/);
  // So a REMOCAO transiciona; um passo de quantidade nao desmonta nada.
  assert.match(
    tela,
    /if \(unavailable \|\| line\.quantity === 1\) \{\s*withQueueTransition\(cartRef\.current, update\);\s*\} else \{\s*update\(\);\s*\}/,
  );
  assert.match(
    tela,
    /withQueueTransition\(cartRef\.current, \(\) => setLines\(\[\]\)\)/,
  );
  // Sem rAF nem timer novo: o unico setTimeout da tela segue sendo o risco
  // verde de 1,4 s do botao de registrar.
  assert.doesNotMatch(tela, /requestAnimationFrame|createMapAnimationLoop/);
  assert.equal((tela.match(/setTimeout\(/g) ?? []).length, 1);
  // A tranca de movimento reduzido e a mesma funcao, entao vale para a
  // sacola tambem: a folha desliga a classe de tempo inteira.
  const reduzido = folha.slice(
    folha.indexOf("@media (prefers-reduced-motion: reduce)"),
  );
  assert.match(
    reduzido,
    // `html::` (rodada 3, 04/10/2026): o pseudo-elemento nasce do <html>, e sem
    // o `html` o Blink tentava a regra em TODO elemento a cada recalculo.
    /html::view-transition-group\(\.sell-queue-tile\),\s*html::view-transition-old\(\.sell-queue-tile\),\s*html::view-transition-new\(\.sell-queue-tile\) \{\s*animation: none;/,
  );
});
