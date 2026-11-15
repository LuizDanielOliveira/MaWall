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
 * opcoes na ordem do grupo (`Modifier.sortOrder`). As opcoes de um grupo saem
 * sempre juntas, em bloco: nunca se mistura opcao de um grupo com a de outro.
 *
 * "Ordem antiga" aqui e `createdAt` e depois a posicao em que a opcao chegou na
 * lista. As regras, em ordem:
 *
 * 1. Passo do produto (grupo que esta nos `groups`): pela posicao do passo.
 *    Dois passos com o MESMO `sortOrder` (o padrao do banco e 0, entao o empate
 *    existe de verdade) desempatam pela primeira aparicao do grupo na ordem
 *    antiga das opcoes do item e, por fim, pelo `modifierGroupId`. Assim o
 *    resultado nao depende da ordem em que o banco devolveu `groups`, e quem
 *    nao empata sai exatamente como antes.
 * 2. Fim da fila (grupo que saiu dos passos depois do pedido): depois de todos
 *    os passos, um bloco por grupo, na ordem da primeira aparicao do grupo na
 *    ordem antiga. O `Modifier.sortOrder` so vale DENTRO do bloco: comparar o
 *    de grupos diferentes misturava os dois (A0, B1, A2 em vez de A0, A2, B1).
 * 3. Opcao sem grupo conhecido (`modifier` nulo ou sem `modifierGroupId`): nao
 *    ha com quem agrupar, entao ela fica por ultimo, depois de todos os blocos
 *    do item 2, na ordem antiga entre ela e as outras sem grupo. O
 *    `Modifier.sortOrder` dela e ignorado: sem grupo, ele nao diz posicao
 *    nenhuma e so a puxaria para o meio do bloco de outro grupo. (O banco nem
 *    deixa isso nascer — `modifierId` e obrigatorio com `Restrict` e
 *    `Modifier.modifierGroupId` e obrigatorio —, entao e defesa contra consulta
 *    que nao trouxe o `modifier`; e o "por ultimo" e o que a primeira versao
 *    desta regra ja fazia com a opcao de `modifier` nulo.)
 *
 * Dentro de um bloco: `Modifier.sortOrder`, depois `createdAt`, depois a
 * posicao original. Nada some, e a lista recebida nao e mudada.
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

/** Numero que nao e finito (nulo, NaN) vai para o fim, sem quebrar o sort. */
function rankOf(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : LAST;
}

function compareNumbers(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Comparacao por codigo de caractere: nao depende do idioma da maquina. */
function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortModifiersByMenu<T extends MenuOrderedModifier>(
  modifiers: readonly T[],
  groups: readonly MenuGroupPosition[] | null | undefined,
): T[] {
  const rows = modifiers.map((entry, original) => ({
    entry,
    original,
    time: timeOf(entry.createdAt),
    groupId: entry.modifier?.modifierGroupId || null,
    option: rankOf(entry.modifier?.sortOrder),
    oldIndex: 0,
    cluster: 0,
  }));

  // A ordem antiga: `createdAt` e depois a posicao de chegada.
  const firstSeen = new Map<string, number>();
  [...rows]
    .sort((a, b) => compareNumbers(a.time, b.time) || a.original - b.original)
    .forEach((row, index) => {
      row.oldIndex = index;
      if (row.groupId && !firstSeen.has(row.groupId)) {
        firstSeen.set(row.groupId, index);
      }
    });

  // Os passos do produto. Grupo repetido na lista fica com o menor sortOrder.
  const stepOrder = new Map<string, number>();
  for (const group of groups ?? []) {
    const id = group.modifierGroupId;
    if (!id) continue;
    const order = rankOf(group.sortOrder);
    const known = stepOrder.get(id);
    if (known === undefined || order < known) stepOrder.set(id, order);
  }
  const orderOf = (id: string) => stepOrder.get(id) as number;
  const seenOf = (id: string) => firstSeen.get(id) ?? LAST;
  const position = new Map<string, number>();
  [...stepOrder.keys()]
    .sort(
      (a, b) =>
        compareNumbers(orderOf(a), orderOf(b)) ||
        compareNumbers(seenOf(a), seenOf(b)) ||
        compareIds(a, b),
    )
    .forEach((id, index) => position.set(id, index));

  // Um numero por bloco. Os passos: de 0 a P-1. O fim da fila: P mais a
  // primeira aparicao do grupo (menor que P+N). Sem grupo: P+N mais o lugar da
  // propria opcao na ordem antiga. A primeira aparicao de um grupo e o indice
  // de uma opcao DELE, entao dois blocos diferentes nunca empatam.
  const tail = position.size;
  const orphans = tail + rows.length;
  for (const row of rows) {
    if (row.groupId && position.has(row.groupId)) {
      row.cluster = position.get(row.groupId) as number;
    } else if (row.groupId) {
      row.cluster = tail + (firstSeen.get(row.groupId) as number);
    } else {
      row.cluster = orphans + row.oldIndex;
    }
  }

  return rows
    .sort(
      (a, b) =>
        a.cluster - b.cluster ||
        compareNumbers(a.option, b.option) ||
        compareNumbers(a.time, b.time) ||
        a.original - b.original,
    )
    .map(({ entry }) => entry);
}
