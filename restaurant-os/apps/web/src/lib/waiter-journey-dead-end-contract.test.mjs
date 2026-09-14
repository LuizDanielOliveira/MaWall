import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * A JORNADA DO GARCOM NAO PODE TER BECO.
 *
 * Cada teste aqui e um lugar onde o app deixou alguem parado no meio do
 * atendimento — sem botao, sem explicacao, ou com uma frase que nomeava a causa
 * errada. Sao assercoes de ESTRUTURA porque o defeito era estrutural: a
 * condicao de render, a ordem dos guards, o lugar onde a mensagem nasce.
 *
 * CRLF e normalizado na leitura: varios padroes ancoram em `\n` literal, e um
 * contrato que so vale num sistema operacional ensina a ignorar contrato.
 */
const read = async (path) =>
  (await readFile(new URL(path, import.meta.url), "utf8")).replace(
    /\r\n/g,
    "\n",
  );

const order = await read("../waiter/routes/WaiterOrder.tsx");
const checkout = await read("../waiter/routes/WaiterCheckout.tsx");
const detail = await read("../waiter/routes/WaiterTableDetail.tsx");
const tables = await read("../waiter/routes/WaiterTables.tsx");
const waiterData = await read("../waiter/waiter-data.ts");
const modifierSheet = await read("../waiter/components/ModifierSheet.tsx");
const ptBR = await read("../i18n/locales/parts/pt-BR.waiter.ts");
const enUS = await read("../i18n/locales/parts/en-US.waiter.ts");

function section(source, start, end) {
  const startIndex = source.search(start);
  assert.notEqual(startIndex, -1, `inicio de contrato ausente: ${start}`);
  const remainder = source.slice(startIndex);
  const endMatch = remainder.match(end);
  assert.ok(endMatch, `fim de contrato ausente: ${end}`);
  return remainder.slice(0, endMatch.index);
}

/** Toda chave nova precisa existir NOS DOIS catalogos, ou o en-US sai cru. */
function keyInBothCatalogs(key) {
  const pattern = new RegExp(`\\b${key}\\b\\s*:`);
  assert.match(ptBR, pattern, `chave ausente em pt-BR.waiter: ${key}`);
  assert.match(enUS, pattern, `chave ausente em en-US.waiter: ${key}`);
}

test("o recibo de envio nao esconde o envio da rodada seguinte", () => {
  // A barra de envio some quando o recibo fala do rascunho ATUAL; um rascunho
  // novo (segunda rodada) tem de reabrir o envio.
  assert.match(
    order,
    /cartCount > 0 &&\s*\n?\s*\(!sendReceipt \|\| sendReceipt\.orderId !== draftOrderId\)/,
    "a barra de envio nao pode depender apenas de `!sendReceipt`",
  );
  assert.doesNotMatch(
    order,
    /\{cartCount > 0 && !sendReceipt &&/,
    "a condicao antiga escondia o envio da proxima rodada para sempre",
  );

  // E o efeito que limpa o recibo PRESERVA o estado enfileirado: apagar um
  // recibo em fila derrubaria a reconciliacao canonica do replay.
  const effect = section(
    order,
    /if \(!sendReceipt \|\| sendReceipt\.queued\) return;/,
    /\n\s*\}, \[draftOrderId, sendReceipt, t\]\);/,
  );
  assert.match(effect, /draftOrderId !== sendReceipt\.orderId/);
  assert.match(effect, /setSendReceipt\(null\)/);
  keyInBothCatalogs("nextRoundOpen");
});

