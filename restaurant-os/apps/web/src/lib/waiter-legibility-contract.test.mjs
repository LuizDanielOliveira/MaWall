import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const BRUTO = readFileSync(join(raiz, "waiter/waiter-v3.css"), "utf8");
const CSS = BRUTO.replace(/\/\*[\s\S]*?\*\//g, (t) => " ".repeat(t.length));

/**
 * O QUE O GARÇOM CONSEGUE LER E ACERTAR, no salão a meia-luz, em movimento.
 *
 * Dois pisos, um contrato. Os dois foram medidos na folha VIVA — a que
 * `WaiterApp.tsx` importa —, não na folha morta que enganou a suíte por meses.
 *
 * PISO DE TIPO: 11px (0.6875rem). Não é gosto, é o contrato ESCRITO da casa
 * para tela lida em celular (`viewport-gate-contract`, "nada abaixo de 11px
 * numa tela lida em celular"). O app do garçom tinha 40 declarações abaixo
 * disso — a trilha da sessão saía a 8,96px, o selo de estado da mesa a 9,92px,
 * e num aparelho de 360px o próprio rótulo do botão de ação da linha caía para
 * 10,24px. Ou seja: o aparelho MENOR recebia a letra MENOR, que é exatamente
 * ao contrário.
 *
 * PISO DE TOQUE: 44px (2.75rem). "Ver evidência" media 30,4px, o atalho de
 * recompra 39,2px, o "Voltar para a mesa" do recibo 40px, e a única saída de
 * um filtro que esvaziou a fila media 40px — errar aquele é beco sem saída.
 *
 * ESTA CHECAGEM É ESTÁTICA, e isso é uma escolha declarada. O piso de 44px do
 * gate de navegador só mede o que o cenário renderiza, e três destes alvos só
 * existem depois de uma interação (o recibo só após o envio, a busca só com o
 * campo aberto, o vazio-de-filtro só com filtro aplicado). Um gate de DOM que
 * nunca abre esses estados passa verde sem ter medido nada. Aqui todos são
 * medidos sempre, ao custo de não enxergar herança de cascata — por isso os
 * dois se complementam, e nenhum substitui o outro.
 */

const PISO_TIPO_REM = 0.6875; // 11px
const PISO_TOQUE_REM = 2.75; // 44px

/** Regras do arquivo inteiro, blocos de @media incluídos. */
function regras() {
  const encontradas = [];
  const padrao = /([^{}]+)\{([^{}]*)\}/g;
  let achado;
  while ((achado = padrao.exec(CSS)) !== null) {
    const seletor = achado[1].trim().replace(/\s+/g, " ");
    if (!seletor || seletor.startsWith("@")) continue;
    if (/^(?:from|to|[0-9.]+%)$/.test(seletor)) continue;
    encontradas.push({
      seletor,
      corpo: achado[2],
      linha: BRUTO.slice(0, achado.index).split("\n").length,
    });
  }
  return encontradas;
}

/**
 * `font-size` em rem.
 *
 * A folha do garçom não tem UMA declaração em px — são 117 em rem. Um regex
 * que procurasse `px` passaria VERDE num arquivo 100% infrator, que foi
 * exatamente o erro da proposta original. `clamp()` é desdobrado pelo valor
 * MÍNIMO, senão as duas declarações que o usam escapam caladas.
 */
function tamanhoEmRem(corpo) {
  const declaracao = /font-size:\s*([^;}]+)/.exec(corpo);
  if (!declaracao) return null;
  const valor = declaracao[1].trim();
  const clamp = /clamp\(\s*([0-9.]+)rem/.exec(valor);
  if (clamp) return Number.parseFloat(clamp[1]);
  const simples = /^([0-9.]+)rem\b/.exec(valor);
  return simples ? Number.parseFloat(simples[1]) : null;
}

test("nenhum texto do garcom abaixo de 11px", () => {
  const todas = regras();
  const comTamanho = todas.filter((r) => tamanhoEmRem(r.corpo) !== null);

  // Guarda contra teste vazio: um regex quebrado zeraria a varredura e o teste
  // viraria enfeite silencioso.
  assert.ok(
    comTamanho.length > 50,
    `so ${comTamanho.length} declaracoes de font-size encontradas em waiter-v3.css; a varredura quebrou`,
  );

  const miudas = comTamanho
    .filter((r) => tamanhoEmRem(r.corpo) < PISO_TIPO_REM)
    .map(
      (r) =>
        `L${r.linha} ${r.seletor} = ${(tamanhoEmRem(r.corpo) * 16).toFixed(2)}px`,
    );

  assert.deepEqual(
    miudas,
    [],
    `texto abaixo de 11px na tela que o garcom le em movimento. O piso e ${PISO_TIPO_REM}rem; se um rotulo nao cabe, resolva por GEOMETRIA (coluna mais larga, quebra em duas linhas), nunca encolhendo a letra.`,
  );
});

test("o texto que decide acao fica acima do piso", () => {
  // O selo de estado e o CTA da linha nao vivem no piso: sao eles que separam
  // "Aguardando pagamento" de "Aguardando servico" e dizem o que fazer com a
  // mesa. Lidos a 40cm, de relance, em movimento.
  for (const seletor of [".wt-badge", ".wt-table-row-action"]) {
    const regra = regras().find(
      (r) => r.seletor === seletor || r.seletor.startsWith(`${seletor},`),
    );
    assert.ok(regra, `${seletor} sumiu de waiter-v3.css`);
    const rem = tamanhoEmRem(regra.corpo);
    assert.ok(
      rem !== null && rem >= 0.75,
      `${seletor} declara ${rem === null ? "nada" : `${rem * 16}px`}; o texto que decide acao fica em 0.75rem (12px) ou mais.`,
    );
  }
});

test("o aparelho menor nao recebe a letra menor", () => {
  // A ≤24rem saia um `font-size: 0.64rem` (10,24px) so para o rotulo caber: o
  // telefone de 360px, o mais dificil de ler em movimento, ganhava o CTA mais
  // apertado da casa. A saida e geometria.
  const estreito = /@media \(max-width: 24rem\)\s*\{([\s\S]*?)\n\}/.exec(CSS);
  assert.ok(estreito, "o bloco @media (max-width: 24rem) sumiu");
  assert.doesNotMatch(
    estreito[1],
    /font-size/,
    "voltou a encolher fonte na largura mais estreita. Alargue a coluna ou deixe o rotulo quebrar em duas linhas (`line-height: 1.15` ja esta na regra base).",
  );
  assert.match(
    estreito[1],
    /\.wt-table-row\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) 6\.5rem/,
    "a coluna de acao da linha da mesa voltou a estreitar; ela e o espaco que substitui o encolhimento da fonte",
  );
});

