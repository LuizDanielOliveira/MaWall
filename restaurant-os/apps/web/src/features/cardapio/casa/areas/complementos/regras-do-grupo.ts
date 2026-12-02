import type { Modifier, ModifierGroup, ModifierGroupInput, Product } from "../../../../../lib/api";
import { isFlavorGroup } from "../../../../../components/menu/flavor-matrix";
import { explicitBuilderGroupsReady } from "../../../../../components/modifiers/product-builder-groups";
import { fold } from "../../../../novo-pedido/model/board-layout";
import { ROLE_RULES } from "../../../model/grupos-catalogo";

/*
 * AS REGRAS DE UM GRUPO DE COMPLEMENTOS (conceito 4.5 e 6.1). Funcoes puras
 * que a REGRA, o mestre, as opcoes e o bloco Complementos do produto leem:
 *   - o papel (os tres de `ROLE_RULES`: Tamanho, Sabores e o comum) e o tipo
 *     do icone (tamanho, sabores, borda, bebida, outro);
 *   - as TRAVAS da regra: minimo de 0 a 20 e maximo de 1 a 20, minimo ate o
 *     maximo; obrigatorio poe o minimo em 1; "so a mais cara" pede 2 ou mais;
 *     Sabores e Tamanho tem a regra fixa (`ROLE_RULES`), que vira leitura;
 *   - o problema que trava a venda (obrigatorio sem opcao a venda, ou que
 *     pede mais do que tem): as mesmas contas de `menu-product-state`;
 *   - as travas do meio a meio no produto (`explicitBuilderGroupsReady`, a
 *     guarda do painel de antes: uma lista de sabores, no maximo um tamanho e
 *     os obrigatorios com opcao);
 *   - os seis cartoes de "Novo grupo" e o que cada um cria;
 *   - a opcao com o mesmo nome em outros grupos da loja ("Catupiry esta em 3
 *     grupos").
 * Comentario sem acento (catraca de i18n).
 */

export type PapelDoGrupo = "SIZE" | "HALVES" | "STANDARD";
export type TipoDoGrupo = "tamanho" | "sabores" | "borda" | "bebida" | "outro";
export type Cobranca = "ADDITIVE" | "MAX_OF_SELECTED";

export const MINIMO_DE_ESCOLHAS = 0;
export const MAXIMO_DE_ESCOLHAS = 20;

export function papelDe(grupo: Pick<ModifierGroup, "builderRole">): PapelDoGrupo {
  const papel = grupo.builderRole ?? "STANDARD";
  return papel === "SIZE" || papel === "HALVES" ? papel : "STANDARD";
}

const DE_BORDA = /\b(borda|bordas|massa|massas)\b/;
const DE_BEBIDA = /\b(bebida|bebidas|refrigerante|refrigerantes|refri|suco|sucos|coca|guarana)\b/;

/** O tipo do grupo para o icone e para o valor da parte do produto. */
export function tipoDe(grupo: Pick<ModifierGroup, "builderRole" | "name">): TipoDoGrupo {
  const papel = papelDe(grupo);
  if (papel === "SIZE") return "tamanho";
  if (isFlavorGroup(grupo as ModifierGroup)) return "sabores";
  const nome = fold(grupo.name);
  if (DE_BORDA.test(nome)) return "borda";
  if (DE_BEBIDA.test(nome)) return "bebida";
  return "outro";
}

export type RegraDoGrupo = { minimo: number; maximo: number; obrigatorio: boolean; cobranca: Cobranca };

export function regraDe(grupo: Pick<ModifierGroup, "minSelected" | "maxSelected" | "isRequired" | "pricingMode">): RegraDoGrupo {
  return {
    minimo: grupo.minSelected,
    maximo: grupo.maxSelected,
    obrigatorio: grupo.isRequired,
    cobranca: grupo.pricingMode === "MAX_OF_SELECTED" ? "MAX_OF_SELECTED" : "ADDITIVE",
  };
}

/** O papel trava a regra (Sabores e Tamanho tem a regra fixa do montador). */
export function regraFixa(papel: PapelDoGrupo): boolean {
  return papel !== "STANDARD";
}

