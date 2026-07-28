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
