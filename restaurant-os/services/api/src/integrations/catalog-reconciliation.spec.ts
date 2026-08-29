import type { PartnerCatalogSnapshot } from './catalog-publication';
import {
  diffPartnerCatalog,
  expectedChannelPrice,
  type LocalCatalogProduct,
} from './catalog-reconciliation';

/**
 * O que este spec prende — as divergencias que a casa PRECISA ver, e as que ela
 * nao pode ser obrigada a ver.
 *
 * As tres armadilhas caras deste modulo:
 *
 * 1. **Zero e um preco.** `channelPriceCents: 0` (brinde, campanha) tem que ser
 *    comparado como zero. Um `||` no lugar do `??` faria o brinde ser conferido
 *    contra o preco do salao e acusar divergencia todo dia — ou, pior, calar
 *    uma divergencia real.
 * 2. **A identidade e a da importacao.** Item casado pela escada
 *    `externalCode -> vinculo -> nome` nao pode virar "so do parceiro": seria a
 *    reconciliacao acusando exatamente o que a importacao acabou de vincular.
 * 3. **Erro de leitura nao e divergencia** — provado no spec do servico; aqui
 *    o equivalente e item ilegivel (sem id ou sem nome), que e CONTADO e nunca
 *    vira pendencia, porque sem `externalId` nao ha chave de dedupe estavel.
 */

type PartnerItem = PartnerCatalogSnapshot['items'][number];

function partnerItem(overrides: Partial<PartnerItem> = {}): PartnerItem {
  return {
    id: 'if-item-1',
    externalCode: null,
    name: 'Cerveja Brahma',
    priceCents: 600,
    status: 'AVAILABLE',
    categoryId: 'if-cat-1',
    ...overrides,
  };
}

function partner(items: PartnerItem[]): PartnerCatalogSnapshot {
  return { categories: [{ id: 'if-cat-1', name: 'Bebidas' }], items };
}

function product(
  overrides: Partial<LocalCatalogProduct> = {},
): LocalCatalogProduct {
  return {
    id: 'prod-1',
    name: 'Cerveja Brahma',
    priceCents: 500,
    isActive: true,
    isAvailable: true,
    channelPriceCents: 600,
    ...overrides,
  };
}

function diff(input: {
  items: PartnerItem[];
  products: LocalCatalogProduct[];
  mapped?: Map<string, string>;
}) {
  return diffPartnerCatalog({
    partner: partner(input.items),
    products: input.products,
    mappedProductByPartnerItem: input.mapped ?? new Map(),
  });
}

describe('expectedChannelPrice — de onde vem o numero que a casa espera', () => {
  it('sem linha de canal, o publicado e o preco da casa', () => {
    expect(
      expectedChannelPrice({ priceCents: 500, channelPriceCents: null }),
    ).toEqual({ priceCents: 500, source: 'HOUSE_PRICE' });
  });

  it('ZERO e uma decisao de canal, nao ausencia de decisao', () => {
    expect(
      expectedChannelPrice({ priceCents: 500, channelPriceCents: 0 }),
    ).toEqual({ priceCents: 0, source: 'CHANNEL_PRICE' });
  });
});

