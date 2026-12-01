import { rotuloDoConserto, tituloDaPendencia, type NivelDePendencia, type Pendencia, type RegraDaProntidao } from "../../../model/completude";
import type { CasaLugar, CasaTexto } from "../../casa-contexto";

/*
 * "O QUE FALTA" EM CONTA PURA (conceito 4.1): as pendencias da prontidao (a
 * conta unica) em tres grupos, nesta ordem: "NAO VENDE", "VENDE, MAS CONFIRA"
 * e "FALTA COMPLETAR". Organizacao (sem codigo; sem custo quando a filial nao
 * usa custo; sem categoria fora das marcas) nunca e linha daqui: e filtro de
 * Produtos.
 *
 * O CONSERTO DE CADA LINHA, NO LUGAR (conceito 4.1, tabela de textos):
 *   - preco que falta: o campo de preco na linha; sabor sem preco numa lista:
 *     o campo de preco do sabor naquela lista; sem tempo: o passo de tempo;
 *   - sem foto: "Por foto" (envia ali); categoria ou praca desligada: "Ligar"
 *     (liga ali); sem categoria numa marca: "Por numa categoria" (o painel
 *     preso com as categorias da loja);
 *   - sem descricao e nome longo para o iFood: abre o produto no campo;
 *   - o resto vai ao destino da prontidao (Producao, o grupo em Complementos;
 *     o "Ver os 23" leva a Produtos so com os sem ficha tecnica, ou so com os
 *     sem custo: `?filtro=sem-ficha` e `?filtro=sem-custo`), pelo `ctx.ir`.
 * Cada conserto leva a porta do inventario da regra que ele cumpre
 * (`PORTA_DO_CONSERTO`, chaves "data-inv" por extenso: o contrato do
 * inventario le o valor da chave).
 * AS CONTAGENS sao de produtos (cada um uma vez por faixa, `produtosDaFalta`);
 * as linhas, uma por pendencia.
 * Funcoes puras.
 * Comentario sem acento (catraca de i18n).
 */

export type NivelDaFalta = Extract<NivelDePendencia, "naoVende" | "confira" | "completar">;
export const NIVEIS_DA_FALTA: readonly NivelDaFalta[] = ["naoVende", "confira", "completar"];

export type GrupoDaFalta = { nivel: NivelDaFalta; pendencias: readonly Pendencia[] };

function daFalta(nivel: NivelDePendencia): nivel is NivelDaFalta {
  return nivel === "naoVende" || nivel === "confira" || nivel === "completar";
}

/** Os grupos de "O que falta", na ordem da conceito, so os que tem linha (a ordem da conta fica dentro de cada um). */
export function gruposDaFalta(pendencias: readonly Pendencia[]): GrupoDaFalta[] {
  const porNivel = new Map<NivelDaFalta, Pendencia[]>();
  for (const pendencia of pendencias) {
    if (!daFalta(pendencia.nivel)) continue;
    const lista = porNivel.get(pendencia.nivel) ?? [];
    lista.push(pendencia);
    porNivel.set(pendencia.nivel, lista);
  }
  return NIVEIS_DA_FALTA.flatMap((nivel) => {
    const lista = porNivel.get(nivel);
    return lista?.length ? [{ nivel, pendencias: lista }] : [];
  });
}

/** Quantas linhas "O que falta" tem (uma por pendencia: o que a lista mostra). */
export function linhasDaFalta(grupos: readonly GrupoDaFalta[]): number {
  return grupos.reduce((soma, grupo) => soma + grupo.pendencias.length, 0);
}

/**
 * Quantos produtos as pendencias pegam, cada um UMA vez (A1: "um produto
 * conta 1 vez por faixa"; a faixa de saude mede quantos itens precisam de
 * mao, nao quantos reparos). E a contagem da cabeca e de cada micro-rotulo:
 * o Calzone sem foto e sem descricao conta 1, a linha "9 produtos sem ficha
 * tecnica" conta 9, e a cabeca da o numero da pilula "Falta completar".
 */
export function produtosDaFalta(pendencias: readonly Pendencia[]): number {
  return new Set(pendencias.flatMap((pendencia) => pendencia.produtos)).size;
}

export type AcaoDaFalta =
  | { tipo: "preco"; produto: string }
  | { tipo: "precoDoSabor"; grupo: string; opcao: string }
  | { tipo: "tempo"; produto: string }
  | { tipo: "foto"; produto: string }
  | { tipo: "abrir"; produto: string; campo: "descricao" | "nome"; rotulo: CasaTexto }
  | { tipo: "ligar"; entidade: "categoria" | "praca"; id: string; rotulo: CasaTexto }
  | { tipo: "ir"; destino: Partial<CasaLugar>; rotulo: CasaTexto }
  | { tipo: "categoria"; produto: string; rotulo: CasaTexto };

