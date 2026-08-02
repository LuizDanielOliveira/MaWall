import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { SMALL_SCREEN_SECTIONS } from "./viewport-gate.js";
import { DASHBOARD_SECTION_IDS } from "./dashboard-route.js";

const profile = await readFile(
  new URL("../pages/operational-shared.ts", import.meta.url),
  "utf8",
);
const dashboard = await readFile(
  new URL("../pages/OperationalDashboard.tsx", import.meta.url),
  "utf8",
);

test("street view is decided before any role branch", () => {
  // A visao e um eixo PROPRIO: o dono liga e desliga em usuario ja ativo sem
  // trocar o cargo. `getOperationalProfile` resolve por primeiro-match, entao se
  // o teste de STREET vier depois do ramo de owner|manager, um dono com a visao
  // ligada continua recebendo o produto inteiro — o recorte so valeria para
  // cargo pequeno, que e o oposto do pedido.
  const street = profile.indexOf('operationalView === "STREET"');
  const owner = profile.indexOf('roles.includes("owner")');
  assert.ok(street > -1, "o ramo STREET precisa existir");
  assert.ok(owner > -1, "o ramo de owner precisa existir");
  assert.ok(
    street < owner,
    "STREET tem de ser avaliado ANTES do cargo, senao a visao nao vale para dono/gerente",
  );
});

test("street view only restricts — it can never grant a section", () => {
  // INVARIANTE DE SEGURANCA. A visao recorta a navegacao; quem decide o que a
  // pessoa pode ver continua sendo o RBAC. Sem a intersecao, ligar a visao num
  // usuario sem `cash_register.view` faria aparecer um Caixa que a API recusa —
  // porta pintada na parede — e, pior, sugeriria que a visao concede acesso.
  const branchStart = profile.indexOf('operationalView === "STREET"');
  const branchEnd = profile.indexOf('roles.includes("owner")');
  const branch = profile.slice(branchStart, branchEnd);

  assert.match(
    branch,
    /STREET_SECTIONS\.filter\(/,
    "a visao precisa FILTRAR as secoes, nunca devolver a lista crua",
  );
  assert.match(
    branch,
    /permissions\.includes\(permission\)/,
    "o filtro precisa cruzar com as permissoes reais do usuario",
  );
  assert.doesNotMatch(
    branch,
    /sections: STREET_SECTIONS\b/,
    "devolver STREET_SECTIONS sem filtrar transformaria a visao em concessao de acesso",
  );
});

test("every street section is a real section and is permission-mapped", () => {
  const listed = /^const STREET_SECTIONS: AppSection\[\] = \[([^\]]*)\]/ms.exec(
    profile,
  );
  assert.ok(listed, "STREET_SECTIONS precisa existir");
  const sections = [...listed[1].matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
  assert.ok(sections.length >= 8, "a visao foi definida com 8 modulos + a venda");

  for (const section of sections) {
    assert.ok(
      DASHBOARD_SECTION_IDS.includes(section),
      `"${section}" nao e uma secao valida de rota`,
    );
    assert.match(
      profile,
      new RegExp(`^  ${section}: \\[`, "m"),
      `"${section}" precisa declarar a permissao minima em STREET_SECTION_PERMISSIONS`,
    );
  }

  // O salao e a cozinha sao exatamente o que esta visao existe para remover.
  for (const forbidden of ["floor", "tables", "kitchen", "bar", "delivery"]) {
    assert.ok(
      !sections.includes(forbidden),
      `"${forbidden}" nao pode aparecer na visao de rua`,
    );
  }
});

test("the sell screen is the only operational section allowed on a phone", () => {
  // A regra de largura (ADMIN_MIN_WIDTH) existe porque console denso em tela
  // espremida gera erro operacional caro. `sell` entra por ser desenhada PARA o
  // telefone; se alguem adicionar orders/cash/billing/menu/inventory aqui, a
  // promessa da regra cai por terra e este teste reprova.
  assert.ok(SMALL_SCREEN_SECTIONS.includes("sell"));
  for (const dense of ["orders", "billing", "cash", "menu", "inventory"]) {
    assert.ok(
      !SMALL_SCREEN_SECTIONS.includes(dense),
      `"${dense}" e console denso e nao pode abrir em tela pequena`,
    );
  }
});

test("selling requires permission to create an order, not just to view", () => {
  assert.match(
    dashboard,
    /sell: \["order\.create"\]/,
    "ver a tela de vender sem poder criar pedido seria uma tela morta",
  );
});
