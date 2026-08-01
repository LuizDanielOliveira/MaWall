/**
 * Regras da tela de publicacao de cardapio — modulo PURO.
 *
 * Publicar cardapio e a unica operacao do Centro de Integracoes que ESCREVE na
 * loja do cliente: preco errado publicado vende no prejuizo ate alguem
 * perceber. Por isso a aritmetica que decide o que aparece na revisao e o que
 * libera o botao vive aqui, fora do React, coberta por `pnpm --filter web test`.
 *
 * O que estivesse dentro do componente so seria verificado abrindo a tela — e
 * uma regressao no gate nao tem sintoma visual: o botao simplesmente aceita
 * antes da hora.
 */

/** Minimo/maximo que o servidor exige na justificativa auditavel. */
export const CATALOG_REASON_MIN = 12;
export const CATALOG_REASON_MAX = 500;

/**
 * Validade do plano lido do parceiro.
 *
 * A leitura do catalogo e AO VIVO: se alguem mexer no preco pelo portal do
 * parceiro depois da revisao, o delta na tela passa a ser ficcao e o operador
 * confirmaria numeros que nao existem mais. Cinco minutos e o limite em que a
 * tela prefere reler a insistir num retrato velho.
 */
export const CATALOG_PLAN_TTL_MS = 5 * 60_000;

/**
 * Providers que sabem receber o nosso cardapio.
 *
 * Lista explicita, nao heuristica: um provider novo aparecer com o botao de
 * publicar por padrao ofereceria uma escrita que o adapter nao implementa, e a
 * falha apareceria so depois do gate de confirmacao — no pior momento
 * possivel, quando o operador ja acredita que a operacao vai acontecer.
 */
const PROVIDERS_WITH_CATALOG_PUBLICATION = new Set(["ifood"]);

export function providerSupportsCatalogPublication(provider) {
  return PROVIDERS_WITH_CATALOG_PUBLICATION.has(provider);
}

/**
 * Preco que esta publicado hoje no parceiro, derivado do delta.
 *
 * O plano nao devolve o preco anterior, so a diferenca. Sem esta derivacao a
 * revisao mostraria apenas "vai ficar R$ 32,00", e o operador nao teria como
 * ver que hoje esta R$ 45,00 — que e exatamente a informacao que impede
 * publicar uma queda de preco por engano.
 *
 * `null` significa CREATE: nao existe preco anterior para comparar.
 */
export function publishedPriceCents(item) {
  if (item.priceDeltaCents === null || item.priceDeltaCents === undefined) {
    return null;
  }
  return item.priceCents - item.priceDeltaCents;
}

/** O plano muda algo? Nada a mudar significa nao oferecer publicacao. */
export function hasCatalogChanges(items) {
  return (items ?? []).some((item) => item.action !== "UNCHANGED");
}

/**
 * Itens que MUDAM e subiriam com o preco da casa.
 *
 * Marketplace cobra comissao, entao publicar o preco do balcao vende com a
 * margem reduzida pela taxa. Itens UNCHANGED ficam fora da conta de proposito:
 * eles nao serao reescritos nesta publicacao, e inflar o aviso com o cardapio
 * inteiro ensinaria o operador a ignora-lo.
 */
export function countHousePricedChanges(items) {
  return (items ?? []).filter(
    (item) => item.action !== "UNCHANGED" && item.priceSource === "HOUSE",
  ).length;
}

/**
 * Ordem de revisao.
 *
 * A regra e "o que pode custar dinheiro primeiro":
 *   1. mudanca de PRECO, da maior variacao para a menor — o item de maior
 *      variacao nunca pode ficar abaixo da dobra;
 *   2. item NOVO, que passa a aparecer na loja;
 *   3. mudanca sem preco (nome/status), que e reversivel e barata;
 *   4. sem mudanca, que existe so para o operador conferir que nao sumiu.
 *
 * Desempate por nome para a lista nao dancar entre renders com o mesmo plano.
 */
function reviewRank(item) {
  if (item.action === "UNCHANGED") return 3;
  if (item.action === "CREATE") return 1;
  return item.priceDeltaCents ? 0 : 2;
}

