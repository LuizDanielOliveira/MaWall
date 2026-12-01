import type { EspelhoGrupo, EspelhoOpcao } from "./espelho-tipos";

/*
 * AS ETAPAS DO PEDIDO como a pagina do produto da loja as monta
 * (apps/menu/src/state/product-steps.ts e components/ProductConfigurator.tsx):
 * os grupos viram etapas legiveis ("Pizza grande", "1a pizza",
 * "Refrigerante"), a borda anda junto da pizza anterior, a opcao de "nao
 * querer" vem primeiro e o nome da opcao nao repete o que a etapa ja diz.
 * Copiado e nao importado: o painel nao depende do app da loja. Os textos
 * chegam prontos (`NomesDasEtapas`), porque a loja escreve em portugues fixo
 * e o painel passa pela traducao.
 * Comentario sem acento (catraca de i18n).
 */

export type TipoDaEtapa = "halves" | "pizza1" | "drink" | "options";
export type TipoDoGrupo = TipoDaEtapa | "crust";

export type Etapa = {
  tipo: TipoDaEtapa;
  /** Rotulo curto do trilho. */
  titulo: string;
  grupo: EspelhoGrupo;
  /** Grupos que andam junto (a borda da pizza anterior). */
  extras: EspelhoGrupo[];
};

export type NomesDasEtapas = {
  pizzaN: (n: number) => string;
  pizzaGrande: string;
  pizzaBroto: string;
  pizza: string;
  brotoDoce: string;
  pizzaDoce: string;
  refrigerante: string;
  bebida: string;
  borda: string;
};

/* O nome do grupo e da opcao e dado do cadastro (em portugues, qualquer que
   seja o idioma da tela) e trocar a caixa dele nao depende de local: sem
   "pt-BR" fixo, que o contrato de regionalizacao reprova. */
const capital = (texto: string) => (texto ? texto.charAt(0).toUpperCase() + texto.slice(1) : texto);

/** O nome do grupo sem o sufixo interno (" \u00b7 Combo Casal"), sem dois-pontos no fim, com maiuscula. */
export function nomeDoGrupo(nome: string): string {
  const base = nome.replace(/\s+\u00b7\s+.*$/u, "").replace(/\s+/g, " ").trim().replace(/\s*[:.]+\s*$/u, "");
  return capital(base);
}

/** Erros de digitacao do cadastro que a vitrine nao repete. */
function arrumar(nome: string): string {
  return nome
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^([Bb]orda)(?=[A-Z\u00c0-\u00da])/u, "$1 ")
    .replace(/Catupiru\b/giu, "Catupiry")
    .replace(/Gu\u00e1rana/gu, "Guaran\u00e1");
}

/** "sem borda", "Sem bebida": a opcao de nao querer. */
export function ehNenhuma(opcao: Pick<EspelhoOpcao, "nome" | "precoCents">): boolean {
  return opcao.precoCents === 0 && /^sem\s/iu.test(opcao.nome.trim());
}

/** O nome da opcao dentro da etapa: "Pizza Broto Calabresa" no broto vira "Calabresa"; "Borda de Catupiry" na borda vira "Catupiry". */
export function nomeDaOpcao(nome: string, tipo?: TipoDoGrupo): string {
  const texto = arrumar(nome);
  if (/^sem\s/iu.test(texto)) return capital(texto.toLowerCase());
  let saida = texto.replace(/^pizza\s+(?:broto|grande|m[\u00e9e]dia|pequena|gigante)\s+/iu, "");
  if (tipo === "crust") saida = saida.replace(/^borda\s+(?:de\s+)?/iu, "");
  return capital(saida || texto);
}

/** Como a loja le o grupo antes de virar etapa. */
export function tipoDoGrupo(grupo: EspelhoGrupo): TipoDoGrupo {
  const nome = grupo.nome.toLowerCase();
  const comFoto = grupo.opcoes.filter((opcao) => opcao.fotoUrl).length;
  if (/borda/u.test(nome)) return "crust";
  if (grupo.max >= 2 && (/metade/u.test(nome) || grupo.papel === "HALVES")) return "halves";
  if (/refri|bebida|coca|turbinar/u.test(nome)) return "drink";
  if (grupo.opcoes.length > 0 && comFoto >= grupo.opcoes.length / 2 && /broto|sabor|pizza/u.test(nome)) {
    return grupo.max >= 2 ? "halves" : "pizza1";
  }
  return "options";
}

function tituloDaPizza(grupo: EspelhoGrupo, nomes: NomesDasEtapas): string {
  const nome = grupo.nome.toLowerCase();
  const broto = /broto/u.test(nome);
  if (/doce/u.test(nome)) return broto ? nomes.brotoDoce : nomes.pizzaDoce;
  return broto ? nomes.pizzaBroto : nomes.pizza;
}

