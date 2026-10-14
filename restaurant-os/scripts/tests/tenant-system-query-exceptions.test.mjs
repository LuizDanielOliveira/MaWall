import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { systemQueryException } from "../lib/tenant-system-query-exceptions.mjs";

test("only the single reviewed bounded discovery call is exempt; changed selection/owner/duplicates fail closed", () => {
  const file = "services/api/src/projections/projection.runner.ts";
  const source = ts.createSourceFile(
    file,
    readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  let call;
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(source) === "tx.eventStoreEntry.findMany"
    )
      call = node.getText(source);
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(call);
  const input = {
    file,
    owner: "backfill",
    model: "EventStoreEntry",
    op: "findMany",
    call,
  };
  const used = new Set();
  assert.ok(systemQueryException(input, used));
  assert.equal(systemQueryException(input, used), null);
  for (const override of [
    { file: "other.ts" },
    { owner: "customerSearch" },
    { call: call.replace("take,", "take: 999999,") },
    { call: call.replace("id: true", "payload: true") },
  ]) {
    assert.equal(
      systemQueryException({ ...input, ...override }, new Set()),
      null,
    );
  }
});
