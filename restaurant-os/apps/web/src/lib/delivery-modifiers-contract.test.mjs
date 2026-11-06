import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";

/*
 * CRLF normalizado na leitura, como em `direct-sale-modifiers-contract`: a
 * arvore no Windows vem em CRLF e os recortes abaixo sao escritos em LF.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const modal = read("../components/delivery/NewDeliveryModal.tsx");
const api = read("./api.ts");
const dto = read("../../../../services/api/src/delivery/delivery.dto.ts");
const service = read("../../../../services/api/src/delivery/delivery.service.ts");
const controller = read(
  "../../../../services/api/src/delivery/delivery.controller.ts",
);

/**
 * DEFEITO REAL (simulacao das 3 marcas, 05/11/2026): a entrega lancada pelo
 * painel vendia por `DirectOrderService`, que exige os complementos
 * obrigatorios, mas nem a tela nem o DTO os declaravam — todo produto com
 * "Ponto da carne" levava 400 em toda entrega, sem lugar para escolher. E no
 * mesmo caminho a marca ativa era descartada pelo controlador: toda entrega
 * do painel nascia sem marca.
 */
test("a entrega pergunta o complemento como o balcao, com a mesma sacola", () => {
  assert.match(modal, /from "\.\.\/modifiers\/ProductChoiceDialog"/);
  assert.match(modal, /from "\.\.\/orders\/direct-cart"/);
  assert.match(modal, /productNeedsChoice\(p\)/);
  assert.match(modal, /cartToDirectItems\(lines\)/);
  // A linha configurada tem controle proprio (quantidade e remocao da linha).
  for (const key of ["choose", "chosenTitle", "dropLine"]) {
    assert.match(modal, new RegExp(`t\\("delivery\\.new\\.${key}"`), key);
  }
  // O vocabulario da entrega continua `qty`; o complemento viaja ao lado.
  assert.match(modal, /qty: quantity,\s*\.\.\.\(modifiers \? \{ modifiers \} : \{\}\)/);
});

test("o cliente da API declara o complemento da linha da entrega", () => {
  const start = api.indexOf("deliveryCreate(");
  assert.ok(start > 0, "deliveryCreate nao encontrado em api.ts");
  const block = api.slice(start, api.indexOf('>("/delivery"', start));
  assert.match(
    block,
    /modifiers\?: Array<\{ modifierId: string; quantity: number \}>/,
  );
});

test("a porta do servidor aceita o complemento e o repassa a venda", () => {
  // A MESMA classe da venda de balcao, nao uma copia: os dois caminhos
  // envelhecem juntos (id, quantidade 1..10, preco so do banco).
  assert.match(dto, /import \{ DirectOrderModifierDto \} from '\.\.\/orders\/dto\/create-direct-order\.dto'/);
  assert.doesNotMatch(dto, /class DeliveryItemModifierDto/);
  assert.match(dto, /@Type\(\(\) => DirectOrderModifierDto\)\s*modifiers\?: DirectOrderModifierDto\[\]/);
  // Teto por linha igual ao do balcao (`DirectOrderItemDto`): 30 escolhas.
  const linha = dto.slice(dto.indexOf("export class DeliveryItemDto"));
  assert.match(linha, /@ArrayMaxSize\(30\)/);
  assert.match(service, /modifiers\?: Array<\{ modifierId: string; quantity\?: number \}>/);
  assert.match(service, /quantity: modifier\.quantity \?\? 1/);
  // E o servico cobra a mesma forma por conta propria (teto 30, quantidade 1..10).
  assert.match(service, /line\.modifiers\.length > 30/);
  assert.match(service, /modifier\.quantity > 10/);
});

test("a marca ativa chega a entrega: o controlador nao descarta o campo", () => {
  const start = controller.indexOf("return this.delivery.create(user, {");
  assert.ok(start > 0, "create da entrega nao encontrado no controlador");
  const call = controller.slice(start, controller.indexOf("});", start));
  assert.match(call, /\.\.\.\(body\.brandId \? \{ brandId: body\.brandId \} : \{\}\)/);
});

test("o dialogo de escolha fica acima do modal que o abre", () => {
  // Medido em 05/11/2026 com `elementFromPoint`: o fundo do `Modal` (1200)
  // ficava atras do `.ndl-overlay` (2700) em "Novo pedido" e "Nova entrega",
  // e o clique em "Adicionar" caia na grade de produtos.
  const dialog = read("../components/modifiers/ProductChoiceDialog.tsx");
  const css = read("../components/modifiers/choice-dialog.css");
  const styles = read("../styles.css");
  assert.match(dialog, /backdropClassName="choice-dialog-backdrop"/);
  const rule = css.match(/\.ds-modal-backdrop\.choice-dialog-backdrop \{[^}]*z-index:\s*(\d+)/);
  assert.ok(rule, "regra de z-index do fundo do dialogo");
  const overlay = styles.match(/\.ndl-overlay \{[^}]*z-index:\s*(\d+)/);
  assert.ok(overlay, ".ndl-overlay sem z-index em styles.css");
  assert.ok(Number(rule[1]) > Number(overlay[1]), `${rule[1]} deve passar de ${overlay[1]}`);
});

test("as chaves novas existem nos dois idiomas", () => {
  for (const locale of ["pt-BR", "en-US"]) {
    const source = read(`../i18n/locales/${locale}.ts`);
    for (const key of ["choose", "chosenTitle", "dropLine"]) {
      // Dentro do bloco `delivery.new` (entre `addItemAria` e `noProducts`).
      const from = source.indexOf("addItemAria:");
      const to = source.indexOf("noProducts:", from);
      assert.ok(from > 0 && to > from, `${locale}: bloco delivery.new`);
      assert.match(source.slice(from, to), new RegExp(`\\b${key}:`), `${locale}.${key}`);
    }
  }
});