/** A regra fixa de cada papel, como o servidor exige (`builderGroupProblem`). */
export function regraDoPapel(papel: PapelDoGrupo): RegraDoGrupo | null {
  if (papel === "SIZE") return { minimo: 1, maximo: 1, obrigatorio: true, cobranca: "ADDITIVE" };
  if (papel === "HALVES") return { minimo: 1, maximo: 2, obrigatorio: true, cobranca: "MAX_OF_SELECTED" };
  return null;
}

/** O corpo do PATCH que troca o papel: o papel com a regra fixa dele (o servidor recusa o papel sem a regra). */
export function corpoDoPapel(papel: PapelDoGrupo): Partial<ModifierGroupInput> {
  if (papel === "SIZE") return { builderRole: "SIZE", ...ROLE_RULES.SIZE };
  if (papel === "HALVES") return { builderRole: "HALVES", ...ROLE_RULES.HALVES };
  return { builderRole: "STANDARD" };
}

/** Os limites dos dois passos ("de [min] a [max]"): o minimo nunca passa do maximo. */
export function limitesDosPassos(regra: RegraDoGrupo): { minimo: { de: number; ate: number }; maximo: { de: number; ate: number } } {
  const pisoDoMaximo = Math.max(1, regra.minimo, regra.cobranca === "MAX_OF_SELECTED" ? 2 : 1);
  const tetoDoMinimo = Math.min(MAXIMO_DE_ESCOLHAS, regra.maximo);
  return {
    minimo: { de: regra.obrigatorio ? 1 : MINIMO_DE_ESCOLHAS, ate: Math.max(regra.obrigatorio ? 1 : 0, tetoDoMinimo) },
    maximo: { de: Math.min(pisoDoMaximo, MAXIMO_DE_ESCOLHAS), ate: MAXIMO_DE_ESCOLHAS },
  };
}

export type RecusaDaRegra = "maisCaraPedeDois" | null;

/**
 * O que muda ao escolher "Obrigatorio" ou "Opcional": obrigatorio poe o
 * minimo em 1 (no minimo); opcional poe o minimo em 0.
 */
export function mudancaDaObrigacao(regra: RegraDoGrupo, obrigatorio: boolean): Partial<ModifierGroupInput> {
  if (obrigatorio) return { isRequired: true, minSelected: Math.max(1, regra.minimo), maxSelected: Math.max(regra.maximo, 1) };
  return { isRequired: false, minSelected: 0 };
}

/** "So a mais cara" com maximo 1 e recusado no campo (o servidor tambem recusa). */
export function recusaDaCobranca(regra: RegraDoGrupo, cobranca: Cobranca): RecusaDaRegra {
  return cobranca === "MAX_OF_SELECTED" && regra.maximo < 2 ? "maisCaraPedeDois" : null;
}

/** O que muda num passo: o minimo e o maximo presos aos limites, e o outro acompanha. */
export function mudancaDoPasso(regra: RegraDoGrupo, qual: "minimo" | "maximo", valor: number): Partial<ModifierGroupInput> {
  const limites = limitesDosPassos(regra);
  if (qual === "minimo") {
    const minimo = Math.min(limites.minimo.ate, Math.max(limites.minimo.de, Math.trunc(valor)));
    return { minSelected: minimo };
  }
  const maximo = Math.min(limites.maximo.ate, Math.max(limites.maximo.de, Math.trunc(valor)));
  return { maxSelected: maximo };
}

/* ---------- o grupo no mestre ---------- */

export type ProblemaDoGrupo =
  | { tipo: "semOpcao"; produtos: number }
  | { tipo: "pedeMais"; minimo: number; disponiveis: number }
  | null;

/**
 * O grupo trava a venda: obrigatorio sem opcao a venda, ou pedindo mais
 * escolhas do que tem a venda (as regras `group-empty` e `group-short` de
 * `menu-product-state`, que a prontidao conta). So os produtos no cardapio
 * contam como "travam".
 */
