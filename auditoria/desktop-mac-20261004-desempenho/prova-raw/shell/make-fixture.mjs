// Gera o script de fixture do painel para a bancada do shell (prova do integrador, 04/10/2026).
// Reusa as MESMAS fixtures do gate check-web-browser-quality (importadas, nao copiadas) e as
// mesmas chaves de sessao que o gate grava antes do boot (tempo real desligado: sem servidor de
// realtime o socket.io reconectaria para sempre e a medida de ocioso mentiria).
// Dois acrescimos, so nesta copia (o gate nao muda):
//  1. o dono da fixture ganha document.print_kitchen e document.print_bar (o dono real tem o
//     catalogo inteiro); sem elas o interruptor de impressao automatica nem aparece em Pedidos;
//  2. um contador de fetch DEPOIS da fixture: conta toda chamada /api/ e responde a consulta da
//     impressao automatica com uma pagina vazia valida (a fixture do gate devolve 503 nela).
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const [repo, out] = process.argv.slice(2);
const gate = await import(pathToFileURL(`${repo}/scripts/check-web-browser-quality.mjs`).href);
const prelude = `try {
  localStorage.setItem("ros-theme", "light");
  sessionStorage.setItem("ros-quality-audit", "realtime-off");
  sessionStorage.setItem("ros-quality-storefront", "ready");
} catch {}
`;
let fixture = gate.authenticatedQualityFixtureScript();
const anchor = '"document.print_bill",';
const hits = fixture.split(anchor).length - 1;
if (hits < 1) throw new Error(`ancora de permissao nao encontrada (${hits})`);
fixture = fixture.replaceAll(anchor, `${anchor} "document.print_kitchen", "document.print_bar",`);
const counter = `
;(() => {
  const inner = globalThis.fetch;
  const counts = { api: 0, autoPrint: 0, orders: 0 };
  globalThis.__provaCounts = counts;
  globalThis.fetch = (input, init) => {
    const raw = typeof input === "string" ? input : input.url;
    const url = new URL(raw, globalThis.location.href);
    if (url.origin === globalThis.location.origin && url.pathname.startsWith("/api/")) {
      counts.api += 1;
      if (url.pathname === "/api/orders") counts.orders += 1;
      if (url.pathname === "/api/orders/auto-print-candidates") {
        counts.autoPrint += 1;
        return Promise.resolve(new Response(JSON.stringify({ items: [], nextCursor: null, asOf: new Date().toISOString() }),
          { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } }));
      }
    }
    return inner(input, init);
  };
})();
`;
writeFileSync(out, prelude + fixture + counter);
console.log(`fixture: ${out} (permissao acrescentada em ${hits} ponto(s))`);
