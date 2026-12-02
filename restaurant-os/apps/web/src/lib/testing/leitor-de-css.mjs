/*
 * O LEITOR DE CSS DOS CONTRATOS DO CARDAPIO "PRATO". Saiu inteiro, sem mudar o
 * comportamento, de cardapio-casa-contrato.contract.test.mjs; o contrato da
 * casa e a catraca da regua unica (cardapio-casa-regua.contract.test.mjs)
 * importam daqui, sem copia.
 *
 * O que ele faz: tira os comentarios, separa as regras de estilo (com o
 * seletor do pai resolvido no aninhamento `&`), entra em @media, @supports,
 * @container, @layer, @scope, @document e @starting-style, pula os
 * @keyframes (guarda os nomes) e conta os blocos que viu, para o teste
 * conferir com a contagem de chaves da folha (um leitor que se perde e pego).
 * Comentario sem acento (catraca de i18n).
 */

export const semComentariosCss = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

export function depoisDaString(texto, inicio) {
  const aspa = texto[inicio];
  for (let i = inicio + 1; i < texto.length; i++) {
    if (texto[i] === "\\") i++;
    else if (texto[i] === aspa) return i + 1;
  }
  return texto.length;
}

export function fechamento(texto, abre, porta = "{", fecha = "}") {
  let nivel = 0;
  for (let i = abre; i < texto.length; i++) {
    const c = texto[i];
    if (c === '"' || c === "'") {
      i = depoisDaString(texto, i) - 1;
      continue;
    }
    if (c === porta) nivel++;
    else if (c === fecha && --nivel === 0) return i;
  }
  return texto.length;
}

/* Quantas chaves abrem bloco na folha (fora de string). */
export function chaves(texto) {
  let n = 0;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (c === '"' || c === "'") {
      i = depoisDaString(texto, i) - 1;
      continue;
    }
    if (c === "{") n++;
  }
  return n;
}

/* Separa o miolo de um bloco em declaracoes soltas e blocos filhos. */
export function partes(texto) {
  const filhos = [];
  let soltas = "";
  let inicio = 0;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (c === '"' || c === "'") {
      i = depoisDaString(texto, i) - 1;
      continue;
    }
    if (c === "(") {
      i = fechamento(texto, i, "(", ")");
      continue;
    }
    if (c === ";") {
      soltas += texto.slice(inicio, i + 1);
      inicio = i + 1;
    } else if (c === "{") {
      const fim = fechamento(texto, i);
      filhos.push({ preludio: texto.slice(inicio, i).trim(), bloco: texto.slice(i + 1, fim) });
      i = fim;
      inicio = fim + 1;
    }
  }
  soltas += texto.slice(inicio);
  return { soltas, filhos };
}

/* Divide por virgula fora de parenteses e colchetes. */
export function dividir(texto, separador) {
  const saida = [];
  let nivel = 0;
  let atual = "";
  for (const c of texto) {
    if (c === "(" || c === "[") nivel++;
    else if (c === ")" || c === "]") nivel--;
    if (c === separador && nivel === 0) {
      saida.push(atual);
      atual = "";
    } else atual += c;
  }
  saida.push(atual);
  return saida.map((item) => item.trim()).filter(Boolean);
}

export function declaracoes(soltas) {
  return dividir(soltas, ";")
    .map((linha) => {
      const doisPontos = linha.indexOf(":");
      return doisPontos < 0 ? null : [linha.slice(0, doisPontos).trim().toLowerCase(), linha.slice(doisPontos + 1).trim()];
    })
    .filter((par) => par && !par[0].startsWith("--"));
}

/* As regras de grupo que guardam regras de estilo dentro (o @starting-style
   tambem: a regra de entrada pinta a peca como qualquer outra). */
export const AGRUPADORES = new Set(["media", "supports", "container", "layer", "scope", "document", "starting-style"]);

/* As regras de estilo da folha (com o seletor do pai resolvido no
   aninhamento), os nomes dos @keyframes e quantos blocos o leitor viu. A
   declaracao solta dentro de um agrupador aninhado (`.a { @media (...) {
   height: 1rem } }`) vale para o seletor de fora. */
export function lerFolha(css) {
  const regras = [];
  const keyframes = [];
  let blocos = 0;
  const visitar = (texto, pais) => {
    for (const { preludio, bloco } of partes(texto).filhos) {
      blocos++;
      if (preludio.startsWith("@")) {
        const nome = (/^@([\w-]+)/.exec(preludio)?.[1] ?? "").toLowerCase();
        if (nome.endsWith("keyframes")) {
          keyframes.push(preludio.replace(/^@[\w-]+\s*/, "").trim());
          blocos += chaves(bloco);
        } else if (AGRUPADORES.has(nome)) {
          const soltas = declaracoes(partes(bloco).soltas);
          if (pais.length && soltas.length) regras.push({ seletores: pais, declaracoes: soltas });
          visitar(bloco, pais);
        } else blocos += chaves(bloco);
        continue;
      }
      const proprios = dividir(preludio, ",");
      const seletores = pais.length
        ? pais.flatMap((pai) => proprios.map((seletor) => (seletor.includes("&") ? seletor.split("&").join(pai) : `${pai} ${seletor}`)))
        : proprios;
      regras.push({ seletores, declaracoes: declaracoes(partes(bloco).soltas) });
      visitar(bloco, seletores);
    }
  };
  visitar(semComentariosCss(css), []);
  return { regras, keyframes, blocos };
}

/* Os compostos do seletor, na ordem (o ultimo e o elemento que a regra pinta). */
export function compostos(seletor) {
  let nivel = 0;
  let atual = "";
  const saida = [];
  for (const c of seletor) {
    if (c === "(" || c === "[") nivel++;
    else if (c === ")" || c === "]") nivel--;
    if (nivel === 0 && /[\s>+~]/.test(c)) {
      if (atual) saida.push(atual);
      atual = "";
    } else atual += c;
  }
  if (atual) saida.push(atual);
  return saida;
}