export function problemaDo(grupo: ModifierGroup, produtosQueUsam: readonly Pick<Product, "isActive">[]): ProblemaDoGrupo {
  if (!grupo.isActive || !grupo.isRequired) return null;
  const aVenda = grupo.modifiers.filter((opcao) => opcao.isActive).length;
  const minimo = Math.max(1, grupo.minSelected);
  const noCardapio = produtosQueUsam.filter((produto) => produto.isActive !== false).length;
  if (aVenda === 0) return { tipo: "semOpcao", produtos: noCardapio };
  if (aVenda < minimo) return { tipo: "pedeMais", minimo, disponiveis: aVenda };
  return null;
}

export type ResumoDoGrupo = {
  obrigatorio: boolean;
  minimo: number;
  maximo: number;
  opcoes: number;
  pausadas: number;
  produtos: number;
};

/** A segunda linha do mestre: "Opcional - ate 3 - 12 opcoes - 2 pausadas - em 9 produtos". */
export function resumoDo(grupo: ModifierGroup, produtosQueUsam: number): ResumoDoGrupo {
  return {
    obrigatorio: grupo.isRequired,
    minimo: grupo.isRequired ? Math.max(1, grupo.minSelected) : grupo.minSelected,
    maximo: grupo.maxSelected,
    opcoes: grupo.modifiers.length,
    pausadas: grupo.modifiers.filter((opcao) => !opcao.isActive).length,
    produtos: produtosQueUsam,
  };
}

/** A forma da regra escrita ("escolha 1", "ate 3", "de 1 a 2", "ao menos 2"), como a loja diz. */
export type FormaDaEscolha = { tipo: "um" } | { tipo: "exatos"; n: number } | { tipo: "ate"; n: number } | { tipo: "deA"; minimo: number; maximo: number };

export function formaDaEscolha(resumo: Pick<ResumoDoGrupo, "minimo" | "maximo">): FormaDaEscolha {
  const { minimo, maximo } = resumo;
  if (minimo === 0) return { tipo: "ate", n: Math.max(1, maximo) };
  if (minimo === maximo) return minimo === 1 ? { tipo: "um" } : { tipo: "exatos", n: minimo };
  return { tipo: "deA", minimo, maximo };
}

/* ---------- a opcao em varios grupos ---------- */

/** O nome da opcao para casar entre grupos: sem acento, sem caixa e com os espacos simples (como o servidor). */
export function nomeDobrado(nome: string): string {
  return fold(nome).replace(/\s+/g, " ").trim();
}

export type OpcaoNoGrupo = { grupo: ModifierGroup; opcao: Modifier };

/** As opcoes com o mesmo nome nos grupos dados (a opcao de origem inclusa). */
export function mesmaOpcaoEmGrupos(nome: string, grupos: Iterable<ModifierGroup>): OpcaoNoGrupo[] {
  const chave = nomeDobrado(nome);
  if (!chave) return [];
  const saida: OpcaoNoGrupo[] = [];
  for (const grupo of grupos) {
    const opcao = grupo.modifiers.find((item) => nomeDobrado(item.name) === chave);
    if (opcao) saida.push({ grupo, opcao });
  }
  return saida;
}

/* ---------- o meio a meio no produto ---------- */

export type TravaDoMeioAMeio =
  | { tipo: "faltaLista" }
  | { tipo: "duasListas" }
  | { tipo: "doisTamanhos" }
  | { tipo: "listaFora" }
  | { tipo: "tamanhoFora" }
  | { tipo: "obrigatorioSemOpcao"; nome: string };

/**
 * O que impede ligar o meio a meio (a guarda `explicitBuilderGroupsReady`,
 * dita por partes, uma frase por trava): uma lista de sabores (metades),
 * no maximo um tamanho, as duas com a regra fixa do papel, e todo grupo
 * obrigatorio com opcao a venda. Lista vazia: pode ligar.
 */
function metadesCertas(grupo: ModifierGroup): boolean {
  return grupo.isRequired && grupo.minSelected === 1 && grupo.maxSelected === 2 && grupo.pricingMode === "MAX_OF_SELECTED";
}

function tamanhoCerto(grupo: ModifierGroup): boolean {
  const regra = grupo.isRequired && grupo.minSelected === 1 && grupo.maxSelected === 1 && (grupo.pricingMode ?? "ADDITIVE") === "ADDITIVE";
  return (
    regra &&
    grupo.modifiers
      .filter((opcao) => opcao.isActive)
      .every((opcao) => {
        const bps = opcao.priceMultiplierBps ?? 10_000;
        return Number.isInteger(bps) && bps >= 2_500 && bps <= 100_000;
      })
  );
}

