import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const productionSource = readFileSync(
  new URL("../components/production/ProductionTicketCard.tsx", import.meta.url),
  "utf8",
);
const reservationsSource = readFileSync(
  new URL("../components/reservations/ReservationsCenter.tsx", import.meta.url),
  "utf8",
);
const printButtonSource = readFileSync(
  new URL("../components/documents/PrintButton.tsx", import.meta.url),
  "utf8",
);
const globalStyles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const customerStyles = readFileSync(
  new URL("../customers.css", import.meta.url),
  "utf8",
);

test("production ticket exposes a dedicated keyboard trigger outside nested actions", () => {
  assert.match(productionSource, /className="production-ticket-select"/);
  assert.match(
    productionSource,
    /aria-label=\{t\("kds\.ticket\.openDetails"/,
  );
  assert.match(
    productionSource,
    /className="production-ticket-select"[\s\S]+event\.stopPropagation\(\);[\s\S]+onSelect\(ticket\.id\)/,
  );
  assert.match(globalStyles, /\.production-ticket-select:focus-visible/);
});

test("reservation and waitlist cards expose named keyboard triggers", () => {
  assert.equal(
    reservationsSource.match(/className="rsv-card-select"/g)?.length,
    2,
  );
  assert.match(reservationsSource, /Abrir detalhes da reserva de/);
  assert.match(reservationsSource, /Abrir detalhes da espera de/);
  assert.ok(
    (reservationsSource.match(/event\.stopPropagation\(\)/g)?.length ?? 0) >= 2,
  );
  assert.match(customerStyles, /\.rsv-card-select:focus-visible/);
});

test("async document preview keeps its launcher focusable for restoration", () => {
  assert.match(printButtonSource, /aria-disabled=\{loading\}/);
  assert.match(printButtonSource, /aria-busy=\{loading\}/);
  assert.doesNotMatch(printButtonSource, /\sdisabled=\{loading\}/);
});
