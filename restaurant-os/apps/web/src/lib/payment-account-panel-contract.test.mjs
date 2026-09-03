import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Painel da conta que recebe: dizer a verdade sem desligar nada.
 *
 * Nenhum pagamento e desligado aqui. O que muda e o que a tela AFIRMA: cracha
 * que nao diz "Recebendo" sobre conta de teste nem sobre autorizacao vencida,
 * "o Pix credita a conta abaixo" so quando a loja oferece Pix, confirmacao
 * antes de trocar a conta, retorno do provedor cruzado com o estado real.
 */
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const panel = read("../components/settings/PaymentAccountPanel.tsx");
const css = read("../components/settings/payment-account-panel.css");
const api = read("./api.ts");
const ptBR = read("../i18n/locales/parts/pt-BR.settings.ts");
const enUS = read("../i18n/locales/parts/en-US.settings.ts");
const service = read("../../../../services/api/src/payments/mercadopago-oauth.service.ts");
const controller = read("../../../../services/api/src/payments/mercadopago-oauth.controller.ts");

test("o cracha muda com sandbox e com autorizacao vencida; nunca verde nesses dois", () => {
  assert.match(panel, /classe: "sandbox_linked", chave: "VINCULADA_SANDBOX", ok: false/);
  assert.match(panel, /classe: "vencida", chave: "VINCULADA_VENCIDA", ok: false/);
  assert.match(css, /\.pac__badge--vencida \{/);
  assert.match(css, /\.pac__badge--sandbox_linked \{/);
  assert.match(panel, /explain\.VINCULADA_SANDBOX/);
});

test("'conta vinculada' e 'Pix oferecido' sao perguntas diferentes: o painel le o storefront", () => {
  assert.match(api, /storefront: \{\s*pixMode: "disabled" \| "offered" \| "required";\s*cardOffered: boolean;\s*\} \| null;/);
  assert.match(service, /private async storefrontOffer\(/);
  assert.match(service, /resolveOnlinePixMode\(\{/);
  assert.match(service, /resolveOnlineCardPolicy\(\{/);
  assert.match(panel, /storefront\?\.pixMode === "disabled"/);
  assert.match(panel, /!storefront\.cardOffered/);
});

test("trocar a conta que recebe pede confirmacao mostrando a conta atual; o botao nao dispara direto", () => {
  assert.match(panel, /setConfirmandoTroca\(\(v\) => !v\)/);
  assert.match(panel, /relink\.body", \{\s*account: status\.accountRef \?\? "—",\s*\}/);
  assert.doesNotMatch(
    panel,
    /className="pac__btn pac__btn--primary"\s+disabled=\{emTrabalho\}\s+onClick=\{\(\) => vincular\.mutate\(\)\}\s*>\s*<ExternalLink/,
    "o botao primario nao pode redirecionar o dinheiro em um clique quando ja ha conta",
  );
});

test("suspensa: sem botao na tela e recusa com codigo no servidor, antes de qualquer escrita", () => {
  assert.match(panel, /situacao !== "SUSPENSA" \? \(/);
  assert.match(service, /\| 'ACCOUNT_SUSPENDED';/);
  assert.match(service, /if \(existente\?\.status === 'SUSPENDED'\) \{/);
  assert.match(controller, /code: 'MERCADOPAGO_ACCOUNT_SUSPENDED'/);
  assert.match(panel, /MERCADOPAGO_ACCOUNT_SUSPENDED/);
});

test("retorno do provedor: renderizado antes do ramo de falha de carga e cruzado com status.linked", () => {
  const avisos = panel.indexOf("const avisos = (");
  const earlyReturn = panel.indexOf("if (consulta.isError || !consulta.data) {");
  assert.ok(avisos !== -1 && earlyReturn !== -1 && avisos < earlyReturn);
  assert.match(panel, /retornoDoProvedor === "vinculado" && consulta\.data\?\.linked/);
  assert.match(panel, /callback\.linkedUnverified/);
});

test("desvincular: aria-expanded/controls, foco no motivo, maquininha invalidada, aviso listando as tres formas", () => {
  assert.match(panel, /aria-expanded=\{confirmandoDesvinculo\}/);
  assert.match(panel, /aria-controls="pac-unlink-confirm"/);
  assert.match(panel, /id="pac-unlink-confirm"/);
  assert.match(panel, /motivoRef\.current\?\.focus\(\)/);
  assert.equal((panel.match(/queryKey: \["payment-terminals"\]/g) ?? []).length, 2);
  assert.match(ptBR, /Pix no link, cartão no link e a maquininha Point/);
  assert.match(enUS, /Pix in the link, card in the link and the Point terminal/);
});

test("pendente nao e vinculo: cancelar em vez de desvincular, e o servidor apaga a linha que nunca ativou", () => {
  assert.match(panel, /status\.state === "PENDING_AUTHORIZATION" \? \(/);
  assert.match(panel, /actions\.cancelPending/);
  // O `where` e literal (tenantId, branchId, provider) e nao um spread: o
  // portao de escopo por tenant so enxerga a chave escrita no proprio objeto.
  assert.match(service, /paymentProviderAccount\.deleteMany\(\{\s*where: \{\s*tenantId: input\.tenantId,\s*branchId: input\.branchId,\s*provider: MERCADOPAGO_PROVIDER,\s*status: 'PENDING_AUTHORIZATION',\s*authorizedAt: null,\s*externalAccountRef: null,/);
});

test("vence hoje tem frase propria; plural pelo i18next; frescor e cadencia iguais ao painel vizinho", () => {
  assert.match(panel, /status\.renewalDueInDays === 0/);
  assert.match(panel, /renewal\.soon", \{\s*count: status\.renewalDueInDays \?\? 0,/);
  assert.match(panel, /refetchInterval: 150_000/);
  assert.match(panel, /consulta\.dataUpdatedAt/);
  for (const key of ["soon_one", "soon_other", "today", "linkedUnverified", "opening", "cancelPending", "working", "done", "suspended", "updatedAt", "VINCULADA_SANDBOX", "VINCULADA_VENCIDA", "pixOff", "cardOff", "name"]) {
    assert.match(ptBR, new RegExp(`^\\s+${key}:`, "m"), `pt-BR sem ${key}`);
    assert.match(enUS, new RegExp(`^\\s+${key}:`, "m"), `en-US sem ${key}`);
  }
  assert.doesNotMatch(ptBR, /dia\(s\)/);
});
