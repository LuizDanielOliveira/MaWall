import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * OS LUGARES DA ALI NO MAPA (16/10/2026).
 *
 * "Quem sao meus concorrentes?" respondia so com texto, e as vezes com nada.
 * A resposta agora traz `places` (nome conferido na pagina que a ALI leu) e a
 * tela mostra o mapa do Google com cada lugar, o link da fonte e o perfil.
 * Este contrato prende a fiacao: o tipo, o desenho na resposta e no historico,
 * o iframe isolado e a CSP que libera so o Google Maps.
 */

const src = (file) =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );

test("a resposta e o historico levam os lugares ate o cartao do mapa", () => {
  const chat = src("components/brain/BrainChat.tsx");
  assert.match(chat, /import \{ SinapsePlaces \} from "\.\/SinapsePlaces";/);
  assert.match(chat, /places: reply\.places \?\? \[\]/);
  assert.match(chat, /places: message\.places \?\? \[\]/);
  assert.match(chat, /<SinapsePlaces places=\{turn\.places \?\? \[\]\}/);
  const api = src("lib/api.ts");
  assert.match(api, /export type ChatPlace = \{/);
  assert.match(api, /places\?: ChatPlace\[\];/);
});

test("o mapa e um iframe isolado do Google Maps e todo link abre fora sem opener", () => {
  const places = src("components/brain/SinapsePlaces.tsx");
  assert.match(places, /https:\/\/maps\.google\.com\/maps\?/);
  assert.match(places, /output: "embed"/);
  assert.match(places, /sandbox="allow-scripts allow-same-origin allow-popups/);
  assert.match(places, /loading="lazy"/);
  const anchors = places.match(/<a\b[\s\S]*?>/g) ?? [];
  assert.ok(anchors.length >= 3);
  for (const anchor of anchors) {
    assert.match(anchor, /target="_blank"/);
    assert.match(anchor, /rel="noopener noreferrer"/);
  }
  // Link de fonte so com http(s): nada de javascript: vindo do servidor.
  assert.match(places, /\/\^https\?:\\\/\\\/\/i\.test\(place\.url\)/);
});

test("a CSP libera iframe so do Google Maps", () => {
  const config = src("../vite.config.ts");
  const frame = config.match(/"frame-src ([^"]+)"/);
  assert.ok(frame, "frame-src ausente");
  assert.deepEqual(frame[1].split(/\s+/).sort(), [
    "https://maps.google.com",
    "https://www.google.com",
  ]);
});

test("os textos do cartao existem nas duas linguas", () => {
  for (const locale of ["pt-BR", "en-US"]) {
    const strings = src(`i18n/locales/parts/${locale}.brain.ts`);
    for (const key of [
      "title",
      "count_one",
      "count_other",
      "listAria",
      "mapTitle",
      "showOnMap",
      "openMaps",
      "source",
      "profile",
    ]) {
      assert.match(
        strings.slice(strings.indexOf("places: {")),
        new RegExp(`\\b${key}: "`),
        `${locale} sem places.${key}`,
      );
    }
    assert.match(strings, /review: "/);
  }
});
