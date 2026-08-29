/**
 * Reconciliacao de CARDAPIO entre o parceiro e a casa — modulo PURO.
 *
 * POR QUE ISTO EXISTE (27/08/2026). A conciliacao que ja havia
 * (`integration-reconciliation.service.ts`) cobre PEDIDO, ITEM, PAGAMENTO e
 * DOCUMENTO FISCAL: ela compara o que o parceiro nos ENVIOU (linhas de
 * `IntegrationExternalRecord`) contra o que materializamos. Cardapio nao passa
 * por ali — nao ha `IntegrationExternalRecord` de produto vindo do iFood — e a
 * palavra "catalog" nao aparecia uma unica vez naquele arquivo.
 *
 * O buraco que isso deixava e caro e silencioso: depois de importar ou
 * publicar, NADA reconferia. Alguem muda o preco pelo portal do parceiro, ou
 * pausa um item la, ou renomeia — e a casa continua achando que a vitrine e a
 * que ela decidiu. Preco divergente vende com a margem errada por semanas; item
 * disponivel la e pausado aqui vira pedido que a cozinha nao pode produzir.
 *
 * DUAS REGRAS ORGANIZAM O MODULO:
 *
 * 1. **A identidade e a MESMA da importacao.** A escada
 *    `externalCode -> vinculo -> nome normalizado` vem de
 *    `matchPartnerItemToLocalProduct` (catalog-import.ts), importada e nao
 *    copiada. Duas copias de uma regra de identidade divergem, e no dia em que
 *    divergirem esta reconciliacao vai acusar como "so do parceiro" exatamente
 *    o item que a importacao acabou de vincular.
 * 2. **A verdade e a NOSSA, e a divergencia e do parceiro.** `expected` carrega
 *    o que a casa decidiu; `actual`, o que esta publicado la. Este modulo nunca
 *    conclui que a casa errou — ele so mostra os dois numeros lado a lado, com
 *    a origem do nosso (preco de canal ou preco da casa) explicita.
 *
 * Modulo puro pelo mesmo motivo do par `catalog-import.ts` /
 * `catalog-import.service.ts`: a decisao de O QUE diverge nao precisa de rede
 * nem de banco, e testa-la sem os dois e o que torna barato cobrir os casos de
 * borda que importam (preco de canal zero, item sem id, dois itens do parceiro
 * disputando o mesmo produto).
 */

import type { PartnerCatalogSnapshot } from './catalog-publication';
import {
  indexLocalProductsByNameKey,
  matchPartnerItemToLocalProduct,
} from './catalog-import';
import { productNameKey } from './channel-order-materializer';

/**
 * Os tipos de pendencia que ESTE produtor grava em
 * `IntegrationReconciliationIssue`.
 *
 * Nomes proprios (prefixo `CATALOG_`) e nao reaproveitamento de
 * `LOCAL_VALUE_DRIFT`: a lista existente descreve divergencia entre um registro
 * que o parceiro nos MANDOU e a linha que criamos a partir dele. Aqui a fonte e
 * uma leitura ao vivo do cardapio do parceiro, o alvo e uma decisao comercial
 * da casa, e a acao do operador e outra (mudar preco, republicar, despausar).
 * Misturar os dois faria a tela oferecer "mapear destino local" para um item
 * cujo problema e que ele custa R$ 2 a mais la.
 *
 * A lista tambem e o que permite fechar SO as pendencias deste produtor quando
 * o cardapio converge — ver `resolveOpenReconciliationIssues`.
 */
export const CATALOG_RECONCILIATION_ISSUE_TYPES = [
  'CATALOG_PRICE_DRIFT',
  'CATALOG_NAME_DRIFT',
  'CATALOG_AVAILABILITY_DRIFT',
  'CATALOG_PARTNER_ONLY_ITEM',
] as const;

export type CatalogReconciliationIssueType =
  (typeof CATALOG_RECONCILIATION_ISSUE_TYPES)[number];

/**
 * Prefixo da chave de dedupe.
 *
 * A chave unica da tabela e `(connectionId, executionRevision, issueKey)`, e o
 * outro produtor usa `reconciliation:`. Prefixo proprio e o que impede que um
 * item que aparece nos dois mundos colida — o segundo a gravar sobrescreveria
 * a pendencia do primeiro em silencio.
 */
export const CATALOG_ISSUE_KEY_PREFIX = 'catalog-reconciliation';

/**
 * Produto local como a comparacao precisa ve-lo.
 *
 * Projecao MINIMA de proposito: o planejador de importacao carrega ficha
 * tecnica, foto e grupos porque decide criacao; aqui so se compara vitrine.
 * Ler o que nao se usa custa uma consulta maior de hora em hora, por conexao.
 */
