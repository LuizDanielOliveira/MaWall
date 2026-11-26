/*
 * Junta itens numa frase no idioma da tela ("preco, descricao e foto").
 * Comentario sem acento (catraca de i18n).
 */
export function joinList(language: string, items: readonly string[]): string {
  try {
    return new Intl.ListFormat(language, { type: "conjunction" }).format(items);
  } catch {
    return items.join(", ");
  }
}
