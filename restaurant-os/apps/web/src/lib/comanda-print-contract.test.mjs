import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * A COMANDA IMPRIME: o CONTRATO do modulo (Onda 3, PR 3.3,
 * docs/movimento-brasa.md, secao "A comanda imprime").
 *
 * O comportamento mora em `comanda-print-motion.behavior.test.mjs`; aqui fica
 * o que faz o modulo continuar sendo da lingua da casa:
 *  - sem numero proprio de tempo ou curva: executado com OUTRO espelho
 *    rosMotion, ele sai com os numeros desse espelho;
 *  - o fallback da mola e o cubic-bezier que tokens.css declara;
 *  - o que ele pode animar e uma lista fechada, e o fonte nao escreve estilo,
 *    `aria`, foco, `forwards` nem `infinite`;
 *  - o detalhe liga a impressao UMA vez, pelo id, na `.order-sheet`;
 *  - a folha da rota continua sem `@keyframes` de impressao, o papel continua
 *    com o poligono que o modulo le e com o `overflow: clip` que segura a
 *    escala do carimbo.
 *
 * CRLF normalizado na leitura.
 */

const lib = dirname(fileURLToPath(import.meta.url));
const src = join(lib, "..");
const read = (relativePath) =>
  readFileSync(join(src, relativePath), "utf8").replace(/\r\n/g, "\n");
const docs = join(src, "..", "..", "..", "docs");

const modulo = read("components/orders/comanda-print-motion.ts");
const detalhe = read("components/orders/OrderDetailPanel.tsx");
const folha = read("components/orders/orders-v3.css");
const tokens = read("design-system/v2/tokens.css");
const brasaDoc = readFileSync(join(docs, "movimento-brasa.md"), "utf8").replace(/\r\n/g, "\n");

/** Codigo sem comentarios: o que o motor executa. */
const codigo = modulo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

function palco(tokensCss = {}) {
  const animations = [];
  const sheet = document.createElement("div");
  sheet.innerHTML = `<article class="order-comanda"><div class="order-paper">
      <span class="order-stamp">Paga</span></div></article>
    <section class="order-action"><div>a</div><div>b</div></section>`;
  document.body.append(sheet);
  const originals = {
    animate: HTMLElement.prototype.animate,
    rect: HTMLElement.prototype.getBoundingClientRect,
    media: window.matchMedia,
    computed: window.getComputedStyle,
  };
  window.matchMedia = () => ({ matches: false });
  window.getComputedStyle = () => ({ getPropertyValue: (name) => tokensCss[name] ?? "" });
  HTMLElement.prototype.getBoundingClientRect = () => ({
    top: 20, left: 20, bottom: 520, right: 560, width: 540, height: 500,
  });
  HTMLElement.prototype.animate = function (frames, options) {
    const animation = { element: this, frames, options, cancel() {} };
    animations.push(animation);
    return animation;
  };
  return {
    animations,
    sheet,
    restore() {
      sheet.remove();
      HTMLElement.prototype.animate = originals.animate;
      HTMLElement.prototype.getBoundingClientRect = originals.rect;
      window.matchMedia = originals.media;
      window.getComputedStyle = originals.computed;
    },
  };
}

test("sem numero proprio: com outro espelho rosMotion, a impressao sai com os numeros dele", () => {
  const { playComandaPrint } = loadComponent("components/orders/comanda-print-motion.ts", {
    "../../design-system/v2/motion-config": {
      rosMotion: {
        duration: { story: 1.1, context: 0.5, spring: 0.7 },
        stagger: 0.05,
        ease: { enter: [0.1, 0.2, 0.3, 0.4] },
      },
    },
  });
  const p = palco();
  try {
    playComandaPrint(p.sheet);
    const papel = p.animations.find((a) => a.element.matches(".order-paper"));
    const carimbo = p.animations.find((a) => a.element.matches(".order-stamp"));
    const acao = p.animations.filter((a) => a.element.parentElement?.matches(".order-action"));
    assert.equal(papel.options.duration, 1100);
    assert.equal(papel.options.easing, "cubic-bezier(0.1, 0.2, 0.3, 0.4)");
    assert.equal(carimbo.options.duration, 500);
    assert.equal(carimbo.options.delay, 700);
    assert.ok(acao.length === 2 && acao.every((a) => a.options.delay === 100));
  } finally {
    p.restore();
  }
});

