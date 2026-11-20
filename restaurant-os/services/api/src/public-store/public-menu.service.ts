import { Injectable } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import {
  describeRule,
  MODIFIER_PRICING_MODES,
  type ModifierPricingMode,
} from '../orders/modifier-selection';
import type { ResolvedStore } from './public-store-resolver.service';
import { isNewProduct } from './storefront-vitrine';
import {
  checkedScaleCentsByBps,
  MAX_PUBLIC_ORDER_CENTS,
} from '@restaurant-os/money-core';
import { builderConfiguration } from '../orders/builder-pricing';
import {
  findDefaultStation,
  stationSaleBlocker,
} from '../products/sale-availability';

export type PublicModifierOption = {
  id: string;
  name: string;
  priceCents: number;
  priceMultiplierBps?: number;
  available: boolean;
  /**
   * A foto da opcao (Loja App v5, linha 50 do canvas): o sabor da meia a meia
   * com imagem. `null` cai no gradiente com iniciais — nunca emoji como dado
   * (D22). Sempre presente na projecao, para a tela nao virar `undefined`.
   */
  imageUrl: string | null;
  /**
   * O que vem no sabor ("Mussarela, champignon, bacon e alho frito"). Sem
   * isto a meia a meia mostrava so o nome, e o cliente escolhia "Andorra"
   * sem saber o que era. `null` quando a opcao nao tem descricao.
   */
  description: string | null;
};

export type PublicModifierGroup = {
  id: string;
  name: string;
  description: string | null;
  minSelected: number;
  maxSelected: number;
  required: boolean;
  /** A regra em português, vinda do MESMO lugar que a valida. */
  rule: string;
  /**
   * COMO O GRUPO COBRA (D6). `ADDITIVE` soma cada escolha; `MAX_OF_SELECTED`
   * cobra so a mais cara — a pizza meia a meia, em que dois sabores custam o
   * preco do maior. Viaja para a tela recalcular a sacola do MESMO jeito que
   * `resolveModifiers` precifica o envio.
   */
  pricingMode: ModifierPricingMode;
  builderRole?: string;
  options: PublicModifierOption[];
};

export type PublicMenuItem = {
  id: string;
  name: string;
  description: string | null;
  /** Preço de tabela do produto, SEM nenhum complemento. */
  priceCents: number;
  /**
   * O MENOR valor que o cliente consegue pagar por este item — o "a partir de".
   *
   * Igual a `priceCents` no produto simples. Numa pizza cujo tamanho é grupo
   * obrigatório, é `priceCents` mais a opção obrigatória mais barata: sem isto o
   * card anunciava o preço-base e o cliente só descobria o valor real DENTRO do
   * modal, que é a mentira de preço clássica de cardápio online.
   *
   * Calculado por `priceFromCentsOf`, que espelha `resolveModifiers` — a mesma
   * função que valida e precifica o pedido de verdade.
   */
  priceFromCents: number;
  imageUrl: string | null;
  videoUrl: string | null;
  galleryImageUrls: string[];
  available: boolean;
  /**
   * Tempo de preparo do produto, em minutos, ou `null` quando o cadastro não
   * informa. Alimenta a coleção "prontos mais rápido".
   *
   * NÃO é a promessa de entrega: essa é a faixa da filial (`store.prepMinutes`),
   * que inclui fila e deslocamento. Este número é só do prato.
   */
  prepMinutes: number | null;
  /**
   * POSIÇÃO no "mais pedidos" da filial: `1` é o mais vendido, `null` é "fora do
   * ranking". Ver `POPULARITY_RANKED_LIMIT` e `rankPopularity`.
   *
   * É posição, e não contagem, de propósito. Uma contagem publicaria o volume de
   * vendas do restaurante numa rota anônima — qualquer concorrente leria quantas
   * unidades a loja vende por mês. A posição entrega à vitrine exatamente o que
   * ela precisa (a ordem) sem contar o que não é dela.
   */
  popularity: number | null;
  /**
   * O SELO "MAIS PEDIDO" (Loja publica 2.0, 17/11/2026): `true` so para os
   * `POPULAR_TOP` itens mais vendidos DESTA loja nos ultimos
   * `POPULAR_WINDOW_DAYS` dias, e so com `POPULAR_MIN_UNITS` vendas ou mais.
   * Ausente = sem selo (a chave nem viaja, para nao pesar o payload).
   *
   * E booleano, e nao contagem, pelo mesmo motivo de `popularity`: a rota e
   * anonima, e o volume de venda do restaurante nao e da conta de ninguem.
   */
  popular?: true;
  /**
   * PRECO DE ANTES (Loja publica 2.0): o "De R$ X" riscado. So viaja quando e
   * MAIOR que o preco que o cartao mostra (`priceFromCents`); um valor velho,
   * abaixo do preco de hoje, nao sai. Ver `publicCompareAtCents`.
   */
  compareAtCents?: number;
  /**
   * Etiquetas curtas do card (Loja App v5, linha 34): "vegano", "picante".
   * Vem do cadastro (`Product.tags`, ate 3 de 18 caracteres); a lista vazia
   * e o normal.
   */
  tags: string[];
  /**
   * O selo "novo": `createdAt` dentro de `publicNewBadgeDays` da filial. E
   * DERIVADO aqui, e nao coluna — o dia em que deixa de ser novo nao precisa
   * de ninguem para desmarcar.
   */
  isNew: boolean;
  /**
   * Que compositor a tela abre (D6): `NONE` e o configurador comum;
   * `HALF_AND_HALF` e a meia a meia, com o grupo de sabores em
   * `MAX_OF_SELECTED`. String, e nao enum: vocabulario fechado no CHECK.
   */
  builderKind: string;
  /**
   * Grupos de complemento. Vazio para produto simples — é o que a tela usa
   * para decidir entre adicionar direto do card e abrir o configurador.
   */
  modifierGroups: PublicModifierGroup[];
};

