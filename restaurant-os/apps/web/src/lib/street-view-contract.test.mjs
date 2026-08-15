import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { SMALL_SCREEN_SECTIONS } from "./viewport-gate.js";
import { DASHBOARD_SECTION_IDS } from "./dashboard-route.js";
import {
  SECTION_ACCESS,
  isSectionPermissionAllowed,
} from "./section-access.js";

const profile = await readFile(
  new URL("../pages/operational-shared.ts", import.meta.url),
  "utf8",
);
const dashboard = await readFile(
  new URL("../pages/OperationalDashboard.tsx", import.meta.url),
  "utf8",
);
const waiterAppAccess = await readFile(
  new URL("./waiter-app-access.js", import.meta.url),
  "utf8",
);
const waiterData = await readFile(
  new URL("../waiter/waiter-data.ts", import.meta.url),
  "utf8",
);
const viewportAccess = await readFile(
  new URL("./use-viewport-access.ts", import.meta.url),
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
    profile,
    /permissionSections = DASHBOARD_SECTION_IDS\.filter\(\(section\) =>\s*isSectionPermissionAllowed\(section, permissions\)/,
    "os candidatos precisam nascer do manifesto canonico com as permissoes reais",
  );
  assert.match(
    branch,
    /permissionSections\.includes\(section\)/,
    "o recorte STREET precisa intersectar os candidatos ja autorizados",
  );
  assert.doesNotMatch(
    branch,
    /sections: STREET_SECTIONS\b/,
    "devolver STREET_SECTIONS sem filtrar transformaria a visao em concessao de acesso",
  );
});

test("street view reaches EVERY surface, /waiter included", () => {
  // O buraco que este teste fecha: o recorte valia so no shell administrativo.
  // O dono ligava a visao no AdminCenter, o salao sumia da navegacao — e o
  // operador abria /waiter (ou era ATIVAMENTE mandado para la pela tela de
  // contencao em celular, SmallScreenGate) e recebia o app de salao completo:
  // mesas, sessoes, comandas, abrir/transferir, receber pagamento.
  //
  // A causa raiz era a decisao existir DUAS vezes, em dois arquivos, sem fonte
  // comum. Este teste guarda a fonte comum, e nao cada copia: e assim que o
  // proximo eixo de recorte nao reabre o defeito silenciosamente.
  assert.match(
    waiterAppAccess,
    /operationalView === "STREET"/,
    "o app de salao precisa avaliar a visao, nao so as permissoes",
  );
  for (const [name, source] of [
    ["waiter-data.ts", waiterData],
    ["use-viewport-access.ts", viewportAccess],
  ]) {
    assert.match(
      source,
      /waiter-app-access/,
      `${name} precisa derivar do predicado unico`,
    );
    assert.doesNotMatch(
      source,
      /includes\("table\.view"\)/,
      `${name} nao pode reescrever a regra a mao — foi assim que o bug nasceu`,
    );
  }
});

