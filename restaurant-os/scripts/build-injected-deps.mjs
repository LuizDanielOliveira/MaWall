#!/usr/bin/env node
/*
 * CONSTROI OS PACOTES INJETADOS DE UM CONSUMIDOR — MENOS DENTRO DO TURBO.
 *
 * `services/api` (`build`), `apps/web` (`prebuild`, `build`) e `apps/menu`
 * (`prebuild`) precisam dos pacotes do workspace compilados antes de compilar
 * a si mesmos, e o Railway invoca cada app SOZINHO (`pnpm --filter <app>
 * build`), fora do grafo do turbo. Por isso os scripts deles encadeiam
 * `pnpm --filter @restaurant-os/<pacote> build`.
 *
 * O MESMO encadeamento, executado DENTRO de `turbo run build`, e uma corrida:
 * o turbo ja construiu cada pacote uma vez (`dependsOn: ["^build"]`) e roda
 * `api#build` e `web#build` em paralelo; quando o `build` da API refaz o
 * `offline-sync` (cujo `prebuild` apaga o `dist/`), o `tsc -b` do web que
 * estava lendo aquele `dist/` ve `Cannot find module` ou, pior, um tipo que
 * virou `any` (`WaiterOrder.tsx(1051,36): Parameter 'line' implicitly has an
 * 'any' type` — #184, 03/09/2026, logo depois de #186 ter tirado os hooks
 * `pre*` de typecheck/lint/test). #186 fechou tres dos quatro caminhos; este
 * script fecha o que sobrou sem tirar do Railway a garantia que ele precisa.
 *
 * A regra: se `TURBO_HASH` esta no ambiente, o turbo esta executando esta
 * tarefa e JA garantiu `^build` — nao ha o que reconstruir, e reconstruir seria
 * exatamente a corrida. Fora do turbo, constroi os pacotes pedidos, em ordem,
 * um de cada vez.
 *
 *   node scripts/build-injected-deps.mjs @restaurant-os/money-core @restaurant-os/offline-sync
 *   node scripts/build-injected-deps.mjs --plan <pacotes>   # so imprime o que faria
 *
 * NOME. Os pacotes deixaram de ser declarados `injected` em 06/09/2026 (o pnpm
 * ja os deduplicava em links em toda plataforma, e o flag so servia para fazer
 * o lockfile depender do sistema operacional). O nome do script ficou: o que
 * ele garante — o `dist/` do pacote pronto antes do consumidor compilar — vale
 * para um link exatamente como valia para uma copia injetada.
 */
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function decidir({ env, pacotes: lista }) {
  if (typeof env.TURBO_HASH === "string" && env.TURBO_HASH !== "") {
    return {
      acao: "pular",
      motivo:
        "TURBO_HASH definido: o turbo executa esta tarefa e ja construiu as dependencias (^build); reconstruir aqui e a corrida de #184",
      pacotes: [],
    };
  }
  return {
    acao: "construir",
    motivo:
      "invocacao direta (Railway, portao local, dev): ninguem construiu os pacotes antes",
    pacotes: lista,
  };
}

function main(argumentos) {
  const apenasPlano = argumentos.includes("--plan");
  const pacotes = argumentos.filter((argumento) => !argumento.startsWith("--"));
  if (pacotes.length === 0) {
    process.stderr.write(
      "build-injected-deps: informe ao menos um pacote (@restaurant-os/...).\n",
    );
    return 2;
  }
  const decisao = decidir({ env: process.env, pacotes });
  process.stdout.write(
    `build-injected-deps: ${decisao.acao} (${decisao.motivo})${
      decisao.pacotes.length > 0 ? `: ${decisao.pacotes.join(", ")}` : ""
    }\n`,
  );
  if (apenasPlano || decisao.acao === "pular") return 0;

  for (const pacote of decisao.pacotes) {
    const resultado = spawnSync("pnpm", ["--filter", pacote, "build"], {
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    if (resultado.status !== 0) {
      process.stderr.write(
        `build-injected-deps: ${pacote} falhou (codigo ${resultado.status ?? resultado.signal}).\n`,
      );
      return resultado.status ?? 1;
    }
  }
  return 0;
}

// Importado por teste, o modulo so exporta `decidir`; invocado direto, roda.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exit(main(process.argv.slice(2)));
}
