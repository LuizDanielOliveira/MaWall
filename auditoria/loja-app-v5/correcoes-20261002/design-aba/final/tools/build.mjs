// Inlines the source parts into ONE self-contained index.html (CSS + JS inline;
// fonts and photos are sibling files: fonts/*.woff2, img/*).
import { readFileSync, writeFileSync } from "node:fs";

const here = (p) => new URL(p, import.meta.url);
const read = (p) => readFileSync(here(p), "utf8");
const QR = "C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/node_modules/.pnpm/qrcode-generator@2.0.4/node_modules/qrcode-generator/dist/qrcode.js";

let html = read("src/template.html");
const css = ["src/style.css", "src/shell.css", "src/cards.css", "src/panel.css", "src/store.css", "src/store-art.css", "src/mobile.css"].map(read).join("\n");
const js = ["src/data.js", "src/ui.js", "src/store.js", "src/cards.js", "src/panels.js", "src/app.js"].map(read).join("\n;\n");
const qr = readFileSync(QR, "utf8").replace(/\(function \(factory\)[\s\S]*$/, "");
html = html
  .replace("/*{{STYLE}}*/", () => css)
  .replace("/*{{QRLIB}}*/", () => "/* qrcode-generator 2.0.4 (MIT, Kazuhiko Arase) — the same library apps/web already ships */\n" + qr)
  .replace("/*{{APP}}*/", () => js);
writeFileSync(here("../index.html"), html);
console.log("index.html", (html.length / 1024).toFixed(1) + " KiB");
