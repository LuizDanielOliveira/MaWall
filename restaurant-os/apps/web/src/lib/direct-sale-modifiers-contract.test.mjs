import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import {
  addCartLine,
  cartItemCount,
  cartQuantityOfProduct,
  cartToDirectItems,
  cartTotalCents,
  changeCartQuantity,
  choosableGroups,
  describeSelections,
  groupsWithoutOption,
  productNeedsChoice,
  removeCartLine,
  selectionSignature,
} from "../components/orders/direct-cart.js";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const sell = read("../components/sell/SellCenter.tsx");
// O "Novo pedido" (08/11/2026): a montagem no lugar do cardapio e o corpo.
const intakeBuilder = read("../features/novo-pedido/ui/Builder.tsx");
const intakeController = read("../features/novo-pedido/hooks/use-novo-pedido.ts");
const intakePayload = read("../features/novo-pedido/model/payload.ts");
const dialog = read("../components/modifiers/ProductChoiceDialog.tsx");
const api = read("./api.ts");
const dto = read(
  "../../../../services/api/src/orders/dto/create-direct-order.dto.ts",
);
const controller = read(
  "../../../../services/api/src/orders/orders.controller.ts",
);

const burger = {
  id: "prod-burger",
  name: "X-Burger",
  priceCents: 3200,
  modifierGroups: [
    {
      id: "link-1",
      modifierGroup: {
        id: "grp-point",
        name: "Ponto da carne",
        isActive: true,
        isRequired: true,
        minSelected: 1,
        maxSelected: 1,
        modifiers: [
          {
            id: "opt-rare",
            name: "Mal passada",
            priceCents: 0,
            isActive: true,
          },
          {
            id: "opt-well",
            name: "Bem passada",
            priceCents: 0,
            isActive: true,
          },
        ],
      },
    },
    {
      id: "link-2",
      modifierGroup: {
        id: "grp-extra",
        name: "Adicionais",
        isActive: true,
        isRequired: false,
        minSelected: 0,
        maxSelected: 3,
        modifiers: [
          { id: "opt-bacon", name: "Bacon", priceCents: 400, isActive: true },
        ],
      },
    },
  ],
};

const water = { id: "prod-water", name: "Agua", priceCents: 600 };

/**
 * DEFEITO REAL: um produto com grupo obrigatorio entrava na sacola de Vender e
 * de Novo Pedido, e `POST /orders/direct` devolvia 400 ("Ponto da carne:
 * escolha 1 opcao.") em TODA tentativa — nao havia onde escolher, nem no corpo
 * que o cliente enviava, nem na porta do servidor. O balcao nao vendia o
 * hamburguer da casa por esses caminhos.
 */
test("a tela sabe QUANDO precisa perguntar", () => {
  assert.equal(productNeedsChoice(burger), true);
  assert.equal(productNeedsChoice(water), false);
  assert.equal(productNeedsChoice(null), false);

  const groups = choosableGroups(burger);
  assert.deepEqual(
    groups.map((group) => group.id),
    ["grp-point", "grp-extra"],
    "obrigatorio primeiro: quem esta com o cliente responde de cima para baixo",
  );
  // Grupo inativo nao entra na validacao do pedido, entao nao entra na tela.
  const inactive = {
    modifierGroups: [
      { modifierGroup: { id: "grp-off", isActive: false, modifiers: [] } },
    ],
  };
  assert.deepEqual(choosableGroups(inactive), []);
});

test("mesma escolha soma na linha; escolha diferente e outra linha", () => {
  const rare = [{ modifierId: "opt-rare", quantity: 1 }];
  const well = [{ modifierId: "opt-well", quantity: 1 }];

  let lines = addCartLine([], {
    productId: burger.id,
    name: burger.name,
    unitPriceCents: 3200,
    modifiers: rare,
    modifierSummary: "Mal passada",
  });
  lines = addCartLine(lines, {
    productId: burger.id,
    name: burger.name,
    unitPriceCents: 3200,
    modifiers: rare,
    modifierSummary: "Mal passada",
  });
  assert.equal(lines.length, 1, "a mesma escolha e a mesma linha");
  assert.equal(lines[0].quantity, 2);

  lines = addCartLine(lines, {
    productId: burger.id,
    name: burger.name,
    unitPriceCents: 3200,
    modifiers: well,
    modifierSummary: "Bem passada",
  });
  assert.equal(lines.length, 2, "dois pontos de carne sao duas linhas");
  assert.equal(cartItemCount(lines), 3);
  assert.equal(cartQuantityOfProduct(lines, burger.id), 3);
  assert.equal(cartTotalCents(lines), 9600);
});

