/**
 * Regras da tela de IMPORTACAO de cardapio — modulo PURO.
 *
 * Espelho do `catalog-publication-ui`, e pelo mesmo motivo: a aritmetica que
 * decide o que a revisao mostra e o que libera o botao nao pode viver dentro do
 * React, porque uma regressao no gate nao tem sintoma visual — o botao
 * simplesmente aceita antes da hora.
 *
 * O que MUDA em relacao a publicacao, e que decide quase todo este arquivo:
 * importar nao escreve na loja do cliente, escreve no CARDAPIO DA CASA. O
 * estrago de um erro nao e vender no prejuizo — e nascer um cardapio com preco
 * de marketplace no salao, ou um produto duplicado ao lado de um que ja
 * existia. Por isso os dois reconhecimentos deste gate sao sobre PRECO DE CASA
 * e sobre PRODUTO QUE JA EXISTE.
 */

/** Minimo/maximo que o servidor exige na justificativa auditavel. */
export const IMPORT_REASON_MIN = 12;
export const IMPORT_REASON_MAX = 500;

/**
 * Validade do plano lido do parceiro. Mesmo TTL da publicacao pelo mesmo
 * motivo: a leitura e AO VIVO, e um preco alterado no portal depois da revisao
 * transforma os numeros da tela em ficcao.
 */
export const IMPORT_PLAN_TTL_MS = 5 * 60_000;

/**
 * Providers cujo cardapio sabemos LER.
 *
 * Lista explicita, nao heuristica, pela mesma razao da publicacao — e note que
 * ela e conceitualmente mais larga: ler catalogo e mais barato que escrever, e
 * um provider pode entrar aqui antes de entrar la.
 */
const PROVIDERS_WITH_CATALOG_IMPORT = new Set(["ifood"]);

export function providerSupportsCatalogImport(provider) {
  return PROVIDERS_WITH_CATALOG_IMPORT.has(provider);
}

/** O plano faz alguma coisa? Nada a fazer significa nao oferecer o botao. */
export function hasImportWork(items) {
  return (items ?? []).some((item) => item.action !== "UNCHANGED");
}

/**
 * Itens que vao NASCER com o preco do parceiro como preco da casa.
 *
 * E o aviso mais importante da tela. O preco do marketplace costuma embutir a
 * comissao: importado sem revisao, o mesmo numero passa a ser cobrado no salao,
 * e a casa vende mais caro do que decidiu sem ninguem ter decidido nada.
 */
export function countHousePriceAdoptions(items) {
  return (items ?? []).filter(
    (item) =>
      item.action === "CREATE" &&
      (item.notes ?? []).some(
        (note) => note.code === "HOUSE_PRICE_FROM_PARTNER",
      ),
  ).length;
}

/**
 * Itens que a importacao vai casar com um produto que JA existe aqui.
 *
 * Merece reconhecimento proprio porque e a decisao irreversivel do plano: casar
 * errado escreve preco de canal e vinculo no produto errado, e desfazer isso
 * exige achar o vinculo na reconciliacao. Casamento por NOME e o unico que pode
 * errar — `EXTERNAL_CODE` e `MAPPING` sao prova, nao inferencia.
 */
export function countNameMatches(items) {
  return (items ?? []).filter(
    (item) => item.action !== "UNCHANGED" && item.matchedBy === "NAME",
  ).length;
}

/** Linhas da revisao, na ordem em que o operador precisa le-las. */
export function importReviewRows(items, options) {
  const includeUnchanged = options?.includeUnchanged === true;
  const rows = [];
  for (const item of items ?? []) {
    if (!includeUnchanged && item.action === "UNCHANGED") continue;
    rows.push({
      item,
      /**
       * Preco da casa que EXISTE hoje aqui, derivado das notas. `null` quando o
       * produto vai nascer — nao ha preco anterior para comparar. Sem isto a
       * linha diria "R$ 6,00" sem dizer que aqui esta R$ 5,00, que e exatamente
       * o numero que faz o operador olhar duas vezes.
       */
      localHouseCents: houseNote(item)?.localCents ?? null,
      channelDivergence: divergenceNote(item) ?? null,
      groups: countPlannedGroups(item),
      options: countPlannedOptions(item),
      /** Selo de "vai completar campo vazio": so quando ha o que completar. */
      fills: item.fills ?? [],
    });
  }
  // ACAO primeiro (criar antes de completar antes de vincular), nome depois: a
  // revisao e lida de cima para baixo, e o que CRIA produto e o que muda o
  // cardapio de verdade.
  const weight = { CREATE: 0, COMPLETE: 1, LINK: 2, UNCHANGED: 3 };
  return rows.sort(
    (left, right) =>
      (weight[left.item.action] ?? 9) - (weight[right.item.action] ?? 9) ||
      left.item.name.localeCompare(right.item.name),
  );
}

