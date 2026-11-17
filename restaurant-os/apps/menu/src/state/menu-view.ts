import { checkedScaleCentsByBps } from '@restaurant-os/money-core';
import type { MenuCategory, MenuItem, ModifierGroup } from '../api';

/**
 * O NÚCLEO PURO DA VITRINE.
 *
 * Busca, contagem e progresso de pedido mínimo vivem aqui, fora de qualquer
 * componente, porque são as três coisas que o cliente lê para decidir e as três
 * que mais quebram em silêncio quando ficam espalhadas por dentro de JSX. Sem
 * React aqui: dá para testar cada regra com uma chamada de função.
 */

export type MenuSection = {
  id: string;
  name: string;
  items: MenuItem[];
  /** Quantos itens desta seção sobreviveram ao filtro atual. */
  total: number;
  /**
   * Coleção em destaque da LOJA ("Combos", "Promoções da semana").
   *
   * O servidor já entrega as destacadas PRIMEIRO no array — a ordem é o
   * contrato do payload. Esta bandeira serve para a tela dar a elas OUTRA
   * APARÊNCIA (selo, título marcado), nunca outra posição: reordenar aqui
   * criaria uma segunda verdade sobre a mesma sequência. "Mais pedidos"
   * (`popularSection`) continua vindo antes de todas — é a resposta para quem
   * não sabe o que quer; a destacada é a aposta da casa, e vem logo depois.
   */
  featured: boolean;
};

/**
 * Normaliza para busca sem acento e sem caixa.
 *
 * "acai" precisa achar "Açaí" — quem digita no celular com pressa não põe
 * acento, e uma busca que exige acento parece um cardápio sem o produto.
 */
export function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Filtra o cardápio pelo termo digitado.
 *
 * Procura em nome, descrição e NOME DA CATEGORIA — buscar "bebida" tem que
 * trazer a categoria inteira, que é como as pessoas realmente procuram. Não
 * inventa tag nem ingrediente: só o que está cadastrado.
 */
export function filterMenu(
  categories: MenuCategory[],
  term: string,
): MenuSection[] {
  const query = normalize(term);
  if (!query) {
    return categories.map((category) => ({
      id: category.id,
      name: category.name,
      items: category.items,
      total: category.items.length,
      // `=== true` e nao truthiness: o campo e opcional (API anterior a esta
      // frente nao o manda) e so a bandeira validada pelo schema vira destaque.
      featured: category.featured === true,
    }));
  }

  const words = query.split(/\s+/).filter(Boolean);
  const sections: MenuSection[] = [];

  for (const category of categories) {
    const categoryName = normalize(category.name);
    const items = category.items.filter((item) => {
      const haystack = `${normalize(item.name)} ${normalize(item.description ?? '')} ${categoryName}`;
      // TODAS as palavras precisam aparecer: "pizza calabresa" não pode
      // devolver toda pizza e toda calabresa do cardápio.
      return words.every((word) => haystack.includes(word));
    });
    if (items.length > 0) {
      sections.push({
        id: category.id,
        name: category.name,
        items,
        total: items.length,
        featured: category.featured === true,
      });
    }
  }

  return sections;
}

export function countItems(sections: MenuSection[]): number {
  return sections.reduce((total, section) => total + section.items.length, 0);
}

/**
 * Um item pode ser adicionado direto do card?
 *
 * Só quando não há NENHUMA escolha a fazer. Produto com grupo obrigatório
 * precisa abrir o configurador: adicionar um hambúrguer sem o ponto da carne
 * criaria uma configuração incompleta que o servidor recusa no envio — e o
 * cliente descobriria isso no fim, depois de montar a sacola inteira.
 *
 * Grupo OPCIONAL também tira a adição rápida: quem quer bacon nunca teria
 * como pedir se o "+" somasse a versão sem escolha nenhuma.
 */
