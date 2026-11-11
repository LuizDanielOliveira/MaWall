import assert from "node:assert/strict";
import { readFile } from "../../../../scripts/lib/read-contract-source.mjs";
import test from "node:test";

/**
 * PEDIDOS CABE NO DEDO, E RESPONDE A ELE.
 *
 * PEDIDO DO DONO: "gostei muito do design da tela de conta! animada! tudo mais
 * gostei gostaria que voce pegasse a tela de pedidos, todos os seus
 * componentes funcoes e aplicasse o mesmo design por favor!"
 *
 * A palavra que decide este arquivo e "animada". Ele nao elogiou a cor da
 * Conta: elogiou que ela RESPONDE ao toque. Uma tela que so muda de paleta
 * atende metade do pedido e parece a mesma de antes no dedo.
 *
 * DUAS COISAS SILENCIOSAS QUE ESTE CONTRATO SEGURA:
 *
 * 1. ALVO QUE ENCOLHE COM O TEMPO. Pedidos roda num tablet no pico do jantar,
 *    com o operador de uma mao so. Um alvo de 29px nao reprova teste nenhum,
 *    nao quebra tela nenhuma, e faz a pessoa errar o chip e mudar o recorte
 *    que ela estava lendo. A lista abaixo e BRANCA, nao uma varredura cega:
 *    a varredura reprovaria em cabecalho e etiqueta, que nao sao alvo de nada,
 *    e um contrato que reprova onde nao devia acaba sendo desligado.
 *
 * 2. BRASA LIGADA SEM A REGRA QUE A ACENDE — ou o contrario. Sao duas metades
 *    em arquivos diferentes (o handler no TSX, a regra na folha) e nenhuma das
 *    duas falha sozinha: o toque simplesmente nao acende, em silencio. Ja
 *    aconteceu duas vezes nesta base.
 */

const raiz = new URL("../components/orders/", import.meta.url);
const v3 = await readFile(new URL("orders-v3.css", raiz), "utf8");
const bancada = await readFile(new URL("orders-workbench.css", raiz), "utf8");
const commerce = await readFile(
  new URL("../features/commerce/commerce-v2.css", import.meta.url),
  "utf8",
);

/** O corpo da PRIMEIRA regra cujo seletor contem `agulha`. */
function corpo(folha, agulha) {
  const de = folha.indexOf(agulha);
  assert.ok(de >= 0, `nao achei ${agulha}`);
  const abre = folha.indexOf("{", de);
  const fecha = folha.indexOf("}", abre);
  assert.ok(abre > 0 && fecha > abre, `regra malformada em ${agulha}`);
  return folha.slice(abre + 1, fecha);
}

/*
 * A LISTA BRANCA. Cada linha diz onde a regra mora e como o alvo chega a 44px:
 * "caixa" = a propria caixa tem `min-block-size: 2.75rem`;
 * "sangra" = a caixa fica pequena de proposito (a escala e a hierarquia) e um
 * pseudo invisivel estende a area de toque meio rem para fora.
 */
const ALVOS = [
  { folha: "bancada", sel: ".orders-workbench .orders-origin-option", via: "caixa" },
  { folha: "bancada", sel: ".orders-workbench .orders-new-delivery", via: "caixa" },
  { folha: "bancada", sel: ".orders-workbench .orders-new-delivery.orders-resume-held", via: "caixa" },
  { folha: "bancada", sel: ".orders-workbench .orders-refresh-button", via: "caixa" },
  { folha: "bancada", sel: ".orders-workbench .orders-chip {", via: "caixa" },
  {
    folha: "bancada",
    sel: ".orders-workbench :is(.orders-tools, .orders-store) > summary {",
    via: "caixa",
  },
  { folha: "bancada", sel: ".orders-workbench .orders-store-option {", via: "caixa" },
  { folha: "bancada", sel: ".orders-workbench .orders-tab {", via: "caixa" },
  { folha: "bancada", sel: ".orders-workbench .orders-active-filters button {", via: "sangra" },
  { folha: "v3", sel: ".orders-center .orders-filters-button {", via: "caixa" },
  { folha: "v3", sel: ".orders-center .order-detail-links button {", via: "sangra" },
  { folha: "commerce", sel: ".commerce-v2 .orders-dispute-badge {", via: "caixa" },
  { folha: "commerce", sel: ".commerce-v2 .orders-autoprint {", via: "caixa" },
];

