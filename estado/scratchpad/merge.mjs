import { readFileSync, writeFileSync } from "node:fs";
const S = process.argv[2];
let page = readFileSync(`${S}/veredito.html`, "utf8");
const archive = readFileSync(`${S}/archive-body.html`, "utf8");
if (/frame-runtime|__FRAME_PREAMBLE/.test(archive)) throw new Error("archive carries the frame preamble");

const css = `
  /* ---- arquivo da primeira leitura ---- */
  details.archive { border: 1px solid var(--rule); border-radius: 3px; background: var(--surface); }
  details.archive > summary {
    cursor: pointer;
    padding: 0.95rem 1.15rem;
    font-family: var(--display);
    font-weight: 600;
    font-size: 1rem;
    color: var(--ink);
    list-style: none;
    display: flex;
    align-items: baseline;
    gap: 0.7rem;
  }
  details.archive > summary::-webkit-details-marker { display: none; }
  details.archive > summary::before {
    content: "+";
    font-family: var(--mono);
    color: var(--accent);
    font-weight: 500;
  }
  details.archive[open] > summary::before { content: "−"; }
  details.archive > summary .hint { font-family: var(--mono); font-size: 0.72rem; font-weight: 500; color: var(--ink-mute); letter-spacing: 0.06em; }
  details.archive > .archive-body { padding: 0 1.15rem 1.5rem; border-top: 1px solid var(--rule); }
  details.archive header.masthead { padding-top: 1.5rem; border-bottom: 1px solid var(--rule); }
  details.archive h1 { font-size: clamp(1.5rem, 3.6vw, 2rem); }
  details.archive section { margin-top: 2.5rem; }
  details.archive footer { margin-top: 3rem; }
`;
const styleEnd = page.lastIndexOf("</style>");
if (styleEnd < 0) throw new Error("no </style>");
page = page.slice(0, styleEnd) + css + page.slice(styleEnd);

const section = `
<section>
  <div class="sec-head"><span class="num">07</span><h2>Arquivo · a primeira leitura, de 01/09</h2></div>
  <div class="stack">
    <p class="prose">A edição anterior desta página, preservada na íntegra: os quatro bloqueios com a prova no código, as cinco coisas que nenhum documento viu, o estudo do link público, os achados dos 27 agentes e o fechamento de 24 horas. Tudo o que ela chama de "corrigido em branch" está hoje em <code>main</code> e no ar.</p>
    <details class="archive">
      <summary>Abrir a primeira leitura <span class="hint">01/09/2026 · 11 seções · HEAD ab500042</span></summary>
      <div class="archive-body">
${archive}
      </div>
    </details>
  </div>
</section>
`;
const closing = page.lastIndexOf("\n</div>");
if (closing < 0) throw new Error("no closing wrap div");
page = page.slice(0, closing) + "\n" + section + page.slice(closing);
writeFileSync(`${S}/veredito.html`, page);
console.log("merged:", page.split("\n").length, "lines;", Buffer.byteLength(page), "bytes");
