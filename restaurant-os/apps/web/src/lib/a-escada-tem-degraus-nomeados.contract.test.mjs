import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * A ESCADA TEM DEGRAUS NOMEADOS — 21/09/2026, a pedido do dono.
 *
 * COM AS PALAVRAS DELE: "eu to achando a tipografia meio ruim! e se
 * aplicarmos algo como iOS?" e, logo depois, "design ui ux pensado no que o
 * ios tem de melhor! sem nada parecido com trabalho de IA".
 *
 * O QUE ESTAVA ERRADO NAO ERA A FONTE. Medido na tela de Entregas: 14
 * tamanhos em 348px de doca (9.5, 10, 10.5, 11, 11.5, 12, 12.5, 12.8, 13, 15,
 * 16, 18 e 22px), seis pesos (500, 600, 650, 700, 750, 800) e nove valores de
 * tracking sem relacao nenhuma com o tamanho. Com 14 tamanhos quase iguais
 * nada tem POSTO: tudo e "um pouco diferente" de tudo.
 *
 * A SF PRO NAO PODE SER EMBARCADA — a Apple licencia so para plataformas
 * dela, e `system-ui` daria SF no iPad, Roboto no Android e Segoe no Windows,
 * ou seja, tres tipografias nos tablets do mesmo balcao. Mas a fonte nao e
 * onde mora aquilo: mora na ESCADA, na CURVA DE TRACKING e na DISCIPLINA DE
 * PESO. Este contrato guarda as tres, e mais duas decisoes de desenho que
 * vieram junto (o grupo encaixado e a nota de rodape).
 */

const tokens = await readFile(
  new URL("../design-system/v2/tokens.css", import.meta.url),
  "utf8",
);
const folha = await readFile(
  new URL("../components/delivery/delivery-v2.css", import.meta.url),
  "utf8",
);
const tela = await readFile(
  new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
  "utf8",
);

/** Corpo da primeira regra cujo seletor casa exatamente. */
function regra(seletor) {
  const alvo = `${seletor} {`;
  const de = folha.indexOf(alvo);
  assert.notEqual(de, -1, `regra ${seletor} nao existe`);
  return folha.slice(de + alvo.length, folha.indexOf("\n}", de));
}

/** Os degraus, do menor para o maior — a ordem importa para a curva. */
const DEGRAUS = [
  "micro",
  "caption",
  "footnote",
  "subhead",
  "body",
  "headline",
  "title3",
  "title2",
  "title1",
];

function valor(nome) {
  const achado = tokens.match(
    new RegExp(`--ros-type-${nome}:\\s*([0-9.]+)rem`),
  );
  assert.ok(achado, `degrau --ros-type-${nome} nao existe`);
  return Number(achado[1]);
}

function tracking(nome) {
  const achado = tokens.match(
    new RegExp(`--ros-type-${nome}-track:\\s*(-?[0-9.]+)em`),
  );
  assert.ok(achado, `--ros-type-${nome}-track nao existe`);
  return Number(achado[1]);
}

test("a escada e curta, sobe sempre e cai em pixels inteiros", () => {
  const px = DEGRAUS.map((nome) => valor(nome) * 16);
  for (const [i, medida] of px.entries()) {
    /*
     * PIXEL INTEIRO, e isto nao e purismo: 0.71875rem e 11.5px, que o
     * navegador arredonda de um jeito na linha de baixo e de outro na de
     * cima. Meio pixel de diferenca entre dois rotulos irmaos e exatamente a
     * sensacao de "tudo um pouco diferente de tudo".
     */
    assert.equal(
      Math.round(medida),
      medida,
      `o degrau ${DEGRAUS[i]} mede ${medida}px, que nao e pixel inteiro`,
    );
    if (i > 0) {
      assert.ok(
        medida > px[i - 1],
        `${DEGRAUS[i]} nao e maior que ${DEGRAUS[i - 1]}`,
      );
    }
  }
  /* Curta: se um dia a escada passar de doze degraus, ela deixou de ser
     escada e virou a regua livre que existia antes. */
  assert.ok(DEGRAUS.length <= 12);
});

