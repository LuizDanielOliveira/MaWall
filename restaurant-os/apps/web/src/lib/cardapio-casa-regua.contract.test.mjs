import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chaves, compostos, dividir, lerFolha, partes, semComentariosCss } from "./testing/leitor-de-css.mjs";

/**
 * A CATRACA DA REGUA UNICA DO CARDAPIO "PRATO" (regua unica, secao 7; 3a
 * rodada). O dono pediu "precisa melhorar o tamanho das coisas, precisam ser
 * bem padronizado"; a regua fechou letra, peso, raio, icone, espaco e alvo, e
 * esta catraca trava a regua no codigo da casa (`casa/**`, sem `espelho/**`).
 *
 * CSS (o mesmo leitor do contrato da casa, testing/leitor-de-css.mjs):
 *  - letra so por token (xs, sm, md, xl) e nunca pelo atalho `font:`;
 *  - pesos 400, 600 e 700 (decisao 4 do dono, tomada pela recomendacao);
 *    `font-variation-settings` nunca;
 *  - face: Space ou Hanken; o mono so nos 16 seletores nomeados;
 *  - entrelinha so pelos tokens e pelas variaveis com reserva; a de 44 so no
 *    valor do passo;
 *  - espaco de letra -0.015em, 0.04em (so com caixa alta) ou o do corpo;
 *  - raio so token, 0 ou 50%;
 *  - alvo de 44 e de 52 sempre `var(--cdk-alvo, 2.75rem)` e
 *    `var(--cdk-alvo-lg, 3.25rem)`, tambem nas trilhas de grade;
 *  - alturas e larguras minimas de 1 a 6rem so nos degraus da regua;
 *  - medida abaixo de 1rem so nos seletores nomeados, cada um com o seu valor;
 *  - respiro, vao, margem e posicao so por `--ros-space-*` (a negativa de
 *    linha como `calc(-1 * token)`; a negativa de bloco so pela tabela do
 *    alvo); `%` so em posicao;
 *  - nada cortado; nenhum px nas medidas vigiadas; nenhuma variavel da casa
 *    sem reserva; a linha de baixo da cabeca nunca some;
 *  - em casa-kit.css: a declaracao das 4 variaveis nas 4 raizes e a regra do
 *    negrito.
 * TSX e TS (texto sem comentarios): icone so 16, 20 e 24 (todo componente de
 * inicial maiuscula); foto so nos numeros da tabela; nenhum literal de medida
 * fora das excecoes nomeadas; estilo inline de letra e raio so no desenho;
 * todo portal com a classe de raiz no arquivo.
 *
 * Quando liga (secao 7 e 12.19): os casos de prova correm desde a onda 0 e
 * passam sozinhos (nao dependem da casa). O teste "a regua vale em toda folha
 * da casa" e a regra "foto" na casa ficam escritos e DESLIGADOS ate a onda 3,
 * depois de G4 a G10, porque a casa ainda tem a regua velha e nasceriam
 * vermelhos por definicao. O piso de sanidade (90 % da contagem por
 * propriedade) e gravado na bateria do fim, sobre a casa ja aplicada.
 * Comentario sem acento (catraca de i18n).
 */

const src = fileURLToPath(new URL("..", import.meta.url));
const casa = join(src, "features/cardapio/casa");
const pastaDoEspelho = join(casa, "espelho");
const read = (caminho) => readFileSync(caminho, "utf8");
const onde = (caminho) => relative(casa, caminho).split(sep).join("/");

// ---- a regua, como lista ---------------------------------------------------------

const LETRA = new Set(["var(--ros-text-xs)", "var(--ros-text-sm)", "var(--ros-text-md)", "var(--ros-text-xl)", "inherit"]);
const PESOS = new Set(["400", "600", "700", "inherit"]);
const FACES = new Set(["var(--ros-font-display)", "var(--ros-font-ui)", "inherit"]);
const FACE_MONO = "var(--ros-font-mono)";
/* O mono so no numero digitado e na contagem (regua unica 2.1, lista fechada). */
const MONO = [
  ".cdf-ctl--mono input",
  ".cdf-stepper output",
  ".cdf-stepper input",
  ".cdk-kbd",
  ".cdf-field__count",
  ".cdk-pills__conta",
  ".cdk-folha__pos",
  ".cdk-folha__conta",
  ".cda-pro-indice__pos",
  ".cda-pro-indice__conta",
  ".cda-cat-pos",
  ".cda-cat-ordem__pos",
  ".cda-can-nomes__conta",
  ".cda-can-codigo__valor",
  ".cda-tra-passos__numero",
  ".cda-tra-item__numero",
];
const ENTRELINHAS = new Set([
  "var(--ros-leading-heading)",
  "var(--ros-leading-tight)",
  "var(--cdk-leading-texto, 1.4)",
  "var(--cdk-leading-campo, 1.25)",
  "inherit",
]);
const ENTRELINHA_DO_PASSO = "var(--cdk-alvo, 2.75rem)";
const PASSO = [".cdf-stepper output", ".cdf-stepper input"];
const ESPACAMENTOS = new Set(["-0.015em", "var(--ros-tracking-body)", "inherit"]);
const ESPACAMENTO_DO_OLHO = "0.04em";
const RAIOS = new Set([
  "var(--ros-radius-xs)",
  "var(--ros-radius-sm)",
  "var(--ros-radius-md)",
  "var(--ros-radius-lg)",
  "var(--ros-radius-pill)",
  "0",
  "50%",
  "inherit",
]);
/* As pecas cdm- do painel (entram na regua); toda outra .cdm-* e espelho da loja. A .cdm-pilha (a
   pilha de icones da faixa recolhida) e a .cdm-troca (o embrulho do objeto que troca, ColunaDaCasa)
   sao do painel: o K-base as passa a token na onda 1. */
const PAINEL_CDM = [
  ".cdm-cabeca",
  ".cdm-recolhida",
  ".cdm-quem",
  ".cdm-alcance",
  ".cdm-objeto",
  ".cdm-maior",
  ".cdm-folha-celular",
  ".cdm-icone",
  ".cdm-pilha",
  ".cdm-troca",
];
const RAIZES = ["cdk-pop", "cdm-folha-celular", "cdm-maior"];
/* O GuidedRecipeDialog do Estoque (PassoAPasso.tsx): copia inventory-workbench.css e fica como no Estoque. */
const PELE_DO_ESTOQUE = /^\.cda-cus-passo-folha(?![\w-])/;
const RAIZ_DA_PELE = "cda-cus-passo-folha";
/* A medida abaixo de 1rem, cada uma com o seu valor e os seus seletores. */
const MIUDA = [
  {
    nome: "barra de 3",
    valor: 0.1875,
    seletores: [
      ".cdk-navi.is-on::before",
      ".cdk-parts__item.is-on::before",
      ".cda-pro-indice__item.is-on::before",
      ".cdk-prow--naoVende::before",
      ".cdk-ph__barra",
      ".cda-ed-casa__barra",
      ".cdk-undo__fuse",
    ],
  },
  { nome: "traco de 2", valor: 0.125, seletores: [".cda-can-corte", ".cda-sab-disco::after", ".cdk-prow__nome::after"] },
  { nome: "ponto de 8", valor: 0.5, seletores: [".cda-can-ponto", ".cdf-fst--sujo::before"] },
  { nome: "alca de 4", valor: 0.25, seletores: [".cdm-folha-celular__alca::before"], so: /^(?:min-|max-)?(?:height|block-size)$/ },
  { nome: "ponto que voa", valor: 0.75, seletores: [".cdk-fly"] },
];
/* Os degraus de peca de 1 a 6rem (20, 24, 32, 56, 68, 72); 44 e 52 so pelas variaveis do alvo. */
const DEGRAUS = new Set([1.25, 1.5, 2, 3.5, 4.25, 4.5]);
const ESPACO_TOKEN = /^var\(--ros-space-(?:1|2|3|4|5|6|8|10|12)\)$/;
const NEGATIVA_DE_LINHA = /^calc\(\s*-1\s*\*\s*var\(--ros-space-(?:1|2|3|4|5|6|8|10|12)\)\s*\)$/;
/* A margem que devolve o alvo de 44 (regua unica 4.1): -(44 - linha) / 2, para cima a 1/16 rem. */
const NEGATIVA_DO_ALVO = new Set(["-0.875rem", "-0.8125rem", "-0.625rem"]);
/* O valor inteiro do termo: 44 e 52 literais, o token cru e a variavel sem reserva. */
const ALVO_LITERAL = /^(?:2\.75rem|3\.25rem|44px|52px|var\(--ros-control-(?:md|lg)\)|var\(--cdk-alvo(?:-lg)?\))$/;
const SEM_RESERVA = /var\(\s*--cdk-(?:alvo|alvo-lg|leading-texto|leading-campo)\s*\)/;
/* As excecoes nomeadas de espaco (secao 4.6 e 7). */
const PRIMEIRA_LINHA_DO_TITULO = "calc((var(--cdk-alvo-lg, 3.25rem) - 1lh) / 2)";
const PRIMEIRA_LINHA_DA_NOTA = "calc((1lh - 1rem) / 2)";
const RISCO_DO_PAUSADO = "calc(0.61em - 1px)";
const TOPO_DA_CASCA = "var(--ros-shell-topbar-h, 0px)";
const ATOMOS_DO_CALC = /var\(--ros-space-(?:1|2|3|4|5|6|8|10|12)\)|var\(--cdk-alvo, 2\.75rem\)|var\(--cdk-alvo-lg, 3\.25rem\)|env\(safe-area-inset-(?:top|right|bottom|left), 0px\)/g;