test("a ordem dos toques nao cria linha duplicada", () => {
  const first = selectionSignature("prod-burger", [
    { modifierId: "opt-bacon", quantity: 1 },
    { modifierId: "opt-rare", quantity: 1 },
  ]);
  const second = selectionSignature("prod-burger", [
    { modifierId: "opt-rare", quantity: 1 },
    { modifierId: "opt-bacon", quantity: 1 },
  ]);
  assert.equal(first, second);
  // Item sem escolha continua identificado pelo proprio produto: o passo de
  // quantidade da grade segue funcionando com um toque.
  assert.equal(selectionSignature("prod-water", []), "prod-water");
});

test("zerar a quantidade remove a linha, sem fantasma na sacola", () => {
  let lines = addCartLine([], {
    productId: water.id,
    name: water.name,
    unitPriceCents: 600,
  });
  lines = changeCartQuantity(lines, water.id, -1);
  assert.deepEqual(lines, []);

  lines = addCartLine([], {
    productId: water.id,
    name: water.name,
    unitPriceCents: 600,
    quantity: 3,
  });
  assert.deepEqual(removeCartLine(lines, water.id), []);
});

test("o corpo enviado carrega as escolhas, e so quando existem", () => {
  const lines = addCartLine(
    addCartLine([], {
      productId: burger.id,
      name: burger.name,
      unitPriceCents: 3600,
      modifiers: [
        { modifierId: "opt-rare", quantity: 1 },
        { modifierId: "opt-bacon", quantity: 1 },
      ],
    }),
    { productId: water.id, name: water.name, unitPriceCents: 600 },
  );

  assert.deepEqual(cartToDirectItems(lines), [
    {
      productId: "prod-burger",
      quantity: 1,
      modifiers: [
        { modifierId: "opt-rare", quantity: 1 },
        { modifierId: "opt-bacon", quantity: 1 },
      ],
    },
    // Sem escolha, sem a chave: ausencia e lista vazia dizem o mesmo ao
    // servidor, e omitir mantem o fingerprint de idempotencia de antes.
    { productId: "prod-water", quantity: 1 },
  ]);
});

test("a linha diz qual escolha ela carrega", () => {
  const groups = choosableGroups(burger);
  assert.equal(
    describeSelections(groups, [
      { modifierId: "opt-rare", quantity: 1 },
      { modifierId: "opt-bacon", quantity: 2 },
    ]),
    "Mal passada · 2x Bacon",
  );
  // Opcao que nao pertence ao produto nao vira promessa na tela.
  assert.equal(
    describeSelections(groups, [{ modifierId: "opt-alheia", quantity: 1 }]),
    "",
  );
});

