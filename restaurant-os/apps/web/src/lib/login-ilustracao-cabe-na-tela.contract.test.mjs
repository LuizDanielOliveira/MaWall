import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * A ILUSTRACAO DO LOGIN CABE NA TELA QUE A PEDE (17/09/2026).
 *
 * Medido: restaurant-service-illustration-v3.webp tinha 291.464 B em
 * 1536x1024 e era o UNICO arquivo servido para a cena do login. Sao 40 % do
 * orcamento de transferencia da pagina (716.800 B) e /login transferia
 * ~713 KB — 3 KB abaixo do teto. Num celular de 390 px a faixa tem 230 px de
 * altura (login.css, @media (max-width: 640px)) e mesmo assim baixava 1,5
 * milhao de pixels.
 *
 * A correcao e um `srcset` com cinco candidatos DERIVADOS do mesmo arquivo
 * (480w, 768w, 1024w, 1280w e o original de 1536w) e um `sizes` coerente
 * com a grade real de login.css. A 1280w existe por causa do desktop de
 * 1920 px: com o painel a 63 % (1210 px) a 1024w nao alcanca e o navegador
 * caia no original de 291 KB — a 3 KB do teto de transferencia da pagina. Nada disso aparece como erro de compilacao:
 * apagar uma variante do disco deixa o build verde e o navegador cai no
 * fallback de 291 KB em silencio; remover o `srcset` idem. Por isso o
 * contrato mora aqui.
 *
 * Perturbacoes registradas (cada uma reprova sozinha):
 *   - apagar restaurant-service-illustration-v3-480w.webp -> "existe";
 *   - remover `srcSet` ou `sizes` do <motion.img> -> "LoginPage";
 *   - trocar uma variante por um reencode maior que a seguinte -> "menor";
 *   - reencodar a 480w acima de 40 KB -> "< 40000 B";
 *   - gerar uma variante com outra largura -> "dimensoes".
 */

const lib = dirname(fileURLToPath(import.meta.url));
const web = join(lib, "..", "..");
const brand = join(web, "public", "assets", "brand");
const base = "restaurant-service-illustration-v3";

const semComentarios = (texto) =>
  texto
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//"))
    .join("\n");

const loginPage = semComentarios(
  readFileSync(join(web, "src", "auth", "LoginPage.tsx"), "utf8").replace(
    /\r\n/g,
    "\n",
  ),
);

/*
 * Os quatro candidatos, do menor para o maior. A largura e a que o `srcset`
 * declara; a altura segue o 3:2 do original (683 e o arredondamento do sharp
 * para 1024 * 1024 / 1536 = 682,67).
 */
const candidatos = [
  {
    arquivo: `${base}-480w.webp`,
    descritor: "480w",
    largura: 480,
    altura: 320,
  },
  {
    arquivo: `${base}-768w.webp`,
    descritor: "768w",
    largura: 768,
    altura: 512,
  },
  {
    arquivo: `${base}-1024w.webp`,
    descritor: "1024w",
    largura: 1024,
    altura: 683,
  },
  {
    arquivo: `${base}-1280w.webp`,
    descritor: "1280w",
    largura: 1280,
    altura: 853,
  },
  { arquivo: `${base}.webp`, descritor: "1536w", largura: 1536, altura: 1024 },
];

/*
 * Leitor minimo de dimensoes WebP, sem dependencia. O container e RIFF:
 * "RIFF" <tamanho> "WEBP" e o primeiro chunk diz o formato.
 *   VP8  (lossy): frame tag (3 B) + start code 9d 01 2a + largura/altura em
 *                 uint16 LE, 14 bits uteis cada.
 *   VP8L (lossless): assinatura 0x2f + 28 bits (14 largura-1, 14 altura-1).
 *   VP8X (estendido): flags (4 B) + canvas largura-1 e altura-1 em 24 bits LE.
 */
