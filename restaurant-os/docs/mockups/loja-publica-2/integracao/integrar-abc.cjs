// Integração dos grupos A, B e C (só arquivos do integrador). Rodar de apps/menu.
// Substituição sempre por função ("$$" não vira "$").
const fs = require("fs");
const must = (c, m) => { if (!c) throw new Error(m); };
function patch(file, edits) {
  let s = fs.readFileSync(file, "utf8").split("\r\n").join("\n");
  for (const [a, b, all] of edits) {
    must(s.includes(a), file + " — faltou: " + a.slice(0, 90));
    s = all ? s.split(a).join(b) : s.replace(a, () => b);
  }
  fs.writeFileSync(file, s);
  console.log("ok", file, edits.length);
}

// ---------- rotas ----------
patch("src/state/steps.ts", [
  ["'product' | 'builder' | 'cart'", "'product' | 'builder' | 'flavor' | 'cart'"],
  ["  builder: 'montar',\n", "  builder: 'montar',\n  flavor: 'sabor',\n"],
]);
{
  let s = fs.readFileSync("src/state/steps.ts", "utf8").split("\r\n").join("\n");
  // routeFromPath e pathFor: tratar 'flavor' como os passos com parâmetro
  const before = s;
  s = s.replace(/\(produto\|montar\)/g, () => "(produto|montar|sabor)");
  s = s.replace(/parameterized\[1\] === 'produto' \? 'product' : 'builder'/g, () => "parameterized[1] === 'produto' ? 'product' : parameterized[1] === 'sabor' ? 'flavor' : 'builder'");
  s = s.replace(/step === 'product' \|\| step === 'builder'\)/g, () => "step === 'product' || step === 'builder' || step === 'flavor')");
  s = s.replace(/route\.step === 'product' \|\| route\.step === 'builder'\)/g, () => "route.step === 'product' || route.step === 'builder' || route.step === 'flavor')");
  must(s !== before, "steps.ts: nenhuma troca de rota com parâmetro");
  fs.writeFileSync("src/state/steps.ts", s);
  console.log("ok steps.ts rotas", (s.match(/flavor/g) || []).length, "menções a flavor");
}
patch("src/state/lazy-screens.ts", [
  ['export const BuilderScreen = recoverableLazy(() => import("../screens/BuilderScreen"), (module) => module.BuilderScreen, "BuilderScreen");',
   'export const BuilderScreen = recoverableLazy(() => import("../screens/BuilderScreen"), (module) => module.BuilderScreen, "BuilderScreen");\nexport const FlavorScreen = recoverableLazy(() => import("../screens/FlavorScreen"), (module) => module.FlavorScreen, "FlavorScreen");'],
]);
patch("src/state/lazy-recovery.ts", [['| "BuilderScreen" |', '| "BuilderScreen" | "FlavorScreen" |']]);
patch("performance-budget.test.mjs", [['"ProductScreen", "BuilderScreen",', '"ProductScreen", "BuilderScreen", "FlavorScreen",']]);

// ---------- CSS ----------
patch("src/main.tsx", [['import "./shop-catalog.css";\n', 'import "./shop-catalog.css";\nimport "./shop-home-v6.css";\n']]);
patch("css-cascade.test.mjs", [
  ['  "shop-catalog.css": "screens",\n', '  "shop-catalog.css": "screens",\n  // Loja pública 2.0: início (main.tsx), pizza (PizzaStage) e produto por etapas (ProductScreen)\n  "shop-home-v6.css": "screens",\n  "shop-pizza-v6.css": "screens",\n  "shop-product-v6.css": "screens",\n'],
  ['  "shop-catalog.css": 0,\n', '  "shop-catalog.css": 0,\n  "shop-home-v6.css": 0,\n  "shop-pizza-v6.css": 0,\n  "shop-product-v6.css": 0,\n'],
  ['"shop-privacy-notice.css": "PrivacyNotice" }[sheet];', '"shop-privacy-notice.css": "PrivacyNotice", "shop-pizza-v6.css": "PizzaStage" }[sheet];'],
  ['"shop-table.css": "TableCheckoutScreen" }[sheet];', '"shop-table.css": "TableCheckoutScreen", "shop-product-v6.css": "ProductScreen" }[sheet];'],
]);
patch("dictionary-keys.mjs", [['  Object.freeze({ file: "src/strings-catalog.ts", name: "tp" }),\n',
  '  Object.freeze({ file: "src/strings-catalog.ts", name: "tp" }),\n  Object.freeze({ file: "src/strings-home.ts", name: "tv" }),\n  Object.freeze({ file: "src/strings-pizza.ts", name: "tz" }),\n']]);

