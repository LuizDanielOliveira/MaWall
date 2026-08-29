/**
 * Rotulo, severidade e ACAO das pendencias de conferencia de cardapio — modulo
 * PURO.
 *
 * A conferencia de catalogo produz quatro tipos novos de pendencia. Elas ja
 * chegavam na lista de pendencias (`GET .../reconciliation/issues` nao filtra
 * por tipo), e e por isso que este arquivo e sobre ROTULO e nao sobre
 * transporte: sem ele o operador ja via as linhas — mostrando literalmente
 * `CATALOG_PRICE_DRIFT` como titulo, a palavra `CRITICAL` como severidade e
 * nenhum botao. Visivel e inacionavel e pior que ausente: ocupa a fila que o
 * operador usa para decidir o que fazer hoje.
 *
 * O QUE CADA TIPO SIGNIFICA, e por que a severidade e essa (as tres decisoes
 * sao do servidor, em `catalog-reconciliation.ts`; aqui elas so ganham nome):
 *
 * - `CATALOG_PRICE_DRIFT` — CRITICO. Dinheiro em vitrine aberta: cada pedido
 *   que entra ate alguem olhar sai pelo numero errado, e nao ha estorno de
 *   margem.
 * - `CATALOG_AVAILABILITY_DRIFT` — CRITICO quando o PARCEIRO vende o que a casa
 *   nao produz (vira pedido aceito e nao entregue: cancelamento, nota do
 *   parceiro, cliente sem comida); AVISO no inverso, que e venda perdida — doi,
 *   mas nao quebra pedido nenhum. A assimetria e do servidor e esta tela nao
 *   pode achata-la.
 * - `CATALOG_NAME_DRIFT` — AVISO. O cliente ve outro nome; ninguem perde
 *   dinheiro.
 * - `CATALOG_PARTNER_ONLY_ITEM` — AVISO, e o UNICO dos quatro com botao: o
 *   servidor aceita `CATALOG_PARTNER_ONLY_ITEM` na rota de mapeamento manual
 *   (ver a lista em `integration-reconciliation.service.ts`), porque a pergunta
 *   dele — "existe um item la sem produto daqui" — e a mesma de
 *   `MAPPING_MISSING` e se resolve pela mesma acao.
 */

export const CATALOG_ISSUE_TYPES = [
  "CATALOG_PRICE_DRIFT",
  "CATALOG_NAME_DRIFT",
  "CATALOG_AVAILABILITY_DRIFT",
  "CATALOG_PARTNER_ONLY_ITEM",
];

/**
 * Tipos que a rota de mapeamento manual ACEITA.
 *
 * Espelho literal da lista do servidor. Manter a lista aqui e nao inferir por
 * "tem entityType e externalId" e deliberado: aquela heuristica ofereceria o
 * botao para `CATALOG_PRICE_DRIFT`, que tem os dois campos e cujo problema nao
 * e mapeamento nenhum — e o operador levaria 400 depois de preencher tudo.
 */
export const MAPPABLE_ISSUE_TYPES = [
  "MAPPING_MISSING",
  "LOCAL_TARGET_MISSING",
  "CATALOG_PARTNER_ONLY_ITEM",
];

export function isCatalogIssue(issueType) {
  return CATALOG_ISSUE_TYPES.includes(issueType);
}

/**
 * Esta pendencia tem botao de mapear?
 *
 * Recebe a pendencia inteira e nao so o tipo porque a rota tambem exige
 * `entityType` e `externalId` — sem os dois o servidor recusa com 400, e um
 * botao que abre um formulario condenado e pior que botao nenhum.
 */
export function canMapIssue(issue) {
  if (!issue) return false;
  return (
    MAPPABLE_ISSUE_TYPES.includes(issue.issueType) &&
    Boolean(issue.entityType) &&
    Boolean(issue.externalId)
  );
}

/**
 * A severidade que a tela mostra.
 *
 * Le a do SERVIDOR e nao deriva do tipo: `CATALOG_AVAILABILITY_DRIFT` e
 * critico ou aviso conforme o SENTIDO da divergencia, e so o servidor sabe o
 * sentido. Derivar aqui achataria a assimetria e faria "o parceiro esta
 * vendendo o que nao sai da cozinha" parecer tao urgente quanto "esqueci de
 * despausar la".
 *
 * O default e `WARNING` e nao `CRITICAL`: um tipo novo que ainda nao tem
 * tratamento nao deve gritar no topo da fila.
 */
export function catalogIssueSeverity(issue) {
  return issue?.severity === "CRITICAL" ? "CRITICAL" : "WARNING";
}

