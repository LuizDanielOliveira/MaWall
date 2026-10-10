import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/* O motion ao vivo do login e o MESMO filme do master, quadro a quadro: o worker
   corta cada quadro em camadas estaveis (film.LAYER_KEYS) e manda so o que mudou;
   o thread principal aplica. Aqui os 480 quadros do laco passam pelos dois lados
   (motion-frames.js no Node e o BrandMotionPlayer de verdade num SVG do jsdom). */

const base = new URL("../auth/brand-motion/", import.meta.url);
const { buildFilm, LAYER_KEYS, POSTER_CLIMAX, TOTAL } = await import(
  new URL("film.js", base)
);
const { loadArt, pickArtFiles } = await import(new URL("art-loader.js", base));
const { createPatchSource, START_FRAME, OP } = await import(
  new URL("motion-frames.js", base)
);
const { createRenderer, FPS } = await import(new URL("engine.js", base));
const artFiles = readdirSync(new URL("art/", base)).map((file) => `art/${file}`);
const art = await loadArt({
  list: artFiles,
  importer: (file) => import(new URL(file, base)),
});
const { BrandMotionPlayer, shadowClipsResolve } = loadComponent("auth/brand-motion/player.ts");

const SVG = "http://www.w3.org/2000/svg";
// O serializador de HTML escreve <path></path> onde o motor escreveu <path/>.
const closeTags = (svg) =>
  svg.replace(/<([A-Za-z][^\s/>]*)([^>]*?)\/>/g, "<$1$2></$1>");
/** Troca cada url(#id) pelo desenho do recorte e tira as definicoes: ids nao importam. */
const inlineClips = (svg) => {
  const clips = new Map();
  const body = svg.replace(
    /<clipPath id="([^"]+)">(.*?)<\/clipPath>/g,
    (_, id, shape) => {
      clips.set(id, shape);
      return "";
    },
  );
  return body
    .replace(/<defs><\/defs>/g, "")
    .replace(/clip-path="url\(#([^)]+)\)"/g, (_, id) => {
      assert.ok(clips.has(id), `recorte ${id} definido`);
      return `clip-path="${clips.get(id)}"`;
    });
};

test("the live motion opens on the poster frame and covers the whole seamless loop", () => {
  assert.equal(START_FRAME, POSTER_CLIMAX);
  assert.equal(TOTAL, 480);
  assert.equal(new Set(LAYER_KEYS).size, LAYER_KEYS.length, "chaves unicas");
  assert.ok(
    !Object.values(art.source).includes("placeholder"),
    "toda janela tem arte",
  );
  // O worker importa exatamente os modulos que as ferramentas acham em art/.
  const worker = readFileSync(new URL("login-motion.worker.js", base), "utf8");
  for (const file of pickArtFiles(artFiles))
    assert.match(
      worker,
      new RegExp(`"${file.replace(".", "\\.")}": \\w+`),
      `${file} no worker`,
    );
});

test("joined layers draw the same picture as the master frame (ids aside)", () => {
  const film = buildFilm({ art });
  const renderer = createRenderer(film);
  for (const frame of [0, 40, 100, 140, 226, 324, 362, 382, 420, 450]) {
    const master = renderer
      .render(frame / FPS)
      .match(
        /^<svg[^>]*>(?:<defs>(.*?)<\/defs>)?<rect width="1440" height="1440" fill="#fbf9f5"\/>(.*)<\/svg>$/,
      );
    assert.ok(master, `q ${frame}: forma do master`);
    const layers = renderer.renderLayers(frame / FPS);
    assert.equal(layers.length, LAYER_KEYS.length);
    assert.equal(
      inlineClips(layers.join("")),
      inlineClips((master[1] ?? "") + master[2]),
      `q ${frame}`,
    );
    assert.doesNotMatch(layers.join(""), /NaN|undefined/);
  }
});

