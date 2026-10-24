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

const read = (relativePath) =>
  readFile(new URL(relativePath, import.meta.url), "utf8");

const [
  modal,
  lifecycle,
  modalStyles,
  customers,
  customerStyles,
  reservations,
  admin,
  modifiers,
  modifierStyles,
  waiterSheet,
  waiterStyles,
  platform,
  platformStyles,
] = await Promise.all([
  read("../ui/components/Modal.tsx"),
  read("../ui/dialog-lifecycle.ts"),
  read("../ui/components.css"),
  read("../components/customers/CustomersCenter.tsx"),
  read("../customers.css"),
  read("../components/reservations/ReservationsCenter.tsx"),
  read("../components/admin/AdminCenter.tsx"),
  read("../components/modifiers/ModifierGroupsCenter.tsx"),
  read("../components/modifiers/modifier-dialog.css"),
  read("../waiter/components/ModifierSheet.tsx"),
  // REAPONTADO em 2026-08: `waiter/waiter.css` e folha morta (nenhum modulo a
  // importa). O app do garcom carrega `waiter-v3.css` — ver `WaiterApp.tsx`.
  read("../waiter/waiter-v3.css"),
  read("../pages/PlatformAccountsPage.tsx"),
  read("../pages/platform-accounts.css"),
]);

test("design-system modal owns the complete dialog lifecycle", () => {
  assert.match(modal, /import \{ useDialogLifecycle \}/);
  assert.match(lifecycle, /export function useDialogLifecycle/);
  assert.match(lifecycle, /document\.body\.style\.overflow = "hidden"/);
  assert.match(lifecycle, /event\.key === "Escape"/);
  assert.match(lifecycle, /event\.key !== "Tab"/);
  assert.match(lifecycle, /event\.shiftKey && activeElement === first/);
  assert.match(
    lifecycle,
    /previouslyFocused\.focus\(\{ preventScroll: true \}\)/,
  );
  assert.match(modal, /role="dialog"/);
  assert.match(modal, /aria-modal="true"/);
  assert.match(modal, /aria-labelledby=\{titleId\}/);
  assert.match(modalStyles, /grid-template-rows:\s*auto minmax\(0, 1fr\) auto/);
  assert.match(
    modalStyles,
    /max-height:\s*min\(920px, calc\(100dvh - 24px\)\)/,
  );
  assert.match(modalStyles, /overscroll-behavior:\s*contain/);
});

test("customer, reservation and admin forms use the shared modal primitive", () => {
  for (const source of [customers, reservations, admin]) {
    assert.match(source, /import \{ Modal \}/);
    assert.match(source, /<Modal/);
    assert.doesNotMatch(source, /className="cust-modal-backdrop"/);
    assert.match(source, /bodyClassName="cust-modal-ds-body"/);
    assert.match(source, /footerClassName="cust-modal-ds-foot"/);
  }

  assert.match(reservations, /form=\{formId\}/);
  assert.match(admin, /form=\{formId\}/);
  assert.match(customers, /form=\{formId\}/);
  // D1: o ds-Modal portalado carrega o escopo V2 no próprio backdrop e os
  // estilos consomem tokens --ros-* diretos — sem shim local de --accent.
  assert.match(modal, /data-ui-version="2"/);
  assert.doesNotMatch(customerStyles, /--accent:\s*var\(--ros-brand/);
  assert.match(
    customerStyles,
    /\.cust-modal-v2\.ds-modal\s*\{[\s\S]*?width:\s*min\(640px, 100%\)/,
  );
});

test("modifier and waiter dialogs keep actions outside their scrollable bodies", () => {
  assert.match(modifiers, /className="modifier-dialog-v2"/);
  assert.match(modifiers, /form=\{modifierFormId\}/);
  assert.match(modifiers, /chromeless/);
  assert.match(
    modifierStyles,
    /max-height:\s*min\(820px, calc\(100dvh - 24px\)\)/,
  );

  assert.match(waiterSheet, /<Modal/);
  assert.match(waiterSheet, /footerClassName="wt-sheet-foot"/);
  assert.match(waiterSheet, /aria-pressed=\{on\}/);
  // RE-DERIVADO junto com o reapontamento: a folha viva nao monta a folha do
  // garcom como grid de tres linhas — ela poe teto na folha, `overflow: hidden`
  // nela e a rolagem no corpo. A garantia protegida e a mesma de sempre: o
  // rodape com o botao Adicionar NAO rola junto com a lista de opcoes.
  assert.match(
    waiterStyles,
    /\.wt-sheet-dialog,\s*\n\.wt-transfer-sheet\s*\{[^}]*max-height:\s*min\(88dvh, 48rem\)/,
    "a folha do garcom perdeu o teto de altura e passaria da tela",
  );
  assert.match(
    waiterStyles,
    /\.wt-sheet-body,\s*\n\.wt-transfer-body\s*\{[^}]*overflow-y:\s*auto/,
    "o corpo da folha do garcom deixou de ser a regiao rolante",
  );
  assert.match(
    waiterStyles,
    /\.wt-sheet-foot,\s*\n\.wt-transfer-sheet > footer\s*\{[^}]*border-top:/,
    "o rodape da folha do garcom perdeu a separacao do conteudo que rola por baixo",
  );
});

test("platform tenant content is a page with browser navigation; secret dialogs keep the shared primitive", async () => {
  assert.doesNotMatch(
    platform,
    /createPortal|tenantDrawerRef|pc-drawer-scroll/,
  );
  assert.match(platform, /id="pa-main"/);
  assert.match(platform, /ref=\{heading\} tabIndex=\{-1\}/);
  assert.match(platform, /className="pa-client-nav"/);
  assert.match(platform, /data-ui-version="2"/);
  assert.match(platformStyles, /\.pa-client-layout/);
  const people = await read("../pages/PlatformPeoplePage.tsx");
  assert.match(people, /<Modal/);
  assert.match(people, /<ConfirmDialog/);
  const activity = await read("../pages/PlatformActivityPage.tsx");
  assert.match(activity, /useDialogLifecycle\(universeRef/);
  assert.match(activity, /role="dialog"\s+aria-modal="true"/);
});
