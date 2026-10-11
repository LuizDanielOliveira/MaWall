import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

/*
 * O QUE SOBROU DO CONTRATO DA FILA OFFLINE (auditoria de testes, item 12,
 * fase 2, continuacao).
 *
 * O resto virou comportamento executado:
 * - o kernel (`packages/offline-sync/src/index.test.mjs`): mesma chave no
 *   replay, isolamento por identidade, so erro de rede na fila, 4xx
 *   transitorio com backoff que DOBRA e Retry-After, 401/403 segurando a
 *   fila, remocao relida do disco, quarentena, contagem pelo servidor,
 *   idade fail-closed, FIFO sob trava, Web Locks no enqueue e no flush,
 *   resumo no dead-letter;
 * - o adapter do garcom (`waiter-offline-retry.test.mjs`,
 *   `waiter-offline-schema.test.mjs`, `waiter-offline-adapter.behavior`):
 *   chaves fisicas, 5xx fora da fila, 12 h de validade, teto de 60, varredura
 *   de orfas so leitura, allowlist sem sufixo e sem dinheiro;
 * - as telas: `waiter-order-offline.behavior` (rascunho novo exige rede,
 *   linha enfileirada sem botao, quantidade da fila no reload, rascunho
 *   recem-criado como alvo), `waiter-journey-detail.behavior` (transferencia
 *   e status enfileirados), `waiter-shell-offline.behavior` (selo, faixa,
 *   recusados item a item, logout que espera o flush);
 * - impressao: `desktop-print-confirmation`, `print-paper-confirmation`,
 *   `thermal-printer-routing`; recuperacao de deploy:
 *   `stale-bundle-recovery` e `safe-error-boundary.behavior`.
 *
 * Fica o que o comportamento nao alcanca sem montar o kernel dentro de cada
 * tela (os testes de tela dublam a fila na fronteira do modulo): que as
 * telas passam a identidade do operador e os rotulos que a allowlist
 * reconhece; o teto proprio do KDS; que a recuperacao de deploy nunca apaga a
 * fila; e a justificativa do KDS, que e texto sobre a politica do servidor.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const order = await read("../waiter/routes/WaiterOrder.tsx");
const tableDetail = await read("../waiter/routes/WaiterTableDetail.tsx");
const staleBundle = await read("./stale-bundle-recovery.ts");
const kdsQueue = await read("../kds/offline-queue.ts");
const kdsQueueSchema = await read("../kds/offline-queue-schema.ts");
const kdsQueueTest = await read("./kds-offline-queue.test.mjs");

test("as telas do garcom entregam a fila a identidade do operador", () => {
  assert.match(order, /offlineQueueScopeFor\(user\)/);
  assert.match(tableDetail, /offlineQueueScopeFor\(user\)/);
});

test("waiter enfileira todo o ciclo mutavel de um rascunho existente", () => {
  for (const label of [
    "addItem",
    "sendOrder",
    "cancelOrder",
    "cancelItem",
    "updateItem",
  ]) {
    assert.match(
      order,
      new RegExp(`waiter\\.offline\\.${label}`),
      `contrato offline ausente para ${label}`,
    );
  }
  assert.doesNotMatch(
    order,
    /enqueueOfflineMutation/,
    "nenhuma tela gera uma segunda chave manual depois da tentativa inicial",
  );
});

test("o KDS tem teto proprio de idade, mais curto que o do salao", () => {
  assert.match(kdsQueue, /maxAgeMs: 2 \* 60 \* 60 \* 1_000/);
});

test("deploy recovery never clears offline orders", () => {
  assert.doesNotMatch(
    staleBundle,
    /sessionStorage\.(?:setItem|removeItem|clear)|localStorage\.(?:removeItem|clear)|\.unregister\(/,
  );
});

test("justificativa do KDS bate com a politica REAL das rotas do passe", () => {
  const kdsSchema = kdsQueueSchema;
  for (const [nome, fonte] of [
    ["kds/offline-queue.ts", kdsQueue],
    ["kds/offline-queue-schema.ts", kdsSchema],
    ["kds-offline-queue.test.mjs", kdsQueueTest],
  ]) {
    assert.doesNotMatch(
      fonte,
      /rotas ganharam `@SkipHttpIdempotency`|elas carregam `@SkipHttpIdempotency`|interceptor nem (?:le|olha) o cabecalho/,
      `${nome} nao pode justificar a fila com um decorator que as rotas nao tem`,
    );
    assert.match(
      fonte,
      /kds-pass-replay-policy\.spec\.ts|kernel HTTP de idempotencia/,
      `${nome} precisa apontar para a politica que o servidor de fato aplica`,
    );
  }
});