test("o tracking segue o tamanho, e cruza o zero onde deve", () => {
  /*
   * A REGRA QUE O EIXO OPTICO DA SF APLICA SOZINHO, e que nenhuma fonte
   * variavel desta casa aplica: texto grande APERTA, texto pequeno RESPIRA.
   * Sem isto, o mesmo tracking num titulo de 20px e num rotulo de 11px deixa
   * o titulo frouxo e o rotulo empastado.
   */
  const curva = DEGRAUS.map(tracking);
  for (let i = 1; i < curva.length; i += 1) {
    assert.ok(
      curva[i] <= curva[i - 1],
      `a curva afrouxa de ${DEGRAUS[i - 1]} para ${DEGRAUS[i]}: ` +
        `${curva[i - 1]} -> ${curva[i]}`,
    );
  }
  /* Ela CRUZA o zero: o menor degrau abre, o maior fecha. Uma curva toda
     negativa (ou toda positiva) seria uma constante com degraus, nao uma
     curva. */
  assert.ok(curva[0] > 0, "o menor degrau tem de abrir");
  assert.ok(curva[curva.length - 1] < 0, "o maior degrau tem de fechar");
});

test("caixa alta e a excecao da curva, e usa o tracking de rotulo", () => {
  /*
   * MAIUSCULA NAO TEM AS SALIENCIAS que separam as minusculas, entao ela pede
   * ar POSITIVO em qualquer tamanho — inclusive nos degraus onde a curva ja
   * e negativa. Os dois sobrolhos desta tela (o do palco e o da faixa de
   * grupo) sao caixa alta, e os dois tem de ler o token de rotulo.
   */
  for (const seletor of [
    '[data-ui-version="2"] .rd-stage-ask',
    '[data-ui-version="2"] .rd-chooser-band',
  ]) {
    const corpo = regra(seletor);
    assert.match(corpo, /text-transform: uppercase;/);
    assert.match(
      corpo,
      /letter-spacing: var\(--ros-tracking-label\);/,
      `${seletor} em caixa alta sem o tracking de rotulo`,
    );
  }
});

test("sao quatro pesos, e a folha nao escreve nenhum numero cru", () => {
  for (const nome of ["regular", "medium", "semibold", "bold"]) {
    assert.match(tokens, new RegExp(`--ros-weight-${nome}:\\s*[0-9]{3};`));
  }
  /*
   * 650 CONTRA 700 NAO E DEGRAU, E RUIDO. Eles existiam porque a fonte e
   * variavel e aceita qualquer numero — e um peso que o olho nao distingue do
   * vizinho nao separa nada, so gasta uma decisao.
   */
  const crus = folha.match(/font-weight:\s*[0-9]+/g) ?? [];
  assert.deepEqual(
    crus,
    [],
    `a folha ainda crava peso em numero: ${crus.join(", ")}`,
  );
});

