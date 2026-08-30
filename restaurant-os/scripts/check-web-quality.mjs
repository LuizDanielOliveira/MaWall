#!/usr/bin/env node
/**
 * Executor agregador dos gates de qualidade do frontend.
 *
 * POR QUE ISTO EXISTE. Antes, `check:web:quality` era uma cadeia com `&&`:
 *
 *   bundle && security && a11y && design && tokens && i18n && browser && browser:dark
 *
 * O `i18n` ocupa a sexta posição. Enquanto ele falha, os DOIS gates de browser
 * — que fazem 24 verificações de acessibilidade em ~26 rotas x 9 viewports x 2
 * temas, com Chromium de verdade — nunca executam. Um gate menor posicionado
 * antes apagava o sinal do maior.
 *
 * O custo disso foi medido, não suposto: com o i18n vermelho, quatro rotas que
 * NÃO renderizam (`kitchen`, `bar`, `alerts`, `delivery`), seis falhas de
 * interação na Sinapse, uma armadilha de foco e ao menos seis violações de
 * WCAG AA estavam no branch sem ninguém ver.
 *
 * Agora todos os gates rodam, o resumo mostra o estado de cada um, e a saída é
 * não-zero se qualquer um falhar. O CI continua vermelho quando deve — mas
 * vermelho INFORMATIVO.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * GATES `soft`: RODAM, REPORTAM, AINDA NÃO REPROVAM
 *
 * Um gate que NUNCA executou não pode estrear bloqueando o merge — porque a
 * primeira execução acontece justamente no merge, e uma suposição errada
 * (dependência ausente no runner, um comando do protocolo com outro nome)
 * derruba o CI inteiro. Neste repositório isso não é abstrato: o Railway só
 * promove com check suite verde, então CI vermelho é bloqueio de deploy.
 *
 * Um gate marcado `soft` roda igual, imprime o próprio diagnóstico e aparece no
 * resumo com a marca `SOFT` — só não soma na saída não-zero. É o mesmo
 * tratamento que a sonda de SHA publicado recebe no `ci.yml`, pela mesma razão,
 * e vale até a primeira execução verde de verdade.
 *
 * COMO PROMOVER (dois caminhos, ambos de uma linha):
 *  - definitivo: apague o campo `soft` da entrada em GATES;
 *  - pontual: `WEB_QUALITY_ENFORCE=firefox` (ou `all`) num job ou rerun,
 *    para exigir o gate sem editar código.
 *
 * O que `soft` NÃO é: um lugar para estacionar gate quebrado. O contrato em
 * `apps/web/src/lib/web-quality-aggregator.test.mjs` congela a lista de gates
 * soft e exige motivo escrito em cada um, então adicionar o segundo é um ato
 * deliberado e revisável.
 *
 * ESTADO EM 09/08/2026: a lista está VAZIA — os doze gates reprovam. `journey` e
 * `firefox`, os dois que nasceram soft, foram promovidos depois de passarem no
 * runner de verdade (journey em três execuções consecutivas do CI, firefox em
 * duas — duas porque o modo de falha temido nele era ambiental, e ambiente que
 * funciona uma vez ainda pode ser sorte). A máquina do `soft` continua aqui,
 * testada, porque ela é a porta certa para o PRÓXIMO gate novo; o que acabou
 * foi o estoque, não o mecanismo.
 */

