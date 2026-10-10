import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/* O painel do login e o motion da marca sobre papel, AO VIVO em vetor: um worker
   calcula o filme (src/auth/brand-motion) e o pôster vetorial do mesmo quadro de
   abertura e o LCP e o modo parado (art/login-motion-flat/export-login.mjs). */

const lib = dirname(fileURLToPath(import.meta.url));
const web = join(lib, "..", "..");
const brand = join(web, "public", "assets", "brand");
const read = (...parts) =>
  readFileSync(join(web, ...parts), "utf8").replace(/\r\n/g, "\n");

const semComentarios = (texto) =>
  texto
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//"))
    .join("\n");

const layout = semComentarios(read("src", "auth", "AuthLayout.tsx"));
const motion = semComentarios(read("src", "auth", "LoginMotion.tsx"));
const loginCss = semComentarios(read("src", "login.css"));
// The motion styles live in their own V2 sheet; the legacy login.css only shrinks.
const css = semComentarios(read("src", "auth", "brand-motion", "login-motion.css"));
const assets = read("src", "auth", "login-motion-assets.ts");

const regra = (seletor, de = css) => {
  const inicio = de.indexOf(`${seletor} {`);
  assert.ok(inicio >= 0, `regra ${seletor} existe`);
  return de.slice(inicio, de.indexOf("}", inicio));
};
const bloco = (media) => {
  const inicio = css.indexOf(`@media ${media} {`);
  assert.ok(inicio >= 0, `@media ${media} existe em login-motion.css`);
  let nivel = 0;
  for (let i = css.indexOf("{", inicio); i < css.length; i += 1) {
    if (css[i] === "{") nivel += 1;
    if (css[i] === "}" && --nivel === 0) return css.slice(inicio, i);
  }
  throw new Error(`@media ${media} sem fim`);
};

test("o painel monta o motion da marca e nao carrega mais a foto V5", () => {
  assert.match(layout, /<LoginMotion\s*\/>/);
  assert.match(layout, /data-auth-visual="brand-motion"/);
  assert.doesNotMatch(layout, /login-v5-scene|login-human-scene/);
  for (const largura of ["", "-480w", "-768w", "-1024w"])
    assert.ok(
      !existsSync(join(brand, `login-v5-scene${largura}.webp`)),
      `login-v5-scene${largura}.webp saiu de public/assets/brand`,
    );
});