export function supportsQuickAdd(item: MenuItem): boolean {
  return item.available && item.modifierGroups.length === 0;
}

export type MinimumOrderState = {
  required: boolean;
  reached: boolean;
  missingCents: number;
  /** 0 a 1, para a barra de progresso. */
  ratio: number;
};

/**
 * Quanto falta para o pedido mínimo.
 *
 * O cliente precisa saber ANTES do checkout. Descobrir no fim que faltam R$ 8
 * depois de escolher tudo é o momento em que a pessoa desiste.
 */
export function minimumOrderState(
  subtotalCents: number,
  minOrderCents: number,
): MinimumOrderState {
  if (!minOrderCents || minOrderCents <= 0) {
    return { required: false, reached: true, missingCents: 0, ratio: 1 };
  }
  const missing = Math.max(0, minOrderCents - subtotalCents);
  return {
    required: true,
    reached: missing === 0,
    missingCents: missing,
    ratio: Math.min(1, subtotalCents / minOrderCents),
  };
}

export type MaximumOrderState = {
  /** Passou de algum teto? É o que desliga o CTA. */
  blocked: boolean;
  /** Qual teto estourou primeiro — a frase é diferente para cada um. */
  reason: 'total' | 'items' | null;
  /** Quanto passou, para a frase dizer o número em vez de "muito". */
  overCents: number;
  overItems: number;
  maxTotalCents: number;
  maxItems: number;
};

/**
 * Quanto a sacola passou do que o link aceita.
 *
 * Espelha os dois tetos que o servidor aplica no envio
 * (`publicOrderMaxTotalCents` sobre o SUBTOTAL e `publicOrderMaxItems` sobre a
 * soma das quantidades). É o gêmeo de `minimumOrderState`, e existe pelo mesmo
 * motivo invertido: sem ele o cliente monta R$ 600 de sacola, digita nome,
 * telefone e endereço, confirma o pino e só então lê "O pedido passou do limite
 * aceito pelo link" — o trabalho inteiro descartado por uma regra que o
 * servidor conhecia desde o primeiro toque.
 *
 * Teto ausente, nulo ou `0` nunca bloqueia. `0` desliga por convenção — é a
 * mesma semântica dos vizinhos deste módulo no servidor —, e a AUSÊNCIA cobre
 * a API antiga que ainda não manda os campos: nesse mundo a tela volta a
 * descobrir o limite no envio, que é exatamente o comportamento de antes, e
 * nunca um bloqueio inventado por um teto que ninguém configurou.
 *
 * O total é comparado com o SUBTOTAL de propósito: a taxa de entrega não conta,
 * pelo mesmo motivo do servidor — quem mora longe não pode ter a sacola menor.
 */
export function maximumOrderState(
  subtotalCents: number,
  itemCount: number,
  maxTotalCents: number | null | undefined,
  maxItems: number | null | undefined,
): MaximumOrderState {
  const capCents = typeof maxTotalCents === 'number' && maxTotalCents > 0 ? maxTotalCents : 0;
  const capItems = typeof maxItems === 'number' && maxItems > 0 ? maxItems : 0;
  const overCents = capCents > 0 ? Math.max(0, subtotalCents - capCents) : 0;
  const overItems = capItems > 0 ? Math.max(0, itemCount - capItems) : 0;
  return {
    blocked: overCents > 0 || overItems > 0,
    // O VALOR vem primeiro quando os dois estouram: é o que o cliente resolve
    // tirando um item caro, e é o número que ele reconhece na sacola.
    reason: overCents > 0 ? 'total' : overItems > 0 ? 'items' : null,
    overCents,
    overItems,
    maxTotalCents: capCents,
    maxItems: capItems,
  };
}

/**
 * Qual seção está sendo lida agora.
 *
 * Recebe as posições já medidas (o componente mede; esta função só decide) e
 * devolve a última seção cujo topo passou da linha de leitura. Sem isso a
 * navegação por categoria destaca a errada durante a rolagem, que é o defeito
 * que faz o cliente parar de confiar no menu lateral.
 */
