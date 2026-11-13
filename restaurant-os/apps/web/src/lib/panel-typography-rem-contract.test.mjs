import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const lib = dirname(fileURLToPath(import.meta.url));
const src = join(lib, "..");
const app = join(src, "..");

/**
 * O PAINEL TEM DE RESPEITAR A FONTE DO SISTEMA.
 *
 * Medido em 02/09/2026 em `apps/web`: 2.143 declaracoes `font-size` em PIXEL,
 * espalhadas por 68 folhas. Pixel e a unica unidade de tipografia que o
 * navegador NAO reescala quando a pessoa aumenta a fonte padrao (Chrome:
 * Configuracoes > Aparencia > Tamanho da fonte; Firefox e Safari o mesmo). Ou
 * seja: o operador com baixa visao que subiu a fonte do sistema para 20 px
 * continuava lendo o preco do item a 11 px no salao, e nenhum gate acusava.
 *
 * `rem` e relativo a fonte-raiz do documento. Como nem `html` nem `body`
 * declaram `font-size` em `apps/web` (styles.css:196-218), a raiz E a
 * preferencia do usuario — entao `N/16 rem` sai identico a `N px` no padrao de
 * 16 px e ACOMPANHA quem mudou a preferencia. A conversao foi mecanica e
 * exata: N/16 em decimal fechado (16 = 2^4, todo valor com no maximo uma casa
 * decimal cabe em ate cinco casas), sem arredondar — geometria bit-identica em
 * 100% de zoom, que e o que a baseline de navegador compara.
 *
 * Este contrato e o mecanismo, nao o curativo: ele reprova o PROXIMO
 * `font-size: 13px` que alguem escrever, com a lista de excecoes ao lado e o
 * motivo escrito de cada uma.
 */

/**
 * EXCECOES — px intencional, com motivo. Nenhuma delas e "nao deu tempo".
 *
 * A REGRA QUE UNE AS DUAS E UMA SO: PAPEL. O texto esta amarrado a uma medida
 * FISICA — 80mm de bobina, 210mm de A4 — e `px` no CSS de impressao vale
 * 1/96 de polegada, que nao depende da preferencia de tela. Deixar esse texto
 * crescer com a fonte do sistema nao melhora leitura nenhuma: estoura o papel.
 *
 * A TERCEIRA EXCECAO SAIU EM 03/09/2026, e o motivo importa mais que ela.
 * `ui/components.css .ds-confirm-footnote::before` estava aqui com a regra
 * "texto amarrado a caixa de tamanho fixo em px fica em px" — o glifo `!` num
 * circulo de 17px. Mas a mesma forma se repete em SEIS caixas do painel
 * (`.ds-tab-badge` 18px, `.onboarding-step-index` 22px, `.salon-modal-code`
 * 52px, `.salon-prod-tile` 44px, `.salon-cart-line-tile` 36px,
 * `.pad-line-tile` 30px), e todas as seis foram convertidas para rem sem
 * excecao. Ou a regra valia para as sete, ou nao valia para nenhuma.
 *
 * Nao valia. O que prende o texto nao e a caixa estar escrita em px — e a
 * caixa NAO PODER virar rem. Uma caixa de glifo pode: virou. As sete caixas
 * agora declaram largura e altura em rem, e a letra dentro delas em rem, entao
 * caixa e conteudo crescem juntos com a fonte do sistema. Em raiz de 16px a
 * geometria e bit-identica, que e o que a baseline de navegador compara.
 *
 * ONDE A REGRA ANTIGA SERIA VERDADEIRA (e nao e o caso de nenhuma das sete):
 * uma caixa cuja medida vem de fora do CSS — do modelo, do papel, do
 * hardware. Ver `ownerActions` de 03/09/2026 sobre os rotulos do mapa do salao
 * (`.ros-floor-v2 .salon-plan-table`, floor-v2.css:563), cuja largura e altura
 * saem das coordenadas em px da planta e por isso nunca poderao virar rem.
 */