test("every street section is a real section and is mapped by SECTION_ACCESS", () => {
  const listed = /^const STREET_SECTIONS: AppSection\[\] = \[([^\]]*)\]/ms.exec(
    profile,
  );
  assert.ok(listed, "STREET_SECTIONS precisa existir");
  const sections = [...listed[1].matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
  assert.ok(
    sections.length >= 8,
    "a visao foi definida com 8 modulos + a venda",
  );

  for (const section of sections) {
    assert.ok(
      DASHBOARD_SECTION_IDS.includes(section),
      `"${section}" nao e uma secao valida de rota`,
    );
    assert.ok(
      SECTION_ACCESS[section],
      `"${section}" precisa existir no SECTION_ACCESS canonico`,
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
  assert.deepEqual(SECTION_ACCESS.sell.allOf, ["order.create", "product.view"]);
  assert.equal(
    isSectionPermissionAllowed("sell", ["product.view"]),
    false,
    "ver a tela de vender sem poder criar pedido seria uma tela morta",
  );
  assert.equal(
    isSectionPermissionAllowed("sell", ["order.create", "product.view"]),
    true,
  );
});

const usersService = await readFile(
  new URL(
    "../../../../services/api/src/users/users.service.ts",
    import.meta.url,
  ),
  "utf8",
);

test("enabling the street view also grants the dedicated role, additively", () => {
  // A visao recorta a TELA; o cargo da a AUTORIDADE. Sem o cargo, ligar a visao
  // num usuario sem permissao mostraria 9 secoes e abriria 3 — portas pintadas
  // na parede.
  assert.match(usersService, /STREET_VENDOR_ROLE_KEY = 'street_vendor'/);
  assert.match(
    usersService,
    /await this\.syncStreetVendorRole\(/,
    "o update precisa sincronizar o cargo quando a visao muda",
  );

  const fn = usersService.slice(
    usersService.indexOf("private async syncStreetVendorRole("),
    usersService.indexOf("async setStatus("),
  );
  assert.ok(fn.length > 0, "syncStreetVendorRole precisa existir");

  // ADITIVO: desligar remove SO o cargo dedicado. Um gerente que virou vendedor
  // por uma semana nao pode perder o cargo de gerente no caminho.
  // `roleId: role.id` e o que faz o recorte; o `tenantId` opcional a frente e
  // escopo em profundidade, nao alargamento — por isso o padrao aceita os dois.
  assert.match(
    fn,
    /deleteMany\(\{\s*where: \{ (?:tenantId, )?userId, roleId: role\.id \},?\s*\}\)/,
    "desligar tem de remover apenas o vinculo do cargo dedicado",
  );
  assert.doesNotMatch(
    fn,
    /userRole\.deleteMany\(\{ where: \{ userId \} \}\)/,
    "nunca apagar todos os cargos do usuario",
  );
  assert.doesNotMatch(
    fn,
    /role\.delete\(/,
    "o cargo nunca e apagado: outros usuarios podem esta-lo usando",
  );

  // IDEMPOTENTE: ligar duas vezes nao duplica vinculo.
  //
  // O que importa e o CREATE ser guardado por uma consulta ao vinculo que ja
  // existe — nao a forma da guarda. `if (!existing) { create }` e
  // `if (existing) return false; create` protegem o mesmo invariante; fixar uma
  // das duas transformava refatoracao legitima em falha de contrato.
  assert.match(fn, /userRole\.findFirst\(/);
  assert.match(
    fn,
    /const existing = await tx\.userRole\.findFirst\([\s\S]*?if \(!?existing\)/,
    "o create do vinculo tem de ser guardado por uma checagem do vinculo existente",
  );
});

test("the street role grants the nine sections and nothing beyond", () => {
  const list = /STREET_VENDOR_PERMISSION_KEYS = \[([^\]]*)\]/ms.exec(
    usersService,
  );
  assert.ok(list, "a lista de permissoes do cargo precisa existir");
  const keys = [...list[1].matchAll(/'([a-z_.]+)'/g)].map((m) => m[1]);

  for (const required of [
    "order.view",
    "order.create",
    "product.view",
    "inventory.view",
    "customer.view",
    "bill.view",
    "cash_register.view",
    "report.view",
    "settings.view",
  ]) {
    assert.ok(keys.includes(required), `falta ${required} no cargo de rua`);
  }

  // O vendedor vende e cuida do proprio negocio — nao administra gente, nao
  // opera salao, cozinha ou entrega.
  for (const forbidden of [
    "user.manage",
    "role.manage",
    "floor_map.view",
    "table.view",
    "kitchen.queue.view",
    "bar.queue.view",
    "delivery.view",
  ]) {
    assert.ok(
      !keys.includes(forbidden),
      `"${forbidden}" nao pode estar no cargo de vendedor de rua`,
    );
  }
});
