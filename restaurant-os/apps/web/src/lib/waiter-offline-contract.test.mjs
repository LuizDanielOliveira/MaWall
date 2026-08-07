import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

// Kernel compartilhado (packages/offline-sync) + adapter do waiter.
const core = await read("../../../../packages/offline-sync/src/index.ts");
const queue = await read("../waiter/offline-queue.ts");
const queueSchema = await read("../waiter/offline-queue-schema.ts");
const shell = await read("../waiter/WaiterShell.tsx");
const order = await read("../waiter/routes/WaiterOrder.tsx");
const tableDetail = await read("../waiter/routes/WaiterTableDetail.tsx");
const api = await read("./api.ts");
const printButton = await read("../components/documents/PrintButton.tsx");
const modal = await read("../components/documents/DocumentPreviewModal.tsx");
const thermal = await read("./thermal-printer.ts");

test("fila offline reusa a MESMA chave de idempotencia no replay", () => {
  assert.match(
    core,
    /const idempotencyKey = newId\(\);[\s\S]*?transport\.replay\(token, spec, idempotencyKey\)/,
    "a primeira tentativa recebe uma chave propria",
  );
  assert.match(
    core,
    /enqueue\(normalizedScope, labelKey, spec, idempotencyKey\)/,
    "a falha de rede persiste a MESMA chave usada na primeira tentativa",
  );
  assert.match(
    core,
    /transport\.replay\(token, head\.spec, head\.idempotencyKey\)/,
    "o replay envia a chave ORIGINAL — exactly-once no servidor",
  );
  assert.match(
    queue,
    /newId: newIdempotencyKey/,
    "o adapter liga o gerador de chaves real do app ao kernel",
  );
  assert.match(
    api,
    /"Idempotency-Key": options\.idempotencyKey/,
    "apiFetch propaga a chave no header que o interceptor do API consome",
  );
});