export type LocalCatalogProduct = {
  id: string;
  name: string;
  /** Preco da CASA, em centavos. E o preco publicado quando nao ha o de canal. */
  priceCents: number;
  isActive: boolean;
  isAvailable: boolean;
  /**
   * Preco decidido para ESTE canal. `null` = nao existe linha, e isso significa
   * "usa o preco da casa" e NUNCA "preco zero" — ver a doc de
   * `ProductChannelPrice` no schema. Por isso `??` e nunca `||`: zero e um
   * preco que alguem decidiu (brinde, campanha).
   */
  channelPriceCents: number | null;
};

/** De onde saiu o numero que a casa espera ver publicado. */
export type CatalogPriceSource = 'CHANNEL_PRICE' | 'HOUSE_PRICE';

export type CatalogReconciliationFinding = {
  issueType: CatalogReconciliationIssueType;
  severity: 'WARNING' | 'CRITICAL';
  /** Id do item NO PARCEIRO. E a identidade externa da pendencia. */
  externalId: string;
  /** Produto daqui, quando a escada de identidade casou. */
  localProductId: string | null;
  /** O que a CASA decidiu. */
  expected: Record<string, unknown>;
  /** O que esta publicado no PARCEIRO. */
  actual: Record<string, unknown>;
};

export type CatalogReconciliationDiff = {
  findings: CatalogReconciliationFinding[];
  /** Itens do parceiro lidos, ja descontados os ilegiveis. */
  partnerItems: number;
  /** Itens do parceiro casados com um produto daqui. */
  matched: number;
  /** Itens casados e SEM nenhuma divergencia. */
  converged: number;
  /**
   * Itens descartados por nao terem id ou nome legivel.
   *
   * Contados e nao virados em pendencia: sem `externalId` nao ha chave de
   * dedupe possivel, e uma pendencia sem chave estavel nasceria de novo a cada
   * hora e nunca se resolveria.
   */
  unreadable: number;
};

/**
 * O preco que a casa espera ver publicado neste canal, e de onde ele vem.
 *
 * Exportada porque o CRUD de preco por canal mostra exatamente este par ao
 * operador: sem a origem, "R$ 32,00" nao diz se alguem decidiu aquele numero
 * para o canal ou se e o preco do salao vazando com a comissao dentro.
 */
export function expectedChannelPrice(product: {
  priceCents: number;
  channelPriceCents: number | null;
}): { priceCents: number; source: CatalogPriceSource } {
  return product.channelPriceCents === null
    ? { priceCents: product.priceCents, source: 'HOUSE_PRICE' }
    : { priceCents: product.channelPriceCents, source: 'CHANNEL_PRICE' };
}

/**
 * O cardapio do parceiro contra o nosso, item a item.
 *
 * Nao compara categoria nem complemento de proposito: o parceiro reorganiza
 * secao por conta propria (e o portal permite), e transformar isso em pendencia
 * critica encheria a tela de ruido que ninguem vai agir. O que entra aqui e o
 * que o CLIENTE ve e a casa decide: preco, nome e se esta a venda.
 */
