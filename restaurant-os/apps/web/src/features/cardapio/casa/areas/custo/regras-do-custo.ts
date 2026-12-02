import type { Ingredient, Product, ProductRecipe, UnitOfMeasure } from "../../../../../lib/api";
import { FISCAL_CODE_FIELDS, type FiscalCodeField, type FiscalProductDetail, type ProductFiscalField } from "../../../../../lib/fiscal-api";
import { FISCAL_RATE_FIELDS, FISCAL_TAX_FIELDS } from "../../../../../lib/fiscal-tax-fields";
import { MIN_QUANTITY, lineTotalCents, portionDisplay, quantityFromInput, roundQuantity, smallUnitOf } from "../../../../../components/inventory/inventory-quantity";
import { productFieldOrigin, visibleFiscalFields, type CodesDraft } from "../../../../../components/settings/fiscal/fiscal-view";
import type { ConexaoDaCasa } from "../../casa-dados";

/*
 * AS REGRAS DO BLOCO CUSTO E NOTA FISCAL (conceito 5.2), sem React, para os
 * testes provarem pelo comportamento.
 *
 * A FICHA TECNICA: o rascunho que a pessoa monta antes de "Salvar ficha"
 * (a ficha nao grava sozinha). Cada linha guarda o texto digitado e se ele
 * esta na unidade miuda (g para o insumo em kg, ml para o em L): quem monta o
 * prato pensa em 80 g, e 0,08 kg confunde. A quantidade vai ao servidor na
 * unidade do insumo, com ate 3 casas (o DTO recusa mais), e a tela diz quando
 * arredondou. As contas sao as do estoque (`inventory-quantity.ts`), nunca
 * outras.
 *
 * OS CODIGOS FISCAIS: o que a nota leva, de onde vem cada codigo (o proprio
 * do produto ou o herdado da categoria, `productFieldOrigin`), os campos que
 * o regime pede (`visibleFiscalFields`) e o tamanho de cada um. As regras de
 * formato sao do servidor (`fiscal-codes.ts`): aqui so se diz o que ele
 * recusou, campo a campo.
 * Comentario sem acento (catraca de i18n).
 */

/* ---------- a ficha tecnica ---------- */

export type LinhaDaFicha = {
  insumoId: string;
  /** O que a pessoa digitou (ou o que veio do servidor, na unidade mostrada). */
  texto: string;
  /** O texto esta na unidade miuda (g, ml) de um insumo em kg ou L. */
  miuda: boolean;
  insumo: Ingredient;
};

export type RascunhoDaFicha = {
  linhas: readonly LinhaDaFicha[];
  instrucoes: string;
  /** O `updatedAt` da ficha de quando o rascunho comecou: a ficha que mudou depois e conflito. */
  versao: string | null;
};

/** A quantidade no texto do campo: sem separador de milhar, ate 3 casas, com a virgula do idioma. */
export function textoDaQuantidade(valor: number, decimal: string): string {
  const redondo = roundQuantity(valor);
  return String(redondo).replace(".", decimal);
}

export function versaoDaFicha(receita: ProductRecipe | null | undefined): string | null {
  return receita?.recipe?.updatedAt ?? null;
}

/** A ficha do servidor como rascunho: a porcao menor que 1 kg (ou 1 L) aparece em g (ou ml). */
export function fichaDoServidor(receita: ProductRecipe | null | undefined, decimal: string): RascunhoDaFicha {
  const linhas = (receita?.recipe?.items ?? []).map((item): LinhaDaFicha => {
    const mostrado = portionDisplay(item.quantity, item.ingredient.unit);
    return {
      insumoId: item.ingredientId,
      texto: textoDaQuantidade(mostrado.value, decimal),
      miuda: mostrado.unit !== item.ingredient.unit,
      insumo: item.ingredient,
    };
  });
  return { linhas, instrucoes: receita?.recipe?.instructions ?? "", versao: versaoDaFicha(receita) };
}

