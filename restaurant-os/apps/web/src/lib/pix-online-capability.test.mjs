import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  canOfferPixOnline,
  isPixOnlineUnavailableError,
} from "./pix-online-capability.js";

const read = async (path) =>
  (await readFile(new URL(path, import.meta.url), "utf8")).replace(
    /\r\n/g,
    "\n",
  );

test("Pix integrado so aparece com resposta server-authoritative ligada", () => {
  assert.equal(
    canOfferPixOnline({
      releaseCapabilitiesKnown: true,
      releaseCapabilities: { PUBLIC_PIX_ONLINE: true },
    }),
    true,
  );
  for (const state of [
    {
      releaseCapabilitiesKnown: true,
      releaseCapabilities: { PUBLIC_PIX_ONLINE: false },
    },
    {
      releaseCapabilitiesKnown: false,
      releaseCapabilities: { PUBLIC_PIX_ONLINE: true },
    },
    {
      releaseCapabilitiesKnown: false,
      releaseCapabilities: { PUBLIC_PIX_ONLINE: false },
    },
  ]) {
    assert.equal(canOfferPixOnline(state), false);
  }
});

test("409 do stop-ship e 503 do provider usam a indisponibilidade conhecida", () => {
  assert.equal(isPixOnlineUnavailableError({ status: 503 }), true);
  assert.equal(
    isPixOnlineUnavailableError({
      status: 409,
      message: "Pix online indisponivel neste momento",
    }),
    true,
  );
  assert.equal(
    isPixOnlineUnavailableError({
      status: 409,
      payload: { message: "Pix online indisponivel neste momento" },
    }),
    true,
  );
  assert.equal(
    isPixOnlineUnavailableError({
      status: 409,
      message: "Ja existe uma cobranca Pix ativa para este saldo.",
    }),
    false,
  );
});

test("as duas superficies autenticadas aplicam a mesma politica", async () => {
  const [button, panel] = await Promise.all([
    read("../components/billing/PixChargeButton.tsx"),
    read("../components/table-action/PaymentPanel.tsx"),
  ]);

  for (const source of [button, panel]) {
    assert.match(source, /canOfferPixOnline/);
    assert.match(source, /isPixOnlineUnavailableError/);
    assert.match(source, /const pixOnlineEnabled = canOfferPixOnline\(/);
  }
  assert.doesNotMatch(button, /if \(!pixOnlineEnabled\) return null;/);
  assert.match(button, /\{pixOnlineEnabled && \(\s*<button/);
  assert.match(button, /\{charge && \(\s*<PixChargeDialog/);
  assert.match(
    panel,
    /\{pixOnlineEnabled &&\s*method === "PIX_EXTERNAL" &&\s*!pixPending && \(/,
  );
});
