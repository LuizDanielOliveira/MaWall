// Migracao unica: extrai dos tres markdown atuais os fatos mantidos a mao e
// escreve docs/program/program-truth.source.json. Roda uma vez; depois o
// projetor passa a ser a unica origem dos markdown.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = process.argv[2];
const read = (rel) => readFileSync(resolve(ROOT, rel), "utf8");
const currentState = read("docs/program/current-state.md");
const readme = read("docs/program/README.md");
const blockers = read("docs/program/blockers.md");

const FULL = {
  c1ccaabd: "c1ccaabdf34f2f075c13184504be3d8167e9e71f",
  e12e55cd: "e12e55cd223da301ed6a852fcf5fc33373bbc71d",
  "2864e6a8": "2864e6a8d1e93f0aad27672c94d3366317cbda55",
  "7bbdf62f": "7bbdf62fc47e5c38bc43394156aa43cd3db73a98",
  fb55cc9a: "fb55cc9ab4adc74f527affcf575df8205302a2ba",
};
const full = (short) => {
  const s = short.replace(/`/gu, "");
  if (!FULL[s]) throw new Error(`sha curto desconhecido: ${s}`);
  return FULL[s];
};

function block(content, name) {
  const open = `<!-- ${name}:start -->`;
  const close = `<!-- ${name}:end -->`;
  const a = content.indexOf(open);
  const b = content.indexOf(close, a);
  return content.slice(a + open.length, b);
}
function rows(table) {
  return table
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|") && !/^\|[\s:|-]+\|$/u.test(l))
    .slice(1)
    .map((row) =>
      row
        .split("|")
        .slice(1, -1)
        .map((c) => c.trim()),
    );
}

// ── stale-table ──
const legacyCapabilities = rows(block(currentState, "stale-table")).map(
  ([id, proof, sha]) => ({
    id: id.replace(/`/gu, ""),
    legacyProof: proof,
    sha: full(sha),
  }),
);

