import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * O HISTORICO DA SINAPSE EM DIAS (retorno do dono, 12/10/2026).
 *
 * O painel mostrava so a hora de cada conversa: o titulo sumia (ver o
 * comentario de `.bchat-history-list` em brain-chat.css). O desenho novo
 * agrupa por dia ("Hoje", "Ontem", depois uma data), mostra a previa e tem
 * busca. Este contrato executa o modelo puro (`groupConversations`) e confere
 * no CSS que a lista nao volta a ser um grid que esmaga as linhas.
 *
 * Ambiente: `node --test` puro; o modelo e `.ts` com imports so de tipo,
 * transpilado com o esbuild que o Vite ja traz.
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

const { groupConversations } = await import(
  "../components/brain/sinapse-chat-model.ts"
);

// O dia e a data (AAAA-MM-DD) do proprio ISO: o teste nao depende do fuso
// da maquina nem da data de hoje.
const options = (query = "") => ({
  query,
  dayKey: (iso) => iso.slice(0, 10),
  dayLabel: (iso) => `dia ${iso.slice(8, 10)}`,
  today: "2026-10-12",
  yesterday: "2026-10-11",
  todayLabel: "Hoje",
  yesterdayLabel: "Ontem",
});

const conversation = (id, updatedAt, title, preview = "") => ({
  id,
  updatedAt,
  title,
  preview,
});

const items = [
  conversation("c4", "2026-10-09T18:00:00Z", "Qual o CMV do mês?"),
  conversation("c1", "2026-10-12T12:14:00Z", "Alguma mesa está em risco?"),
  conversation(
    "c3",
    "2026-10-11T17:57:00Z",
    "Crie um prato novo",
    "Prévia do prato Lasanha pronta",
  ),
  conversation("c2", "2026-10-12T11:40:00Z", "Onde está o gargalo?"),
];

test("agrupa em Hoje, Ontem e datas, do mais recente para o mais antigo", () => {
  const groups = groupConversations(items, options());
  assert.deepEqual(
    groups.map((group) => [group.label, group.items.map((item) => item.id)]),
    [
      ["Hoje", ["c1", "c2"]],
      ["Ontem", ["c3"]],
      ["dia 09", ["c4"]],
    ],
  );
});

test("a busca olha titulo e previa, sem diferenciar acento nem maiuscula", () => {
  assert.deepEqual(
    groupConversations(items, options("LASANHA"))
      .flatMap((group) => group.items)
      .map((item) => item.id),
    ["c3"],
  );
  assert.deepEqual(
    groupConversations(items, options("cmv do mes"))
      .flatMap((group) => group.items)
      .map((item) => item.id),
    ["c4"],
  );
  assert.deepEqual(groupConversations(items, options("pizza")), []);
});

test("data invalida nao quebra a ordem nem o agrupamento", () => {
  const groups = groupConversations(
    [...items, conversation("x", "nao-e-data", "Sem data")],
    options(),
  );
  assert.equal(
    groups.flatMap((group) => group.items).length,
    items.length + 1,
  );
});

test("a lista do historico e flex com itens que nao encolhem (o titulo nao some)", () => {
  const css = readFileSync(
    new URL("../components/brain/brain-chat.css", import.meta.url),
    "utf8",
  );
  const rule = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = css.match(new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`));
    assert.ok(match, `regra ${selector} existe`);
    return match[1];
  };
  assert.match(rule(".bchat-history-list"), /display: flex;/);
  assert.doesNotMatch(rule(".bchat-history-list"), /display: grid;/);
  assert.match(rule(".bchat-history-item"), /flex: none;/);
  assert.match(rule(".bchat-history-group"), /flex: none;/);
});