export function diffPartnerCatalog(input: {
  partner: PartnerCatalogSnapshot;
  products: readonly LocalCatalogProduct[];
  /** Vinculos gravados: id do item NO PARCEIRO -> id do produto AQUI. */
  mappedProductByPartnerItem: ReadonlyMap<string, string>;
}): CatalogReconciliationDiff {
  const byId = new Map(input.products.map((product) => [product.id, product]));
  const byNameKey = indexLocalProductsByNameKey(input.products);

  const findings: CatalogReconciliationFinding[] = [];
  // Produtos ja reivindicados nesta rodada: dois itens do parceiro nao podem
  // casar com o MESMO produto daqui. Mesma trava do planejador de importacao.
  const claimed = new Set<string>();
  let partnerItems = 0;
  let matched = 0;
  let converged = 0;
  let unreadable = 0;

  for (const partnerItem of input.partner.items) {
    const name = partnerItem.name?.trim() ?? '';
    if (!partnerItem.id || !name) {
      unreadable += 1;
      continue;
    }
    partnerItems += 1;

    const match = matchPartnerItemToLocalProduct<LocalCatalogProduct>(
      {
        id: partnerItem.id,
        externalCode: partnerItem.externalCode,
        nameKey: productNameKey(name),
      },
      {
        byId,
        byNameKey,
        mappedProductByPartnerItem: input.mappedProductByPartnerItem,
      },
    );

    // Item sem produto daqui — ou cujo produto ja foi reivindicado por outro
    // item do parceiro. O segundo caso e "so do parceiro" no sentido que
    // importa: ele NAO tem representacao propria no nosso cardapio, e quem
    // resolver a pendencia vai ter que apontar um produto (ou criar um).
    const local =
      match && !claimed.has(match.local.id) ? match.local : undefined;
    if (!local) {
      findings.push({
        issueType: 'CATALOG_PARTNER_ONLY_ITEM',
        severity: 'WARNING',
        externalId: partnerItem.id,
        localProductId: null,
        expected: {
          localEntityType: 'Product',
          // Nome DO ITEM DO PARCEIRO, e nao de um produto nosso: quem resolve
          // esta pendencia por `mapIssue` grava este nome como
          // `externalNameKey` do vinculo, que e a chave pela qual o pedido
          // chegando reconhece o item quando o parceiro sorteia o codigo.
          productName: name,
        },
        actual: {
          priceCents: partnerItem.priceCents,
          status: partnerItem.status,
        },
      });
      continue;
    }

    claimed.add(local.id);
    matched += 1;
    const before = findings.length;

    // ── Preco ──────────────────────────────────────────────────────────────
    const expected = expectedChannelPrice(local);
    if (
      Number.isSafeInteger(partnerItem.priceCents) &&
      partnerItem.priceCents !== expected.priceCents
    ) {
      findings.push({
        issueType: 'CATALOG_PRICE_DRIFT',
        // CRITICAL porque e dinheiro em vitrine aberta: cada pedido que entra
        // ate alguem olhar sai pelo numero errado, e nao ha estorno de margem.
        severity: 'CRITICAL',
        externalId: partnerItem.id,
        localProductId: local.id,
        expected: {
          priceCents: expected.priceCents,
          priceSource: expected.source,
          localProductName: local.name,
        },
        actual: { priceCents: partnerItem.priceCents },
      });
    }

    // ── Nome ───────────────────────────────────────────────────────────────
    // Comparacao LITERAL (so `trim`), e nao por `productNameKey`: a chave
    // normalizada existe para CASAR itens, e usa-la aqui esconderia justamente
    // o que o cliente ve — "Xis Salada" virou "XIS SALADA (PROMO)" e a nossa
    // tela continuaria dizendo "Xis Salada".
    //
    // E por isso mesmo o item casado POR NOME e EXCLUIDO: ali a identidade
    // NASCEU da chave normalizada, entao a unica diferenca possivel e caixa,
    // acento ou espaco — e o repositorio inteiro ja trata isso como o mesmo
    // produto (`productNameKey`). Acusar seria abrir um aviso que diz "o nome
    // esta diferente" sobre dois nomes que o sistema acabou de declarar iguais,
    // toda hora, para sempre, e sem acao que o resolva.
    if (match?.matchedBy !== 'NAME' && name !== local.name.trim()) {
      findings.push({
        issueType: 'CATALOG_NAME_DRIFT',
        severity: 'WARNING',
        externalId: partnerItem.id,
        localProductId: local.id,
        expected: { name: local.name, localProductName: local.name },
        actual: { name },
      });
    }

    // ── Disponibilidade ────────────────────────────────────────────────────
    // Um produto so esta a venda aqui quando esta ATIVO (existe no cardapio) e
    // DISPONIVEL (nao foi "86" da noite). Os dois campos sao decisoes
    // diferentes e o cliente do canal nao ve nenhuma delas.
    const localSellable = local.isActive && local.isAvailable;
    const partnerSellable = partnerItem.status !== 'UNAVAILABLE';
    if (localSellable !== partnerSellable) {
      findings.push({
        issueType: 'CATALOG_AVAILABILITY_DRIFT',
        // A assimetria e deliberada. Parceiro VENDENDO o que a casa nao pode
        // produzir vira pedido aceito e nao entregue — cancelamento, nota do
        // parceiro e cliente sem comida: CRITICAL. O contrario (pausado la,
        // vendavel aqui) e venda perdida, que doi mas nao quebra pedido nenhum.
        severity: partnerSellable ? 'CRITICAL' : 'WARNING',
        externalId: partnerItem.id,
        localProductId: local.id,
        expected: {
          sellable: localSellable,
          isActive: local.isActive,
          isAvailable: local.isAvailable,
          localProductName: local.name,
        },
        actual: { sellable: partnerSellable, status: partnerItem.status },
      });
    }

    if (findings.length === before) converged += 1;
  }

  return { findings, partnerItems, matched, converged, unreadable };
}