import { spawn } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const GATES = [
  { id: "bundle", script: "check-web-bundle-budget.mjs" },
  { id: "security", script: "check-web-security-baseline.mjs" },
  // Cobre os DOIS bundles publicados. Os demais gates olham so `apps/web`, e a
  // loja publica e a unica que embute credencial em tempo de build.
  { id: "secrets", script: "check-frontend-secret-exposure.mjs" },
  // Tambem cobre os DOIS bundles, e pela mesma razao: o carimbo de release e
  // o unico jeito de perguntar O QUE esta publicado. Ate 07/08/2026 os dois
  // `version.json` traziam so `{service, commit, builtAt}` — trocar
  // `VITE_API_URL` ou a CSP no painel sem rebuild nao mexia em nenhum deles.
  { id: "release-identity", script: "check-release-identity.mjs" },
  { id: "a11y", script: "check-web-accessibility-contract.mjs" },
  { id: "design", script: "check-web-design-contract.mjs" },
  { id: "tokens", script: "check-token-adoption.mjs" },
  { id: "i18n", script: "check-i18n-adoption.mjs" },
  /*
   * CONSOLE DA PLATAFORMA. Entra BLOQUEANTE, e a doutrina do `soft` no
   * cabecalho deste arquivo e o motivo — nao a excecao a ele. O medo que o
   * `soft` protege e "o gate nunca rodou e a primeira execucao e o merge":
   * este le cinco arquivos com `node:fs` e conta expressoes regulares, sem
   * navegador, sem rede e sem dependencia de runner; a leitura normaliza CRLF,
   * entao o checkout do CI produz exatamente os numeros produzidos aqui. Alem
   * de rodar verde, ele foi provado por MUTACAO: cinco defeitos injetados no
   * arquivo real, cinco vermelhos, arquivo restaurado byte a byte.
   */
  {
    id: "platform-console",
    script: "check-platform-console-quality.mjs",
  },
  {
    id: "integration-budget",
    script: "check-integration-request-budget.mjs",
  },
  { id: "browser", script: "check-web-browser-quality.mjs", slow: true },
  {
    id: "browser:dark",
    script: "check-web-browser-quality.mjs",
    args: ["--theme=dark"],
    slow: true,
  },
  // SEGUNDO MOTOR. Os dois gates acima imprimem `Chrome/150` e comparam contra
  // uma baseline que se chama, literalmente, "cross-machine Chromium baseline":
  // nenhum deles consegue ver uma quebra que so acontece em Gecko, e o shell
  // usa View Transitions, que os dois motores implementaram com anos de
  // diferenca. Este gate nao refaz a matriz (isso dobraria o passo mais caro do
  // CI para reprovar as mesmas coisas): sao 5 rotas escolhidas por SUBSISTEMA
  // em 2 larguras, provando integridade de renderizacao. Geometria e cor
  // continuam sendo autoridade do Chromium. Ver o cabecalho do script.
  // FLUXO, não telas. Os gates acima visitam rotas ISOLADAS, com fixtures
  // populadas e `fetch` dublado por inteiro: eles provam que cada tela
  // renderiza, nunca que a OPERAÇÃO acontece. Este percorre a sequência mínima
  // do salão no navegador — abrir mesa, lançar item, pedir conta, receber,
  // fechar — em pt-BR e en-US, e passa pelas telas SEM dado. Um viewport e um
  // tema por decisão de custo (a razão está no cabeçalho do script).
  // PROMOVIDO A BLOQUEANTE EM 09/08/2026. Ele nasceu `soft` porque nunca tinha
  // rodado no runner: o Chromium de lá é outro binário, em outra janela, e este
  // gate depende de geometria de ponteiro (converte cliente→janela visual a
  // cada toque). Estrear bloqueando faria a primeira execução no ambiente real
  // acontecer no merge. Já não é o caso — `PASS journey` em TRÊS execuções
  // consecutivas do CI (`9dbe043c` 12.2s, `49f6d7b6` 12.4s, `8dcc130b` 11.6s,
  // Chrome/150.0.7871.128 no runner). A condição de promoção escrita aqui era
  // "depois do primeiro PASS no CI"; ela foi cumprida com folga.
  {
    id: "journey",
    script: "check-web-journey-smoke.mjs",
    slow: true,
  },
  // PROMOVIDO A BLOQUEANTE EM 09/08/2026, um passo atrás do journey e por isso
  // com a régua igual: ele nasceu `soft` por nunca ter falado com um Gecko de
  // verdade — nem o dialeto BiDi (session.new, browsingContext.*,
  // script.addPreloadScript/evaluate) nem a presença do binário no runner. Em
  // `9dbe043c` ele ERA o único soft vermelho; depois do provisionamento
  // explícito no ci.yml passou em DUAS execuções seguidas (`49f6d7b6` 26.5s,
  // `8dcc130b` 9.5s). Duas, e não uma, porque o modo de falha que se temia aqui
  // era ambiental — e ambiente que funciona uma vez ainda pode ser sorte.
  {
    id: "firefox",
    script: "check-web-firefox-smoke.mjs",
    slow: true,
  },
];

/**
 * Gates soft que devem, nesta execucao, valer como bloqueantes.
 * `WEB_QUALITY_ENFORCE=firefox,browser` ou `WEB_QUALITY_ENFORCE=all`.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {Set<string>}
 */
