import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * A VENDA DE BALCAO NAO PODE COBRAR DUAS VEZES (17/09/2026).
 *
 * O servidor faz a parte dele: `POST /orders/direct` exige chave de
 * idempotencia (`@RequireIdempotency(ORDER_IDEMPOTENCY.createDirect)`) e
 * deduplica por (escopo, chave) mais a impressao digital do corpo. O
 * comentario dele diz por que: sem isso "um retry ... geraria fingerprint novo
 * — e uma segunda venda de balcao para o mesmo cliente".
 *
 * O cliente jogava isso fora. `api.createDirectOrder` nao mandava chave, entao
 * `apiFetch` carimbava `crypto.randomUUID()` — chave NOVA por tentativa. O
 * caminho real da cobranca dupla e a RESPOSTA PERDIDA: o tempo limite de
 * comando e 25 s, o pedido pode ter sido gravado, o botao reabre em
 * `onSettled` e o operador toca de novo com o cliente na frente.
 *
 * Este contrato prova as tres metades que o conserto precisa ter, e cada uma
 * delas reprova sozinha:
 *   1. a MESMA sacola devolve a MESMA chave, tentativa apos tentativa;
 *   2. a sacola SEGUINTE, mesmo identica, devolve chave DIFERENTE (senao a
 *      segunda xicara de cafe do mesmo cliente vira replay silencioso e a
 *      venda some);
 *   3. reordenar itens ou complementos NAO muda a chave, espelhando
 *      `unorderedArrayPaths` do servidor.
 */
import {
  SELL_DRAFT_PREFIX,
  canonicalSellDraft,
  clearSellDraftIdempotencyKey,
  newSellDraftId,
  sellDraftIdempotencyKey,
} from "../components/sell/sell-draft.js";

const lib = dirname(fileURLToPath(import.meta.url));
const raiz = join(lib, "..", "..", "..", "..");
const semComentarios = (texto) =>
  texto
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//"))
    .join("\n");

const tela = semComentarios(
  readFileSync(join(lib, "..", "components", "sell", "SellCenter.tsx"), "utf8"),
);
const clienteApi = semComentarios(readFileSync(join(lib, "api.ts"), "utf8"));
/*
 * O CONTROLADOR E LIDO CRU, DE PROPOSITO.
 *
 * `semComentarios` procura `/*` e para no primeiro `*` seguido de `/` — e a
 * propria declaracao que este teste confere contem `'/items/*'` mais
 * `'*\/modifiers'` dentro de uma STRING. O removedor comia o miolo do codigo e
 * a assercao reprovava por causa da ferramenta, nao do repositorio.
 */
const controlador = readFileSync(
  join(raiz, "services", "api", "src", "orders", "orders.controller.ts"),
  "utf8",
);

/** Armazenamento de mentira: a chave e memoria, nunca o corpo do pedido. */
function memoria() {
  const valores = new Map();
  return {
    valores,
    get length() {
      return valores.size;
    },
    key: (indice) => [...valores.keys()][indice] ?? null,
    getItem: (chave) => valores.get(chave) ?? null,
    setItem: (chave, valor) => valores.set(chave, String(valor)),
    removeItem: (chave) => valores.delete(chave),
  };
}

const sacola = (draftId, itens) => ({
  draftId,
  customerName: "Marina",
  items: itens,
});

const cafe = { productId: "p-cafe", quantity: 1 };
const pao = {
  productId: "p-pao",
  quantity: 2,
  modifiers: [
    { modifierId: "m-manteiga", quantity: 1 },
    { modifierId: "m-queijo", quantity: 1 },
  ],
};

test("a mesma sacola devolve a mesma chave, tentativa apos tentativa", async () => {
  const storage = memoria();
  const draft = sacola("rascunho-1", [cafe, pao]);
  const primeira = await sellDraftIdempotencyKey(draft, { storage });
  const segunda = await sellDraftIdempotencyKey(draft, { storage });
  assert.equal(
    primeira,
    segunda,
    "resposta perdida seguida de retentativa tem de reusar a chave, senao o servidor cria outro pedido",
  );
  assert.match(primeira, /^[A-Za-z0-9._:-]{8,200}$/);
});

