import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { createRequire } from "node:module";
import { gzipSync } from "node:zlib";
import test from "node:test";

const requireApi = createRequire(
  new URL("../../services/api/package.json", import.meta.url),
);

test("oversized Zod collections stop before validating their elements", () => {
  const { z } = requireApi("zod");
  let visits = 0;
  const schema = z
    .array(
      z.string().superRefine(() => {
        visits += 1;
      }),
    )
    .max(2);
  assert.equal(
    schema.safeParse(Array(12).fill("bounded-probe")).success,
    false,
  );
  assert.equal(
    visits,
    0,
    "an oversized request must not traverse each element",
  );
  assert.equal(schema.safeParse(["valid"]).success, true);
  assert.equal(visits, 1, "accepted elements still receive validation");
});

test(
  "the API's Express parser rejects compressed trailing bytes and remains available",
  { timeout: 10_000 },
  async (t) => {
    const express = requireApi("express");
    const app = express();
    app.use(express.json({ limit: "32kb" }));
    app.post("/probe", (_req, res) => res.json({ ok: true }));
    app.get("/alive", (_req, res) => res.json({ ok: true }));
    app.use((error, _req, res, _next) =>
      res.status(error.status || 500).json({ error: "invalid-body" }),
    );
    const server = createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const port = server.address().port;

    async function send(trailing) {
      const compressed = gzipSync(JSON.stringify({ probe: true }));
      const tail = trailing
        ? Buffer.from("invalid trailing bytes")
        : Buffer.alloc(0);
      return new Promise((resolve, reject) => {
        const outgoing = request(
          {
            host: "127.0.0.1",
            port,
            path: "/probe",
            method: "POST",
            headers: {
              "content-type": "application/json",
              "content-encoding": "gzip",
              "content-length": compressed.length + tail.length,
            },
          },
          (incoming) => {
            incoming.resume();
            incoming.once("end", () => resolve(incoming.statusCode));
          },
        );
        outgoing.once("error", reject);
        outgoing.setTimeout(3000, () =>
          outgoing.destroy(new Error("probe timeout")),
        );
        outgoing.write(compressed);
        // Deliver trailing data separately, after the valid compressed frame.
        const timer = setTimeout(() => outgoing.end(tail), 20);
        outgoing.once("close", () => clearTimeout(timer));
      });
    }

    assert.equal(await send(false), 200);
    assert.equal(await send(true), 400);
    const response = await fetch(`http://127.0.0.1:${port}/alive`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
  },
);
