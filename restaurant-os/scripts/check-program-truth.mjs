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
 * AS QUATRO AFIRMACOES.
 *
 * 1. ANCORAGEM. `docs/program/current-state.md` declara `baseline_sha`. O gate
 *    exige que esse SHA (a) tenha 40 hex, (b) EXISTA no historico do git e
 *    (c) seja ancestral do HEAD atual, no maximo MAX_DRIFT commits atras.
 *
 * 2. FRESCOR. Os TRES documentos declaram `generated_at`. O gate exige que a
 *    data esteja no maximo MAX_AGE_DAYS antes da data do commit julgado.
 *
 * 3. AUTO-CONSISTENCIA. `README.md` declara `p0_total`/`p0_open` e desenha a
 *    tabela dos P0; `blockers.md` declara `blockers_total` e escreve um bloco
 *    por blocker. O gate conta o que o documento mostra e exige que bata com o
 *    resumo que ele mesmo imprime. Um resumo que contradiz a propria tabela e
 *    exatamente o defeito que derrubou o snapshot externo.
 *
 * 4. REDERIVACAO. `current-state.md` declara `derived_digest`, o hash das
 *    tabelas derivadas. O gate reprova quando o `baseline_sha` muda e o digest
 *    NAO muda — isto e, quando o documento foi reancorado sem ter sido relido.
 *
 * POR QUE NAO COMPARO COM O HEAD EXATO. Um gate que exigisse
 * `baseline_sha == HEAD` reprovaria TODO commit que nao reescrevesse o
 * documento — inclusive um que so corrige um typo de CSS. Alarme que sempre
 * toca e igual a nao ter alarme, e o custo previsivel seria alguem apagar o
 * step. Entao o documento declara o SHA do ultimo REBASELINE deliberado, nao o
 * HEAD volatil, e o gate mede DISTANCIA: ate MAX_DRIFT commits o documento e
 * considerado ancorado; alem disso ele foi abandonado, e ai reprova.
 *
 * MAX_DRIFT = 25, E O QUE ESTE TETO NAO PROTEGE. Este cabecalho ja contou a
 * historia errado uma vez, entao ela fica escrita certa: em 08/08/2026 uma
 * auditoria independente achou este diretorio declarando baseline de 9 commits
 * atras e listando como ABERTO um item ja implementado. A reacao imediata foi
 * apertar o teto de 50 para 15 — e 15 TAMBEM teria aprovado aquele documento,
 * porque 9 < 15. Deriva nunca foi a causa daquele defeito: o CONTEUDO estava
 * errado, e distancia em commits nao mede conteudo. Quem responde por aquele
 * modo de falha e a afirmacao 4, nao esta.
 *
 * O que este teto faz, entao, e menos do que parecia: ele pega o documento
 * ABANDONADO — aquele que ninguem reescreveu enquanto o repositorio andou
 * muito. Para isso o numero precisa ficar ACIMA do ritmo real, senao ele
 * reprova pushes por um motivo que nada tem a ver com a mudanca empurrada.
 * Medido em 08/08/2026 com `git log --format=%cs | Group-Object`:
 *
 *     2026-08-02 -> 21 commits        2026-08-06 -> 12 commits
 *     2026-08-03 -> 16 commits        2026-08-07 -> 15 commits
 *
 * Dois dos ultimos sete dias uteis passaram de 15. Com o teto em 15, o dia
 * seguinte a um rebaseline reprovaria a partir do 16o commit — e, como o
 * control plane NAO e alcancavel do CI, a saida praticavel para desbloquear o
 * push seria editar `baseline_sha` na mao. Um teto que empurra quem trabalha
 * para o bump manual nao endurece o gate: afrouxa, porque troca uma reprovacao
 * ruidosa por um documento reancorado sem ter sido relido.
 *
 * 25 fica acima do dia mais cheio ja medido aqui (21) e abaixo dos 30 commits
 * que hoje separam o HEAD da ultima aceitacao lavrada no ledger — a distancia
 * que `current-state.md` §2.1 cita como "ja seria reprovado". Em calendario,
 * medido com `git rev-list HEAD | sed -n '<n+1>p'`:
 *
 *     25 commits atras -> 2026-08-06   (HEAD e de 2026-08-08: dois dias)
 *     50 commits atras -> 2026-08-03   (cinco dias)
 *
 * Ou seja, o teto antigo de 50 tolerava cinco dias de silencio; o de agora
 * tolera dois, e o teto de calendario abaixo cobre o caso do repo parado.
 *
 * O QUE "REGENERAR" SIGNIFICA DESDE 02/09/2026. Uma versao anterior deste
 * cabecalho avisava que "reexecutar o passo de regeneracao" NAO era um comando
 * e nao existia em toda maquina: "Como regenerar" lia o control plane num
 * diretorio WSL do dono, inalcancavel do CI. Foi esse trabalho manual (trocar
 * o SHA, redatar, recontar cada Δ, recalcular o digest) que fechou o PR #158 e
 * derrubou o CI do #159. Hoje existe `scripts/project-program-truth.mjs`
 * (GO-TOOL-02): ele reancora no HEAD (ou em `--sha=`), redata com a data do
 * commit alvo, recalcula todo Δ com `git rev-list --count` e o digest a partir
 * das tabelas, lendo SO o git e `docs/program/program-truth.source.json`. O
 * que continua nao existindo em toda maquina e o control plane externo:
 * eventos e evidencias vivas seguem `UNVERIFIED`, e uma prova nova entra no
 * source por edicao revisavel, nunca por regeneracao. A afirmacao 4 continua
 * necessaria pelo mesmo motivo de antes: trocar o SHA a mao segue sendo a
 * edicao mais barata, e o gate tem que distinguir isso de uma reprojecao.
 *
 * FRESCOR: MAX_AGE_DAYS = 7. Deriva em commits e CEGA PARA O CALENDARIO, e ha
 * medicao para isso. Entre 15/06 e 08/08/2026, a janela de 7 dias mais magra
 * deste repo teve NOVE commits (comecando em 25/07) — menos que o teto de
 * deriva. Ou seja: existe uma semana inteira em que o documento poderia ficar
 * parado sem que a checagem de deriva reclamasse uma vez sequer. Sao dois modos
 * de falha diferentes, "o repo andou muito" e "o documento ficou parado muito
 * tempo", e o segundo so aparece no relogio.
 *
 * 7 dias e mais que o dobro da maior estiagem ja observada aqui (3 dias
 * seguidos sem commit nenhum, 29 a 31/07), entao uma semana quieta nao dispara
 * o alarme — e um documento abandonado por duas semanas dispara.
 *
 * O FRESCOR COBRE OS TRES DOCUMENTOS. Ate 08/08/2026 a catraca lia dois
 * (`current-state.md` e `README.md`) e deixava `blockers.md` de fora — que e
 * justamente a resposta a pergunta (d) do G-1, "o que depende de humano ou
 * provider", e a fonte da tabela de 20 issues do README. Um documento de fora
 * da catraca dentro de um diretorio que existe para nao envelhecer calado e
 * pior que um documento sem catraca nenhuma: ele herda a confianca dos vizinhos
 * sem pagar o preco dela.
 *
 * A DATA COMPARADA E A DO COMMIT, NAO A DE HOJE. Usar `new Date()` faria o
 * mesmo SHA passar hoje e reprovar em duas semanas, sem ninguem ter tocado em
 * nada: reexecutar um build verde para confirmar um resultado devolveria
 * vermelho. Esse e o alarme que toca sozinho — o que leva alguem a apagar o
 * step. Comparando com `git log -1 --format=%cs`, o veredito e DETERMINISTICO
 * por SHA: o mesmo commit tem sempre a mesma resposta, e a pergunta que o gate
 * faz passa a ser a certa — "o documento foi regenerado perto do commit que ele
 * descreve?".
 *
 * Data no FUTURO tambem reprova, com uma folga de um dia para fuso: um
 * documento datado depois do commit que ele descreve e erro de digitacao ou
 * afirmacao sem lastro, e as duas merecem barulho.
 *
 * REDERIVACAO (afirmacao 4), E O BURACO QUE ELA FECHA. As afirmacoes 1 a 3 so
 * sabem perguntar se o `baseline_sha` existe, e ancestral e e recente. Nada
 * disso distingue "reli o ledger e reescrevi o documento" de "troquei duas
 * linhas do bloco yaml". Como a segunda e a unica possivel sem o control plane,
 * ela e a que acontece sob pressa — e o gate ficava verde do mesmo jeito.
 *
 * `derived_digest` fecha isso sem depender do control plane. Ele e o sha256
 * (16 hex) do conteudo das duas tabelas DERIVADAS do diretorio: a de provas
 * vencidas (`stale-table`, em `current-state.md`) e a dos P0 (`p0-table`, no
 * README). As duas carregam uma coluna Δ que e, por definicao,
 * `git rev-list --count <sha_da_prova>..HEAD`. Dai a propriedade que torna a
 * checagem possivel: reancorar significa que o HEAD ANDOU, e se o HEAD andou
 * entao TODO Δ mudou. Uma rederivacao de verdade sempre muda o digest.
 *
 * Entao o gate compara o documento com a versao committada mais recente que
 * DIFERE dele e reprova quando `baseline_sha` mudou e `derived_digest` ficou
 * igual. E recomputa o digest a partir das tabelas, para que o campo nao possa
 * ser inventado independentemente do conteudo que ele resume.
 *
 * O QUE ESTA CHECAGEM NAO PEGA, dito aqui antes que alguem descubra sozinho e
 * conclua que o gate promete mais do que entrega: quem editar os Δ a mao com
 * numeros plausiveis passa. Nenhum gate deste repositorio consegue distinguir
 * uma tabela relida de uma tabela bem chutada — isso e trabalho de revisao
 * humana. O que deixa de existir e o bump silencioso e barato, que era o
 * caminho de menor esforco justamente nos dias em que ninguem tem tempo.
 *
 * CLONE RASO. `actions/checkout` traz profundidade 1 por padrao, e nesse estado
 * NENHUM commit antigo existe localmente — `git cat-file` responderia "nao
 * existe" para um SHA perfeitamente valido. Por isso o workflow pede
 * `fetch-depth: 100` — folga larga sobre MAX_DRIFT de proposito, para que um
 * documento atrasado receba o veredito VERDADEIRO ("esta 40 commits atras") em
 * vez de "este commit nao existe". Quando o repositorio ainda assim estiver
 * raso, a mensagem de erro diz que a causa pode ser a janela do clone — em vez
 * de acusar falsamente o documento. A comparacao de rederivacao precisa de uma
 * versao anterior do arquivo; quando ela nao esta no clone, a afirmacao 4 se
 * declara INDISPONIVEL em vez de reprovar por falta de historico.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { programTruthMetadata } from "./lib/program-truth-markdown.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const CURRENT_STATE = "docs/program/current-state.md";
