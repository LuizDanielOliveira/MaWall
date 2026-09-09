import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * O MAPA 2D E O SALAO 3D DESENHAM A MESMA PLANTA (09/09/2026).
 *
 * Relato do Luiz, com print dos dois lado a lado: "eu mexi personalizei
 * bastante o salao 3d mas o mapa do salao padrao ficou como era antes".
 *
 * A causa nao era a leitura — as coordenadas do estudio sempre atravessaram.
 * Era a PROJECAO: quando o 2D nao reconhecia um tipo de estacao, ele inventava
 * um bar, uma cozinha, um caixa e uma entrada em posicoes fixas. No salao dele
 * isso virava um "Caixa" generico no canto em vez do "Caixa compacto" que ele
 * escolheu, e uma "Entrada" embaixo em vez da "Porta de vidro".
 *
 * A regra passa a ser a mesma que o 3D ja usava: `mawallStudio.version === 1`
 * significa "o dono desenhou este salao", e a partir dai nada e inventado.
 */

const aqui = dirname(fileURLToPath(import.meta.url));
const fonte = join(aqui, "..", "components", "floor-map", "salon-spatial-plan.ts");
const ts = createRequire(import.meta.url)("typescript");
const { buildSalonSpatialPlan } = await import(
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

/** Um objeto como o estudio 3D o grava: tipo canonico + aparencia no metadata. */
const objeto = (id, tipo, rotulo, x, y, extra = {}) => ({
  id, tableId: null, type: tipo, label: rotulo, x, y,
  width: 100, height: 80, rotation: 0, zIndex: 10, floorMapId: "mapa-10",
  metadata: { mawallStudio: { kind: tipo, version: 1 } }, ...extra,
});
const mesaObjeto = (id, tableId, rotulo, x, y, shape = "round") => ({
  ...objeto(id, "table", rotulo, x, y),
  tableId,
  metadata: { shape, mawallStudio: { kind: "table", shape, version: 1 } },
});
const mesa = (id, code) => ({
  id, code, name: `Mesa ${code}`, capacity: 4, status: "AVAILABLE",
  sortOrder: Number(code), floorObjects: [],
});
const mapa = (objects, { autoral = true } = {}) => ({
  id: "mapa-10", tenantId: "t", branchId: "b", name: "Layout Principal 10",
  version: 10, isActive: true, createdAt: "", updatedAt: "",
  data: { width: 1500, height: 1300, ...(autoral ? { mawallStudio: { version: 1 } } : {}) },
  objects,
});

test("planta autoral: o 2D nao inventa nenhuma estacao que o dono nao colocou", () => {
  const plano = buildSalonSpatialPlan(
    [mesa("m1", "1")],
    mapa([mesaObjeto("o1", "m1", "Mesa 1", 640, 300)]),
    t,
  );
  const inventados = plano.objects.filter((o) => o.synthetic);
  assert.deepEqual(inventados, [], "um salao desenhado pelo dono nao ganha movel de brinde");
});

test("planta autoral: os objetos do 3D chegam ao 2D com nome e lugar do dono", () => {
  const plano = buildSalonSpatialPlan(
    [mesa("m1", "1")],
    mapa([
      mesaObjeto("o1", "m1", "Mesa 1", 640, 300),
      objeto("o2", "cashier", "Caixa compacto", 300, 880),
      objeto("o3", "door", "Porta de vidro", 520, 1180),
    ]),
    t,
  );
  const porId = new Map(plano.objects.map((o) => [o.id, o]));
  assert.equal(porId.get("o2").label, "Caixa compacto", "o nome do dono, nao o tipo generico");
  assert.equal(porId.get("o2").x, 300);
  assert.equal(porId.get("o2").y, 880);
  assert.equal(porId.get("o3").label, "Porta de vidro");
  assert.equal(plano.tables[0].x, 640, "a mesa fica onde o 3D a deixou");
  assert.equal(plano.tables[0].y, 300);
});

test("planta autoral: a forma escolhida no estudio atravessa para o 2D", () => {
  const plano = buildSalonSpatialPlan(
    [mesa("m1", "1")],
    mapa([mesaObjeto("o1", "m1", "Mesa 1", 400, 400, "square")]),
    t,
  );
  assert.equal(plano.tables[0].shape, "square");
});

test("planta antiga, nunca aberta no estudio, continua ganhando as estacoes projetadas", () => {
  // Sem esta parte um salao legado ficaria sem bar, cozinha, caixa e entrada —
  // a correcao nao pode esvaziar o mapa de quem nunca abriu o 3D.
  const plano = buildSalonSpatialPlan([mesa("m1", "1")], mapa([], { autoral: false }), t);
  const tipos = plano.objects.filter((o) => o.synthetic).map((o) => o.type).sort();
  assert.deepEqual(tipos, ["bar", "cashier", "entrance", "kitchen"]);
});

test("planta autoral com a propria porta nao ganha uma entrada por cima dela", () => {
  const plano = buildSalonSpatialPlan(
    [mesa("m1", "1")],
    mapa([objeto("o3", "door", "Porta de vidro", 520, 1180)]),
    t,
  );
  assert.equal(plano.objects.filter((o) => o.type === "entrance").length, 0);
  assert.equal(plano.objects.filter((o) => o.type === "door").length, 1);
});