// ── p0-table ──
const p0Rows = rows(block(readme, "p0-table")).map(
  ([id, state, gate, exec, ledger, next]) => {
    let lastLedgerEvent = null;
    if (ledger !== "—") {
      const m = ledger.match(/^([A-Z_]+) · `([0-9a-f]{8})` · Δ\d+$/u);
      if (!m) throw new Error(`ledger inesperado: ${ledger}`);
      lastLedgerEvent = { event: m[1], sha: full(m[2]) };
    }
    return {
      id: id.replace(/`/gu, ""),
      candidateState: state,
      gate,
      historicalExecution: exec,
      lastLedgerEvent,
      nextStep: next,
    };
  },
);

// ── blockers ──
const groups = [];
const sections = blockers.split(/^## /mu).slice(1);
for (const section of sections) {
  const [heading, ...rest] = section.split("\n");
  const gm = heading.match(/^([A-F]) — (.+)$/u);
  if (!gm) continue;
  const group = { letter: gm[1], title: gm[2], blockers: [] };
  const body = rest.join("\n");
  const blocks = body.split(/^### /mu).slice(1);
  for (const raw of blocks) {
    const [title, ...lines] = raw.split("\n");
    const tm = title.match(/^`(BLK-[A-Z0-9-]+)` · (.+)$/u);
    if (!tm) throw new Error(`titulo inesperado: ${title}`);
    const entry = { id: tm[1], title: tm[2], bullets: [] };
    // Junta linhas de continuacao (indentadas) ao bullet anterior.
    const bullets = [];
    for (const line of lines) {
      if (line.startsWith("- ")) bullets.push(line.slice(2));
      else if (line.startsWith("  ") && bullets.length > 0)
        bullets[bullets.length - 1] += ` ${line.trim()}`;
      else if (line.trim() === "" || line.trim() === "---") continue;
      else throw new Error(`linha inesperada em ${tm[1]}: ${line}`);
    }
    for (const bullet of bullets) {
      const bm = bullet.match(/^\*\*([^*]+)\*\* ?(.*)$/su);
      if (!bm) throw new Error(`bullet inesperado em ${tm[1]}: ${bullet}`);
      // Rotulo termina em ":" (forma comum) ou em "." (paragrafo destacado).
      const label = bm[1].endsWith(":") ? bm[1].slice(0, -1) : bm[1];
      const text = bm[2].trim();
      if (label === "Resolução") {
        const rm = text.match(/^`([A-Z_]+)` — (.+)$/u);
        if (!rm) throw new Error(`resolucao inesperada: ${text}`);
        entry.resolution = rm[1];
        entry.resolutionNote = rm[2];
      } else {
        entry.bullets.push([label, text]);
      }
    }
    group.blockers.push(entry);
  }
  groups.push(group);
}

const source = {
  schema: "program-truth-source/1",
  candidate: { branch: "main" },
  decisions: {
    mergeGate: "BLOCKED_CI_EXACT_SHA",
    mergeSummary: "até CI integral verde no HEAD desta projeção",
    mergeReason:
      "O run exact-main `33523702806` falhou e Chromium foi pulado. Falta CI integral verde no HEAD final desta projeção e receipt JIT específico para esse SHA.",
    publicGate: "NO_GO",
    promotionEligible: false,
    publicMissing: [
      "frota Railway same-SHA, schema e fingerprint",
      "migrations, três backups, restore no schema atual, rollback e RTO",
      "watchdog com destino humano e `TENANT_GUARD_MODE=enforce`",
      "reconcile, refund e DLQ em ambiente real",
      "Pix/KYC, cartão/3DS/PCI, Sinapse e iFood real",
      "CodeQL ou controle equivalente e ZAP contra o deploy candidato",
    ],
    publicNotes: [
      "Pix e cartão permanecem obrigatórios e ativos no manifesto. O `NO_GO` exige fechar suas provas reais; não autoriza desligá-los para facilitar promoção.",
    ],
  },
  gates: {
    current: { id: "G-1", name: "Program Truth" },
    next: { id: "G0", name: "Money, Data and Authority" },
  },
  controlPlane: {
    version: "UNVERIFIED",
    generation: "UNAVAILABLE_NOT_VERSIONED",
    liveLedgerEvents: "UNVERIFIED",
    liveEvidenceRecords: "UNVERIFIED",
    legacyClaimed: {
      ledgerEvents: 626,
      ledgerItems: 51,
      registryCapabilities: 119,
      blockersTotal: 25,
      blockersOpen: 18,
    },
    v3Snapshot: {
      sha: FULL.c1ccaabd,
      manifestEntries: 105,
      filesObserved: 1422,
    },
    notes: [
      "Os números da projeção de 01/09/2026 anterior a esta série (4 eventos vivos e 3 provas) não são repetidos como fatos: vinham de uma geração v4 que nunca foi versionada.",
    ],
  },
  evidence: [
    {
      label: "CI exact-main",
      result: "`failure`",
      sha: FULL["7bbdf62f"],
      evidence:
        "[run 33523702806](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702806)",
      summary:
        "[run 33523702806](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702806) falhou; Chromium foi `skipped`",
    },
    {
      label: "Chromium exact-main",
      result: "`skipped`; nenhum shard ou artifact same-SHA",
      sha: FULL["7bbdf62f"],
      evidence:
        "jobs de build, shards e agregação foram pulados no run `33523702806`",
      summary: null,
    },
    {
      label: "Segurança exact-main",
      result: "somente `Portable Semgrep SAST` comprovado",
      sha: FULL["7bbdf62f"],
      evidence:
        "[run 33523702811](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702811)",
      summary:
        "[run 33523702811](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702811): somente Portable Semgrep comprovado; demais partes não comprovadas",
    },
  ],
  evidenceNotes: [
    "No run de segurança, CodeQL, SBOM, ZAP e as demais lanes separadas ficaram `skipped`; o `success` do workflow não as transforma em provas.",
  ],
  legacyCapabilities,
  governance: {
    ruleset: {
      name: "main-required-gates",
      url: "https://github.com/LuizDanielOliveira/MaWall/rules/21083236",
    },
    requiredChecks: ["Static checks and test suites", "Portable Semgrep SAST"],
    notes: [
      "O marcador privado no corpo do PR executa também o CI completo, incluindo Chromium, auditoria, secret scan e SBOM.",
    ],
  },
  p0: p0Rows,
  blockers: {
    source: "legacy imported-state + conservative Git reanchor",
    snapshotSha: FULL["2864e6a8"],
    rereadDate: "29/08/2026",
    evaluatorSha: FULL.fb55cc9a,
    preamble: [
      "As descrições de evaluator e `RESOLVED_PROVEN` abaixo registram a releitura histórica de 29/08/2026. Nesta reancoragem elas são contexto, não prova same-SHA do candidato. O lançamento continua `NO_GO` até cada parede relevante ganhar evidência atual.",
      "**O que mudou desde 21/08.** A projeção anterior dizia “todos os 25 têm `resolution_state: OPEN`”. Isso deixou de ser verdade: na releitura de 29/08/2026 a fonte declara **18 `OPEN` e 7 `RESOLVED_PROVEN`**, e o evaluator executado contra `fb55cc9a` confirma os mesmos 18 em `program_complete.active_blocker_ids` e devolve `trusted_cleared: true` para os 7 restantes. Sete paredes caíram de verdade entre 21 e 25/08; copiar o número velho teria escondido isso.",
      "Nenhum blocker fecha apenas com código. O scheduler bloqueia somente dependentes e preserva `independent_work`; portanto, uma parede externa não autoriza promover a capability, mas também não proíbe trabalho local default-off que não produza efeito externo. Simetricamente, uma parede derrubada **não** promove a capability que ela travava: as capabilities com prova legada continuam `UNPROVEN` neste candidato porque a prova é de outro SHA (ver `current-state.md` §3).",
    ],
    groups,
  },
};

writeFileSync(
  resolve(ROOT, "docs/program/program-truth.source.json"),
  `${JSON.stringify(source, null, 2)}\n`,
);
console.log(
  `legacyCapabilities=${legacyCapabilities.length} p0=${p0Rows.length} groups=${groups.length} blockers=${groups.reduce((n, g) => n + g.blockers.length, 0)}`,
);