const README = "docs/program/README.md";
const BLOCKERS = "docs/program/blockers.md";

/** Commits de distancia tolerados entre o baseline declarado e o HEAD. */
const MAX_DRIFT = 25;

/** Dias tolerados entre `generated_at` e a data do commit julgado. */
const MAX_AGE_DAYS = 7;

/** Folga de fuso para `generated_at` adiante da data do commit. */
const MAX_FUTURE_DAYS = 1;

/** Commits inspecionados para achar a versao anterior de um documento. */
const HISTORY_DEPTH = 40;

const MS_PER_DAY = 86_400_000;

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
 * Meia-noite UTC de uma data `YYYY-MM-DD`, ou `null` se o formato nao bater.
 *
 * `Date.parse` de "2026-08-08" ja e UTC, mas aceitaria tambem "2026-8-8" e
 * "August 8, 2026" — formas que ninguem consegue comparar de olho numa tabela.
 * A regex existe para que o documento so aceite a MESMA forma que
 * `git log -1 --format=%cs` imprime.
 */
function utcMidnight(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isNaN(time) ? null : time;
}

// Os marcadores sao montados a partir de string, e nao escritos como literal,
// porque a sequencia `--` seguida de `>` dentro do fonte faz o parser do
// semgrep ler o resto da linha como comentario HTML legado do JavaScript: o
// arquivo vira "PartialParsing" e, com `--strict`, reprova o job de seguranca
// inteiro (custou um ciclo em 08/08/2026).
const OPEN_MARK = (name) => `<!-- ${name}:start --` + ">";
const CLOSE_MARK = (name) => `<!-- ${name}:end --` + ">";

