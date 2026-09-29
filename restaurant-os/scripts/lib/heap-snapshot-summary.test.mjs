import assert from "node:assert/strict";
import test from "node:test";
import {
  diffClasses,
  summarizeHeapSnapshot,
  topClasses,
} from "./heap-snapshot-summary.mjs";

/**
 * Um `.heapsnapshot` minimo no formato do V8: cada no e `[tipo, nome, self,
 * detachedness]` e cada aresta `[de, tipo, nome, para]`.
 */
function snapshotOf(list, links) {
  const nodeTypes = [
    "hidden",
    "array",
    "string",
    "object",
    "code",
    "closure",
    "regexp",
    "number",
    "native",
    "synthetic",
    "concatenated string",
    "sliced string",
    "symbol",
    "bigint",
    "object shape",
  ];
  const edgeTypes = [
    "context",
    "element",
    "property",
    "internal",
    "hidden",
    "shortcut",
    "weak",
  ];
  const strings = [];
  const str = (value) => {
    const at = strings.indexOf(value);
    if (at >= 0) return at;
    strings.push(value);
    return strings.length - 1;
  };
  const N = 7;
  const nodes = [];
  const edges = [];
  list.forEach(([type, name, self, detached = 0], index) => {
    const out = links.filter(([from]) => from === index);
    nodes.push(
      nodeTypes.indexOf(type),
      str(name),
      index * 2 + 1,
      self,
      out.length,
      0,
      detached,
    );
    for (const [, edgeType, edgeName, to] of out)
      edges.push(
        edgeTypes.indexOf(edgeType),
        edgeType === "element" ? edgeName : str(edgeName),
        to * N,
      );
  });
  return {
    snapshot: {
      meta: {
        node_fields: [
          "type",
          "name",
          "id",
          "self_size",
          "edge_count",
          "trace_node_id",
          "detachedness",
        ],
        node_types: [
          nodeTypes,
          "string",
          "number",
          "number",
          "number",
          "number",
          "number",
        ],
        edge_fields: ["type", "name_or_index", "to_node"],
        edge_types: [edgeTypes, "string_or_number", "node"],
      },
    },
    nodes,
    edges,
    strings,
  };
}

const ROOT = 0;
const A = 1; // Foo, so a raiz chega
const B = 2; // Foo, alcancado por A e por C: dominado pela raiz
const S = 3; // string com "dado de cliente"
const C = 4; // Bar
const S2 = 5; // string
const D = 6; // Baz, so por aresta fraca: lixo
const E = 7; // Foo dentro de A
const W = 8; // o objeto global
const M = 9; // __mawallBench
const DIV = 10; // no DOM destacado

const fixture = () =>
  snapshotOf(
    [
      ["synthetic", "", 0],
      ["object", "Foo", 10],
      ["object", "Foo", 20],
      ["string", "Cliente 0042 +55 00 0000-0042", 5],
      ["object", "Bar", 7],
      ["concatenated string", "Rua Sintetica 12", 3],
      ["object", "Baz", 100],
      ["object", "Foo", 1],
      ["object", "Window / https://mawall.test/app/delivery", 4],
      ["object", "Object", 50],
      // Como o Chromium nomeia elemento DOM: tag e atributos.
      ["native", '<DIV class="rd-row" title="Cliente 0042">', 40, 2],
    ],
    [
      [ROOT, "element", 1, A],
      [ROOT, "element", 2, C],
      [ROOT, "shortcut", "global", W],
      [ROOT, "element", 3, DIV],
      [A, "property", "next", B],
      [A, "property", "inner", E],
      [B, "property", "phone", S],
      [C, "property", "shared", B],
      [C, "property", "label", S2],
      [C, "weak", "cache", D],
      [W, "property", "__mawallBench", M],
    ],
  );

test("retido pela arvore de dominadores: o compartilhado sobe para a raiz, o exclusivo fica com o dono", () => {
  const summary = summarizeHeapSnapshot(fixture(), {
    globals: ["__mawallBench", "__naoExiste"],
  });
  // D so e alcancado por aresta fraca: nao conta.
  assert.equal(summary.nodes, 10);
  assert.equal(summary.totalBytes, 10 + 20 + 5 + 7 + 3 + 1 + 4 + 50 + 40);
  const foo = summary.classes.get("Foo");
  // A retem a si e a E (11); B e compartilhado (A e C) e retem a si e S
  // (25); E esta sob A e nao soma de novo: 11 + 25.
  assert.deepEqual(foo, { count: 3, selfBytes: 31, retainedBytes: 36 });
  assert.deepEqual(summary.classes.get("Bar"), {
    count: 1,
    selfBytes: 7,
    retainedBytes: 10,
  });
  assert.equal(summary.classes.has("Baz"), false);
  assert.deepEqual(summary.classes.get("(string)"), {
    count: 2,
    selfBytes: 8,
    retainedBytes: 8,
  });
  assert.equal(summary.detachedDomNodes, 1);
  assert.deepEqual(summary.globals, { __mawallBench: 50 });
  // O objeto global perde a URL, o elemento fica so com a tag; nenhum
  // conteudo de string ou atributo sai no resumo.
  assert.ok(summary.classes.has("Window"));
  assert.deepEqual(summary.classes.get("<div>"), {
    count: 1,
    selfBytes: 40,
    retainedBytes: 40,
  });
  const printed = JSON.stringify([...summary.classes.keys()]);
  assert.doesNotMatch(printed, /Cliente|Sintetica|mawall\.test|0042/);
});

test("topo e diferenca por grupo", () => {
  const before = summarizeHeapSnapshot(fixture()).classes;
  const grown = fixture();
  // Mais um Foo pendurado em C: +1 objeto, +9 bytes.
  grown.nodes.push(3, grown.strings.indexOf("Foo"), 99, 9, 0, 0, 0);
  const cIndex = 4 * 7;
  grown.nodes[cIndex + 4] += 1;
  // A aresta nova entra no fim das arestas de C (C e o no 4; as arestas vem
  // na ordem dos nos: raiz 4, A 2, B 1, C 3).
  const cEdgesEnd = (4 + 2 + 1 + 3) * 3;
  grown.edges.splice(cEdgesEnd, 0, 2, grown.strings.indexOf("next"), 11 * 7);
  const after = summarizeHeapSnapshot(grown).classes;
  assert.equal(after.get("Foo").count, 4);
  assert.deepEqual(diffClasses(before, after, "retainedBytes", 3), [
    { name: "Bar", count: 0, selfBytes: 0, retainedBytes: 9 },
    { name: "Foo", count: 1, selfBytes: 9, retainedBytes: 9 },
  ]);
  assert.deepEqual(
    topClasses(after, "count", 2).map((row) => row.name),
    ["Foo", "(string)"],
  );
});
