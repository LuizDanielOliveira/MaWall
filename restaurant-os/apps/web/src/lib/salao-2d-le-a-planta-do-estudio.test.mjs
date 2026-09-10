import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * O 2D LIA OUTRA GAVETA (10/09/2026).
 *
 * O Luiz mandou os dois lados lado a lado pela terceira vez: "ainda nao ta
 * respeitando, veja a diferenca". Estava certo, e o meu diagnostico anterior
 * (#235) tinha achado so um defeito de superficie.
 *
 * A causa de verdade esta no servidor: `PUT /floor-maps/:id/studio` grava em
 * `floorMapStudio.layout`, uma tabela PROPRIA, e nunca escreve nas linhas de
 * `FloorObject` nem em `FloorMap.data`. Sao dois armazenamentos:
 *
 *   3D  -> GET /floor-maps/:id/studio  -> floorMapStudio.layout
 *   2D  -> GET /floor-maps/active      -> FloorMap.objects
 *
 * O mapa 2D dele "ficou como era antes" no sentido literal: ninguem nunca
 * escreveu naquela gaveta depois que ele passou a desenhar no estudio.
 */

const aqui = dirname(fileURLToPath(import.meta.url));
const fonte = join(aqui, "..", "components", "floor-map", "salon-spatial-plan.ts");
const ts = createRequire(import.meta.url)("typescript");
const { buildSalonSpatialPlan, floorMapWithStudioLayout } = await import(
  "data:text/javascript;base64," +
    Buffer.from(
      ts.transpileModule(readFileSync(fonte, "utf8"), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      }).outputText,
    ).toString("base64")
);

const t = (chave) =>
  ({
    "floor.objectType.bar": "Bar",
    "floor.objectType.kitchen": "Cozinha",
    "floor.objectType.cashier": "Caixa",
    "floor.objectType.entrance": "Entrada",
    "floor.objectType.salonObject": "Objeto",
  })[chave] ?? chave;

/** O mapa classico do Luiz: parado no desenho antigo, com estacoes genericas. */
const mapaClassico = {
  id: "mapa-10", tenantId: "t", branchId: "b", name: "Layout Principal 10",
  version: 10, isActive: true, createdAt: "", updatedAt: "",
  data: {
    width: 1200, height: 900,
    // Listas legadas do editor antigo, que nao podem ressuscitar. O tipo
    // importa: `cashier` seria descartado de qualquer jeito pelo filtro de
    // singleton, entao o movel de prova precisa ser de um tipo que o filtro
    // deixaria passar — uma planta.
    objects: [{ id: "velho-1", type: "plant", label: "Planta velha", x: 10, y: 10, width: 40, height: 40 }],
  },
  objects: [
    { id: "antigo-mesa1", floorMapId: "mapa-10", tableId: "m1", type: "table", label: "Mesa 1",
      x: 125, y: 178, width: 94, height: 86, rotation: 0, zIndex: 20, metadata: {} },
  ],
};

/** A planta que o dono desenhou no estudio, guardada na outra tabela. */
const plantaDoEstudio = {
  objects: [
    { id: "e-mesa1", tableId: "m1", type: "table", label: "Mesa 1", x: 780, y: 600,
      width: 100, height: 100, rotation: 0, zIndex: 10, appearance: { shape: "round", kind: "table" } },
    { id: "e-caixa", tableId: null, type: "cashier", label: "Caixa compacto", x: 1060, y: 830,
      width: 95, height: 72, rotation: 0, zIndex: 10, appearance: { shape: "square", kind: "cashier" } },
    { id: "e-porta", tableId: null, type: "door", label: "Porta de vidro", x: 900, y: 880,
      width: 110, height: 20, rotation: 0, zIndex: 10, appearance: { shape: "rect", kind: "door" } },
  ],
};

const mesas = [{ id: "m1", code: "1", name: "Mesa 1", capacity: 4, status: "AVAILABLE", sortOrder: 1, floorObjects: [] }];
const planoCom = (layout) =>
  buildSalonSpatialPlan(mesas, floorMapWithStudioLayout(mapaClassico, layout), t);

test("sem planta do estudio o mapa classico continua valendo inteiro", () => {
  // O caminho de quem nunca abriu o 3D nao pode mudar.
  for (const vazio of [null, undefined, {}, { objects: [] }]) {
    const plano = planoCom(vazio);
    assert.equal(plano.tables[0].x, 125, `layout ${JSON.stringify(vazio)}: posicao classica preservada`);
    assert.ok(plano.objects.some((o) => o.synthetic), "e as estacoes projetadas seguem lá");
  }
});

test("com planta do estudio, a mesa fica onde o dono a deixou no 3D", () => {
  const plano = planoCom(plantaDoEstudio);
  assert.equal(plano.tables[0].x, 780);
  assert.equal(plano.tables[0].y, 600);
  assert.equal(plano.tables[0].shape, "round", "a forma vem da aparencia do estudio");
  assert.equal(plano.tables[0].persisted, true);
});

test("com planta do estudio, os nomes do dono chegam ao 2D", () => {
  const rotulos = planoCom(plantaDoEstudio).objects.map((o) => o.label);
  assert.ok(rotulos.includes("Caixa compacto"), `esperava o nome do dono, veio: ${rotulos.join(", ")}`);
  assert.ok(rotulos.includes("Porta de vidro"));
  assert.ok(!rotulos.includes("Caixa"), "o caixa generico inventado nao pode aparecer");
  assert.ok(!rotulos.includes("Entrada"), "a entrada generica inventada nao pode aparecer");
});

test("com planta do estudio nada e inventado", () => {
  assert.deepEqual(planoCom(plantaDoEstudio).objects.filter((o) => o.synthetic), []);
});

test("movel apagado no estudio nao ressuscita pela lista legada do mapa", () => {
  // `data.objects` do editor antigo tinha uma "Planta velha", de um tipo que o
  // filtro de singleton NAO descarta. Se ela voltasse, o 2D mostraria um movel
  // que o dono ja removeu no 3D — e a planta deixaria de ser a do estudio.
  const rotulos = planoCom(plantaDoEstudio).objects.map((o) => o.label);
  assert.ok(!rotulos.includes("Planta velha"), `legado ressuscitou: ${rotulos.join(", ")}`);
  // E sem planta do estudio ela CONTINUA aparecendo: a limpeza vale so quando
  // ha um desenho autoral para respeitar.
  assert.ok(planoCom(null).objects.map((o) => o.label).includes("Planta velha"));
});

test("o mapa original nao e mutado: a projecao devolve um mapa novo", () => {
  const antes = JSON.stringify(mapaClassico);
  floorMapWithStudioLayout(mapaClassico, plantaDoEstudio);
  assert.equal(JSON.stringify(mapaClassico), antes);
});

test("objeto do estudio sem aparencia nao derruba a projecao", () => {
  const plano = planoCom({ objects: [{ id: "e-x", type: "plant", label: "Planta", x: 300, y: 300, width: 40, height: 40 }] });
  assert.equal(plano.objects.length, 1);
  assert.equal(plano.objects[0].label, "Planta");
});
