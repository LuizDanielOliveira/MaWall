// Presente da casa e "Oi de novo" carregam sob demanda (só aparecem em situações específicas).
const fs = require("fs");
const must = (c, m) => { if (!c) throw new Error(m); };
function patch(file, edits) {
  let s = fs.readFileSync(file, "utf8").split("\r\n").join("\n");
  for (const [a, b] of edits) { must(s.includes(a), file + " — faltou: " + a.slice(0, 90)); s = s.replace(a, () => b); }
  fs.writeFileSync(file, s); console.log("ok", file);
}
patch("src/state/lazy-screens.ts", [
  ['export const SearchScreen = recoverableLazy(', 'export const GiftStrip = recoverableLazy(() => import("../components/GiftStrip"), (module) => module.GiftStrip, "GiftStrip");\nexport const ReorderCard = recoverableLazy(() => import("../components/ReorderCard"), (module) => module.ReorderCard, "ReorderCard");\nexport const SearchScreen = recoverableLazy('],
]);
patch("src/state/lazy-recovery.ts", [['| "SearchScreen" |', '| "SearchScreen" | "GiftStrip" | "ReorderCard" |']]);
patch("src/components/HomeContent.tsx", [
  ['import { GiftStrip } from "./GiftStrip";\n', 'import { Suspense } from "react";\nimport { GiftStrip } from "../state/lazy-screens";\n'],
  ['<GiftStrip visible={gift && shell.availability.state !== "closed"} onTake={onGiftTaken} />',
   '{gift && shell.availability.state !== "closed" ? <Suspense fallback={null}><GiftStrip visible onTake={onGiftTaken} /></Suspense> : null}'],
]);
patch("src/components/RecentOrders.tsx", [
  ["import { ReorderCard } from './ReorderCard';", "import { Suspense } from 'react';\nimport { ReorderCard } from '../state/lazy-screens';"],
  ["  return (\n    <ReorderCard\n", "  return (\n    <Suspense fallback={null}><ReorderCard\n"],
  ["      onReorder={onReorder}\n    />\n  );", "      onReorder={onReorder}\n    /></Suspense>\n  );"],
]);
