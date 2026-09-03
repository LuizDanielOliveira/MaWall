#!/usr/bin/env node
/**
 * CATRACA DE TRIAGEM DO ZAP — 02/09/2026.
 *
 * POR QUE ELA EXISTE. O job `dast-baseline` de `.github/workflows/security.yml`
 * roda o baseline passivo contra producao com `fail_action: false`, e isso e
 * proposital: a action do ZAP sai com 2 para QUALQUER warn — inclusive a regra
 * informativa "Modern Web Application" — entao o codigo de saida dela nunca
 * pode ser o portao. O produtor semantico
 * (`create-go-workflow-artifact-manifest.mjs`) ja reprovava Critical/High. O
 * que ninguem media era o MEIO: o baseline de 02/09/2026 (run 33600973930,
 * SHA ccfe0f7a) trouxe C0/H0/M4/L2/I6, e os quatro Medium nunca foram nomeados.
 * "ZAP verde" queria dizer "o ZAP terminou".
 *
 * O QUE ELA AFIRMA, fail-closed:
 *   - Critical/High reprovam SEMPRE, com ou sem triagem;
 *   - todo Medium precisa de uma linha em `.zap/rules.tsv` com decisao, dono,
 *     prazo e secao do documento de triagem;
 *   - prazo vencido reprova, inclusive o de `corrigido-na-origem` — e assim
 *     que a correcao ganha data de entrega em vez de virar promessa;
 *   - o alvo do relatorio precisa ser o alvo canonico;
 *   - relatorio ilegivel, sem `site`, sem `created` ou com alerta sem
 *     referencia reprova; nada aqui pode "passar por omissao";
 *   - relatorio SEM ALERTA NENHUM reprova (`ALERTAS_MINIMOS`): varredura que
 *     nao mediu nada nao e evidencia de nada;
 *   - `ref=` precisa apontar para uma secao que existe no documento de
 *     triagem, e `ate=` nao pode passar do horizonte de um ano.
 *
 * Linha de triagem ORFA (o alerta sumiu do relatorio) sai como AVISO e nao
 * reprova: o gatilho dela e a boa noticia, e punir o conserto e como se perde
 * um portao.
 *
 * O relogio e o INSTANTE DA VARREDURA (`created` do relatorio), nao o da
 * maquina que confere: a pergunta e se a triagem valia quando o ZAP mediu.
 *
 * USO:
 *   node ./scripts/check-zap-triage.mjs --report=<report_json.json> [--rules=<.zap/rules.tsv>]
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

import {
  parseZapTriage,
  summarizeZapAlertRisks,
  zapTriageDocumentProblems,
  zapTriageOrphanNotices,
  zapTriageProblems,
} from "./lib/go-promotion-zap-risk.mjs";

const TARGET = "https://restaurant-os.up.railway.app";

/**
 * PISO DE MEDICAO — 03/09/2026.
 *
 * O `dast-baseline` roda com `fail_action: false`, entao o codigo de saida da
 * action nunca reprova nada; quem decide e esta catraca. Ate hoje ela aceitava
 * `alerts: []` como "OK — C0/H0/M0/L0/I0": alvo fora do ar, DNS errado, proxy
 * recusando, container do ZAP morrendo antes de emitir um pedido — tudo isso
 * saia VERDE, com a mesma cara de um site impecavel. E a distincao que a
 * evidencia nao consegue fazer sozinha, entao ela precisa reprovar.
 *
 * O contraste que nomeia o defeito esta ao lado, no mesmo workflow: a lane do
 * Semgrep reprova quando NAO CONSEGUIU VARRER (`exit >= 2`, SARIF vazio pelo
 * `test -s`). O DAST era a unica que confundia "nao mediu" com "nada achou".
 *
 * O piso e UM, e nao os 12 alertas do baseline de 02/09/2026 (M4/L2/I6): um
 * piso alto reprovaria a boa noticia de um alerta a menos. Um baseline passivo
 * que alcanca o alvo sempre emite ao menos a familia informativa (Modern Web
 * Application, Re-examine Cache-control, Storable and Cacheable Content); zero
 * significa que o ZAP nao chegou la.
 */
const ALERTAS_MINIMOS = 1;

