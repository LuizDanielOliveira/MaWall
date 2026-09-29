/**
 * O ESCAPE DE HTML DO PORTAL — um so, para a tela (`render.ts`) e para a
 * viagem (`journey-view.ts`). Todo texto do servidor ou do entregador passa
 * por aqui antes de virar marcacao; `courier-dom.test.mjs` prova com campos
 * hostis que nada disso vira elemento.
 */
export function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