export type PublicMenuCategory = {
  id: string;
  name: string;
  /**
   * Seção de COLEÇÃO — "Combos", "Promoção da semana" — contra categoria comum.
   *
   * As destacadas vêm PRIMEIRO no array, porque neste payload a ordem do array é
   * o contrato. A bandeira não é uma segunda fonte da ordem: ela explica por que
   * a seção está onde está e deixa a vitrine dar outro cartão a ela.
   */
  featured: boolean;
  /**
   * A NOTA DA SECAO (Loja App v5, linha 30): "todas acompanham fritas". Texto
   * do dono, ate 160 caracteres, `null` quando nao ha o que dizer.
   */
  note: string | null;
  items: PublicMenuItem[];
};

export type PublicMenu = {
  etag: string;
  categories: PublicMenuCategory[];
};

/**
 * O cardápio que o consumidor final vê.
 *
 * DUAS regras estruturais, ambas verificadas pelo gate
 * `check:public-store-isolation`:
 *
 * 1. Toda consulta filtra por `tenantId` E `branchId` explicitamente. Este
 *    módulo não tem catraca de dívida: uma consulta sem escopo aqui é o
 *    cardápio de outro restaurante entregue a um estranho.
 *
 * 2. Nenhum `include`. O guard de runtime do Prisma inspeciona apenas linhas de
 *    TOPO do resultado — um registro trazido por `include` viaja como filho e
 *    passa sem verificação. Lemos cada tabela numa consulta própria e cruzamos
 *    em memória: custa uma ida a mais ao banco e não depende dessa lacuna.
 *
 * A projeção é ALVA (allow-list) e não uma exclusão de campos sensíveis. É a
 * diferença entre uma decisão que continua correta quando alguém adicionar
 * `costCents` ou `recipe` ao `Product` daqui a seis meses, e uma que silenciosa
 * mente passa a vazar margem de lucro.
 */
/**
 * Seção sintética dos produtos sem categoria. Prefixo `__` para nunca colidir
 * com um id real de categoria vindo do banco.
 */
const UNCATEGORIZED = '__sem-categoria';

/**
 * Janela do "mais pedidos". Trinta dias é o que faz o ranking ser da COZINHA DE
 * HOJE: um carro-chefe aposentado há dois meses não pode continuar em primeiro,
 * e um lançamento da semana precisa conseguir subir. Sem janela, a consulta
 * varreria o histórico inteiro da filial a cada expiração do cache.
 */
const POPULARITY_WINDOW_DAYS = 30;

/**
 * Quantos itens recebem posição. Todo o resto sai com `popularity: null`.
 *
 * O limite existe por três motivos, e nenhum deles é estético: mantém a
 * coleção "Mais pedidos" com tamanho de coleção; evita publicar a ordem de venda
 * do cardápio inteiro numa rota anônima; e estabiliza o ETag — a ordem entre o
 * 40º e o 41º item mais vendido troca o tempo todo, e cada troca invalidaria o
 * cache de todo mundo sem mudar nada que a vitrine mostre.
 */
const POPULARITY_RANKED_LIMIT = 20;

/**
 * Por quanto tempo a mesma apuração serve todos os visitantes da filial.
 *
 * ESTE É O CAMPO QUE PODERIA TER CUSTADO UMA CONSULTA DE AGREGAÇÃO POR VISITA.
 * A rota aceita 120 requisições por minuto e é anônima; somar `OrderItem` de 30
 * dias a cada abertura de cardápio seria um `groupBy` sobre a tabela mais quente
 * do sistema, disparado por qualquer pessoa com o link. Com a janela de dez
 * minutos, a filial mais movimentada do sistema gasta 6 agregações por hora,
 * independentemente de quantas pessoas abram a loja.
 *
 * Dez minutos também é o certo pelo lado do produto: "mais pedidos" é uma
 * tendência, não um placar ao vivo. Um ranking que muda entre dois toques na
 * tela pareceria defeito.
 *
 * O cache é POR PROCESSO. Duas instâncias da API podem discordar por alguns
 * minutos sobre a 7ª posição, e isso é aceitável para uma vitrine — o preço de
 * concordarem seria um Redis no caminho de leitura do cardápio.
 */
const POPULARITY_TTL_MS = 10 * 60_000;