export type LeituraDaLinha = {
  /** Na unidade do insumo, com ate 3 casas (o que vai ao servidor). */
  base: number;
  /** O digitado tinha mais casas do que o sistema guarda. */
  arredondada: boolean;
  valida: boolean;
};

export function lerLinha(linha: LinhaDaFicha): LeituraDaLinha {
  const lido = quantityFromInput(linha.texto, linha.insumo.unit, linha.miuda);
  const valida = Number.isFinite(lido.base) && lido.base >= MIN_QUANTITY;
  return { base: lido.base, arredondada: valida && lido.rounded, valida };
}

/** A unidade em que o texto da linha esta (a miuda, quando existe e foi escolhida). */
export function unidadeDaLinha(linha: LinhaDaFicha): UnitOfMeasure {
  return linha.miuda ? (smallUnitOf(linha.insumo.unit) ?? linha.insumo.unit) : linha.insumo.unit;
}

/** O custo da linha pelo custo medio do insumo; null enquanto a quantidade nao vale. */
export function custoDaLinha(linha: LinhaDaFicha): number | null {
  const lido = lerLinha(linha);
  return lido.valida ? lineTotalCents(lido.base, linha.insumo.averageCostCents) : null;
}

/**
 * O custo da ficha do rascunho, na conta do servidor (`serializeRecipe`): a
 * soma das linhas que valem, arredondada uma vez no fim. Somar as linhas ja
 * arredondadas daria outro centavo (R$ 11,30 contra os R$ 11,28 da ficha).
 */
export function custoDaFicha(rascunho: RascunhoDaFicha): number {
  const exato = rascunho.linhas.reduce((total, linha) => {
    const lido = lerLinha(linha);
    return lido.valida ? total + lido.base * linha.insumo.averageCostCents : total;
  }, 0);
  return Math.round(exato + 1e-9);
}

/** O que o rascunho manda: insumo e quantidade na unidade dele, e as instrucoes (vazio e nada). */
function conteudo(rascunho: RascunhoDaFicha): string {
  return JSON.stringify([rascunho.linhas.map((linha) => [linha.insumoId, lerLinha(linha).base]), rascunho.instrucoes.trim()]);
}

/** O rascunho manda outra coisa que a ficha de agora (mudar so a unidade mostrada nao conta). */
export function fichaMudou(rascunho: RascunhoDaFicha, servidor: RascunhoDaFicha): boolean {
  return conteudo(rascunho) !== conteudo(servidor);
}

/** A unidade mostrada troca e o texto acompanha (0,08 kg vira 80 g), sem mudar o que vai ao servidor. */
export function trocarUnidade(linha: LinhaDaFicha, miuda: boolean, decimal: string): LinhaDaFicha {
  if (linha.miuda === miuda || !smallUnitOf(linha.insumo.unit)) return linha;
  const lido = lerLinha(linha);
  if (!Number.isFinite(lido.base)) return { ...linha, miuda };
  return { ...linha, miuda, texto: textoDaQuantidade(miuda ? lido.base * 1000 : lido.base, decimal) };
}

/** A linha nova de um insumo: vazia, na unidade miuda quando ele tem uma. */
export function linhaNova(insumo: Ingredient): LinhaDaFicha {
  return { insumoId: insumo.id, texto: "", miuda: Boolean(smallUnitOf(insumo.unit)), insumo };
}

/**
 * Por um insumo na ficha. O repetido e recusado (o servidor recusa a lista
 * com o mesmo insumo duas vezes): a ficha fica como estava.
 */
export function porInsumo(rascunho: RascunhoDaFicha, insumo: Ingredient): { rascunho: RascunhoDaFicha; repetido: boolean } {
  if (rascunho.linhas.some((linha) => linha.insumoId === insumo.id)) return { rascunho, repetido: true };
  return { rascunho: { ...rascunho, linhas: [...rascunho.linhas, linhaNova(insumo)] }, repetido: false };
}

