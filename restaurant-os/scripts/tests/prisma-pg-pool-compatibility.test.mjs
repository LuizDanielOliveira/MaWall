import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const apiRequire = createRequire(
  new URL("../../services/api/package.json", import.meta.url),
);
const { Pool } = apiRequire("pg");
const { PrismaPg } = apiRequire("@prisma/adapter-pg");

test("Prisma reuses the API pool without reinterpreting it as connection options", async () => {
  // Both are the installed production dependencies, not mocked constructors.
  // Pool creation and adapter.connect() are lazy: no database is contacted.
  const startupOptions =
    "-c search_path=quality_adapter_scope -c statement_timeout=10000";
  const pool = new Pool({
    host: "127.0.0.1",
    port: 1,
    max: 2,
    connectionTimeoutMillis: 100,
    options: startupOptions,
  });
  const previousErrorListeners = pool.listenerCount("error");
  let adapter;
  try {
    adapter = await new PrismaPg(pool, {
      schema: "quality_adapter_scope",
      disposeExternalPool: false,
    }).connect();
    assert.equal(
      adapter.underlyingDriver() === pool,
      true,
      "API and Prisma must share the same pg Pool constructor; different pg copies reinterpret Pool.options as an object and break PostgreSQL startup",
    );
    assert.equal(adapter.underlyingDriver().options.options, startupOptions);
    assert.equal(pool.totalCount, 0, "compatibility check must not open sockets");
    await adapter.dispose();
    adapter = undefined;
    assert.equal(pool.ending, false, "PrismaService owns the external pool");
    assert.equal(pool.listenerCount("error"), previousErrorListeners);
  } finally {
    if (adapter) await adapter.dispose();
    await pool.end();
  }
});
