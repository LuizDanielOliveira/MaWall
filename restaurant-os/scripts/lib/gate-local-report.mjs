/**
 * Relatorio legivel por maquina do `gate:local` (opt-in: `--report-json=`).
 *
 * POR QUE EXISTE (09/10/2026). Sem GitHub Actions, a prova de que um commit
 * passou pelo gate deixou de ser um check-run e passou a ser uma atestacao
 * local (`scripts/gate-attest.mjs`). A atestacao precisa do resultado de CADA
 * etapa — nao do "53/53" lido de um log — e o log e texto livre: uma etapa
 * pode imprimir qualquer coisa, inclusive uma linha que imite o rotulo de
 * outra. O relatorio e escrito pelo proprio gate, a partir das mesmas
 * variaveis que decidem a saida dele.
 *
 * O QUE ELE NAO MUDA. Sem a flag, nada e escrito e o gate se comporta como
 * antes. Com a flag, o arquivo e regravado inteiro (temporario + rename) a
 * cada transicao, para que um gate interrompido deixe o ultimo estado
 * conhecido, e nunca um JSON pela metade.
 */

import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";


/** Windows readers/antivirus can hold a short rename lock. Never remove the
 * previous complete report: retry the atomic replacement with 775 ms of scheduled backoff,
 * then propagate the last filesystem error and keep both files intact. */
export function replaceGateReportSync(
  temporary,
  destination,
  {
    platform = process.platform,
    rename = renameSync,
    pause = (milliseconds) =>
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds),
  } = {},
) {
  const delays = [25, 50, 100, 200, 200, 200];
  for (let attempt = 0; ; attempt += 1) {
    try {
      rename(temporary, destination);
      return;
    } catch (error) {
      if (
        platform !== "win32" ||
        !["EPERM", "EACCES", "EBUSY"].includes(error?.code) ||
        attempt === delays.length
      ) throw error;
      pause(delays[attempt]);
    }
  }
}

export const GATE_LOCAL_REPORT_KIND = "mawall.gate-local.report";
export const GATE_LOCAL_REPORT_SCHEMA_VERSION = 1;

/** Estados de etapa. `OK` e `OK_DIVIDA_CONTIDA` sao os unicos verdes. */
export const GATE_STEP_STATUSES = Object.freeze([
  "PENDENTE",
  "EXECUTANDO",
  "OK",
  "OK_DIVIDA_CONTIDA",
  "FALHA",
  "INDETERMINADO",
  "NAO_EXECUTADA",
]);
export const GATE_STEP_GREEN_STATUSES = Object.freeze([
  "OK",
  "OK_DIVIDA_CONTIDA",
]);
export const GATE_REPORT_RESULTS = Object.freeze([
  "EXECUTANDO",
  "OK",
  "FALHA",
  "RECUSADO",
]);

/**
 * @param {string} path destino do JSON
 * @param {{
 *   modo: string,
 *   failFast: boolean,
 *   etapas: Array<{ nome: string, comando: string, args: string[], cwd?: string, exige?: string[], knownFailure?: object }>,
 *   node: string,
 *   agora?: () => Date,
 * }} input
 */
export function createGateLocalReport(
  path,
  { modo, failFast, etapas, node, agora = () => new Date() },
) {
  const absolute = resolve(path);
  const report = {
    schemaVersion: GATE_LOCAL_REPORT_SCHEMA_VERSION,
    kind: GATE_LOCAL_REPORT_KIND,
    modo,
    failFast: Boolean(failFast),
    node,
    inicio: agora().toISOString(),
    fim: null,
    resultado: "EXECUTANDO",
    variaveisAusentes: [],
    etapas: etapas.map((etapa, indice) => ({
      indice: indice + 1,
      nome: etapa.nome,
      comando: etapa.comando,
      args: [...etapa.args],
      cwd: etapa.cwd ?? null,
      exige: [...(etapa.exige ?? [])],
      ratchet: Boolean(etapa.knownFailure),
      status: "PENDENTE",
      codigo: null,
      sinal: null,
      segundos: null,
    })),
  };

  const gravar = () => {
    mkdirSync(dirname(absolute), { recursive: true });
    const temporario = `${absolute}.${process.pid}.tmp`;
    writeFileSync(temporario, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    replaceGateReportSync(temporario, absolute);
  };

  const etapa = (indice) => {
    const alvo = report.etapas[indice];
    if (!alvo)
      throw new Error(`relatorio do gate: etapa ${indice} inexistente`);
    return alvo;
  };

  gravar();

  return {
    report,
    iniciar(indice) {
      etapa(indice).status = "EXECUTANDO";
      gravar();
    },
    registrar(
      indice,
      { status, codigo = null, sinal = null, segundos = null },
    ) {
      if (!GATE_STEP_STATUSES.includes(status)) {
        throw new Error(`relatorio do gate: status desconhecido ${status}`);
      }
      Object.assign(etapa(indice), {
        status,
        codigo: codigo ?? null,
        sinal: sinal ?? null,
        segundos: segundos === null ? null : Number(segundos),
      });
      gravar();
    },
    recusar(variaveisAusentes) {
      report.resultado = "RECUSADO";
      report.variaveisAusentes = [...variaveisAusentes].sort();
      report.fim = agora().toISOString();
      gravar();
    },
    finalizar(resultado) {
      if (resultado !== "OK" && resultado !== "FALHA") {
        throw new Error(
          `relatorio do gate: resultado final invalido ${resultado}`,
        );
      }
      for (const alvo of report.etapas) {
        if (alvo.status === "PENDENTE" || alvo.status === "EXECUTANDO") {
          alvo.status = "NAO_EXECUTADA";
        }
      }
      report.resultado = resultado;
      report.fim = agora().toISOString();
      gravar();
    },
  };
}
