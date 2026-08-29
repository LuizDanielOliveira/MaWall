import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const [salonSource, apiSource, controllerSource, serviceSource] =
  await Promise.all([
    readFile(
      new URL("../components/floor-map/SalonView.tsx", import.meta.url),
      "utf8",
    ),
    readFile(new URL("./api.ts", import.meta.url), "utf8"),
    readFile(
      new URL(
        "../../../../services/api/src/table-sessions/table-sessions.controller.ts",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../../../../services/api/src/table-sessions/table-sessions.service.ts",
        import.meta.url,
      ),
      "utf8",
    ),
  ]);

test("the floor map operates waitlist and reservations instead of only displaying them", () => {
  assert.match(salonSource, /api\.callWaitlist/);
  assert.match(salonSource, /api\.seatWaitlist/);
  assert.match(salonSource, /api\.seatReservation/);
  assert.match(salonSource, /can\("waitlist\.manage"\)/);
  assert.match(salonSource, /can\("reservation\.manage"\)/);
});

test("reservation badges never bypass the reservation permission gate", () => {
  const reservationQuery = salonSource.match(
    /const reservationsQuery = useQuery\(\{[\s\S]*?\n  \}\);/,
  )?.[0];

  assert.ok(reservationQuery);
  assert.match(
    salonSource,
    /const canManageReservations = can\("reservation\.manage"\);[\s\S]*const reservationsSourceEnabled =\s*Boolean\(token\) && canManageReservations && mapDataVisible;/,
  );
  assert.match(
    reservationQuery,
    /enabled: reservationsSourceEnabled/,
  );
  assert.doesNotMatch(reservationQuery, /showReservationBadges/);
});

test("transfer and merge are explicit permissioned commands in UI and API", () => {
  assert.match(salonSource, /can\("table\.session\.transfer"\)/);
  assert.match(salonSource, /can\("table\.session\.merge"\)/);
  assert.match(apiSource, /mergeTableSession\(/);
  assert.match(
    controllerSource,
    /@RequirePermissions\('table\.session\.merge'\)/,
  );
  assert.match(controllerSource, /@Patch\(':id\/merge'\)/);
});

test("merge serializes competing writes and refuses partially monetized sessions", () => {
  assert.match(
    serviceSource,
    /isolationLevel: Prisma\.TransactionIsolationLevel\.Serializable/,
  );
  assert.match(serviceSource, /lockRestaurantTableForUpdate/);
  assert.match(serviceSource, /lockBillForUpdate/);
  assert.match(serviceSource, /payments\.length > 0/);
  assert.match(serviceSource, /splits\.length > 0/);
  assert.match(serviceSource, /paymentCharges\.length > 0/);
});
