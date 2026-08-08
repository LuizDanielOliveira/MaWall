#!/usr/bin/env node
/**
 * Gate: os documentos de verdade do programa nao podem mentir sobre si mesmos.
 *
 * POR QUE EXISTE. Ate 07/08/2026 o control plane do programa (registry de 101
 * capabilities, gates, blockers, ledger encadeado) morava SO fora do repo, num
 * diretorio WSL. Quem tinha apenas o repositorio nao conseguia responder "qual
 * e o SHA candidato", "quais P0 estao abertos" nem "qual e o proximo gate" —
 * e, pior, o snapshot externo `current-state.yml` respondia ERRADO: listava os
 * P0 como OPEN enquanto o ledger da mesma pasta ja tinha 7 eventos ACCEPTED.
 * `docs/program/` traz essa verdade para dentro do repo; este gate impede que
 * ela envelheca em silencio do mesmo jeito.
 *
 * AS DUAS AFIRMACOES.
 *
 * 1. ANCORAGEM. `docs/program/current-state.md` declara `baseline_sha`. O gate
 *    exige que esse SHA (a) tenha 40 hex, (b) EXISTA no historico do git e
 *    (c) seja ancestral do HEAD atual, no maximo MAX_DRIFT commits atras.
 *
 * 2. AUTO-CONSISTENCIA. `docs/program/README.md` declara `p0_total` e `p0_open`
 *    num bloco legivel por maquina, e mais abaixo desenha a tabela dos P0. O
 *    gate conta as linhas da tabela e exige que os numeros declarados batam com
 *    a tabela que o proprio documento mostra. Um resumo que contradiz a propria
 *    tabela e exatamente o defeito que derrubou o snapshot externo.
 *
 * POR QUE NAO COMPARO COM O HEAD EXATO. Um gate que exigisse
 * `baseline_sha == HEAD` reprovaria TODO commit que nao reescrevesse o
 * documento — inclusive um que so corrige um typo de CSS. Alarme que sempre
 * toca e igual a nao ter alarme, e o custo previsivel seria alguem apagar o
 * step. Entao o documento declara o SHA do ultimo REBASELINE deliberado, nao o
 * HEAD volatil, e o gate mede DISTANCIA: ate MAX_DRIFT commits o documento e
 * considerado ancorado; alem disso ele foi abandonado, e ai reprova.
 *
 * MAX_DRIFT = 50. Escolha calibrada pelo ritmo real do repo (os 50 commits
 * anteriores a 07/08/2026 cobrem cerca de duas semanas): curto o bastante para
 * que um documento abandonado apareca dentro do mesmo ciclo de trabalho, longo
 * o bastante para nao transformar rebaseline em ritual de todo push.
 *
 * CLONE RASO. `actions/checkout` traz profundidade 1 por padrao, e nesse estado
 * NENHUM commit antigo existe localmente — `git cat-file` responderia "nao
 * existe" para um SHA perfeitamente valido. Por isso o workflow pede
 * `fetch-depth: 100` (o dobro de MAX_DRIFT, com folga) e, quando o repositorio
 * ainda assim estiver raso, a mensagem de erro diz que a causa pode ser a
 * janela do clone — em vez de acusar falsamente o documento.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const CURRENT_STATE = "docs/program/current-state.md";
const README = "docs/program/README.md";

/** Commits de distancia tolerados entre o baseline declarado e o HEAD. */
const MAX_DRIFT = 50;

const failures = [];