describe('diffPartnerCatalog — o cardapio que diverge', () => {
  it('cardapio igual ao decidido nao produz pendencia nenhuma', () => {
    const result = diff({
      items: [partnerItem({ externalCode: 'prod-1' })],
      products: [product()],
    });

    expect(result.findings).toEqual([]);
    expect(result).toMatchObject({ partnerItems: 1, matched: 1, converged: 1 });
  });

  it('preco divergente do preco de CANAL e critico e mostra os dois numeros', () => {
    const result = diff({
      items: [partnerItem({ externalCode: 'prod-1', priceCents: 720 })],
      products: [product({ channelPriceCents: 600 })],
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      issueType: 'CATALOG_PRICE_DRIFT',
      severity: 'CRITICAL',
      externalId: 'if-item-1',
      localProductId: 'prod-1',
      expected: { priceCents: 600, priceSource: 'CHANNEL_PRICE' },
      actual: { priceCents: 720 },
    });
    expect(result.converged).toBe(0);
  });

  it('sem preco de canal, a referencia e o preco da CASA — e a origem vai junto', () => {
    const result = diff({
      items: [partnerItem({ externalCode: 'prod-1', priceCents: 720 })],
      products: [product({ channelPriceCents: null, priceCents: 500 })],
    });

    expect(result.findings[0]).toMatchObject({
      issueType: 'CATALOG_PRICE_DRIFT',
      expected: { priceCents: 500, priceSource: 'HOUSE_PRICE' },
    });
  });

  it('brinde (preco de canal ZERO) publicado a zero converge', () => {
    const result = diff({
      items: [partnerItem({ externalCode: 'prod-1', priceCents: 0 })],
      products: [product({ channelPriceCents: 0, priceCents: 500 })],
    });

    expect(result.findings).toEqual([]);
  });

  it('brinde publicado com preco acusa divergencia contra o ZERO decidido', () => {
    const result = diff({
      items: [partnerItem({ externalCode: 'prod-1', priceCents: 500 })],
      products: [product({ channelPriceCents: 0, priceCents: 500 })],
    });

    expect(result.findings[0]).toMatchObject({
      issueType: 'CATALOG_PRICE_DRIFT',
      expected: { priceCents: 0, priceSource: 'CHANNEL_PRICE' },
      actual: { priceCents: 500 },
    });
  });

  it('nome diferente e aviso, e carrega os dois nomes', () => {
    const result = diff({
      items: [
        partnerItem({ externalCode: 'prod-1', name: 'CERVEJA BRAHMA PROMO' }),
      ],
      products: [product({ name: 'Cerveja Brahma' })],
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      issueType: 'CATALOG_NAME_DRIFT',
      severity: 'WARNING',
      expected: { name: 'Cerveja Brahma' },
      actual: { name: 'CERVEJA BRAHMA PROMO' },
    });
  });

  it('item casado POR NOME nunca acusa divergencia de nome', () => {
    // Acento e caixa diferentes casam pela chave normalizada; se a comparacao
    // de nome usasse a mesma chave OU a identidade usasse o nome cru, este caso
    // viraria pendencia eterna que ninguem consegue resolver.
    const result = diff({
      items: [partnerItem({ name: 'ACAI 500ML' })],
      products: [product({ id: 'prod-9', name: 'Açaí 500ml' })],
    });

    expect(
      result.findings.filter((f) => f.issueType === 'CATALOG_NAME_DRIFT'),
    ).toEqual([]);
    expect(result.matched).toBe(1);
  });

  it('parceiro VENDENDO o que a casa nao produz e critico', () => {
    const result = diff({
      items: [partnerItem({ externalCode: 'prod-1', status: 'AVAILABLE' })],
      products: [product({ isAvailable: false })],
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      issueType: 'CATALOG_AVAILABILITY_DRIFT',
      severity: 'CRITICAL',
      expected: { sellable: false, isActive: true, isAvailable: false },
      actual: { sellable: true, status: 'AVAILABLE' },
    });
  });

  it('parceiro PAUSADO com o produto a venda aqui e so aviso', () => {
    const result = diff({
      items: [partnerItem({ externalCode: 'prod-1', status: 'UNAVAILABLE' })],
      products: [product()],
    });

    expect(result.findings[0]).toMatchObject({
      issueType: 'CATALOG_AVAILABILITY_DRIFT',
      severity: 'WARNING',
    });
  });

  it('produto INATIVO aqui e vendendo la tambem e critico', () => {
    const result = diff({
      items: [partnerItem({ externalCode: 'prod-1' })],
      products: [product({ isActive: false })],
    });

    expect(result.findings[0]).toMatchObject({
      issueType: 'CATALOG_AVAILABILITY_DRIFT',
      severity: 'CRITICAL',
      expected: { isActive: false, isAvailable: true },
    });
  });

  it('vinculo gravado casa o item mesmo sem externalCode e sem nome igual', () => {
    const result = diff({
      items: [partnerItem({ id: 'if-item-7', name: 'Brahma 600' })],
      products: [product({ id: 'prod-3', name: 'Cerveja Brahma' })],
      mapped: new Map([['if-item-7', 'prod-3']]),
    });

    expect(result.matched).toBe(1);
    expect(
      result.findings.filter(
        (f) => f.issueType === 'CATALOG_PARTNER_ONLY_ITEM',
      ),
    ).toEqual([]);
  });

  it('item sem produto daqui vira pendencia com o NOME DO PARCEIRO', () => {
    const result = diff({
      items: [partnerItem({ id: 'if-item-42', name: 'Combo Familia' })],
      products: [product({ name: 'Cerveja Brahma' })],
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      issueType: 'CATALOG_PARTNER_ONLY_ITEM',
      severity: 'WARNING',
      externalId: 'if-item-42',
      localProductId: null,
      // O nome do PARCEIRO, e nao de um produto nosso: quem resolve a pendencia
      // por `mapIssue` grava este nome como `externalNameKey` do vinculo.
      expected: { localEntityType: 'Product', productName: 'Combo Familia' },
      actual: { priceCents: 600, status: 'AVAILABLE' },
    });
    expect(result.matched).toBe(0);
  });

  it('dois itens do parceiro nao disputam o mesmo produto: o segundo fica so-do-parceiro', () => {
    const result = diff({
      items: [
        partnerItem({ id: 'if-a', externalCode: 'prod-1' }),
        partnerItem({ id: 'if-b', name: 'Cerveja Brahma' }),
      ],
      products: [product()],
    });

    expect(result.matched).toBe(1);
    expect(result.findings.map((f) => [f.issueType, f.externalId])).toEqual([
      ['CATALOG_PARTNER_ONLY_ITEM', 'if-b'],
    ]);
  });

  it('item sem id ou sem nome e CONTADO, nunca vira pendencia', () => {
    const result = diff({
      items: [
        partnerItem({ id: '' }),
        partnerItem({ id: 'if-x', name: '   ' }),
      ],
      products: [product()],
    });

    expect(result.findings).toEqual([]);
    expect(result).toMatchObject({ unreadable: 2, partnerItems: 0 });
  });

  it('um item pode divergir em preco E disponibilidade na mesma rodada', () => {
    const result = diff({
      items: [
        partnerItem({
          externalCode: 'prod-1',
          priceCents: 999,
          status: 'UNAVAILABLE',
        }),
      ],
      products: [product()],
    });

    expect(result.findings.map((f) => f.issueType).sort()).toEqual([
      'CATALOG_AVAILABILITY_DRIFT',
      'CATALOG_PRICE_DRIFT',
    ]);
    expect(result.converged).toBe(0);
  });
});