export const EXCECOES_PX = Object.freeze([
  Object.freeze({
    arquivo: "src/documents.print.css",
    seletores: Object.freeze([".doc.print-thermal", ".doc.print-a4"]),
    motivo:
      "raiz tipografica do DOCUMENTO em papel: a bobina tem 80mm e a folha 210mm " +
      "(documents.print.css:177-188) e todo o corpo do documento cascateia em `em` " +
      "a partir destas duas regras. Em rem, quem subiu a fonte do sistema imprimiria " +
      "a comanda estourando a largura da bobina.",
  }),
  Object.freeze({
    arquivo: "src/reports.css",
    dentroDeMediaPrint: true,
    motivo:
      "bloco `@media print` do relatorio: o cabecalho impresso e diagramado em " +
      "milimetros de A4. `px` no CSS de impressao vale 1/96 de polegada e nao " +
      "depende da preferencia de tela; `rem` dependeria e mudaria a paginacao.",
  }),
  // O Quadro do cardapio (11/11/2026): so o que o ENCAIXE mede, seletor por seletor.
  Object.freeze({
    arquivo: "src/features/novo-pedido/novo-pedido-quadro.css",
    seletores: Object.freeze([
      ".npq-nm", // nome do sabor no quadro (--fs)
      ".npq-pr", // preco na linha (--pf)
      ".npq-pz", // "Pausado" no lugar do preco (medido a 13 px)
      ".npq-ft b", // titulo da faixa (a coluna do titulo e medida a 15 px)
      ".npq-ft small", // subtitulo da faixa (medido a 13 px)
      ".npq-tx", // opcao da faixa (--ffs)
      ".npq-fprc", // preco da opcao da faixa (--fpf)
      ".npq-l1", // status, 1a frase (linhas contadas a 15 px)
      ".npq-l2", // status, 2a frase (cabe inteira numa linha a 13 px)
    ]),
    // Casamento EXATO com o seletor do bloco (nunca por pedaco do texto).
    exato: true,
    motivo:
      "medida vem do modelo (encaixe por canvas em px): o Quadro do cardapio " +
      "(prototipo v4 aprovado em 11/11/2026) mede cada nome, preco, rotulo da faixa " +
      "e o status com o canvas EM PX e escolhe a letra, as colunas e as quebras por " +
      "essa conta (model/board-layout.ts); a folha so desenha o que o modelo mediu " +
      "(--fs/--pf/--ffs/--fpf/--pzf em px). Em rem, quem subiu a fonte do sistema " +
      "veria nomes quebrando onde o encaixe previu uma linha. Todo o resto das duas " +
      "folhas (rotulos, legendas, pilulas, botoes) esta em rem.",
  }),
  Object.freeze({
    arquivo: "src/features/novo-pedido/novo-pedido-cardapio.css",
    seletores: Object.freeze([
      ".np-qnm", // nome do produto no quadro do cardapio (--fs)
      ".np-qpr", // preco do produto (--pf)
      ".np-qpz", // "Pausado"/"Outra marca" no lugar do preco (--pzf)
    ]),
    exato: true,
    motivo:
      "medida vem do modelo (encaixe por canvas em px): o Quadro do cardapio " +
      "(prototipo v4 aprovado em 11/11/2026) mede cada nome, preco, rotulo da faixa " +
      "e o status com o canvas EM PX e escolhe a letra, as colunas e as quebras por " +
      "essa conta (model/board-layout.ts); a folha so desenha o que o modelo mediu " +
      "(--fs/--pf/--ffs/--fpf/--pzf em px). Em rem, quem subiu a fonte do sistema " +
      "veria nomes quebrando onde o encaixe previu uma linha. Todo o resto das duas " +
      "folhas (rotulos, legendas, pilulas, botoes) esta em rem.",
  }),
]);

function folhas(diretorio, encontradas = []) {
  for (const entrada of readdirSync(diretorio)) {
    const caminho = join(diretorio, entrada);
    if (statSync(caminho).isDirectory()) folhas(caminho, encontradas);
    else if (caminho.endsWith(".css")) encontradas.push(caminho);
  }
  return encontradas;
}