test("nenhum alvo de toque do garcom abaixo de 44px", () => {
  /**
   * Seletores INTERATIVOS. `.wt-tab b` e `.wt-chip b` ficam de fora de
   * proposito: sao o contador dentro do botao, nao o alvo — e `.wt-product-add`
   * e um `<span>` decorativo dentro do `<button className="wt-product">`, cujo
   * alvo real e o cartao inteiro. Subir esses tres so infla o diff.
   */
  const interativo =
    /(?:^|\s|>)(?:button|summary|a\[href\]|input|select|textarea)$|^\.wt-(?:btn|iconbtn|tab|chip|pay-method|priority-action|table-row-action)$/;

  const pequenos = [];
  for (const regra of regras()) {
    for (const parte of regra.seletor.split(",").map((s) => s.trim())) {
      if (/::|:hover|:focus|:disabled|:checked|-marker/.test(parte)) continue;
      if (!interativo.test(parte)) continue;
      const altura = /(?:^|;|\s)(?:min-height|height)\s*:\s*([0-9.]+)rem/.exec(
        regra.corpo,
      );
      if (!altura) continue;
      const rem = Number.parseFloat(altura[1]);
      if (rem >= PISO_TOQUE_REM) continue;
      pequenos.push(`L${regra.linha} ${parte} = ${(rem * 16).toFixed(1)}px`);
    }
  }

  assert.deepEqual(
    pequenos,
    [],
    `alvo de toque abaixo de 44px no app do garcom. Ele opera com o polegar, em movimento, com o cliente esperando — e alguns destes alvos sao a UNICA saida da tela.`,
  );
});

test("os cinco alvos que estavam pequenos continuam medidos", () => {
  // Guarda contra teste vazio: se um destes seletores for renomeado, o laco
  // acima deixaria de ve-lo e o piso voltaria sem ninguem notar.
  for (const seletor of [
    ".wt-priority-evidence summary",
    ".wt-order-receipt button",
    ".wt-search button",
    ".wt-recent-products button",
    ".wt-filter-empty button",
  ]) {
    const regra = regras().find((r) => r.seletor === seletor);
    assert.ok(
      regra,
      `${seletor} sumiu de waiter-v3.css; este alvo ja esteve abaixo de 44px — atualize este contrato em vez de apaga-lo`,
    );
    const altura = /(?:min-height|min-width|height|width)\s*:\s*([0-9.]+)rem/.exec(
      regra.corpo,
    );
    assert.ok(
      altura && Number.parseFloat(altura[1]) >= PISO_TOQUE_REM,
      `${seletor} voltou a declarar menos de 44px`,
    );
  }

  // `.wt-search button` usava `width`/`height` fixos: com medida travada o piso
  // corta o icone se a fonte do sistema crescer.
  const busca = regras().find((r) => r.seletor === ".wt-search button");
  assert.match(
    busca.corpo,
    /min-width:\s*2\.75rem/,
    "`.wt-search button` voltou a `width` fixo em vez de `min-width`",
  );
  assert.doesNotMatch(
    busca.corpo,
    /(?:^|;|\s)height\s*:/,
    "`.wt-search button` voltou a `height` fixo em vez de `min-height`",
  );
});
