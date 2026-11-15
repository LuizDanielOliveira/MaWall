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
 * lista. Ela depende de como cada leitura busca as opcoes (o recibo ordena por
 * `createdAt, id`; a comanda impressa e a tela da cozinha nao ordenam), entao
 * so decide o que o cardapio nao tem como decidir. As regras, em ordem:
 *
 * 1. Passo do produto (grupo que esta nos `groups`): pela posicao do passo.
 *    Dois passos com o MESMO `sortOrder` (o padrao do banco e 0, e a
 *    importacao de catalogo pode repetir numero) desempatam SO por dados do
 *    produto, iguais em toda leitura: quando o passo foi vinculado
 *    (`ProductModifierGroup.createdAt`), depois o id do vinculo
 *    (`ProductModifierGroup.id`) e por fim o `modifierGroupId`. Passo sem
 *    data, ou sem id, vai depois de quem tem, no mesmo degrau. Antes o
 *    desempate era a primeira aparicao do grupo na ordem antiga: no empate o
 *    recibo saia com os passos numa ordem e a comanda impressa e a cozinha em
 *    outra, e com todos os passos empatados o recibo voltava a ordem do uuid
 *    das opcoes. A data e o id do vinculo nao sao escolha do dono, e nao sao
 *    fixos: o cadastro do produto apaga e recria os vinculos a cada gravacao
 *    (`products.service`: uuid novo e a mesma data para todos) e a separacao
 *    de marca os copia sem a data. O que se garante e que, no mesmo instante,
 *    todo consumidor (toda tela e todo papel) le os mesmos vinculos e
 *    desempata igual; depois de regravar o produto, ou na copia da outra
 *    marca, dois passos empatados podem trocar de lugar. Para escolher a
 *    ordem, o dono numera os passos (o painel ja grava posicoes distintas, o
 *    empate vem de dado antigo, da API chamada direto ou da importacao). Quem
 *    nao empata sai exatamente como antes, e a ordem em que o banco devolveu
 *    `groups` nao muda nada.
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
  /** Quando o passo entrou no produto (`ProductModifierGroup.createdAt`). */
  createdAt?: Date | string | null;
  /** O id do vinculo do passo (`ProductModifierGroup.id`). */
  id?: string | null;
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

/** O lugar de um passo do produto, so com dados do produto. */
type StepKey = {
  groupId: string;
  order: number;
  linkedAt: number;
  linkId: string | null;
};

/** Data do vinculo que nao veio, ou nao e valida, vai para o fim do degrau. */
function linkedAtOf(value: Date | string | null | undefined): number {
  if (!value) return LAST;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : LAST;
}

/** Id do vinculo que nao veio vai depois do que veio. */
function compareLinkIds(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return compareIds(a, b);
}

function compareSteps(a: StepKey, b: StepKey): number {
  return (
    compareNumbers(a.order, b.order) ||
    compareNumbers(a.linkedAt, b.linkedAt) ||
    compareLinkIds(a.linkId, b.linkId) ||
    compareIds(a.groupId, b.groupId)
  );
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

  // Os passos do produto, so pelos dados do produto: as opcoes do item nao
  // entram aqui. Grupo repetido na lista (o banco nao deixa: o vinculo e unico
  // por produto e grupo) fica com o lugar que vem antes.
  const steps = new Map<string, StepKey>();
  for (const group of groups ?? []) {
    const groupId = group.modifierGroupId;
    if (!groupId) continue;
    const step: StepKey = {
      groupId,
      order: rankOf(group.sortOrder),
      linkedAt: linkedAtOf(group.createdAt),
      linkId: group.id || null,
    };
    const known = steps.get(groupId);
    if (!known || compareSteps(step, known) < 0) steps.set(groupId, step);
  }
  const position = new Map<string, number>();
  [...steps.values()]
    .sort(compareSteps)
    .forEach((step, index) => position.set(step.groupId, index));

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
