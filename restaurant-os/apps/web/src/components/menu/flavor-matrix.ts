import type { Modifier, ModifierGroup } from "../../lib/api";

/**
 * A GRADE DE SABORES (22/11/2026).
 *
 * Na pizzaria o mesmo sabor mora em varias listas de complemento — uma por
 * tamanho ("Sabores tradicionais (grande)", "(pequena)", "Sabores calzone
 * tradicional"...). Mudar o preco da Abobrinha exigia abrir cada lista e cada
 * janela de opcao. A grade vira isso do avesso: uma linha por sabor, uma
 * coluna por lista, e cada celula e a opcao real daquela lista.
 *
 * Nada novo e gravado: a celula le e escreve o `Modifier` que ja existe, entao
 * loja, iFood e PDV continuam lendo exatamente o mesmo dado.
 */

export type FlavorColumn = {
  group: ModifierGroup;
  /** Nomes dos produtos que usam a lista: desempata listas de nome igual. */
  productNames: string[];
};

export type FlavorRow = {
  key: string;
  name: string;
  /** groupId -> opcao daquela lista. */
  cells: Record<string, Modifier>;
};

export type FlavorMatrix = { columns: FlavorColumn[]; rows: FlavorRow[] };

const HALF_PREFIX = /^(?:1\/2|½|meia|meio)\s+/i;

/** Nome exibido: sem o "1/2 " que algumas casas poem na frente de cada sabor. */
export function flavorDisplayName(name: string) {
  return name.trim().replace(HALF_PREFIX, "").replace(/\s+/g, " ");
}

/** Chave de casamento entre listas: sem acento, caixa, prefixo de meia. */
export function flavorKey(name: string) {
  return flavorDisplayName(name)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/**
 * Lista de sabor e a que o montador usa como metades, ou a que se chama
 * "sabor"/"sabores". Tamanho (SIZE) nunca e sabor, mesmo com o nome.
 */
export function isFlavorGroup(group: ModifierGroup) {
  if (group.builderRole === "SIZE") return false;
  if (group.builderRole === "HALVES") return true;
  return /\bsabor(es)?\b/i.test(group.name);
}

function nameQuality(name: string) {
  return (/[a-zà-ÿ]/.test(name) ? 2 : 0) + (/[\u00c0-\u024f]/.test(name) ? 1 : 0);
}

const collator = new Intl.Collator("pt-BR", { sensitivity: "base", numeric: true });

export function buildFlavorMatrix(groups: ModifierGroup[]): FlavorMatrix {
  const columns = groups
    .filter(isFlavorGroup)
    .map((group) => ({
      group,
      productNames: [
        ...new Set(
          (group.products ?? [])
            .map((link) => link.product?.name)
            .filter((name): name is string => Boolean(name)),
        ),
      ],
    }))
    .sort(
      (a, b) =>
        a.group.sortOrder - b.group.sortOrder ||
        collator.compare(a.group.name, b.group.name),
    );

  const rows = new Map<string, FlavorRow>();
  for (const { group } of columns) {
    for (const modifier of group.modifiers) {
      const key = flavorKey(modifier.name);
      if (!key) continue;
      let row = rows.get(key);
      const name = flavorDisplayName(modifier.name);
      if (!row) {
        row = { key, name, cells: {} };
        rows.set(key, row);
      } else if (nameQuality(name) > nameQuality(row.name)) {
        // "ALEMA" numa lista e "Alemã" noutra: a linha mostra a grafia cuidada.
        row.name = name;
      }
      // Duas opcoes com o mesmo sabor na mesma lista: vale a primeira; a
      // outra continua editavel na aba Modificadores.
      if (!row.cells[group.id]) row.cells[group.id] = modifier;
    }
  }

  return {
    columns,
    rows: [...rows.values()].sort((a, b) => collator.compare(a.name, b.name)),
  };
}

export function filterFlavorRows(rows: FlavorRow[], search: string) {
  const needle = flavorKey(search);
  return needle ? rows.filter((row) => row.key.includes(needle)) : rows;
}