/** Teto de filiais mantidas em memória antes de varrer o que já venceu. */
const POPULARITY_CACHE_MAX = 256;

/**
 * O SELO "MAIS PEDIDO" (Loja publica 2.0). Outra régua que a do ranking, de
 * propósito: o ranking ordena a coleção (30 dias, 20 posições); o selo é uma
 * AFIRMAÇÃO no cartão ("este sai muito"), e afirmação precisa de prova
 * recente e de volume. Sete dias fazem o selo acompanhar a semana; três itens
 * mantêm o selo raro (selo em todo cartão não diz nada); e o piso de cinco
 * vendas impede a loja nova de chamar de "mais pedido" o item que vendeu duas
 * vezes.
 */
export const POPULAR_WINDOW_DAYS = 7;
export const POPULAR_TOP = 3;
export const POPULAR_MIN_UNITS = 5;

type SoldRow = { productId: string; quantity: number };

/**
 * Quantas unidades o grupo OBRIGA a escolher — 0 quando ele é opcional.
 *
 * Espelha `resolveModifiers`: lá o mínimo é `isRequired ? max(1, minSelected) :
 * minSelected`, e a projeção pública já colapsou esses dois campos em
 * `required` (`isRequired || minSelected > 0`). Grupo não-obrigatório tem, por
 * essa mesma definição, `minSelected` zero.
 */
export function requiredUnitsOf(
  group: Pick<PublicModifierGroup, 'required' | 'minSelected'>,
): number {
  return group.required ? Math.max(1, group.minSelected) : 0;
}

/**
 * O grupo cobra so a escolha mais cara? Linha antiga sem a coluna (ou com um
 * valor fora do vocabulario) e `ADDITIVE`, o comportamento de sempre.
 */
export function isMaxOfSelected(group: { pricingMode?: string }): boolean {
  return group.pricingMode === 'MAX_OF_SELECTED';
}

/**
 * O "a partir de" do card: preço-base mais o mínimo obrigatório mais barato.
 *
 * TRÊS DECISÕES QUE MUDAM O NÚMERO:
 *
 * 1. Só grupo OBRIGATÓRIO entra. Bacon opcional não faz parte do menor preço
 *    possível — quem não quer bacon não paga bacon.
 *
 * 2. Só opção DISPONÍVEL entra. Anunciar "a partir de R$ 30" pela pizza pequena
 *    que acabou é prometer um preço que o servidor recusa no envio.
 *
 * 3. O mínimo do grupo MULTIPLICA. "Escolha 2 sabores" custa dois sabores, e o
 *    mesmo sabor pode repetir: `resolveModifiers` conta unidades por grupo, não
 *    opções distintas. Então o piso é `mínimo × mais barata`, sem exceção de
 *    quantidade.
 *
 * Grupo obrigatório com TODAS as opções esgotadas contribui zero — não há
 * escolha válida para precificar. Esse produto já sai com `available: false`
 * pela mesma razão, então o número nunca chega a ser oferecido.
 *
 * 4. (Loja App v5, D6) Em `MAX_OF_SELECTED` o mínimo NÃO multiplica: "escolha
 *    2 sabores" cobra UM sabor — o mais caro dos escolhidos —, então o piso é
 *    `base + o sabor mais barato`, uma vez. Espelho exato de
 *    `resolveModifiers`, que cobra o máximo e não a soma nesse modo.
 */
export function priceFromCentsOf(
  basePriceCents: number,
  groups: readonly PublicModifierGroup[],
  builderKind?: string,
): number {
  let floorCents = basePriceCents;
  const builder = builderConfiguration(
    builderKind,
    groups.map((group) => ({
      ...group,
      isRequired: group.required,
      isActive: true,
    })),
  );
  if (builder.kind === 'invalid') return Number.NaN;
  if (builder.kind === 'explicit') {
    const halves = builder.halves.options.filter((option) => option.available);
    const sizes = builder.size?.options.filter(
      (option) => option.available,
    ) ?? [{ priceCents: 0, priceMultiplierBps: 10000 }];
    if (halves.length === 0 || sizes.length === 0) return Number.NaN;
    const cheapestHalf = Math.min(...halves.map((option) => option.priceCents));
    try {
      floorCents += Math.min(
        ...sizes.map(
          (size) =>
            size.priceCents +
            checkedScaleCentsByBps(
              cheapestHalf,
              size.priceMultiplierBps ?? 10000,
            ),
        ),
      );
    } catch {
      return Number.NaN;
    }
  }

  for (const group of groups) {
    if (
      builder.kind === 'explicit' &&
      (group.id === builder.halves.id || group.id === builder.size?.id)
    )
      continue;
    const units = requiredUnitsOf(group);
    if (units === 0) continue;

    let cheapest: number | null = null;
    for (const option of group.options) {
      if (!option.available) continue;
      if (cheapest === null || option.priceCents < cheapest) {
        cheapest = option.priceCents;
      }
    }
    if (cheapest === null) continue;

    floorCents += isMaxOfSelected(group) ? cheapest : units * cheapest;
  }

  return builder.kind === 'explicit' &&
    (!Number.isSafeInteger(floorCents) || floorCents > MAX_PUBLIC_ORDER_CENTS)
    ? Number.NaN
    : floorCents;
}