/** Conteudo entre os marcadores `name:start` / `name:end`, ou `null`. */
function markedBlock(content, name) {
  const open = OPEN_MARK(name);
  const close = CLOSE_MARK(name);
  const start = content.indexOf(open);
  if (start < 0) return null;
  const end = content.indexOf(close, start + open.length);
  if (end < 0) return null;
  return content.slice(start + open.length, end);
}

/**
 * Forma canonica de um trecho de markdown: sem linhas vazias, sem espaco de
 * borda e sem CR. Assim o digest nao muda porque alguem reformatou o arquivo
 * (prettier realinha as colunas da tabela o tempo todo) nem porque o clone
 * usa CRLF — ele muda quando o CONTEUDO muda.
 */
function canonical(text) {
  return text
    .split("\n")
    .map((line) => line.trim().replace(/\s*\|\s*/gu, "|"))
    .filter((line) => line.length > 0)
    .join("\n");
}

function digestOf(parts) {
  const hash = createHash("sha256");
  for (const [label, text] of parts) hash.update(`${label}\n${text}\n`);
  return hash.digest("hex").slice(0, 16);
}

/**
 * Versao committada mais recente do arquivo cujo conteudo canonico DIFERE do
 * atual. Devolve `null` quando nao ha historico util no clone — a checagem de
 * rederivacao entao se declara indisponivel em vez de acusar o documento.
 */
