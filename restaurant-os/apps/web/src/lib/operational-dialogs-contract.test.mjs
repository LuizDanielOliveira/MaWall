import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relativePath) =>
  readFile(new URL(relativePath, import.meta.url), "utf8");

const [
  lifecycle,
  cash,
  inventory,
  delivery,
  intake,
  documentPreview,
  courierOperations,
  settlementModal,
  tableOperation,
  appStyles,
  documentStyles,
] = await Promise.all([
  read("../ui/dialog-lifecycle.ts"),
  read("../components/cash/CashDialogs.tsx"),
  read("../components/inventory/InventoryDialogs.tsx"),
  read("../components/delivery/NewDeliveryModal.tsx"),
  read("../components/orders/NewOrderIntakeModal.tsx"),
  read("../components/documents/DocumentPreviewModal.tsx"),
  read("../components/delivery/CourierOperationsModal.tsx"),
  read("../components/delivery/DeliverySettlementModal.tsx"),
  read("../components/table-action/TableOperationModal.tsx"),
  read("../styles.css"),
  read("../documents.print.css"),
]);

test("specialized dialogs use the shared topmost lifecycle", () => {
  assert.match(lifecycle, /const activeDialogs: HTMLElement\[\] = \[\]/);
  assert.match(lifecycle, /bodyScrollLocks \+= 1/);
  assert.match(lifecycle, /const dialogRestoreTargets = new WeakMap/);
  assert.match(lifecycle, /event\.stopPropagation\(\)/);
  assert.match(lifecycle, /event\.shiftKey && activeElement === first/);
  assert.match(lifecycle, /previouslyFocused\.focus\(\{ preventScroll: true \}\)/);
  assert.match(lifecycle, /fallbackFocus\.focus\(\{ preventScroll: true \}\)/);

  /*
   * A CAMADA ABERTA E PUBLICA, E O BOTAO FLUTUANTE OBEDECE.
   *
   * O botao da Sinapse vive no AppShell e so enxergava os overlays do proprio
   * shell (`backgroundBlocked`). Toda superficie portalada para o `<body>` —
   * operacao de mesa, caixa, inventario, documentos — ficava fora do radar
   * dele, e o circulo seguia pintado sobre o carrinho, sobre "Enviar para a
   * producao" e sobre o checkout. O `inert`/`aria-hidden` que ele ja tinha
   * cobria teclado e leitor de tela; nao cobria o pixel.
   *
   * Marcar a raiz aqui, onde a contagem de camadas ja mora, faz QUALQUER
   * camada recolher o botao sem precisar avisar o shell.
   */
  assert.match(
    lifecycle,
    /document\.documentElement\.dataset\.overlayOpen = "true"/,
  );
  assert.match(
    lifecycle,
    /delete document\.documentElement\.dataset\.overlayOpen/,
  );

  for (const source of [cash, inventory, delivery, intake, documentPreview]) {
    assert.match(source, /import \{ createPortal \} from "react-dom"/);
    assert.match(source, /useDialogLifecycle\(/);
    assert.match(source, /return createPortal\(/);
    assert.match(source, /role="dialog"/);
    assert.match(source, /aria-modal="true"/);
    assert.match(source, /aria-labelledby=\{/);
    assert.match(source, /aria-describedby=\{/);
    assert.match(source, /tabIndex=\{-1\}/);
    assert.match(source, /data-ui-version="2"/);
  }
});

test("cash and inventory dialogs keep chrome fixed around a scroll region", () => {
  assert.match(cash, /className="cash-dialog-body"/);
  assert.match(inventory, /className="inventory-dialog-body"/);
  assert.match(
    appStyles,
    /\.cash-dialog\s*\{[\s\S]*?grid-template-rows:\s*auto minmax\(0, 1fr\)[\s\S]*?100dvh/,
  );
  assert.match(
    appStyles,
    /\.inventory-dialog\s*\{[\s\S]*?grid-template-rows:\s*auto minmax\(0, 1fr\)[\s\S]*?100dvh/,
  );
  assert.match(appStyles, /\.cash-dialog-body\s*\{[\s\S]*?overflow:\s*auto/);
  assert.match(appStyles, /\.inventory-dialog-body\s*\{[\s\S]*?overflow:\s*auto/);
  assert.match(appStyles, /\.cash-form footer\s*\{[\s\S]*?position:\s*sticky/);
  assert.match(appStyles, /\.inventory-form footer\s*\{[\s\S]*?position:\s*sticky/);
});

test("order intake and delivery have an initial target and viewport-safe body", () => {
  assert.match(delivery, /data-autofocus/);
  assert.match(intake, /data-autofocus/);
  assert.match(
    appStyles,
    /\.ndl-modal\s*\{[^}]*max-height:\s*min\(900px, calc\(100dvh - 40px\)\)/,
  );
  assert.match(appStyles, /\.ndl-body\s*\{[^}]*min-height:\s*0[^}]*overflow-y:\s*auto/);
  assert.match(appStyles, /\.ndl-foot\s*\{[^}]*flex:\s*0 0 auto/);
  assert.match(appStyles, /\.order-channel-body\s*\{[^}]*min-height:\s*0[^}]*overflow-y:\s*auto/);
});

test("document preview owns Escape above the table-operation layer", () => {
  assert.match(documentPreview, /useDialogLifecycle\(dialogRef, onClose\)/);
  assert.match(documentPreview, /data-autofocus/);
  assert.match(documentStyles, /\.doc-modal-backdrop\s*\{[\s\S]*?z-index:\s*3600/);
  assert.match(
    documentStyles,
    /\.doc-modal\s*\{[\s\S]*?max-height:\s*min\(900px, calc\(100dvh - 24px\)\)/,
  );
  assert.match(documentStyles, /\.doc-modal-scroll\s*\{[\s\S]*?min-height:\s*0[\s\S]*?overflow:\s*auto/);
  assert.match(documentStyles, /\.doc-modal-toolbar\s*\{[\s\S]*?flex:\s*0 0 auto/);
});

// Um <details> FECHADO nao esconde os filhos como `display:none`: no Chromium o
// conteudo fica em ::details-content com content-visibility:hidden, que preserva
// geometria (o elemento continua medivel e o click() continua disparando) mas
// RECUSA foco. Um gatilho de dialogo ali dentro abre a previa sem nunca ter
// recebido foco, e ao fechar nao ha para onde voltar — o operador perde o lugar
// no <body>. Estas asserções travam os dois lados da correcao.
test("nested document triggers stay focusable and focus restore is verified", () => {
  assert.match(tableOperation, /<details className="salon-docs-panel" open>/);
  assert.match(lifecycle, /function isInsideCollapsedDetails/);
  assert.match(lifecycle, /details:not\(\[open\]\)/);
  assert.match(lifecycle, /!isInsideCollapsedDetails\(element\)/);
  assert.match(lifecycle, /document\.activeElement !== document\.body/);
  assert.match(
    lifecycle,
    /const landed = \(candidate: HTMLElement \| null\) =>\s*Boolean\(candidate\?\.contains\(document\.activeElement\)\)/,
  );
  assert.match(lifecycle, /!landed\(previouslyFocused\) && fallbackFocus\?\.isConnected/);
  assert.match(
    lifecycle,
    /activeDialogs\[activeDialogs\.length - 1\]\?\.focus\(\{ preventScroll: true \}\)/,
  );
});

test("screen-reader-only dialog descriptions never enter the visual layout", () => {
  assert.match(documentPreview, /className="sr-only"/);
  assert.match(
    appStyles,
    /\.sr-only\s*\{[\s\S]*?position:\s*absolute\s*!important[\s\S]*?width:\s*1px\s*!important[\s\S]*?clip:\s*rect\(0, 0, 0, 0\)\s*!important/,
  );
});

test("delivery operations and settlement share portal lifecycle and fixed chrome", () => {
  // O acerto mora no proprio arquivo desde o 5.4 (chunk carregado no clique).
  for (const source of [courierOperations, settlementModal]) {
    assert.match(source, /import \{ createPortal \} from ['"]react-dom['"]/);
    assert.match(source, /useDialogLifecycle\(/);
    assert.match(source, /return createPortal\(/);
    assert.match(source, /role="dialog"/);
    assert.match(source, /aria-modal="true"/);
    assert.match(source, /aria-labelledby=/);
    assert.match(source, /aria-describedby=/);
    assert.match(source, /tabIndex=\{-1\}/);
    assert.match(source, /data-ui-version="2"/);
    assert.match(source, /data-autofocus/);
  }

  assert.match(courierOperations, /className="rd-modal-scroll"/);
  assert.match(settlementModal, /className="rd-settlement-body"/);
  assert.match(
    appStyles,
    /\.rd-modal\s*\{[^}]*grid-template-rows:\s*auto auto minmax\(0, 1fr\)[^}]*100dvh[^}]*overflow:\s*hidden/,
  );
  assert.match(appStyles, /\.rd-modal-scroll\s*\{[^}]*min-height:\s*0[^}]*overflow:\s*auto/);
  assert.match(
    appStyles,
    /\.rd-settlement\s*\{[^}]*grid-template-rows:\s*auto minmax\(0, 1fr\) auto[^}]*100dvh[^}]*overflow:\s*hidden/,
  );
  assert.match(appStyles, /\.rd-settlement-body\s*\{[^}]*min-height:\s*0[^}]*overflow-y:\s*auto/);
  assert.match(appStyles, /\.rd-settlement > footer\s*\{[^}]*border-top:/);
});