test("fila e dead-letter sao isoladas por tenant, filial e usuario", () => {
  assert.match(
    core,
    /type OfflineSyncScope = \{[\s\S]*?tenantId: string;[\s\S]*?branchId: string \| null;[\s\S]*?userId: string;/,
  );
  assert.match(
    core,
    /"v1"[\s\S]*?`tenant=\$\{[\s\S]*?branch=[\s\S]*?`user=\$\{/,
  );
  assert.match(core, /storageKey\(queueStorageKey, scope\)/);
  assert.match(
    core,
    /storageKey\(deadLetterStorageKey, normalizedStorageScope\)/,
  );
  assert.match(core, /scope: normalizedScope/);
  assert.match(
    core,
    /if \(!entryScope \|\| !sameScope\(entryScope, normalizedScope\)\)[\s\S]*?"identity_mismatch"/,
    "payload adulterado nunca e executado com o cookie da identidade atual",
  );
  assert.match(core, /volatileDroppedCounts = new Map<string, number>/);
  assert.match(
    queue,
    /queueStorageKey: "ros-waiter-offline-queue"/,
    "a chave fisica do storage do waiter nao muda com a extracao",
  );
  assert.match(
    queue,
    /deadLetterStorageKey: "ros-waiter-offline-dead-letter"/,
    "a dead-letter persistida sobrevive a extracao sem migracao",
  );
  assert.match(shell, /offlineQueueScopeFor\(user\)/);
  assert.match(order, /offlineQueueScopeFor\(user\)/);
  assert.match(tableDetail, /offlineQueueScopeFor\(user\)/);
});

test("payload persistido passa por schema e allowlist antes de qualquer replay", () => {
  assert.match(core, /allowlist\.parsePersistedQueue\(raw\)/);
  assert.match(core, /allowlist\.validateInput\(labelKey, spec\)/);
  assert.match(
    queue,
    /allowlist: waiterOfflineAllowlist/,
    "o adapter injeta a allowlist do waiter no kernel",
  );
  assert.match(
    queueSchema,
    /\^\\\/tables\\\/[\s\S]*?\\\/status\$/,
    "status de mesa usa rota ancorada",
  );
  assert.match(
    queueSchema,
    /\^\\\/orders\\\/[\s\S]*?\\\/items\$/,
    "item de pedido usa rota ancorada",
  );
  assert.doesNotMatch(
    core,
    /JSON\.parse\(raw\) as QueuedMutation\[\]/,
    "cast TypeScript nao substitui validacao em runtime",
  );
  assert.match(core, /recordInvalidPersistedMutations/);
  assert.match(core, /reason: "invalid_payload"/);
  assert.match(core, /context: allowlist\.safeContext\(entry\.spec\)/);
});

test("so erro de REDE entra na fila; recusa do servidor nunca", () => {
  assert.match(
    queue,
    /if \(error instanceof ApiError\) return error\.status === 0;/,
    "apiFetch representa falha de transporte como ApiError status zero",
  );
  assert.match(
    core,
    /if \(!transport\.isNetworkError\(error\)\) throw error;/,
    "resposta HTTP real continua fora da fila para nao mascarar o dominio",
  );
  assert.match(
    order,
    /executeOfflineMutation<Order>/,
    "as mutacoes elegiveis passam pelo executor que distingue rede de dominio",
  );
});

test("408/425/429 sao transitorios: re-tentam com backoff e nunca viram dead-letter", () => {
  assert.match(
    core,
    /DEFAULT_TRANSIENT_STATUSES[\s\S]*?\[408, 425, 429\]/,
    "o conjunto transitorio padrao cobre timeout, too-early e rate-limit",
  );
  assert.match(
    core,
    /status !== null &&[\s\S]*?status >= 400 &&[\s\S]*?status < 500 &&[\s\S]*?!transientStatuses\.has\(status\)/,
    "somente 4xx PERMANENTE descarta o item (o mundo mudou)",
  );
  assert.match(
    core,
    /scheduleTransientRetry\(normalizedScope, error\)/,
    "transitorio mantem o item na fila e agenda o retry",
  );
  assert.match(
    core,
    /const context = onlineFlushContext;[\s\S]*?if \(!context \|\| !sameScope\(context\.scope, scope\)\) return;[\s\S]*?void flush\(context\.token, context\.scope\)/,
    "o retry agendado so dispara sob a identidade ainda registrada, com o token registrado no disparo — nunca com credencial/identidade capturada no agendamento",
  );
  assert.doesNotMatch(
    core,
    /scheduleTransientRetry\(\s*token/,
    "o agendamento do retry nao captura o token da passada que falhou",
  );
  assert.match(
    core,
    /baseDelayMs \* 2 \*\* \(attempt - 1\)/,
    "o retry usa backoff exponencial",
  );
  assert.match(
    core,
    /transport\.retryAfterMs\?\.\(error\)/,
    "Retry-After do servidor tem prioridade quando o transporte souber ler",
  );
});

test("pedido offline so referencia recursos que ja possuem ID no servidor", () => {
  assert.match(
    order,
    /if \(!orderId\)[\s\S]*?api\.createOrder\(token \?\? "", session!\.id\)/,
    "um novo rascunho continua sendo criado online",
  );
  assert.match(
    order,
    /isNetworkError\(err\)[\s\S]*?waiter\.order\.errors\.startDraftOnline/,
    "falha ao criar o rascunho explica por que nao ha alvo offline",
  );
  assert.doesNotMatch(
    order,
    /path:\s*[`"]\/orders[`"]\s*,/,
    "a fila nunca finge criar /orders sem um ID reconciliavel",
  );
  assert.match(order, /path: `\/orders\/\$\{orderId\}\/items`/);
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

test("deltas de quantidade compoem sobre a intencao local e a fila restaurada", () => {
  assert.match(
    order,
    /quantityShadowRef\.current\[item\.id\] \?\?[\s\S]*?queuedQuantities\[item\.id\] \?\?[\s\S]*?item\.quantity/,
  );
  assert.match(order, /const next = Math\.max\(0, previous \+ delta\)/);
  assert.match(order, /changeQuantity\.mutate\(\{ item, previous, next \}\)/);
  assert.match(order, /quantityMutationChainRef/);
  assert.match(
    order,
    /quantityMutationChainRef\.current\.then\(\(\) =>[\s\S]*?executeOfflineMutation<Order>/,
    "PATCHes absolutos tambem precisam manter ordem enquanto a rede esta lenta",
  );
  assert.match(
    order,
    /for \(const entry of queue\)[\s\S]*?projected\[itemId\] = body\.quantity/,
    "reload recompõe a ultima quantidade absoluta na ordem de replay",
  );
  assert.doesNotMatch(
    order,
    /const next = item\.quantity \+ delta/,
    "cada clique nao pode recalcular sobre o snapshot velho do servidor",
  );
});

test("detalhe da mesa limita offline a status e transferencia", () => {
  assert.match(tableDetail, /waiter\.offline\.tableStatus/);
  assert.match(
    tableDetail,
    /path: `\/tables\/\$\{tableId as string\}\/status`/,
  );
  assert.match(tableDetail, /waiter\.offline\.transferTable/);
  assert.match(
    tableDetail,
    /path: `\/table-sessions\/\$\{session!\.id\}\/transfer`/,
  );
  assert.match(tableDetail, /api\.requestBill/);
  assert.match(tableDetail, /api\.closeBill/);
  assert.doesNotMatch(
    tableDetail,
    /waiter\.offline\.(?:payment|bill|finish|close)/,
  );
  assert.match(
    tableDetail,
    /if \(result\.queued\) \{[\s\S]*?setNotice\(t\("waiter\.detail\.transferQueued"\)\);[\s\S]*?return;[\s\S]*?navigate\(`\/tables\/\$\{result\.value\.tableId\}`\)/,
    "transferencia pendente mantem a tela na mesa de origem",
  );
  assert.match(tableDetail, /waiter\.detail\.statusQueued/);
});

test("shell mostra o backlog offline e sincroniza no evento online", () => {
  assert.match(
    shell,
    /useOfflineQueue\(offlineScope\)/,
    "o shell observa a fila de forma reativa",
  );
  assert.match(
    shell,
    /wt-offline-badge/,
    "badge visivel com a contagem pendente",
  );
  assert.match(
    core,
    /addEventListener\("online", handleOnline\)/,
    "reconexao dispara o flush automatico",
  );
  assert.match(
    shell,
    /registerOfflineFlushToken\(token \?\? null, offlineScope\)/,
    "token e identidade corrente ficam registrados juntos para o auto-flush",
  );
  assert.match(
    shell,
    /addEventListener\("offline", markOffline\)/,
    "o estado visivel acompanha a perda real de conectividade",
  );
  assert.match(
    shell,
    /connectivityState === "offline"[\s\S]*?connectivityState === "syncing"[\s\S]*?connectivityState === "pending"/,
    "offline, sincronizando, pendente e sincronizado sao estados distintos",
  );
});

test("rejeicoes permanentes ficam visiveis ate confirmacao humana", () => {
  assert.match(core, /deadLetterStorageKey/);
  assert.match(
    core,
    /recordDroppedMutation\([\s\S]*?normalizedScope,[\s\S]*?head,[\s\S]*?"server_rejected",[\s\S]*?status,/,
  );
  assert.match(
    core,
    /localStorage\.setItem\(\s*storageKey\(deadLetterStorageKey/,
  );
  assert.match(
    core,
    /localStorage\.removeItem\(\s*storageKey\(deadLetterStorageKey/,
  );
  assert.match(core, /if \(queue\.length >= maxQueue\)/);
  assert.match(
    core,
    /if \(!writeQueue\(normalizedScope, \[\.\.\.queue, entry\]\)\)/,
  );
  assert.match(shell, /offline\.droppedCount > 0/);
  assert.match(shell, /clearDroppedCount\(offlineScope\)/);
  assert.match(shell, /waiter\.offline\.droppedAria/);
  assert.match(core, /recordAppliedMutation\(normalizedScope\)/);
  assert.match(shell, /offline\.appliedCount - previousAppliedRef\.current/);
  assert.doesNotMatch(
    shell,
    /previousPendingRef/,
    "fila vazia nao prova que a acao foi aceita; ela pode ter virado dead-letter",
  );
  assert.match(
    shell,
    /const canRetry = state === "pending" \|\| state === "degraded"/,
    "somente backlog executavel ou realtime degradado oferece retry",
  );
  assert.doesNotMatch(
    shell,
    /state !== "offline" && state !== "syncing"/,
    "dead-letter e conflito nao podem prometer um replay que nao existe",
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