test("os tokens da arvore vencem o espelho", () => {
  const { playComandaPrint } = loadComponent("components/orders/comanda-print-motion.ts");
  const p = palco({
    "--ros-duration-story": "800ms",
    "--ros-duration-context": "0.3s",
    "--ros-duration-spring": "450ms",
    "--ros-stagger": "50ms",
    "--ros-ease-enter": "cubic-bezier(0.2, 0.9, 0.3, 1)",
  });
  try {
    playComandaPrint(p.sheet);
    const papel = p.animations.find((a) => a.element.matches(".order-paper"));
    const carimbo = p.animations.find((a) => a.element.matches(".order-stamp"));
    assert.equal(papel.options.duration, 800);
    assert.equal(papel.options.easing, "cubic-bezier(0.2, 0.9, 0.3, 1)");
    assert.equal(carimbo.options.duration, 300);
    assert.equal(carimbo.options.delay, 450);
    const acao = p.animations.filter((a) => a.element.parentElement?.matches(".order-action"));
    assert.ok(acao.length === 2 && acao.every((a) => a.options.delay === 100), "dois passos do --ros-stagger da arvore");
  } finally {
    p.restore();
  }
});

test("o fallback da mola e o cubic-bezier que tokens.css declara antes do linear()", () => {
  const { SPRING_EASE_FALLBACK } = loadComponent("components/orders/comanda-print-motion.ts");
  const declarado = /--ros-ease-spring:\s*(cubic-bezier\([^)]*\));/.exec(tokens);
  assert.ok(declarado, "tokens.css perdeu o fallback da mola");
  assert.equal(SPRING_EASE_FALLBACK, declarado[1]);
  // E e o UNICO cubic-bezier literal do modulo: o resto vem do token ou do espelho.
  assert.deepEqual([...codigo.matchAll(/cubic-bezier\(\d/g)].length, 1);
});

test("lista fechada do que anima; o fonte nao escreve estilo, aria, foco, forwards nem infinite", () => {
  const { COMANDA_PRINT_PROPERTIES } = loadComponent("components/orders/comanda-print-motion.ts");
  assert.deepEqual(
    [...COMANDA_PRINT_PROPERTIES].sort(),
    ["clipPath", "filter", "opacity", "scale", "transform"],
  );
  // Nenhuma propriedade de layout (tamanho, margem, posicao) num quadro.
  const chaves = [...codigo.matchAll(/\{\s*([a-zA-Z]+):\s*[^,}]+/g)].map((m) => m[1]);
  for (const proibida of ["height", "width", "top", "left", "margin", "padding", "inset"]) {
    assert.ok(!chaves.includes(proibida), `quadro anima ${proibida}`);
  }
  assert.doesNotMatch(codigo, /\.style\b/, "estilo inline fica preso");
  assert.doesNotMatch(codigo, /setAttribute|aria-|\.focus\(|tabIndex/, "a impressao e so visual");
  assert.doesNotMatch(codigo, /fill:\s*"(forwards|both)"/, "nada preso no fim");
  assert.doesNotMatch(codigo, /iterations|Infinity|infinite/, "nada para sempre");
  // As guardas do molde operational-motion, todas no fonte.
  assert.match(codigo, /doc\.hidden/);
  assert.match(codigo, /prefers-reduced-motion: reduce/);
  assert.match(codigo, /addEventListener\("visibilitychange"/);
  assert.match(codigo, /removeEventListener\("visibilitychange"/);
});

test("o detalhe liga a impressao UMA vez, pelo id do pedido, na folha", () => {
  assert.equal(
    [...detalhe.matchAll(/useComandaPrint</g)].length,
    1,
    "uma chamada so",
  );
  assert.match(detalhe, /const sheetRef = useComandaPrint<HTMLDivElement>\(orderId\);/);
  assert.match(detalhe, /const orderId = order\?\.id \?\? null;/);
  assert.match(detalhe, /<div className="order-sheet" ref=\{sheetRef\}>/);
  assert.match(detalhe, /import \{ useComandaPrint \} from "\.\/comanda-print-motion";/);
});

test("a folha da rota: sem keyframe de impressao, o poligono que o modulo le e o overflow que segura o carimbo", () => {
  assert.doesNotMatch(folha, /@keyframes[^{]*(print|stamp|swap|imprim)/i);
  const papel = /\n\.orders-center \.order-paper \{([^}]*)\}/.exec(folha);
  assert.ok(papel, "a regra do papel mudou de forma");
  assert.match(papel[1], /clip-path: polygon\(/, "o papel e recortado por poligono");
  assert.match(papel[1], /overflow: clip;/, "o carimbo na escala 1,8 nao estende a rolagem");
});

test("a pagina da linguagem documenta a impressao com os tokens que o modulo le", () => {
  assert.match(brasaDoc, /^## A comanda imprime \(Pedidos, Onda 3, 12\/11\/2026\)$/m);
  for (const token of [
    "--ros-duration-story",
    "--ros-duration-context",
    "--ros-duration-spring",
    "--ros-ease-enter",
    "--ros-ease-spring",
    "--ros-stagger",
  ]) {
    assert.ok(brasaDoc.includes(`\`${token}\``), `a pagina cita ${token}`);
    assert.ok(modulo.includes(`"${token}"`), `o modulo le ${token}`);
  }
  assert.ok(brasaDoc.includes("comanda-print-contract.test.mjs"));
});
