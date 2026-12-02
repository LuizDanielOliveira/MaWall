import assert from "node:assert/strict";
import test from "node:test";

import {
  OWNER_TABS,
  OWNER_TODAY_PERMISSIONS,
  resolveOwnerAppAccess,
} from "./owner-app-access.js";
import { OWNER_PATH, isOwnerPath, ownerHref, parseOwnerRoute } from "./owner-route.js";

const user = (...permissions) => ({ permissions });

test("sem permissao nenhuma o app nao abre e diz por que", () => {
  for (const nobody of [null, undefined, {}, user(), user("table.view")]) {
    const access = resolveOwnerAppAccess(nobody);
    assert.ok(access.allowed === false);
    assert.ok(access.reason === "no-permission");
    assert.deepEqual([...access.tabs], []);
  }
});

test("dono e gerente (todas as permissoes) veem as quatro abas na ordem da barra", () => {
  const access = resolveOwnerAppAccess(
    user(
      "report.view",
      "order.view",
      "alert.view",
      "alert.manage",
      "product.view",
      "product.manage",
      "settings.view",
      "settings.manage",
      "branch.manage",
    ),
  );
  assert.ok(access.allowed === true);
  assert.ok(access.reason === null);
  assert.deepEqual([...access.tabs], [...OWNER_TABS]);
  assert.ok(Object.values(access.can).every((value) => value === true));
});

test("cada aba aparece so com a permissao que a rota do servidor ja exige", () => {
  assert.deepEqual([...resolveOwnerAppAccess(user("product.view")).tabs], ["cardapio"]);
  assert.deepEqual([...resolveOwnerAppAccess(user("settings.view")).tabs], ["lojas"]);
  assert.deepEqual(
    [...resolveOwnerAppAccess(user("report.view")).tabs],
    ["hoje", "relatorios"],
  );
});

test("a aba Hoje existe com UMA das tres leituras: vendas, pedidos ou avisos", () => {
  for (const permission of OWNER_TODAY_PERMISSIONS) {
    const access = resolveOwnerAppAccess(user(permission));
    assert.ok(access.tabs.includes("hoje"), `${permission} deveria abrir a aba Hoje`);
  }
  assert.ok(resolveOwnerAppAccess(user("order.view")).can.sales === false);
  assert.ok(resolveOwnerAppAccess(user("alert.view")).can.alerts === true);
});

test("gerir exige ver: chave de escrita sem a de leitura nao promete botao", () => {
  const onlyWrite = resolveOwnerAppAccess(
    user("product.manage", "branch.manage", "settings.manage", "alert.manage"),
  );
  assert.ok(onlyWrite.allowed === false);
  assert.ok(onlyWrite.can.menuManage === false);
  assert.ok(onlyWrite.can.storesManage === false);
  assert.ok(onlyWrite.can.channelManage === false);
  assert.ok(onlyWrite.can.alertsManage === false);

  const reader = resolveOwnerAppAccess(user("product.view", "settings.view"));
  assert.ok(reader.can.menu === true && reader.can.menuManage === false);
  assert.ok(reader.can.stores === true && reader.can.storesManage === false);
});

test("permissoes malformadas nunca derrubam a decisao", () => {
  for (const broken of [{ permissions: "report.view" }, { permissions: null }, { permissions: 7 }]) {
    assert.ok(resolveOwnerAppAccess(broken).allowed === false);
  }
});

test("o app mora em /dono e so la", () => {
  assert.ok(OWNER_PATH === "/dono");
  for (const path of ["/dono", "/dono/"]) assert.ok(isOwnerPath(path) === true, path);
  for (const path of ["/", "/donos", "/app/dono", "/waiter", "", null, undefined]) {
    assert.ok(isOwnerPath(path) === false, String(path));
  }
});

test("a rota le a aba pedida e cai na primeira permitida quando o link nao serve", () => {
  const tabs = ["hoje", "cardapio", "lojas"];
  assert.ok(parseOwnerRoute("?aba=cardapio", tabs).tab === "cardapio");
  assert.ok(parseOwnerRoute("", tabs).tab === "hoje");
  assert.ok(parseOwnerRoute("?aba=relatorios", tabs).tab === "hoje", "aba sem permissao");
  assert.ok(parseOwnerRoute("?aba=<script>", tabs).tab === "hoje", "aba inventada");
  assert.ok(parseOwnerRoute("?aba=lojas", []).tab === null, "sem aba nenhuma");
  assert.ok(parseOwnerRoute("?aba=cardapio", null).tab === null, "lista malformada");
});

test("aviso e produto so passam com cara de id; lixo de link vira nulo", () => {
  const tabs = ["hoje", "cardapio"];
  const route = parseOwnerRoute(
    "?aviso=clx9-ab_12&produto=7c1e2a60-7d1f-4f4f-9d0a-1b2c3d4e5f60",
    tabs,
  );
  assert.ok(route.alertId === "clx9-ab_12");
  assert.ok(route.productId === "7c1e2a60-7d1f-4f4f-9d0a-1b2c3d4e5f60");
  for (const bad of ["?aviso=", "?aviso=a%20b", "?aviso=../x", `?aviso=${"a".repeat(65)}`, "?aviso=<b>"]) {
    assert.ok(parseOwnerRoute(bad, tabs).alertId === null, bad);
  }
});

test("o endereco da primeira aba e limpo, e ida e volta preservam a rota", () => {
  const tabs = ["hoje", "cardapio", "relatorios", "lojas"];
  assert.ok(ownerHref({ tab: "hoje" }, tabs) === "/dono");
  assert.ok(ownerHref({ tab: "lojas" }, tabs) === "/dono?aba=lojas");
  assert.ok(ownerHref({ tab: "inventada" }, tabs) === "/dono");
  assert.ok(ownerHref({ tab: "hoje", alertId: "a1" }, tabs) === "/dono?aviso=a1");
  assert.ok(ownerHref({ tab: "hoje", alertId: "a b" }, tabs) === "/dono", "id invalido nao vai ao link");

  for (const tab of tabs) {
    for (const ids of [{}, { alertId: "al-1" }, { productId: "p_2" }, { alertId: "al-1", productId: "p_2" }]) {
      const href = ownerHref({ tab, ...ids }, tabs);
      assert.ok(href.startsWith("/dono"), "nunca sai do caminho unico (sem subcaminho)");
      assert.ok(!href.slice(1).includes("/"), `subcaminho em ${href}`);
      const back = parseOwnerRoute(href.slice("/dono".length), tabs);
      assert.ok(back.tab === tab, href);
      assert.ok(back.alertId === (ids.alertId ?? null), href);
      assert.ok(back.productId === (ids.productId ?? null), href);
    }
  }
});
