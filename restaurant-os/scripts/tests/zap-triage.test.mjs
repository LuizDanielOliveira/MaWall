import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import {
  GoPromotionZapRiskError,
  parseZapTriage,
  zapAlertReference,
  zapTriageProblems,
} from "../lib/go-promotion-zap-risk.mjs";

const run = promisify(execFile);
const GATE = new URL("../check-zap-triage.mjs", import.meta.url).pathname;
const RULES = new URL("../../../.zap/rules.tsv", import.meta.url).pathname;
const TARGET = "https://restaurant-os.up.railway.app";
const SCANNED_AT = "2026-09-02T06:56:15.882267020Z";

const linha = (ref, note, action = "WARN") => `${ref}\t${action}\t${note}`;
const TRIAGEM_VALIDA = linha(
  "10055-4",
  "decisao=aceito; dono=engenharia-plataforma; ate=2026-12-15; ref=10055-4",
);

const alerta = (overrides = {}) => ({
  alert: "CSP: Wildcard Directive",
  alertRef: "10055-4",
  count: "4",
  pluginid: "10055",
  riskcode: "2",
  riskdesc: "Medium (High)",
  ...overrides,
});

const relatorio = (alerts) => ({
  "@programName": "ZAP",
  created: SCANNED_AT,
  site: [{ "@name": TARGET, alerts }],
});

test("a triagem versionada cobre todos os alertas do baseline de 02/09/2026", () => {
  const triage = parseZapTriage(readFileSync(RULES, "utf8"));
  // Os quatro Medium do run 33600973930 precisam estar nomeados um a um: e o
  // achado do plano ("os alertas M4 continuam sem nome").
  for (const ref of ["10055-13", "10055-4", "10055-5", "10055-6"]) {
    assert.ok(triage.has(ref), `Medium ${ref} sem linha de triagem`);
    assert.match(triage.get(ref).deadline, /^\d{4}-\d{2}-\d{2}$/u);
    assert.ok(triage.get(ref).owner.length > 0);
  }
  assert.equal(triage.get("10055-13").decision, "corrigido-na-origem");
});

test("Medium sem linha de triagem reprova, e com linha valida passa", () => {
  const triage = parseZapTriage(TRIAGEM_VALIDA);
  assert.deepEqual(
    zapTriageProblems({
      alerts: [alerta()],
      scannedAt: SCANNED_AT,
      triage,
    }),
    [],
  );
  assert.deepEqual(
    zapTriageProblems({
      alerts: [alerta({ alertRef: "10055-6" })],
      scannedAt: SCANNED_AT,
      triage,
    }),
    ["ZAP_MEDIUM_SEM_TRIAGEM:10055-6"],
  );
});

test("High reprova mesmo triado, e prazo vencido reprova o Medium", () => {
  const triage = parseZapTriage(
    [
      TRIAGEM_VALIDA,
      linha(
        "40012",
        "decisao=aceito; dono=engenharia-plataforma; ate=2027-01-01; ref=40012",
      ),
      linha(
        "10055-6",
        "decisao=aceito; dono=engenharia-plataforma; ate=2026-08-31; ref=10055-6",
      ),
    ].join("\n"),
  );
  assert.deepEqual(
    zapTriageProblems({
      alerts: [
        alerta({ alertRef: "40012", riskcode: "3", riskdesc: "High (Medium)" }),
        alerta({ alertRef: "10055-6" }),
      ],
      scannedAt: SCANNED_AT,
      triage,
    }),
    ["ZAP_SEVERIDADE_BLOQUEANTE:40012", "ZAP_TRIAGEM_VENCIDA:10055-6"],
  );
  // O prazo vale ate o FIM do dia escrito: quem entregou em 02/09 nao pode ser
  // reprovado por um `ate=2026-09-02`.
  const noPrazo = parseZapTriage(
    linha(
      "10055-4",
      "decisao=aceito; dono=engenharia-plataforma; ate=2026-09-02; ref=10055-4",
    ),
  );
  assert.deepEqual(
    zapTriageProblems({
      alerts: [alerta()],
      scannedAt: SCANNED_AT,
      triage: noPrazo,
    }),
    [],
  );
});