export function catalogReviewRows(items, options = {}) {
  const includeUnchanged = options.includeUnchanged === true;
  return (items ?? [])
    .filter((item) => includeUnchanged || item.action !== "UNCHANGED")
    .map((item) => {
      const deltaCents = item.priceDeltaCents ?? null;
      return {
        item,
        publishedCents: publishedPriceCents(item),
        deltaCents,
        direction: !deltaCents ? "flat" : deltaCents > 0 ? "up" : "down",
        // O selo de complementos ja vem decidido daqui: a linha do JSX nao
        // pode ter regra propria de quando mostrar, senao o teste do modulo
        // puro passa e a tela diverge sem sintoma.
        modifiers: itemModifierSummary(item),
        // O selo de foto tambem: e o modulo puro que le o campo REAL do fio.
        photo: itemPhotoGoesUp(item),
      };
    })
    .sort((left, right) => {
      const byRank = reviewRank(left.item) - reviewRank(right.item);
      if (byRank !== 0) return byRank;
      const byMagnitude =
        Math.abs(right.deltaCents ?? 0) - Math.abs(left.deltaCents ?? 0);
      if (byMagnitude !== 0) return byMagnitude;
      return left.item.name.localeCompare(right.item.name);
    });
}

/**
 * Selo de complementos do item na revisao.
 *
 * As contagens sao DERIVADAS de `optionGroups`, que e o campo que o servidor
 * realmente envia (`ItemPlan.optionGroups`). A versao anterior lia
 * `optionGroupsCount`/`optionsCount` — campos que nunca existiram no fio — e o
 * selo ficou morto na tela sem sintoma: por isso a derivacao vive aqui, no
 * modulo puro que o contrato compara com o servidor.
 *
 * `null` quando nada sobe: o caso comum (item sem grupo) NAO ganha ruido —
 * selo em toda linha ensinaria o operador a ignora-lo justamente no item que
 * tem escolhas, que e onde o preco final do pedido muda no parceiro.
 *
 * Campo ausente ou fora de forma conta como vazio: melhor a revisao omitir o
 * selo do que quebrar a tela inteira. Grupo sem opcao ativa nao sobe, entao
 * "2 grupos · 0 opcoes" seria mentira dupla — sem opcao, sem selo.
 */
export function itemModifierSummary(item) {
  const groups = Array.isArray(item?.optionGroups) ? item.optionGroups : [];
  const options = groups.reduce(
    (total, group) =>
      total + (Array.isArray(group?.options) ? group.options.length : 0),
    0,
  );
  if (groups.length <= 0 || options <= 0) return null;
  return { groups: groups.length, options };
}

/**
 * A foto sobe com o item nesta publicacao?
 *
 * Le `imageUrl` — o campo REAL do plano do servidor: e a foto que o pipeline
 * de imagem vai subir junto do PUT. O selo afirma o que a publicacao FAZ, nao
 * o que o produto tem cadastrado; `hasImage`, o booleano que a tela esperava
 * antes, nunca chegou do fio e deixou o selo invisivel.
 */
export function itemPhotoGoesUp(item) {
  return typeof item?.imageUrl === "string" && item.imageUrl.length > 0;
}

/**
 * O item do resultado carrega aviso de foto?
 *
 * O campo e `photoWarning`, o nome do SERVIDOR (`PublishedItemResult`): o
 * apelido `imageWarning` que o cliente inventou nunca existia em runtime e o
 * aviso jamais renderizava — o operador concluia que a foto estava no ar.
 * So existe quando o ITEM subiu e a foto nao: preco e disponibilidade sao
 * essenciais, foto e acessorio. String vazia conta como ausencia — renderizar
 * um aviso sem texto seria uma faixa amarela muda.
 */
export function hasImageWarning(entry) {
  return typeof entry?.photoWarning === "string" && entry.photoWarning.length > 0;
}