const folhas = { v3, bancada, commerce };

test("todo alvo de toque de Pedidos chega a 44px", () => {
  for (const alvo of ALVOS) {
    const regra = corpo(folhas[alvo.folha], alvo.sel);
    if (alvo.via === "caixa") {
      assert.match(
        regra,
        /min-block-size:\s*2\.75rem;/,
        `${alvo.sel} nao tem piso de 44px`,
      );
    } else {
      // Sangrar exige as duas metades: ancora no proprio elemento e o pseudo.
      assert.match(regra, /position:\s*relative;/, `${alvo.sel} sangra sem ancora`);
      assert.match(
        folhas[alvo.folha],
        new RegExp(
          alvo.sel
            .replace(/\s*\{$/, "")
            .replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
            "::before\\s*\\{[^}]*inset:\\s*-0\\.5rem;",
        ),
        `${alvo.sel} nao estende a area de toque`,
      );
    }
  }
});

test("os chips nao encostam um no outro depois de crescerem", () => {
  /*
   * Com os chips a 44px, a folga de 5px que existia deixaria duas areas de
   * toque VIZINHAS se tocando: o dedo acertaria o chip errado exatamente no
   * aperto, que e quando o operador menos pode conferir.
   */
  assert.match(corpo(bancada, ".orders-workbench .orders-chips {"), /gap:\s*8px;/);
});

test("o campo de busca nao faz o tablet dar zoom ao focar", () => {
  /*
   * Abaixo de 16px o navegador do tablet amplia a pagina sozinho quando um
   * campo de texto recebe foco — a tela inteira salta no instante em que o
   * operador comeca a digitar o nome do cliente. Nao e legibilidade: e o
   * unico jeito de a pagina nao pular.
   */
  assert.match(
    corpo(commerce, ".commerce-v2 :where(.orders-search) input {"),
    /font-size:\s*var\(--ros-text-md\);/,
  );
});

test("o piso de 44px nao depende do que o navegador ACHA do aparelho", () => {
  /*
   * A regra de paginacao e do cabecalho do detalhe vivia sob
   * `@media (pointer: coarse)`. Um tablet em dock, com teclado e caneta,
   * reporta `pointer: fine` e recebia 40px — com o mesmo dedo tocando a mesma
   * tela.
   */
  const alvo = ".commerce-v2\n  :is(.orders-pagination button,";
  const de = commerce.indexOf(alvo);
  assert.ok(de > 0, "a regra dos botoes de paginacao sumiu");
  assert.match(corpo(commerce, alvo), /min-block-size:\s*2\.75rem;/);
  assert.doesNotMatch(
    commerce.slice(de, de + 600),
    /@media \(pointer: coarse\)/,
    "o piso voltou a depender do tipo de ponteiro",
  );
});

test("toda superficie com brasa tem a regra que a acende, e vice-versa", async () => {
  const tsx = await Promise.all(
    ["OrderCard.tsx", "OrdersMetrics.tsx", "OrdersToolbar.tsx"].map((nome) =>
      readFile(new URL(nome, raiz), "utf8"),
    ),
  );
  const fonte = tsx.join("\n");
  assert.ok(
    (fonte.match(/onPointerDown=\{emberPointerDown\}/g) ?? []).length >= 3,
    "a fiacao da brasa sumiu dos componentes de Pedidos",
  );

  /* As classes que a folha declara como acesas... */
  const acesas = [
    ...new Set(
      [...v3.matchAll(/\.([a-z0-9-]+)\.is-pressed::after/g)].map((m) => m[1]),
    ),
  ];
  assert.ok(acesas.length >= 4, `poucas classes com brasa: ${acesas.length}`);

  for (const classe of acesas) {
    /* ...tem de ter tambem a regra-base que desenha o circulo... */
    assert.match(
      v3,
      new RegExp(`\\.${classe}::after`),
      `.${classe}.is-pressed::after existe, mas .${classe}::after nao`,
    );
    /* ...e tem de aparecer no TSX, senao e brasa que nunca acende. */
    assert.match(
      fonte,
      new RegExp(`"${classe}"|${classe}`),
      `.${classe} tem regra de brasa e nenhum elemento a usa`,
    );
  }
});

test("a brasa some com movimento reduzido — nao apenas apaga rapido", () => {
  /*
   * Duracao encurtada ainda DESENHA o circulo por um quadro. Quem pediu menos
   * movimento nao quer um flash; quer que nao aconteca.
   */
  const de = v3.indexOf("@media (prefers-reduced-motion: reduce)");
  assert.ok(de > 0, "o bloco de movimento reduzido sumiu");
  const bloco = v3.slice(de, v3.indexOf("\n}\n", de));
  assert.match(bloco, /\.is-pressed::after[\s\S]*?display:\s*none;/);
  assert.match(bloco, /transform:\s*none;/, "o peso do toque nao parou");
});

test("animacao nesta tela e reservada a mudanca de estado REAL", () => {
  /*
   * O contrato de movimento da casa exige que toda regra com `animation:`
   * carregue `[data-operational-change]` no SELETOR — e ele le o seletor,
   * nunca o corpo, entao `animation: none` sem o atributo tambem reprova.
   * Este caso repete a conta aqui para que a razao fique escrita ao lado do
   * codigo que ela governa: animacao afirma que algo mudou; se nada mudou,
   * nada acende.
   */
  const regras = [...v3.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const comAnimacao = regras.filter(([, , corpoRegra]) =>
    /animation:/.test(corpoRegra),
  );
  assert.ok(comAnimacao.length >= 4, "as animacoes de Pedidos sumiram");
  for (const [, seletor] of comAnimacao) {
    assert.match(
      seletor,
      /\[data-operational-change\]/,
      `animacao sem evento real: ${seletor.trim().slice(0, 70)}`,
    );
  }
});

test("o vermelho da marca aparece na lista em UM lugar so", () => {
  /*
   * ETAPA 1 (ja mesclada) tirou o vermelho da coluna de estado. Esta etapa
   * tira dos chips, do segmentado de origem, do fundo do pedido aberto, da
   * faixa da fila de impressao e do chip de proximo passo. O que sobra e o
   * anel do pedido ABERTO, que diz "voce esta olhando este" — foco, nao
   * estado.
   */
  /*
   * A REGRA NAO E "quantas vezes a marca aparece" — e ONDE ela pode aparecer.
   * Contar usos reprovaria tambem o fallback de uma variavel e a cor de um
   * link, que nao afirmam estado nenhum. O que a casa proibe e a marca
   * PREENCHENDO: fundo tingido e contorno tingido sao o que faz o olho ler
   * "este pedido esta em alguma coisa".
   */
  assert.doesNotMatch(
    v3,
    /background(?:-color)?:\s*var\(--ros-brand/,
    "o vermelho da marca voltou a preencher fundo nesta tela",
  );
  assert.doesNotMatch(
    v3,
    /border-color:\s*var\(--ros-brand/,
    "o vermelho da marca voltou a tingir contorno nesta tela",
  );
  assert.doesNotMatch(
    commerce,
    /:where\(\.order-card\)\.is-selected \{[^}]*var\(--ros-brand/,
    "o fundo de marca voltou ao pedido aberto",
  );
  /* O pedido aberto e a SUPERFICIE (prototipo da Onda 1), sem anel de
     marca; o foco do teclado tem o anel do sistema. */
  assert.match(
    v3,
    /\.order-row\[data-selected="true"\],\s*\.orders-center \.order-row\[data-selected="true"\]:hover \{\s*background:\s*var\(--ros-surface\);/,
    "o pedido aberto perdeu a superficie",
  );
  assert.doesNotMatch(v3, /inset 0 0 0 2px var\(--ros-brand\)[^;]*;\s*\}\s*\n\s*\/\* ABERTO/);
});