const PROPS_DE_ESPACO = /^(?:padding(?:-[a-z-]+)?|gap|row-gap|column-gap|grid-gap|margin(?:-[a-z-]+)?|inset(?:-[a-z-]+)?|top|right|bottom|left)$/;
const PROPS_DE_POSICAO = /^(?:inset(?:-[a-z-]+)?|top|right|bottom|left)$/;
const PROPS_DE_ALVO = /^(?:height|min-height|block-size|min-block-size|width|min-width|inline-size|min-inline-size)$/;
const TRILHAS = /^grid-(?:template|auto)-(?:rows|columns)$/;
const TRILHAS_DE_FILEIRA = /^grid-(?:template|auto)-rows$/;
const PROPS_DE_MEDIDA = /^(?:min-|max-)?(?:inline-size|block-size|width|height)$/;
const PROPS_DE_RAIO = /^border(?:-[a-z]+)*-radius$/;
const PROPS_DE_PX = /^(?:font-size|line-height|letter-spacing|padding(?:-[a-z-]+)?|gap|row-gap|column-gap|border(?:-[a-z]+)*-radius|height|min-height|width|min-width|inline-size|block-size|min-inline-size|min-block-size|margin(?:-[a-z-]+)?|inset(?:-[a-z-]+)?|top|right|bottom|left|grid-template-rows|grid-auto-rows)$/;

/* A declaracao das 4 variaveis e o negrito (regras "declaracao" e "negrito", em casa-kit.css). */
const RAIZES_DA_DECLARACAO = ".cdk-root, .cdk-pop, .cdm-folha-celular, .cdm-maior";
const DECLARACAO = {
  "--cdk-alvo": "max(2.75rem, var(--ros-control-md))",
  "--cdk-alvo-lg": "max(3.25rem, var(--ros-control-lg))",
  "--cdk-leading-texto": "1.4",
  "--cdk-leading-campo": "1.25",
};
/* Um seletor por tag (strong e b), com o escopo em :where e o espelho de fora:
   o `:is(strong, b)` de antes caia no balde universal (contrato css-style-cost). */
const NEGRITO = [
  ":where(.cdk-root, .cdk-pop, .cdm-folha-celular, .cdm-maior) strong:not([data-espelho] *)",
  ":where(.cdk-root, .cdk-pop, .cdm-folha-celular, .cdm-maior) b:not([data-espelho] *)",
];

/* TSX: a tabela de cada foto e o disco (regra "foto"). */
const TABELA_DA_FOTO = { FotoMini: [56, 44], SemFoto: [56, 44, 168, 270, 120], FotoDoSabor: [44, 56], DiscoDaPizza: [112, 160] };
const TIPO_DA_FOTO = { FotoMiniProps: "FotoMini", FotoDoSaborProps: "FotoDoSabor", SemFotoProps: "SemFoto" };
const ICONES = new Set(["16", "20", "24"]);
const MEDIDA_NO_TEXTO = /(?<![\w.$-])-?\d*\.?\d+(?:px|rem)\b/g;
const ESTILO_DE_LETRA = /\b(?:fontSize|fontWeight|lineHeight|letterSpacing|borderRadius|fontVariationSettings)\s*:/;
const RAIOS_DO_GUARDADO = new Set(["var(--ros-radius-sm)", "var(--ros-radius-md)"]);
/* Os arquivos de desenho e de espelho (secao 7): a medida deles e desenho ou e a da peca espelhada. */
const DESENHO = new Set(["pecas/SemFoto.tsx", "areas/sabores/DiscoDaPizza.tsx", "areas/sabores/PizzaDoCliente.tsx"]);
const ESPELHO_TSX = new Set(["coluna/CartaoDoBalcao.tsx"]);
const ESQUELETOS_DO_ESPELHO = "coluna/ColunaDaCasa.tsx";
const COM_ESTILO_INLINE = new Set(["pecas/SemFoto.tsx", "areas/sabores/DiscoDaPizza.tsx"]);
const GUARDADO = "pecas/LugarGuardado.tsx";

// ---- leitura -------------------------------------------------------------------

const normal = (texto) => texto.replace(/\s+/g, " ").trim();
const semEspaco = (texto) => texto.replace(/\s+/g, "");

/* Tira o miolo de :not(...): o que o seletor exclui nao diz quem ele pinta. */
function semNot(seletor) {
  let saida = "";
  for (let i = 0; i < seletor.length; i++) {
    if (seletor.startsWith(":not(", i)) {
      let nivel = 0;
      let j = i + 4;
      for (; j < seletor.length; j++) {
        if (seletor[j] === "(") nivel++;
        else if (seletor[j] === ")" && --nivel === 0) break;
      }
      i = j;
      continue;
    }
    saida += seletor[i];
  }
  return saida;
}

function doEspelho(seletor) {
  const pinta = semNot(seletor);
  if (/\[data-espelho\]|\.sfs|\.sfx-/.test(pinta)) return true;
  if (/\.cdk-summary__disco(?![\w-])/.test(pinta)) return true;
  const classes = pinta.match(/\.cdm-[\w-]+/g) ?? [];
  return classes.some((classe) => !PAINEL_CDM.some((peca) => classe === peca || classe.startsWith(`${peca}__`) || classe.startsWith(`${peca}--`)));
}

/* O seletor e um dos nomeados: igual, ou o nomeado no fim (dentro de outro). */
function nomeado(seletor, lista) {
  const s = normal(seletor.replace(/\s*>\s*/g, " "));
  return lista.some((nome) => s === nome || s.endsWith(` ${nome}`));
}
const todosNomeados = (seletores, lista) => seletores.length > 0 && seletores.every((seletor) => nomeado(seletor, lista));

/* Os termos de um valor, separados por espaco fora de parenteses e colchetes. */
function termos(valor) {
  const saida = [];
  let nivel = 0;
  let atual = "";
  for (const c of valor) {
    if (c === "(" || c === "[") nivel++;
    else if (c === ")" || c === "]") nivel--;
    if (nivel === 0 && /\s/.test(c)) {
      if (atual) saida.push(atual);
      atual = "";
    } else atual += c;
  }
  if (atual) saida.push(atual);
  return saida;
}

/* Cada termo de uma trilha de grade, com minmax(), fit-content() e repeat() abertos (o 1o argumento do repeat e a conta). */
function termosDaTrilha(valor) {
  const saida = [];
  for (const termo of termos(valor)) {
    if (/^\[[\s\S]*\]$/.test(termo)) continue;
    const funcao = /^(minmax|fit-content|repeat)\(([\s\S]*)\)$/.exec(termo);
    if (!funcao) {
      saida.push(termo);
      continue;
    }
    const argumentos = dividir(funcao[2], ",");
    for (const argumento of funcao[1] === "repeat" ? argumentos.slice(1) : argumentos) saida.push(...termosDaTrilha(argumento));
  }
  return saida;
}

/* O valor em rem de um termo literal (rem ou px), ou null. */
function emRem(termo) {
  const achado = /^(-?\d*\.?\d+)(rem|px)$/.exec(termo);
  if (!achado) return null;
  return achado[2] === "px" ? Number(achado[1]) / 16 : Number(achado[1]);
}