// ---------- App.tsx ----------
patch("src/App.tsx", [
  ["  BuilderScreen,\n", "  BuilderScreen,\n  FlavorScreen,\n"],
  ['import { hasSeenWelcomeCoupon, markWelcomeCouponSeen } from \'./state/welcome-visit\';',
   'import { hasSeenWelcomeCoupon, markWelcomeCouponSeen } from \'./state/welcome-visit\';\nimport { flavorParam, pizzaShape } from \'./state/pizza-builder\';'],
  ['if (step !== "product" && step !== "builder") productOpenerRef.current = null;',
   'if (step !== "product" && step !== "builder" && step !== "flavor") productOpenerRef.current = null;'],
  ['if (step === "product" || step === "builder") { setModalQueue((queue) => queue.filter((id) => id === "product")); setInfoOpen(false); return; }',
   'if (step === "product" || step === "builder" || step === "flavor") { setModalQueue((queue) => queue.filter((id) => id === "product")); setInfoOpen(false); return; }'],
  [') : step === "product" || step === "builder" ? null : step === "orders" && store ? (',
   ') : step === "product" || step === "builder" || step === "flavor" ? null : step === "orders" && store ? ('],
  ['goTo(productReturnRef.current === "product" || productReturnRef.current === "builder" ? "menu" : productReturnRef.current, { replace: true });\n            },\n          })}\n        </LazyScreenBoundary>\n      ) : null}',
   'goTo(productReturnRef.current === "product" || productReturnRef.current === "builder" || productReturnRef.current === "flavor" ? "menu" : productReturnRef.current, { replace: true });\n            },\n          })}\n        </LazyScreenBoundary>\n      ) : null}\n\n      {step === "flavor" && store ? (\n        <LazyScreenBoundary surface="public-product" resetKey={routeParam ?? "flavor"} contactPhone={store.contactPhone}>\n          <FlavorScreen key={routeParam} onClose={() => goTo(productReturnRef.current === "product" || productReturnRef.current === "builder" || productReturnRef.current === "flavor" ? "menu" : productReturnRef.current, { replace: true })} />\n        </LazyScreenBoundary>\n      ) : null}'],
  // presente da casa: faixa no lugar do pop-up
  ['if (!slug || step !== "menu" || modalQueue.length || accountLoading || !store?.welcomeCoupon',
   'if (!slug || step !== "menu" || accountLoading || !store?.welcomeCoupon'],
  ["if (verdict === 'show') { setModalQueue(queue => queue.length ? queue : enqueueModal(queue, 'welcome')); return; }",
   "if (verdict === 'show') { setWelcomeGift(true); return; }"],
  ['}, [slug, step, modalQueue.length, accountLoading, account?.token, store?.welcomeCoupon, store?.capabilities.coupon]);',
   '}, [slug, step, accountLoading, account?.token, store?.welcomeCoupon, store?.capabilities.coupon]);'],
  ['afterMode={<HomeContent />}', 'afterMode={<HomeContent gift={welcomeGift} onGiftTaken={markGiftTaken} />}'],
  ['            onPick={openItem}\n', '            onPick={openItem}\n            onOpenFlavor={openFlavor}\n'],
  // lupa da capa
  ['            distance={store?.location && geoLocation ? distanceKm(store.location, geoLocation) : null}\n',
   '            distance={store?.location && geoLocation ? distanceKm(store.location, geoLocation) : null}\n            onSearch={() => {\n              window.scrollTo({ top: 0, behavior: preferredScrollBehavior() });\n              afterMotion(() => searchRef.current?.focus(), 220);\n            }}\n'],
  // callbacks novos logo depois do openItem
  ['  const placedRef = useRef(false);\n',
   `  /** Ficha do sabor (Loja 2.0): o trilho e a busca entregam o produto do montador e o NOME do sabor. */
  const openFlavor = useCallback((productId: string, optionName: string) => {
    if (!canOrder || submissionLocked) return;
    const item = (categories ?? []).flatMap((category) => category.items).find((candidate) => candidate.id === productId);
    const option = item ? pizzaShape(item)?.flavors.options.find((candidate) => candidate.name === optionName) : undefined;
    if (!item || !option) { if (item) openItem(item); return; }
    productReturnRef.current = step;
    goTo({ step: "flavor", param: flavorParam(item.id, option.id) });
  }, [canOrder, submissionLocked, step, goTo, openItem, categories]);
  const [welcomeGift, setWelcomeGift] = useState(false);
  const markGiftTaken = useCallback(() => {
    if (slug && storeStateRef.current?.welcomeCoupon) markWelcomeCouponSeen(slug, storeStateRef.current.welcomeCoupon);
  }, [slug]);

  const placedRef = useRef(false);
`],
]);
