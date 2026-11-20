import { ensureOwnerLocale } from "./owner-locale";

/**
 * O carregador do app do dono: codigo E texto chegam juntos.
 *
 * O `LazyScreen` do `App.tsx` so monta depois desta promessa, entao a tela
 * nunca pinta chave crua (o mesmo contrato do `withLocalePart`). Este modulo e
 * o unico que o `App.tsx` importa do app, e por `import()`: nada de `owner/`
 * entra no fecho de entrada do painel.
 */
export function loadOwnerApp() {
  return Promise.all([import("./OwnerApp"), ensureOwnerLocale()]).then(
    ([module]) => ({ default: module.OwnerApp }),
  );
}