/**
 * O insumo que a busca oferece: ligado e, dentro de uma marca, so o dela ou o
 * da operacao (o servidor recusa o insumo de outra marca, e a lista nao
 * oferece o que vai ser recusado).
 */
export function insumoServe(insumo: Ingredient, marcaDaLente: string | null): boolean {
  return insumo.isActive && (marcaDaLente === null || !insumo.brandId || insumo.brandId === marcaDaLente);
}

export type ProblemaDaFicha = { tipo: "quantidade" | "desligado" | "repetido"; insumoId: string };

/** O que impede salvar, linha a linha, antes de ir ao servidor. */
export function problemasDaFicha(rascunho: RascunhoDaFicha): ProblemaDaFicha[] {
  const problemas: ProblemaDaFicha[] = [];
  const vistos = new Set<string>();
  for (const linha of rascunho.linhas) {
    if (vistos.has(linha.insumoId)) problemas.push({ tipo: "repetido", insumoId: linha.insumoId });
    vistos.add(linha.insumoId);
    if (!linha.insumo.isActive) problemas.push({ tipo: "desligado", insumoId: linha.insumoId });
    if (!lerLinha(linha).valida) problemas.push({ tipo: "quantidade", insumoId: linha.insumoId });
  }
  return problemas;
}

export type CorpoDaFicha = { instructions: string | null; items: Array<{ ingredientId: string; quantity: number }> };

/** O PUT da ficha troca a lista inteira: insumo e quantidade na unidade dele. */
export function corpoDaFicha(rascunho: RascunhoDaFicha): CorpoDaFicha {
  return {
    instructions: rascunho.instrucoes.trim() || null,
    items: rascunho.linhas.map((linha) => ({ ingredientId: linha.insumoId, quantity: lerLinha(linha).base })),
  };
}

/* ---------- o rascunho que vive na casa (plano 2.3; conceito 4.11) ---------- */

/*
 * A ficha e os codigos nao gravam sozinhos: o rascunho mora na casa
 * (`campos.guardarRascunho`), nao no componente. Mudar a largura da janela
 * troca a arvore do produto aberto (o editor e o celular) e remonta o bloco:
 * o rascunho volta, e o resumo volta a dizer "Alteracao nao salva". Ele leva
 * a visita ao produto em que nasceu (`coluna.visita`, que muda a cada troca
 * de destino, pagina, produto ou conexao): sair do produto (o "Descartar" da
 * pergunta de saida, "Proximo", "< Produtos") e voltar e outra visita, e o
 * bloco mostra o que o servidor guardou.
 */

/** A chave do rascunho da ficha na casa: a mesma do registro do resumo. */
export function chaveDaFicha(produtoId: string): string {
  return `custo:ficha:${produtoId}`;
}

/**
 * A chave do rascunho dos codigos fiscais na casa: a mesma do registro do
 * resumo, e a da falha de "Voltar a herdar tudo" no selo (o contrato de
 * `gravacao.falhas`, casa-contexto.tsx). Os dois nunca andam juntos: o
 * rascunho e do editor aberto, a falha e dos codigos lidos.
 */
export function chaveDosCodigos(produtoId: string): string {
  return `custo:fiscal:${produtoId}`;
}

/** A chave da falha de "Copiar da original" no selo (o contrato de `gravacao.falhas`). */
export function chaveDaCopia(produtoId: string): string {
  return `custo:copia:${produtoId}`;
}

/** O que foi guardado, so se for desta visita (o de outra visita a pessoa ja deixou para tras). */
function lerGuardado(texto: string | undefined, visita: number): Record<string, unknown> | null {
  if (!texto) return null;
  try {
    const lido: unknown = JSON.parse(texto);
    if (!lido || typeof lido !== "object" || Array.isArray(lido)) return null;
    const registro = lido as Record<string, unknown>;
    return registro.visita === visita ? registro : null;
  } catch {
    return null;
  }
}