const TRIAGE_DOCUMENT = "restaurant-os/docs/security/zap-triage.md";
const REPOSITORY_ROOT = resolve(
  fileURLToPath(new URL("../..", import.meta.url)),
);

function fail(code, detail) {
  process.stderr.write(
    `[zap-triage] REPROVADO ${code}${detail ? ` — ${detail}` : ""}\n`,
  );
  process.exit(1);
}

function parseArguments(argv) {
  const values = new Map();
  for (const argument of argv) {
    const matched = /^--([a-z-]+)=(.+)$/u.exec(argument);
    if (!matched) fail("ARGUMENTO_INVALIDO", argument);
    if (values.has(matched[1])) fail("ARGUMENTO_DUPLICADO", matched[1]);
    values.set(matched[1], matched[2]);
  }
  for (const key of values.keys()) {
    if (key !== "report" && key !== "rules" && key !== "documento")
      fail("ARGUMENTO_DESCONHECIDO", key);
  }
  if (!values.has("report")) fail("RELATORIO_AUSENTE");
  return {
    report: values.get("report"),
    rules: values.get("rules") ?? resolve(REPOSITORY_ROOT, ".zap/rules.tsv"),
    documento:
      values.get("documento") ?? resolve(REPOSITORY_ROOT, TRIAGE_DOCUMENT),
  };
}

function readText(path, code) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return fail(code, path);
  }
}

const options = parseArguments(process.argv.slice(2));

let triage;
try {
  triage = parseZapTriage(readText(options.rules, "TRIAGEM_ILEGIVEL"));
} catch (error) {
  fail("TRIAGEM_INVALIDA", error?.code ?? String(error));
}

let report;
try {
  report = JSON.parse(readText(options.report, "RELATORIO_ILEGIVEL"));
} catch {
  fail("RELATORIO_JSON_INVALIDO", options.report);
}

if (!Array.isArray(report?.site) || report.site.length < 1) {
  fail("RELATORIO_SEM_SITE");
}
if (typeof report?.created !== "string") fail("RELATORIO_SEM_INSTANTE");

const alerts = [];
for (const site of report.site) {
  if (
    String(site?.["@name"] ?? "").replace(/\/$/u, "") !== TARGET ||
    !Array.isArray(site?.alerts)
  ) {
    fail("ALVO_DIVERGENTE", String(site?.["@name"] ?? ""));
  }
  alerts.push(...site.alerts);
}

// Antes de qualquer contagem: a varredura mediu alguma coisa? Ver
// `ALERTAS_MINIMOS`.
if (alerts.length < ALERTAS_MINIMOS) {
  fail(
    "RELATORIO_SEM_MEDICAO",
    `${alerts.length} alertas em ${report.site.length} site(s); um baseline que alcanca ${TARGET} sempre emite ao menos a familia informativa`,
  );
}

const documento = readText(options.documento, "DOCUMENTO_ILEGIVEL");

let risks;
let problems;
let orfas;
try {
  risks = summarizeZapAlertRisks(alerts);
  problems = [
    ...zapTriageProblems({
      alerts,
      scannedAt: report.created,
      triage,
    }),
    ...zapTriageDocumentProblems({ triage, document: documento }),
  ];
  orfas = zapTriageOrphanNotices({ alerts, triage });
} catch (error) {
  fail("RELATORIO_INCONSISTENTE", error?.code ?? String(error));
}

for (const orfa of orfas) {
  process.stderr.write(
    `[zap-triage] AVISO ${orfa} — o alerta sumiu do relatorio; se foi corrigido, apague a linha de .zap/rules.tsv e a secao correspondente do documento\n`,
  );
}

const resumo = `C${risks.critical}/H${risks.high}/M${risks.medium}/L${risks.low}/I${risks.informational} em ${alerts.length} alertas, varredura de ${report.created}, ${triage.size} linhas de triagem`;

if (problems.length > 0) {
  for (const problem of problems) {
    process.stderr.write(`[zap-triage] ${problem}\n`);
  }
  fail("TRIAGEM_NAO_COBRE_O_RELATORIO", resumo);
}

process.stdout.write(`[zap-triage] OK — ${resumo}\n`);
