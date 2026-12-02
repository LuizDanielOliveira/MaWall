import { ApiError, type CatalogImportBlocker, type CatalogImportItemResult, type CatalogImportPreview, type CatalogImportResult } from "../../../../../lib/api";
import {
  IMPORT_PLAN_TTL_MS,
  IMPORT_REASON_MAX,
  IMPORT_REASON_MIN,
  canImportCatalog,
  countHousePriceAdoptions,
  countImportedItems,
  countNameMatches,
  hasImportWork,
  importReviewRows,
  needsKitchenStation,
  needsPublishToClaim,
  type ImportReviewRow,
} from "../../../../../lib/catalog-import-ui";
import { serverErrorCode } from "../../../../../lib/operator-error";
import type { CasaTexto } from "../../casa-contexto";

/*
 * TRAZER DO iFOOD, EM CONTA PURA (conceito 4.8: "o mesmo ritual, com a praca
 * dos produtos novos"). Toda decisao vem de `lib/catalog-import-ui.js` (a do
 * painel de Integracoes): o que o plano faz, o que nasce com o preco do iFood
 * como preco da loja, o que foi casado so pelo nome, quando a praca e
 * obrigatoria e quando o botao pode trazer. Aqui so se poe em frase da casa.
 * Importar e atomico no servidor (entra tudo ou nada): o resultado nao tem
 * "em parte", tem o passo seguinte (publicar para levar o codigo daqui).
 * Comentario sem acento (catraca de i18n).
 */

export { IMPORT_PLAN_TTL_MS, IMPORT_REASON_MAX, IMPORT_REASON_MIN };

export type ContagemDaImportacao = { id: string; n: number; rotulo: string };

/** Os numeros do plano que nao sao zero ("8 a criar - 12 a completar - 30 a vincular"). */
export function contagensDaImportacao(previa: CatalogImportPreview["plan"]["preview"]): ContagemDaImportacao[] {
  const todas: ContagemDaImportacao[] = [
    { id: "criar", n: previa.itemsToCreate, rotulo: "cardapio.casa.canais.trazer.n.criar" },
    { id: "completar", n: previa.itemsToComplete, rotulo: "cardapio.casa.canais.trazer.n.completar" },
    { id: "vincular", n: previa.itemsToLink, rotulo: "cardapio.casa.canais.trazer.n.vincular" },
    { id: "categorias", n: previa.categoriesToCreate, rotulo: "cardapio.casa.canais.trazer.n.categorias" },
    { id: "grupos", n: previa.groupsToCreate, rotulo: "cardapio.casa.canais.trazer.n.grupos" },
    { id: "opcoes", n: previa.optionsToCreate, rotulo: "cardapio.casa.canais.trazer.n.opcoes" },
  ];
  return todas.filter((contagem) => contagem.n > 0);
}

const FRASE_DO_BLOQUEIO: Readonly<Record<CatalogImportBlocker["code"], string>> = {
  PARTNER_ITEM_WITHOUT_NAME: "cardapio.casa.canais.trazer.bloqueio.semNome",
  PARTNER_ITEM_INVALID_PRICE: "cardapio.casa.canais.trazer.bloqueio.precoInvalido",
  DUPLICATE_PARTNER_NAME: "cardapio.casa.canais.trazer.bloqueio.nomeRepetido",
};

/** O item do iFood que fica de fora (o impedimento pula o item; nunca trava o resto). */
export function bloqueiosDaImportacao(bloqueadores: readonly CatalogImportBlocker[]): { chave: string; texto: CasaTexto }[] {
  return bloqueadores.map((bloqueio) => ({
    chave: `${bloqueio.code}:${bloqueio.partnerItemId}`,
    texto: { key: FRASE_DO_BLOQUEIO[bloqueio.code], params: { nome: bloqueio.name } },
  }));
}

export type RiscoDaImportacao = { id: "casa" | "nome"; texto: CasaTexto };

/** Os dois riscos com reconhecimento (o preco do iFood como preco da loja; o casamento so pelo nome). */
export function riscosDaImportacao(previa: CatalogImportPreview): RiscoDaImportacao[] {
  const riscos: RiscoDaImportacao[] = [];
  const casa = countHousePriceAdoptions(previa.plan.items);
  if (casa > 0) riscos.push({ id: "casa", texto: { key: "cardapio.casa.canais.trazer.risco.casa", params: { count: casa } } });
  const nome = countNameMatches(previa.plan.items);
  if (nome > 0) riscos.push({ id: "nome", texto: { key: "cardapio.casa.canais.trazer.risco.nome", params: { count: nome } } });
  return riscos;
}

/** Os avisos sem reconhecimento: sem estoque, so aqui, teto, precos do canal que ficam, pausados. */
export function avisosDaImportacao(previa: CatalogImportPreview): CasaTexto[] {
  const p = previa.plan.preview;
  const avisos: CasaTexto[] = [];
  if (p.productsWithoutRecipe > 0) avisos.push({ key: "cardapio.casa.canais.trazer.aviso.semEstoque", params: { count: p.productsWithoutRecipe } });
  if (p.channelPriceDivergences > 0) avisos.push({ key: "cardapio.casa.canais.trazer.aviso.divergencias", params: { count: p.channelPriceDivergences } });
  if (p.itemsPaused > 0) avisos.push({ key: "cardapio.casa.canais.trazer.aviso.pausados", params: { count: p.itemsPaused } });
  if (previa.plan.localOnly.length > 0) avisos.push({ key: "cardapio.casa.canais.trazer.aviso.soAqui", params: { count: previa.plan.localOnly.length } });
  if (previa.itemsOverCap > 0) {
    const limite = p.itemsToCreate + p.itemsToComplete + p.itemsToLink - previa.itemsOverCap;
    avisos.push({ key: "cardapio.casa.canais.trazer.aviso.teto", params: { count: previa.itemsOverCap, limite } });
  }
  if (previa.plan.sharedCategories?.length) {
    avisos.push({ key: "cardapio.casa.canais.trazer.aviso.compartilhadas", params: { nomes: previa.plan.sharedCategories.map((item) => item.name).join(", ") } });
  }
  return avisos;
}