/**
 * Transforma "quanto vendeu" em POSIÇÃO, entre os produtos que a vitrine mostra.
 *
 * O recorte pelos visíveis é o que faz o ranking servir para alguma coisa. Um
 * produto desativado ontem continua sendo o campeão dos últimos 30 dias; se ele
 * ocupasse o primeiro lugar, o item mais vendido AINDA À VENDA sairia em
 * segundo, e o selo "mais pedido" nunca apareceria em lugar nenhum da loja.
 *
 * O desempate é o id, e não a ordem que o banco devolveu. Duas apurações do
 * mesmo empate precisam dar a mesma resposta, senão o ETag muda sozinho e todo
 * cliente rebaixa o cache sem nenhuma mudança real no cardápio.
 */
export function rankPopularity(
  sold: readonly SoldRow[],
  visibleProductIds: ReadonlySet<string>,
  limit = POPULARITY_RANKED_LIMIT,
): Map<string, number> {
  const ranking = new Map<string, number>();

  const contenders = sold
    .filter((row) => row.quantity > 0 && visibleProductIds.has(row.productId))
    .sort(
      (a, b) =>
        b.quantity - a.quantity || a.productId.localeCompare(b.productId),
    );

  for (const row of contenders.slice(0, limit)) {
    ranking.set(row.productId, ranking.size + 1);
  }

  return ranking;
}

/**
 * Quem ganha o selo "mais pedido": os `top` mais vendidos entre os VISÍVEIS,
 * cada um com pelo menos `minUnits` unidades na janela. Mesmo desempate por id
 * de `rankPopularity`, pelo mesmo motivo (ETag estável).
 */
export function pickPopular(
  sold: readonly SoldRow[],
  visibleProductIds: ReadonlySet<string>,
  top = POPULAR_TOP,
  minUnits = POPULAR_MIN_UNITS,
): Set<string> {
  return new Set(
    sold
      .filter(
        (row) =>
          row.quantity >= minUnits && visibleProductIds.has(row.productId),
      )
      .sort(
        (a, b) =>
          b.quantity - a.quantity || a.productId.localeCompare(b.productId),
      )
      .slice(0, top)
      .map((row) => row.productId),
  );
}

/**
 * O preço de antes que a loja pode mostrar riscado, ou `null`.
 *
 * Compara com o preço que o CARTÃO mostra (`priceFromCents`, o "a partir de"),
 * e não com o preço-base: numa pizza de base zero com tamanho obrigatório, um
 * "De R$ 50" contra a base riscaria um preço que ninguém paga.
 */
export function publicCompareAtCents(
  compareAtCents: number | null | undefined,
  shownPriceCents: number,
): number | null {
  if (
    typeof compareAtCents !== 'number' ||
    !Number.isSafeInteger(compareAtCents) ||
    compareAtCents > MAX_PUBLIC_ORDER_CENTS
  ) {
    return null;
  }
  return compareAtCents > shownPriceCents ? compareAtCents : null;
}

@Injectable()
export class PublicMenuService {
  constructor(private readonly prisma: PrismaService) {}

  /** Apuração do "mais pedidos" por filial, com validade. Ver `POPULARITY_TTL_MS`. */
  private readonly soldCache = new Map<
    string,
    { expiresAt: number; rows: Promise<SoldRow[]> }
  >();