/** O plano lido ja passou da validade? Sem carimbo, trata como vencido. */
export function isCatalogPlanExpired(readAtMs, now = Date.now()) {
  if (!readAtMs || !Number.isFinite(readAtMs)) return true;
  return now - readAtMs > CATALOG_PLAN_TTL_MS;
}

/**
 * O botao de publicar pode liberar?
 *
 * Cada clausula corresponde a uma recusa que o servidor tambem faz (confirm
 * diferente do publicId, justificativa fora de 12..500) ou a um risco que so a
 * tela pode cobrar: reconhecer que vai publicar preco de salao num canal com
 * comissao, e reconhecer a maior variacao de preco do lote.
 *
 * Os reconhecimentos sao exigidos SOMENTE quando ha o que reconhecer. Checkbox
 * obrigatorio em plano sem risco viraria ritual, e ritual e o que faz o
 * operador marcar sem ler justamente no dia em que havia risco.
 */
export function canPublishCatalog(input) {
  const {
    plan = null,
    publicId = "",
    confirm = "",
    reason = "",
    houseAcknowledged = false,
    swingAcknowledged = false,
    pending = false,
    expired = false,
    locked = false,
    allowed = true,
  } = input ?? {};

  // `allowed` e a permissao de cardapio do usuario (menu.manage). O servidor
  // recusa com 403 de qualquer forma; sem o gate aqui, a tela deixaria o
  // operador percorrer o ritual inteiro (leitura ao vivo, reconhecimentos,
  // justificativa) para descobrir a recusa no ultimo clique.
  if (!plan || pending || expired || locked || !allowed) return false;

  // O plano do servidor vem ANINHADO em `plan`; ler o envelope achatado ja
  // quebrou esta tela uma vez.
  const detail = plan.plan ?? null;
  if (!detail) return false;

  // Sem a assinatura o publish e recusado com 400: ela prova O QUE o operador
  // confirmou. Um preview sem fingerprint nao pode liberar o botao.
  if (!/^[a-f0-9]{64}$/.test(plan.planFingerprint ?? "")) return false;
  // Veredito fail-closed do servidor (blockers de cardapio + de conexao +
  // "nada a mudar"). As clausulas abaixo repetem as partes que a tela sabe
  // explicar, mas a ausencia do veredito nunca vira permissao.
  if (plan.publishable !== true) return false;

  if ((detail.blockers?.length ?? 0) > 0) return false;
  if (!hasCatalogChanges(detail.items)) return false;
  if (!publicId || confirm !== publicId) return false;

  const reasonLength = reason.trim().length;
  if (reasonLength < CATALOG_REASON_MIN || reasonLength > CATALOG_REASON_MAX) {
    return false;
  }

  if (countHousePricedChanges(detail.items) > 0 && !houseAcknowledged) {
    return false;
  }
  if ((detail.preview?.largestPriceSwingCents ?? 0) > 0 && !swingAcknowledged) {
    return false;
  }
  return true;
}

/**
 * Um item publicado deu certo?
 *
 * O vocabulario e o do SERVIDOR (`PUBLISHED`/`UNCHANGED`/`REJECTED`/
 * `RETRYABLE`/`UNKNOWN`/`SKIPPED`) — a tela ja classificou 100% dos itens como
 * falha uma vez por comparar contra um "SUCCESS" que o servidor nunca envia.
 * `SKIPPED` NAO e sucesso: o item nao subiu. Contar como publicado faria a tela
 * afirmar que o cardapio esta no ar quando parte dele ficou de fora.
 */
export function isPublishedOutcome(outcome) {
  return outcome === "PUBLISHED";
}

/**
 * `UNCHANGED` nao e falha: o item ja esta na loja exatamente como o plano
 * queria. Conta-lo como falha faria toda republicacao de cardapio intacto
 * parecer um desastre de N itens.
 */
export function isFailedPublicationOutcome(outcome) {
  return outcome !== "PUBLISHED" && outcome !== "UNCHANGED";
}

/** Falhas do relatorio, contadas AQUI e nao confiadas a um numero do payload. */
export function countPublicationFailures(items) {
  return (items ?? []).filter((item) => isFailedPublicationOutcome(item.outcome))
    .length;
}