/** O conserto no lugar de uma pendencia (null quando nao ha o que fazer daqui). */
export function acaoDaPendencia(pendencia: Pendencia): AcaoDaFalta | null {
  const rotulo = rotuloDoConserto(pendencia, "inicio");
  const { alvo, conserto } = pendencia;
  switch (pendencia.regra) {
    case "no-price":
      return { tipo: "preco", produto: alvo.id };
    case "flavor-no-price":
      return alvo.grupo ? { tipo: "precoDoSabor", grupo: alvo.grupo, opcao: alvo.id } : null;
    case "no-prep-time":
      return { tipo: "tempo", produto: alvo.id };
    case "no-image":
      return { tipo: "foto", produto: alvo.id };
    case "no-description":
      return rotulo ? { tipo: "abrir", produto: alvo.id, campo: "descricao", rotulo } : null;
    case "ifood-name":
      return rotulo ? { tipo: "abrir", produto: alvo.id, campo: "nome", rotulo } : null;
    case "category-inactive":
    case "station-inactive":
      return conserto.tipo === "ligar" && rotulo ? { tipo: "ligar", entidade: conserto.entidade, id: conserto.id, rotulo } : null;
    case "no-category":
      return rotulo ? { tipo: "categoria", produto: alvo.id, rotulo } : null;
    default:
      return conserto.tipo === "ir" && rotulo ? { tipo: "ir", destino: conserto.destino, rotulo } : null;
  }
}

/**
 * O titulo da linha: o nome do alvo (o produto, a categoria, a praca, o grupo,
 * o sabor), o titulo da linha que junta varios ("12 produtos sem praca
 * propria"), ou a propria frase quando nao ha nome ("Nenhuma praca ligada: a
 * loja inteira nao vende.", que entao fica sem 2a linha).
 */
export function tituloDaLinha(pendencia: Pendencia): { texto: CasaTexto; soTitulo: boolean } | { nome: string } {
  const nome = pendencia.texto.params?.nome;
  if (typeof nome === "string" && nome.trim()) return { nome };
  const titulo = tituloDaPendencia(pendencia);
  if (titulo) return { texto: titulo, soTitulo: false };
  return { texto: pendencia.texto, soTitulo: true };
}

/** O desenho no lugar da foto da linha: o produto e o sabor tem foto; o resto, a caixa de icone. */
export type DesenhoDaLinha = "produto" | "sabor" | "categoria" | "praca" | "grupo" | "produtos";

export function desenhoDaLinha(pendencia: Pendencia): DesenhoDaLinha {
  switch (pendencia.alvo.tipo) {
    case "produto":
      return "produto";
    case "sabor":
      return "sabor";
    case "categoria":
      return "categoria";
    case "praca":
      return "praca";
    case "grupo":
      return "grupo";
    default:
      return pendencia.regra === "no-station" ? "praca" : "produtos";
  }
}

/** A porta do inventario que cada conserto cumpre (T1, as 12 regras de venda; A1, a faixa de saude clicavel). */
export const PORTA_DO_CONSERTO: Readonly<Record<RegraDaProntidao, { "data-inv": string }>> = {
  "category-inactive": { "data-inv": "T1.categoria-desligada A1" },
  "no-station": { "data-inv": "T1.sem-praca-ligada A1" },
  "station-inactive": { "data-inv": "T1.praca-desligada A1" },
  "group-empty": { "data-inv": "T1.grupo-sem-opcao A1" },
  "no-price": { "data-inv": "A1" },
  "no-category": { "data-inv": "T1.sem-categoria A1" },
  "station-default": { "data-inv": "T1.sem-praca-propria A1" },
  "group-short": { "data-inv": "T1.grupo-pede-mais A1" },
  "no-prep-time": { "data-inv": "T1.sem-tempo A1" },
  "ifood-name": { "data-inv": "A1" },
  "no-image": { "data-inv": "T1.sem-foto A1" },
  "no-description": { "data-inv": "A1" },
  "flavor-no-price": { "data-inv": "A1" },
  "no-cost": { "data-inv": "T1.sem-custo A1" },
  "no-recipe": { "data-inv": "A1" },
  "no-sku": { "data-inv": "A1" },
};

/** A regra da prontidao de uma pendencia, como o tipo da tabela (a pendencia guarda o id em texto). */
export function regraDe(pendencia: Pendencia): RegraDaProntidao | null {
  return Object.prototype.hasOwnProperty.call(PORTA_DO_CONSERTO, pendencia.regra) ? (pendencia.regra as RegraDaProntidao) : null;
}
