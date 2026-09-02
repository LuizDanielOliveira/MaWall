const RISK_BY_CODE = Object.freeze({
  0: "Informational",
  1: "Low",
  2: "Medium",
  3: "High",
  4: "Critical",
});

const RISK_DESCRIPTION =
  /^(Informational|Low|Medium|High|Critical)(?: \((False Positive|Low|Medium|High|Confirmed)\))?$/u;

export class GoPromotionZapRiskError extends Error {
  constructor(code) {
    super(code);
    this.name = "GoPromotionZapRiskError";
    this.code = code;
  }
}

export function summarizeZapAlertRisks(alerts) {
  if (!Array.isArray(alerts)) fail("ZAP_ALERTS_ARRAY_REQUIRED");
  const counts = {
    critical: 0,
    high: 0,
    informational: 0,
    low: 0,
    medium: 0,
  };
  for (const alert of alerts) {
    const severity = zapAlertSeverity(alert);
    counts[severity.toLowerCase()] += 1;
  }
  return Object.freeze({ ...counts, total: alerts.length });
}

export function zapAlertSeverity(alert) {
  if (
    alert === null ||
    typeof alert !== "object" ||
    Array.isArray(alert) ||
    typeof alert.riskcode !== "string" ||
    typeof alert.riskdesc !== "string"
  ) {
    fail("ZAP_ALERT_RISK_INVALID");
  }
  const expected = RISK_BY_CODE[alert.riskcode];
  const description = RISK_DESCRIPTION.exec(alert.riskdesc);
  if (expected === undefined || description?.[1] !== expected) {
    fail("ZAP_ALERT_RISK_INVALID");
  }
  return expected;
}

function fail(code) {
  throw new GoPromotionZapRiskError(code);
}

/*
 * ===========================================================================
 * TRIAGEM DO ZAP — 02/09/2026.
 * ===========================================================================
 *
 * POR QUE ISTO EXISTE. O `dast-baseline` roda contra producao com
 * `fail_action: false` (a action do ZAP sai com 2 para QUALQUER warn, inclusive
 * a regra informativa "Modern Web Application", entao o codigo de saida dela
 * nao serve de portao) e o produtor semantico so reprovava Critical/High. O
 * resultado media: o baseline de 02/09/2026 (run 33600973930) trouxe quatro
 * alertas MEDIUM de CSP e ninguem nunca os nomeou — "ZAP verde" queria dizer
 * "o ZAP terminou", nao "os achados tem dono".
 *
 * O QUE ESTA CATRACA AFIRMA:
 *   1. Critical/High reprovam SEMPRE, com ou sem triagem.
 *   2. Todo alerta Medium precisa de uma linha em `.zap/rules.tsv` com decisao,
 *      dono, prazo e referencia ao documento de triagem. Medium sem linha
 *      reprova.
 *   3. Toda linha de triagem vence. Prazo passado reprova — inclusive o da
 *      decisao "corrigido-na-origem", que e como a correcao ganha data de
 *      entrega em vez de virar promessa.
 *   4. Nenhuma linha pode usar a acao `IGNORE`. IGNORE apaga o alerta do
 *      relatorio, e um alerta apagado nao pode ser conferido contra a triagem:
 *      a evidencia deixaria de provar o que a triagem afirma.
 *
 * O relogio e o INSTANTE DA VARREDURA (`created` do relatorio), nao o da
 * maquina que confere: a pergunta e se a triagem valia quando o ZAP mediu.
 */

const TRIAGE_ACTIONS = Object.freeze(new Set(["WARN", "FAIL"]));
const TRIAGE_DECISIONS = Object.freeze(
  new Set(["corrigido-na-origem", "aceito", "falso-positivo"]),
);
const TRIAGE_REQUIRED_KEYS = Object.freeze(["decisao", "dono", "ate", "ref"]);
const TRIAGE_DEADLINE = /^\d{4}-\d{2}-\d{2}$/u;
const TRIAGE_REF = /^[0-9]{4,7}(?:-[0-9]{1,3})?$/u;

/**
 * Le `.zap/rules.tsv` no formato que o `zap-baseline.py` exige — exatamente
 * tres colunas separadas por TAB (`id`, `acao`, `observacao`), linhas vazias e
 * `#` ignorados. A terceira coluna carrega a triagem como `chave=valor`
 * separados por `;`.
 *
 * @param {string} text
 * @returns {Map<string, { action: string, decision: string, owner: string, deadline: string, document: string }>}
 */
