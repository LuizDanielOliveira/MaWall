import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const queue = await read("../waiter/offline-queue.ts");
const shell = await read("../waiter/WaiterShell.tsx");
const order = await read("../waiter/routes/WaiterOrder.tsx");
const api = await read("./api.ts");
const printButton = await read("../components/documents/PrintButton.tsx");
const modal = await read("../components/documents/DocumentPreviewModal.tsx");
const thermal = await read("./thermal-printer.ts");

test("fila offline reusa a MESMA chave de idempotencia no replay", () => {
  assert.match(
    queue,
    /idempotencyKey: newIdempotencyKey\(\)/,
    "cada mutacao enfileirada nasce com chave propria",
  );
  assert.match(
    queue,
    /replayQueuedMutation\(token, head\.spec, head\.idempotencyKey\)/,
    "o replay envia a chave ORIGINAL — exactly-once no servidor",
  );
  assert.match(
    api,
    /"Idempotency-Key": options\.idempotencyKey/,
    "apiFetch propaga a chave no header que o interceptor do API consome",
  );
});

test("so erro de REDE entra na fila; recusa do servidor nunca", () => {
  assert.match(
    queue,
    /if \(error instanceof ApiError\) return false;/,
    "resposta HTTP nao e erro de rede",
  );
  assert.match(
    queue,
    /error instanceof ApiError && error\.status < 500/,
    "4xx no replay descarta o item (o mundo mudou) em vez de travar a fila",
  );
  assert.match(
    order,
    /isNetworkError\(err\)/,
    "o envio de pedido do waiter so enfileira em falha de rede",
  );
});

test("shell mostra o backlog offline e sincroniza no evento online", () => {
  assert.match(
    shell,
    /useOfflineQueue\(\)/,
    "o shell observa a fila de forma reativa",
  );
  assert.match(
    shell,
    /wt-offline-badge/,
    "badge visivel com a contagem pendente",
  );
  assert.match(
    queue,
    /addEventListener\("online", handleOnline\)/,
    "reconexao dispara o flush automatico",
  );
  assert.match(
    shell,
    /registerOfflineFlushToken\(token \?\? null\)/,
    "o token corrente fica registrado para o auto-flush",
  );
});

test("impressao termica: bytes do API + WebSerial com fallback HTML", () => {
  assert.match(
    thermal,
    /"serial" in navigator/,
    "deteccao de WebSerial antes de oferecer a termica",
  );
  assert.match(
    printButton,
    /escposPath && thermalPrintingSupported\(\)/,
    "o botao termico so aparece com suporte e caminho declarado",
  );
  assert.match(
    modal,
    /onPrintThermal/,
    "a pre-visualizacao mantem os DOIS caminhos (browser e termica)",
  );
  assert.match(
    printButton,
    /api\.documents\.escpos\(token, escposPath\)/,
    "os bytes vem do endpoint /escpos do documento (encoder unico no API)",
  );
});
