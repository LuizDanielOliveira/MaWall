import assert from "node:assert/strict";
import { test } from "node:test";
import { compareCopy, comparePercent, localWeekday, paceCompare } from "./owner-compare-model.js";
import { readFileSync } from "node:fs";

const localeText = (lang) =>
  readFileSync(new URL(`../i18n/locales/parts/${lang}.owner.ts`, import.meta.url), "utf8");

const SP = "America/Sao_Paulo";
// 20/11/2026 e sexta. O dia comparado (13/11) comeca a meia-noite de Sao Paulo = 03:00 UTC.
const SEXTA_PASSADA = "2026-11-13T03:00:00.000Z";

function pace(over = {}) {
  return {
    period: "today",
    timeZone: SP,
    current: { totalCents: 110_00 },
    previous: { totalCents: 500_00, totalUntilSameTimeCents: 100_00, buckets: [{ start: SEXTA_PASSADA }] },
    ...over,
  };
}

test("o dia da semana sai do fuso da FILIAL: 03:00 UTC de sabado ainda e sexta em Sao Paulo", () => {
  assert.ok(localWeekday("2026-11-14T02:59:00.000Z", SP) === 5);
  assert.ok(localWeekday("2026-11-14T03:00:00.000Z", SP) === 6);
  assert.ok(localWeekday("2026-11-14T02:59:00.000Z", "UTC") === 6);
  assert.ok(localWeekday("isto nao e data", SP) === null);
  assert.ok(localWeekday(null, SP) === null);
  assert.ok(localWeekday(SEXTA_PASSADA, "Fuso/Inexistente") === null);
});

test("a variacao e inteira e nao existe sem base (anterior zero nao vira infinito)", () => {
  assert.ok(comparePercent(110_00, 100_00) === 10);
  assert.ok(comparePercent(88_40, 100_00) === -12);
  assert.ok(comparePercent(100_49, 100_00) === 0);
  assert.ok(comparePercent(50_00, 0) === null);
  assert.ok(comparePercent(Number.NaN, 100) === null);
});

test("hoje compara com o anterior ATE A MESMA HORA, nao com o dia inteiro (senao as 20h daria sempre abaixo)", () => {
  const c = paceCompare(pace());
  assert.ok(c.kind === "up" && c.percent === 10);
  assert.ok(c.key === "owner.compare.upNow");
  assert.ok(c.refKey === "owner.compare.of.fri");
});

test("abaixo devolve o percentual positivo: o sentido mora na palavra, nao num sinal de menos", () => {
  const c = paceCompare(pace({ current: { totalCents: 75_00 } }), { withTime: false });
  assert.ok(c.kind === "down" && c.percent === 25 && c.key === "owner.compare.down");
});

test("diferenca que arredonda para zero e 'igual', nunca '0% acima'", () => {
  const c = paceCompare(pace({ current: { totalCents: 100_30 } }));
  assert.ok(c.kind === "equal" && c.percent === 0 && c.key === "owner.compare.equalNow");
});

test("anterior sem venda nao inventa percentual: diz que nao houve venda la (familia 'in')", () => {
  const c = paceCompare(
    pace({ previous: { totalCents: 0, totalUntilSameTimeCents: 0, buckets: [{ start: SEXTA_PASSADA }] } }),
  );
  assert.ok(c.kind === "fresh" && c.percent === null);
  assert.ok(c.key === "owner.compare.freshNow" && c.refKey === "owner.compare.in.fri");
});

test("sem venda dos dois lados nao ha frase", () => {
  const c = paceCompare(
    pace({ current: { totalCents: 0 }, previous: { totalCents: 0, totalUntilSameTimeCents: 0, buckets: [] } }),
  );
  assert.ok(c.kind === "none" && c.key === null && c.refKey === null);
  assert.ok(paceCompare(null).kind === "none");
});

test("7 e 30 dias falam dos N dias anteriores, com a contagem certa", () => {
  const sete = paceCompare(pace({ period: "7d" }));
  assert.ok(sete.refKey === "owner.compare.of.days" && sete.refParams.count === 7);
  const trinta = compareCopy({ period: "30d", currentCents: 10, previousCents: 0 });
  assert.ok(trinta.refKey === "owner.compare.in.days" && trinta.refParams.count === 30);
});

test("hoje sem o dia de referencia legivel cai em 'semana passada', nunca num dia errado", () => {
  const c = paceCompare(pace({ previous: { totalCents: 1, totalUntilSameTimeCents: 100_00, buckets: [] } }));
  assert.ok(c.refKey === "owner.compare.of.lastWeek");
});

test("toda chave que o modelo pode devolver existe nos dois idiomas (chave faltando aparece crua na tela)", () => {
  const days = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  for (const lang of ["pt-BR", "en-US"]) {
    const text = localeText(lang);
    const begin = text.indexOf("    compare: {");
    assert.ok(begin > 0, `${lang}: ramo owner.compare`);
    const branch = text.slice(begin, text.indexOf("\n    },\n", begin));
    for (const kind of ["up", "down", "equal", "fresh"]) {
      for (const key of [kind, `${kind}Now`]) {
        assert.ok(new RegExp(`^      ${key}: "[^"]+{{ref}}[^"]*",$`, "m").test(branch), `${lang}: ${key} com {{ref}}`);
      }
    }
    for (const family of ["of", "in"]) {
      const at = branch.indexOf(`      ${family}: {`);
      assert.ok(at > 0, `${lang}: familia ${family}`);
      const block = branch.slice(at, branch.indexOf("\n      },", at));
      for (const key of [...days, "lastWeek"]) {
        assert.ok(new RegExp(`^        ${key}: "[^"]+",$`, "m").test(block), `${lang}: ${family}.${key}`);
      }
      assert.ok(/^        days: "[^"]*{{count}}[^"]*",$/m.test(block), `${lang}: ${family}.days com {{count}}`);
    }
  }
});

test("as sete chaves de dia seguem a ordem do Date (0 = domingo): trocar a ordem trocaria o dia na frase", () => {
  // 15/11/2026 e domingo; 21/11/2026 e sabado (meio-dia em Sao Paulo = 15:00 UTC).
  const expected = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  for (let offset = 0; offset < 7; offset += 1) {
    const start = new Date(Date.UTC(2026, 10, 15 + offset, 15)).toISOString();
    const c = compareCopy({ period: "today", currentCents: 2, previousCents: 1, referenceStart: start, timeZone: SP });
    assert.ok(c.refKey === `owner.compare.of.${expected[offset]}`, `${start} -> ${c.refKey}`);
  }
});
