import type { MenuCategory, MenuItem } from '../api';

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
