/*
 * O NOME COMPARAVEL de uma opcao, IGUAL ao do servidor
 * (services/api/src/modifier-groups/option-availability-by-name.ts, que usa
 * foldCommercialSearch): NFC, espacos colapsados, sem caixa e o mesmo mapa
 * explicito de acentos do Postgres (mawall_search_fold). O painel conta
 * "em quantos grupos esta opcao aparece" com esta chave; se ela diferir da do
 * servidor, o botao "esgotar em todo lugar" promete grupos que o servidor nao
 * alcanca (ou esconde os que alcanca).
 */
const accented = "àáâãäåèéêëìíîïòóôõöùúûüçñ";
const folded = "aaaaaaeeeeiiiiooooouuuucn";

export function foldOptionName(name: string): string {
  return name
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/[àáâãäåèéêëìíîïòóôõöùúûüçñ]/g, (letter) => folded[accented.indexOf(letter)] ?? letter);
}
