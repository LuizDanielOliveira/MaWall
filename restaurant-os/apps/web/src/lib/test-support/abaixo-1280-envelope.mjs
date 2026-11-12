import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/*
 * ABAIXO DE 1280 px O MODAL E A PRODUCAO (decisao de 11/11, 22:44): o
 * envelope roda, num filho `node --test --test-concurrency=1` com
 * `NOVO_PEDIDO_LARGURA=1024`, uma lista EXPLICITA de suites de modo largo da
 * main 7848e4af, com a expectativa da main, dentro do `pnpm --filter web test`
 * (a bateria final). Tres envelopes (`novo-pedido-abaixo-1280-suites-{1,2,3}`)
 * dividem as 27 suites para a bateria (concorrencia 2) paralelizar.
 *
 * O filho tem teto de tempo e de memoria proprios: `spawnSync` bloqueia o
 * processo, entao o `timeout` do `node:test` nao dispararia com o filho preso.
 */

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, "../../..");

/** O filho preso e morto aqui (e o estouro vira falha com a saida dele). */
export const CHILD_TIMEOUT_MS = 600_000;

export function runAt1024(suites, minTests) {
  // NODE_OPTIONS no ambiente: os subprocessos de cada arquivo herdam o teto
  // de heap (o `execArgv` do runner nao e garantido neles).
  const env = { ...process.env, NOVO_PEDIDO_LARGURA: "1024", NODE_OPTIONS: "--max-old-space-size=1024" };
  // Sem isto o filho acha que e sub-teste deste processo e o relatorio quebra.
  delete env.NODE_TEST_CONTEXT;
  const files = suites.map((name) => `./src/lib/novo-pedido-${name}.test.mjs`);
  const run = spawnSync(process.execPath, ["--max-old-space-size=1024", "--test", "--test-concurrency=1", "--test-reporter=tap", ...files], {
    cwd: web,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: CHILD_TIMEOUT_MS,
    killSignal: "SIGKILL",
  });
  const out = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  const count = (label) => Number(out.match(new RegExp(`^# ${label} (\\d+)$`, "m"))?.[1] ?? NaN);
  const tests = count("tests");
  const failing = out
    .split("\n")
    .filter((line) => /^\s*not ok /.test(line))
    .slice(0, 20)
    .join("\n");
  assert.ok(!run.error && run.signal === null, `o filho a 1024 px nao terminou (${run.error?.code ?? run.signal}; teto ${CHILD_TIMEOUT_MS} ms):\n${out.slice(-4000)}`);
  assert.equal(run.status, 0, `a 1024 px alguma suite da main falhou (${count("fail")} de ${tests}):\n${failing}`);
  assert.ok(tests >= minTests, `a 1024 px rodaram ${tests} testes; o piso e ${minTests} (uma suite sumiu ou esvaziou)`);
  return tests;
}
