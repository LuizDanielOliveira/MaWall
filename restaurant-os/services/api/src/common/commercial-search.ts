// Keep the same explicit Latin/PT mapping as mawall_search_fold in PostgreSQL.
// This is substring search, not relevance ranking or fuzzy matching.
const accented = 'àáâãäåèéêëìíîïòóôõöùúûüçñ';
const folded = 'aaaaaaeeeeiiiiooooouuuucn';
export function foldCommercialSearch(value: string): string {
  return value
    .normalize('NFC')
    .toLowerCase()
    .replace(
      /[àáâãäåèéêëìíîïòóôõöùúûüçñ]/g,
      (letter) => folded[accented.indexOf(letter)],
    );
}

export function commercialPhoneSearch(value: string): string | null {
  if (!/^[+\d\s().-]+$/.test(value)) return null;
  return value.replace(/\D/g, '') || null;
}