test("Low e Informational nao exigem triagem, mas nunca escondem Medium", () => {
  const triage = parseZapTriage(TRIAGEM_VALIDA);
  assert.deepEqual(
    zapTriageProblems({
      alerts: [
        alerta({ alertRef: "10096", riskcode: "1", riskdesc: "Low (Low)" }),
        alerta({
          alertRef: "10109",
          riskcode: "0",
          riskdesc: "Informational (Medium)",
        }),
      ],
      scannedAt: SCANNED_AT,
      triage,
    }),
    [],
  );
});

test("a tabela de triagem falha fechada em toda forma invalida", () => {
  const invalidas = [
    ["", "ZAP_TRIAGE_EMPTY"],
    ["10055-4 WARN decisao=aceito", "ZAP_TRIAGE_COLUMNS_INVALID"],
    [
      linha("10055-4", "decisao=aceito", "IGNORE"),
      "ZAP_TRIAGE_ACTION_HIDES_EVIDENCE",
    ],
    [linha("10055-4", "decisao=aceito", "TALVEZ"), "ZAP_TRIAGE_ACTION_INVALID"],
    [linha("nao-e-id", "decisao=aceito"), "ZAP_TRIAGE_REF_INVALID"],
    [
      [
        linha("10055-4", "decisao=aceito; dono=x; ate=2027-01-01; ref=10055-4"),
        linha("10055-4", "decisao=aceito; dono=x; ate=2027-01-01; ref=10055-4"),
      ].join("\n"),
      "ZAP_TRIAGE_REF_DUPLICATED",
    ],
    [
      linha("10055-4", "decisao=aceito; dono=x; ate=2027-01-01"),
      "ZAP_TRIAGE_FIELD_MISSING",
    ],
    [
      linha("10055-4", "decisao=talvez; dono=x; ate=2027-01-01; ref=10055-4"),
      "ZAP_TRIAGE_DECISION_INVALID",
    ],
    [
      linha("10055-4", "decisao=aceito; dono=x; ate=01/01/2027; ref=10055-4"),
      "ZAP_TRIAGE_DEADLINE_INVALID",
    ],
    [
      linha("10055-4", "decisao; dono=x; ate=2027-01-01; ref=10055-4"),
      "ZAP_TRIAGE_FIELD_INVALID",
    ],
  ];
  for (const [text, code] of invalidas) {
    assert.throws(
      () => parseZapTriage(text),
      (error) =>
        error instanceof GoPromotionZapRiskError && error.code === code,
      `"${text}" deveria falhar com ${code}`,
    );
  }
  assert.throws(
    () => zapAlertReference({ pluginid: 10055 }),
    (error) => error.code === "ZAP_ALERT_REFERENCE_INVALID",
  );
});

test("a catraca de linha de comando reprova o relatorio que a triagem nao cobre", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "zap-triage-"));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const rules = join(directory, "rules.tsv");
  const report = join(directory, "report_json.json");
  await writeFile(rules, `${TRIAGEM_VALIDA}\n`, "utf8");

  await writeFile(report, JSON.stringify(relatorio([alerta()])), "utf8");
  const aprovado = await run("node", [
    GATE,
    `--report=${report}`,
    `--rules=${rules}`,
  ]);
  assert.match(aprovado.stdout, /\[zap-triage\] OK/u);

  await writeFile(
    report,
    JSON.stringify(relatorio([alerta(), alerta({ alertRef: "10055-6" })])),
    "utf8",
  );
  await assert.rejects(
    run("node", [GATE, `--report=${report}`, `--rules=${rules}`]),
    (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /ZAP_MEDIUM_SEM_TRIAGEM:10055-6/u);
      return true;
    },
  );

  // Alvo divergente nao pode virar "zero alertas": a evidencia precisa ser da
  // origem canonica.
  await writeFile(
    report,
    JSON.stringify({
      created: SCANNED_AT,
      site: [{ "@name": "https://exemplo.invalido", alerts: [] }],
    }),
    "utf8",
  );
  await assert.rejects(
    run("node", [GATE, `--report=${report}`, `--rules=${rules}`]),
    (error) => {
      assert.match(error.stderr, /ALVO_DIVERGENTE/u);
      return true;
    },
  );

  // Relatorio ausente reprova; nunca passa por omissao.
  await assert.rejects(
    run("node", [
      GATE,
      `--report=${join(directory, "nao-existe.json")}`,
      `--rules=${rules}`,
    ]),
    (error) => {
      assert.match(error.stderr, /RELATORIO_ILEGIVEL/u);
      return true;
    },
  );
});