function ehLinhaDaFicha(linha: unknown): linha is LinhaDaFicha {
  if (!linha || typeof linha !== "object") return false;
  const { insumoId, texto, miuda, insumo } = linha as Record<string, unknown>;
  if (typeof insumoId !== "string" || typeof texto !== "string" || typeof miuda !== "boolean") return false;
  if (!insumo || typeof insumo !== "object") return false;
  const dados = insumo as Record<string, unknown>;
  return dados.id === insumoId && typeof dados.name === "string" && typeof dados.unit === "string" && typeof dados.averageCostCents === "number";
}

export function guardarFicha(visita: number, rascunho: RascunhoDaFicha): string {
  return JSON.stringify({ visita, rascunho });
}

/** O rascunho da ficha guardado na casa nesta visita, ou null (nada guardado, outra visita, forma estranha). */
export function lerFichaGuardada(texto: string | undefined, visita: number): RascunhoDaFicha | null {
  const guardado = lerGuardado(texto, visita);
  const rascunho = guardado?.rascunho;
  if (!rascunho || typeof rascunho !== "object") return null;
  const { linhas, instrucoes, versao } = rascunho as Record<string, unknown>;
  if (!Array.isArray(linhas) || !linhas.every(ehLinhaDaFicha) || typeof instrucoes !== "string") return null;
  if (versao !== null && typeof versao !== "string") return null;
  return { linhas, instrucoes, versao };
}

/** O editor dos codigos aberto: o que foi digitado e o grupo das aliquotas aberto ou fechado. */
export type CodigosGuardados = { rascunho: CodesDraft; impostos: boolean };

export function guardarCodigos(visita: number, codigos: CodigosGuardados): string {
  return JSON.stringify({ visita, rascunho: codigos.rascunho, impostos: codigos.impostos });
}

/** O editor dos codigos guardado na casa nesta visita, ou null (o editor estava fechado, ou foi outra visita). */
export function lerCodigosGuardados(texto: string | undefined, visita: number): CodigosGuardados | null {
  const guardado = lerGuardado(texto, visita);
  const rascunho = guardado?.rascunho;
  if (!rascunho || typeof rascunho !== "object" || Array.isArray(rascunho)) return null;
  if (!Object.values(rascunho).every((valor) => typeof valor === "string")) return null;
  return { rascunho: rascunho as CodesDraft, impostos: guardado?.impostos === true };
}

/* ---------- a recusa a vista, na casa ---------- */

/*
 * A recusa de uma gravacao por fora das acoes da casa ("Voltar a herdar
 * tudo", "Copiar da original") esta no lugar e no selo ("Nao foi salvo").
 * Ela mora na casa nesta visita, como o rascunho: o bloco que remonta pela
 * largura a traz de volta, e o selo com ela (conceito 3.3: o selo so volta a
 * "Tudo salvo" quando a gravacao passa). Guarda-se a frase ja dita e se
 * repetir o mesmo envio ajuda (o erro do servidor nao vira texto guardavel).
 */

/** Uma recusa dita no lugar: a frase e se o "Tentar de novo" aparece. */
export type RecusaGuardada = { frase: string; repete: boolean };

function ehRecusa(valor: unknown): valor is RecusaGuardada {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return false;
  const { frase, repete } = valor as Record<string, unknown>;
  return typeof frase === "string" && frase.length > 0 && typeof repete === "boolean";
}

/** A chave, na casa, da recusa de "Voltar a herdar tudo" a vista (a falha no selo e a de `chaveDosCodigos`). */
export function chaveDaRecusaDeHerdar(produtoId: string): string {
  return `custo:herdar-recusado:${produtoId}`;
}

export function guardarRecusa(visita: number, recusa: RecusaGuardada): string {
  return JSON.stringify({ visita, recusa: { frase: recusa.frase, repete: recusa.repete } });
}

