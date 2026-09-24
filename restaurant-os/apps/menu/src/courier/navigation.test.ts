import assert from "node:assert/strict";
import test from "node:test";

import { navigationLinks, type NavigationPlace } from "./navigation.ts";

function urls(place: NavigationPlace): { google: URL; waze: URL } {
  const links = navigationLinks(place);
  assert.ok(links);
  assert.ok(links.waze);
  const google = new URL(links.google);
  const waze = new URL(links.waze);
  assert.equal(google.origin, "https://www.google.com");
  assert.equal(google.pathname, "/maps/dir/");
  assert.equal(waze.origin, "https://waze.com");
  assert.equal(waze.pathname, "/ul");
  assert.equal(google.hash, "");
  assert.equal(waze.hash, "");
  assert.equal(google.searchParams.get("origin"), null);
  assert.equal(waze.searchParams.get("origin"), null);
  assert.equal(google.searchParams.get("api"), "1");
  assert.equal(google.searchParams.get("travelmode"), "two-wheeler");
  assert.equal(google.searchParams.get("dir_action"), "navigate");
  assert.equal(waze.searchParams.get("navigate"), "yes");
  assert.equal(waze.searchParams.get("vehicle_type"), "motorcycle");
  return { google, waze };
}

test("coordinates take priority over address and start motorcycle navigation", () => {
  const { google, waze } = urls({
    lat: -23.5015,
    lng: -47.4526,
    address: "Rua diferente, 10",
  });
  assert.equal(google.searchParams.get("destination"), "-23.5015,-47.4526");
  assert.equal(waze.searchParams.get("ll"), "-23.5015,-47.4526");
  assert.equal(waze.searchParams.get("q"), null);
});

test("zero and coordinate limits are valid destinations", () => {
  for (const [lat, lng] of [
    [0, 0],
    [90, 180],
    [-90, -180],
  ]) {
    const { google, waze } = urls({ lat, lng });
    assert.equal(google.searchParams.get("destination"), `${lat},${lng}`);
    assert.equal(waze.searchParams.get("ll"), `${lat},${lng}`);
  }
});

test("Unicode address works in both navigators without partial coordinates", () => {
  const address = "Praça João XXIII, 10 — São Paulo, SP";
  const { google, waze } = urls({
    lat: null,
    lng: null,
    address: `  ${address}  `,
  });
  assert.equal(google.searchParams.get("destination"), address);
  assert.equal(waze.searchParams.get("q"), address);
  assert.equal(waze.searchParams.get("ll"), null);
});

test("nonfinite, out-of-range and partial coordinates fall back to address", () => {
  const invalid: NavigationPlace[] = [
    { lat: Number.NaN, lng: -47 },
    { lat: -23, lng: Number.POSITIVE_INFINITY },
    { lat: Number.NEGATIVE_INFINITY, lng: -47 },
    { lat: 90.00001, lng: 0 },
    { lat: -90.00001, lng: 0 },
    { lat: 0, lng: 180.00001 },
    { lat: 0, lng: -180.00001 },
    { lat: -23, lng: null },
    { lat: null, lng: -47 },
  ];
  for (const place of invalid) {
    assert.equal(navigationLinks(place), null);
    const { google, waze } = urls({ ...place, address: "Rua da Loja, 10" });
    assert.equal(google.searchParams.get("destination"), "Rua da Loja, 10");
    assert.equal(waze.searchParams.get("q"), "Rua da Loja, 10");
    assert.equal(waze.searchParams.get("ll"), null);
  }
});

test("missing or blank destination does not offer a misleading navigation link", () => {
  for (const address of [undefined, null, "", " \n\t "]) {
    assert.equal(navigationLinks({ lat: null, lng: null, address }), null);
  }
});

test("untrusted address cannot inject parameters, URL hosts or markup", () => {
  const address =
    'https://evil.invalid/?origin=evil&token=secret#<img src=x onerror="x"> São José';
  const { google, waze } = urls({ lat: null, lng: null, address });
  assert.equal(google.searchParams.get("destination"), address);
  assert.equal(waze.searchParams.get("q"), address);
  assert.equal(google.searchParams.get("token"), null);
  assert.equal(waze.searchParams.get("token"), null);
  assert.deepEqual(
    [...google.searchParams.keys()],
    ["api", "destination", "travelmode", "dir_action"],
  );
  assert.deepEqual(
    [...waze.searchParams.keys()],
    ["q", "navigate", "vehicle_type"],
  );
  assert.ok(!google.href.includes("<"));
  assert.ok(!waze.href.includes("<"));
});

test("only destination fields are read, without copying a portal credential", () => {
  const place = {
    lat: -23,
    lng: -47,
    token: "private-courier-token",
    href: "https://pedir.example/pedir/e/private-courier-token",
  };
  const links = navigationLinks(place);
  assert.ok(links);
  assert.ok(!JSON.stringify(links).includes("private-courier-token"));
});
