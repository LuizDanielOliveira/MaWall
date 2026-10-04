// Verificador (03/10/2026): copia do gate do painel que, ALEM de medir como o
// gate, (1) conta qualquer elemento do botao flutuante da Sinapse no DOM de
// TODA rota visitada, (2) fotografa /app/overview e /app/settings, e (3) na aba
// Loja publica mede, com codigo proprio, o centro do celular contra o centro do
// paginador, do rotulo e da tinta do texto, e fotografa Inicio e Previa.
// Nada disto vai para o repositorio. Uso: node make-verifier-gate.mjs <png-dir>
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = "C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os";
const out = process.argv[2];
let source = readFileSync(`${repo}/scripts/check-web-browser-quality.mjs`, "utf8");
const swap = (from, to) => {
  if (!source.includes(from)) throw new Error(`ancora ausente: ${from}`);
  source = source.split(from).join(to);
};
swap('from "./lib/', `from "${pathToFileURL(`${repo}/scripts/lib/`).href}`);
swap(
  'const root = resolve(fileURLToPath(new URL("..", import.meta.url)));',
  `const root = ${JSON.stringify(repo)};`,
);

const measure = `() => {
  const box = (el) => {
    if (!el) return null;
    const b = el.getBoundingClientRect();
    if (!(b.width > 0)) return null;
    return { left: +b.left.toFixed(2), right: +b.right.toFixed(2), width: +b.width.toFixed(2), cx: +(b.left + b.width / 2).toFixed(2), top: +b.top.toFixed(2), bottom: +b.bottom.toFixed(2) };
  };
  const ink = (el) => {
    if (!el) return null;
    const range = document.createRange();
    range.selectNodeContents(el);
    const b = range.getBoundingClientRect();
    return b.width > 0 ? +(b.left + b.width / 2).toFixed(2) : null;
  };
  const phone = document.querySelector(".sfx-preview .sfs-phone");
  const pager = document.querySelector(".sfx-preview .sfx-pvnav");
  const label = pager ? pager.querySelector(".sfx-pvnav__scr") : null;
  const arrows = pager ? [...pager.querySelectorAll(":scope > button")] : [];
  return {
    viewport: innerWidth + "x" + innerHeight,
    phone: box(phone),
    phoneScale: phone ? phone.dataset.scale : null,
    pager: box(pager),
    label: box(label),
    titleInk: ink(label ? label.querySelector("b") : null),
    hintInk: ink(label ? label.querySelector("small, .sfx-linkbtn") : null),
    titleText: label?.querySelector("b")?.textContent ?? null,
    hintText: label?.querySelector("small, .sfx-linkbtn")?.textContent ?? null,
    prev: box(arrows[0]),
    next: box(arrows[1]),
    fabInDom: document.querySelectorAll('.sinapse-fab, .sinapse-fab-badge, [class*="sinapse-fab"]').length,
    previewSheetOpen: Boolean(document.querySelector('.sfx-shell[data-preview-open="true"]')),
  };
}`;

swap(
  "          for (const issue of bench.issues) failures.push(`${label}: ${issue}`);",
  `          for (const issue of bench.issues) failures.push(\`\${label}: \${issue}\`);
          if (["previa", "inicio"].includes(state.name)) {
            const own = await evaluate(cdp, ${measure});
            const shot = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true });
            const { writeFile: save } = await import("node:fs/promises");
            const file = "verifier-" + requestedTheme + "-" + size.name + "-" + state.name + ".png";
            await save(${JSON.stringify(out)} + "/" + file, Buffer.from(shot.data, "base64"));
            console.error("MEASURE " + JSON.stringify({ theme: requestedTheme, size: size.name, state: state.name, file, own, bench: bench.summary }));
          }`,
);

swap(
  '    const screenshot = Buffer.from(screenshotResponse.data ?? "", "base64");',
  `    const screenshot = Buffer.from(screenshotResponse.data ?? "", "base64");
    {
      const fabInDom = await evaluate(cdp, () => document.querySelectorAll('.sinapse-fab, .sinapse-fab-badge, [class*="sinapse-fab"]').length);
      console.error("FABCOUNT " + JSON.stringify({ theme: requestedTheme, viewport: viewport.name, path, fabInDom }));
      if (["/app/overview", "/app/settings", "/app/delivery"].includes(path) && ["desktop", "compact"].includes(viewport.name)) {
        const { writeFile: save } = await import("node:fs/promises");
        await save(${JSON.stringify(out)} + "/verifier-" + requestedTheme + "-" + viewport.name + "-" + path.replace(/^\\//, "").replace(/\\//g, "-") + ".png", screenshot);
      }
    }`,
);

writeFileSync(`${here}/verifier-gate.mjs`, source);
console.log("ok");