/** A recusa guardada na casa nesta visita, ou null (nada guardado, outra visita, forma estranha). */
export function lerRecusaGuardada(texto: string | undefined, visita: number): RecusaGuardada | null {
  const recusa = lerGuardado(texto, visita)?.recusa;
  return ehRecusa(recusa) ? { frase: recusa.frase, repete: recusa.repete } : null;
}

/** Uma parte de "Copiar da original" como a casa guarda: o que o servidor fez, ou a recusa ja dita. */
export type ParteGuardada = { tipo: "copiou"; itens: number } | { tipo: "sem" } | { tipo: "semPermissao" } | ({ tipo: "falhou" } & RecusaGuardada);

/** O resultado da copia nesta visita (a chave na casa e a de `chaveDaCopia`). */
export type CopiaGuardada = { ficha: ParteGuardada | null; codigos: ParteGuardada | null };

function lerParte(valor: unknown): ParteGuardada | null | undefined {
  if (valor === null) return null;
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return undefined;
  const parte = valor as Record<string, unknown>;
  if (parte.tipo === "copiou") return typeof parte.itens === "number" && Number.isFinite(parte.itens) ? { tipo: "copiou", itens: parte.itens } : undefined;
  if (parte.tipo === "sem" || parte.tipo === "semPermissao") return { tipo: parte.tipo };
  if (parte.tipo === "falhou" && ehRecusa(parte)) return { tipo: "falhou", frase: parte.frase, repete: parte.repete };
  return undefined;
}

export function guardarCopia(visita: number, copia: CopiaGuardada): string {
  return JSON.stringify({ visita, ficha: copia.ficha, codigos: copia.codigos });
}

/** O resultado da copia guardado nesta visita, ou null (nada guardado, outra visita, forma estranha). */
export function lerCopiaGuardada(texto: string | undefined, visita: number): CopiaGuardada | null {
  const guardado = lerGuardado(texto, visita);
  if (!guardado) return null;
  const ficha = lerParte(guardado.ficha ?? null);
  const codigos = lerParte(guardado.codigos ?? null);
  if (ficha === undefined || codigos === undefined || (ficha === null && codigos === null)) return null;
  return { ficha, codigos };
}

/** As partes da copia que o servidor recusou (o "Tentar de novo" da pergunta de saida refaz so elas). */
export function partesRecusadas(copia: CopiaGuardada | null): { ficha: boolean; codigos: boolean } {
  return { ficha: copia?.ficha?.tipo === "falhou", codigos: copia?.codigos?.tipo === "falhou" };
}

/* ---------- a chave das unidades (rotulo curto, por mapa de literais) ---------- */

export const ROTULO_DA_UNIDADE: Readonly<Record<UnitOfMeasure, string>> = {
  UNIT: "cardapio.casa.custo.unidade.un",
  KG: "cardapio.casa.custo.unidade.kg",
  G: "cardapio.casa.custo.unidade.g",
  L: "cardapio.casa.custo.unidade.l",
  ML: "cardapio.casa.custo.unidade.ml",
  BOX: "cardapio.casa.custo.unidade.caixa",
  PACKAGE: "cardapio.casa.custo.unidade.pacote",
};

/* ---------- os canais do produto (o aviso do passo a passo) ---------- */

/**
 * As conexoes que publicam o cardapio da loja que vende o produto: o passo a
 * passo avisa que, sem ficha, a venda pelo canal nao baixa estoque. A loja
 * principal vende o que nao esta escondido dela; a marca, o que a categoria
 * liga a ela.
 */
export function canaisDoProduto(produto: Product, conexoes: readonly ConexaoDaCasa[]): string[] {
  const categoria = produto.category ?? null;
  const marcas = new Set((categoria?.brands ?? []).map((ligacao) => ligacao.brandId));
  const naPrincipal = !categoria?.mainStoreHidden;
  return conexoes
    .filter((conexao) => conexao.papel === "publica" && (conexao.loja === null ? naPrincipal : marcas.has(conexao.loja)))
    .map((conexao) => conexao.nome);
}