export function travasDoMeioAMeio(gruposLigados: readonly ModifierGroup[]): TravaDoMeioAMeio[] {
  const ativos = gruposLigados.filter((grupo) => grupo.isActive);
  const metades = ativos.filter((grupo) => grupo.builderRole === "HALVES");
  const tamanhos = ativos.filter((grupo) => grupo.builderRole === "SIZE");
  const travas: TravaDoMeioAMeio[] = [];
  if (metades.length === 0) travas.push({ tipo: "faltaLista" });
  if (metades.length > 1) travas.push({ tipo: "duasListas" });
  if (tamanhos.length > 1) travas.push({ tipo: "doisTamanhos" });
  if (metades.length === 1 && !metadesCertas(metades[0])) travas.push({ tipo: "listaFora" });
  if (tamanhos.length === 1 && !tamanhoCerto(tamanhos[0])) travas.push({ tipo: "tamanhoFora" });
  for (const grupo of ativos) {
    if (!grupo.isRequired) continue;
    const aVenda = grupo.modifiers.filter((opcao) => opcao.isActive).length;
    if (aVenda < Math.max(1, grupo.minSelected)) travas.push({ tipo: "obrigatorioSemOpcao", nome: grupo.name });
  }
  /* A guarda de verdade e a do painel de antes: o que ela recusa sem trava dita, a lista diz. */
  if (!travas.length && !explicitBuilderGroupsReady([...ativos])) travas.push({ tipo: "listaFora" });
  return travas;
}

/* ---------- "Novo grupo": os seis cartoes ---------- */

export type ModeloDeGrupo = "tamanho" | "sabores" | "borda" | "adicional" | "bebida" | "outro";

export const MODELOS_DE_GRUPO: readonly ModeloDeGrupo[] = ["tamanho", "sabores", "borda", "adicional", "bebida", "outro"];

/** O corpo do grupo que cada cartao cria (o nome chega de quem pede). */
export function corpoDoModelo(modelo: ModeloDeGrupo, nome: string): ModifierGroupInput {
  const base = { name: nome.trim(), isActive: true };
  if (modelo === "tamanho") return { ...base, ...corpoDoPapel("SIZE"), minSelected: 1, maxSelected: 1 };
  if (modelo === "sabores") return { ...base, ...corpoDoPapel("HALVES"), minSelected: 1, maxSelected: 2 };
  if (modelo === "borda") return { ...base, builderRole: "STANDARD", isRequired: true, minSelected: 1, maxSelected: 1, pricingMode: "ADDITIVE" };
  if (modelo === "adicional") return { ...base, builderRole: "STANDARD", isRequired: false, minSelected: 0, maxSelected: 3, pricingMode: "ADDITIVE" };
  if (modelo === "bebida") return { ...base, builderRole: "STANDARD", isRequired: true, minSelected: 1, maxSelected: 1, pricingMode: "ADDITIVE" };
  return { ...base, builderRole: "STANDARD", isRequired: false, minSelected: 0, maxSelected: 1, pricingMode: "ADDITIVE" };
}

/** O cartao ja traz o nome do grupo (os atalhos da loja: borda, adicional, bebida). */
export function modeloTemNome(modelo: ModeloDeGrupo): boolean {
  return modelo === "borda" || modelo === "adicional" || modelo === "bebida";
}

/* ---------- ordem ---------- */

/** As posicoes novas das opcoes depois de subir ou descer uma (so as que mudam). */
export function ordemDasOpcoes(opcoes: readonly Modifier[], indice: number, passo: -1 | 1): { opcao: Modifier; sortOrder: number }[] {
  const alvo = indice + passo;
  if (indice < 0 || indice >= opcoes.length || alvo < 0 || alvo >= opcoes.length) return [];
  const nova = [...opcoes];
  [nova[indice], nova[alvo]] = [nova[alvo], nova[indice]];
  return nova.flatMap((opcao, posicao) => (opcao.sortOrder === posicao ? [] : [{ opcao, sortOrder: posicao }]));
}