test("a tela de pedido separa carregando, mesa sem sessao e falha de leitura", () => {
  assert.match(
    order,
    /isPending: tablesPending,[\s\S]{0,120}isError: tablesError,[\s\S]{0,80}refetch: refetchTables/,
    "o guard precisa dos tres sinais da query, nao so de isLoading",
  );
  assert.match(
    order,
    /if \(!session && \(tablesPending \|\| tablesFetching\)\)/,
    "carregar nao pode ser confundido com mesa sem atendimento",
  );
  assert.doesNotMatch(
    order,
    /if \(tablesLoading && !table\)/,
    "`isLoading && !data` nunca dispara em refetch de fundo: guard que nao guarda",
  );
  const noSession = section(
    order,
    /if \(!session\) \{/,
    /\n\s*\/\*\*\n\s*\* Alvo obrigatorio|\n\s*return \(\n\s*<div className="wt-page wt-page-cart">/,
  );
  assert.match(noSession, /tablesError \?/);
  assert.match(noSession, /refetchTables\(\)/, "falha de leitura precisa ter nova tentativa");
  assert.match(noSession, /waiter\.order\.openFirst/);
  keyInBothCatalogs("tablesUnavailable");
});

test("abrir a mesa semeia status e sessao, nao so a lista de sessoes", () => {
  const openSession = section(
    detail,
    /const openSession = useMutation\(\{/,
    /\n\s*const updateStatus = useMutation/,
  );
  assert.match(openSession, /onSuccess: \(created\) =>/);
  assert.match(openSession, /setQueryData<RestaurantTable\[\]>\(\["tables"\]/);
  assert.match(
    openSession,
    /status: "OCCUPIED"/,
    "sem o status a mesa fica AVAILABLE-com-sessao, que o resolver trata como incidente grave",
  );
  assert.match(openSession, /currentSessionId: created\.id/);
  assert.match(
    openSession,
    /refresh\(\);\n\s*navigate\(`\/tables\/\$\{tableId\}\/order`\)/,
    "a semente nao substitui a reconciliacao com o servidor",
  );
});

test("entrega parcial informa os numeros em vez de mentir falha total", () => {
  const deliver = section(
    detail,
    /const deliverReady = useMutation\(\{/,
    /\n\s*if \(tablesLoading && !table\)/,
  );
  assert.doesNotMatch(
    deliver,
    /Promise\.allSettled|Promise\.all\(/,
    "paralelizar entrega inverte a ordem de lock no backend",
  );
  assert.match(deliver, /firstError = firstError \?\? err/);
  assert.match(
    deliver,
    /if \(delivered === 0\)/,
    "so quando nada saiu a mutacao pode ser chamada de falha",
  );
  assert.match(deliver, /failed: tickets\.length - delivered/);
  assert.match(deliver, /result\.failed > 0/);
  assert.match(
    deliver,
    /haptic\("warning"\)[\s\S]{0,200}setError\(/,
    "resultado parcial vai para o canal assertivo, nao para o aviso passivo",
  );
  keyInBothCatalogs("deliverPartial_one");
  keyInBothCatalogs("deliverPartial_other");
});

test("finalizar mesa le a verdade do servidor antes de decidir o que falta", () => {
  const finish = section(
    detail,
    /const finishTable = useMutation\(\{/,
    /\n\s*\/\*\*\n\s* \* Entrega parcial/,
  );
  assert.match(finish, /await api\.tableSession\(/);
  assert.match(
    finish,
    /currentSession\.status === "CLOSED"/,
    "sessao ja fechada precisa terminar em sucesso, nao em retry impossivel",
  );
  assert.match(finish, /await api\.billBySession\(/);
  assert.match(finish, /commitOrVerify\(/);
  assert.match(finish, /onSettled: refresh/);
  assert.match(
    detail,
    /async function commitOrVerify<T>\(/,
    "o padrao escreve-e-confere precisa existir uma vez so",
  );
});

test("erro de transferencia nasce dentro da folha e nao herda erro alheio", () => {
  assert.match(detail, /const \[transferError, setTransferError\]/);
  const transfer = section(
    detail,
    /const transferSession = useMutation\(\{/,
    /\n\s*\/\*\*\n\s* \* Finalizar decide/,
  );
  assert.match(transfer, /setTransferError\(/);
  assert.doesNotMatch(
    transfer,
    /onError: mutationError\(/,
    "o erro compartilhado da pagina cai sob o backdrop da folha",
  );
  assert.doesNotMatch(
    transfer,
    /onError:[\s\S]*setTransferOpen\(false\)/,
    "fechar a folha no erro perderia a mesa escolhida",
  );
  // Limpo ao abrir, ao trocar de destino e ao fechar.
  assert.match(detail, /setTransferError\(null\);\n\s*setTransferOpen\(true\)/);
  assert.match(detail, /setTransferError\(null\);\n\s*setTransferTargetId\(id\)/);
  assert.match(detail, /setTransferError\(null\);\n\s*setTransferOpen\(false\)/);
  // E renderizado no rodape, nao no corpo rolavel.
  const sheet = section(
    detail,
    /<footer>\n\s*\{error && \(/,
    /<\/footer>/,
  );
  assert.match(sheet, /className="wt-sheet-error"/);
  assert.match(sheet, /role="alert"/);
});

test("falha ao lancar item com complemento aparece dentro do ModifierSheet", () => {
  assert.match(modifierSheet, /error\?: string \| null;/);
  assert.match(
    modifierSheet,
    /\{error && \(\n\s*<p className="wt-sheet-error" role="alert">/,
    "a mensagem precisa viver na folha: o toast global tem z-index abaixo do backdrop",
  );
  assert.match(
    order,
    /error=\{productErrors\[pending\.product\.id\] \?\? null\}/,
    "a folha le o erro da adicao DESTE produto; outra adicao nao pode sobrescrever o erro",
  );
});

test("produto com grupo obrigatorio sem opcao nunca abre folha morta", () => {
  assert.match(
    order,
    /import \{ blockingModifierGroups \} from "\.\.\/\.\.\/lib\/waiter-modifier-gate"/,
  );
  const tap = section(
    order,
    /async function onTapProduct\(product: Product\)/,
    /\n\s*const sendOrder = useMutation/,
  );
  assert.match(tap, /const blocked = blockingModifierGroups\(groups\)/);
  assert.match(
    tap,
    /if \(blocked\.length > 0\)[\s\S]{0,220}return;/,
    "a folha nao pode abrir quando o produto e invendavel",
  );
  assert.match(tap, /waiter\.order\.modifierGroupEmpty/);
  // A folha mantem a defesa em profundidade e usa a formula do servidor.
  assert.match(modifierSheet, /requiredMinimumOf\(g\) > 0 && options\.length === 0/);
  assert.match(modifierSheet, /selectionSatisfiesGroups\(groups, selected\)/);
  assert.doesNotMatch(
    modifierSheet,
    /chosen\.length < g\.minSelected/,
    "ler minSelected cru habilita Adicionar em grupo obrigatorio com minimo zero",
  );
  keyInBothCatalogs("modifierGroupEmpty");
  keyInBothCatalogs("groupEmpty");
});

test("checkout sem conta distingue 404 de falha de servidor e sempre tem saida", () => {
  assert.match(
    checkout,
    /error: billErrorDetail,[\s\S]{0,60}refetch: refetchBill/,
    "o hook ja devolve erro e refetch; ignora-los era a origem do beco",
  );
  assert.match(
    checkout,
    /if \(!bill && !releaseComplete && !receipt\)/,
    "erro com conta em cache nao pode apagar dado bom nem o recibo",
  );
  assert.doesNotMatch(
    checkout,
    /if \(\(billError \|\| !bill\) && !releaseComplete\)/,
    "a condicao antiga engolia estado de sucesso",
  );
  const guard = section(
    checkout,
    /if \(!bill && !releaseComplete && !receipt\) \{/,
    /\n\s*if \(receipt \|\| releaseComplete/,
  );
  assert.match(guard, /billErrorDetail instanceof ApiError \? billErrorDetail\.status/);
  assert.match(guard, /status !== 404/);
  assert.match(guard, /billUnavailable/);
  assert.match(guard, /sessionWithoutBill/);
  assert.match(guard, /onRetry=\{\(\) => void refetchBill\(\)\}/);
  assert.match(guard, /onBack=\{goBackToTable\}/);

  // A tela substituta carrega o cabecalho com o voltar — antes ele so existia
  // no caminho de sucesso, que e quando o garcom menos precisa dele.
  const state = section(
    checkout,
    /function CheckoutState\(\{/,
    /\nfunction splitRemainingCents/,
  );
  assert.match(state, /className="wt-backbar"/);
  assert.match(state, /aria-label=\{t\("waiter\.detail\.backAria"\)\}/);
  assert.match(state, /tone === "error" \? "alert" : "status"/);
  keyInBothCatalogs("billUnavailable");
  keyInBothCatalogs("sessionWithoutBill");
  keyInBothCatalogs("staleBill");
});

test("caixa fechado vira pergunta com motivo, nao erro final", () => {
  assert.match(
    checkout,
    /import \{\n\s*isCashRegisterRequired,/,
    "a deteccao e por `code` compartilhado, nunca pela frase do servidor",
  );
  assert.match(checkout, /if \(isCashRegisterRequired\(err\)\) setWalletPrompt\(true\)/);
  const prompt = section(
    checkout,
    /\{walletPrompt && \(/,
    /<\/section>\n\s*\)\}/,
  );
  assert.match(prompt, /walletReason\.trim\(\)\.length < 3/);
  assert.match(prompt, /pay\.mutate\(\{ walletReason: walletReason\.trim\(\) \}\)/);
  assert.match(
    checkout,
    /\.\.\.\(reason \? \{ walletReason: reason \} : \{\}\)/,
    "o motivo entra no corpo, e por isso muda a chave de idempotencia",
  );
  keyInBothCatalogs("reasonLabel");
});

test("divisoes todas pagas com saldo nao travam o recebimento em silencio", () => {
  assert.match(
    checkout,
    /const unallocatedRemaining = Math\.max\(/,
    "o excedente fora das divisoes e o que o servidor aceita como alvo",
  );
  assert.match(
    checkout,
    /const wholeBillLocked =\n\s*hasSplits && !effectiveBillSplitId && unallocatedRemaining <= 0/,
  );
  assert.match(
    checkout,
    /selectedSplit\?\.remainingCents \?\?\n\s*\(hasSplits \? unallocatedRemaining : billRemaining\)/,
    "o teto do valor precisa casar com o alvo do servidor",
  );
  assert.match(checkout, /registerBlocked \|\|/);
  assert.match(checkout, /\{registerBlockReason && \(/);
  assert.doesNotMatch(
    checkout,
    /\(\(bill\.splits\?\.length \?\? 0\) > 0 && !effectiveBillSplitId\) \|\|/,
    "a condicao antiga travava para sempre quando havia saldo fora das divisoes",
  );
  keyInBothCatalogs("splitsSettled");
  keyInBothCatalogs("splitSurplus");
});

test("cardapio cinza diz por que, e nunca culpa permissao por carregamento", () => {
  const reason = section(
    order,
    /const catalogBlockReason =/,
    /const catalogBlocked =/,
  );
  // A ordem e a precedencia: fila antes de permissao.
  assert.ok(
    reason.indexOf("cancelQueued") < reason.indexOf("noPermission"),
    "a causa mais proxima do momento vence a causa estrutural",
  );
  assert.match(
    reason,
    /: detailLoading\n\s*\? null/,
    "carregamento nao ganha faixa: caixa que nasce e morre acima do cardapio e o CLS que ja foi pago para matar",
  );
  assert.match(order, /\{catalogBlockReason && \(/);
  assert.match(order, /className="wt-blocked-reason"/);
  keyInBothCatalogs("noOrderPermission");
});

test("mesa ocupada sem sessao recebe transicao legal, nunca um 400 garantido", () => {
  const branch = section(
    waiterData,
    /if \(!session\) \{\n\s*if \(table\.status === "WAITING_SERVICE"/,
    /\n  if \(table\.status === "WAITING_SERVICE"\) \{/,
  );
  // Chamado em mesa livre: a saida e ABRIR, que o backend aceita.
  assert.match(branch, /"WAITING_SERVICE" && !table\.currentSessionId/);
  assert.match(branch, /"open",\n\s*i18n\.t\("waiter\.tables\.action\.open"\)/);
  // Sessao orfa: nenhuma acao e possivel, e o texto diz isso.
  assert.match(branch, /if \(table\.currentSessionId\) \{/);
  assert.match(branch, /waiter\.tables\.stuckSession/);
  assert.match(waiterData, /\(table\.currentSessionId && !session\) \|\|[\s\S]*?openSessions\.length > 1/);
  assert.match(waiterData, /waiter\.intelligence\.inconsistentSession/);
  // Demais: DIRTY, a unica transicao presente em todas as listas do servidor.
  assert.match(branch, /"clean",\n\s*i18n\.t\("waiter\.tables\.action\.recover"\)/);
  assert.match(branch, /\["table\.manage"\]/);
  assert.doesNotMatch(
    branch,
    /"AVAILABLE"/,
    "AVAILABLE nao e destino legal de ORDER_IN_PROGRESS nem de WAITING_SERVICE",
  );
  // E o painel do detalhe manda DIRTY quando a mesa nao esta suja.
  assert.match(detail, /runStatus\("DIRTY", t\("waiter\.reasons\.tableRecovered"\)\)/);
  keyInBothCatalogs("stuckSession");
  keyInBothCatalogs("tableRecovered");
  keyInBothCatalogs("recoverAction");
});

test("filial sem mesa nenhuma nao diz 'tudo em ordem' nem culpa o filtro", () => {
  assert.match(
    tables,
    /const noTables = !isLoading && !isError && \(tables \?\? \[\]\)\.length === 0/,
    "le `tables` cru: `visible` faria busca sem resultado virar filial sem mesa",
  );
  assert.match(
    tables,
    /: noTables\n\s*\? t\("waiter\.tables\.emptySetup"\)\n\s*: priorities\.length > 0/,
    "o titulo 'Tudo em ordem' e uma afirmacao falsa sobre uma filial vazia",
  );
  assert.match(tables, /emptySetupHintWaiter/);
  assert.match(tables, /emptySetupHintManager/);
  assert.match(
    tables,
    /\(visible\.length === 0 && !noTables\)/,
    "o chip de limpar filtro precisa aparecer justamente quando nada sobrou",
  );
  keyInBothCatalogs("emptySetup");
  keyInBothCatalogs("emptySetupHintManager");
  keyInBothCatalogs("emptySetupHintWaiter");
});
