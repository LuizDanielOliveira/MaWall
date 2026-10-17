/*
 * O INDICE "TODAS AS CONFIGURACOES" (o `settings-index.ts` da Loja publica,
 * sem as 88 entradas dela): cada ajuste da aba com o valor atual e o painel e
 * a aba que o abrem. A busca ignora acento e caixa, e acha pelo rotulo, pelo
 * valor e pelo nome da area — "troco" acha "Troco maximo" e "fuso" acha "Fuso
 * horario". Funcao pura: o teste a chama sem React.
 */
export type KitIndexEntry = {
  id: string;
  area: string;
  panel: string;
  tab?: string | null;
  label: string;
  value?: string;
  /** Nome da area, para a busca e para o agrupamento. */
  areaLabel?: string;
};

export function foldText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** As entradas que casam com TODAS as palavras da busca, na ordem do registro. */
export function searchKitIndex(
  entries: readonly KitIndexEntry[],
  query: string,
  area?: string | null,
): KitIndexEntry[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  return entries.filter((entry) => {
    if (area && entry.area !== area) return false;
    if (!words.length) return true;
    const haystack = foldText(
      [entry.label, entry.value ?? "", entry.areaLabel ?? ""].join(" "),
    );
    return words.every((word) => haystack.includes(word));
  });
}