export function parseZapTriage(text) {
  if (typeof text !== "string") fail("ZAP_TRIAGE_TEXT_REQUIRED");
  const entries = new Map();
  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/\r$/u, "");
    if (line.trim() === "" || line.startsWith("#")) continue;
    const columns = line.split("\t");
    if (columns.length !== 3) fail("ZAP_TRIAGE_COLUMNS_INVALID");
    const [ref, action, note] = columns;
    if (!TRIAGE_REF.test(ref)) fail("ZAP_TRIAGE_REF_INVALID");
    if (entries.has(ref)) fail("ZAP_TRIAGE_REF_DUPLICATED");
    // IGNORE apaga o alerta do relatorio: a triagem passaria a afirmar algo
    // que a evidencia nao contem mais.
    if (action === "IGNORE") fail("ZAP_TRIAGE_ACTION_HIDES_EVIDENCE");
    if (!TRIAGE_ACTIONS.has(action)) fail("ZAP_TRIAGE_ACTION_INVALID");
    const fields = new Map();
    for (const pair of note.split(";")) {
      const trimmed = pair.trim();
      if (trimmed === "") continue;
      const separator = trimmed.indexOf("=");
      if (separator < 1) fail("ZAP_TRIAGE_FIELD_INVALID");
      const key = trimmed.slice(0, separator).trim();
      const value = trimmed.slice(separator + 1).trim();
      if (value === "" || fields.has(key)) fail("ZAP_TRIAGE_FIELD_INVALID");
      fields.set(key, value);
    }
    for (const key of TRIAGE_REQUIRED_KEYS) {
      if (!fields.has(key)) fail("ZAP_TRIAGE_FIELD_MISSING");
    }
    const decision = fields.get("decisao");
    const deadline = fields.get("ate");
    if (!TRIAGE_DECISIONS.has(decision)) fail("ZAP_TRIAGE_DECISION_INVALID");
    if (
      !TRIAGE_DEADLINE.test(deadline) ||
      Number.isNaN(Date.parse(`${deadline}T00:00:00Z`))
    ) {
      fail("ZAP_TRIAGE_DEADLINE_INVALID");
    }
    entries.set(ref, {
      action,
      decision,
      deadline,
      document: fields.get("ref"),
      owner: fields.get("dono"),
    });
  }
  if (entries.size === 0) fail("ZAP_TRIAGE_EMPTY");
  return entries;
}

/**
 * A referencia estavel de um alerta: `alertRef` quando existe (ele distingue os
 * quatro Medium de CSP, que compartilham o pluginid 10055), `pluginid` caso
 * contrario.
 *
 * @param {unknown} alert
 * @returns {string}
 */
export function zapAlertReference(alert) {
  const reference =
    typeof alert?.alertRef === "string" && alert.alertRef !== ""
      ? alert.alertRef
      : alert?.pluginid;
  if (typeof reference !== "string" || !TRIAGE_REF.test(reference)) {
    fail("ZAP_ALERT_REFERENCE_INVALID");
  }
  return reference;
}

/**
 * Os problemas que reprovam o job, em ordem estavel. Lista vazia = passou.
 *
 * @param {{ alerts: unknown[], triage: Map<string, { decision: string, deadline: string }>, scannedAt: string }} input
 * @returns {string[]}
 */
export function zapTriageProblems({ alerts, triage, scannedAt }) {
  if (!Array.isArray(alerts)) fail("ZAP_ALERTS_ARRAY_REQUIRED");
  if (!(triage instanceof Map)) fail("ZAP_TRIAGE_MAP_REQUIRED");
  const scanTime = Date.parse(scannedAt);
  if (!Number.isFinite(scanTime)) fail("ZAP_TRIAGE_SCAN_TIME_INVALID");
  const problems = [];
  for (const alert of alerts) {
    const severity = zapAlertSeverity(alert);
    const reference = zapAlertReference(alert);
    if (severity === "Critical" || severity === "High") {
      problems.push(`ZAP_SEVERIDADE_BLOQUEANTE:${reference}`);
      continue;
    }
    if (severity !== "Medium") continue;
    const entry = triage.get(reference);
    if (entry === undefined) {
      problems.push(`ZAP_MEDIUM_SEM_TRIAGEM:${reference}`);
      continue;
    }
    // Fim do dia do prazo: quem escreveu `ate=2026-10-15` contava com o dia
    // inteiro, e vencer as 00:00 seria roubar 24 horas de quem cumpriu.
    if (Date.parse(`${entry.deadline}T23:59:59Z`) < scanTime) {
      problems.push(`ZAP_TRIAGEM_VENCIDA:${reference}`);
    }
  }
  return problems;
}
