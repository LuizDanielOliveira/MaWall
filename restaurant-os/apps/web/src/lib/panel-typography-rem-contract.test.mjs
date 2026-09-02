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
 * A regra que une as tres: sao contextos em que o tamanho do texto esta
 * amarrado a uma medida FISICA (papel) ou a uma caixa de tamanho fixo em px.
 * Nesses lugares deixar o texto crescer com a preferencia do usuario nao
 * melhora a leitura — estoura o papel ou vaza da caixa.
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
  Object.freeze({
    arquivo: "src/ui/components.css",
    seletores: Object.freeze([".ds-confirm-footnote::before"]),
    motivo:
      "o glifo `!` e inscrito num circulo de 17px fixo (components.css:934-935). " +
      "Escalar so a letra vaza do circulo. Quando a caixa virar rem, a letra vai junto.",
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
