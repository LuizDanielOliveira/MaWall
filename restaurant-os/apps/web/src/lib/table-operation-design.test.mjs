import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const componentUrl = new URL(
  "../components/table-action/TableOperationModal.tsx",
  import.meta.url,
);
const stylesheetUrl = new URL(
  "../components/table-action/table-operation-v2.css",
  import.meta.url,
);

const [component, stylesheet] = await Promise.all([
  readFile(componentUrl, "utf8"),
  readFile(stylesheetUrl, "utf8"),
]);

test("table operation owns a dedicated, state-aware dialog surface", () => {
  assert.match(component, /import "\.\/table-operation-v2\.css";/);
  assert.match(component, /import \{ createPortal \} from "react-dom";/);
  assert.match(component, /return createPortal\(/);
  assert.match(component, /document\.body/);
  assert.match(
    component,
    /className="salon-modal-backdrop table-operation-v2-backdrop"/,
  );
  assert.match(component, /data-table-operation-state=\{view\}/);
  assert.match(component, /data-ui-version="2"/);
  assert.match(component, /aria-labelledby="table-operation-title"/);
  assert.match(
    component,
    /aria-busy=\{submitting \|\| sessionQuery\.isFetching\}/,
  );
  assert.match(component, /useDialogLifecycle\(dialogRef, onClose\)/);
  assert.match(component, /useDialogLifecycle\([\s\S]*?customizerRef/);
  assert.match(component, /role="dialog"[\s\S]*?aria-modal="true"/);
});

test("product personalization does not nest a synthetic button inside a button", () => {
  assert.doesNotMatch(
    component,
    /className="salon-prod-config"\s+role="button"/,
  );
  assert.match(component, /className="salon-prod-main"/);
  assert.match(
    component,
    /aria-label=\{t\(\s*"tableOp\.comanda\.customizeAria",\s*\{ name: product\.name \},?\s*\)\}/,
  );
  assert.match(component, /inert=\{customizingProductId \? true : undefined\}/);
  assert.match(component, /aria-labelledby="table-operation-customizer-title"/);
});

test("nested product customizer makes every covered parent region unavailable", () => {
  const protectedRegions = [
    "salon-modal-head",
    "table-operation-v2-query-state",
    "table-operation-v2-query-state is-error",
    "salon-work-tabs",
    "salon-ready-strip",
    "salon-menu-controls",
    "salon-menu-scroll",
    "salon-cart-pane",
    "salon-conta",
  ];
  // O feedback transitório migrou para o ToastProvider global (portal no
  // <body>, fora do dialog) — não existe mais região de toast a proteger.
  assert.doesNotMatch(component, /className="salon-toast"/);

  for (const className of protectedRegions) {
    const regionPattern = new RegExp(
      `className="${className}"[\\s\\S]{0,260}?inert=\\{customizingProductId \\? true : undefined\\}[\\s\\S]{0,160}?aria-hidden=\\{customizingProductId \\? true : undefined\\}`,
    );
    assert.match(
      component,
      regionPattern,
      `${className} must be inert and hidden from AT behind the customizer`,
    );
  }

  assert.match(
    component,
    /className="salon-comanda"[\s\S]{0,220}?tabIndex=\{customizingProductId \? -1 : 0\}/,
  );
  assert.match(
    component,
    /ref=\{customizerRef\}[\s\S]{0,180}?role="dialog"[\s\S]{0,100}?aria-modal="true"/,
  );
});

test("table operation tabs implement the complete keyboard pattern", () => {
  assert.match(component, /aria-orientation="horizontal"/);
  assert.match(component, /tabIndex=\{activeTab === "comanda" \? 0 : -1\}/);
  assert.match(component, /tabIndex=\{activeTab === "conta" \? 0 : -1\}/);
  assert.match(component, /event\.key === "ArrowRight"/);
  assert.match(component, /event\.key === "Home"/);
  assert.match(component, /event\.key === "End"/);
  assert.match(component, /role="tabpanel"/);
  assert.match(component, /aria-labelledby="table-operation-tab-comanda"/);
  assert.match(component, /aria-labelledby="table-operation-tab-conta"/);
});

test("table operation visual contract is flat, touch-safe and viewport-contained", () => {
  assert.doesNotMatch(stylesheet, /(?:linear|radial|conic)-gradient\s*\(/i);
  assert.match(
    stylesheet,
    /\.table-operation-v2\.salon-modal\.is-work\s*\{[\s\S]*?100dvh/,
  );
  assert.match(
    stylesheet,
    /\[data-ui-version="2"\]\.table-operation-v2-backdrop\.salon-modal-backdrop\s*\{[\s\S]*?position: fixed;[\s\S]*?inset: 0;[\s\S]*?block-size: 100dvh;[\s\S]*?place-items: center;/,
  );
  assert.match(
    stylesheet,
    /\.table-operation-v2 \.salon-modal-close[\s\S]*?inline-size: 44px;[\s\S]*?block-size: 44px;/,
  );
  assert.match(stylesheet, /@media \(max-width: 780px\)/);
  assert.match(stylesheet, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(stylesheet, /@media \(forced-colors: active\)/);
  assert.match(
    stylesheet,
    /\.table-operation-v2 \.salon-cat\s*\{[\s\S]*?min-height: 44px;/,
  );
  assert.match(
    stylesheet,
    /\.table-operation-v2 \.salon-prod-config\s*\{[\s\S]*?min-block-size: 44px;/,
  );
});