test("o papel aparece antes do poster: sem fundo escuro nem veu sobre a ilustracao", () => {
  const painel = regra('.login-visual[data-auth-visual="brand-motion"]');
  assert.match(painel, /background:\s*var\(--auth-paper\)/);
  assert.match(painel, /color:\s*var\(--auth-text\)/);
  // o papel e o carvao do shell do login
  const shell = regra(".login-shell", loginCss);
  assert.match(shell, /--auth-paper:\s*#fbf9f5/);
  assert.match(shell, /--auth-text:\s*#211b1c/);
  assert.doesNotMatch(css + loginCss, /login-motion-scene::after/);
  // a folha do motion nao escreve cor nenhuma: tudo vem dos tokens do login
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i);
  assert.match(motion, /import "\.\/brand-motion\/login-motion\.css";/);
  assert.doesNotMatch(loginCss, /login-motion-|brand-motion/);
});

test("nada de video: o motion e SVG ao vivo e o poster e um SVG so, autocontido", () => {
  assert.doesNotMatch(motion, /<video|\.mp4|HTMLMediaElement/);
  assert.doesNotMatch(css + loginCss, /login-motion-video|object-position/);
  assert.ok(!readdirSync(brand).some((nome) => nome.endsWith(".mp4")));
  assert.ok(!existsSync(join(brand, "login-motion-poster-mobile.svg")));
  const url = assets.match(/"(\/assets\/brand\/login-motion-poster\.svg\?v=[0-9a-f]{16})"/);
  assert.ok(url, "login-motion-poster.svg esta em login-motion-assets.ts");
  const poster = readFileSync(join(brand, "login-motion-poster.svg"), "utf8");
  assert.match(poster, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 1440 1440"/);
  assert.doesNotMatch(poster, /<(script|image|foreignObject)\b|href="http/);
  assert.doesNotMatch(poster, /NaN|undefined/);
  // o worker nasce num arquivo proprio, fora do entry, e so por esta linha
  const worker = read("src", "auth", "brand-motion", "create-motion-worker.ts");
  assert.match(
    worker,
    /new Worker\(new URL\("\.\/login-motion\.worker\.js", import\.meta\.url\), \{\s*type: "module"/,
  );
});

test("o pausar fica escondido ate o mouse passar no painel, o teclado focar ou um toque", () => {
  const botao = regra(".login-motion-control");
  assert.match(botao, /opacity:\s*0;/);
  assert.match(botao, /transition:\s*\n?\s*opacity 0\.2s ease/);
  assert.doesNotMatch(botao, /visibility|display:\s*none/, "continua na ordem de tabulacao");
  const mostra = css.slice(css.indexOf(".login-visual:hover .login-motion-control"));
  assert.match(
    mostra,
    /^\.login-visual:hover \.login-motion-control,\n\.login-visual\[data-motion-reveal="true"\] \.login-motion-control,\n\.login-motion-control:focus-visible \{\n\s*opacity: 1;/,
  );
  assert.match(motion, /aria-label=\{t\(paused \? "auth\.loginV5\.play" : "auth\.loginV5\.pause"\)\}/);
  // sem hover, o toque que revela nao pausa: o botao so aceita toque depois de visivel
  const toque = bloco("(hover: none)");
  assert.match(regra(".login-motion-control", toque), /pointer-events: none;/);
  assert.match(
    toque,
    /\.login-visual\[data-motion-armed="true"\] \.login-motion-control,\n\s*\.login-motion-control:focus-visible \{\n\s*pointer-events: auto;/,
  );
});

/* O enquadramento como numero. O centro do cacho montado (799, 685 do master 1440)
   vai ao meio da largura e a 51 % da altura, dentro da faixa livre entre a marca (e o
   pausar) e o titulo, com 25 px de folga; no laco inteiro o desenho (caixa de cada
   camada) vai de y 283 a 1052 do master: 0,2799 do lado acima do centro, 0,2556 abaixo. */
const CENTRO = { x: 799 / 1440, y: 685 / 1440 };
const painelDesktop = (largura, altura) => ({ w: largura - Math.max(420, 0.34 * largura), h: altura });
// a mesma conta que .login-motion-art faz com unidades de container
const clamp = (min, valor, max) => Math.max(min, Math.min(valor, max));
function enquadra(largura, altura, { retrato = false } = {}) {
  const p = painelDesktop(largura, altura);
  const pad = clamp(24, 0.035 * largura, 44);
  const titulo = clamp(24, 0.024 * largura, 34);
  const topo = Math.max(pad + 23.25, 68) + 25;
  const base = altura - pad - 2.16 * titulo - 25;
  const cabe = (base - topo) * 1.8677;
  const lado = retrato ? Math.min(Math.max(p.w, p.h), cabe) : Math.min(Math.max(p.w, p.h), 1.2067 * p.w, cabe);
  const centro = clamp(topo + 0.2799 * lado, 0.51 * altura, base - 0.2556 * lado);
  return { p, lado, centro, desenho: { topo: centro - 0.2799 * lado, base: centro + 0.2556 * lado }, zonas: { marca: pad + 23.25, pausar: 68, titulo: altura - pad - 2.16 * titulo } };
}

test("desktop: o cacho na faixa livre entre a marca e o titulo, centrado a 51 % quando cabe", () => {
  const arte = regra(".login-motion-art");
  assert.match(arte, /--motion-free-top: calc\(max\(var\(--auth-visual-pad\) \+ 23\.25px, 68px\) \+ 25px\);/);
  assert.match(arte, /100cqh - var\(--auth-visual-pad\) - 2\.16 \* var\(--auth-title-size\) - 25px/);
  assert.match(arte, /\(var\(--motion-free-bottom\) - var\(--motion-free-top\)\) \* 1\.8677/);
  assert.match(arte, /--motion-side: min\(max\(100cqw, 100cqh\), 120\.67cqw, var\(--motion-fit\)\);/);
  assert.match(arte, /var\(--motion-free-top\) \+ 0\.2799 \* var\(--motion-side\),\n\s*51cqh,\n\s*var\(--motion-free-bottom\) - 0\.2556 \* var\(--motion-side\)/);
  assert.match(arte, /--motion-x: calc\(50cqw - 0\.5549 \* var\(--motion-side\)\);/);
  assert.match(arte, /--motion-y: calc\(var\(--motion-centre\) - 0\.4757 \* var\(--motion-side\)\);/);
  assert.match(regra(".login-motion-scene"), /container-type: size;/);
  // a faixa livre usa os mesmos numeros do painel e do titulo (uma fonte so)
  assert.match(regra(".login-visual", loginCss), /--auth-visual-pad: clamp\(24px, 3\.5vw, 44px\);[\s\S]*padding: var\(--auth-visual-pad\);/);
  assert.match(regra(".login-visual", loginCss), /--auth-title-size: clamp\(24px, 2\.4vw, 34px\);/);
  assert.match(regra(".login-visual-copy h2", loginCss), /500 var\(--auth-title-size\)\/1\.08/);
  assert.equal(+(CENTRO.x).toFixed(4), 0.5549);
  assert.equal(+(CENTRO.y).toFixed(4), 0.4757);
  assert.ok((685 - 283) / 1440 <= 0.2799, "0,2799 cobre a caixa de cima (283)");
  assert.ok((1052 - 685) / 1440 <= 0.2556, "0,2556 cobre a caixa de baixo (1052)");
  assert.ok(Math.abs(1 / (0.2799 + 0.2556) - 1.8677) < 0.001);
  assert.match(
    bloco("(min-width: 821px) and (orientation: portrait)"),
    /--motion-side: min\(max\(100cqw, 100cqh\), var\(--motion-fit\)\);/,
  );
  // os tamanhos de antes nao mudam (mesma escala, centro a 51 %); os baixos encolhem
  // e sobem so o necessario; em todos, 24 px ou mais de folga para a marca, o pausar e o titulo
  for (const [largura, altura] of [[1920, 1080], [1440, 900], [1366, 768], [1024, 768], [1440, 760], [1366, 657], [1280, 600], [1280, 590], [1280, 560], [2560, 1080]]) {
    const { p, lado, centro, desenho, zonas } = enquadra(largura, altura);
    const tag = `${largura}x${altura}`;
    assert.ok(1074 * (lado / 1440) <= 0.9 * p.w + 0.5, `${tag}: cabe na largura`);
    assert.ok(desenho.topo - Math.max(zonas.marca, zonas.pausar) >= 24, `${tag}: folga em cima ${desenho.topo - Math.max(zonas.marca, zonas.pausar)}`);
    assert.ok(zonas.titulo - desenho.base >= 24, `${tag}: folga embaixo ${zonas.titulo - desenho.base}`);
    if ([1920, 1440, 1366].includes(largura) && altura >= 768) {
      assert.equal(lado, Math.max(p.w, p.h), `${tag}: a escala de antes`);
      assert.ok(Math.abs(centro / altura - 0.51) < 1e-9, `${tag}: centro a 51 %`);
    }
  }
  // tablet em pe: o recorte centrado de antes (sem o teto da largura, que o reduziria a um selo)
  assert.equal(enquadra(834, 1194, { retrato: true }).lado, 1194);
});

test("a caixa da arte cai em pixel inteiro: o poster e o SVG ao vivo nao se deslocam na troca", () => {
  const regraArredondada = css.slice(css.indexOf("@supports (width: round(1.5px, 1px)) {"));
  for (const propriedade of ["top: round(var(--motion-y), 1px);", "left: round(var(--motion-x), 1px);", "width: round(var(--motion-side), 1px);", "height: round(var(--motion-side), 1px);"])
    assert.ok(regraArredondada.slice(0, regraArredondada.indexOf("}\n}")).includes(propriedade), propriedade);
  // o celular entra pelas mesmas variaveis, entao tambem cai em pixel inteiro
  const arte = regra(".login-motion-art", bloco("(max-width: 820px)"));
  assert.match(arte, /--motion-x: 0px;/);
});

test("celular: a linha 830 do master na borda de baixo da faixa, em qualquer altura de faixa", () => {
  const faixa = bloco("(max-width: 820px)");
  const arte = regra(".login-motion-art", faixa);
  assert.match(arte, /--motion-side: 100cqw;/);
  assert.match(arte, /--motion-x: 0px;/);
  const fator = Number(arte.match(/--motion-y: calc\(100cqh - ([\d.]+)cqw\);/)?.[1]);
  // o lado do master e a largura da faixa: a linha 830 cai na borda de baixo com erro
  // de arredondamento abaixo de 0,01 px em qualquer celular (ate 820 px)
  for (const largura of [320, 360, 390, 430, 640, 744, 820]) {
    const linha830 = -(fator / 100) * largura + (830 / 1440) * largura;
    assert.ok(Math.abs(linha830) < 0.01, `${largura} px: ${linha830}`);
  }
  // as tres faixas usam a mesma regra (a altura vem do container, nao de numeros soltos)
  assert.doesNotMatch(css, /calc\((240|200|140)px - /);
});