/* ---------- os codigos fiscais ---------- */

/** Os codigos que o produto guarda e manda: os do leiaute e o GTIN. */
export const CAMPOS_DO_PRODUTO: readonly ProductFiscalField[] = [...FISCAL_CODE_FIELDS, "gtin"];

const DE_IMPOSTO = new Set<string>(FISCAL_TAX_FIELDS);

/** Os codigos que o regime pede (e o CEST, opcional), mais o GTIN: os campos a vista. */
export function camposDoRegime(regime: number | null | undefined): ProductFiscalField[] {
  return [...visibleFiscalFields(regime), "gtin"];
}

/* As aliquotas, em tres grupos, como o contador as entrega. */
export const GRUPOS_DE_IMPOSTO: ReadonlyArray<{ id: "icms" | "pisCofins" | "ibsCbs"; campos: readonly ProductFiscalField[] }> = [
  { id: "icms", campos: ["icmsRate", "icmsBaseReduction", "fcpRate", "fcpBaseReduction", "icmsBenefitCode"] },
  { id: "pisCofins", campos: ["pisCst", "pisRate", "cofinsCst", "cofinsRate", "pisCofinsBaseMode"] },
  { id: "ibsCbs", campos: ["ibsUfRate", "ibsMunRate", "cbsRate", "ibsReduction", "cbsReduction"] },
];

export function ehImposto(campo: ProductFiscalField): boolean {
  return DE_IMPOSTO.has(campo);
}

/* O tamanho de cada codigo (o mesmo de `FiscalCodeFields`): o NCM aceita os pontos. */
const TAMANHO: Partial<Record<ProductFiscalField, number>> = {
  ncm: 10,
  cfop: 5,
  cest: 9,
  unit: 6,
  cClassTrib: 6,
  cstIbsCbs: 3,
  gtin: 14,
  icmsBenefitCode: 10,
  pisCst: 2,
  cofinsCst: 2,
};

export function tamanhoDoCampo(campo: ProductFiscalField): number | undefined {
  return FISCAL_RATE_FIELDS.has(campo) ? 8 : TAMANHO[campo];
}

const SO_NUMEROS = new Set<ProductFiscalField>(["ncm", "cfop", "cest", "cClassTrib", "cstIbsCbs", "gtin", "pisCst", "cofinsCst"]);

export function tecladoDoCampo(campo: ProductFiscalField): "decimal" | "numeric" | "text" {
  if (FISCAL_RATE_FIELDS.has(campo)) return "decimal";
  return SO_NUMEROS.has(campo) ? "numeric" : "text";
}

/** Os que se escolhem numa lista fechada (escolher e melhor que digitar e levar a recusa depois). */
export type CampoDeLista = "csosn" | "cstIcms" | "origin" | "pisCofinsBaseMode";
export function ehDeLista(campo: ProductFiscalField): campo is CampoDeLista {
  return campo === "csosn" || campo === "cstIcms" || campo === "origin" || campo === "pisCofinsBaseMode";
}

/** O codigo como a pessoa le: o NCM em 2106.90.90 e o CEST em 01.001.00; o resto como veio. */
export function codigoParaLer(campo: ProductFiscalField, valor: string | number | null | undefined): string | null {
  if (valor === null || valor === undefined || valor === "") return null;
  const texto = String(valor);
  if (campo === "ncm" && /^\d{8}$/.test(texto)) return `${texto.slice(0, 4)}.${texto.slice(4, 6)}.${texto.slice(6)}`;
  if (campo === "cest" && /^\d{7}$/.test(texto)) return `${texto.slice(0, 2)}.${texto.slice(2, 5)}.${texto.slice(5)}`;
  return texto;
}

export type CodigoLido = { campo: ProductFiscalField; valor: string };