export type FaltaDaImportacao = "riscos" | "praca" | "motivo" | "codigo";

export type RitualDaImportacao = {
  oferecido: boolean;
  conexaoImpede: readonly string[];
  /** A praca dos produtos novos e obrigatoria (cria produto e ha praca ligada). */
  pedePraca: boolean;
  podeTrazer: boolean;
  faltas: FaltaDaImportacao[];
};

/** O estado do ritual pela porta de `canImportCatalog`, com o que falta escrito. */
export function ritualDaImportacao(entrada: {
  previa: CatalogImportPreview | null;
  publicId: string;
  confirmacao: string;
  motivo: string;
  cientes: { casa: boolean; nome: boolean };
  praca: string;
  pracasLigadas: number;
  pendente: boolean;
  inutil: boolean;
  travada: boolean;
  permitido: boolean;
}): RitualDaImportacao {
  const { previa, publicId, confirmacao, motivo, cientes, praca, pracasLigadas, pendente, inutil, travada, permitido } = entrada;
  const detalhe = previa?.plan ?? null;
  const trabalho = detalhe !== null && hasImportWork(detalhe.items);
  const acionavel = trabalho && !inutil;
  const conexaoImpede = acionavel ? (previa?.connectionBlockers ?? []) : [];
  const oferecido = acionavel && conexaoImpede.length === 0 && !travada;
  const pedePraca = needsKitchenStation({ items: detalhe?.items, stationOptions: pracasLigadas });
  const podeTrazer = canImportCatalog({
    plan: previa,
    publicId,
    confirm: confirmacao.trim(),
    reason: motivo,
    houseAcknowledged: cientes.casa,
    matchAcknowledged: cientes.nome,
    kitchenStationId: praca,
    stationOptions: pracasLigadas,
    pending: pendente,
    expired: inutil,
    locked: travada,
    allowed: permitido,
  });
  const faltas: FaltaDaImportacao[] = [];
  if (oferecido && detalhe) {
    if ((countHousePriceAdoptions(detalhe.items) > 0 && !cientes.casa) || (countNameMatches(detalhe.items) > 0 && !cientes.nome)) faltas.push("riscos");
    if (pedePraca && !praca) faltas.push("praca");
    const letras = motivo.trim().length;
    if (letras < IMPORT_REASON_MIN || letras > IMPORT_REASON_MAX) faltas.push("motivo");
    if (confirmacao.trim() !== publicId) faltas.push("codigo");
  }
  return { oferecido, conexaoImpede, pedePraca, podeTrazer, faltas };
}

/** 409 da importacao: o cardapio do iFood mudou durante a revisao; a identidade vencida pede confirmar de novo. */
export function conflitoDaImportacao(erro: unknown): "mudou" | "confirmar" | null {
  if (!(erro instanceof ApiError)) return null;
  const codigo = serverErrorCode(erro);
  if (codigo === "MFA_STEP_UP_REQUIRED" || codigo === "MFA_STEP_UP_CANCELLED") return "confirmar";
  return erro.status === 409 ? "mudou" : null;
}

const PALAVRA_DO_DESFECHO: Readonly<Record<CatalogImportItemResult["outcome"], string>> = {
  CREATED: "cardapio.casa.canais.trazer.palavra.criado",
  COMPLETED: "cardapio.casa.canais.trazer.palavra.completado",
  LINKED: "cardapio.casa.canais.trazer.palavra.vinculado",
  UNCHANGED: "cardapio.casa.canais.trazer.palavra.semMudanca",
  SKIPPED: "cardapio.casa.canais.trazer.palavra.pulado",
};

export function palavraDaImportacao(item: CatalogImportItemResult): string {
  return PALAVRA_DO_DESFECHO[item.outcome];
}

export type ResumoDaImportacao = { textos: CasaTexto[]; tocados: number; pulados: number; reivindicar: number };

/** O resumo da resposta do servidor: o que nasceu, completou e vinculou; o que ficou para a proxima; o que espera publicar. */
export function resumoDaImportacao(resultado: CatalogImportResult): ResumoDaImportacao {
  const s = resultado.summary;
  const partes: [string, number][] = [
    ["cardapio.casa.canais.trazer.resultado.criados", s.created],
    ["cardapio.casa.canais.trazer.resultado.completados", s.completed],
    ["cardapio.casa.canais.trazer.resultado.vinculados", s.linked],
  ];
  return {
    textos: partes.filter(([, n]) => n > 0).map(([key, count]) => ({ key, params: { count } })),
    tocados: countImportedItems(s),
    pulados: s.skipped,
    reivindicar: needsPublishToClaim(resultado) ? resultado.claimPending : 0,
  };
}

/** As linhas da revisao, na ordem do painel de Integracoes (a paridade que o teste prende). */
export function linhasDaImportacao(previa: CatalogImportPreview | null): ImportReviewRow[] {
  return previa ? importReviewRows(previa.plan.items) : [];
}