function previousVersion(relative, current) {
  let commits;
  try {
    commits = git([
      "log",
      "--format=%H",
      "-n",
      String(HISTORY_DEPTH),
      "--",
      relative,
    ]);
  } catch {
    return null;
  }
  if (!commits) return null;

  const currentCanonical = canonical(current);
  for (const commit of commits.split("\n").filter(Boolean)) {
    let blob;
    try {
      blob = execFileSync("git", ["show", `${commit}:./${relative}`], {
        cwd: ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      continue; // o arquivo nao existia nesse commit
    }
    if (canonical(blob) !== currentCanonical) return { commit, content: blob };
  }
  return null;
}

// ─────────────────────────────────────── 1. ancoragem do current-state ──

const currentState = read(CURRENT_STATE);
const readme = read(README);
const blockers = read(BLOCKERS);

let declaredBaseline = null;

if (currentState) {
  declaredBaseline = programTruthMetadata(currentState, "baseline_sha");

  if (!declaredBaseline) {
    failures.push(
      `${CURRENT_STATE}: nenhum \`baseline_sha\` no bloco yaml do topo. Sem ancora, o documento nao pode ser auditado — declare o SHA do ultimo rebaseline.`,
    );
  } else if (!/^[0-9a-f]{40}$/u.test(declaredBaseline)) {
    failures.push(
      `${CURRENT_STATE}: \`baseline_sha\` = "${declaredBaseline}" nao e um SHA de 40 hex. Use a saida completa de \`git rev-parse HEAD\`, nao a forma curta.`,
    );
  } else if (!gitOk(["cat-file", "-e", `${declaredBaseline}^{commit}`])) {
    const shallow = (() => {
      try {
        return git(["rev-parse", "--is-shallow-repository"]) === "true";
      } catch {
        return false;
      }
    })();
    failures.push(
      shallow
        ? `${CURRENT_STATE}: o commit ${declaredBaseline} nao esta neste clone RASO. Ou o SHA e invalido, ou o documento esta mais atras que a janela do checkout — as duas causas pedem rebaseline. Aumente \`fetch-depth\` para confirmar qual e.`
        : `${CURRENT_STATE}: o commit ${declaredBaseline} nao existe no historico deste repositorio. Um SHA inventado e pior que nenhum: ele parece prova.`,
    );
  } else if (
    !gitOk(["merge-base", "--is-ancestor", declaredBaseline, "HEAD"])
  ) {
    failures.push(
      `${CURRENT_STATE}: o commit ${declaredBaseline} existe, mas nao e ancestral do HEAD. O documento foi gerado em outra linha de trabalho e nao descreve este candidato.`,
    );
  } else {
    const drift = Number(
      git(["rev-list", "--count", `${declaredBaseline}..HEAD`]),
    );
    if (drift > MAX_DRIFT) {
      failures.push(
        `${CURRENT_STATE}: baseline ${declaredBaseline.slice(0, 8)} esta ${drift} commits atras do HEAD (teto ${MAX_DRIFT}). O documento foi abandonado; regenere-o com \`node scripts/project-program-truth.mjs\` (reancora no HEAD e recalcula todo Δ a partir do git) — trocar so o SHA a mao reprova na checagem de rederivacao.`,
      );
    } else {
      console.log(
        `[program-truth] ancora OK — baseline ${declaredBaseline.slice(0, 8)}, ${drift} commit(s) atras do HEAD (teto ${MAX_DRIFT}).`,
      );
    }
  }
}

// ──────────────────────────────────────────── 2. frescor (generated_at) ──

// A referencia e a data do COMMIT julgado, nao `new Date()`: o veredito precisa
// ser o mesmo toda vez que este SHA for avaliado. Ver o cabecalho.
const headDate = (() => {
  try {
    return git(["log", "-1", "--format=%cs"]);
  } catch {
    return null;
  }
})();

const headTime = headDate ? utcMidnight(headDate) : null;

if (headTime === null) {
  failures.push(
    `git: nao consegui ler a data do commit HEAD (\`git log -1 --format=%cs\`). Sem ela o frescor do documento nao pode ser medido — e um gate que nao mede nada nao pode dizer OK.`,
  );
} else {
  for (const [relative, content] of [
    [CURRENT_STATE, currentState],
    [README, readme],
    [BLOCKERS, blockers],
  ]) {
    if (!content) continue;

    const declared = programTruthMetadata(content, "generated_at");
    if (!declared) {
      failures.push(
        `${relative}: nenhum \`generated_at\` no bloco yaml do topo. Sem data, um documento parado ha um mes e indistinguivel de um regenerado hoje.`,
      );
      continue;
    }

    const generated = utcMidnight(declared);
    if (generated === null) {
      failures.push(
        `${relative}: \`generated_at\` = "${declared}" nao esta em \`YYYY-MM-DD\`. Use a mesma forma que \`git log -1 --format=%cs\` imprime, para que as duas datas sejam comparaveis de olho.`,
      );
      continue;
    }

    const ageDays = Math.round((headTime - generated) / MS_PER_DAY);

    if (ageDays > MAX_AGE_DAYS) {
      failures.push(
        `${relative}: \`generated_at: ${declared}\` esta ${ageDays} dias antes da data do commit julgado (${headDate}); o teto e ${MAX_AGE_DAYS}. Deriva em commits nao ve isto: um repo devagar deixa o documento apodrecer sem passar do teto de ${MAX_DRIFT} commits. Regenere e redate.`,
      );
    } else if (ageDays < -MAX_FUTURE_DAYS) {
      failures.push(
        `${relative}: \`generated_at: ${declared}\` esta ${-ageDays} dias DEPOIS da data do commit julgado (${headDate}). Um documento datado no futuro do commit que ele descreve e erro de digitacao ou afirmacao sem lastro.`,
      );
    } else {
      console.log(
        `[program-truth] frescor OK — ${relative} gerado em ${declared}, ${ageDays} dia(s) antes do commit ${headDate} (teto ${MAX_AGE_DAYS}).`,
      );
    }
  }
}

// ──────────────────────────────── 3. auto-consistencia do README (P0) ──

if (readme) {
  const declaredTotal = Number(programTruthMetadata(readme, "p0_total"));
  const declaredOpen = Number(programTruthMetadata(readme, "p0_open"));
  const table = markedBlock(readme, "p0-table");

  if (table === null) {
    failures.push(
      `${README}: marcadores \`p0-table:start\` / \`p0-table:end\` ausentes. Sem eles o gate nao consegue contar a tabela e o resumo vira palavra dada.`,
    );
  } else {
    // Linhas de dado da tabela markdown: comecam com "|", nao sao o cabecalho
    // e nao sao o separador de alinhamento.
    const rows = table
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
    // Coluna 2 = ESTADO NO CANDIDATO, que e o que se pode afirmar sobre o HEAD.
    // Nao e a coluna do ledger, que fica ao lado e carrega o SHA da prova: um
    // `ACCEPTED` lavrado 30 commits atras nao e aceitacao DESTE candidato, e
    // imprimi-lo como fechado foi exatamente o defeito que a auditoria de
    // 08/08/2026 pegou. Fechado aqui e so o literal `ACCEPTED`; `VENCIDA`,
    // `PARCIAL`, `ABERTO`, `SEM_EVENTO` e qualquer estado futuro contam como
    // aberto por padrao — a falha segura e superestimar o trabalho restante.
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

// ────────────────────── 3b. auto-consistencia do blockers.md (paredes) ──

// `blockers.md` responde a pergunta (d) do G-1 e alimenta a tabela de 20 issues
// do README. Ate 08/08/2026 ele ficava fora da catraca inteira: sem data e sem
// contagem. O README dizia "20 blockers" sem que nada verificasse os 20.
if (blockers) {
  const declaredBlockers = Number(
    programTruthMetadata(blockers, "blockers_total"),
  );
  const written = (blockers.match(/^### `BLK-[A-Z0-9-]+`/gmu) ?? []).length;

  if (!Number.isInteger(declaredBlockers)) {
    failures.push(
      `${BLOCKERS}: \`blockers_total\` precisa estar no bloco yaml do topo como inteiro. O documento escreve ${written} blocker(s).`,
    );
  } else if (declaredBlockers !== written) {
    failures.push(
      `${BLOCKERS}: declara \`blockers_total: ${declaredBlockers}\`, mas o documento escreve ${written} blocker(s) — contados pelos cabecalhos de nivel 3 que abrem com um id BLK. Corrija o numero OU o documento: o README repete esse total em §(d) e na tabela de issues.`,
    );
  } else {
    console.log(
      `[program-truth] auto-consistencia OK — ${written} blockers escritos, e o resumo diz o mesmo.`,
    );
  }
}

// ─────────────────────────── 4. rederivacao (reancorou sem reler?) ──

// Ver o cabecalho: reancorar move o HEAD, e mover o HEAD muda TODO Δ das duas
// tabelas derivadas. Digest igual com baseline diferente significa, portanto,
// que o SHA foi trocado sem que o ledger fosse relido.
if (currentState && readme) {
  const declaredDigest = programTruthMetadata(currentState, "derived_digest");
  const staleTable = markedBlock(currentState, "stale-table");
  const p0Table = markedBlock(readme, "p0-table");

  if (staleTable === null) {
    failures.push(
      `${CURRENT_STATE}: marcadores \`stale-table:start\` / \`stale-table:end\` ausentes. Sem eles o gate nao consegue calcular \`derived_digest\`, e reancorar sem reler volta a ser indetectavel.`,
    );
  } else if (p0Table !== null) {
    const computed = digestOf([
      [`${CURRENT_STATE}#stale-table`, canonical(staleTable)],
      [`${README}#p0-table`, canonical(p0Table)],
    ]);

    if (!declaredDigest) {
      failures.push(
        `${CURRENT_STATE}: nenhum \`derived_digest\` no bloco yaml do topo. Ele e o hash das duas tabelas derivadas e vale ${computed} para o conteudo atual — declare-o.`,
      );
    } else if (declaredDigest !== computed) {
      failures.push(
        `${CURRENT_STATE}: \`derived_digest: ${declaredDigest}\` nao corresponde as tabelas derivadas, que hoje somam ${computed}. Ou as tabelas mudaram e o digest ficou para tras, ou o digest foi escrito a mao. Atualize o campo para ${computed} depois de conferir que a tabela e a que voce quis publicar.`,
      );
    } else {
      const previous = previousVersion(CURRENT_STATE, currentState);
      if (!previous) {
        console.log(
          `[program-truth] rederivacao INDISPONIVEL — nao ha versao anterior de ${CURRENT_STATE} neste clone para comparar. Digest confere (${computed}).`,
        );
      } else {
        const previousBaseline = programTruthMetadata(
          previous.content,
          "baseline_sha",
        );
        const previousDigest = programTruthMetadata(
          previous.content,
          "derived_digest",
        );

        if (!previousDigest || !previousBaseline) {
          console.log(
            `[program-truth] rederivacao INDISPONIVEL — a versao anterior (${previous.commit.slice(0, 8)}) nao declara os dois campos. Vale a partir da proxima mudanca. Digest confere (${computed}).`,
          );
        } else if (
          previousBaseline !== declaredBaseline &&
          previousDigest === declaredDigest
        ) {
          failures.push(
            `${CURRENT_STATE}: o \`baseline_sha\` mudou (${previousBaseline.slice(0, 8)} -> ${(declaredBaseline ?? "").slice(0, 8)}) e as tabelas derivadas ficaram IDENTICAS (digest ${declaredDigest}). Reancorar significa que o HEAD andou, e HEAD que anda muda todo Δ de \`stale-table\` e de \`p0-table\` — logo o documento foi reapontado sem ter sido relido. Reprojete com \`node scripts/project-program-truth.mjs\` (ou \`--sha=<baseline>\`), que recalcula as tabelas a partir do git, ou devolva o \`baseline_sha\` anterior.`,
          );
        } else {
          console.log(
            `[program-truth] rederivacao OK — digest ${computed}, comparado com ${previous.commit.slice(0, 8)}.`,
          );
        }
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
    'Regenere os documentos com `node scripts/project-program-truth.mjs` (reancora no HEAD, redata com a data do commit e recalcula Δ e digest a partir do git e de docs/program/program-truth.source.json; ver "Como regenerar" em docs/program/README.md). O que ele nao faz: reler o control plane externo — eventos e evidencias vivas seguem UNVERIFIED, e uma prova nova entra no source por edicao revisavel, nunca por regeneracao.',
  );
  process.exit(1);
}

console.log(
  "[program-truth] OK — docs/program/ esta ancorado no historico, foi relido ao ser reancorado e nao contradiz a si mesmo.",
);