export type LeituraDosCodigos = {
  /** Os que vem da categoria (o que a nota leva sem excecao). */
  herdados: CodigoLido[];
  /** Os que valem so para este produto (a excecao). */
  proprios: CodigoLido[];
  /** Os que o regime pede e ninguem deu. */
  faltam: ProductFiscalField[];
};

/** O que a nota do produto leva, separado por origem, nos campos que o regime mostra. */
export function lerCodigos(detalhe: FiscalProductDetail): LeituraDosCodigos {
  const herdados: CodigoLido[] = [];
  const proprios: CodigoLido[] = [];
  const faltam: ProductFiscalField[] = [];
  for (const campo of camposDoRegime(detalhe.taxRegime)) {
    const origem = productFieldOrigin(detalhe, campo);
    const valor = codigoParaLer(campo, detalhe.effective[campo]);
    if (origem === "missing") faltam.push(campo);
    else if (valor !== null && origem === "own") proprios.push({ campo, valor });
    else if (valor !== null && origem === "inherited") herdados.push({ campo, valor });
  }
  return { herdados, proprios, faltam };
}

/** O produto tem alguma aliquota propria (o resumo diz que ha mais na excecao). */
export function temImpostoProprio(detalhe: FiscalProductDetail): boolean {
  return FISCAL_TAX_FIELDS.some((campo) => {
    const valor = detalhe.own?.[campo];
    return valor !== null && valor !== undefined && valor !== "";
  });
}

/* A chave de cada campo e de cada recusa, por mapa de literais. */
export const ROTULO_DO_CAMPO: Readonly<Record<ProductFiscalField, string>> = {
  ncm: "cardapio.casa.custo.fiscal.campo.ncm",
  cfop: "cardapio.casa.custo.fiscal.campo.cfop",
  csosn: "cardapio.casa.custo.fiscal.campo.csosn",
  cstIcms: "cardapio.casa.custo.fiscal.campo.cstIcms",
  cest: "cardapio.casa.custo.fiscal.campo.cest",
  origin: "cardapio.casa.custo.fiscal.campo.origin",
  unit: "cardapio.casa.custo.fiscal.campo.unit",
  cClassTrib: "cardapio.casa.custo.fiscal.campo.cClassTrib",
  cstIbsCbs: "cardapio.casa.custo.fiscal.campo.cstIbsCbs",
  gtin: "cardapio.casa.custo.fiscal.campo.gtin",
  icmsRate: "cardapio.casa.custo.fiscal.campo.icmsRate",
  icmsBaseReduction: "cardapio.casa.custo.fiscal.campo.icmsBaseReduction",
  fcpRate: "cardapio.casa.custo.fiscal.campo.fcpRate",
  fcpBaseReduction: "cardapio.casa.custo.fiscal.campo.fcpBaseReduction",
  icmsBenefitCode: "cardapio.casa.custo.fiscal.campo.icmsBenefitCode",
  pisCst: "cardapio.casa.custo.fiscal.campo.pisCst",
  pisRate: "cardapio.casa.custo.fiscal.campo.pisRate",
  cofinsCst: "cardapio.casa.custo.fiscal.campo.cofinsCst",
  cofinsRate: "cardapio.casa.custo.fiscal.campo.cofinsRate",
  pisCofinsBaseMode: "cardapio.casa.custo.fiscal.campo.pisCofinsBaseMode",
  ibsUfRate: "cardapio.casa.custo.fiscal.campo.ibsUfRate",
  ibsMunRate: "cardapio.casa.custo.fiscal.campo.ibsMunRate",
  cbsRate: "cardapio.casa.custo.fiscal.campo.cbsRate",
  ibsReduction: "cardapio.casa.custo.fiscal.campo.ibsReduction",
  cbsReduction: "cardapio.casa.custo.fiscal.campo.cbsReduction",
};