  async build(
    store: Pick<ResolvedStore, 'tenantId' | 'branchId' | 'brandId'> & {
      /** Leitura interna da filial inteira (marketing), acima das marcas. */
      allBrands?: boolean;
    },
  ): Promise<PublicMenu> {
    /*
     * Disparada ANTES das outras e aguardada no fim: na expiração do cache ela
     * corre junto das consultas de catálogo em vez de somar a própria latência à
     * delas. Nas outras dez mil aberturas do cardápio, é uma promessa já
     * resolvida.
     */
    const soldRecently = this.soldRecently(store);
    // O selo "mais pedido" e DESTA loja: na loja de uma marca, so os pedidos
    // dela; na principal, so os sem marca. A leitura interna (allBrands) nao
    // mostra selo a ninguem e nao paga a consulta.
    const soldThisWeek = store.allBrands
      ? Promise.resolve([] as SoldRow[])
      : this.soldRecently(store, POPULAR_WINDOW_DAYS, true);
    const now = new Date();

    /*
     * CATEGORIAS E PRODUTOS PARTEM JUNTOS; VINCULOS E GRUPOS TAMBEM.
     *
     * Ate 02/09/2026 as cinco consultas eram `await` em SEQUENCIA (PERF-013):
     * cinco idas ao Postgres somadas no caminho critico de quem esta com fome,
     * apesar de so as opcoes dependerem de uma resposta anterior (o `in` dos
     * grupos). Tres rodadas em vez de cinco; nenhuma consulta mudou de forma
     * — o guard de isolamento continua vendo cada uma como linha de topo.
     */
    const categoriesQuery = this.prisma.category.findMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        // A loja da filial mostra o cardapio inteiro, menos o que o dono tirou
        // dela: ligar uma categoria a uma marca nao a tira da loja que ja vendia.
        ...(store.allBrands
          ? {}
          : store.brandId
            ? { brands: { some: { brandId: store.brandId } } }
            : { mainStoreHidden: false }),
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        sortOrder: true,
        isFeatured: true,
        publicNote: true,
      },
      /*
       * DESTAQUE PRIMEIRO, e só depois a curadoria de ordem.
       *
       * Colocar a bandeira no payload sem mover a seção obrigaria a vitrine a
       * reordenar por conta própria — e este cardápio inteiro é construído sobre
       * "a ordem do array é o contrato". Ordenar aqui mantém a única fonte.
       *
       * Nada muda no dia da migração: `isFeatured` nasce `false` em 100% da
       * base, a primeira chave empata em tudo e quem decide continua sendo
       * (sortOrder, name) — exatamente a ordem de antes.
       */
      orderBy: [{ isFeatured: 'desc' }, { sortOrder: 'asc' }, { name: 'asc' }],
    });

    const productsQuery = this.prisma.product.findMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        isActive: true,
      },
      select: {
        id: true,
        categoryId: true,
        name: true,
        description: true,
        priceCents: true,
        // O "De R$ X" riscado. Publicado so quando maior que o preco do
        // cartao (`publicCompareAtCents`).
        compareAtCents: true,
        imageUrl: true,
        videoUrl: true,
        galleryImageUrls: true,
        isAvailable: true,
        /*
         * O tempo do PRATO, que a vitrine usa para "prontos mais rápido".
         *
         * `kitchenStationId` continua fora, e não por esquecimento: a praça de
         * produção é topologia da cozinha. Publicá-la contaria a um estranho
         * como o restaurante organiza a operação por dentro, sem responder
         * nenhuma pergunta que o cliente tenha.
         */
        preparationTimeMinutes: true,
        /*
         * OS TRES DA LOJA APP v5: etiquetas, compositor e a data de criacao
         * (de onde o selo "novo" e derivado). `costCents` e `kitchenStationId`
         * continuam FORA — a projecao e allow-list, e nada disto os traz.
         */
        tags: true,
        builderKind: true,
        createdAt: true,
        /*
         * Serviço não passa pela cozinha, então a falta de praça não o trava.
         * Decide o `available` abaixo e não entra no payload: lá a projeção
         * também é allow-list.
         */
        type: true,
      },
      /**
       * ORDEM DA VITRINE — curadoria primeiro, alfabeto só como desempate.
       *
       * Até aqui esta linha era `[{ name: 'asc' }]` e a curadoria do
       * restaurante parava na categoria: dava para dizer que "Combos" vem antes
       * de "Bebidas", nunca que o carro-chefe vem antes do refrigerante DENTRO
       * de Combos. Quem escolhe o que aparece primeiro é quem vende.
       *
       * O EMPATE É O CONTRATO DA MIGRAÇÃO. `Product.sortOrder` nasce `0` para
       * todas as linhas (migração `20260810210000_loja_publica_confiavel`). Com
       * a primeira chave empatada em 100% da base, quem decide é a segunda — e
       * ela é o MESMO `name` de antes. Por isso a resposta no dia da migração é
       * idêntica à de antes para toda loja existente, e só muda para quem
       * começar a numerar. Trocar este segundo critério por `createdAt` ou `id`
       * quebraria essa promessa e embaralharia a vitrine de todo mundo na
       * primeira requisição.
       *
       * A consulta é uma só, para a filial inteira. O agrupamento por categoria
       * mais abaixo preserva a ordem de chegada das linhas, então cada seção
       * sai ordenada por (sortOrder, name) sem uma consulta por categoria.
       *
       * `sortOrder` NÃO entra na projeção acima de propósito: ele decide a
       * ordem do array, e o array já carrega essa informação. Um número de
       * posição no payload seria um segundo lugar onde a mesma verdade mora.
       */
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    const [categories, branchProducts] = await Promise.all([
      categoriesQuery,
      productsQuery,
    ]);
    // O produto herda a marca da categoria. Na loja de uma marca, o que esta
    // fora das categorias dela nao existe: nem no cardapio, nem na validacao do
    // pedido. Sem marca, o agrupamento abaixo ja descarta as categorias alheias.
    const brandCategories = new Set(categories.map((category) => category.id));
    const products = store.brandId
      ? branchProducts.filter(
          (product) =>
            product.categoryId && brandCategories.has(product.categoryId),
        )
      : branchProducts;

    /**
     * COMPLEMENTOS.
     *
     * Antes, produto com grupo obrigatório ficava FORA do link inteiro: o
     * `DirectOrderService` recusava esses produtos em bloco, então exibi-los
     * seria oferecer algo que o aceite não conseguia materializar. O custo
     * disso era invisível — um restaurante que vende hambúrguer com ponto da
     * carne não tinha hambúrguer no cardápio online e nada no admin explicava.
     *
     * Agora o pedido valida e precifica complementos de verdade
     * (`resolveModifiers`), então eles podem aparecer. Três consultas separadas
     * e cruzadas em memória, nunca `include`: o guard de isolamento do Prisma
     * só inspeciona linhas de TOPO, e uma opção trazida como neta de `Product`
     * passaria sem verificação de tenant.
     */
    const linksQuery = this.prisma.productModifierGroup.findMany({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: { productId: true, modifierGroupId: true, sortOrder: true },
      orderBy: { sortOrder: 'asc' },
    });
    const groupsQuery = this.prisma.modifierGroup.findMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
      },
      select: {
        id: true,
        name: true,
        description: true,
        minSelected: true,
        maxSelected: true,
        isRequired: true,
        isActive: true,
        sortOrder: true,
        pricingMode: true,
        builderRole: true,
      },
      orderBy: { sortOrder: 'asc' },
    });
    /*
     * A JANELA DO SELO "NOVO" (Loja App v5) vem de `BranchSettings`: uma coluna
     * so, lida bem mais abaixo, na hora de montar os itens. Entra na MESMA
     * rodada de vinculos e grupos (PERF-013).
     */
    const settingsQuery = this.prisma.branchSettings.findFirst({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: { publicNewBadgeDays: true },
    });
    /*
     * A PRAÇA DECIDE A VENDA, E CONTINUA FORA DO PAYLOAD (04/11/2026).
     *
     * A loja vendia o que o aceite recusava: cliente pedia, às vezes pagava, e o
     * pedido nunca entrava. Agora o `available` responde a mesma regra do aceite
     * (`stationSaleBlocker`), e o ticket já recusa antes de cobrar, porque ele lê
     * este mesmo cardápio.
     *
     * Duas consultas próprias, e o filtro de relação mora no `where`: o que sai
     * daqui é só o id de quem está em praça inativa e o fato de a filial ter uma
     * praça ativa. `kitchenStationId` não é selecionado nem publicado.
     *
     * NENHUMA DELAS PODE FICAR ÓRFÃ. `findDefaultStation` é `async`: a consulta
     * parte na hora, ao contrário do `PrismaPromise`, que só sai no `await`. Se
     * ela fosse aguardada mais abaixo e o banco falhasse antes disso, a rejeição
     * ficaria sem handler, e o Node 22 derruba o processo numa rota anônima. Por
     * isso a chamada mora DENTRO do `Promise.all` da rodada, que trata todas.
     */
    const parkedProductsQuery = this.prisma.product.findMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        isActive: true,
        kitchenStation: { isActive: false },
      },
      select: { id: true },
    });
    const [links, groups, settings, defaultStation, parkedProducts] =
      await Promise.all([
        linksQuery,
        groupsQuery,
        settingsQuery,
        findDefaultStation(this.prisma, store),
        parkedProductsQuery,
      ]);
    const groupById = new Map(groups.map((group) => [group.id, group]));

    const options = groups.length
      ? await this.prisma.modifier.findMany({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            modifierGroupId: { in: groups.map((group) => group.id) },
          },
          select: {
            id: true,
            modifierGroupId: true,
            name: true,
            priceCents: true,
            priceMultiplierBps: true,
            isActive: true,
            sortOrder: true,
            imageUrl: true,
            description: true,
          },
          orderBy: { sortOrder: 'asc' },
        })
      : [];

    const newBadgeDays = settings?.publicNewBadgeDays ?? 14;
    const parkedProductIds = new Set(parkedProducts.map(({ id }) => id));

    const optionsByGroup = new Map<string, typeof options>();
    for (const option of options) {
      const bucket = optionsByGroup.get(option.modifierGroupId) ?? [];
      bucket.push(option);
      optionsByGroup.set(option.modifierGroupId, bucket);
    }

    const groupsByProduct = new Map<string, PublicModifierGroup[]>();
    for (const link of links) {
      const group = groupById.get(link.modifierGroupId);
      if (!group || group.isActive === false) continue;
      const bucket = groupsByProduct.get(link.productId) ?? [];
      bucket.push({
        id: group.id,
        name: group.name,
        description: group.description,
        minSelected: group.minSelected,
        maxSelected: group.maxSelected,
        required: group.isRequired || group.minSelected > 0,
        rule: describeRule({
          minSelected: group.minSelected,
          maxSelected: group.maxSelected,
          isRequired: group.isRequired,
        }),
        // Linha antiga sem a coluna, ou fora do vocabulario, e ADDITIVE — o
        // comportamento de sempre. O banco ja recusa o resto pelo CHECK.
        pricingMode: (MODIFIER_PRICING_MODES as readonly string[]).includes(
          group.pricingMode,
        )
          ? (group.pricingMode as ModifierPricingMode)
          : 'ADDITIVE',
        builderRole: group.builderRole ?? 'STANDARD',
        options: (optionsByGroup.get(group.id) ?? []).map((option) => ({
          id: option.id,
          name: option.name,
          priceCents: option.priceCents,
          priceMultiplierBps: option.priceMultiplierBps ?? 10000,
          // Opção esgotada aparece DESABILITADA, não some: o cliente precisa
          // entender o cardápio, e um item que desaparece parece erro do site.
          available: option.isActive,
          imageUrl: option.imageUrl ?? null,
          description: option.description?.trim() || null,
        })),
      });
      groupsByProduct.set(link.productId, bucket);
    }

    const byCategory = new Map<string, PublicMenuItem[]>();
    for (const product of products) {
      const productGroups = groupsByProduct.get(product.id) ?? [];
      const priceFrom = priceFromCentsOf(
        product.priceCents,
        productGroups,
        product.builderKind,
      );
      const configuration = builderConfiguration(
        product.builderKind,
        links
          .filter((link) => link.productId === product.id)
          .flatMap((link) => {
            const group = groupById.get(link.modifierGroupId);
            return group
              ? [{ ...group, isActive: group.isActive !== false }]
              : [];
          }),
      );
      /**
       * Grupo OBRIGATÓRIO sem nenhuma opção disponível trava a venda: não há
       * escolha válida possível, e deixar adicionar produziria um pedido que o
       * servidor recusa no envio. O produto continua visível e desabilitado —
       * o motivo interno (qual opção esgotou) fica só no backoffice.
       */
      const unsellable = productGroups.some(
        (group) =>
          group.required && !group.options.some((option) => option.available),
      );
      // Praça inativa, ou filial sem nenhuma ativa, é a recusa do aceite. O
      // visitante vê esgotado, sem saber o motivo: a cozinha não é assunto dele.
      const stationBlocked =
        stationSaleBlocker({
          type: product.type,
          ownStation: parkedProductIds.has(product.id) ? 'INACTIVE' : 'NONE',
          streetSale: false,
          branchHasActiveStation: defaultStation !== null,
        }) !== null;
      // Produto SEM categoria vai para uma seção final, nunca some. O sistema
      // trata categoria como organização, não como requisito de venda — a tela
      // de Cardápio diz literalmente que esses produtos "podem vender, mas
      // ficam mais difíceis de encontrar". Escondê-los aqui faria o
      // restaurante ver "1 produto visível" no admin e um cardápio vazio no
      // link, sem nenhuma explicação.
      const bucketId = product.categoryId ?? UNCATEGORIZED;
      const bucket = byCategory.get(bucketId) ?? [];
      const shownPriceCents = Number.isFinite(priceFrom)
        ? priceFrom
        : product.priceCents;
      const compareAt = publicCompareAtCents(
        product.compareAtCents,
        shownPriceCents,
      );
      bucket.push({
        id: product.id,
        name: product.name,
        description: product.description,
        priceCents: product.priceCents,
        priceFromCents: shownPriceCents,
        // A chave so existe quando ha o que riscar: o cartao sem promocao nao
        // paga bytes por um `null`.
        ...(compareAt !== null ? { compareAtCents: compareAt } : {}),
        imageUrl: product.imageUrl,
        videoUrl: product.videoUrl ?? null,
        galleryImageUrls: product.galleryImageUrls ?? [],
        // Esgotado aparece DESABILITADO, não some. Um item que desaparece
        // parece erro do site; um item riscado comunica a verdade da operação.
        available:
          product.isAvailable &&
          !unsellable &&
          !stationBlocked &&
          Number.isFinite(priceFrom) &&
          configuration.kind !== 'invalid',
        prepMinutes: product.preparationTimeMinutes,
        // Preenchido logo abaixo, quando a apuração da filial chega e já se sabe
        // quais produtos a vitrine mostra.
        popularity: null,
        tags: product.tags ?? [],
        isNew: isNewProduct(product.createdAt ?? now, now, newBadgeDays),
        builderKind: product.builderKind ?? 'NONE',
        modifierGroups: productGroups,
      });
      byCategory.set(bucketId, bucket);
    }

    /*
     * O RANKING SÓ EXISTE DEPOIS DE SABER QUEM ESTÁ NA VITRINE. Ver
     * `rankPopularity`: a posição é entre os produtos exibidos, e não entre
     * tudo que a filial já vendeu.
     */
    const visibleIds = new Set(products.map((product) => product.id));
    const ranking = rankPopularity(await soldRecently, visibleIds);
    const popular = pickPopular(await soldThisWeek, visibleIds);
    for (const items of byCategory.values()) {
      for (const item of items) {
        item.popularity = ranking.get(item.id) ?? null;
        if (popular.has(item.id)) item.popular = true;
      }
    }

    const payload: PublicMenuCategory[] = categories
      .map((category) => ({
        id: category.id,
        name: category.name,
        featured: category.isFeatured,
        note: category.publicNote ?? null,
        items: byCategory.get(category.id) ?? [],
      }))
      .filter((category) => category.items.length > 0);

    // Os sem categoria entram no FIM, depois das seções organizadas. Quando o
    // restaurante ainda não criou nenhuma categoria, esta vira a única seção e
    // o cardápio funciona mesmo assim.
    const loose = byCategory.get(UNCATEGORIZED) ?? [];
    if (loose.length > 0) {
      payload.push({
        id: UNCATEGORIZED,
        // Sem categoria criada, "Outros" soaria como sobra. Com categorias, o
        // nome distingue sem desvalorizar o item.
        name: payload.length > 0 ? 'Outros' : 'Cardápio',
        // Sem nota: a seção é sintética, ninguém escreveu nada sobre ela.
        note: null,
        // Nunca destacada: é a seção do que ficou SEM curadoria. Uma coleção é
        // uma escolha do restaurante, e esta é a ausência de escolha.
        featured: false,
        items: loose,
      });
    }

    return { etag: etagOf(payload), categories: payload };
  }

  /**
   * Quanto cada produto vendeu na filial nos últimos `POPULARITY_WINDOW_DAYS`.
   *
   * A CONSULTA É A MESMA que `core-ai/menu/menu-intel.service.ts` e
   * `core-ai/stock/demand.service.ts` já fazem para responder "o que sai daqui":
   * `OrderItem` agrupado por produto, sem os cancelados, dentro de uma janela.
   * Repetir a definição deles é deliberado — se a loja dissesse "mais pedidos"
   * por uma régua e o relatório do dono por outra, uma das duas telas estaria
   * mentindo e ninguém saberia qual.
   *
   * `createdAt`, e não `sentAt`, pela mesma razão: é o que as outras duas usam.
   * (Os dois caminhos gravam `sentAt` — `DirectOrderService` inclusive para o
   * pedido aceito do link —, então a diferença prática se resume a item de
   * comanda aberto e nunca enviado, que não muda um top 20.)
   *
   * O resultado tem UMA LINHA POR PRODUTO da filial: a agregação acontece no
   * banco, e o que volta para a memória é do tamanho do cardápio, não do
   * tamanho do histórico.
   *
   * A promessa é guardada ANTES de resolver, e é isso que impede a debandada na
   * expiração: cem visitantes simultâneos no minuto seguinte ao vencimento
   * compartilham uma agregação, não disparam cem.
   */
  /*
   * `windowDays` e `byStore` existem para o selo "mais pedido" (Loja publica
   * 2.0): a mesma consulta, com janela de 7 dias e presa aos pedidos DESTA
   * loja (`Order.brandId` da marca, ou nulo na principal). Cada combinacao tem
   * a propria entrada no MESMO cache, com a mesma validade e a mesma protecao
   * contra debandada. O pedido cancelado inteiro sai junto do item cancelado.
   */
  private soldRecently(
    store: Pick<ResolvedStore, 'tenantId' | 'branchId' | 'brandId'>,
    windowDays = POPULARITY_WINDOW_DAYS,
    byStore = false,
  ): Promise<SoldRow[]> {
    const key = byStore
      ? `${store.tenantId}:${store.branchId}:${windowDays}:${store.brandId ?? '-'}`
      : `${store.tenantId}:${store.branchId}`;
    const now = Date.now();

    const cached = this.soldCache.get(key);
    if (cached && cached.expiresAt > now) return cached.rows;

    const since = new Date(now - windowDays * 86_400_000);
    const rows = this.prisma.orderItem
      .groupBy({
        by: ['productId'],
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          cancelledAt: null,
          createdAt: { gte: since },
          ...(byStore
            ? {
                order: {
                  brandId: store.brandId ?? null,
                  status: { not: OrderStatus.CANCELLED },
                },
              }
            : {}),
        },
        _sum: { quantity: true },
      })
      .then((sold) =>
        sold.map((row) => ({
          productId: row.productId,
          quantity: row._sum.quantity ?? 0,
        })),
      )
      .catch(() => {
        /*
         * O CARDÁPIO ABRE SEM O "MAIS PEDIDOS"; NUNCA O CONTRÁRIO. Uma coleção
         * de vitrine não tem direito de derrubar a única rota pela qual o
         * restaurante vende pelo link. Sem apuração, todo item sai com
         * `popularity: null` e a loja funciona.
         *
         * A entrada morre junto para a próxima requisição tentar de novo, em vez
         * de servir dez minutos de silêncio por causa de uma falha instantânea.
         */
        this.soldCache.delete(key);
        return [] as SoldRow[];
      });

    this.soldCache.set(key, { expiresAt: now + POPULARITY_TTL_MS, rows });

    // O cache é por filial e o processo atende todas: sem esta poda ele cresce
    // com o número de lojas publicadas e nunca devolve nada.
    if (this.soldCache.size > POPULARITY_CACHE_MAX) {
      for (const [cachedKey, entry] of this.soldCache) {
        if (entry.expiresAt <= now) this.soldCache.delete(cachedKey);
      }
    }

    return rows;
  }
}

/**
 * ETag derivado do CONTEÚDO servido, não de `updatedAt`.
 *
 * Marcar um item como esgotado muda o que o cliente pode pedir e precisa
 * invalidar o cache; um carimbo de tempo por tabela não captura isso de forma
 * confiável quando a disponibilidade é alterada por um caminho que não toca o
 * produto. O hash do payload não erra.
 */
export function etagOf(payload: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('base64url')
    .slice(0, 27);
}