/* calc so com os tokens de espaco, o alvo e a borda do aparelho (e numeros puros de conta). */
function calcDeTokens(termo) {
  if (!/^calc\(/.test(termo)) return false;
  const resto = termo.replace(/\s*,\s*/g, ", ").replace(ATOMOS_DO_CALC, "X");
  return resto.includes("X") && /^calc\([\sX+\-*/().\d]*\)$/.test(resto);
}

const limpar = (valor) => normal(valor.replace(/!important\s*$/i, ""));

// ---- a regua no CSS --------------------------------------------------------------

/*
 * Cada regra fora do espelho e da pele do Estoque, cada declaracao contra a
 * tabela da regua. Devolve os erros (cada um com o nome da regra na frente,
 * "regra: seletor { propriedade: valor }") e quantas declaracoes viu por
 * propriedade (a sanidade da catraca).
 */
export function lerRegua(css) {
  const erros = [];
  const contagem = {};
  for (const { seletores, declaracoes } of lerFolha(css).regras) {
    const vigiados = seletores.filter((seletor) => !doEspelho(seletor) && !PELE_DO_ESTOQUE.test(seletor.trim()));
    if (!vigiados.length) continue;
    const recorte = declaracoes.some(([p, v]) => p === "clip-path" && /inset\(\s*50%\s*\)/.test(v));
    const caixaAlta = declaracoes.some(([p, v]) => p === "text-transform" && /uppercase/.test(v));
    const quem = vigiados.join(", ");
    const erro = (regra, propriedade, valor) => erros.push(`${regra}: ${quem} { ${propriedade}: ${valor} }`);
    const todos = (lista) => todosNomeados(vigiados, lista);
    const terminaEm = (fim) => vigiados.every((seletor) => normal(seletor).endsWith(fim));
    for (const [propriedade, cru] of declaracoes) {
      const valor = limpar(cru);
      contagem[propriedade] = (contagem[propriedade] ?? 0) + 1;

      if (SEM_RESERVA.test(valor)) erro("reserva", propriedade, valor);

      if (propriedade === "font-size" && !LETRA.has(valor)) erro("letra-tamanho", propriedade, valor);
      if (propriedade === "font" && valor !== "inherit") erro("letra-atalho", propriedade, valor);
      if (propriedade === "font-weight" && !PESOS.has(valor)) erro("letra-peso", propriedade, valor);
      if (propriedade === "font-variation-settings") erro("letra-peso", propriedade, valor);
      if (propriedade === "font-family" && !FACES.has(valor) && !(valor === FACE_MONO && todos(MONO))) erro("letra-face", propriedade, valor);
      if (propriedade === "line-height" && !ENTRELINHAS.has(valor) && !(valor === ENTRELINHA_DO_PASSO && todos(PASSO))) erro("entrelinha", propriedade, valor);
      if (propriedade === "letter-spacing" && !ESPACAMENTOS.has(valor) && !(valor === ESPACAMENTO_DO_OLHO && caixaAlta)) {
        erro("espacamento-de-letra", propriedade, valor);
      }
      if (PROPS_DE_RAIO.test(propriedade) && termos(valor.replace(/\//g, " ")).some((termo) => !RAIOS.has(termo))) erro("raio", propriedade, valor);

      if (PROPS_DE_ALVO.test(propriedade) && ALVO_LITERAL.test(valor)) erro("alvo", propriedade, valor);
      if (TRILHAS.test(propriedade) && termosDaTrilha(valor).some((termo) => ALVO_LITERAL.test(termo))) erro("alvo", propriedade, valor);

      const degrauErrado = (termo) => {
        const rem = /^\d*\.?\d+rem$/.test(termo) ? emRem(termo) : null;
        return rem !== null && rem >= 1 && rem <= 6 && rem !== 2.75 && rem !== 3.25 && !DEGRAUS.has(rem);
      };
      if (PROPS_DE_ALVO.test(propriedade) && degrauErrado(valor)) erro("degraus-de-peca", propriedade, valor);
      if (TRILHAS_DE_FILEIRA.test(propriedade) && termosDaTrilha(valor).some(degrauErrado)) erro("degraus-de-peca", propriedade, valor);

      if (PROPS_DE_MEDIDA.test(propriedade)) {
        const rem = emRem(valor);
        if (rem !== null && rem > 0 && rem < 1) {
          const doRecorte = recorte && (valor === "1px" || valor === "0.0625rem");
          const daLista = MIUDA.some((miuda) => miuda.valor === rem && (!miuda.so || miuda.so.test(propriedade)) && todos(miuda.seletores));
          if (!doRecorte && !daLista) erro("medida-miuda", propriedade, valor);
        }
      }

      if (PROPS_DE_ESPACO.test(propriedade)) {
        for (const [regra, termo] of errosDeEspaco(propriedade, valor, { recorte, todos, terminaEm, vigiados })) erro(regra, propriedade, termo === valor ? valor : `${valor} (${termo})`);
      }

      if (propriedade === "text-overflow" && /ellipsis/.test(valor)) erro("corte", propriedade, valor);
      if (/^(?:-webkit-)?line-clamp$/.test(propriedade) && !/^(?:none|unset|initial)$/.test(valor)) erro("corte", propriedade, valor);
      if (propriedade === "display" && /-webkit-box/.test(valor)) erro("corte", propriedade, valor);
      if (propriedade === "hyphens" && valor === "auto") erro("corte", propriedade, valor);
      if (propriedade === "word-break" && /break-(?:all|word)/.test(valor)) erro("corte", propriedade, valor);
      if (/^(?:overflow-wrap|word-wrap)$/.test(propriedade) && valor === "break-word") erro("corte", propriedade, valor);

      if (PROPS_DE_PX.test(propriedade)) {
        let semExcecao = valor.replace(/env\([^)]*\)/g, "").split(TOPO_DA_CASCA).join("").split(RISCO_DO_PAUSADO).join("");
        if (recorte) semExcecao = termos(semExcecao).filter((termo) => !/^-?1px$/.test(termo)).join(" ");
        if (/(?<![\w.$-])-?\d*\.?\d+px\b/.test(semExcecao)) erro("px", propriedade, valor);
      }

      if (propriedade === "display" && valor === "none" && vigiados.some(escondeACabeca)) erro("cabeca", propriedade, valor);
    }
  }
  return { erros: [...new Set(erros)], contagem };
}
export const errosDaRegua = (css) => lerRegua(css).erros;

/* Respiro, vao, margem e posicao: cada termo contra o espaco da regua. */
function errosDeEspaco(propriedade, valor, { recorte, todos, terminaEm, vigiados }) {
  const margem = propriedade.startsWith("margin");
  const posicao = PROPS_DE_POSICAO.test(propriedade);
  /* As excecoes nomeadas, pelo valor inteiro. */
  if (propriedade === "padding-block" && valor === PRIMEIRA_LINHA_DO_TITULO && terminaEm(".cdk-ahead__titulo")) return [];
  if (propriedade === "margin-block-start" && valor === PRIMEIRA_LINHA_DA_NOTA && terminaEm(".cdk-note__icon")) return [];
  if (propriedade === "top" && valor === RISCO_DO_PAUSADO && todos([".cdk-prow__nome::after"])) return [];
  if ((propriedade === "top" || propriedade === "inset-block-start") && valor === TOPO_DA_CASCA) return [];
  const lista = termos(valor);
  const bloco = (i) => {
    if (/^(?:margin|padding|inset)-block(?:-start|-end)?$|^(?:margin|padding)-(?:top|bottom)$|^(?:top|bottom)$/.test(propriedade)) return true;
    if (/^(?:margin|padding|inset)$/.test(propriedade)) return i === 0 || i === 2;
    return false;
  };
  const doDisco = (termo) =>
    /^\d*\.?\d+%$/.test(termo) &&
    ((/^padding-inline/.test(propriedade) && vigiados.every((seletor) => /\.cda-sab-disco__metade--(?:esq|dir)(?![\w-])/.test(seletor) && !/\.cda-sab-disco__inicial/.test(seletor))) ||
      (/^margin-inline/.test(propriedade) && todos([".cda-sab-disco__inicial"])));
  const saida = [];
  lista.forEach((termo, i) => {
    if (termo === "0" || termo === "auto" || termo === "inherit" || ESPACO_TOKEN.test(termo)) return;
    if (recorte && margem && /^-(?:1px|0\.0625rem)$/.test(termo)) return;
    if (NEGATIVA_DO_ALVO.has(termo)) {
      if (margem && bloco(i)) return;
      if (posicao && bloco(i) && vigiados.every((seletor) => normal(seletor).endsWith("::before"))) return;
    }
    if (NEGATIVA_DE_LINHA.test(termo)) {
      if (margem && bloco(i)) saida.push(["margem-negativa", termo]);
      return;
    }
    if (posicao && /^-?\d*\.?\d+%$/.test(termo)) return;
    if (doDisco(termo)) return;
    if (calcDeTokens(termo)) return;
    saida.push([margem && bloco(i) && termo.startsWith("-") ? "margem-negativa" : "espaco", termo]);
  });
  return saida;
}

/* display: none na linha de baixo da cabeca, em `.cdk-ahead p` ou num filho sem classe da .cdk-ahead. */
function escondeACabeca(seletor) {
  const lista = compostos(normal(semNot(seletor)));
  const ultimo = lista[lista.length - 1] ?? "";
  if (/\.cdk-ahead__abaixo(?![\w-])/.test(ultimo)) return true;
  const pai = lista[lista.length - 2] ?? "";
  return /\.cdk-ahead(?![\w-])/.test(pai) && !/[.[]/.test(ultimo);
}

/* O bloco cru (com as variaveis) de um seletor, onde quer que more (tambem dentro de @layer/@media). */
function blocosCrus(css, alvo) {
  const saida = [];
  const visitar = (texto) => {
    for (const { preludio, bloco } of partes(texto).filhos) {
      if (semEspaco(preludio) === semEspaco(alvo)) saida.push(bloco);
      if (preludio.startsWith("@") && !/keyframes/i.test(preludio)) visitar(bloco);
    }
  };
  visitar(semComentariosCss(css));
  return saida;
}

/* As regras "declaracao" e "negrito" (so em casa-kit.css). */
export function errosDoKit(css) {
  const erros = [];
  const blocos = blocosCrus(css, RAIZES_DA_DECLARACAO);
  const variaveis = {};
  for (const bloco of blocos) {
    for (const linha of dividir(partes(bloco).soltas, ";")) {
      const doisPontos = linha.indexOf(":");
      if (doisPontos > 0) variaveis[linha.slice(0, doisPontos).trim()] = normal(linha.slice(doisPontos + 1));
    }
  }
  if (!blocos.length) erros.push(`declaracao: falta o bloco "${RAIZES_DA_DECLARACAO}" com as 4 variaveis`);
  else {
    for (const [nome, valor] of Object.entries(DECLARACAO)) {
      if (semEspaco(variaveis[nome] ?? "") !== semEspaco(valor)) erros.push(`declaracao: ${nome} e "${variaveis[nome] ?? "(ausente)"}", a regua manda "${valor}"`);
    }
  }
  const regras = lerFolha(css).regras;
  for (const alvo of NEGRITO) {
    const negrito = regras.some(
      ({ seletores, declaracoes }) => seletores.some((seletor) => semEspaco(seletor) === semEspaco(alvo)) && declaracoes.some(([p, v]) => p === "font-weight" && limpar(v) === "700"),
    );
    if (!negrito) erros.push(`negrito: falta "${alvo} { font-weight: 700 }"`);
  }
  return erros;
}

// ---- a regua no TSX --------------------------------------------------------------

const semComentariosTs = (codigo) => codigo.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");

function fimDaString(texto, inicio) {
  const aspa = texto[inicio];
  for (let i = inicio + 1; i < texto.length; i++) {
    if (texto[i] === "\\") i++;
    else if (texto[i] === aspa) return i;
  }
  return texto.length;
}

function fimDasChaves(texto, abre, porta = "{", fecha = "}") {
  let nivel = 0;
  for (let i = abre; i < texto.length; i++) {
    const c = texto[i];
    if (c === '"' || c === "'" || c === "`") {
      i = fimDaString(texto, i);
      continue;
    }
    if (c === porta) nivel++;
    else if (c === fecha && --nivel === 0) return i;
  }
  return texto.length;
}

/* As tags JSX de inicial maiuscula, com os atributos do nivel de fora ({ expr } ou { texto }). */
function tagsJsx(texto) {
  const saida = [];
  const abre = /<([A-Z][\w.]*)/g;
  for (let achado = abre.exec(texto); achado; achado = abre.exec(texto)) {
    if (/[\w$)\]]/.test(texto[achado.index - 1] ?? "")) continue;
    const atributos = {};
    let i = achado.index + achado[0].length;
    let fim = -1;
    while (i < texto.length) {
      const c = texto[i];
      if (c === ">") {
        fim = i;
        break;
      }
      if (c === "/" && texto[i + 1] === ">") {
        fim = i + 1;
        break;
      }
      if (c === "{") {
        i = fimDasChaves(texto, i) + 1;
        continue;
      }
      const nome = /^[\w:-]+/.exec(texto.slice(i, i + 64));
      if (!nome) {
        i++;
        continue;
      }
      i += nome[0].length;
      if (texto[i] !== "=") {
        atributos[nome[0]] = { vazio: true };
        continue;
      }
      i++;
      if (texto[i] === "{") {
        const f = fimDasChaves(texto, i);
        atributos[nome[0]] = { expr: texto.slice(i + 1, f).trim() };
        i = f + 1;
      } else if (texto[i] === '"' || texto[i] === "'") {
        const f = fimDaString(texto, i);
        atributos[nome[0]] = { texto: texto.slice(i + 1, f) };
        i = f + 1;
      }
    }
    if (fim >= 0) saida.push({ nome: achado[1], atributos, inicio: achado.index, fim });
  }
  return saida;
}

/* Tira os parenteses de fora quando eles se fecham um no outro. */
function semParenteses(expr) {
  let e = expr.trim();
  while (e.startsWith("(") && fimDasChaves(e, 0, "(", ")") === e.length - 1) e = e.slice(1, -1).trim();
  return e;
}

/* Os numeros que um literal ou um ternario so de literais pode dar; null para qualquer outra expressao. */
function ramos(expr) {
  const e = semParenteses(expr);
  if (/^\d+$/.test(e)) return [Number(e)];
  const ehTernario = (i) => e[i] === "?" && e[i + 1] !== "?" && e[i + 1] !== "." && e[i - 1] !== "?";
  let nivel = 0;
  let pergunta = -1;
  for (let i = 0; i < e.length; i++) {
    const c = e[i];
    if (c === '"' || c === "'" || c === "`") i = fimDaString(e, i);
    else if ("([{".includes(c)) nivel++;
    else if (")]}".includes(c)) nivel--;
    else if (nivel === 0 && ehTernario(i)) {
      pergunta = i;
      break;
    }
  }
  if (pergunta < 0) return null;
  let profundo = 0;
  let doisPontos = -1;
  nivel = 0;
  for (let i = pergunta + 1; i < e.length; i++) {
    const c = e[i];
    if (c === '"' || c === "'" || c === "`") i = fimDaString(e, i);
    else if ("([{".includes(c)) nivel++;
    else if (")]}".includes(c)) nivel--;
    else if (nivel === 0 && ehTernario(i)) profundo++;
    else if (nivel === 0 && c === ":") {
      if (profundo === 0) {
        doisPontos = i;
        break;
      }
      profundo--;
    }
  }
  if (doisPontos < 0) return null;
  const sim = ramos(e.slice(pergunta + 1, doisPontos));
  const nao = ramos(e.slice(doisPontos + 1));
  return sim && nao ? [...sim, ...nao] : null;
}

/* Os corpos dos tipos ...Props do arquivo ({ nome, corpo }). */
function tiposDeProps(texto) {
  const saida = [];
  const declara = /(?:\btype\s+(\w+Props)\s*=\s*|\binterface\s+(\w+Props)\b[^{]*)\{/g;
  for (let achado = declara.exec(texto); achado; achado = declara.exec(texto)) {
    const abre = achado.index + achado[0].length - 1;
    saida.push({ nome: achado[1] ?? achado[2], corpo: texto.slice(abre + 1, fimDasChaves(texto, abre)) });
  }
  return saida;
}

/* A uniao declarada de uma prop num corpo de tipo: os numeros, [] se nao for so de literais, null se nao achou. */
function uniaoDaProp(corpo, prop) {
  const achado = new RegExp(`(?:^|[\\s;,{])${prop}\\??\\s*:\\s*([^;,\\n}]+)`).exec(corpo);
  if (!achado) return null;
  const partesDaUniao = achado[1].split("|").map((parte) => parte.trim()).filter(Boolean);
  return partesDaUniao.every((parte) => /^\d+$/.test(parte)) ? partesDaUniao.map(Number) : [];
}

/* Tira do texto o que nao e medida de peca: consulta de midia, margem do observador e a reserva do alvo. */
function semForaDoLiteral(texto) {
  let saida = texto.replace(/var\(--cdk-alvo(?:-lg)?,\s*(?:2\.75|3\.25)rem\)/g, "var()");
  saida = saida.replace(/\brootMargin\s*:\s*(["'`])[^"'`]*\1/g, "rootMargin: ''");
  const chamada = /\b(?:matchMedia|confere)\(/g;
  let limpo = "";
  let desde = 0;
  for (let achado = chamada.exec(saida); achado; achado = chamada.exec(saida)) {
    const abre = achado.index + achado[0].length - 1;
    const fecha = fimDasChaves(saida, abre, "(", ")");
    limpo += saida.slice(desde, abre + 1);
    desde = fecha;
    chamada.lastIndex = Math.max(chamada.lastIndex, fecha);
  }
  return limpo + saida.slice(desde);
}

/*
 * Icone, foto (com a leitura dos tipos), literal de medida, estilo inline e
 * portal pelo literal de raiz. `arquivo` e o caminho a partir de casa/ (as
 * excecoes nomeadas sao por arquivo). A regra "foto" so liga na onda 3.
 */
export function errosDoTsx(codigo, arquivo, { foto = true } = {}) {
  if (ESPELHO_TSX.has(arquivo)) return [];
  let texto = semComentariosTs(codigo);
  const erros = [];
  const erro = (regra, detalhe) => erros.push(`${regra}: ${arquivo}: ${detalhe}`);
  /* Os esqueletos dos objetos espelhados da coluna seguem a peca espelhada. */
  if (arquivo === ESQUELETOS_DO_ESPELHO) {
    for (const tag of tagsJsx(texto).filter((t) => t.nome === "Guardado" || t.nome === "Skeleton").reverse()) {
      texto = texto.slice(0, tag.inicio) + texto.slice(tag.fim + 1);
    }
  }
  const tags = tagsJsx(texto);

  for (const tag of tags) {
    const tamanho = tag.atributos.size;
    if (tamanho?.expr !== undefined && !ICONES.has(tamanho.expr)) erro("icone", `<${tag.nome} size={${tamanho.expr}}>`);
  }

  if (foto) {
    for (const tag of tags) {
      const tabela = TABELA_DA_FOTO[tag.nome];
      const tamanho = tag.atributos.tamanho;
      if (!tabela || tamanho?.expr === undefined) continue;
      const expr = tamanho.expr;
      let numeros = ramos(expr);
      if (!numeros && /^[A-Za-z_$][\w$]*$/.test(expr)) {
        const tipada = tiposDeProps(texto)
          .map(({ corpo }) => uniaoDaProp(corpo, expr))
          .find((uniao) => uniao !== null);
        if (tipada !== undefined) numeros = tipada.length ? tipada : null;
        else {
          const constante = new RegExp(`\\bconst\\s+${expr}\\s*=\\s*([^;\\n]+)`).exec(texto);
          numeros = constante ? ramos(constante[1]) : null;
        }
      }
      if (!numeros || numeros.some((n) => !tabela.includes(n))) erro("foto", `<${tag.nome} tamanho={${expr}}> (a tabela e ${tabela.join(", ")})`);
    }
    for (const { nome, corpo } of tiposDeProps(texto)) {
      const componente = TIPO_DA_FOTO[nome];
      if (!componente) continue;
      const uniao = uniaoDaProp(corpo, "tamanho");
      if (uniao === null) continue;
      if (!uniao.length || uniao.some((n) => !TABELA_DA_FOTO[componente].includes(n))) erro("foto", `${nome}.tamanho fora da tabela (${TABELA_DA_FOTO[componente].join(" | ")})`);
    }
  }

  if (!DESENHO.has(arquivo) && arquivo !== GUARDADO) {
    for (const achado of semForaDoLiteral(texto).matchAll(MEDIDA_NO_TEXTO)) erro("literal-de-tamanho-no-tsx", achado[0]);
  }

  for (const tag of tags) {
    const estilo = tag.atributos.style?.expr;
    if (estilo && !COM_ESTILO_INLINE.has(arquivo) && ESTILO_DE_LETRA.test(estilo)) erro("estilo-inline", `<${tag.nome} style={${normal(estilo)}}>`);
  }
  if (arquivo === GUARDADO) {
    for (const tag of tags) {
      const raio = tag.atributos.radius;
      if (!raio) continue;
      if (raio.texto !== undefined && !RAIOS_DO_GUARDADO.has(raio.texto)) erro("estilo-inline", `<${tag.nome} radius="${raio.texto}">`);
      if (raio.expr !== undefined) {
        const literal = /^(["'`])([\s\S]*)\1$/.exec(raio.expr);
        if (/^-?[\d.]+$/.test(raio.expr) || (literal && !RAIOS_DO_GUARDADO.has(literal[2]))) erro("estilo-inline", `<${tag.nome} radius={${raio.expr}}>`);
      }
    }
    const tabelaDoRaio = /\bRAIO\b[^=]*=\s*\{([^}]*)\}/.exec(texto);
    for (const [, , valor] of (tabelaDoRaio?.[1] ?? "").matchAll(/:\s*(["'`])([^"'`]*)\1/g)) {
      if (!RAIOS_DO_GUARDADO.has(valor)) erro("estilo-inline", `RAIO com "${valor}" (so var(--ros-radius-sm) ou var(--ros-radius-md))`);
    }
    for (const [, valor] of (tabelaDoRaio?.[1] ?? "").matchAll(/:\s*(-?[\d.]+)\s*[,}]?/g)) erro("estilo-inline", `RAIO com ${valor} (o formato e o token)`);
  }

  if (/\bcreatePortal\s*\(/.test(texto)) {
    const raiz = [...RAIZES, RAIZ_DA_PELE].some((classe) => new RegExp(`["'\`][^"'\`]*(?<![\\w-])${classe}(?![\\w-])`).test(texto));
    if (!raiz) erro("portais", `createPortal sem o literal de uma raiz (${RAIZES.join(", ")})`);
  }
  return [...new Set(erros)];
}

// ---- os casos de prova (o que cada regra tem de reprovar e de deixar passar) ------

const CSS_QUE_REPROVA = [
  ".cdk-x { font-size: 0.875rem }",
  ".cdk-x { font-size: 14px }",
  ".cdk-x { font-size: var(--ros-text-lg) }",
  ".cdk-x { font: 700 1rem/1.2 var(--ros-font-ui) }",
  ".cdk-x { font-weight: 650 }",
  ".cdk-x { font-variation-settings: 'wght' 650 }",
  ".cdk-x { font-family: var(--ros-font-mono) }",
  ".cdk-x { line-height: 1.35 }",
  ".cdk-x { line-height: var(--cdk-leading-texto) }",
  ".cdk-x { letter-spacing: 0.08em }",
  ".cdk-x { letter-spacing: 0 }",
  ".cdk-x { border-radius: 0.8125rem }",
  ".cdk-x { border-start-start-radius: 14px }",
  ".cdk-x { min-height: 2.75rem }",
  ".cdk-x { min-height: var(--ros-control-md) }",
  ".cdk-x { min-height: var(--cdk-alvo) }",
  ".cdk-x { block-size: 2.875rem }",
  ".cdk-x { padding: 0.375rem 0.625rem }",
  ".cdk-x { padding: 0.5rem }",
  ".cdk-x { gap: 0.125rem }",
  ".cdk-x { gap: var(--cdk-gap) }",
  ".cdk-x { margin-block: -0.75rem }",
  ".cdk-x { margin-block: -0.375rem 0 }",
  ".cdk-x { margin: -0.25rem 0 }",
  ".cdk-x { text-overflow: ellipsis }",
  ".cdk-x { -webkit-line-clamp: 2 }",
  ".cdk-x { word-break: break-word }",
  ".cdk-x { inline-size: 3px }",
  ".cdk-x { @container cdk (max-width: 1239px) { & h2 { font-size: 1.5rem } } }",
  ".cdm-alcance__nota { font-size: 0.84375rem }",
  ".cdk-x { grid-template-rows: minmax(3.875rem, 1fr) }",
  ".cdk-x { grid-auto-rows: minmax(2.75rem, auto) }",
  ".cda-cus-linha { grid-template-rows: minmax(3.25rem, auto) }",
  ".cdk-x { min-inline-size: 2.5rem }",
  ".cdk-x { inline-size: 0.25rem }",
  ".cdk-x { margin: 0.375rem 0 }",
  ".cdk-x { inset: 0.375rem }",
  ".cdk-x { margin-inline: -0.5rem }",
  "@media (max-height: 799px) { .cdk-ahead p { display: none } }",
  /* Mais um de cada regra que a lista da regua nao cobria sozinha. */
  ".cdk-x { margin-block-start: calc(-1 * var(--ros-space-2)) }",
  ".cdk-x { display: -webkit-box }",
  ".cdk-x { padding-inline: 5% }",
  ".cdk-ahead__abaixo { display: none }",
  ".cdk-ahead > * { display: none }",
  ".cdk-x { letter-spacing: 0.04em }",
  ".cdf-ctl input { line-height: var(--cdk-alvo, 2.75rem) }",
  ".cdk-x { font-family: 'JetBrains Mono', monospace }",
  ".cdk-ph__barra { inline-size: 0.25rem }",
  ".cdk-x { top: calc(0.61em - 1px) }",
  /* Onda 1: a .cdm-pilha e a .cdm-troca sao do painel (nao mais espelho), e a medida delas e vigiada. */
  ".cdm-pilha { margin-top: 0.5rem }",
  ".cdm-troca { gap: 0.75rem }",
  /* O selo de 2a onda passou de 26 a 24 (regua unica 8): a fileira de 26 reprova pelos degraus. */
  ".cdk-wave2-fileira { min-height: 1.625rem }",
];

const CSS_QUE_PASSA = [
  ".cdk-x { font-size: var(--ros-text-sm); font-weight: 700; line-height: var(--cdk-leading-texto, 1.4) }",
  ".cdk-x { font: inherit }",
  ".cdf-ctl--mono input { font-family: var(--ros-font-mono); font-size: var(--ros-text-md) }",
  ".cdf-stepper output { line-height: var(--cdk-alvo, 2.75rem) }",
  ".cdk-nav__label { text-transform: uppercase; letter-spacing: 0.04em }",
  ".cda-tra-olho { font-family: var(--ros-font-ui); letter-spacing: var(--ros-tracking-body) }",
  ".cdk-x { border-radius: var(--ros-radius-pill) }",
  ".cdk-x { border-radius: 0 var(--ros-radius-sm) var(--ros-radius-sm) 0 }",
  ".cdk-x { min-height: var(--cdk-alvo, 2.75rem) }",
  ".cda-ed-painel { inline-size: min(25rem, calc(100vw - 3.25rem)) }",
  ".cdk-x { padding: 0 var(--ros-space-3) 0 var(--ros-space-10) }",
  ".cdk-x { padding-block: var(--ros-space-2) calc(var(--ros-space-2) + env(safe-area-inset-bottom, 0px)) }",
  ".cdk-x { margin-block: -0.875rem }",
  ".cdk-x { position: absolute; inline-size: 1px; block-size: 1px; margin: -1px; clip-path: inset(50%) }",
  ".cdk-ph__barra { block-size: 0.1875rem }",
  ".cdk-x { overflow-wrap: anywhere }",
  ".cdm-celular .cdm-npc__preco b { font-size: 1.1875rem }",
  "[data-espelho] .cdk-x { font-size: 0.8125rem }",
  ".cdk-summary__disco { font-family: var(--ros-font-display); font-size: 0.875rem }",
  ".cda-pro-ladrilho__caixa { grid-template-rows: auto minmax(var(--cdk-alvo, 2.75rem), auto) auto }",
  ".cdk-x { margin: var(--ros-space-2) calc(-1 * var(--ros-space-3)) 0 }",
  ".cda-can-ponto { inline-size: 0.5rem; block-size: 0.5rem }",
  ".cdk-ahead__titulo { padding-block: calc((var(--cdk-alvo-lg, 3.25rem) - 1lh) / 2) }",
  "@media (max-height: 799px) { .cdk-ahead__pergunta { display: none } }",
  ".cda-cus-passo-folha .inv2-pager { gap: 0.375rem; font-size: 0.75rem }",
  ".cda-ini-heroi.cda-ini-heroi .cda-ini-anel b { font-size: var(--ros-text-xl) }",
  /* As outras excecoes nomeadas e os degraus. */
  ".cdk-note__icon { margin-block-start: calc((1lh - 1rem) / 2) }",
  ".cdk-prow__nome::after { top: calc(0.61em - 1px); block-size: 0.125rem }",
  ".cda-ed-bloco__cabeca { position: sticky; top: var(--ros-shell-topbar-h, 0px) }",
  ".cda-sab-disco__metade--esq { padding-inline: 11% }",
  ".cda-sab-disco__metade--dir .cda-sab-disco__inicial { margin-inline: 8% }",
  ".cdm-folha-celular__alca::before { block-size: 0.25rem; inline-size: var(--ros-space-10); translate: -50% -50% }",
  ".cdk-x { top: 50%; inset-inline: 0 }",
  ".cda-pro-nome__abrir::before { inset: -0.8125rem calc(-1 * var(--ros-space-2)) }",
  ".cdk-x { min-block-size: 4.5rem; inline-size: 3.5rem; block-size: 1.5rem }",
  ".cdk-x { grid-template-columns: 12.25rem minmax(0, 1fr); grid-auto-rows: var(--cdk-alvo-lg, 3.25rem) }",
  ".cdk-x { grid-template-columns: repeat(var(--cda-pro-por-linha, 4), minmax(0, 1fr)) }",
  ".cdk-x { gap: var(--ros-space-4) var(--ros-space-3); row-gap: 0 }",
  ".cda-sab-x .cdk-wave2 :is(strong, b):not([data-espelho] *) { font-weight: 700 }",
  /* As pecas da onda 1. A fileira de selos de 2a onda: o degrau de 24. */
  ".cdk-wave2-fileira { display: flex; gap: var(--ros-space-1) var(--ros-space-3); min-width: 0; min-height: 1.5rem }",
  ".cdm-pilha { gap: var(--ros-space-2); margin-top: var(--ros-space-2) }",
  ".cdm-troca { gap: var(--ros-space-3); min-width: 0; min-height: 0 }",
  /* O guardado do modo Fotos: a moldura e o container, a grade de 2/3/4 com vao de 16, e o pe do
     ladrilho guardado de 112 (8 + 44 + 8 + 44 + 8) e de 164 com o pe empilhado. A regra dos degraus
     vale de 1 a 6rem (a peca); 7rem e 10.25rem sao a altura de um bloco de layout, como as trilhas
     de coluna, e passam (regua unica 7, "degraus de peca"). */
  ".cdk-guardado-moldura { min-width: 0; container: cdk-guardado / inline-size }",
  ".cdk-guardado--grade { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ros-space-4) }",
  "@container cdk-guardado (min-width: 53.75rem) { .cdk-guardado--grade { grid-template-columns: repeat(4, minmax(0, 1fr)) } }",
  ".cdk-guardado__ladrilho { min-width: 0; container: cda-lad / inline-size }",
  ".cdk-guardado__caixa::after { content: ''; display: block; block-size: 7rem }",
  "@container cda-lad (max-width: 13.375rem) { .cdk-guardado__caixa::after { block-size: 10.25rem } }",
  /* A frase do erro de campo: a caixa menos o triangulo de 16 e o vao de 8, so por token. */
  ".cdf-field__error > span { min-width: 0; max-inline-size: calc(100% - var(--ros-icon-sm) - var(--ros-space-2)) }",
];

const TSX_QUE_REPROVA = [
  ["<Check size={18} />", "areas/produtos/Caso.tsx"],
  ['<Icone size={18} aria-hidden="true" />', "areas/produtos/Caso.tsx"],
  ["<Camera size={tamanho >= 56 ? 20 : 16} />", "pecas/Caso.tsx"],
  ["<FotoMini tamanho={46} />", "areas/complementos/Caso.tsx"],
  ["<SemFoto tamanho={64} />", "areas/canais/Caso.tsx"],
  ['const faixas = "minmax(3.875rem, 1fr)";', "areas/categorias/ListaDeCategorias.tsx"],
  ["<Skeleton radius={24} />", "pecas/LugarGuardado.tsx"],
  ['const classes = [variante, aberto ? "is-aberto" : ""].join(" ");\nreturn createPortal(<div className={classes} />, document.body);', "pecas/Caso.tsx"],
  ["<FotoDoSabor tamanho={64} />", "areas/sabores/Caso.tsx"],
  ["const altura = medir();\nreturn <FotoMini tamanho={altura} />;", "areas/producao/Caso.tsx"],
  ["export type FotoMiniProps = {\n  tamanho: 64 | 56 | 46 | 44 | 36;\n  url: string | null;\n};", "pecas/FotoMini.tsx"],
  /* Mais um de cada regra. */
  ['<p style={{ fontSize: 14, color: "red" }}>x</p>;\nconst X = () => <Texto style={{ fontWeight: 650 }} />;', "areas/produtos/Caso.tsx"],
  ['const RAIO = { linhas: "1rem", grade: "var(--ros-radius-sm)" };', "pecas/LugarGuardado.tsx"],
  ["<Plus size={tamanho} onClick={() => abrir(1 > 0)} />", "pecas/Caso.tsx"],
  ['const largura = "calc(100% - 2rem)";', "areas/custo/Caso.ts"],
  ["export type SemFotoProps = { nome: string; tamanho: number };", "pecas/SemFoto.tsx"],
  ['const tamanhoDoDisco = modo === "faixa" ? 108 : modo === "celular" ? 160 : 180;\nreturn <DiscoDaPizza tamanho={tamanhoDoDisco} />;', "areas/sabores/PizzaDoCliente.tsx"],
];

const TSX_QUE_PASSA = [
  ["<Check size={16} />", "areas/produtos/Caso.tsx"],
  ['<Icone size={20} aria-hidden="true" />', "areas/produtos/Caso.tsx"],
  ["<FotoMini tamanho={44} />", "areas/complementos/Caso.tsx"],
  ["<SemFoto tamanho={estreito ? 120 : 270} encher />", "areas/produto/LateralDoProduto.tsx"],
  ['const faixas = "minmax(var(--cdk-alvo-lg, 3.25rem), 1fr)";', "areas/categorias/ListaDeCategorias.tsx"],
  [
    'const classes = ["cdk-pop", variante === "cartao" ? "cdk-pop--cartao" : ""].filter(Boolean).join(" ");\nreturn createPortal(<div className={classes} />, document.body);',
    "pecas/PainelPreso.tsx",
  ],
  ['ate959: confere("(max-height: 959px)"),\nlargura: confere(`(max-width: ${LIMITE_DO_CELULAR}px)`),', "casa-largura.ts"],
  ['const observador = new IntersectionObserver(cb, { rootMargin: "600px 0px" });', "areas/custo/use-custo.ts"],
  ['{ root, rootMargin: "-30% 0px -70% 0px", threshold: 0 }', "pecas/EditorDaCasa.tsx"],
  ['{ root, rootMargin: "0px 0px -100% 0px", threshold: 0 }', "pecas/FolhaDaCategoria.tsx"],
  [
    "export type FotoMiniProps = { tamanho: 56 | 44; url: string | null; envio?: { fase: string; porcento: number } | null };\nexport function FotoMini({ tamanho, nome }: FotoMiniProps) {\n  return <SemFoto nome={nome} tamanho={tamanho} encher />;\n}",
    "pecas/FotoMini.tsx",
  ],
  [
    "export type FotoDoSaborProps = {\n  nome: string;\n  tamanho?: 44 | 56;\n};\nfunction FotoDoSaborNoLote({ tamanho = 44, nome }: FotoDoSaborProps) {\n  return <FotoMini tamanho={tamanho} nome={nome} />;\n}",
    "areas/sabores/CelulaDoSabor.tsx",
  ],
  ['export const ITENS = [{ id: "2.remover", fonte: "inv" }];', "inventario-cardapio.ts"],
  /* Mais os do desenho, do guardado e do espelho. */
  ["const INICIAL = { 56: 16, 44: 14, 168: 48, 270: 80, 120: 36 };\nreturn <span style={{ fontSize: `${desenho / 16}rem` }} />;", "pecas/SemFoto.tsx"],
  [
    'const ALTURA = { linhas: "4.5rem", cartoes: "9rem" };\nconst RAIO = { linhas: "var(--ros-radius-sm)", cartoes: "var(--ros-radius-md)", grade: "var(--ros-radius-sm)" };\nreturn <Skeleton height={altura} radius={raio} />;',
    "pecas/LugarGuardado.tsx",
  ],
  ['<Guardado classe="cdm-balcao" largura="100%" altura="6.625rem" raio={20} />', "coluna/ColunaDaCasa.tsx"],
  ["<Store size={18} />", "coluna/CartaoDoBalcao.tsx"],
  ['const tamanhoDoDisco = modo === "faixa" ? 112 : 160;\nreturn <DiscoDaPizza tamanho={tamanhoDoDisco} />;', "areas/sabores/PizzaDoCliente.tsx"],
  ['return createPortal(<div className="cdm-folha-celular" />, document.body);', "coluna/FolhaDoCelular.tsx"],
  ["// <Check size={18} /> e 0.5rem no comentario nao contam\nconst y = 1;", "pecas/Caso.tsx"],
  /* A forma da SegundaOnda (onda 1) e texto, nao medida; o relogio e de 16. */
  [
    'export function SegundaOnda({ rotulo, forma = "bloco" }: SegundaOndaProps) {\n  return forma === "selo" ? <Clock size={16} aria-hidden="true" /> : <span>{rotulo}</span>;\n}\nconst x = <SegundaOnda forma="selo" rotulo="r" />;',
    "pecas/SegundaOnda.tsx",
  ],
];

/* As regras que cada lado da catraca tem de ter reprovado ao menos uma vez. */
const REGRAS_DO_CSS = [
  "letra-tamanho",
  "letra-atalho",
  "letra-peso",
  "letra-face",
  "entrelinha",
  "espacamento-de-letra",
  "raio",
  "alvo",
  "degraus-de-peca",
  "medida-miuda",
  "espaco",
  "margem-negativa",
  "corte",
  "px",
  "reserva",
  "cabeca",
];
const REGRAS_DO_TSX = ["icone", "foto", "literal-de-tamanho-no-tsx", "estilo-inline", "portais"];

test("caso de prova: a regua reprova o que deve e deixa passar o resto (CSS)", () => {
  assert.ok(CSS_QUE_REPROVA.length >= 39 && CSS_QUE_PASSA.length >= 26, "os casos da regua (secao 7) estao todos aqui");
  const vistas = new Set();
  for (const css of CSS_QUE_REPROVA) {
    const erros = errosDaRegua(css);
    assert.ok(erros.length > 0, `devia reprovar: ${css}`);
    for (const erro of erros) vistas.add(erro.slice(0, erro.indexOf(":")));
  }
  for (const css of CSS_QUE_PASSA) assert.deepEqual(errosDaRegua(css), [], `devia passar: ${css}`);
  assert.deepEqual(
    REGRAS_DO_CSS.filter((regra) => !vistas.has(regra)),
    [],
    "regra que nunca reprovou nada nao prova nada",
  );
});

test("caso de prova: a regua reprova o que deve e deixa passar o resto (TSX)", () => {
  assert.ok(TSX_QUE_REPROVA.length >= 11 && TSX_QUE_PASSA.length >= 13, "os casos da regua (secao 7) estao todos aqui");
  const vistas = new Set();
  for (const [codigo, arquivo] of TSX_QUE_REPROVA) {
    const erros = errosDoTsx(codigo, arquivo);
    assert.ok(erros.length > 0, `devia reprovar (${arquivo}): ${codigo}`);
    for (const erro of erros) vistas.add(erro.slice(0, erro.indexOf(":")));
  }
  for (const [codigo, arquivo] of TSX_QUE_PASSA) assert.deepEqual(errosDoTsx(codigo, arquivo), [], `devia passar (${arquivo}): ${codigo}`);
  assert.deepEqual(
    REGRAS_DO_TSX.filter((regra) => !vistas.has(regra)),
    [],
    "regra que nunca reprovou nada nao prova nada",
  );
  /* Com a regra "foto" desligada (ate a onda 3), o resto continua valendo. */
  assert.deepEqual(errosDoTsx("<FotoMini tamanho={46} />", "areas/complementos/Caso.tsx", { foto: false }), []);
  assert.ok(errosDoTsx("<Check size={18} />", "areas/produtos/Caso.tsx", { foto: false }).length > 0);
});

test("caso de prova: a declaracao das 4 variaveis e o negrito em casa-kit.css", () => {
  const certo = [
    "@layer ros-casa {",
    "  .cdk-root, .cdk-pop, .cdm-folha-celular, .cdm-maior {",
    "    --cdk-alvo: max(2.75rem, var(--ros-control-md));",
    "    --cdk-alvo-lg: max(3.25rem, var(--ros-control-lg));",
    "    --cdk-leading-texto: 1.4;",
    "    --cdk-leading-campo: 1.25;",
    "  }",
    "}",
    ":where(.cdk-root, .cdk-pop, .cdm-folha-celular, .cdm-maior) strong:not([data-espelho] *),",
    ":where(.cdk-root, .cdk-pop, .cdm-folha-celular, .cdm-maior) b:not([data-espelho] *) { font-weight: 700 }",
  ].join("\n");
  assert.deepEqual(errosDoKit(certo), []);
  assert.ok(errosDoKit(certo.replace("max(2.75rem, var(--ros-control-md))", "2.75rem")).some((erro) => erro.startsWith("declaracao:")));
  assert.ok(errosDoKit(certo.replace(".cdk-root, .cdk-pop, .cdm-folha-celular, .cdm-maior {", ".cdk-root, .cdk-pop {")).some((erro) => erro.startsWith("declaracao:")));
  assert.ok(errosDoKit(certo.replace("font-weight: 700", "font-weight: 800")).some((erro) => erro.startsWith("negrito:")));
  /* Faltar uma das tags reprova (o b sem o strong, o strong sem o b). */
  assert.ok(errosDoKit(certo.replace(" strong:not([data-espelho] *),\n:where(.cdk-root, .cdk-pop, .cdm-folha-celular, .cdm-maior)", "")).some((erro) => erro.includes(" strong:not(")));
  assert.ok(errosDoKit(certo.replace(" b:not([data-espelho] *) {", " i:not([data-espelho] *) {")).some((erro) => erro.includes(" b:not(")));
  /* A forma velha, o :is que cai no balde universal, reprova. */
  const velho = certo.replace(/:where[^\n]*strong[^\n]*\n:where[^\n]*b:not\(\[data-espelho\] \*\)/, ":where(.cdk-root, .cdk-pop, .cdm-folha-celular, .cdm-maior) :is(strong, b):not([data-espelho] *)");
  assert.ok(velho.includes(":is(strong, b)"), "o caso velho foi montado");
  assert.equal(errosDoKit(velho).filter((erro) => erro.startsWith("negrito:")).length, 2);
});

test("caso de prova: o leitor das trilhas, dos termos e do ternario", () => {
  assert.deepEqual(termosDaTrilha("auto minmax(var(--cdk-alvo, 2.75rem), auto) auto"), ["auto", "var(--cdk-alvo, 2.75rem)", "auto", "auto"]);
  assert.deepEqual(termosDaTrilha("[cabeca] repeat(3, minmax(3.25rem, 1fr)) fit-content(12rem)"), ["3.25rem", "1fr", "12rem"]);
  assert.deepEqual(termos("var(--ros-space-2) calc(-1 * var(--ros-space-3)) 0"), ["var(--ros-space-2)", "calc(-1 * var(--ros-space-3))", "0"]);
  assert.deepEqual(ramos("estreito ? 120 : 270"), [120, 270]);
  assert.deepEqual(ramos('modo === "faixa" ? 112 : modo === "celular" ? 160 : 112'), [112, 160, 112]);
  assert.equal(ramos("tamanho"), null);
  assert.equal(ramos("a ?? 44"), null);
  assert.ok(calcDeTokens("calc(var(--ros-space-2) + env(safe-area-inset-bottom, 0px))"));
  assert.ok(!calcDeTokens("calc(var(--ros-space-2) + 0.125rem)"));
});

// ---- a casa como esta (liga na onda 3, depois de G4 a G10) ----------------------

function arquivosEm(pasta, padrao) {
  if (!existsSync(pasta)) return [];
  const saida = [];
  for (const nome of readdirSync(pasta)) {
    const caminho = join(pasta, nome);
    if (statSync(caminho).isDirectory()) {
      if (nome !== "node_modules" && caminho !== pastaDoEspelho) saida.push(...arquivosEm(caminho, padrao));
    } else if (padrao.test(nome) && !/\.test\./.test(nome)) saida.push(caminho);
  }
  return saida;
}

/*
 * O piso de sanidade: as declaracoes que a catraca viu por propriedade, medidas
 * NA BATERIA DO FIM sobre a casa ja aplicada (nunca o retrato das 14:41). O G0
 * grava aqui o numero junto com a ligacao do teste; a catraca falha abaixo de
 * 90 % de cada um (nao passa por nao ler, e uma limpeza legitima de 10 % nao a
 * derruba).
 */
/* Gravada na bateria de 01/12/2026, com as ondas 1 a 3 e a etapa E aplicadas. */
const CONTAGEM_GRAVADA = {
  "font-size": 344,
  "font-weight": 374,
  "line-height": 348,
  "border-radius": 174,
  padding: 223,
  gap: 447,
  margin: 190,
  "min-height": 194,
  "block-size": 55,
  "inline-size": 102,
};
const PROPRIEDADES_DO_PISO = ["font-size", "font-weight", "line-height", "border-radius", "padding", "gap", "margin", "min-height", "block-size", "inline-size"];

test("a regua unica vale em toda folha da casa (sem o espelho)", (t) => {
  const erros = [];
  const contagem = {};
  const folhas = arquivosEm(casa, /\.css$/);
  assert.ok(folhas.length > 10, `poucas folhas: ${folhas.length}`);
  for (const caminho of folhas) {
    const css = read(caminho);
    const lida = lerFolha(css);
    const esperado = chaves(semComentariosCss(css));
    if (lida.blocos !== esperado) erros.push(`${onde(caminho)}: o leitor viu ${lida.blocos} blocos de ${esperado}`);
    const { erros: daFolha, contagem: vistas } = lerRegua(css);
    for (const erro of daFolha) erros.push(`${onde(caminho)}: ${erro}`);
    for (const [propriedade, quantas] of Object.entries(vistas)) contagem[propriedade] = (contagem[propriedade] ?? 0) + quantas;
  }
  const kit = join(casa, "casa-kit.css");
  for (const erro of errosDoKit(read(kit))) erros.push(`casa-kit.css: ${erro}`);
  for (const caminho of arquivosEm(casa, /\.tsx?$/)) {
    for (const erro of errosDoTsx(read(caminho), onde(caminho), { foto: false })) erros.push(erro);
  }
  t.diagnostic(`contagem: ${JSON.stringify(Object.fromEntries(PROPRIEDADES_DO_PISO.map((p) => [p, contagem[p] ?? 0])))}`);
  assert.ok(CONTAGEM_GRAVADA, "grave a contagem da bateria do fim em CONTAGEM_GRAVADA antes de ligar");
  for (const propriedade of PROPRIEDADES_DO_PISO) {
    const piso = Math.floor(0.9 * (CONTAGEM_GRAVADA[propriedade] ?? 0));
    if ((contagem[propriedade] ?? 0) < piso) erros.push(`sanidade: ${propriedade} visto ${contagem[propriedade] ?? 0} vezes, o piso e ${piso}`);
  }
  assert.deepEqual(erros, []);
});

test("a regra foto vale na casa (le os tipos FotoMiniProps, FotoDoSaborProps e SemFotoProps)", () => {
  const erros = [];
  for (const caminho of arquivosEm(casa, /\.tsx?$/)) {
    for (const erro of errosDoTsx(read(caminho), onde(caminho))) if (erro.startsWith("foto:")) erros.push(erro);
  }
  assert.deepEqual(erros, []);
});
