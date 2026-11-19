// Busca e folha dos 3 cardápios carregam só quando usadas (corta a entrada). Rodar de apps/menu.
const fs = require("fs");
const must = (c, m) => { if (!c) throw new Error(m); };
function patch(file, edits) {
  let s = fs.readFileSync(file, "utf8").split("\r\n").join("\n");
  for (const [a, b] of edits) { must(s.includes(a), file + " — faltou: " + a.slice(0, 90)); s = s.replace(a, () => b); }
  fs.writeFileSync(file, s); console.log("ok", file);
}
patch("src/components/BrandSheet.tsx", [
  ['import { Icon } from "./Icon";\n', 'import { Icon } from "./Icon";\nimport type { SiblingBrand } from "../state/sibling-brands";\nexport { siblingBrandsOf, type SiblingBrand } from "../state/sibling-brands";\n'],
]);
{
  let s = fs.readFileSync("src/components/BrandSheet.tsx", "utf8");
  const a = s.indexOf("/** Uma marca irma da MESMA filial"), b = s.indexOf("function BrandLogo(");
  must(a > 0 && b > a, "BrandSheet: bloco do tipo/função");
  s = s.slice(0, a) + s.slice(b);
  fs.writeFileSync("src/components/BrandSheet.tsx", s); console.log("ok BrandSheet sem duplicata");
}
patch("src/components/StoreIdentity.tsx", [
  ["import { BrandSheet, siblingBrandsOf } from './BrandSheet';", "import { siblingBrandsOf } from '../state/sibling-brands';\nimport { BrandSheet } from '../state/lazy-screens';"],
  ["{brandsOpen && brands.length ? <BrandSheet store={store} brands={brands} onClose={() => setBrandsOpen(false)} /> : null}",
   "{brandsOpen && brands.length ? <Suspense fallback={null}><BrandSheet store={store} brands={brands} onClose={() => setBrandsOpen(false)} /></Suspense> : null}"],
]);
patch("src/screens/MenuScreen.tsx", [
  ['import { SearchScreen } from "./SearchScreen";\n', ""],
  ['import { OrderPanel } from "../state/lazy-screens";', 'import { OrderPanel, SearchScreen } from "../state/lazy-screens";'],
  ["        ) : query ? (\n          <SearchScreen", "        ) : query ? (\n          <Suspense fallback={<p role=\"status\">{t.a11y.loading}</p>}><SearchScreen"],
]);
{
  // fechar o Suspense depois do SearchScreen: o primeiro "/>" que fecha o elemento
  let s = fs.readFileSync("src/screens/MenuScreen.tsx", "utf8");
  const start = s.indexOf("<Suspense fallback={<p role=\"status\">{t.a11y.loading}</p>}><SearchScreen");
  must(start > 0, "MenuScreen: SearchScreen");
  const close = s.indexOf("\n          />", start);
  must(close > start, "MenuScreen: fim do SearchScreen");
  s = s.slice(0, close) + "\n          /></Suspense>" + s.slice(close + "\n          />".length);
  fs.writeFileSync("src/screens/MenuScreen.tsx", s); console.log("ok MenuScreen Suspense");
}
patch("src/state/lazy-screens.ts", [
  ['export const FlavorScreen = recoverableLazy(', 'export const SearchScreen = recoverableLazy(() => import("../screens/SearchScreen"), (module) => module.SearchScreen, "SearchScreen");\nexport const BrandSheet = recoverableLazy(() => import("../components/BrandSheet"), (module) => module.BrandSheet, "BrandSheet");\nexport const FlavorScreen = recoverableLazy('],
]);
patch("src/state/lazy-recovery.ts", [['| "FlavorScreen" |', '| "FlavorScreen" | "SearchScreen" | "BrandSheet" |']]);
