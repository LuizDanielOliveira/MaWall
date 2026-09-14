import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// CRLF -> LF na leitura: as regexes deste contrato ancoram em `\n` literal
// (por exemplo `/\n\s*\},\n\s*onSuccess:/`). O repositorio guarda LF, mas
// `core.autocrlf` entrega CRLF na arvore em Windows, e o contrato passava no
// CI enquanto reprovava na maquina de quem edita o arquivo.
const checkout = readFileSync(
  new URL("../waiter/routes/WaiterCheckout.tsx", import.meta.url),
  "utf8",
).replace(/\r\n/g, "\n");

function section(source, start, end) {
  const startAt = source.search(start);
  assert.notEqual(startAt, -1, `inicio ausente: ${start}`);
  const remainder = source.slice(startAt);
  const endAt = remainder.search(end);
  assert.notEqual(endAt, -1, `fim ausente: ${end}`);
  return remainder.slice(0, endAt);
}

test("divisao usa a regra canonica e trava depois de qualquer pagamento", () => {
  assert.match(checkout, /api\.splitBill\(token \?\? "", bill\.id, request\)/);
  assert.match(
    checkout,
    /bill\.paidCents > 0[\s\S]*?bill\.payments\?\.length[\s\S]*?split\.payments\?\.length/,
  );
  assert.match(checkout, /if \(splitLocked\)[\s\S]*?errors\.splitLocked/);
  assert.match(checkout, /mode: "BY_ITEM"/);
  assert.match(checkout, /billItemId, quantity/);
});

test("demo simula divisao, pagamento e liberacao sem chamar mutacoes reais", () => {
  const splitMutation = section(
    checkout,
    /const splitBill = useMutation/,
    /\n\s*const applySplit/,
  );
  assert.match(
    splitMutation,
    /if \(demoMode\)[\s\S]*?demoSplitBill\(bill, request\)/,
  );
  assert.match(splitMutation, /api\.splitBill/);

  const finishMutation = section(
    checkout,
    /const finishTable = useMutation/,
    /\n\s*if \(tablesLoading/,
  );
  assert.match(finishMutation, /if \(demoMode\) return \{ demo: true, tableStatus: null \}/);
  assert.ok(
    finishMutation.indexOf("if (demoMode)") <
      finishMutation.indexOf("api.billBySession"),
    "o demo deve sair antes de qualquer mutacao de fechamento",
  );
});

test("metodos formam um radiogroup com estado pressionado explicito", () => {
  const methods = section(
    checkout,
    /className="wt-pay-methods"/,
    /<\/section>/,
  );
  assert.match(methods, /role="radiogroup"/);
  assert.match(methods, /role="radio"/);
  assert.match(methods, /aria-checked=\{method === m\}/);
  assert.match(methods, /aria-pressed=\{method === m\}/);
});

test("liberacao e retomavel: relê verdade, fecha conta e sessão e verifica commit", () => {
  const finishMutation = section(
    checkout,
    /const finishTable = useMutation/,
    /\n\s*if \(tablesLoading/,
  );
  assert.match(finishMutation, /api\.billBySession/);
  assert.match(finishMutation, /api\.closeBill/);
  assert.match(finishMutation, /api\.closeTableSession/);
  assert.match(finishMutation, /verifiedBill\.status === "CLOSED"/);
  assert.match(finishMutation, /verifiedSession\.status === "CLOSED"/);
  assert.match(finishMutation, /canCloseBill/);
  assert.match(finishMutation, /canCloseSession/);
  assert.doesNotMatch(finishMutation, /updateTableStatus/);
});

test("recibo final sobrevive ao refresh que remove a sessao aberta", () => {
  assert.match(checkout, /setReleaseSnapshot\(\{/);
  assert.match(checkout, /if \(!tableSession && !releaseComplete\)/);
  assert.match(checkout, /receipt \|\| releaseComplete/);
  assert.match(
    checkout,
    /bill\?\.totalCents \?\? releaseSnapshot\?\.totalCents \?\? 0/,
  );
  assert.match(checkout, /!releaseComplete && paymentSettled && !canRelease/);
});

test("recibo online usa credito e troco persistidos pelo backend", () => {
  const pay = section(
    checkout,
    /const pay = useMutation/,
    /\n\s*const finishTable/,
  );
  const online = section(
    pay,
    /const registration = await api\.registerBillPayment/,
    /\n\s*\},\n\s*onSuccess:/,
  );

  assert.match(
    online,
    /findCanonicalRegisteredPayment\(\s*registration\.bill,\s*payment,\s*knownPaymentIds/,
  );
  assert.match(
    online,
    /receiptAmounts:\s*canonicalReceiptAmounts\(canonicalPayment\)/,
  );
  assert.doesNotMatch(
    online,
    /appliedCents:\s*appliedAmountCents|Math\.min\(amountCents,\s*remaining\)/,
  );
  assert.match(
    checkout,
    /appliedCents:\s*payment\.amountCents[\s\S]*?payment\.changeCents\s*\?\?/,
  );
  assert.match(
    pay,
    /appliedCents:\s*receiptAmounts\.appliedCents[\s\S]*?changeCents:\s*receiptAmounts\.changeCents/,
  );
});