export function activeSectionId(
  positions: Array<{ id: string; top: number }>,
  scrollY: number,
  offset = 140,
): string | null {
  if (positions.length === 0) return null;
  const line = scrollY + offset;
  let active = positions[0].id;
  for (const position of positions) {
    if (position.top <= line) active = position.id;
    else break;
  }
  return active;
}

/** Iniciais para o placeholder de produto sem foto. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

/**
 * Um tom estável por produto, derivado do nome.
 *
 * Produto sem foto não pode virar um retângulo cinza igual ao do vizinho: o
 * cliente perde a referência visual e o cardápio inteiro achata. Um matiz
 * derivado do nome dá identidade constante (o mesmo produto tem sempre a mesma
 * cor) sem inventar fotografia que não existe.
 */
export function hueOf(name: string): number {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) % 360;
  }
  return hash;
}

/** Id da coleção de mais pedidos. Estável: o scroll-spy indexa por id. */
export const POPULAR_SECTION_ID = '__mais-pedidos';

/**
 * Quantos itens uma coleção precisa para ser uma coleção.
 *
 * Dois produtos sob o título "Mais pedidos" não é uma seção, é uma vitrine
 * vazia com nome pomposo — e ainda empurra o cardápio de verdade para baixo,
 * que é o defeito que esta frente inteira existe para consertar.
 */
const MIN_COLLECTION = 3;

/**
 * A COLEÇÃO "MAIS PEDIDOS", montada do ranking que o servidor calcula.
 *
 * `popularity` é POSIÇÃO e não contagem: `1` é o mais pedido, e a ordem é
 * CRESCENTE. O servidor só numera os 20 primeiros, e só entre produtos que a
 * vitrine realmente mostra — um produto retirado ontem seguraria o posto 1 e o
 * selo nunca apareceria em nada.
 *
 * Devolve `null` quando não há ranking (loja nova, cardápio sem histórico, ou
 * uma API anterior a esta frente). Nesse caso a seção simplesmente não existe —
 * nunca um título "Mais pedidos" sobre o vazio.
 *
 * O item aparece AQUI e também na categoria dele, de propósito: é assim que
 * cardápio de restaurante funciona, e esconder o produto da categoria faria
 * quem procura por "Bebidas" não achar a cerveja mais vendida da casa.
 */
export function popularSection(
  categories: MenuCategory[],
  limit = 6,
): MenuSection | null {
  const ranked = categories
    .flatMap((category) => category.items)
    .filter(
      (item): item is MenuItem & { popularity: number } =>
        typeof item.popularity === 'number' && item.available,
    )
    .sort((a, b) => a.popularity - b.popularity)
    .slice(0, limit);

  if (ranked.length < MIN_COLLECTION) return null;
  return {
    id: POPULAR_SECTION_ID,
    name: 'Mais pedidos',
    items: ranked,
    total: ranked.length,
    // A colecao sintetica NUNCA e "destaque da loja": o selo e da curadoria do
    // restaurante, e "Mais pedidos" ja tem a marcacao propria dela.
    featured: false,
  };
}

/**
 * O item custa mais do que o card anuncia?
 *
 * `priceFromCents` já vem do servidor com o preço base MAIS a opção mais barata
 * de cada grupo obrigatório. Quando os dois números batem — o caso comum, por
 * exemplo um grupo obrigatório de "ponto da carne" que não cobra nada — o card
 * NÃO deve dizer "a partir de": seria ruído sobre um preço exato.
 *
 * Só quando há diferença real a frase se justifica, e aí ela é obrigatória: sem
 * ela o card de uma pizza cujo tamanho é obrigatório anuncia um preço que o
 * cliente não consegue pagar, e ele descobre isso dentro do modal.
 */
