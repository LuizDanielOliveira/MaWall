import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const CHECKOUT = readFileSync(
  join(raiz, "waiter/routes/WaiterCheckout.tsx"),
  "utf8",
);
const PT = readFileSync(join(raiz, "i18n/locales/parts/pt-BR.waiter.ts"), "utf8");
const EN = readFileSync(join(raiz, "i18n/locales/parts/en-US.waiter.ts"), "utf8");

/**
 * O VALOR NO CAMPO É DO GARÇOM, e o botão nunca cobra contra outra conta.
 *
 * O defeito: `useEffect(..., [bill?.id, remaining])` reescrevia o campo a cada
 * mudança do restante. O cliente entrega R$ 200 numa conta de R$ 137,40, o
 * garçom digita 200,00, e nesse instante o app volta ao foco (ele foi até a
 * maquininha) ou outro operador lança um item: o efeito troca o campo pelo
 * novo restante. Ele aperta Registrar achando que cobra 200 — e o troco que
 * devolve sai errado.
 *
 * Não sobrescrever é NECESSÁRIO MAS NÃO SUFICIENTE. A mutação lê o `remaining`
 * VIVO no clique (`Math.min(registeredAmountCents, remaining)` e a recusa de
 * valor acima do restante), e o próprio rótulo do botão já re-renderizou com o
 * número novo. Preservar o campo e deixar a CTA viva só troca "o valor sumiu"
 * por "o valor foi aplicado contra um estado que ele nunca viu". Por isso o
 * aviso BLOQUEIA a ação em vez de ser texto decorativo.
 *
 * Cobre de graça o retarget silencioso de quinhão: quando outro aparelho quita
 * a divisão selecionada, `effectiveBillSplitId` cai para `unpaidSplits[0]` e o
 * pagamento passaria a mirar a parte de OUTRA pessoa sem aviso nenhum. Como o
 * `remaining` muda junto, a mesma guarda pega esse caso.
 */

/**
 * UM EFEITO ANCORA A TELA. NUNCA DOIS.
 *
 * Este teste congelava a forma ANTERIOR — dois efeitos, `seededBillIdRef` e
 * `[tableSession?.id]` — e passou verde enquanto o campo de valor nascia
 * VAZIO em producao. As duas regras que ele exigia estavam escritas e
 * corretas; o que ninguem escreveu foi que `GET /api/tables` traz a conta
 * EMBUTIDA na sessao, entao os dois efeitos disparavam no MESMO commit e o de
 * reset apagava a semeadura do de cima. Nenhuma dependencia mudava depois, e
 * nenhum voltava a rodar: CTA cinza no caminho do dinheiro.
 *
 * O que se exige agora e ESTRUTURAL — existir uma unica decisao — e o
 * comportamento dela vive em `waiter-checkout-anchor.test.mjs`, que simula a
 * sequencia real. Um contrato de texto-fonte nao consegue ver dois efeitos se
 * desfazendo; por isso ele deixa de ser a unica prova desta area.
 */
test("uma unica decisao ancora sessao, conta e valor", () => {
  assert.match(
    CHECKOUT,
    /anchorRef\s*=\s*useRef<CheckoutAnchor>\(EMPTY_CHECKOUT_ANCHOR\)/,
    "`anchorRef` sumiu: a tela voltou a guardar sessao e conta em refs separados, que foi como um efeito passou a desfazer o outro",
  );
  assert.match(
    CHECKOUT,
    /nextCheckoutAnchor\(anchorRef\.current, \{[\s\S]{0,240}sessionId: tableSession\?\.id \?\? null,[\s\S]{0,120}billId: bill\?\.id \?\? null,/,
    "o efeito parou de consultar `nextCheckoutAnchor` com a sessao E a conta juntas",
  );

  // A decisao e uma so: um efeito, com os tres sinais nas deps.
  const efeitos = CHECKOUT.match(/\}, \[[^\]]*tableSession\?\.id[^\]]*\]\)/g) ?? [];
  assert.equal(
    efeitos.length,
    1,
    `ha ${efeitos.length} efeitos guardados por \`tableSession?.id\`; com mais de um eles voltam a disputar o mesmo estado no mesmo commit (${JSON.stringify(efeitos)})`,
  );
  assert.match(
    efeitos[0],
    /\[tableSession\?\.id, bill\?\.id, remaining\]/,
    "o efeito de ancoragem perdeu uma das tres entradas da decisao",
  );

  // As duas acoes que a decisao pode mandar executar continuam ligadas.
  assert.match(
    CHECKOUT,
    /if \(decision\.seedCents !== null\) \{\s*setAmountText\(amountToInput\(decision\.seedCents\)\);\s*setSeededRemaining\(decision\.seedCents\);/,
    "a tela parou de semear o campo com o valor que a decisao mandou: a CTA nasce cinza",
  );
  assert.match(
    CHECKOUT,
    /\} else if \(decision\.clearAmount\) \{\s*setAmountText\(""\);\s*setSeededRemaining\(null\);/,
    "trocar para uma mesa sem conta mantem o valor digitado da mesa anterior no campo",
  );
  assert.match(
    CHECKOUT,
    /if \(decision\.resetSession\) \{[\s\S]{0,400}setReceipt\(null\);[\s\S]{0,400}setReleaseComplete\(false\)/,
    "trocar de mesa parou de limpar o recibo e a liberacao da mesa anterior",
  );
});