/* A ajuda curta dos codigos (as aliquotas tem a ajuda do grupo). */
export const AJUDA_DO_CAMPO: Partial<Record<ProductFiscalField, string>> = {
  ncm: "cardapio.casa.custo.fiscal.ajuda.ncm",
  cfop: "cardapio.casa.custo.fiscal.ajuda.cfop",
  csosn: "cardapio.casa.custo.fiscal.ajuda.csosn",
  cstIcms: "cardapio.casa.custo.fiscal.ajuda.cstIcms",
  cest: "cardapio.casa.custo.fiscal.ajuda.cest",
  origin: "cardapio.casa.custo.fiscal.ajuda.origin",
  unit: "cardapio.casa.custo.fiscal.ajuda.unit",
  cClassTrib: "cardapio.casa.custo.fiscal.ajuda.cClassTrib",
  cstIbsCbs: "cardapio.casa.custo.fiscal.ajuda.cstIbsCbs",
  gtin: "cardapio.casa.custo.fiscal.ajuda.gtin",
};

export const ROTULO_DA_ORIGEM: Readonly<Record<number, string>> = {
  0: "cardapio.casa.custo.fiscal.origem.n0",
  1: "cardapio.casa.custo.fiscal.origem.n1",
  2: "cardapio.casa.custo.fiscal.origem.n2",
  3: "cardapio.casa.custo.fiscal.origem.n3",
  4: "cardapio.casa.custo.fiscal.origem.n4",
  5: "cardapio.casa.custo.fiscal.origem.n5",
  6: "cardapio.casa.custo.fiscal.origem.n6",
  7: "cardapio.casa.custo.fiscal.origem.n7",
  8: "cardapio.casa.custo.fiscal.origem.n8",
};

export const ROTULO_DA_BASE: Readonly<Record<string, string>> = {
  NET_OF_ICMS: "cardapio.casa.custo.fiscal.base.semIcms",
  NET_OF_ICMS_FCP: "cardapio.casa.custo.fiscal.base.semIcmsFcp",
  GROSS: "cardapio.casa.custo.fiscal.base.valorDaOperacao",
};

const MOTIVO: Readonly<Record<string, string>> = {
  NCM_FORMAT: "cardapio.casa.custo.fiscal.motivo.ncm",
  CFOP_FORMAT: "cardapio.casa.custo.fiscal.motivo.cfop",
  CFOP_NOT_INTERNAL_SALE: "cardapio.casa.custo.fiscal.motivo.cfopInterno",
  CSOSN_UNKNOWN: "cardapio.casa.custo.fiscal.motivo.csosn",
  CST_ICMS_UNKNOWN: "cardapio.casa.custo.fiscal.motivo.cstIcms",
  CEST_FORMAT: "cardapio.casa.custo.fiscal.motivo.cest",
  ORIGIN_RANGE: "cardapio.casa.custo.fiscal.motivo.origem",
  UNIT_FORMAT: "cardapio.casa.custo.fiscal.motivo.unidade",
  CCLASSTRIB_FORMAT: "cardapio.casa.custo.fiscal.motivo.cClassTrib",
  CST_IBS_CBS_FORMAT: "cardapio.casa.custo.fiscal.motivo.cstIbsCbs",
  GTIN_FORMAT: "cardapio.casa.custo.fiscal.motivo.gtin",
  TAX_RATE_FORMAT: "cardapio.casa.custo.fiscal.motivo.aliquota",
  TAX_RATE_RANGE: "cardapio.casa.custo.fiscal.motivo.aliquotaAlta",
};

/** A frase da recusa de um campo; o motivo que a casa nao conhece diz "Confira este codigo." */
export function chaveDoMotivo(motivo: string): string {
  return MOTIVO[motivo] ?? "cardapio.casa.custo.fiscal.motivo.generico";
}

/** Os campos de codigo de categoria que o produto pode herdar (sem o GTIN, que e so do produto). */
export function herdavel(campo: ProductFiscalField): campo is FiscalCodeField {
  return campo !== "gtin";
}