test("every frame rebuilt from operations equals the frame drawn from scratch", () => {
  const film = buildFilm({ art });
  const source = createPatchSource(film);
  const renderer = createRenderer(film);
  const host = document.createElement("div");
  document.body.append(host);
  try {
    // the shadow-root path (what Chromium takes after its clip probe)
    const player = new BrandMotionPlayer(host, source.keys, source.start, source.total, "0 0 1440 1440", true);
    player.setKeyframe(source.keyframe);
    let slices = 0;
    while (!player.mountStep(12_000)) slices += 1;
    assert.ok(slices >= 3, "a abertura monta em fatias");
    const groups = [...host.shadowRoot.querySelectorAll("svg[data-k]")];
    assert.equal(host.children.length, 0, "the layers live in the shadow root");
    assert.deepEqual(
      groups.map((group) => [group.namespaceURI, group.tagName, group.getAttribute("data-k"), group.getAttribute("viewBox")]),
      LAYER_KEYS.map((key) => [SVG, "svg", key, "0 0 1440 1440"]),
    );
    const counts = new Map();
    let frames = 0;
    for (let next = source.next(); next; next = source.next()) {
      for (let index = 0; index < next.ops.length; ) {
        const code = next.ops[index + 1];
        counts.set(code, (counts.get(code) ?? 0) + 1);
        index +=
          code === OP.SET || code === OP.INSERT
            ? 5
            : code === OP.UNWRAP
              ? 3
              : code === OP.WRAP
                ? 5 + next.ops[index + 4] * 2
                : code === OP.WRAPN
                  ? 6 + next.ops[index + 5] * 2
                  : 4;
      }
      player.addPatches(next.frame, [next.ops]);
      // odd frames parse their new nodes ahead (the login's arming timer), even
      // frames parse inside apply(): both paths must land on the same DOM
      if (frames % 2) player.prepareNext();
      assert.equal(player.advance(1), 1);
      assert.equal(player.frame, next.frame);
      const want = renderer.renderLayers(next.frame / FPS);
      want.forEach((layer, index) =>
        assert.equal(
          groups[index].innerHTML,
          closeTags(layer),
          `q ${next.frame} ${LAYER_KEYS[index]}`,
        ),
      );
      frames += 1;
    }
    assert.equal(frames, TOTAL);
    assert.equal(player.frame, START_FRAME, "o laco fecha no quadro de abertura");
    assert.ok(player.complete);
    // Quase tudo e setAttribute; html novo so onde algo nasce.
    assert.ok(counts.get(OP.SET) > 20 * (counts.get(OP.HTML) ?? 0));
  } finally {
    host.remove();
  }
});

test("skipped frames applied in one task land on the same frame", () => {
  const film = buildFilm({ art });
  const source = createPatchSource(film);
  const renderer = createRenderer(film);
  const host = document.createElement("div");
  document.body.append(host);
  try {
    // the fallback path: layers straight in the host, positioned inline
    const player = new BrandMotionPlayer(host, source.keys, source.start, source.total, "0 0 1440 1440", false);
    assert.equal(host.shadowRoot, null);
    assert.match(host.firstElementChild.getAttribute("style"), /position: ?absolute/);
    player.setKeyframe(source.keyframe);
    while (!player.mountStep(Infinity));
    const all = [];
    for (let next = source.next(); next; next = source.next()) all.push(next.ops);
    // Only the first 40 frames arrived: a jump of 90 stops at what exists.
    player.addPatches((START_FRAME + 1) % TOTAL, all.slice(0, 40));
    assert.equal(player.advance(90), 40);
    player.addPatches((START_FRAME + 41) % TOTAL, all.slice(40));
    // The assembly (q 24-60) and the rewind are the heaviest stretch: jump into it.
    // composed catch-ups (the login's late ticks): a whole lap in strides of 2 and 3
    const strides = [7, 1, 23, 60, 3];
    for (let covered = 94; covered < 94 + 480; covered += strides.at(-1)) strides.push(strides.length % 2 ? 2 : 3);
    for (const jump of strides) {
      assert.equal(player.advance(jump), jump);
      const want = renderer.renderLayers(player.frame / FPS);
      [...host.querySelectorAll(":scope > svg[data-k]")].forEach((group, index) =>
        assert.equal(group.innerHTML, closeTags(want[index]), `q ${player.frame}`),
      );
    }
  } finally {
    host.remove();
  }
});

test("the shadow-root clip probe leaves nothing behind and never guesses", () => {
  const host = document.createElement("div");
  document.body.append(host);
  try {
    // jsdom has no hit testing: inconclusive, so no (and not cached as a verdict)
    assert.equal(shadowClipsResolve(host), false);
    assert.equal(host.childNodes.length, 0, "the probe host is gone");
    assert.equal(host.shadowRoot, null, "the real host never got a shadow root");
  } finally {
    host.remove();
  }
});