export function enforcedGateIds(env = {}) {
  const raw = String(env.WEB_QUALITY_ENFORCE ?? "").trim();
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

/**
 * Separa o vermelho que REPROVA do vermelho que apenas REPORTA.
 *
 * @param {ReadonlyArray<{ id: string, soft?: string, code: number }>} results
 * @param {Set<string>} enforced
 */
export function summarizeGateResults(results, enforced = new Set()) {
  const blocking = (result) =>
    !result.soft || enforced.has("all") || enforced.has(result.id);

  const hardFailures = results.filter(
    (result) => result.code !== 0 && blocking(result),
  );
  const softFailures = results.filter(
    (result) => result.code !== 0 && !blocking(result),
  );

  /** @type {Record<string, "PASS" | "FAIL" | "SOFT">} */
  const marks = {};
  for (const result of results) {
    marks[result.id] =
      result.code === 0 ? "PASS" : blocking(result) ? "FAIL" : "SOFT";
  }

  return {
    hardFailures,
    softFailures,
    marks,
    exitCode: hardFailures.length > 0 ? 1 : 0,
  };
}

function run(gate) {
  return new Promise((resolvePromise) => {
    const startedAt = Date.now();
    const child = spawn(
      process.execPath,
      [`./scripts/${gate.script}`, ...(gate.args ?? [])],
      { stdio: "inherit", env: process.env },
    );
    child.on("error", (error) => {
      resolvePromise({
        ...gate,
        code: 1,
        durationMs: Date.now() - startedAt,
        spawnError: error.message,
      });
    });
    child.on("close", (code) => {
      resolvePromise({
        ...gate,
        code: code ?? 1,
        durationMs: Date.now() - startedAt,
      });
    });
  });
}

async function main() {
  // `--bail` restaura o comportamento antigo para depuração local: para no
  // primeiro gate vermelho e poupa os ~20 minutos dos dois gates de browser.
  const bail = process.argv.includes("--bail");
  // `--only=a,b` roda um subconjunto, útil ao iterar num gate específico.
  const onlyArgument = process.argv.find((value) =>
    value.startsWith("--only="),
  );
  const only = onlyArgument
    ? new Set(onlyArgument.slice("--only=".length).split(",").filter(Boolean))
    : null;
  const enforced = enforcedGateIds(process.env);

  const selected = only ? GATES.filter((gate) => only.has(gate.id)) : GATES;
  if (selected.length === 0) {
    console.error(
      `WEB_QUALITY_UNKNOWN_GATE_FILTER: nenhum gate casa com --only. Disponíveis: ${GATES.map((gate) => gate.id).join(", ")}`,
    );
    process.exit(1);
  }

  const results = [];
  for (const gate of selected) {
    const label = [gate.slow ? "lento" : null, gate.soft ? "soft" : null]
      .filter(Boolean)
      .join(", ");
    console.log(`\n──────── gate: ${gate.id}${label ? ` (${label})` : ""}`);
    const result = await run(gate);
    results.push(result);
    // `--bail` para no primeiro vermelho que REPROVA. Um soft vermelho não
    // interrompe a execução — ele não decide nada sobre a saída.
    const stops =
      result.code !== 0 &&
      bail &&
      (!gate.soft || enforced.has("all") || enforced.has(gate.id));
    if (stops) {
      console.log(`\n[--bail] parando no primeiro gate vermelho: ${gate.id}`);
      break;
    }
  }

  const summary = summarizeGateResults(results, enforced);
  const skipped = selected.length - results.length;

  console.log("\n════════ resumo dos gates de qualidade do frontend");
  for (const result of results) {
    const seconds = (result.durationMs / 1000).toFixed(1);
    console.log(
      `  ${summary.marks[result.id].padEnd(5)} ${result.id.padEnd(14)} ${seconds.padStart(7)}s${result.spawnError ? `  (${result.spawnError})` : ""}`,
    );
  }
  if (skipped > 0) {
    console.log(`  ----  ${skipped} gate(s) não executado(s) por --bail`);
  }

  for (const result of summary.softFailures) {
    console.log(
      `\nSOFT ${result.id}: vermelho REPORTADO, sem reprovar a execução.\n` +
        `  Motivo de ainda não bloquear: ${result.soft}\n` +
        `  Para exigi-lo agora: WEB_QUALITY_ENFORCE=${result.id} pnpm check:web:quality`,
    );
  }

  if (summary.exitCode === 0) {
    console.log(
      `\nPASS web quality: ${results.length - summary.softFailures.length} gate(s) verde(s)` +
        (summary.softFailures.length > 0
          ? `, ${summary.softFailures.length} soft vermelho(s) — ver acima.`
          : ", nenhum pulado."),
    );
    process.exit(0);
  }

  console.error(
    `\nFAIL web quality: ${summary.hardFailures.length} de ${results.length} gate(s) vermelho(s) — ${summary.hardFailures
      .map((result) => result.id)
      .join(", ")}.`,
  );
  console.error(
    "Cada gate acima imprimiu o próprio diagnóstico. Nenhum foi mascarado por outro.",
  );
  process.exit(1);
}

/**
 * O agregador só EXECUTA quando é o processo principal. Importado, ele oferece
 * apenas o roteiro (GATES) e as duas funções puras que decidem o que reprova —
 * é assim que `web-quality-aggregator.test.mjs` afirma a política sem gastar os
 * ~20 minutos da matriz de Chromium.
 */
const isEntrypoint =
  Boolean(process.argv[1]) &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  await main();
}
