import assert from "node:assert/strict";
import test from "node:test";

import { readRoute, routeSearch, sameRoute, sheetLevel } from "../dono/shell/route.ts";

test("rota do app do dono: leitura com padroes seguros", () => {
  assert.deepEqual(readRoute(""), { aba: "agora", folha: null, loja: null, aviso: null });
  assert.deepEqual(readRoute("?aba=numeros&folha=lojas&loja=b-dom"), { aba: "numeros", folha: "lojas", loja: "b-dom", aviso: null });
  assert.deepEqual(readRoute("?aba=lixo&folha=outra"), { aba: "agora", folha: null, loja: null, aviso: null });
  // Pausa sem loja nao abre um formulario vazio: cai na lista.
  assert.equal(readRoute("?folha=pausa").folha, "lojas");
  assert.equal(readRoute("?folha=pausa&loja=todas").loja, "todas");
  assert.equal(readRoute("?folha=aviso&aviso=n2").aviso, "n2");
});

test("rota do app do dono: escrita curta e ida e volta", () => {
  assert.equal(routeSearch({ aba: "agora", folha: null, loja: "x", aviso: "y" }), "");
  assert.equal(routeSearch({ aba: "cardapio", folha: null, loja: null, aviso: null }), "?aba=cardapio");
  assert.equal(routeSearch({ aba: "agora", folha: "pausa", loja: "todas", aviso: null }), "?folha=pausa&loja=todas");
  assert.equal(routeSearch({ aba: "agora", folha: "lojas", loja: null, aviso: "n1" }), "?folha=lojas");
  const route = { aba: "numeros", folha: "aviso", loja: null, aviso: "n9" };
  assert.ok(sameRoute(readRoute(routeSearch(route)), route));
  assert.deepEqual([sheetLevel(null), sheetLevel("lojas"), sheetLevel("conta"), sheetLevel("pausa")], [0, 1, 1, 2]);
});
