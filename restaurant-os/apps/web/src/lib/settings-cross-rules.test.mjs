import assert from "node:assert/strict";
import { readFileSync } from "../../../../scripts/lib/read-contract-source.mjs";
import test from "node:test";
import {
  SETTINGS_CROSS_RULES,
  changedSettingKeys,
  numberFieldProblem,
  settingKeysChangedElsewhere,
  settingsRuleViolations,
} from "./settings-cross-rules.js";

/**
 * As cinco recusas de `settings.service.ts#validateSettings`, do lado da
 * tela. Se o servidor ganhar uma sexta regra, este arquivo e o proximo lugar
 * a mudar — e o contrato abaixo le a lista do servidor para reprovar quando
 * as duas divergirem.
 */
const ok = {
  lateOrderThresholdMinutes: 10,
  criticalOrderThresholdMinutes: 20,
  reservationArrivalToleranceMinutes: 15,
  reservationNoShowAfterMinutes: 30,
  allowNegativeStock: false,
  blockSaleWithoutStock: true,
  printKitchenTickets: true,
  autoPrintKitchenOnOrderSent: true,
  printBarTickets: false,
  autoPrintBarOnOrderSent: false,
};

test("um retrato coerente nao viola regra nenhuma", () => {
  assert.deepEqual(settingsRuleViolations(ok), []);
});

test("cada uma das cinco regras e detectada sozinha, com os campos que a compoem", () => {
  const cases = [
    [{ criticalOrderThresholdMinutes: 5 }, "criticalBelowLate"],
    [{ reservationNoShowAfterMinutes: 10 }, "noShowBelowTolerance"],
    [{ allowNegativeStock: true }, "negativeStockVsBlock"],
    [{ printKitchenTickets: false }, "autoPrintKitchenWithoutPrint"],
    [{ autoPrintBarOnOrderSent: true }, "autoPrintBarWithoutPrint"],
  ];
  for (const [patch, id] of cases) {
    const violations = settingsRuleViolations({ ...ok, ...patch });
    assert.deepEqual(
      violations.map((violation) => violation.id),
      [id],
      `${id} nao detectada`,
    );
    const rule = SETTINGS_CROSS_RULES.find((entry) => entry.id === id);
    assert.deepEqual(violations[0].fields, rule.fields);
    assert.equal(violations[0].group, rule.group);
  }
});

test("igualdade nao viola: critico igual ao atraso e no-show igual a tolerancia passam", () => {
  assert.deepEqual(
    settingsRuleViolations({
      ...ok,
      criticalOrderThresholdMinutes: 10,
      reservationNoShowAfterMinutes: 15,
    }),
    [],
  );
});

test("campo numerico apagado (null) nao dispara regra cruzada: o problema dele e outro", () => {
  assert.deepEqual(
    settingsRuleViolations({ ...ok, criticalOrderThresholdMinutes: null }),
    [],
  );
  assert.equal(numberFieldProblem(null, { min: 1, max: 360 }), "empty");
});

test("numero fora do limite e reconhecido antes de sair da tela", () => {
  assert.equal(numberFieldProblem(0, { min: 1, max: 240 }), "belowMin");
  assert.equal(numberFieldProblem(241, { min: 1, max: 240 }), "aboveMax");
  assert.equal(numberFieldProblem(1, { min: 1, max: 240 }), null);
  assert.equal(numberFieldProblem(240, { min: 1, max: 240 }), null);
  assert.equal(numberFieldProblem("", { min: 0 }), "empty");
  assert.equal(numberFieldProblem(Number.NaN, { min: 0 }), "empty");
  assert.equal(numberFieldProblem(7, {}), null);
});

test("dirty compara contra o baseline, nao contra o retrato mais novo do servidor", () => {
  const baseline = { a: 1, b: "x", c: true };
  const draft = { a: 2, b: "x" };
  assert.deepEqual(changedSettingKeys(draft, baseline), ["a"]);
  // Outro gerente gravou a=2 enquanto o dono editava: o rascunho continua
  // sendo uma alteracao em relacao ao que ele viu, e a tela avisa o conflito.
  const current = { a: 2, b: "x", c: true };
  assert.deepEqual(changedSettingKeys(draft, baseline), ["a"]);
  assert.deepEqual(settingKeysChangedElsewhere(draft, baseline, current), ["a"]);
  assert.deepEqual(settingKeysChangedElsewhere(draft, baseline, baseline), []);
});

test("a lista da tela e a lista do servidor sao a mesma: cinco recusas, os mesmos pares de campos", () => {
  const service = readFileSync(
    new URL(
      "../../../../services/api/src/settings/settings.service.ts",
      import.meta.url,
    ),
    "utf8",
  ).replace(/\r\n/g, "\n");
  const start = service.indexOf("private validateSettings(");
  assert.notEqual(start, -1, "validateSettings nao encontrado no servidor");
  const body = service.slice(start, service.indexOf("\n  }\n", start));
  const throws = (body.match(/throw new BadRequestException\(/g) ?? []).length;
  assert.equal(throws, SETTINGS_CROSS_RULES.length, "o servidor tem outro numero de recusas");
  for (const rule of SETTINGS_CROSS_RULES) {
    for (const field of rule.fields) {
      assert.ok(body.includes(`current.${field}`), `servidor nao le ${field}`);
    }
  }
});