/** Espelho de `buildSteps`. */
export function montarEtapas(grupos: readonly EspelhoGrupo[], nomes: NomesDasEtapas): Etapa[] {
  const etapas: Etapa[] = [];
  let pizzas = 0;
  for (const grupo of grupos) {
    const tipo = tipoDoGrupo(grupo);
    if (tipo === "crust") {
      const ultima = etapas[etapas.length - 1];
      if (ultima && (ultima.tipo === "halves" || ultima.tipo === "pizza1") && !ultima.extras.length) {
        ultima.extras.push(grupo);
        continue;
      }
      etapas.push({ tipo: "options", titulo: nomes.borda, grupo, extras: [] });
      continue;
    }
    if (tipo === "halves") {
      pizzas += 1;
      etapas.push({ tipo, titulo: nomes.pizzaN(pizzas), grupo, extras: [] });
      continue;
    }
    if (tipo === "pizza1") {
      etapas.push({ tipo, titulo: tituloDaPizza(grupo, nomes), grupo, extras: [] });
      continue;
    }
    if (tipo === "drink") {
      etapas.push({ tipo, titulo: /refri|coca|turbinar/iu.test(grupo.nome) ? nomes.refrigerante : nomes.bebida, grupo, extras: [] });
      continue;
    }
    etapas.push({ tipo, titulo: nomeDoGrupo(grupo.nome), grupo, extras: [] });
  }
  if (pizzas === 1) {
    const unica = etapas.find((etapa) => etapa.tipo === "halves");
    if (unica) unica.titulo = /broto/iu.test(unica.grupo.nome) ? nomes.pizzaBroto : nomes.pizzaGrande;
  }
  return etapas;
}

/** As opcoes na ordem da tela: a de "nao querer" primeiro. */
export function opcoesEmOrdem(grupo: EspelhoGrupo): EspelhoOpcao[] {
  const nenhuma = grupo.opcoes.filter(ehNenhuma);
  return nenhuma.length ? [...nenhuma, ...grupo.opcoes.filter((opcao) => !ehNenhuma(opcao))] : [...grupo.opcoes];
}

/** O grupo mostra cartoes com foto (e nao etiquetas)? Mesma conta de `StepBody`. */
export function usaCartoes(etapa: Etapa): boolean {
  const opcoes = etapa.grupo.opcoes;
  const fotos = opcoes.some((opcao) => opcao.fotoUrl);
  return (
    etapa.tipo === "halves" ||
    etapa.tipo === "pizza1" ||
    (fotos && (etapa.tipo === "drink" || opcoes.filter((opcao) => opcao.fotoUrl).length >= opcoes.length / 2))
  );
}

/**
 * Regra 1 do dono na loja: nenhuma grade deixa 1 ou 2 itens sozinhos na
 * ultima linha. Grade de 6 colunas; devolve quantas colunas cada item ocupa.
 */
export function vaosHarmonicos(quantos: number, porLinha: 2 | 3): number[] {
  if (quantos <= 0) return [];
  if (quantos === 1) return [6];
  if (porLinha === 2) {
    const vaos = Array<number>(quantos).fill(3);
    if (quantos % 2 === 1 && quantos >= 3) vaos[quantos - 1] = vaos[quantos - 2] = vaos[quantos - 3] = 2;
    return vaos;
  }
  const vaos = Array<number>(quantos).fill(2);
  const resto = quantos % 3;
  if (resto === 2) vaos[quantos - 1] = vaos[quantos - 2] = 3;
  else if (resto === 1) for (let k = 1; k <= Math.min(4, quantos); k += 1) vaos[quantos - k] = 3;
  return vaos;
}

export type TextosDaRegra = {
  opcional: string;
  ateUm: string;
  ate: (n: number) => string;
  um: string;
  exatos: (n: number) => string;
  aoMenos: (n: number) => string;
  deA: (min: number, max: number) => string;
};

/** Espelho de `describeRule` do servidor: a dica do grupo de varias escolhas. */
export function regraDoGrupo(grupo: Pick<EspelhoGrupo, "obrigatorio" | "min" | "max">, textos: TextosDaRegra): string {
  const min = grupo.obrigatorio ? Math.max(1, grupo.min) : grupo.min;
  const max = grupo.max;
  if (min === 0 && max <= 0) return textos.opcional;
  if (min === 0) return max === 1 ? textos.ateUm : textos.ate(max);
  if (min === max) return min === 1 ? textos.um : textos.exatos(min);
  if (max <= 0) return textos.aoMenos(min);
  return textos.deA(min, max);
}