test("a lista e um grupo encaixado, e nao quatro cartoes", () => {
  /*
   * O DONO: "sem nada parecido com trabalho de IA". Contornar cada linha e a
   * assinatura do painel gerado — e cada borda cobra contraste do olho sem
   * carregar dado nenhum. O iOS resolve com um bloco so: superficie elevada,
   * cantos so nas PONTAS do grupo, e entre as linhas um fio recuado ate onde
   * o texto comeca.
   */
  const linha = regra('[data-ui-version="2"] .rd-chooser-opt');
  assert.match(linha, /border: 0;/, "a linha voltou a ter contorno proprio");
  assert.match(linha, /border-radius: 0;/, "a linha voltou a ser um cartao");
  assert.match(
    regra('[data-ui-version="2"] .rd-chooser-list'),
    /gap: 0;/,
    "voltou o ar entre as linhas: elas tem de se tocar",
  );

  /* O FIO RECUADO. O recuo e o que diz "a coluna do rosto continua a mesma";
     um fio de ponta a ponta corta a lista em fatias. */
  const fio = regra(
    '[data-ui-version="2"] .rd-chooser-opt + .rd-chooser-opt::before',
  );
  assert.match(fio, /block-size: 1px;/);
  assert.match(
    fio,
    /inset-inline: 3\.625rem 0;/,
    "o fio perdeu o recuo ate a coluna do texto",
  );

  /* AS PONTAS, e so elas, arredondam. */
  assert.match(
    folha,
    /\.rd-chooser-band \+ \.rd-chooser-opt,\s*\[data-ui-version="2"\] \.rd-chooser-opt:first-child \{\s*border-start-start-radius/,
  );
  assert.match(
    folha,
    /\.rd-chooser-opt:has\(\+ \.rd-chooser-band\) \{\s*border-end-start-radius/,
  );

  /* E A COR DA PESSOA CONTINUA NO ANEL DO ROSTO — o mesmo tom do pino no
     mapa. O gradiente no fundo da linha era a MESMA informacao uma segunda
     vez, e era a vez que sujava. */
  assert.match(
    regra('[data-ui-version="2"] .rd-chooser-face'),
    /box-shadow: 0 0 0 2px color-mix\(in srgb, var\(--rd-tone\)/,
  );
  assert.doesNotMatch(
    linha,
    /linear-gradient/,
    "o gradiente por pessoa voltou para o fundo da linha",
  );
});

test("a explicacao e nota de rodape, e nao um aviso em caixa", () => {
  /*
   * O QUE EU TINHA FEITO era o cliche: retangulo tingido, borda na cor do
   * estado, cantos arredondados e um SELO DE ICONE em squircle. Quatro
   * enfeites para carregar doze palavras — a caixa existia para a frase
   * "parecer importante", nao porque a frase precisasse de caixa.
   *
   * A cor saiu daqui e foi para a ACAO, que e onde ela decide alguma coisa.
   */
  const aviso = regra('[data-ui-version="2"] .rd-stage-note');
  assert.doesNotMatch(aviso, /border:/, "o aviso voltou a ter moldura");
  assert.doesNotMatch(aviso, /background:/, "o aviso voltou a ser tingido");
  assert.match(aviso, /color: var\(--ros-text-muted\);/);
  assert.match(aviso, /font-size: var\(--ros-type-footnote\);/);
  /* E o selo saiu do TSX, e nao ficou escondido por CSS: decoracao
     desligada continua sendo decoracao mantida. */
  assert.match(tela, /className="rd-stage-note">\{t\(aviso\)\}<\/p>/);
  assert.doesNotMatch(folha, /\.rd-stage-note > i \{/);
});

test("o titulo do recibo cabe, e para de crescer no segundo renque", () => {
  const titulo = regra('[data-ui-version="2"] .rd-stage-who');
  /* Desceu de 22px/700 para o degrau title3 em semibold: era o PESO e o
     TAMANHO que quebravam "Maria Aparecida de Souza" em dois renques numa
     doca de 348px, e nao a fonte. */
  assert.match(titulo, /font-size: var\(--ros-type-title3\);/);
  assert.match(titulo, /font-weight: var\(--ros-weight-semibold\);/);
  /* E dois renques e o teto: o titulo e o unico pedaco do recibo que pode
     crescer, senao ele empurra o dinheiro e a barra para fora da vista. */
  assert.match(titulo, /-webkit-line-clamp: 2;/);
  assert.match(titulo, /line-clamp: 2;/);
});

/** Todas as regras da folha, como pares [seletor, corpo]. */
function todasAsRegras() {
  const pares = [];
  const re = /(^|\n)((?:\[data-ui-version="2"\] )?[^\n{}]+?) \{\n([^}]*)\n\}/g;
  let m;
  while ((m = re.exec(folha)) !== null) pares.push([m[2].trim(), m[3]]);
  assert.ok(pares.length > 100, "o recorte de regras parou de funcionar");
  return pares;
}

test("nenhuma caixa alta da folha usa tracking negativo", () => {
  /*
   * ESTA E A VARREDURA, e nao mais uma checagem nos dois lugares em que eu
   * lembrei de olhar.
   *
   * Maiuscula nao tem as saliencias que separam as minusculas: apertada, ela
   * empasta. A curva da escada e negativa do degrau `footnote` para cima, e
   * basta alguem colar `letter-spacing: var(--ros-type-subhead-track)` num
   * rotulo em caixa alta para o rotulo fechar. O teto e zero.
   */
  const presos = [];
  for (const [sel, corpo] of todasAsRegras()) {
    if (!/text-transform: uppercase;/.test(corpo)) continue;
    const ls = corpo.match(/letter-spacing: ([^;]+);/);
    if (!ls) {
      presos.push(`${sel} (caixa alta sem tracking nenhum)`);
      continue;
    }
    const valor = ls[1].trim();
    const emNumero = valor.match(/^(-?[0-9.]+)em$/);
    if (emNumero) {
      if (Number(emNumero[1]) <= 0) presos.push(`${sel} -> ${valor}`);
      continue;
    }
    /* Token: so os de ROTULO servem. Os `--ros-type-*-track` sao a curva, e
       a curva e negativa em quase toda a escada. */
    if (!/--ros-tracking-(label|body)/.test(valor)) {
      presos.push(`${sel} -> ${valor}`);
    }
  }
  assert.deepEqual(presos, [], `caixa alta apertada: ${presos.join(" | ")}`);
});

test("o fluxo inteiro escolhe posto, e nao numero", () => {
  /*
   * O DONO PERGUNTOU "fez em todo fluxo?" — e a resposta honesta era NAO: eu
   * tinha convertido o palco e a garagem, relatado como se fosse tudo, e
   * deixado a FILA (a etapa 1, o pedaco mais usado da tela) no sistema
   * antigo. Pior: tres substituicoes cegas pousaram na regra errada, e uma
   * delas levou a dica da busca de 12px para 15px.
   *
   * Esta lista e o fluxo: o que o operador percorre de ponta a ponta. Painel
   * lateral (iFood, entregadores, inteligencia, regua de pagamento) ainda nao
   * entrou, e isso esta dito no documento — mas o CAMINHO esta.
   */
  const noFluxo = [
    // etapa 1: a fila
    ".rd-row-code",
    ".rd-row-who",
    ".rd-row-where",
    ".rd-row-ago",
    ".rd-row-money b",
    ".rd-row-eta",
    ".rd-row-courier-name",
    ".rd-row-report",
    ".rd-code-seal",
    // a doca em volta
    ".rd-tab",
    ".rd-eyebrow",
    ".rd-band-head",
    ".rd-band-eta",
    ".rd-band-late",
    ".rd-island-hint",
    // o palco, nos cinco atos
    ".rd-stage-ask",
    ".rd-stage-who",
    ".rd-stage-meta",
    ".rd-stage-money > strong",
    ".rd-stage-pill",
    ".rd-stage-legend",
    ".rd-stage-num",
    ".rd-stage-note",
    ".rd-stage-source",
    ".rd-swap-reason",
    // a garagem
    ".rd-chooser-band",
    ".rd-chooser-id > strong",
    ".rd-chooser-sign",
    ".rd-chooser-face",
    // e o botao que fecha qualquer um deles
    ".rd-btn",
  ];
  const forade = noFluxo.filter(
    (sel) => !/font-size: var\(--ros-type-/.test(regra(`[data-ui-version="2"] ${sel}`)),
  );
  assert.deepEqual(
    forade,
    [],
    `fora da escada, no caminho do operador: ${forade.join(", ")}`,
  );
});

test("a dica da busca nao e maior que o campo que ela explica", () => {
  /*
   * O BUG QUE ESTE TESTE GUARDA: uma substituicao cega levou `.rd-island-hint`
   * de `--ros-text-xs` (12px) para `subhead` (15px) — a substituicao era para
   * o campo de motivo e pousou na primeira ocorrencia do arquivo. Dica maior
   * que o proprio campo e o avesso de hierarquia.
   */
  const dica = regra('[data-ui-version="2"] .rd-island-hint');
  assert.match(dica, /font-size: var\(--ros-type-caption\);/);
  assert.doesNotMatch(dica, /--ros-type-(subhead|body|headline|title)/);
});
