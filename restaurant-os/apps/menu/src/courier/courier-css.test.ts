import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { RUN_TOKEN_PATTERN } from "./api.ts";
import { COURIER_PATH, tokenFromPath } from "./route.ts";

/*
 * A FOLHA DO PORTAL SOB AS MESMAS TRES REGRAS DA LOJA.
 *
 * `css-cascade.test.mjs` varre so `src/*.css` e por isso nao enxerga esta
 * folha; deixar de medi-la seria exatamente a porta pela qual "198
 * declaracoes escolhiam o proprio numero" voltaria. As regras sao as mesmas,
 * e a folha e lida como texto, sem parser.
 */

const read = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8").replace(/\r\n/g, "\n");

const stripComments = (css: string) =>
  css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));

const css = stripComments(read("./courier.css"));

test("a folha inteira mora na camada 'screens', e a ordem das camadas nao e redeclarada", () => {
  const body = css.trim();
  assert.ok(
    body.startsWith("@layer screens {"),
    "o primeiro statement tem de abrir a camada",
  );
  assert.ok(body.endsWith("}"));
  assert.equal(
    body.match(/@layer\s+[a-z0-9, ]+;/g),
    null,
    "a ordem das camadas so se declara em shop-tokens.css",
  );
  let depth = 0;
  for (let index = "@layer screens {".length; index < body.length; index += 1) {
    if (body[index] === "{") depth += 1;
    if (body[index] === "}") {
      if (depth === 0)
        assert.equal(
          index,
          body.length - 1,
          "regra fora da camada depois do fechamento",
        );
      depth -= 1;
    }
  }
  assert.equal(depth, -1);
});

/*
 * O PORTAL v2 (Claude Design, 30/09/2026) TEM ESCALA PROPRIA: os tamanhos do
 * desenho, em rem, declarados uma vez no bloco `.crun` (`--crun-fs-*`). A
 * regra continua a mesma — nenhuma declaracao escolhe o proprio numero —, so
 * que os papeis agora sao os do portal. E em rem, nunca px: a fonte do
 * aparelho manda.
 */
const palette = (() => {
  const start = css.indexOf("  .crun {\n");
  assert.ok(start > 0, "o bloco da paleta (.crun) sumiu da folha");
  const end = css.indexOf("\n  }\n", start);
  return css.slice(start, end);
})();

test("nenhum font-size literal: so a escala do portal (em rem) e a da loja", () => {
  const allowed =
    /^(?:var\(--store-(?:text|glyph)-[a-z-]+\)|var\(--crun-fs-[0-9-]+\)|inherit)$/;
  const offenders = [...css.matchAll(/font-size\s*:\s*([^;{}]+);/g)]
    .map((match) => match[1].trim())
    .filter((value) => !allowed.test(value));
  assert.deepEqual(offenders, []);
  // A escala mesma: so rem, nenhum degrau em px.
  const steps = [...palette.matchAll(/--crun-fs-[0-9-]+:\s*([^;]+);/g)].map(
    (match) => match[1].trim(),
  );
  assert.ok(steps.length >= 20, "a escala do desenho tem mais de 20 degraus");
  assert.deepEqual(
    steps.filter((value) => !/^\d*\.?\d+rem$/.test(value)),
    [],
  );
});

test("nenhum !important, e nenhum color-mix em fundo ou texto (a sonda de contraste nao o le)", () => {
  assert.equal(css.includes("!important"), false);
  const offenders = [
    ...css.matchAll(
      /(background|background-color|color)\s*:\s*([^;{}]*color-mix[^;{}]*);/g,
    ),
  ].map((match) => match[0]);
  assert.deepEqual(offenders, []);
});

