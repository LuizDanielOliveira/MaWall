import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relativePath) =>
  readFile(new URL(relativePath, import.meta.url), "utf8");

/**
 * REAPONTADO em 2026-08 de `waiter/waiter.css` (folha morta, que nenhum modulo
 * importa) para `waiter/waiter-v3.css`, que e a folha que `WaiterApp.tsx`
 * carrega. As assercoes de geometria foram RE-DERIVADAS: a folha viva nao usa
 * `grid-template-rows` nem `max-height: min(760px, calc(100dvh - 12px))` —
 * ela limita a folha inteira e da a rolagem ao corpo. O que o contrato protege
 * continua o mesmo: cabecalho e rodape fixos, miolo rolante, e a folha nunca
 * maior que a tela.
 */
const [detail, styles] = await Promise.all([
  read("../waiter/routes/WaiterTableDetail.tsx"),
  read("../waiter/waiter-v3.css"),
]);

test("waiter table transfer is a portal dialog with the shared lifecycle", () => {
  assert.match(detail, /import \{ createPortal \} from "react-dom"/);
  assert.match(detail, /import \{ useDialogLifecycle \}/);
  assert.match(detail, /useDialogLifecycle\(dialogRef, onClose\)/);
  assert.match(detail, /return createPortal\(/);
  assert.match(detail, /document\.body/);
  assert.match(detail, /role="dialog"/);
  assert.match(detail, /aria-modal="true"/);
  assert.match(detail, /aria-labelledby=\{titleId\}/);
  assert.match(detail, /aria-describedby=\{descriptionId\}/);
  assert.match(detail, /ref=\{dialogRef\}/);
});

test("waiter table transfer contains scrolling content between fixed dialog rows", () => {
  // A folha nunca passa da tela e nao rola por fora: a rolagem e do miolo.
  assert.match(
    styles,
    /\.wt-transfer-sheet\s*\{[^}]*max-height:\s*min\(88dvh, 48rem\)/,
    "a folha de transferencia perdeu o teto de altura: ela passaria da tela e o rodape com o botao Confirmar sairia do alcance",
  );
  assert.match(
    styles,
    /\.wt-transfer-sheet\s*\{[^}]*overflow:\s*hidden/,
    "sem `overflow: hidden` na folha, a lista de mesas rolaria a folha inteira em vez do miolo",
  );
  // Miolo rolante, com teto proprio.
  assert.match(
    styles,
    /\.wt-transfer-body\s*\{[^}]*overflow-y:\s*auto/,
    "o corpo da transferencia deixou de rolar",
  );
  assert.match(
    styles,
    /\.wt-transfer-body\s*\{[^}]*max-height:\s*60dvh/,
    "o corpo da transferencia perdeu o teto proprio; sem ele o cabecalho e o rodape saem da tela em lista longa",
  );
  // Rodape fixo, visualmente separado do miolo que passa por baixo.
  assert.match(
    styles,
    /\.wt-transfer-sheet > footer\s*\{[^}]*border-top:/,
    "o rodape da transferencia perdeu a borda que o separa do conteudo rolante",
  );
  // O backdrop levanta com o teclado virtual — a folha e ancorada embaixo por
  // `align-items: flex-end`, entao encolher o dialogo nao a tiraria de tras do
  // teclado; so o padding do backdrop tira.
  assert.match(
    styles,
    /\.wt-sheet-backdrop,\s*\.wt-transfer-backdrop\s*\{[^}]*padding:[^;]*var\(--wt-keyboard-inset, 0px\)/,
    "o backdrop deixou de reservar o recuo do teclado: com um campo em foco a folha volta a ficar atras do teclado",
  );
});