function houseNote(item) {
  return (item.notes ?? []).find(
    (note) => note.code === "HOUSE_PRICE_DIFFERS",
  );
}

function divergenceNote(item) {
  return (item.notes ?? []).find(
    (note) => note.code === "CHANNEL_PRICE_DIVERGES",
  );
}

/**
 * Grupos que a importacao vai criar OU vincular a este item.
 *
 * Grupo `REUSE` que ja esta vinculado nao entra: contar como trabalho faria o
 * selo prometer uma mudanca que nao acontece.
 */
export function countPlannedGroups(item) {
  return (item?.groups ?? []).filter(
    (group) => group.action === "CREATE" || group.linkToProduct,
  ).length;
}

export function countPlannedOptions(item) {
  return (item?.groups ?? []).reduce(
    (total, group) =>
      total +
      (group.options ?? []).filter((option) => option.action === "CREATE")
        .length,
    0,
  );
}

export function isImportPlanExpired(readAtMs, now = Date.now()) {
  if (!readAtMs) return false;
  return now - readAtMs > IMPORT_PLAN_TTL_MS;
}

/**
 * O botao pode ser liberado?
 *
 * Fail-closed em cada clausula: a ausencia do veredito do servidor
 * (`importable`) nunca vira permissao, e cada reconhecimento so e exigido
 * quando o plano prova que aquele risco existe.
 */
export function canImportCatalog(input) {
  const {
    plan = null,
    publicId = "",
    confirm = "",
    reason = "",
    houseAcknowledged = false,
    matchAcknowledged = false,
    kitchenStationId = "",
    stationOptions = 0,
    pending = false,
    expired = false,
    locked = false,
    allowed = true,
  } = input ?? {};

  // `allowed` e a permissao de cardapio (menu.manage + product.view). O
  // servidor recusa com 403 de qualquer jeito; sem o gate aqui a tela deixaria
  // o operador percorrer o ritual inteiro para descobrir a recusa no ultimo
  // clique — o mesmo erro que a publicacao ja cometeu uma vez.
  if (!plan || pending || expired || locked || !allowed) return false;

  const detail = plan.plan ?? null;
  if (!detail) return false;

  // Sem a assinatura o import volta 400: ela prova O QUE foi confirmado.
  if (!/^[a-f0-9]{64}$/.test(plan.planFingerprint ?? "")) return false;
  if (plan.importable !== true) return false;

  if (!hasImportWork(detail.items)) return false;
  if (!publicId || confirm !== publicId) return false;

  const reasonLength = reason.trim().length;
  if (reasonLength < IMPORT_REASON_MIN || reasonLength > IMPORT_REASON_MAX) {
    return false;
  }

  if (countHousePriceAdoptions(detail.items) > 0 && !houseAcknowledged) {
    return false;
  }
  if (countNameMatches(detail.items) > 0 && !matchAcknowledged) return false;

  // Praca de producao dos produtos que NASCEM. Produto sem praca nao chega na
  // cozinha: o `direct-order` recusa o pedido, e no caminho que aceita o item
  // nasce ja entregue e ninguem prepara nada. Um cardapio importado assim
  // aceita pedido do iFood e nao produz comida.
  //
  // Exigido SO quando ha praca para escolher: filial sem praca cadastrada nao
  // tem decisao a tomar, e travar o botao ali seria um beco sem saida.
  if (needsKitchenStation({ items: detail.items, stationOptions })) {
    if (!kitchenStationId) return false;
  }

  return true;
}

/**
 * Esta importacao precisa que alguem escolha a praca de producao?
 *
 * So quando ela CRIA produto (completar ou vincular nao mexe na praca de um
 * produto que ja existe) e so quando existe praca cadastrada para escolher.
 */
export function needsKitchenStation(input) {
  const { items = [], stationOptions = 0 } = input ?? {};
  if (stationOptions <= 0) return false;
  return (items ?? []).some((item) => item.action === "CREATE");
}

/**
 * A importacao deixou algo pendente que so a PUBLICACAO resolve?
 *
 * Enquanto `claimPending` for maior que zero, os itens estao vinculados mas
 * ainda nao carregam o nosso codigo no parceiro — e o vinculo morre se a
 * conexao for reiniciada. A tela precisa dizer isso; silenciar transformaria um
 * passo obrigatorio em conhecimento tribal.
 */
export function needsPublishToClaim(result) {
  return (result?.claimPending ?? 0) > 0;
}

/** Total de itens que a importacao efetivamente tocou. */
export function countImportedItems(summary) {
  if (!summary) return 0;
  return (
    (summary.created ?? 0) + (summary.completed ?? 0) + (summary.linked ?? 0)
  );
}
