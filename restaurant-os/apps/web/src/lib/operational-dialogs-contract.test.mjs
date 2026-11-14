import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { rolagensProibidas } from "./test-support/novo-pedido-rolagem.mjs";

const read = (relativePath) =>
  readFile(new URL(relativePath, import.meta.url), "utf8");

const [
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
  intakeStyles,
  intakeCatalog,
  intakeCart,
] = await Promise.all([
  read("../components/cash/CashDialogs.tsx"),
  read("../components/inventory/InventoryDialogs.tsx"),
  // A entrega vive no "Novo pedido" (W3): o passo de cliente e endereco.
  read("../features/novo-pedido/entrega/ClienteEntrega.tsx"),
  read("../features/novo-pedido/NovoPedidoModal.tsx"),
  read("../components/documents/DocumentPreviewModal.tsx"),
  read("../components/delivery/CourierOperationsModal.tsx"),
  read("../components/delivery/DeliverySettlementModal.tsx"),
  read("../components/table-action/TableOperationModal.tsx"),
  read("../styles.css"),
  read("../documents.print.css"),
  read("../features/novo-pedido/novo-pedido.css"),
  read("../features/novo-pedido/ui/Catalog.tsx"),
  // A Sacola e as linhas dela (`SacolaLinha.tsx`, separadas em 68c3d23b1): um
  // texto so, para a varredura nao encolher quando um pedaco muda de arquivo.
  Promise.all([read("../features/novo-pedido/ui/Sacola.tsx"), read("../features/novo-pedido/ui/SacolaLinha.tsx")]).then((parts) => parts.join("\n")),
]);

/*
 * O CICLO COMPARTILHADO SAIU DAQUI (auditoria de testes, item 12, fase 2,
 * continuacao): a pilha de camadas, o Escape so na de cima (sem subir ate a
 * window), o Tab que da a volta pulando o `<details>` fechado, o foco inicial
 * no alvo marcado e a devolucao conferida do foco sao executados em
 * `dialog-lifecycle.behavior.test.mjs`; a trava de rolagem e o
 * `data-overlay-open` da raiz, em `body-scroll-lock.behavior.test.mjs`. Fica
 * a FIACAO de cada dialogo especializado (portal, papel, rotulos, alvo de
 * foco) e a geometria das folhas, que o jsdom nao mede.
 */