/**
 * O nome que encabeca a linha.
 *
 * A ordem importa. `productName` primeiro porque e o que o produtor de
 * marketplace grava; `localProductName` depois porque e o que a conferencia de
 * cardapio grava nos tres tipos casados; o codigo do parceiro por ultimo, so
 * para nao deixar a linha sem titulo.
 *
 * O tipo cru NUNCA e titulo: `CATALOG_PRICE_DRIFT` no lugar do nome do produto
 * foi exatamente o sintoma que este modulo veio consertar.
 */
export function catalogIssueTitle(issue) {
  return (
    issue?.expected?.productName ??
    issue?.expected?.localProductName ??
    issue?.expected?.name ??
    issue?.externalId ??
    null
  );
}

/**
 * A evidencia, ja resolvida no formato que a tela imprime.
 *
 * Devolve um objeto discriminado por `kind` em vez de uma string pronta porque
 * a formatacao de dinheiro e de data pertence ao componente (regionalizacao
 * ativa), e a DECISAO de qual par comparar pertence aqui.
 *
 * `null` quando a pendencia nao e de catalogo ou nao tem os dois lados: meia
 * evidencia ("agora custa R$ 30") sem o outro lado nao diz se subiu ou desceu.
 */
export function catalogIssueEvidence(issue) {
  if (!issue || !isCatalogIssue(issue.issueType)) return null;
  const expected = issue.expected ?? {};
  const actual = issue.actual ?? {};

  if (issue.issueType === "CATALOG_PRICE_DRIFT") {
    if (
      typeof expected.priceCents !== "number" ||
      typeof actual.priceCents !== "number"
    ) {
      return null;
    }
    return {
      kind: "PRICE",
      expectedCents: expected.priceCents,
      actualCents: actual.priceCents,
      /*
       * A ORIGEM viaja junto com o preco, e e o campo que mais muda a conduta.
       * "Esperado R$ 32" quando esse 32 e o preco do SALAO nao quer dizer
       * "conserte no parceiro": quer dizer que ninguem decidiu preco para este
       * canal, e corrigir la publicaria a comissao dentro do preco do salao.
       * Nesse caso a acao certa e decidir o preco do canal, na outra tela.
       */
      priceSource: expected.priceSource ?? null,
      fromHousePrice: expected.priceSource === "HOUSE_PRICE",
    };
  }

  if (issue.issueType === "CATALOG_NAME_DRIFT") {
    if (typeof expected.name !== "string" || typeof actual.name !== "string") {
      return null;
    }
    return { kind: "NAME", expectedName: expected.name, actualName: actual.name };
  }

  if (issue.issueType === "CATALOG_AVAILABILITY_DRIFT") {
    if (
      typeof expected.sellable !== "boolean" ||
      typeof actual.sellable !== "boolean"
    ) {
      return null;
    }
    return {
      kind: "AVAILABILITY",
      houseSellable: expected.sellable,
      partnerSellable: actual.sellable,
      /*
       * O sentido PERIGOSO tem nome proprio: o parceiro vendendo o que a casa
       * nao produz. E o unico dos dois que vira pedido aceito e nao entregue.
       */
      partnerSellingWhatHouseCannot:
        actual.sellable === true && expected.sellable === false,
      isActive: expected.isActive ?? null,
      isAvailable: expected.isAvailable ?? null,
    };
  }

  return {
    kind: "PARTNER_ONLY",
    partnerName: expected.productName ?? null,
    partnerPriceCents:
      typeof actual.priceCents === "number" ? actual.priceCents : null,
    partnerStatus: actual.status ?? null,
  };
}

/**
 * O que o operador FAZ com esta pendencia.
 *
 * Tres respostas e nao duas, porque "nao ha botao" e diferente de "o botao esta
 * em outra tela". Uma divergencia de preco nascida de `HOUSE_PRICE` se resolve
 * decidindo o preco do canal (aba Cardapio da conexao) e nao mexendo no
 * parceiro — e a tela precisa dizer isso, senao o operador corrige no lugar
 * errado e a divergencia volta na proxima leitura.
 */
export function catalogIssueAction(issue) {
  if (canMapIssue(issue)) return "MAP";
  const evidence = catalogIssueEvidence(issue);
  if (evidence?.kind === "PRICE" && evidence.fromHousePrice) {
    return "SET_CHANNEL_PRICE";
  }
  if (!isCatalogIssue(issue?.issueType)) return "NONE";
  return "REPUBLISH";
}