function git(args) {
  return execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function gitOk(args) {
  try {
    git(args);
    return true;
  } catch {
    return false;
  }
}

function read(relative) {
  try {
    return readFileSync(resolve(ROOT, relative), "utf8");
  } catch {
    failures.push(
      `${relative}: arquivo ausente. A verdade do programa (G-1) exige que ele exista no repositorio, nao so no control plane externo.`,
    );
    return null;
  }
}

/**
 * Le uma chave do bloco de metadados do documento.
 *
 * O bloco e uma cerca ```yaml no topo do arquivo — visivel para quem le e
 * legivel para o gate, de proposito: um metadado escondido em comentario HTML
 * diverge do texto renderizado sem que ninguem perceba.
 */
function metadata(content, key) {
  const fence = content.match(/```yaml\n([\s\S]*?)```/u);
  if (!fence) return null;
  const line = fence[1]
    .split("\n")
    .find((candidate) => candidate.trim().startsWith(`${key}:`));
  if (!line) return null;
  return line
    .slice(line.indexOf(":") + 1)
    .trim()
    .replace(/^["']|["']$/gu, "");
}

// ─────────────────────────────────────── 1. ancoragem do current-state ──

const currentState = read(CURRENT_STATE);

if (currentState) {
  const declared = metadata(currentState, "baseline_sha");

  if (!declared) {
    failures.push(
      `${CURRENT_STATE}: nenhum \`baseline_sha\` no bloco yaml do topo. Sem ancora, o documento nao pode ser auditado — declare o SHA do ultimo rebaseline.`,
    );
  } else if (!/^[0-9a-f]{40}$/u.test(declared)) {
    failures.push(
      `${CURRENT_STATE}: \`baseline_sha\` = "${declared}" nao e um SHA de 40 hex. Use a saida completa de \`git rev-parse HEAD\`, nao a forma curta.`,
    );
  } else if (!gitOk(["cat-file", "-e", `${declared}^{commit}`])) {
    const shallow = (() => {
      try {
        return git(["rev-parse", "--is-shallow-repository"]) === "true";
      } catch {
        return false;
      }
    })();
    failures.push(
      shallow
        ? `${CURRENT_STATE}: o commit ${declared} nao esta neste clone RASO. Ou o SHA e invalido, ou o documento esta mais atras que a janela do checkout — as duas causas pedem rebaseline. Aumente \`fetch-depth\` para confirmar qual e.`
        : `${CURRENT_STATE}: o commit ${declared} nao existe no historico deste repositorio. Um SHA inventado e pior que nenhum: ele parece prova.`,
    );
  } else if (!gitOk(["merge-base", "--is-ancestor", declared, "HEAD"])) {
    failures.push(
      `${CURRENT_STATE}: o commit ${declared} existe, mas nao e ancestral do HEAD. O documento foi gerado em outra linha de trabalho e nao descreve este candidato.`,
    );
  } else {
    const drift = Number(git(["rev-list", "--count", `${declared}..HEAD`]));
    if (drift > MAX_DRIFT) {
      failures.push(
        `${CURRENT_STATE}: baseline ${declared.slice(0, 8)} esta ${drift} commits atras do HEAD (teto ${MAX_DRIFT}). O documento foi abandonado; regenere-o com \`git rev-parse HEAD\` e releia o ledger antes de reescrever a tabela.`,
      );
    } else {
      console.log(
        `[program-truth] ancora OK — baseline ${declared.slice(0, 8)}, ${drift} commit(s) atras do HEAD (teto ${MAX_DRIFT}).`,
      );
    }
  }
}

// ──────────────────────────────── 2. auto-consistencia do README (P0) ──

const readme = read(README);

if (readme) {
  const declaredTotal = Number(metadata(readme, "p0_total"));
  const declaredOpen = Number(metadata(readme, "p0_open"));

  // O padrao e montado a partir de string, e nao escrito como literal, porque
  // a sequencia `--` seguida de `>` dentro do fonte faz o parser do semgrep
  // ler o resto da linha como comentario HTML legado do JavaScript: o arquivo
  // vira "PartialParsing" e, com `--strict`, reprova o job de seguranca
  // inteiro (custou um ciclo em 08/08/2026). `new RegExp` sobre string
  // constante nao e avaliacao dinamica de codigo — nao ha `eval` nem
  // `Function` aqui.
  const MARK_OPEN = "<!-- p0-table:start --" + ">";
  const MARK_CLOSE = "<!-- p0-table:end --" + ">";
  const table = readme.match(
    new RegExp(`${MARK_OPEN}([\\s\\S]*?)${MARK_CLOSE}`, "u"),
  );

  if (!table) {
    failures.push(
      `${README}: marcadores \`<!-- p0-table:start -->\` / \`<!-- p0-table:end -->\` ausentes. Sem eles o gate nao consegue contar a tabela e o resumo vira palavra dada.`,
    );
  } else {
    // Linhas de dado da tabela markdown: comecam com "|", nao sao o cabecalho
    // e nao sao o separador de alinhamento.
    const rows = table[1]
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("|") && !/^\|[\s:|-]+\|$/u.test(line))
      .slice(1);

    const cellsOf = (row) =>
      row
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim());

    const counted = rows.length;
    // Coluna 2 = estado no ledger. Aberto e tudo que nao chegou a ACCEPTED:
    // CI_PROVEN sem aceitacao continua sendo trabalho em aberto para o gate.
    const open = rows.filter((row) => {
      const state = (cellsOf(row)[1] ?? "").replace(/[`*]/gu, "").trim();
      return state !== "ACCEPTED";
    }).length;

    if (!Number.isInteger(declaredTotal) || !Number.isInteger(declaredOpen)) {
      failures.push(
        `${README}: \`p0_total\` e \`p0_open\` precisam estar no bloco yaml do topo como inteiros. A tabela mostra ${counted} P0, ${open} deles em aberto.`,
      );
    } else {
      if (declaredTotal !== counted) {
        failures.push(
          `${README}: declara \`p0_total: ${declaredTotal}\`, mas a propria tabela tem ${counted} linha(s). Um resumo que contradiz a tabela abaixo dele e o defeito que este gate existe para pegar.`,
        );
      }
      if (declaredOpen !== open) {
        failures.push(
          `${README}: declara \`p0_open: ${declaredOpen}\`, mas ${open} linha(s) da tabela nao estao em ACCEPTED. Corrija o numero OU a tabela — nunca deixe os dois divergirem.`,
        );
      }
      if (declaredTotal === counted && declaredOpen === open) {
        console.log(
          `[program-truth] auto-consistencia OK — ${counted} P0 tabelados, ${open} em aberto, e o resumo diz o mesmo.`,
        );
      }
    }
  }
}

// ───────────────────────────────────────────────────────────── veredito ──

if (failures.length > 0) {
  console.error("[program-truth] REPROVADO:");
  for (const failure of failures) console.error(`  - ${failure}`);
  console.error("");
  console.error(
    'Regenere os documentos: veja "Como regenerar" em docs/program/current-state.md.',
  );
  process.exit(1);
}

console.log(
  "[program-truth] OK — docs/program/ esta ancorado no historico e nao contradiz a si mesmo.",
);