test("specialized dialogs use the shared topmost lifecycle", () => {
  for (const source of [cash, inventory, intake, documentPreview]) {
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
  assert.match(
    appStyles,
    /\.inventory-dialog-body\s*\{[\s\S]*?overflow:\s*auto/,
  );
  assert.match(appStyles, /\.cash-form footer\s*\{[\s\S]*?position:\s*sticky/);
  assert.match(
    appStyles,
    /\.inventory-form footer\s*\{[\s\S]*?position:\s*sticky/,
  );
});

test("order intake and delivery have an initial target and viewport-safe body", async () => {
  // Entrega (W3): o passo 1 abre no telefone (o cliente salvo aparece ali).
  assert.match(delivery, /id="np-phone"[\s\S]{0,120}data-autofocus=""/);
  // O "Novo pedido" (08/11/2026) abre na busca do cardapio (balcao) ou no
  // nome de quem vem buscar (retirada): o alvo inicial mora nas pecas dele.
  assert.match(intakeCatalog, /id="np-search"\s*data-autofocus=/);
  assert.match(intakeCart, /id="np-who-name"\s*data-autofocus=/);
  assert.match(
    appStyles,
    /\.ndl-modal\s*\{[^}]*max-height:\s*min\(900px, calc\(100dvh - 40px\)\)/,
  );
  assert.match(
    appStyles,
    /\.ndl-body\s*\{[^}]*min-height:\s*0[^}]*overflow-y:\s*auto/,
  );
  assert.match(appStyles, /\.ndl-foot\s*\{[^}]*flex:\s*0 0 auto/);
  /*
   * O "Novo pedido" NAO rola por dentro (regra do dono): a moldura ocupa a
   * janela toda com 16 px de margem (Quadro do cardapio, o dono em
   * 11/11/2026; teto de 1560 x 940 so em tela muito alta) e o corpo esconde
   * o que sobra. Vale para TODA folha do modal (o quadro, o cardapio, a
   * entrega, a mesa), com a lista branca da Comanda viva (decisao 1 do dono,
   * 13/11/2026): so o cardapio, o trilho, os sabores e as linhas da comanda
   * rolam, e so na vertical (`test-support/novo-pedido-rolagem.mjs`).
   */
  assert.match(
    intakeStyles,
    /\.np-modal\.ds-modal\s*\{[^}]*width:\s*calc\(100vw - 32px\)[^}]*height:\s*calc\(100dvh - 32px\)[^}]*overflow:\s*hidden/,
  );
  assert.match(
    intakeStyles,
    /@media \(min-height: 1200px\)\s*\{\s*\.np-modal\.ds-modal\[data-mode="wide"\]\s*\{[^}]*width:\s*min\(calc\(100vw - 32px\), 1560px\)[^}]*height:\s*min\(calc\(100dvh - 32px\), 940px\)/,
  );
  assert.match(intakeStyles, /\.np-col\s*\{[^}]*min-height:\s*0[^}]*overflow:\s*hidden/);
  const sheets = (await readdir(new URL("../features/novo-pedido/", import.meta.url), { recursive: true })).filter((name) => name.endsWith(".css"));
  assert.ok(sheets.length >= 4, "as folhas do modal: " + sheets.join(", "));
  for (const sheet of sheets) {
    assert.deepEqual(rolagensProibidas(await read(`../features/novo-pedido/${sheet.replaceAll("\\", "/")}`)), [], sheet);
  }
});

test("document preview owns Escape above the table-operation layer", () => {
  assert.match(documentPreview, /useDialogLifecycle\(dialogRef, onClose\)/);
  assert.match(documentPreview, /data-autofocus/);
  assert.match(
    documentStyles,
    /\.doc-modal-backdrop\s*\{[\s\S]*?z-index:\s*3600/,
  );
  assert.match(
    documentStyles,
    /\.doc-modal\s*\{[\s\S]*?max-height:\s*min\(900px, calc\(100dvh - 24px\)\)/,
  );
  assert.match(
    documentStyles,
    /\.doc-modal-scroll\s*\{[\s\S]*?min-height:\s*0[\s\S]*?overflow:\s*auto/,
  );
  assert.match(
    documentStyles,
    /\.doc-modal-toolbar\s*\{[\s\S]*?flex:\s*0 0 auto/,
  );
});

// Um <details> FECHADO nao esconde os filhos como `display:none`: no Chromium o
// conteudo fica em ::details-content com content-visibility:hidden, que preserva
// geometria (o elemento continua medivel e o click() continua disparando) mas
// RECUSA foco. Um gatilho de dialogo ali dentro abre a previa sem nunca ter
// recebido foco, e ao fechar nao ha para onde voltar — o operador perde o lugar
// no <body>. Estas asserções travam os dois lados da correcao.
test("nested document triggers live in a panel that is born open", () => {
  assert.match(tableOperation, /<details className="salon-docs-panel" open>/);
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
  assert.match(
    appStyles,
    /\.rd-modal-scroll\s*\{[^}]*min-height:\s*0[^}]*overflow:\s*auto/,
  );
  assert.match(
    appStyles,
    /\.rd-settlement\s*\{[^}]*grid-template-rows:\s*auto minmax\(0, 1fr\) auto[^}]*100dvh[^}]*overflow:\s*hidden/,
  );
  assert.match(
    appStyles,
    /\.rd-settlement-body\s*\{[^}]*min-height:\s*0[^}]*overflow-y:\s*auto/,
  );
  assert.match(appStyles, /\.rd-settlement > footer\s*\{[^}]*border-top:/);
});