test("so acao explicita do garcom re-semeia o campo", () => {
  // `seedAmount` reancora o campo E o restante observado. Os atalhos de valor
  // e a escolha de quinhao sao intencao do usuario e devem passar por ele.
  assert.match(
    CHECKOUT,
    /const seedAmount = \(cents: number\) => \{\s*setAmountText\(amountToInput\(cents\)\);\s*setSeededRemaining\(remaining\);/,
    "`seedAmount` mudou de forma: ele precisa reancorar o restante observado junto com o texto, senao a faixa de conta alterada nasce sozinha",
  );
  for (const gatilho of [
    /onClick=\{\(\) => seedAmount\(remaining\)\}/,
    /seedAmount\(Math\.max\(1, Math\.ceil\(remaining \/ 2\)\)\)/,
    /onClick=\{\(\) => seedAmount\(item\.value\)\}/,
  ]) {
    assert.match(
      CHECKOUT,
      gatilho,
      `um atalho de valor deixou de passar por seedAmount (${gatilho}); ele reescreveria o campo sem reancorar o restante e a CTA nasceria travada`,
    );
  }

  // Escolher o quinhao tambem e acao explicita.
  assert.match(
    CHECKOUT,
    /setBillSplitId\(split\.id\);\s*setAmountText\(amountToInput\(split\.remainingCents\)\);\s*setSeededRemaining\(split\.remainingCents\)/,
    "escolher a parte da conta parou de re-semear o campo com o restante daquela parte",
  );

  // Depois de um pagamento bem-sucedido o proprio garcom moveu a conta: a
  // reancoragem aqui e o que impede a proxima cobranca de nascer bloqueada.
  assert.match(
    CHECKOUT,
    /setAmountText\(amountToInput\(nextRemaining\)\);\s*setSeededRemaining\(nextRemaining\)/,
    "o sucesso do pagamento parou de reancorar o restante observado",
  );

  /*
   * "Continuar recebimento" TAMBEM re-semeia, e isso nao e detalhe.
   *
   * `pay.onSuccess` ancora no restante da CONTA INTEIRA (`nextRemaining`), mas
   * na tela de cobranca de uma conta DIVIDIDA o alvo e o restante do QUINHAO —
   * dois numeros legitimamente diferentes. Sem reancorar na volta do recibo, a
   * tela nasceria com a faixa "a conta mudou" e a CTA travada logo apos um
   * pagamento parcial que correu bem.
   */
  assert.match(
    CHECKOUT,
    /seedAmount\(remaining\);\s*setReceipt\(null\)/,
    "voltar do recibo para continuar recebendo parou de reancorar o campo; numa conta dividida isso trava a CTA sem motivo",
  );
});

test("conta alterada BLOQUEIA o registro em vez de so avisar", () => {
  assert.match(
    CHECKOUT,
    /const remainingChanged =\s*seededRemaining !== null && seededRemaining !== remaining/,
    "a deteccao de conta alterada sumiu",
  );

  // O aviso tem de estar no `disabled` da CTA. Sem isso o garcom le a faixa,
  // toca em Registrar do mesmo jeito, e o valor e aplicado contra o estado
  // novo em silencio.
  const cta = /<div className="wt-actions wt-actions-fixed">[\s\S]*?onClick=\{\(\) => pay\.mutate\([^)]*\)\}/.exec(
    CHECKOUT,
  );
  assert.ok(cta, "a CTA de registrar pagamento nao foi encontrada");
  assert.match(
    cta[0],
    /remainingChanged \|\|/,
    "`remainingChanged` saiu do `disabled` da CTA: a faixa vira decoracao e o pagamento volta a ser aplicado contra uma conta que o garcom nunca viu",
  );

  // E a faixa precisa oferecer a saida, senao o bloqueio vira beco.
  assert.match(
    CHECKOUT,
    /\{remainingChanged && \([\s\S]*?role="alert"[\s\S]*?waiter\.checkout\.remainingChanged[\s\S]*?onClick=\{\(\) => seedAmount\(remaining\)\}[\s\S]*?waiter\.checkout\.useNewRemaining/,
    "a faixa de conta alterada perdeu o texto de alerta ou o botao que aceita o novo valor — bloquear sem oferecer saida e beco sem saida",
  );
});

test("as frases novas existem nos DOIS catalogos", () => {
  // O i18n do garcom vive em dois arquivos `parts/`, e trabalho anterior nesta
  // area ja regrediu por tocar so um deles.
  for (const [rotulo, catalogo] of [
    ["pt-BR", PT],
    ["en-US", EN],
  ]) {
    for (const chave of ["remainingChanged", "useNewRemaining"]) {
      assert.match(
        catalogo,
        new RegExp(`${chave}:`),
        `a chave waiter.checkout.${chave} falta no catalogo ${rotulo}`,
      );
    }
    assert.match(
      catalogo,
      /remainingChanged:\s*\n?\s*"[^"]*\{\{amount\}\}/,
      `${rotulo}: remainingChanged precisa interpolar {{amount}}, senao o garcom nao sabe qual e o novo restante`,
    );
  }
});