test("a venda seguinte, mesmo identica, e uma venda nova", async () => {
  const storage = memoria();
  const primeiraVenda = sacola("rascunho-1", [cafe]);
  const chaveDaPrimeira = await sellDraftIdempotencyKey(primeiraVenda, {
    storage,
  });
  await clearSellDraftIdempotencyKey(primeiraVenda, chaveDaPrimeira, {
    storage,
  });

  const segundaVenda = sacola("rascunho-2", [cafe]);
  const chaveDaSegunda = await sellDraftIdempotencyKey(segundaVenda, {
    storage,
  });
  assert.notEqual(
    chaveDaPrimeira,
    chaveDaSegunda,
    "sem identidade de rascunho, 'mais um cafe' viraria replay da venda anterior e a segunda venda sumiria",
  );
});

test("reordenar itens e complementos nao muda a identidade", () => {
  const direta = canonicalSellDraft(sacola("r", [cafe, pao]));
  const invertida = canonicalSellDraft(sacola("r", [pao, cafe]));
  assert.equal(direta, invertida);

  const paoInvertido = {
    ...pao,
    modifiers: [...pao.modifiers].reverse(),
  };
  assert.equal(
    canonicalSellDraft(sacola("r", [cafe, paoInvertido])),
    direta,
    "o servidor declara /items e /items/*/modifiers como nao ordenados; o cliente tem de concordar",
  );
});

test("editar a sacola depois da falha gera chave nova", async () => {
  const storage = memoria();
  const antes = await sellDraftIdempotencyKey(sacola("r", [cafe]), { storage });
  const depois = await sellDraftIdempotencyKey(
    sacola("r", [cafe, { productId: "p-suco", quantity: 1 }]),
    { storage },
  );
  assert.notEqual(
    antes,
    depois,
    "reusar a chave com corpo diferente volta 409 IDEMPOTENCY_FINGERPRINT_MISMATCH",
  );
});

test("o corpo do pedido nunca e persistido: so o resumo e a chave", async () => {
  const storage = memoria();
  await sellDraftIdempotencyKey(sacola("r", [cafe, pao]), { storage });
  const gravado = [...storage.valores.entries()];
  assert.equal(gravado.length, 1);
  const [chaveDeArmazenamento, valor] = gravado[0];
  assert.ok(chaveDeArmazenamento.startsWith(SELL_DRAFT_PREFIX));
  assert.doesNotMatch(
    chaveDeArmazenamento + valor,
    /p-cafe|p-pao|m-queijo|Marina/,
    "nada do pedido pode ficar legivel no armazenamento do navegador",
  );
});

test("identidades de rascunho nao se repetem", () => {
  const vistos = new Set();
  for (let volta = 0; volta < 64; volta += 1) vistos.add(newSellDraftId());
  assert.equal(vistos.size, 64);
});

test("a tela manda a chave, e so a apaga quando a venda confirma", () => {
  assert.match(
    tela,
    /const idempotencyKey = await sellDraftIdempotencyKey\(identity\)/,
    "a chave tem de nascer do rascunho antes da chamada",
  );
  assert.match(
    tela,
    /api\.createDirectOrder\([\s\S]{0,400}\{ idempotencyKey \}/,
    "sem passar a chave, `apiFetch` sorteia um UUID novo a cada tentativa",
  );
  assert.match(
    tela,
    /onSuccess: async \(\{ result, identity, idempotencyKey \}\) => \{\s*await clearSellDraftIdempotencyKey\(identity, idempotencyKey\)/,
    "limpar antes da confirmacao reabriria a duplicidade",
  );
  assert.doesNotMatch(
    tela,
    /onError[\s\S]{0,200}clearSellDraftIdempotencyKey/,
    "apagar a chave no erro faz a retentativa criar um pedido novo — o defeito de volta",
  );
  assert.doesNotMatch(
    tela,
    /onSettled: \(\) => \{\s*submitting\.current = false;\s*\}[\s\S]{0,200}draftIdRef\.current = newSellDraftId/,
    "a identidade so pode rodar no sucesso, nunca no encerramento da tentativa",
  );
});

test("o cliente e o servidor continuam falando da mesma rota", () => {
  assert.match(
    clienteApi,
    // Desde a revisao W0-W3 (67) a chave e obrigatoria: venda sem chave nao existe.
    /options: \{ idempotencyKey: string \},[\s\S]{0,200}"\/orders\/direct"/,
    "a assinatura precisa exigir a chave de fora",
  );
  assert.match(
    controlador,
    /@RequireIdempotency\(ORDER_IDEMPOTENCY\.createDirect\)/,
    "se o servidor parar de exigir idempotencia aqui, este conserto perde o sentido e alguem tem de saber",
  );
  assert.match(
    controlador,
    /unorderedArrayPaths: \['\/items', '\/items\/\*\/modifiers'\]/,
    "a forma canonica do cliente espelha esta declaracao",
  );
});