export function priceFloorOf(item: MenuItem): {
  cents: number;
  approximate: boolean;
} {
  const floor = item.priceFromCents;
  if (typeof floor !== 'number' || floor <= item.priceCents) {
    return { cents: item.priceCents, approximate: false };
  }
  return { cents: floor, approximate: true };
}

/**
 * O QUE FECHA O PEDIDO MÍNIMO.
 *
 * "Faltam R$ 12,00" é diagnóstico, não saída: o cliente tem de voltar ao
 * cardápio e caçar sozinho um item que caiba. A barra de progresso já dizia o
 * quanto falta; o que faltava era o COMO.
 *
 * A regra de escolha, em ordem:
 *   1. só o que está disponível e ainda NÃO está na sacola — sugerir o que ela
 *      já tem é ruído, e mandar comprar o esgotado é um beco;
 *   2. o mais barato que RESOLVE sozinho, porque a promessa da sugestão é
 *      "toque aqui e acabou". Empurrar um item de R$ 40 para fechar R$ 12 troca
 *      um problema de UX por uma venda que o cliente cancela no checkout;
 *   3. na falta de qualquer um que resolva, os mais caros que existem — porque
 *      aí a intenção é chegar o mais perto possível do mínimo.
 *
 * `priceFloorOf` e não `priceCents`: sugerir uma pizza "de R$ 30" que na
 * verdade sai por R$ 50 faria a sugestão mentir justamente no número que ela
 * existe para consertar.
 */
export function gapFillers(
  categories: MenuCategory[],
  jaNaSacola: ReadonlySet<string>,
  missingCents: number,
  limit = 3,
): MenuItem[] {
  if (missingCents <= 0) return [];
  const candidatos = categories
    .flatMap((category) => category.items)
    .filter((item) => item.available && !jaNaSacola.has(item.id));

  const resolvem = candidatos
    .filter((item) => priceFloorOf(item).cents >= missingCents)
    .sort((a, b) => priceFloorOf(a).cents - priceFloorOf(b).cents);

  if (resolvem.length > 0) return resolvem.slice(0, limit);
  return candidatos
    .sort((a, b) => priceFloorOf(b).cents - priceFloorOf(a).cents)
    .slice(0, limit);
}

/* ======================================================================
 * LOJA PUBLICA 2.0 — O INICIO (grupo A, 17/11/2026).
 * Tudo puro e testado em menu-view.test.ts; a tela so desenha.
 * ====================================================================== */

/**
 * Os dois campos novos do cartao (grupo E entrega; a loja sobe antes do
 * servidor, entao os dois chegam ausentes por um tempo e sao lidos com `?.`).
 */
export type MenuItemOffer = MenuItem & {
  compareAtCents?: number | null;
  popular?: boolean | null;
};

/** "De R$ 79,90" escrito pela loja na descricao: a reserva enquanto o cadastro nao tem o campo. */
const WAS_IN_TEXT = /De\s+R\$\s?(\d[\d.]*(?:,\d{1,2})?)/i;
/** A frase inteira ("De R$ 79,90 por R$ 69,90!") que sai da descricao exibida. */
const WAS_PHRASE = /\s*\bDe\s+R\$\s?[\d.,]*\d(?:\s+(?:por|para)\s+(?:apenas\s+|só\s+)?R\$\s?[\d.,]*\d)?\s*[!.,;:]?/gi;

/**
 * O PRECO DE ANTES, RISCADO, E O QUANTO SE ECONOMIZA.
 *
 * `compareAtCents` do cadastro manda; sem ele, a reserva lida da descricao.
 * Nos dois casos so vale quando e MAIOR que o preco que o cartao mostra —
 * "de R$ 60 por R$ 69" seria a tela inventando desconto.
 */
