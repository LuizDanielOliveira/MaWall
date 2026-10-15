import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * A CONVERSA DA SINAPSE NAO INVENTA FONTE (redesenho de 11/10/2026).
 *
 * A tela nova numera as fontes, cola o numero no texto que ele sustenta, poe
 * selo nos numeros que tem fonte, mostra os passos reais da resposta e abre a
 * pagina da fonte da internet. Cada uma dessas coisas pode mentir sem que
 * ninguem perceba olhando a tela: um numero com selo sem fonte, uma citacao
 * num paragrafo que a claim nao sustenta, um passo que volta a "rodando", um
 * link `javascript:` vindo de uma pagina da web. Este contrato executa o
 * modelo puro (`sinapse-chat-model.ts`) com respostas reais do servidor.
 *
 * Ambiente: `node --test` puro; o modelo e `.ts` com imports so de tipo,
 * transpilado com o esbuild que o Vite ja traz (mesma tecnica de
 * sinapse-honest-state.test.mjs).
 */

const requireFromApp = createRequire(import.meta.url);
const esbuild = createRequire(requireFromApp.resolve("vite/package.json"))(
  "esbuild",
);

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (specifier.startsWith("./") || specifier.startsWith("../")) {
        for (const extension of [".ts", ".tsx"]) {
          try {
            return nextResolve(`${specifier}${extension}`, context);
          } catch {
            // tenta a proxima extensao
          }
        }
      }
      throw error;
    }
  },
  load(url, context, nextLoad) {
    if (url.endsWith(".ts") || url.endsWith(".tsx")) {
      const file = fileURLToPath(url);
      const { code } = esbuild.transformSync(readFileSync(file, "utf8"), {
        loader: url.endsWith(".tsx") ? "tsx" : "ts",
        format: "esm",
        jsx: "automatic",
        sourcefile: file,
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const model = await import("../components/brain/sinapse-chat-model.ts");

const figure = (ref, display) => ({
  ref,
  path: "/x",
  value: 0,
  display,
  kind: "currency_minor",
  unit: null,
});

test("cada paragrafo herda as fontes da SUA claim, e so os numeros com fonte ganham selo", () => {
  const sources = [
    { ref: "inventory:arroz", label: "Estoque" },
    { ref: "menu:cat", label: "Cardapio" },
    {
      ref: "web:1",
      label: "exemplo.com.br · Atacado",
      url: "https://exemplo.com.br/a",
    },
  ];
  const claims = [
    {
      text: "Quatro dos cinco insumos ja estao no seu estoque.",
      refs: ["inventory:arroz"],
      figures: [],
      entities: [],
    },
    {
      text: "O shitake sai a R$ 60/kg no atacado.",
      refs: ["web:1", "inventory:arroz"],
      figures: [figure("web:1", "R$ 60/kg"), figure("web:1", "R$ 99")],
      entities: [],
    },
  ];
  const answer = [
    "Quatro dos cinco insumos ja estao no seu estoque.",
    "O shitake sai a R$ 60/kg no atacado.",
    "Sugestão: cobre R$ 54,90 pelo prato.",
    "Incerteza: A conclusao cobre somente a janela consultada.",
  ].join("\n\n");

  const blocks = model.answerBlocks(answer, claims, sources);

  assert.deepEqual(blocks[0], {
    kind: "fact",
    text: "Quatro dos cinco insumos ja estao no seu estoque.",
    citations: [1],
    highlights: [],
  });
  // As fontes em ordem crescente; a figura que nao esta no texto nao vira selo.
  assert.deepEqual(blocks[1].citations, [1, 3]);
  assert.deepEqual(blocks[1].highlights, ["R$ 60/kg"]);
  // A sugestao sem claim nao ganha citacao nem selo: o numero proposto nao
  // esta em fonte nenhuma.
  assert.deepEqual(blocks[2], {
    kind: "suggestion",
    text: "cobre R$ 54,90 pelo prato.",
    citations: [],
    highlights: [],
  });
  assert.equal(blocks[3].kind, "uncertainty");
  assert.deepEqual(blocks[3].citations, []);
});

test("resposta sem claim (modo deterministico) nao recebe citacao nenhuma", () => {
  const blocks = model.answerBlocks(
    "Sem provedor agora.\n\nSituacao atual — risco alto:\n• 2 mesas abertas",
    [],
    [{ ref: "salon:branch-1", label: "Salao" }],
  );
  assert.equal(blocks.length, 2);
  for (const block of blocks) {
    assert.equal(block.kind, "text");
    assert.deepEqual(block.citations, []);
    assert.deepEqual(block.highlights, []);
  }
});

test("multi-paragraph claims retain complete content and evidence in final and streamed answers", () => {
  const sources = [
    { ref: "orders:open", label: "Pedidos" },
    { ref: "table:01", label: "Mesa 01" },
  ];
  const claims = [
    {
      kind: "fact",
      text: "## Cozinha\n\nHa **20** itens em preparo.\n\n- Conferir o painel.\n- Acompanhar a fila.",
      refs: ["orders:open"],
      figures: [figure("orders:open", "20")],
      entities: [],
    },
    {
      kind: "suggestion",
      text: "## Atendimento\n\nOuvir o cliente antes de incluir itens.",
      refs: ["table:01"],
      figures: [],
      entities: [],
    },
  ];
  const answer = model.streamedClaimText(claims);
  const blocks = model.answerBlocks(answer, claims, sources);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].text, claims[0].text);
  assert.deepEqual(blocks[0].citations, [1]);
  assert.deepEqual(blocks[0].highlights, ["20"]);
  assert.equal(blocks[1].kind, "suggestion");
  assert.deepEqual(blocks[1].citations, [2]);
  assert.deepEqual(model.blocksFromStreamedClaims(claims, sources), blocks);
});

test("extra blank lines and CRLF cannot detach a structured claim from its sources", () => {
  const claim = {
    text: "## Cozinha\r\n \r\n\r\nHa **20** itens.\r\n\r\n- Conferir o painel.",
    refs: ["orders:open"],
    figures: [figure("orders:open", "20")],
    entities: [],
  };
  const blocks = model.answerBlocks(
    claim.text,
    [claim],
    [{ ref: "orders:open", label: "Pedidos" }],
  );
  assert.equal(blocks.length, 1);
  assert.equal(
    blocks[0].text,
    "## Cozinha\n\nHa **20** itens.\n\n- Conferir o painel.",
  );
  assert.deepEqual(blocks[0].citations, [1]);
});

test("a heading shared by different claims never transfers evidence between their contents", () => {
  const claims = [
    {
      text: "## Cozinha\n\nPedido A pronto.",
      refs: ["orders:a"],
      figures: [],
      entities: [],
    },
    {
      text: "## Cozinha\n\nPedido B em preparo.",
      refs: ["orders:b"],
      figures: [],
      entities: [],
    },
  ];
  const blocks = model.answerBlocks(
    claims[1].text + "\n\nNota sem fonte.",
    claims,
    [
      { ref: "orders:a", label: "A" },
      { ref: "orders:b", label: "B" },
    ],
  );
  assert.deepEqual(blocks[0].citations, [2]);
  assert.deepEqual(blocks[1].citations, []);
});

/*
 * A auditoria de tela de 12/10/2026 viu "[1]" e "[2]" crus no meio da
 * resposta, ao lado do selo numerado. A marca sai do texto, mas NAO vira
 * citacao: so a claim validada cita, e o numero escrito pelo modelo nao e
 * garantidamente a numeracao da lista de fontes.
 */
test("marca [n] escrita no texto sai da tela e nao inventa citacao", () => {
  const sources = [
    { ref: "salon:branch-1", label: "Salao" },
    { ref: "orders:open", label: "Pedidos" },
  ];
  const claims = [
    {
      text: "Nenhuma mesa esta em risco agora.",
      refs: ["salon:branch-1"],
      figures: [],
      entities: [],
    },
  ];
  const blocks = model.answerBlocks(
    [
      "Nenhuma mesa esta em risco agora [1]. O salao tem 3 de 8 mesas ativas [1].",
      "A mesa 4 esta ha 52 minutos sem pedir nada novo [2][1].",
      "Veja [1](https://exemplo.com.br) para o detalhe.",
    ].join("\n\n"),
    claims,
    sources,
  );
  assert.deepEqual(blocks[0], {
    kind: "fact",
    text: "Nenhuma mesa esta em risco agora. O salao tem 3 de 8 mesas ativas.",
    citations: [1],
    highlights: [],
  });
  // Sem claim: a marca sai e nenhuma citacao entra no lugar dela.
  assert.deepEqual(blocks[1], {
    kind: "text",
    text: "A mesa 4 esta ha 52 minutos sem pedir nada novo.",
    citations: [],
    highlights: [],
  });
  // Link de markdown fica como esta.
  assert.equal(
    blocks[2].text,
    "Veja [1](https://exemplo.com.br) para o detalhe.",
  );
});

test("o selo quebra o texto so nos numeros com fonte, do mais longo ao mais curto", () => {
  assert.deepEqual(
    model.splitHighlights("De R$ 42 a R$ 420 na regiao.", ["R$ 42", "R$ 420"]),
    [
      { text: "De ", highlight: false },
      { text: "R$ 42", highlight: true },
      { text: " a ", highlight: false },
      { text: "R$ 420", highlight: true },
      { text: " na regiao.", highlight: false },
    ],
  );
  assert.deepEqual(model.splitHighlights("Nada aqui.", []), [
    { text: "Nada aqui.", highlight: false },
  ]);
});

test("passo conhecido nunca some nem volta de feito para rodando", () => {
  const current = [
    { key: "think", tool: null, state: "done", detail: null },
    { key: "tool:get_menu", tool: "get_menu", state: "running", detail: null },
  ];
  // Uma leitura velha chega depois de uma nova: o "think" nao pode voltar.
  const merged = model.mergeSteps(current, [
    { key: "think", tool: null, state: "running", detail: null },
    {
      key: "tool:get_menu",
      tool: "get_menu",
      state: "done",
      detail: "3 categorias",
    },
    {
      key: "tool:search_web",
      tool: "search_web",
      state: "running",
      detail: "shitake",
    },
  ]);
  assert.deepEqual(
    merged.map((step) => [step.key, step.state]),
    [
      ["think", "done"],
      ["tool:get_menu", "done"],
      ["tool:search_web", "running"],
    ],
  );
  assert.equal(model.searchingWeb(merged), true);
  // Quando a resposta chega, o que ainda girava terminou com ela.
  assert.equal(
    model.settleSteps(merged).every((step) => step.state !== "running"),
    true,
  );
  assert.equal(model.searchingWeb(model.settleSteps(merged)), false);
});

test("cada ferramenta tem o seu passo, e a desconhecida diz o generico", () => {
  assert.equal(
    model.stepLabelKey({ key: "tool:get_menu", tool: "get_menu" }),
    "brain.sinapse.step.menu",
  );
  assert.equal(
    model.stepLabelKey({ key: "tool:search_web", tool: "search_web" }),
    "brain.sinapse.step.web",
  );
  assert.equal(
    model.stepLabelKey({ key: "think", tool: null }, true),
    "brain.sinapse.step.thinkDeep",
  );
  assert.equal(
    model.stepLabelKey({ key: "tool:plan_dish", tool: "plan_dish" }),
    "brain.sinapse.step.planDish",
  );
  assert.equal(
    model.stepLabelKey({
      key: "tool:get_reservations",
      tool: "get_reservations",
    }),
    "brain.sinapse.step.reservations",
  );
  // A segunda e a terceira rodada de ferramentas tem passo proprio.
  assert.equal(
    model.stepLabelKey({ key: "think:2", tool: null }),
    "brain.sinapse.step.thinkMore",
  );
  assert.equal(
    model.stepLabelKey({ key: "think:3", tool: null }, true),
    "brain.sinapse.step.thinkMore",
  );
  assert.equal(
    model.stepLabelKey({ key: "tool:nova", tool: "nova_ferramenta" }),
    "brain.sinapse.step.tool",
  );
});

test("link de fonte so sai para pagina http(s) da internet", () => {
  assert.equal(
    model.safeSourceUrl({
      ref: "web:1",
      label: "x",
      url: "https://exemplo.com/a?b=1",
    }),
    "https://exemplo.com/a?b=1",
  );
  assert.equal(
    model.safeSourceUrl({
      ref: "web:2",
      label: "x",
      url: "javascript:alert(1)",
    }),
    null,
  );
  assert.equal(
    model.safeSourceUrl({ ref: "web:3", label: "x", url: "nao e url" }),
    null,
  );
  // Fonte interna nunca vira link, mesmo que alguem mande um.
  assert.equal(
    model.safeSourceUrl({
      ref: "menu:1",
      label: "x",
      url: "https://exemplo.com",
    }),
    null,
  );
  assert.equal(model.sourceKind("table:abc"), "table");
  assert.equal(model.sourceKind("web:1"), "web");
  assert.equal(model.sourceKind("finance:x"), "data");
});

test("a saudacao usa a hora da filial e o primeiro nome", () => {
  // 21h em Sao Paulo e meia-noite em UTC: quem esta no restaurante ve "boa noite".
  const night = new Date("2026-10-12T00:00:00.000Z");
  assert.equal(model.dayPart(night, "America/Sao_Paulo"), "evening");
  assert.equal(
    model.dayPart(new Date("2026-10-11T12:30:00.000Z"), "America/Sao_Paulo"),
    "morning",
  );
  assert.equal(
    model.dayPart(new Date("2026-10-11T18:00:00.000Z"), "America/Sao_Paulo"),
    "afternoon",
  );
  assert.equal(model.firstName("  Luiz Daniel Oliveira "), "Luiz");
  assert.equal(model.firstName("   "), null);
  assert.equal(model.firstName(undefined), null);
  assert.equal(
    model.conversationTitle("x".repeat(80), 20),
    `${"x".repeat(19)}…`,
  );
});
