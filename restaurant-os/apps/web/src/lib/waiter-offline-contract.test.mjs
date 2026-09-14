import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

// Kernel compartilhado (packages/offline-sync) + adapter do waiter.
const core = await read("../../../../packages/offline-sync/src/index.ts");
const queue = await read("../waiter/offline-queue.ts");
const queueSchema = await read("../waiter/offline-queue-schema.ts");
const shell = await read("../waiter/WaiterShell.tsx");
const order = await read("../waiter/routes/WaiterOrder.tsx");
const tableDetail = await read("../waiter/routes/WaiterTableDetail.tsx");
const api = await read("./api.ts");
const boundary = await read("../components/errors/SafeErrorBoundary.tsx");
const staleBundle = await read("./stale-bundle-recovery.ts");
const kdsQueue = await read("../kds/offline-queue.ts");
const kdsQueueSchema = await read("../kds/offline-queue-schema.ts");
const kdsQueueTest = await read("./kds-offline-queue.test.mjs");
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
    /await enqueue\(normalizedScope, labelKey, spec, idempotencyKey, options\)/,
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
  // CONTRATO ATUALIZADO JUNTO COM O FIX das filas orfas: as duas chaves
  // fisicas continuam sendo exatamente as mesmas (nenhuma migracao), mas
  // deixaram de ser literais soltos no objeto de config porque o varredor de
  // filas de OUTROS operadores (`orphanOfflineQueues`) precisa montar o
  // prefixo a partir da MESMA fonte. Pinar a constante e o uso e mais forte
  // que pinar o literal: agora o teste tambem impede que as duas fontes
  // divirjam.
  assert.match(
    queue,
    /const WAITER_QUEUE_STORAGE_KEY = "ros-waiter-offline-queue"/,
    "a chave fisica do storage do waiter nao muda com a extracao",
  );
  assert.match(queue, /queueStorageKey: WAITER_QUEUE_STORAGE_KEY/);
  assert.match(
    queue,
    /const WAITER_DEAD_LETTER_STORAGE_KEY = "ros-waiter-offline-dead-letter"/,
    "a dead-letter persistida sobrevive a extracao sem migracao",
  );
  assert.match(
    queue,
    /deadLetterStorageKey: WAITER_DEAD_LETTER_STORAGE_KEY/,
  );
  assert.match(
    queue,
    /\$\{WAITER_QUEUE_STORAGE_KEY\}:v1:tenant=/,
    "o prefixo do sweep de orfas sai da mesma constante da fila",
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
    /const context = onlineFlushContext;[\s\S]*?if \(!context \|\| !sameScope\(context\.scope, scope\)\) return;[\s\S]*?flushInBackground\(context\.token, context\.scope\)/,
    "o retry agendado so dispara sob a identidade ainda registrada, com o token registrado no disparo — nunca com credencial/identidade capturada no agendamento",
  );
  assert.match(
    core,
    /function flushInBackground\([\s\S]*?void flush\(token, scope\)\.catch\(\(\) => \{[\s\S]*?notify\(\);/,
    "passada em segundo plano nao vira unhandledrejection: a rejeicao morre onde ha contexto e o snapshot e repintado",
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
  assert.match(order, /changeQuantity\.mutate\(\{ item, revision, next \}\)/);
  assert.match(order, /createWaiterDraftCommands/);
  assert.match(
    order,
    /const changeQuantity = useMutation\([\s\S]*?commands\.run\(async \(\) =>[\s\S]*?executeOfflineMutation<Order>/,
    "PATCHes absolutos compartilham a fila serial de inclusao e nao podem ser ultrapassados pelo envio",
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

// ---------------------------------------------------------------------------
// PEDIDO DO CLIENTE NUNCA PODE SER PERDIDO NEM DUPLICADO.
//
// Cada asserçao abaixo fecha um caminho por onde trabalho do garcom sumia em
// silencio ou voltava em dobro. Sao contratos de TEXTO: a prova de
// comportamento vive em packages/offline-sync/src/index.test.mjs.

test("a remocao da fila e relida do storage, nunca escrita de uma copia obsoleta", () => {
  assert.match(
    core,
    /function dropHead\([\s\S]*?readPendingQueue\(scope\)\.filter\(\s*\(entry\) => entry\.id !== head\.id,?\s*\)/,
    "o flush remove POR ID relendo o disco — o item enfileirado durante o await sobrevive",
  );
  assert.doesNotMatch(
    core,
    /queue = rest;\s*\n\s*writeQueue\(/,
    "gravar o `rest` calculado antes do await apagava mutacao nova sem rastro",
  );
  assert.match(
    core,
    /const unpersistedRemovals = new Map<string, Set<string>>\(\)/,
    "storage que recusa a escrita nao pode fazer o item ja aplicado voltar ao replay",
  );
});

test("401/403 mantem a fila e aguardam re-autenticacao", () => {
  assert.match(
    core,
    /DEFAULT_AUTH_STATUSES[\s\S]*?\[401, 403\]/,
    "sessao expirada tem classe propria, separada de 4xx permanente",
  );
  assert.match(
    core,
    /if \(status !== null && authStatuses\.has\(status\)\) \{[\s\S]*?break;/,
    "o 401 PARA a passada e preserva o item — nunca dead-lettera a fila inteira",
  );
  const permanent = core.slice(core.indexOf("const isPermanentRejection"));
  assert.ok(
    core.indexOf("authStatuses.has(status)") < core.indexOf(permanent),
    "a guarda de autenticacao precisa vir ANTES da classificacao de permanente",
  );
});

test("payload reprovado nao e apagado do disco e o descarte aparece no mesmo snapshot", () => {
  assert.doesNotMatch(
    core,
    /localStorage\.setItem\(key, JSON\.stringify\(parsed\.queue\)\)/,
    "a leitura NUNCA reescreve a fila com a parte aprovada: isso destruia pedido",
  );
  assert.match(
    core,
    /quarantineRaw\(normalizedScope, raw\)/,
    "o payload reprovado e preservado para recuperacao, nao descartado",
  );
  assert.match(
    core,
    /const pending = readPendingQueue\(normalizedScope\);\s*\n\s*const deadLetters = readDeadLetters\(normalizedScope\);/,
    "ler a fila ANTES dos dead-letters e o que faz droppedCount nascer honesto",
  );
});

test("aplicacao e contada pelo servidor, e o aparelho que nao grava tem estado proprio", () => {
  assert.match(
    core,
    /await transport\.replay\(token, head\.spec, head\.idempotencyKey\);[\s\S]{0,600}?recordAppliedMutation\(normalizedScope\);\s*\n\s*queue = await dropHead/,
    "o contador sobe com a confirmacao do SERVIDOR, nao com a escrita local",
  );
  assert.match(core, /storageBlocked: boolean/);
  assert.match(
    shell,
    /offline\.storageBlocked\s*\n?\s*\?\s*"blocked"[\s\S]*?connectivityState === "pending"/,
    "o ramo do storage bloqueado vem ANTES de pending, senao a faixa mente",
  );
  assert.match(shell, /waiter\.shell\.storageBlockedBody/);
});

test("intencao antiga nao volta como nova, com teto por app", () => {
  assert.match(core, /"stale"/);
  assert.match(
    core,
    /const age = Date\.now\(\) - Date\.parse\(head\.createdAt\);[\s\S]*?age < 0[\s\S]*?age > maxAgeMs/,
    "idade ilegivel ou negativa conta como velha (fail-closed)",
  );
  assert.match(queue, /maxAgeMs: WAITER_MAX_AGE_MS/);
  assert.match(kdsQueue, /maxAgeMs: 2 \* 60 \* 60 \* 1_000/);
  assert.match(shell, /waiter\.shell\.staleBody/);
});

test("item adicionado offline aparece no carrinho e diz que esta na fila", () => {
  assert.match(
    order,
    /setNotice\(result\.queued \? t\("waiter\.order\.addQueued"\) : null\)/,
    "a adicao precisa nomear o enfileiramento no momento do toque",
  );
  assert.match(
    order,
    /const queuedAddLines = useMemo\([\s\S]*?entry\.spec\.method === "POST" && entry\.spec\.path === addPath/,
    "a linha otimista vem da FILA, nao do servidor — a adicao nao tem itemId",
  );
  assert.match(
    order,
    /key=\{line\.entryId\}/,
    "a chave de render e a entrada da fila, nunca um id de item inexistente",
  );
  assert.match(order, /waiter\.order\.itemQueued/);
  const queuedRow = order.slice(
    order.indexOf("{queuedAddLines.map((line) => ("),
    order.indexOf("{canCancelItem &&"),
  );
  assert.ok(queuedRow.length > 0, "o bloco da linha enfileirada precisa existir");
  assert.doesNotMatch(
    queuedRow,
    /<button/,
    "linha enfileirada nao pode oferecer PATCH sobre um id que o servidor nao tem",
  );
  assert.match(queuedRow, /waiter\.order\.itemQueued/);
  assert.match(
    order,
    /draftOrder\?\.id \?\? compactDraftOrder\?\.id \?\? createdDraftId/,
    "o rascunho recem-criado continua sendo alvo mesmo se a rede cair em seguida",
  );
});

test("sair com fila pendente avisa, e o flush termina ANTES do logout", () => {
  assert.match(
    shell,
    /await flushOfflineQueue\(token, offlineScope\)/,
    "flush em paralelo com o logout roda sob cookie limpo",
  );
  assert.match(
    shell,
    /offlineQueueSnapshot\(offlineScope\)\.pending\.length === 0/,
    "a decisao usa o snapshot RELIDO, nao o do render que abriu o menu",
  );
  assert.match(shell, /role="alertdialog"/);
  assert.match(shell, /waiter\.shell\.logoutPendingWarning/);
  assert.doesNotMatch(
    shell,
    /window\.confirm/,
    "PWA de tablet nao decide perda de pedido com confirm nativo",
  );
  assert.match(
    queue,
    /export function orphanOfflineQueues/,
    "fila presa na chave de outro operador precisa ser visivel para quem entra",
  );
  assert.doesNotMatch(
    queue,
    /orphanOfflineQueues[\s\S]*?localStorage\.removeItem/,
    "o sweep de orfas e READ-ONLY: nunca apaga a fila de outra pessoa",
  );
});

test("deploy no meio do servico: chunk morto recarrega uma vez e depois diz a verdade", () => {
  assert.match(staleBundle, /dynamically imported module/);
  assert.match(
    staleBundle,
    /window\.location\.reload\(\)/,
    "refazer o mesmo loader nao emite requisicao nova — so a recarga recupera",
  );
  assert.match(
    staleBundle,
    /sessionStorage\.getItem\(marker\)[\s\S]*?return false/,
    "orcamento de UMA recarga por chave evita loop",
  );
  assert.match(staleBundle, /vite:preloadError/);
  assert.match(
    boundary,
    /if \(this\.state\.staleBundle\) \{[\s\S]*?recoverFromStaleBundle\(this\.props\.surface\)/,
  );
  assert.match(
    boundary,
    /staleBundleExhausted[\s\S]*?safeError\.staleBundleBody/,
    "recarga gasta e rota ainda morta = mensagem honesta, nao o mesmo botao",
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

// ---------------------------------------------------------------------------
// E5 (02/09/2026) — fila honesta: ordem, trava entre abas, item recusado
// visivel, e a justificativa do KDS batendo com o servidor.

test("execute() nao fura a fila: com pendencia, a acao nova entra ATRAS", () => {
  // A DECISAO E O ENFILEIRAMENTO SOB A MESMA TRAVA (03/09/2026). Ler "fila
  // vazia" fora da trava deixava caber um enqueue de outra aba entre a decisao
  // e a ida ao servidor: a acao nova passava na frente de um item que ja
  // existia — o furo de FIFO que a trava existe para fechar.
  assert.match(
    core,
    /await withOfflineScopeLock\(\s*\n?\s*storageLockName\(normalizedScope\),[\s\S]*?readPendingQueue\(normalizedScope\)\.length > 0[\s\S]*?appendUnderLock\(/,
    "com item pendente no escopo, a acao nova e enfileirada — e a decisao mora dentro da trava do escopo",
  );
  assert.match(
    core,
    /flushInBackground\(token, normalizedScope\)/,
    "e a fila e drenada em ordem logo em seguida, sem esperar o proximo online",
  );
});

test("fila offline serializa entre abas com Web Locks, como a loja ja faz", () => {
  assert.match(core, /navigator as Navigator & \{[\s\S]*?locks\?:/);
  assert.match(
    core,
    /function storageLockName\(scope: OfflineSyncScope\): string \{[\s\S]*?:lock:/,
    "o read-modify-write do storage tem trava propria por escopo",
  );
  assert.match(
    core,
    /function flushLockName\(scope: OfflineSyncScope\): string \{[\s\S]*?:flush:/,
    "a passada de replay tem trava propria: uma aba drena por vez",
  );
  assert.match(
    core,
    /return withOfflineScopeLock\(storageLockName\(normalizedScope\), async \(\) =>\s*\n?\s*appendUnderLock\(normalizedScope, entry\),/,
    "enqueue roda sob a trava do escopo",
  );
  assert.match(
    core,
    /await withOfflineScopeLock\(flushLockName\(normalizedScope\), \(\) =>\s*\n?\s*drainInOrder\(/,
    "flush roda sob a trava de flush do escopo",
  );
});

test("item recusado chega ao garcom com nome, nao so como contador", () => {
  assert.match(core, /dropped: DroppedMutation\[\]/);
  assert.match(
    core,
    /summary: isSafeSummary\(entry\.summary\) \? entry\.summary : undefined/,
    "o resumo do enfileiramento sobrevive no dead-letter",
  );
  assert.match(
    core,
    /export const MAX_SUMMARY_LENGTH = 120/,
    "resumo e rotulo de uma linha; corpo e ID continuam fora",
  );
  assert.match(
    shell,
    /offline\.dropped\s*\n?\s*\.filter\(\(entry\) => entry\.reason === "server_rejected"\)/,
    "a faixa lista o que o SERVIDOR recusou, item a item",
  );
  assert.match(shell, /waiter\.shell\.rejectedItem/);
  assert.match(
    order,
    /summary: t\("waiter\.offline\.summary\.addItem"/,
    "a tela do pedido nomeia o item no momento do enfileiramento",
  );
  assert.match(order, /summary: t\("waiter\.offline\.summary\.sendOrder"/);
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

// ---------------------------------------------------------------------------
// E5 (02/09/2026) — o papel e a prova: roteamento por documento e carimbo
// so depois de alguem ver a folha.

test("o carimbo de impressa nao nasce do clique em Imprimir", () => {
  const handler = printButton.slice(
    printButton.indexOf("function handlePrint()"),
    printButton.indexOf("/** O operador viu o papel"),
  );
  assert.doesNotMatch(
    handler,
    /logPrint\(/,
    "auditoria de impressao antes do dialogo do SO carimba cancelamento como papel",
  );
  assert.doesNotMatch(
    handler,
    /setPrintedOnce\(true\)/,
    "printedOnce e a entrada de podeCarimbarImpressao — nao pode preceder o papel",
  );
  assert.match(
    handler,
    /nextPrintStage\(stage, "afterprint"\)/,
    "afterprint abre a PERGUNTA (ele dispara tambem no cancelamento)",
  );
  assert.match(
    printButton,
    /function handleConfirmPaper\(\)[\s\S]*?paperConfirmed\(stage\)[\s\S]*?setPrintedOnce\(true\)/,
    "so a confirmacao humana grava o carimbo permanente",
  );
  assert.match(
    printButton,
    /function handleDenyPaper\(\)[\s\S]*?"paper-denied"/,
  );
  assert.match(modal, /askingForPaper/);
  assert.match(modal, /documents\.preview\.paperQuestion/);
});

test("cada documento vai para a impressora do SEU papel", () => {
  assert.doesNotMatch(
    thermal,
    /granted\[0\]/,
    "a primeira porta autorizada nao pode servir de impressora para tudo",
  );
  assert.match(thermal, /export function printerRoleForDocument\(/);
  assert.match(
    thermal,
    /info\?\.usbVendorId === identity\.usbVendorId &&\s*\n?\s*info\?\.usbProductId === identity\.usbProductId/,
    "a porta e reencontrada pela identidade USB, nao pela ordem de getPorts()",
  );
  // Uma candidata e uma escolha; duas sao um chute (03/09/2026). Com duas
  // termicas do mesmo modelo a identidade nao distingue nada, e devolver a
  // primeira era o defeito original de volta.
  assert.match(
    thermal,
    /return candidatas\.length === 1 \? candidatas\[0\] : null;/,
    "identidade ambigua nao elege porta nenhuma",
  );
  assert.match(
    thermal,
    /const chosen = await serial\.requestPort\(\);\s*\n\s*sessionPortByRole\.set\(role, chosen\);/,
    "papel sem pareamento pergunta ao operador e guarda a escolha desta sessao",
  );
  assert.match(
    printButton,
    /printEscPosBase64\(payload\.base64, printerRole, \{/,
    "o botao entrega o papel do documento ao transporte",
  );
});
