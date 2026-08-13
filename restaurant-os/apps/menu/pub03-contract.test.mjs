import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("sheet modal isola fundo, contem foco e restaura o acionador", () => {
  const source = read("./src/components/Sheet.tsx");
  for (const proof of [
    'role="dialog"',
    'aria-modal="true"',
    "sibling.inert = true",
    "document.addEventListener('focusin'",
    "event.key === 'Escape'",
    "event.key !== 'Tab'",
    "opener.focus({ preventScroll: true })",
  ])
    assert.match(
      source,
      new RegExp(proof.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
});

test("escolhas importantes usam fieldset, legend e radios nativos", () => {
  const fulfillment = read("./src/screens/FulfillmentPicker.tsx");
  const payment = read("./src/components/PaymentSelector.tsx");
  assert.match(fulfillment, /<fieldset[\s\S]*<legend[\s\S]*type="radio"/);
  assert.doesNotMatch(fulfillment, /role="radio(?:group)?"/);
  assert.match(payment, /<fieldset className="shop-change"[\s\S]*type="radio"/);
  assert.doesNotMatch(payment, /aria-pressed/);
});

test("movimento reduzido governa CSS e chamadas JS", () => {
  const css = read("./src/shop-accessibility.css");
  const motion = read("./src/state/motion.ts");
  const sources = [
    read("./src/App.tsx"),
    read("./src/components/CategoryNav.tsx"),
    read("./src/components/ProductConfigurator.tsx"),
    read("./src/screens/MenuScreen.tsx"),
  ].join("\n");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(motion, /prefers-reduced-motion: reduce/);
  assert.match(sources, /preferredScrollBehavior/);
  assert.doesNotMatch(sources, /behavior:\s*["']smooth["']/);
});

test("alvos, tipografia, foco, reflow estreito e alto contraste sao invariantes", () => {
  const css = read("./src/shop-accessibility.css");
  assert.match(css, /min-(?:inline-size|block-size): 2\.75rem/g);
  assert.match(css, /font-size: 1rem/);
  assert.match(css, /font-size: max\(0\.875rem, 1em\)/);
  assert.match(css, /outline: 3px solid/);
  assert.match(css, /@media \(max-width: 22rem\)/);
  assert.match(css, /overflow-wrap: anywhere/);
  assert.match(css, /@media \(forced-colors: active\)/);
  assert.match(
    css,
    /:where\(p, li, dt, dd, label, em, small\)[\s\S]*0\.875rem !important/,
  );
  assert.match(css, /\.shop-co__main[\s\S]*safe-area-inset-bottom/);
  assert.match(css, /\.shop-co__privacy-link[\s\S]*min-block-size: 2\.75rem/);
  assert.match(css, /\.shop \.shop-state-dot[\s\S]*0\.875rem !important/);
  assert.match(css, /\.shop-cats__list[\s\S]*inline-size: 100%/);
  assert.match(css, /\.shop-layout[\s\S]*overflow-x: clip/);
});

test("identidade domina, capa reserva espaco e Sobre existe sem esconder MaWall", () => {
  const identity = read("./src/components/StoreIdentity.tsx");
  assert.match(identity, /primary \? \([\s\S]*<h1/);
  assert.match(identity, /store\.description/);
  assert.match(identity, /t\.store\.aboutTitle/);
  assert.match(identity, /t\.store\.platformCredit/);
  assert.match(identity, /IntersectionObserver/);
  assert.doesNotMatch(identity, /failed \|\| compact/);
  assert.match(identity, /width=\{1200\}[\s\S]*height=\{630\}/);
  assert.match(identity, /fetchPriority="high"/);
  assert.match(identity, /referrerPolicy="no-referrer"/);
});

test("rota tem skip link, main unico por tela e ErrorBoundary preserva o pedido", () => {
  const main = read("./src/main.tsx");
  const menu = read("./src/screens/MenuScreen.tsx");
  const address = read("./src/screens/AddressStep.tsx");
  const checkout = read("./src/screens/CheckoutScreen.tsx");
  const done = read("./src/screens/DoneScreen.tsx");
  const boundary = read("./src/components/PublicErrorBoundary.tsx");
  assert.match(main, /className="shop-skip" href="#conteudo-principal"/);
  for (const source of [menu, address, checkout, done, boundary]) {
    assert.match(source, /id="conteudo-principal"/);
  }
  assert.match(
    boundary,
    /Seu pedido e os dados já preenchidos continuam guardados/,
  );
});

test("endereco oferece sem numero e pino tem alternativa textual, setas e reset", () => {
  const source = read("./src/screens/AddressStep.tsx");
  assert.match(source, /withoutNumber/);
  assert.match(source, /type="checkbox"/);
  assert.match(source, /<output[\s\S]*pinValue/);
  assert.match(
    source,
    /ArrowUp[\s\S]*ArrowDown[\s\S]*ArrowLeft[\s\S]*ArrowRight/,
  );
  assert.match(source, /pinReset/);
  assert.doesNotMatch(source, /role="application"/);
});

test("total visual e anunciado nasce da mesma string autoritativa", () => {
  const source = read("./src/screens/CheckoutScreen.tsx");
  assert.equal((source.match(/const formattedTotal =/g) ?? []).length, 1);
  assert.match(
    source,
    /<output aria-live="polite" aria-atomic="true">[\s\S]*formattedTotal/,
  );
  assert.match(source, /shop-co__toggle[\s\S]*formattedTotal/);
  assert.match(source, /type="submit"[\s\S]*formattedTotal/);
});

test("tracking pausa oculto/offline, aplica backoff, nao regride e anuncia marcos reais", () => {
  const done = read("./src/screens/DoneScreen.tsx");
  const poll = read("./src/state/serial-poll.ts");
  assert.match(done, /visibilitychange/);
  assert.match(done, /!online \|\|[\s\S]*!visible/);
  assert.match(done, /Math\.min\(120_000,[\s\S]*2 \*\* failures\.current\)/);
  assert.match(done, /advanceJourney/);
  assert.match(done, /aria-current=\{rung\.state === "now" \? "step"/);
  assert.match(done, /document\.title =/);
  for (const milestone of [
    "pixFiveMinutes",
    "pixOneMinute",
    "pixExpiredAnnouncement",
  ])
    assert.match(done, new RegExp(milestone));
  assert.doesNotMatch(done, /secondsLeft[\s\S]{0,120}role="status"/);
  assert.match(poll, /await task\(\)[\s\S]*scheduler\.set/);
});

test("clipboard e compartilhamento nunca falham em silencio", () => {
  const done = read("./src/screens/DoneScreen.tsx");
  const copy = read("./src/state/copy-text.ts");
  assert.match(done, /copyText\(charge\.qrCodeText\)/);
  assert.match(done, /copyText\(window\.location\.href\)/);
  assert.match(done, /copyError === "pix"[\s\S]*role="alert"/);
  assert.match(done, /navigator\.share/);
  assert.match(done, /copyError === "link" \|\| copyError === "share"/);
  assert.match(copy, /document\.execCommand\('copy'\)/);
});

test("midia remota tem dimensoes, decode e politica de referenciador", () => {
  for (const path of [
    "./src/components/ProductCard.tsx",
    "./src/components/ProductConfigurator.tsx",
    "./src/components/StoreIdentity.tsx",
    "./src/screens/DoneScreen.tsx",
  ]) {
    const source = read(path);
    assert.match(source, /width=\{/);
    assert.match(source, /height=\{/);
    assert.match(source, /decoding="async"/);
    assert.match(source, /referrerPolicy="no-referrer"/);
  }
});

test("copy financeira nao promete estorno pendente nem pagamento na entrega", () => {
  const strings = read("./src/strings.ts");
  assert.match(strings, /O pagamento foi devolvido pelo mesmo Pix/);
  assert.match(strings, /diretamente com o restaurante/);
  assert.doesNotMatch(strings, /O pagamento está sendo devolvido/);
  assert.doesNotMatch(strings, /pagamento pode ser combinado na entrega/);
});

test("gate real certifica matriz PUB-03 sem promover capacidades hard-off", () => {
  const gate = read("../../scripts/check-menu-browser-quality.mjs");
  for (const proof of [
    "mobile-320",
    "width: 320, height: 568",
    "mobile-360",
    "width: 360, height: 800",
    "mobile-390",
    "width: 390, height: 844",
    "width: 1280, height: 800",
    "mobile-390-text-200",
    "mobile-360-android-slow",
    "forced-colors",
    "100 itens sem foto, nomes longos, sacola com oito itens",
    "largestContentfulPaintMs: 2_500",
    "interactionToNextPaintMs: 200",
    "cumulativeLayoutShift: 0.1",
    "Accessibility.getFullAXTree",
    "auditSkipLink",
    'globalThis.location.hash === "#conteudo-principal"',
    "scrollIntoView",
    "nao alcancou a janela depois de scrollIntoView",
  ]) {
    assert.match(
      gate,
      new RegExp(proof.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
  }
  assert.match(
    gate,
    /fulfillment: \{ pickup: true, delivery: false \}[\s\S]*capabilities: \{ coupon: false, addressMap: false \}/,
  );
  assert.match(gate, /--include-conditional-delivery/);
  assert.match(gate, /participatesInBetaPass: false/);
  assert.doesNotMatch(gate, /--skip-pub03/);
});

test("midia arbitraria nao recebe srcset fabricado sem contrato de variantes", () => {
  const gate = read("../../scripts/check-menu-browser-quality.mjs");
  const components = [
    read("./src/components/ProductCard.tsx"),
    read("./src/components/ProductConfigurator.tsx"),
    read("./src/components/StoreIdentity.tsx"),
  ].join("\n");
  assert.match(gate, /imageUrl arbitraria/);
  assert.match(gate, /nao e seguro fabricar AVIF\/WebP\/srcset/);
  assert.doesNotMatch(components, /replace\([^\n]+\.(?:avif|webp)/i);
});

test("catraca registra somente o passo financeiro explicitamente aprovado", () => {
  const gate = read("../../scripts/check-menu-browser-quality.mjs");
  const baseline = JSON.parse(
    read("../../scripts/baselines/menu-browser-quality.json"),
  );
  const decision = baseline.safetyDecisions?.find(
    (entry) => entry.id === "explicit-cash-change-2026-08-13",
  );
  assert.deepEqual(decision?.entries, [
    "desktop:modifier-item",
    "desktop:pickup-simple",
    "mobile:modifier-item",
    "mobile:pickup-simple",
  ]);
  assert.equal(decision?.metric, "steps");
  assert.equal(decision?.delta, 1);
  assert.match(decision?.rationale ?? "", /ticket financeiro ambiguo/);
  assert.equal(baseline.entries["desktop:modifier-item"].numbers.steps, 8);
  assert.equal(baseline.entries["desktop:pickup-simple"].numbers.steps, 6);
  assert.equal(baseline.entries["mobile:modifier-item"].numbers.steps, 9);
  assert.equal(baseline.entries["mobile:pickup-simple"].numbers.steps, 7);
  for (const key of decision.entries) {
    assert.ok(
      baseline.entries[key].evidence.interactions.includes(
        decision.interaction,
      ),
    );
  }
  assert.match(gate, /Levo o valor exato \(decisao explicita de troco\)/);
});
