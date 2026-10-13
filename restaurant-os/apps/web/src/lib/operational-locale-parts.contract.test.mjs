import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ptBR from "../i18n/locales/pt-BR.ts";
import enUS from "../i18n/locales/en-US.ts";
import ptKds from "../i18n/locales/parts/pt-BR.kds.ts";
import enKds from "../i18n/locales/parts/en-US.kds.ts";
import ptOverview from "../i18n/locales/parts/pt-BR.overview.ts";
import enOverview from "../i18n/locales/parts/en-US.overview.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const keys = (value, prefix = "") => Object.entries(value).flatMap(([key, child]) =>
  typeof child === "object" && child !== null
    ? keys(child, `${prefix}${key}.`)
    : [`${prefix}${key}`],
);
const at = (value, path) => path.split(".").reduce((node, key) => node?.[key], value);

test("production and overview catalogs have matching PT/EN keys without duplicating core branches", () => {
  for (const [name, pt, en] of [["kds", ptKds, enKds], ["overview", ptOverview, enOverview]]) {
    assert.deepEqual(Object.keys(pt), [name]);
    assert.deepEqual(Object.keys(en), [name]);
    assert.deepEqual(keys(pt).sort(), keys(en).sort());
    for (const [core, part] of [[ptBR, pt], [enUS, en]]) {
      for (const branch of Object.keys(part[name])) {
        assert.equal(branch in core[name], false, `${name}.${branch} leaked into the initial catalog`);
      }
    }
  }
});

test("shared table labels and persisted KDS queue labels remain available before opening production", () => {
  const schema = read("../kds/offline-queue-schema.ts");
  const labels = [...schema.matchAll(/labelKey: "(kds\.[^"]+)"/g)].map(match => match[1]);
  labels.push("kds.offline.invalidPayload");
  assert.equal(labels.length, 5, "all persisted KDS commands must be checked");
  for (const core of [ptBR, enUS]) {
    assert.deepEqual(Object.keys(core.kds).sort(), ["offline", "table"]);
    for (const label of labels) assert.equal(typeof at(core, label), "string", label);
    for (const label of ["code", "none", "delivery", "takeaway", "counter"]) {
      assert.equal(typeof core.kds.table[label], "string", label);
    }
    for (const branch of ["common", "loading", "status", "statusDescription", "profile", "production", "floor", "tables"]) {
      assert.ok(core.overview[branch], `shared overview.${branch} must remain in core`);
    }
  }
});