const dimensoesWebp = (buffer) => {
  assert.equal(buffer.toString("latin1", 0, 4), "RIFF", "cabecalho RIFF");
  assert.equal(buffer.toString("latin1", 8, 12), "WEBP", "cabecalho WEBP");
  const chunk = buffer.toString("latin1", 12, 16);
  if (chunk === "VP8 ") {
    assert.equal(buffer[23], 0x9d, "start code VP8");
    assert.equal(buffer[24], 0x01, "start code VP8");
    assert.equal(buffer[25], 0x2a, "start code VP8");
    return {
      largura: buffer.readUInt16LE(26) & 0x3fff,
      altura: buffer.readUInt16LE(28) & 0x3fff,
    };
  }
  if (chunk === "VP8L") {
    assert.equal(buffer[20], 0x2f, "assinatura VP8L");
    const bits = buffer.readUInt32LE(21);
    return {
      largura: (bits & 0x3fff) + 1,
      altura: ((bits >>> 14) & 0x3fff) + 1,
    };
  }
  if (chunk === "VP8X") {
    return {
      largura: buffer.readUIntLE(24, 3) + 1,
      altura: buffer.readUIntLE(27, 3) + 1,
    };
  }
  assert.fail(`chunk WebP desconhecido: ${JSON.stringify(chunk)}`);
};

test("LoginPage monta o srcset com os quatro candidatos e um sizes", () => {
  const img = loginPage.match(
    /<motion\.img\s+className="login-human-scene-image"[\s\S]*?\/>/,
  );
  assert.ok(img, 'o <motion.img className="login-human-scene-image"> existe');
  const marcacao = img[0];

  assert.match(
    marcacao,
    new RegExp(`\\ssrc="/assets/brand/${base}\\.webp"`),
    "o `src` continua no original (fallback para quem ignora srcset)",
  );

  const srcSet = marcacao.match(/\ssrcSet="([^"]+)"/);
  assert.ok(srcSet, "o <motion.img> declara `srcSet`");
  const declarados = srcSet[1]
    .split(",")
    .map((parte) => parte.trim().split(/\s+/));
  assert.deepEqual(
    declarados,
    candidatos.map((c) => [`/assets/brand/${c.arquivo}`, c.descritor]),
    "o srcset lista exatamente os cinco candidatos, do 480w ao 1536w",
  );

  const sizes = marcacao.match(/\ssizes="([^"]+)"/);
  assert.ok(
    sizes,
    "o <motion.img> declara `sizes` (sem ele o navegador assume 100vw)",
  );
  assert.match(
    sizes[1],
    /\(max-width: 820px\) 100vw/,
    "abaixo de 820px a grade vira uma coluna: a cena e 100vw",
  );

  // O que NAO pode mudar junto: prioridade, decodificacao e decoracao.
  assert.match(marcacao, /\sfetchPriority="high"/, 'fetchPriority="high"');
  assert.match(marcacao, /\sdecoding="async"/, 'decoding="async"');
  assert.match(marcacao, /\salt=""/, 'alt="" (decoracao)');
  assert.match(marcacao, /\sdraggable=\{false\}/, "draggable={false}");
});

test("as quatro variantes existem e cada uma e menor que a seguinte", () => {
  const tamanhos = candidatos.map((c) => {
    const caminho = join(brand, c.arquivo);
    assert.ok(
      existsSync(caminho),
      `${c.arquivo} existe em public/assets/brand`,
    );
    return statSync(caminho).size;
  });
  for (let i = 1; i < tamanhos.length; i += 1) {
    assert.ok(
      tamanhos[i - 1] < tamanhos[i],
      `${candidatos[i - 1].arquivo} (${tamanhos[i - 1]} B) e menor que ${candidatos[i].arquivo} (${tamanhos[i]} B)`,
    );
  }
  assert.ok(
    tamanhos[0] < 40_000,
    `a 480w pesa ${tamanhos[0]} B; o contrato exige < 40000 B (era 291464 B)`,
  );
});

test("as dimensoes reais dos webp sao 480x320, 768x512, 1024x683 e 1536x1024", () => {
  for (const c of candidatos) {
    const buffer = readFileSync(join(brand, c.arquivo));
    const { largura, altura } = dimensoesWebp(buffer);
    assert.deepEqual(
      { largura, altura },
      { largura: c.largura, altura: c.altura },
      `${c.arquivo}: dimensoes ${largura}x${altura}, esperado ${c.largura}x${c.altura}`,
    );
  }
});
