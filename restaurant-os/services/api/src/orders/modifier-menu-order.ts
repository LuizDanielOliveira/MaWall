/**
 * A ORDEM DAS OPCOES NA COMANDA E A ORDEM DO CARDAPIO (14/11/2026).
 *
 * As opcoes de um item nascem juntas, num `createMany`, com o MESMO
 * `createdAt`. Ordenar por `createdAt, id` deixava o desempate para o uuid —
 * ou seja, sorte. Na Dom Vitorio a comanda de "2 Pizzas Classicas + Coca-Cola"
 * saiu com a segunda pizza antes da primeira e a borda de uma no meio dos
 * sabores da outra, e a cozinha nao conseguia ler o pedido.
 *
 * A ordem certa e a que o cliente percorreu: os passos do produto na ordem do
 * cardapio (`ProductModifierGroup.sortOrder`) e, dentro de cada passo, as
 * opcoes na ordem do grupo (`Modifier.sortOrder`). O que nao tem lugar no
 * cardapio de hoje (grupo desligado depois do pedido, opcao apagada) vai para o
 * fim, na ordem antiga — nunca some.
 */
export type MenuGroupPosition = {
  modifierGroupId: string;
  sortOrder: number;
};

export type MenuOrderedModifier = {
  id?: string | null;
  createdAt?: Date | string | null;
  modifier?: {
    modifierGroupId?: string | null;
    sortOrder?: number | null;
  } | null;
};

const LAST = Number.MAX_SAFE_INTEGER;

function timeOf(value: Date | string | null | undefined): number {
  if (!value) return 0;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : 0;
}

export function sortModifiersByMenu<T extends MenuOrderedModifier>(
  modifiers: readonly T[],
  groups: readonly MenuGroupPosition[] | null | undefined,
): T[] {
  const position = new Map<string, number>();
  [...(groups ?? [])]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .forEach((group, index) => {
      if (!position.has(group.modifierGroupId)) {
        position.set(group.modifierGroupId, index);
      }
    });
  const groupOf = (entry: T) => {
    const id = entry.modifier?.modifierGroupId;
    return id && position.has(id) ? (position.get(id) as number) : LAST;
  };
  const optionOf = (entry: T) => entry.modifier?.sortOrder ?? LAST;
  return modifiers
    .map((entry, original) => ({ entry, original }))
    .sort(
      (a, b) =>
        groupOf(a.entry) - groupOf(b.entry) ||
        optionOf(a.entry) - optionOf(b.entry) ||
        timeOf(a.entry.createdAt) - timeOf(b.entry.createdAt) ||
        a.original - b.original,
    )
    .map(({ entry }) => entry);
}