/** Faixas [inicio, fim) cobertas por um `@media ... print ...`. */
function faixasDeImpressao(css) {
  const faixas = [];
  for (const abertura of css.matchAll(/@media[^{]*\bprint\b[^{]*\{/g)) {
    let i = abertura.index + abertura[0].length;
    let profundidade = 1;
    while (i < css.length && profundidade > 0) {
      if (css[i] === "{") profundidade += 1;
      else if (css[i] === "}") profundidade -= 1;
      i += 1;
    }
    faixas.push([abertura.index, i]);
  }
  return faixas;
}

/** Seletor do bloco que contem o indice (o texto entre `}` e `{` anteriores). */
function seletorDe(css, indice) {
  const abre = css.lastIndexOf("{", indice);
  if (abre < 0) return "";
  const anterior = Math.max(
    css.lastIndexOf("}", abre),
    css.lastIndexOf("{", abre - 1),
  );
  return css
    .slice(anterior + 1, abre)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Apaga o texto dos comentarios preservando OFFSET e LINHA. O repositorio
 * guarda a medida original dentro da prosa ("abaixo de 16px o Safari do iPhone
 * amplia") — isso e evidencia, nao CSS, e reprovar por causa dela empurraria
 * quem vier a apagar a explicacao.
 */
function semComentarios(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (bloco) =>
    bloco.replace(/[^\n]/g, " "),
  );
}

/** Declaracoes de tamanho de fonte em px, com contexto, numa folha. */
function tamanhosEmPx(fonte) {
  const css = semComentarios(fonte);
  const faixas = faixasDeImpressao(css);
  const achados = [];
  const declaracao = /(?:^|[^-\w])(font-size|font):\s*([^;{}]*)/gm;
  for (const encontro of css.matchAll(declaracao)) {
    const valor = encontro[2];
    if (!/(?<![\w.#-])\d+(?:\.\d+)?px/.test(valor)) continue;
    const posicao = encontro.index;
    achados.push({
      propriedade: encontro[1],
      valor: valor.trim(),
      linha: css.slice(0, posicao).split("\n").length,
      emImpressao: faixas.some(([a, b]) => posicao >= a && posicao < b),
      seletor: seletorDe(css, posicao),
    });
  }
  return achados;
}

function excecaoCobre(excecao, achado) {
  if (excecao.dentroDeMediaPrint && achado.emImpressao) return true;
  if (excecao.exato) {
    // Todo seletor do bloco tem de estar na lista (nada de liberar por pedaco).
    const doBloco = achado.seletor.split(",").map((parte) => parte.trim()).filter(Boolean);
    return doBloco.length > 0 && doBloco.every((seletor) => (excecao.seletores ?? []).includes(seletor));
  }
  return (excecao.seletores ?? []).some((seletor) =>
    achado.seletor.includes(seletor),
  );
}

test("nenhuma folha do painel fixa font-size em px fora da lista de excecoes", () => {
  const violacoes = [];
  for (const caminho of folhas(src)) {
    const rel = relative(app, caminho).replaceAll("\\", "/");
    const css = readFileSync(caminho, "utf8");
    const excecao = EXCECOES_PX.find((e) => e.arquivo === rel);
    for (const achado of tamanhosEmPx(css)) {
      if (excecao && excecaoCobre(excecao, achado)) continue;
      violacoes.push(
        `${rel}:${achado.linha} ${achado.propriedade}: ${achado.valor}`,
      );
    }
  }
  assert.deepEqual(
    violacoes,
    [],
    `tipografia em px fora da lista de excecoes (${violacoes.length}):\n` +
      violacoes.slice(0, 40).join("\n"),
  );
});

test("o splash inicial do index.html tambem escala com a fonte do sistema", () => {
  // O primeiro texto que o operador ve sai do <style> inline do index.html,
  // antes de qualquer folha do bundle. Se ele ficar em px, a promessa quebra
  // justamente no quadro em que so ele existe.
  const html = readFileSync(join(app, "index.html"), "utf8");
  const estilos = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(
    (bloco) => bloco[1],
  );
  const violacoes = [];
  for (const bloco of estilos) {
    for (const achado of tamanhosEmPx(bloco)) {
      violacoes.push(`${achado.propriedade}: ${achado.valor}`);
    }
  }
  assert.deepEqual(violacoes, [], violacoes.join("\n"));
});

test("cada excecao declara arquivo existente, alvo e motivo escrito", () => {
  for (const excecao of EXCECOES_PX) {
    const caminho = join(app, excecao.arquivo);
    assert.ok(
      statSync(caminho).isFile(),
      `excecao aponta para arquivo inexistente: ${excecao.arquivo}`,
    );
    assert.ok(
      (excecao.seletores?.length ?? 0) > 0 || excecao.dentroDeMediaPrint,
      `excecao sem alvo: ${excecao.arquivo}`,
    );
    assert.ok(
      excecao.motivo.length > 80,
      `excecao sem motivo escrito: ${excecao.arquivo}`,
    );
    // Uma excecao so vale enquanto o alvo existir. Se alguem apagar a regra e
    // esquecer a entrada aqui, a lista vira folclore.
    const css = readFileSync(caminho, "utf8");
    const cobertos = tamanhosEmPx(css).filter((achado) =>
      excecaoCobre(excecao, achado),
    );
    assert.ok(
      cobertos.length > 0,
      `excecao morta (nenhum px restante casa com ela): ${excecao.arquivo}`,
    );
  }
});