test("as cores do desenho moram num bloco so; nenhuma regra escolhe a propria cor", () => {
  // Fora do bloco da paleta (e do fundo do documento), nenhum hex nem rgba:
  // toda regra le um token `--crun-*`.
  const outside = css
    .replace(palette, "")
    .replace(/html,\s*body\s*\{[^}]*\}/, "");
  assert.deepEqual(
    [...outside.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g)].map((m) => m[0]),
    [],
  );
  // O fundo da pagina e o mesmo grafite do token.
  assert.match(css, /html,\s*body\s*\{[^}]*background:\s*#141416;/);
  assert.match(palette, /--crun-bg:\s*#141416;/);
  // Os tons que o desenho fixou: laranja das acoes, verde do entregue, ambar
  // do dinheiro, azul da maquininha.
  for (const [token, value] of [
    ["--crun-accent", "#f0765a"],
    ["--crun-ok", "#5fd39a"],
    ["--crun-warn", "#f2b35b"],
    ["--crun-blue", "#9fb0ff"],
  ])
    assert.match(palette, new RegExp(`${token}:\\s*${value};`), token);
});

test("a acao em voo tem resposta visivel: o botao tocado fica inteiro e pulsa", () => {
  /*
   * `button:disabled` apaga TODOS os botoes em 0,6 enquanto o POST viaja (ate
   * 25 s): ao sol, de luva, isso nao e resposta nenhuma ao toque. O botao com
   * `aria-busy` volta a forca total, e o anel do pulso — o mesmo keyframe do
   * ponto vivo da posicao — entra para quem aceita movimento.
   */
  assert.match(
    css,
    /\.crun \[aria-busy=["']true["']\]\s*\{\s*opacity:\s*1;\s*\}/,
  );
  const motion = css.slice(
    css.indexOf("@media (prefers-reduced-motion: no-preference)"),
  );
  assert.match(
    motion.slice(0, motion.indexOf("@keyframes")),
    /\.crun \[aria-busy=["']true["']\]\s*\{\s*animation:\s*crun-pulso /,
  );
});

test("o documento do portal: CSP marcada, noindex, sem referer, tema do aparelho, sem script inline", () => {
  const html = read("../../courier.html");
  assert.ok(html.includes("<!--CSP-->"));
  assert.ok(
    html.includes(
      '<meta name="robots" content="noindex, nofollow, noarchive" />',
    ),
  );
  assert.ok(html.includes('<meta name="referrer" content="no-referrer" />'));
  assert.ok(html.includes('<html lang="pt-BR" data-theme="auto">'));
  assert.ok(
    html.includes('<script type="module" src="/src/courier/main.ts"></script>'),
  );
  assert.equal((html.match(/<script/g) ?? []).length, 1);
  assert.equal(html.includes("style="), false);
});

test("a rota: /pedir/e/<token>, token intacto, nada mais e rota", () => {
  const token = "3fV9kQzR8wL2aB7cD9eF1gH3jK5mN7pQ9rS1tU3vW5xY7zA";
  assert.equal(tokenFromPath(`/pedir/e/${token}`), token);
  assert.equal(tokenFromPath(`/pedir/e/${token}/`), token);
  assert.equal(tokenFromPath("/pedir/e/curto"), null);
  assert.equal(tokenFromPath("/pedir/cantina/p/abcdefghijklmnop"), null);
  assert.equal(tokenFromPath(`/pedir/e/${token}/x`), null);
  // O mesmo formato nos tres lugares que o reconhecem.
  assert.equal(
    COURIER_PATH.source,
    "^\\/pedir\\/e\\/([A-Za-z0-9_-]{16,128})\\/?$",
  );
  assert.equal(RUN_TOKEN_PATTERN.source, "^[A-Za-z0-9_-]{16,128}$");
  const serve = read("../../serve.mjs");
  assert.ok(
    serve.includes(
      "export const COURIER_PATH = /^\\/pedir\\/e\\/([A-Za-z0-9_-]{16,128})\\/?$/;",
    ),
  );
});

test("o bundle do portal nao importa React nem o cliente da loja", () => {
  const sources = [
    "./main.ts",
    "./app.ts",
    "./render.ts",
    "./api.ts",
    "./model.ts",
    "./state.ts",
    "./position.ts",
    "./storage.ts",
    "./strings.ts",
    "./route.ts",
  ];
  for (const source of sources) {
    const text = read(source);
    assert.equal(/from ["']react/.test(text), false, `${source} importa React`);
    assert.equal(
      /from ["']\.\.\/api(?:\.ts)?["']/.test(text),
      false,
      `${source} importa o cliente da loja`,
    );
    assert.equal(
      /from ["']\.\.\/strings(?:\.ts)?["']/.test(text),
      false,
      `${source} importa o dicionario da loja`,
    );
  }
});

/*
 * O NOME NAO DESCE UMA LETRA POR LINHA.
 *
 * FOTO DO DONO, 18/09/2026: "teste Canalle" empilhado na vertical, uma letra
 * por linha, no cabecalho do Portal. A causa nao e "css apertado": e uma
 * linha flex SEM `wrap` com dois filhos de pisos opostos. O nome tinha
 * `min-width: 0` (piso zero) e `overflow-wrap: anywhere` (quebra em qualquer
 * caractere); a pilula tinha `white-space: nowrap` e piso automatico, ou seja
 * o texto inteiro numa linha so, e nunca cedia. Todo o espaco negativo caia
 * em quem podia encolher.
 *
 * O GATILHO E UM TEXTO DE ~50 CARACTERES: "Em rota · N a entregar · M
 * aguardando o restaurante", em peso 700, sozinho mais largo que a linha util
 * de um celular. Mas o defeito NAO e o texto — e a cadeia, que quebra com
 * qualquer texto longo o bastante. Por isso o que este caso trava e a CADEIA,
 * e nao o comprimento da frase: ela vai mudar quando o toque do motoboy
 * entrar, e o conserto tem de sobreviver a isso.
 *
 * NO PORTAL v2 (30/09/2026) a cadeia e outra e a garantia e a mesma: a pilula
 * diz UMA palavra de estado (o desenho a fixou assim), e o cabecalho quebra
 * linha — o nome tem um piso de largura (`flex-basis`) e, quando a pilula nao
 * cabe ao lado dele, e ELA que desce, nunca o nome que vira coluna.
 */
test("o cabecalho QUEBRA em vez de espremer o nome ate uma letra", async () => {
  const cabecalho = css.match(/\.crun-hd\s*\{([^}]*)\}/);
  assert.ok(cabecalho, "nao achei .crun-hd");
  assert.match(
    cabecalho[1],
    /flex-wrap:\s*wrap/,
    "sem `flex-wrap`, o espaco negativo cai todo no nome e ele vira uma coluna de letras",
  );
  const nome = css.match(/\.crun-hd__id\s*\{([^}]*)\}/);
  assert.ok(nome, "nao achei .crun-hd__id");
  assert.match(
    nome[1],
    /flex:\s*1\s+1\s+\d+(?:\.\d+)?rem/,
    "o nome precisa de um piso de largura: e ele que obriga a pilula a descer",
  );
  const loja = css.match(/\.crun-hd__store\s*\{([^}]*)\}/);
  assert.ok(loja, "nao achei .crun-hd__store");
  assert.match(loja[1], /overflow-wrap:\s*break-word/);
  // A pilula e uma palavra de estado: curta o bastante para nunca ser ela a
  // empurrar o nome (o maior rotulo cabe numa linha ao lado dele a 360 px).
  const { ct } = await import("./strings.ts");
  for (const text of Object.values(ct.pill))
    assert.ok(text.length <= 16, `pilula longa demais: ${text}`);
});

test("nenhuma regra desta folha parte palavra no meio", () => {
  /*
   * `overflow-wrap: anywhere` e o que transforma "estreito" em "uma letra por
   * linha": ele autoriza a quebra entre QUAISQUER dois caracteres e, de
   * quebra, zera a largura minima que o navegador reserva para o elemento.
   * `break-word` quebra ENTRE palavras e so parte a palavra que sozinha nao
   * cabe — que e o caso raro de verdade (um nome de rua enorme), nao a regra.
   */
  const ocorrencias = [...css.matchAll(/overflow-wrap:\s*anywhere/g)];
  assert.equal(
    ocorrencias.length,
    0,
    `achei ${ocorrencias.length} uso(s) de \`overflow-wrap: anywhere\`. Use \`break-word\`: ` +
      "partir no meio de uma palavra e o que produziu a foto de 18/09/2026.",
  );
  // Auto-teste: se a leitura parar de achar a propriedade, este caso passaria
  // verde por nao achar nada. A folha declara quebra em algum lugar.
  assert.ok(
    /overflow-wrap:\s*break-word/.test(css),
    "a folha deveria declarar `break-word` em algum lugar; leitura quebrada",
  );
});