export function offerOf(item: MenuItem, priceCents: number): { wasCents: number; saveCents: number; percent: number } | null {
  const declared = (item as MenuItemOffer).compareAtCents;
  let was = typeof declared === 'number' ? declared : null;
  if (was === null) {
    const found = WAS_IN_TEXT.exec(item.description ?? '');
    if (found) was = Math.round(Number(found[1].replace(/\./g, '').replace(',', '.')) * 100);
  }
  if (was === null || !Number.isFinite(was) || was <= priceCents) return null;
  return { wasCents: was, saveCents: was - priceCents, percent: Math.round((1 - priceCents / was) * 100) };
}

/** A descricao sem o "De R$ X por R$ Y": o preco riscado ja diz isso, em cima. */
export function shownDescription(description: string | null | undefined): string | null {
  if (!description) return null;
  const text = description.replace(WAS_PHRASE, ' ').replace(/\s{2,}/g, ' ').replace(/^[\s!.,;:–-]+/, '').trim();
  return text || null;
}

/**
 * O SELO "NOVO" SO QUANDO E NOTICIA.
 *
 * Com metade do cardapio marcada como nova (loja que acabou de cadastrar
 * tudo), o selo vira papel de parede e deixa de apontar para alguma coisa.
 * Conta cada produto UMA vez, mesmo repetido em "Mais pedidos".
 */
export function newBadgeAllowed(sections: readonly MenuSection[]): boolean {
  const seen = new Map<string, boolean>();
  for (const section of sections) for (const item of section.items) seen.set(item.id, item.isNew === true);
  let fresh = 0;
  for (const isNew of seen.values()) if (isNew) fresh += 1;
  return fresh * 2 < seen.size;
}

/**
 * ONDE O TERMO APARECE NO TEXTO ORIGINAL — sem acento e sem caixa.
 *
 * "catupiry" acha "Catupiry" e "acai" acha "Açaí". Devolve o intervalo no
 * texto ORIGINAL (para o destaque cair nas letras certas), ou `null`.
 */
export function matchRange(text: string, term: string): [number, number] | null {
  const query = normalize(term);
  if (!query) return null;
  let folded = '';
  const origin: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const piece = text[index].normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    for (let k = 0; k < piece.length; k += 1) origin.push(index);
    folded += piece;
  }
  const at = folded.indexOf(query);
  if (at < 0) return null;
  return [origin[at], origin[at + query.length - 1] + 1];
}

/** Um sabor do trilho e da busca: o que a pizza montavel vende hoje. */
export type PizzaFlavor = {
  name: string;
  description: string | null;
  imageUrl: string | null;
  available: boolean;
  /** "a partir de": o preco da broto quando ela existe; senao, o menor tamanho. */
  fromCents: number;
};

/** Uma pizza montavel numa categoria: o produto do montador, o par broto e os sabores. */
export type PizzaRail = {
  builder: MenuItem;
  broto: MenuItem | null;
  flavors: PizzaFlavor[];
  /** O montador aceita duas metades? (decide o "e montar meio a meio"). */
  halves: boolean;
};

/**
 * O GRUPO DE SABORES de um produto: o papel `HALVES` quando publicado; no
 * produto do montador sem papel, o primeiro grupo que nao e tamanho (o cadastro
 * de hoje poe os sabores primeiro e a borda depois).
 */
export function flavorGroupOf(item: MenuItem): ModifierGroup | null {
  const halves = item.modifierGroups.find((group) => group.builderRole === 'HALVES');
  if (halves) return halves;
  return item.builderKind === 'HALF_AND_HALF' ? item.modifierGroups.find((group) => group.builderRole !== 'SIZE' && group.options.length > 0) ?? null : null;
}

function sameFlavors(a: ModifierGroup, b: ModifierGroup): boolean {
  const names = new Set(a.options.map((option) => normalize(option.name)));
  const shared = b.options.filter((option) => names.has(normalize(option.name))).length;
  return shared > 0 && shared * 2 >= Math.min(a.options.length, b.options.length);
}

