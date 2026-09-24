/**
 * ENTRADA SEPARADA do Portal do Motoboy — `/pedir/e/<token>`.
 *
 * Documento proprio (`courier.html`), bundle proprio, sem React, sem o
 * cliente da loja: o motoboy abre isto na rua, em 4G, com uma mao. O peso
 * desta pagina e o produto — e o bundle do checkout nao cresce um byte por
 * causa dela (ver `performance-budget.test.mjs`).
 *
 * As folhas: os TOKENS da loja (as mesmas cores, fontes, raios e sombras —
 * o portal parece a loja publica, nao outro produto) e a folha do portal.
 * Nenhuma outra folha da loja entra: elas vestem telas que nao existem aqui.
 */

import "@fontsource-variable/space-grotesk/wght.css";
import "@fontsource-variable/hanken-grotesk/wght.css";
import "../shop-tokens.css";
import "./courier.css";
import "./journey.css";

import { mountCourierApp } from "./app.ts";
import { renderGoneFragment } from "./render.ts";
import { tokenFromPath } from "./route.ts";
import { initialState } from "./state.ts";
import { defaultStore, readBranchCache } from "./storage.ts";

const root = document.getElementById("root");
if (root) {
  const token = tokenFromPath(window.location.pathname);
  if (token) {
    mountCourierApp(root, token, {
      mapToken: import.meta.env.VITE_MAPBOX_PUBLIC_TOKEN ?? null,
    });
  } else {
    // Sem token nao ha o que perguntar ao servidor: a tela e a mesma do link
    // vencido, com a filial do cache se houver.
    root.replaceChildren(
      renderGoneFragment(
        initialState({ goneBranch: readBranchCache(defaultStore()) }),
        root.ownerDocument,
      ),
    );
  }
}
