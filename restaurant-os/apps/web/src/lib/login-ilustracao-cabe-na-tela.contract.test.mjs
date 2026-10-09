import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/* O painel do login e o motion da marca sobre papel: video H.264 em laco com um
   poster vetorial do mesmo quadro de abertura (art/login-motion-flat). */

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
const css = semComentarios(read("src", "login.css"));
const assets = read("src", "auth", "login-motion-assets.ts");

const regra = (seletor) => {
  const inicio = css.indexOf(`${seletor} {`);
  assert.ok(inicio >= 0, `regra ${seletor} existe em login.css`);
  return css.slice(inicio, css.indexOf("}", inicio));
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
  assert.match(painel, /background:\s*#fbf9f5/);
  assert.match(painel, /color:\s*#211b1c/);
  assert.doesNotMatch(css, /brand-motion"\]\s+\.login-motion-scene::after/);
});

test("os posters sao vetoriais, autocontidos e com o recorte de cada video", () => {
  const url = (nome) => {
    const achado = assets.match(
      new RegExp(`"(/assets/brand/${nome}\\?v=[0-9a-f]{16})"`),
    );
    assert.ok(achado, `${nome} esta em login-motion-assets.ts`);
    return achado[1];
  };
  const svg = (nome) => {
    url(nome);
    return readFileSync(join(brand, nome), "utf8");
  };
  const quadrado = svg("login-motion-poster.svg");
  const faixa = svg("login-motion-poster-mobile.svg");
  assert.match(quadrado, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 1440 1440"/);
  // O video do celular e o recorte de largura inteira do master a partir de y 8.
  assert.match(faixa, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 8 1440 960"/);
  for (const corpo of [quadrado, faixa]) {
    assert.doesNotMatch(corpo, /<(script|image|foreignObject)\b|href="http/);
    assert.doesNotMatch(corpo, /NaN|undefined/);
  }
});
