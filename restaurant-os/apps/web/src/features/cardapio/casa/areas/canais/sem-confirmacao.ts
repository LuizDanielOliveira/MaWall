import type { CatalogCommandResolutionInput, CatalogUncertainCommand, ModifierGroup, Product } from "../../../../../lib/api";

/*
 * SEM CONFIRMACAO, EM CONTA PURA (conceito 4.8): as alteracoes que foram ao
 * iFood e ficaram sem resposta definitiva. A pessoa registra o que aconteceu
 * la ("Aplicada" ou "Nao aplicada"), com a evidencia (20 a 2000 letras), o
 * motivo (12 a 500), o codigo da alteracao colado e a caixa de finalidade:
 * as mesmas travas do painel de Integracoes (`CatalogCommandResolutionPanel`)
 * e do servidor. Registrar nunca reenvia nada.
 * Comentario sem acento (catraca de i18n).
 */

export const EVIDENCIA_MIN = 20;
export const EVIDENCIA_MAX = 2000;
export const MOTIVO_MIN = 12;
export const MOTIVO_MAX = 500;

export type Conclusao = CatalogCommandResolutionInput["outcome"];

export type RascunhoDaResolucao = {
  conclusao: Conclusao | null;
  evidencia: string;
  motivo: string;
  codigo: string;
  finalidade: boolean;
};

export const RASCUNHO_VAZIO: RascunhoDaResolucao = { conclusao: null, evidencia: "", motivo: "", codigo: "", finalidade: false };

export type FaltaDaResolucao = "conclusao" | "evidencia" | "motivo" | "codigo" | "finalidade";

/** O que falta para registrar, na ordem da tela (vazio: pode registrar). */
export function faltasDaResolucao(comando: Pick<CatalogUncertainCommand, "id">, rascunho: RascunhoDaResolucao): FaltaDaResolucao[] {
  const faltas: FaltaDaResolucao[] = [];
  if (!rascunho.conclusao) faltas.push("conclusao");
  const evidencia = rascunho.evidencia.trim().length;
  if (evidencia < EVIDENCIA_MIN || evidencia > EVIDENCIA_MAX) faltas.push("evidencia");
  const motivo = rascunho.motivo.trim().length;
  if (motivo < MOTIVO_MIN || motivo > MOTIVO_MAX) faltas.push("motivo");
  if (rascunho.codigo.trim() !== comando.id) faltas.push("codigo");
  if (!rascunho.finalidade) faltas.push("finalidade");
  return faltas;
}

/** O corpo do registro, com as revisoes que o servidor confere (a alteracao nao pode ter mudado). */
export function corpoDaResolucao(comando: CatalogUncertainCommand, revisaoDaConexao: number, rascunho: RascunhoDaResolucao): CatalogCommandResolutionInput | null {
  if (faltasDaResolucao(comando, rascunho).length || !rascunho.conclusao) return null;
  return {
    confirm: rascunho.codigo.trim(),
    expectedUpdatedAt: comando.updatedAt,
    expectedExecutionRevision: revisaoDaConexao,
    expectedCommandRevision: comando.executionRevision,
    merchantRef: comando.merchantRef,
    outcome: rascunho.conclusao,
    reason: rascunho.motivo.trim(),
    evidence: rascunho.evidencia.trim(),
    finalityConfirmed: true,
  };
}

const TIPO_DO_COMANDO: Readonly<Record<string, string>> = {
  PUBLISH_CATALOG_ITEM: "cardapio.casa.canais.semConfirmacao.tipo.publicarItem",
  UPDATE_CATALOG_ITEM_PRICE: "cardapio.casa.canais.semConfirmacao.tipo.precoItem",
  PAUSE_CATALOG_ITEM: "cardapio.casa.canais.semConfirmacao.tipo.pausarItem",
  RESUME_CATALOG_ITEM: "cardapio.casa.canais.semConfirmacao.tipo.voltarItem",
  UPDATE_CATALOG_OPTION_PRICE: "cardapio.casa.canais.semConfirmacao.tipo.precoOpcao",
  PAUSE_CATALOG_OPTION: "cardapio.casa.canais.semConfirmacao.tipo.pausarOpcao",
  RESUME_CATALOG_OPTION: "cardapio.casa.canais.semConfirmacao.tipo.voltarOpcao",
};

/** O que a alteracao fazia ("Preco do produto", "Pausa do complemento"); tipo novo cai no generico. */
export function tipoDoComando(tipo: string): string {
  return TIPO_DO_COMANDO[tipo] ?? "cardapio.casa.canais.semConfirmacao.tipo.outro";
}

/**
 * O nome do alvo da alteracao: o produto (o `externalId` e o nosso id de
 * produto, que volta no pedido do canal) ou a opcao, pelo cardapio da casa;
 * sem achar, o proprio codigo.
 */
export function alvoDoComando(
  comando: Pick<CatalogUncertainCommand, "type" | "externalId">,
  produtos: readonly Pick<Product, "id" | "name">[],
  grupos: Iterable<Pick<ModifierGroup, "modifiers">>,
): string {
  if (comando.type.includes("_OPTION")) {
    for (const grupo of grupos) {
      const opcao = grupo.modifiers.find((item) => item.id === comando.externalId);
      if (opcao) return opcao.name;
    }
    return comando.externalId;
  }
  return produtos.find((produto) => produto.id === comando.externalId)?.name ?? comando.externalId;
}