/**
 * AS PIZZAS MONTAVEIS DE UMA CATEGORIA (o trilho de sabores do Inicio).
 *
 * O produto do montador (`builderKind` HALF_AND_HALF, o de duas metades
 * primeiro) e o seu par broto da MESMA categoria — outro produto com "broto"
 * no nome e os mesmos sabores. Os dois saem da grade de cartoes: o trilho os
 * representa ("Ver todos" abre o montador).
 */
export function pizzaRailsOf(category: MenuCategory): PizzaRail[] {
  const halvesOf = (item: MenuItem) => ((flavorGroupOf(item)?.maxSelected ?? 0) >= 2 ? 1 : 0);
  const builders = category.items
    .filter((item) => item.builderKind === 'HALF_AND_HALF' && flavorGroupOf(item))
    .sort((a, b) => halvesOf(b) - halvesOf(a));
  const used = new Set<string>();
  const rails: PizzaRail[] = [];
  for (const builder of builders) {
    if (used.has(builder.id)) continue;
    const group = flavorGroupOf(builder)!;
    const broto = category.items.find((item) => {
      if (item.id === builder.id || used.has(item.id) || !/broto/.test(normalize(item.name))) return false;
      const other = flavorGroupOf(item) ?? item.modifierGroups[0];
      return Boolean(other && sameFlavors(group, other));
    }) ?? null;
    used.add(builder.id);
    if (broto) used.add(broto.id);
    const brotoGroup = broto ? flavorGroupOf(broto) ?? broto.modifierGroups[0] : null;
    const size = builder.modifierGroups.find((candidate) => candidate.builderRole === 'SIZE');
    let smallest: { priceCents: number; priceMultiplierBps?: number } | null = null;
    for (const option of size?.options ?? []) if (!smallest || (option.priceMultiplierBps ?? 10000) < (smallest.priceMultiplierBps ?? 10000)) smallest = option;
    const flavors = group.options.map((option): PizzaFlavor => {
      const small = brotoGroup?.options.find((candidate) => normalize(candidate.name) === normalize(option.name));
      const fromCents = broto && small
        ? broto.priceCents + small.priceCents
        : builder.priceCents + (smallest?.priceCents ?? 0) + checkedScaleCentsByBps(option.priceCents, smallest?.priceMultiplierBps ?? 10000);
      return { name: option.name, description: option.description ?? null, imageUrl: option.imageUrl ?? null, available: builder.available && option.available, fromCents };
    });
    rails.push({ builder, broto, flavors, halves: group.maxSelected >= 2 });
  }
  return rails;
}

/** Um grupo de sabores achados pela busca: a categoria (ou a pizza, quando ha duas na mesma). */
export type FlavorHits = { id: string; label: string; builder: MenuItem; flavors: PizzaFlavor[] };

/**
 * A BUSCA NOS SABORES: nome E ingredientes de cada sabor das pizzas
 * montaveis. Quem procura "catupiry" acha o sabor que leva catupiry, mesmo
 * sem "catupiry" no nome. Os que batem pelo NOME vem primeiro; esgotado, no fim.
 */
export function searchFlavors(categories: readonly MenuCategory[], term: string): FlavorHits[] {
  if (!normalize(term)) return [];
  const hits: FlavorHits[] = [];
  for (const category of categories) {
    const rails = pizzaRailsOf(category);
    for (const rail of rails) {
      const byName = (flavor: PizzaFlavor) => (matchRange(flavor.name, term) ? 1 : 0);
      const found = rail.flavors
        .filter((flavor) => byName(flavor) || (flavor.description && matchRange(flavor.description, term)))
        .sort((a, b) => Number(b.available) - Number(a.available) || byName(b) - byName(a));
      if (found.length) hits.push({ id: rail.builder.id, label: rails.length > 1 ? rail.builder.name : category.name, builder: rail.builder, flavors: found });
    }
  }
  return hits;
}
