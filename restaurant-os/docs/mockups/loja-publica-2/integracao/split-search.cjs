// A busca (matchRange, searchFlavors) sai de menu-view (entrada) para menu-search (só a tela de busca).
const fs = require("fs");
const must = (c, m) => { if (!c) throw new Error(m); };
const read = (f) => fs.readFileSync(f, "utf8").split("\r\n").join("\n");
let mv = read("src/state/menu-view.ts");
const cut = (startMarker, endMarker) => {
  const a = mv.indexOf(startMarker); must(a >= 0, "início: " + startMarker.slice(0, 50));
  const b = endMarker ? mv.indexOf(endMarker, a + 1) : mv.length; must(b > a, "fim: " + String(endMarker).slice(0, 50));
  const piece = mv.slice(a, b); mv = mv.slice(0, a) + mv.slice(b); return piece;
};
// matchRange com o comentário dele (o bloco que começa no /** antes da função)
const mrStart = mv.lastIndexOf("/**", mv.indexOf("export function matchRange("));
const mrEnd = mv.indexOf("/** Um sabor do trilho e da busca");
must(mrStart > 0 && mrEnd > mrStart, "matchRange");
const matchRangeBlock = mv.slice(mrStart, mrEnd); mv = mv.slice(0, mrStart) + mv.slice(mrEnd);
const hitsBlock = cut("/** Um grupo de sabores achados pela busca", null);
fs.writeFileSync("src/state/menu-view.ts", mv.replace(/\n+$/, "\n"));
const header = `import type { MenuCategory, MenuItem } from "../api";
import { normalize, pizzaRailsOf, type PizzaFlavor } from "./menu-view";

/*
 * A BUSCA DA LOJA 2.0 mora fora de \`menu-view\` de proposito: \`menu-view\` vai no
 * pedaco de entrada, e a busca so carrega quando a pessoa digita (SearchScreen
 * e sob demanda). Ver performance-budget.test.mjs.
 */

`;
fs.writeFileSync("src/state/menu-search.ts", header + matchRangeBlock + hitsBlock.replace(/\n+$/, "\n"));
// quem usa
let ss = read("src/screens/SearchScreen.tsx");
const imp = 'import { matchRange, priceFloorOf, searchFlavors, shownDescription, type MenuSection } from "../state/menu-view";';
must(ss.includes(imp), "SearchScreen import");
ss = ss.replace(imp, () => 'import { priceFloorOf, shownDescription, type MenuSection } from "../state/menu-view";\nimport { matchRange, searchFlavors } from "../state/menu-search";');
fs.writeFileSync("src/screens/SearchScreen.tsx", ss);
let tst = read("src/state/menu-view.test.ts");
must(/\n  matchRange,\n/.test(tst) && /\n  searchFlavors,\n/.test(tst), "teste imports");
tst = tst.replace("\n  matchRange,\n", "\n").replace("\n  searchFlavors,\n", "\n");
const firstImport = tst.indexOf("import ");
tst = tst.slice(0, firstImport) + 'import { matchRange, searchFlavors } from "./menu-search.ts";\n' + tst.slice(firstImport);
fs.writeFileSync("src/state/menu-view.test.ts", tst);
console.log("ok: menu-search.ts", fs.statSync("src/state/menu-search.ts").size, "B");
