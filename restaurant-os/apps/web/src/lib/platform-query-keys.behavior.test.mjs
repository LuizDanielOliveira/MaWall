import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { loadComponent } from "./test-support/component-harness.mjs";

const {
  platformQueryKeys: keys,
  invalidatePlatformTenantQueries,
  invalidatePlatformPortfolioQueries,
} = loadComponent("lib/platform-query-keys.ts");
function seeded() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  for (const id of ["a", "b"])
    for (const name of [
      "tenant",
      "lifecycle",
      "commercial",
      "subscription",
      "usage",
      "billing",
      "onboarding",
      "integrations",
      "ifoodGrants",
    ])
      client.setQueryData(keys[name](id), { id });
  for (const name of ["tenants", "overview", "plans"])
    client.setQueryData(keys[name](), []);
  return client;
}
for (const effect of ["commercial", "lifecycle", "people", "ifood"]) {
  test(`${effect} invalidates only its affected target/resources`, async () => {
    const client = seeded();
    await invalidatePlatformTenantQueries(client, { tenantId: "a", effect });
    const expected =
      effect === "commercial"
        ? ["commercial", "subscription", "usage", "billing"]
        : effect === "ifood"
          ? ["ifoodGrants", "integrations"]
          : [
              "tenant",
              "lifecycle",
              "commercial",
              "subscription",
              "usage",
              "billing",
              "onboarding",
              "integrations",
              "ifoodGrants",
            ];
    for (const name of [
      "tenant",
      "lifecycle",
      "commercial",
      "subscription",
      "usage",
      "billing",
      "onboarding",
      "integrations",
      "ifoodGrants",
    ]) {
      assert.equal(
        client.getQueryState(keys[name]("a")).isInvalidated,
        expected.includes(name),
        name,
      );
      assert.equal(
        client.getQueryState(keys[name]("b")).isInvalidated,
        false,
        `other tenant ${name}`,
      );
    }
    assert.equal(
      client.getQueryState(keys.tenants()).isInvalidated,
      effect !== "ifood",
    );
    assert.equal(
      client.getQueryState(keys.overview()).isInvalidated,
      ["lifecycle", "people"].includes(effect),
    );
    assert.equal(client.getQueryState(keys.plans()).isInvalidated, false);
    client.clear();
  });
}
test("provisioning refreshes portfolio counts without touching unrelated account queries", async () => {
  const client = seeded();
  await invalidatePlatformPortfolioQueries(client);
  assert.equal(client.getQueryState(keys.tenants()).isInvalidated, true);
  assert.equal(client.getQueryState(keys.overview()).isInvalidated, true);
  assert.equal(client.getQueryState(keys.tenant("b")).isInvalidated, false);
  client.clear();
});
