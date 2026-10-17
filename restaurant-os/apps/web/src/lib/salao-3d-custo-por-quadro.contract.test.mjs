import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * O CUSTO POR QUADRO DO SALAO (09/09/2026).
 *
 * Relato: "o desempenho parece baixo, o fps falando em modo de jogo, ao mexer
 * no mapa é lento". O console trazia o numero: `[Violation]
 * 'requestAnimationFrame' handler took 328ms` — um unico quadro de 328 ms.
 *
 * Medido no showroom autonomo com WebGL por software, arrastando a camera por
 * 90 passos (a mediana do intervalo entre quadros):
 *
 *   com transmission ............................. 3.316,5 ms
 *   sem transmission ............................. 1.633,3 ms   (2,03x)
 *   sem transmission + sombra 1024 ............... 1.550,0 ms   (so 5% a mais)
 *   sem transmission + resolucao adaptativa ...... 1.033,2 ms   (3,21x)
 *
 * O numero absoluto nao vale nada — software e lento. O que vale e a razao
 * entre eles, na mesma maquina e no mesmo percurso.
 *
 * As duas decisoes que sobraram sao invisiveis para o TypeScript e faceis de
 * desfazer sem querer. Este contrato existe para elas.
 */

const lib = dirname(fileURLToPath(import.meta.url));
const mapa = join(lib, "..", "components", "floor-map");
const semComentarios = (texto) =>
  texto
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//") && !linha.trimStart().startsWith("*"))
    .join("\n");
const ler = (nome) =>
  semComentarios(readFileSync(join(mapa, nome), "utf8").replace(/\r\n/g, "\n"));

test("nenhum material do salao liga refracao: ela custa a cena inteira de novo", () => {
  // `transmission` faz o three renderizar a cena opaca INTEIRA num alvo do
  // tamanho da viewport antes de desenhar o vidro, todo quadro. Aqui o vidro
  // sao portas de forno e prateleiras de poucos centimetros, vistas de cima:
  // nao ha nada atras delas para refratar, e o preco e o dobro do quadro.
  for (const arquivo of [
    "studio-equipment-geometry.ts",
    "studio-accessory-geometry.ts",
    "studio-staff-geometry.ts",
    "StudioSurfaceMaterial.tsx",
    "SalonFurniture.tsx",
  ]) {
    const fonte = ler(arquivo);
    assert.ok(
      !/\btransmission\b\s*[:=]/.test(fonte),
      `${arquivo} voltou a pedir refracao — meça antes de reabrir esta decisao`,
    );
  }
});

test("painel transvazado continua sem sombra de caixa, e o vidro macico continua com a dele", () => {
  // O marcador antigo era `finish.transmission`, que existia por efeito colateral
  // da refracao. Sem ele o painel passaria a projetar sombra de caixa. `surface`
  // NAO serve de substituto: das tres pecas com surface 'glass' so a porta de
  // forno e transvazada — usar `surface` roubaria a sombra do vidro macico.
  const equipamento = ler("StudioEquipment.tsx");
  assert.match(equipamento, /software && finish\.transparent \? null :/);
  assert.match(equipamento, /castShadow=\{!finish\.transparent\}/);
  assert.ok(
    !/finish\.surface === 'glass'/.test(equipamento),
    "'glass' inclui vidro macico: o marcador de transvazado e `transparent`",
  );
  // E o conjunto que `transparent` marca precisa continuar sendo exatamente um.
  const geometria = ler("studio-equipment-geometry.ts");
  assert.equal(
    (geometria.match(/transparent: true/g) ?? []).length,
    1,
    "so o vidro transvazado leva `transparent: true`; um segundo pede revisao da sombra",
  );
});

test("arrastar a camera baixa a resolucao, e soltar devolve a nitidez", () => {
  const cena = ler("SalonStudioScene.tsx");
  // Os tres pedacos so funcionam juntos: sem `regress` o fiber nunca sabe que a
  // camera se moveu; sem `performance` nao ha piso; sem AdaptiveDpr ninguem
  // aplica o resultado.
  assert.match(cena, /<OrbitControls[^>]*\smakeDefault regress\b/, "OrbitControls precisa avisar o movimento");
  assert.match(
    cena,
    /<StudioRetainedCanvas[^>]*performance=\{\{ min: \.55, debounce: 180 \}\}/,
    "piso de resolucao e tempo de volta ao maximo",
  );
  assert.match(cena, /<StudioAdaptiveDpr dpr=\{dpr\} \/>/, "quem aplica a resolucao adaptativa");
  // E o teto de resolucao no repouso nao pode cair junto: nitidez parada e o
  // outro lado do trato. A excecao e o modo leve (04/10/2026, Mac com GPU
  // integrada): 1x, e sem MSAA — a GPU fraca com Retina e o gargalo.
  assert.match(cena, /const STUDIO_FULL_DPR: \[number, number\] = \[1, 1\.5\]/);
  assert.match(cena, /const dpr = lite \|\| detail !== 'high' \? 1 : STUDIO_FULL_DPR/);
  assert.match(cena, /<StudioRetainedCanvas[^>]*dpr=\{dpr\}/);
  assert.match(
    cena,
    /const factory = rendererLiteAtMount \? \(defaults: StudioRendererDefaults\) => base\(\{ \.\.\.defaults, antialias: false \}\) : base;/,
  );
});

test("o mapa de sombra continua em 2048: baixar rendia 5% e custava a sombra", () => {
  const luz = ler("StudioMaterialLighting.tsx");
  assert.match(
    luz,
    /shadow-mapSize=\{\[2048, 2048\]\}/,
    "medido: 1.633,3 -> 1.550,0 ms. Nao vale a troca por sombra pior.",
  );
});