test("Vender abre a escolha em vez de mandar um pedido que sera recusado", () => {
  assert.match(sell, /import \{ ProductChoiceDialog \}/);
  assert.match(
    sell,
    /if \(productNeedsChoice\(product\)\) \{\s*setChoosing\(product\);/,
  );
  // The immutable submitted draft must retain the canonical modifier projection.
  //
  // A projecao saiu de dentro do objeto do corpo para uma constante em
  // 17/09/2026, porque a MESMA lista passou a alimentar tambem a identidade do
  // rascunho (a chave de idempotencia que impede a venda de balcao de cobrar
  // duas vezes numa retentativa). As duas metades sao afirmadas: a projecao
  // canonica continua sendo a fonte, e e ela que vai no corpo.
  assert.match(sell, /const items = cartToDirectItems\(draft\.lines\)/);
  assert.match(sell, /channel: "COUNTER",[\s\S]{0,160}\n\s+items,\n/);
  assert.match(sell, /sale\.mutate\(\{ customerName, lines \}\)/);
  assert.doesNotMatch(
    sell,
    /items: lines\.map\(\(line\) => \(\{\s*productId: line\.productId,\s*quantity: line\.quantity,\s*\}\)\)/,
  );
  assert.match(sell, /<ProductChoiceDialog[\s\S]*?onConfirm=\{addChosen\}/);
});

test("Novo Pedido tambem escolhe, e mostra o que foi escolhido", () => {
  // Produto com grupo abre a MONTAGEM no lugar do cardapio (nunca modal
  // sobre modal); as escolhas vao no corpo como ids e quantidades, ordenadas.
  // "2 calabresa" + Enter abre a montagem com 2 (Quadro do cardapio, 11/11/2026).
  // "2 smash" abre com 2 so no desenho novo (>= 1280 px); abaixo, com 1, como a main.
  assert.match(intakeController, /if \(entry\.hasChoices\) \{[^}]*openBuilder\(product, desenhoNovo \? \{ qty \} : \{\}\);/);
  assert.match(intakeBuilder, /queryFn: \(\) => api\.product\(np\.token, build\.productId\)/);
  assert.match(intakeController, /modifiers: choices,\s*summary: describeChoices\(/);
  assert.match(
    intakePayload,
    /item\.modifiers = modifiers\.map\(\(choice\) => \(\{\s*modifierId: choice\.modifierId,\s*quantity: choice\.quantity,\s*\}\)\)/,
  );
  // A frase das escolhas aparece na linha da sacola (a previa da comanda).
  // (O nome longo leva o valor para o comeco dessa linha, A4.)
  assert.match(
    read("../features/novo-pedido/ui/SacolaLinha.tsx"),
    /\{line\.summary \? \(\s*<span className="np-ch">\s*<span className="np-pr np-pr-ch">\{total\}<\/span>\s*\{line\.summary\}\s*<\/span>\s*\) : null\}/,
  );
});

test("grupo obrigatorio sem opcao ativa e dito, nao disfarcado de escolha", () => {
  const groups = choosableGroups(burger);
  assert.deepEqual(groupsWithoutOption(groups), []);

  const empty = choosableGroups({
    modifierGroups: [
      {
        modifierGroup: {
          id: "grp-point",
          name: "Ponto da carne",
          isActive: true,
          isRequired: true,
          minSelected: 1,
          maxSelected: 1,
          // Cadastrada, porem inativa: o servidor nao aceita a escolha dela.
          modifiers: [{ id: "opt-off", name: "Mal passada", isActive: false }],
        },
      },
    ],
  });
  assert.deepEqual(
    groupsWithoutOption(empty).map((group) => group.name),
    ["Ponto da carne"],
  );
  // Grupo opcional vazio nao bloqueia venda nenhuma.
  assert.deepEqual(
    groupsWithoutOption([
      { name: "Extras", isRequired: false, minSelected: 0, modifiers: [] },
    ]),
    [],
  );

  assert.match(dialog, /const blockedGroups = groupsWithoutOption\(groups\);/);
  assert.match(dialog, /t\("modifiers\.choice\.groupWithoutOption"/);
  assert.match(dialog, /blockedGroups\.length > 0\s*\n?\s*\}/);
});

test("o seletor e honesto sobre a carga das opcoes", () => {
  // A lista de opcoes NAO vem no endpoint de produtos: falha de carga aqui nao
  // pode virar "este produto nao tem complemento" e devolver o operador ao 400.
  assert.match(dialog, /detailQuery\.isError \? \(/);
  assert.match(dialog, /t\("modifiers\.choice\.loadError"\)/);
  assert.match(dialog, /onClick=\{\(\) => void detailQuery\.refetch\(\)\}/);
  assert.match(
    dialog,
    /disabled=\{\s*detailQuery\.isLoading \|\|\s*detailQuery\.isError/,
  );
  // Escolha incompleta e bloqueada NA TELA, com o motivo por grupo.
  assert.match(
    dialog,
    /if \(missing\.length > 0 \|\| blockedGroups\.length > 0\) return;/,
  );
  assert.match(dialog, /t\("modifiers\.choice\.blocked"\)/);
});

test("o cliente HTTP e a porta do servidor aceitam as escolhas", () => {
  assert.match(
    api,
    /modifiers\?: Array<\{ modifierId: string; quantity: number \}>;/,
  );
  assert.match(dto, /export class DirectOrderModifierDto/);
  assert.match(dto, /modifiers\?: DirectOrderModifierDto\[\];/);
  // Teto por opcao igual ao do nucleo puro do servidor (MAX_PER_OPTION).
  assert.match(dto, /@Max\(10\)\s*\n\s*quantity\?: number;/);
  // O controller precisa REPASSAR: montar o input campo a campo sem `modifiers`
  // recriaria o 400 mesmo com o DTO aberto.
  assert.match(
    controller,
    /modifiers: item\.modifiers\?\.map\(\(modifier\) => \(\{/,
  );
  assert.match(controller, /quantity: modifier\.quantity \?\? 1,/);
  // Reordenar as escolhas nao pode virar uma segunda venda no retry.
  assert.match(
    controller,
    /unorderedArrayPaths: \['\/items', '\/items\/\*\/modifiers'\]/,
  );
});

test("os dois catalogos falam do seletor", () => {
  for (const locale of ["pt-BR", "en-US"]) {
    const catalog = read(`../i18n/locales/${locale}.ts`);
    for (const key of [
      "subtitle",
      "unitPrice",
      "add",
      "blocked",
      "groupWithoutOption",
      "loading",
      "loadError",
    ]) {
      assert.match(
        catalog,
        new RegExp(`${key}:`),
        `${locale} sem modifiers.choice.${key}`,
      );
    }
    // `orders.intake` saiu do nucleo com o modal antigo (08/11/2026); o
    // "Tirar a linha" do Editar pedido mora na parte dele.
    const edit = read(`../i18n/locales/parts/${locale}.ordersEdit.ts`);
    assert.match(edit, /dropLine:/, `${locale} sem orders.edit.dropLine`);
    // `sell` saiu do nucleo (16/11/2026): o texto da tela Vender viaja no chunk
    // da secao (`components/sell/sell-locale.ts`), lido da parte dela.
    const sellPart = read(`../i18n/locales/parts/${locale}.sell.ts`);
    assert.match(sellPart, /needsChoice:/, `${locale} sem sell.needsChoice`);
  }
});
