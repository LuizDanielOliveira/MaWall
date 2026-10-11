import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * Auditoria de testes (item 12, fase 2, continuacao): o gatilho do cartao do
 * KDS (botao com nome que seleciona uma vez so) e o botao de imprimir que fica
 * ocupado e focavel enquanto carrega viraram
 * `interactive-card-triggers.behavior`, com os componentes reais montados.
 * Ficam aqui o anel de foco das folhas e os cartoes das reservas: as frases
 * dos gatilhos das reservas sao texto cru no componente (o portao de i18n as
 * conta) e prova-las montadas pede a central de reservas inteira.
 */
const reservationsSource = readFileSync(
  new URL("../components/reservations/ReservationsCenter.tsx", import.meta.url),
  "utf8",
);
const globalStyles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const customerStyles = readFileSync(
  new URL("../customers.css", import.meta.url),
  "utf8",
);

test("production ticket trigger keeps a visible focus ring", () => {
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
