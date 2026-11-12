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

// A entrega vive no "Novo pedido" (W3, 09/11/2026): a mesma montagem e a
// mesma sacola do balcao, e o corpo do `POST /delivery` sai de `payload.ts`.
const payload = read("../features/novo-pedido/model/payload.ts");
const controllerWeb = read("../features/novo-pedido/hooks/use-novo-pedido.ts");
const client = read("../features/novo-pedido/api/novo-pedido-client.ts");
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
  // O MESMO controle monta o pedido nos tres canais; so o envio muda.
  assert.match(controllerWeb, /if \(draftRef\.current\.channel === "entrega"\) \{\s*await sendDelivery\(\);/);
  // Congelado (resposta que nao voltou), o corpo e o do primeiro envio.
  assert.match(controllerWeb, /const body = frozen \? frozen\.body : deliveryBody\(current, \{ itemNotes, deliveryNote, adjust: adjustFeatures \}\);/);
  // O vocabulario da entrega continua `qty`; o complemento viaja ao lado.
  const body = payload.slice(payload.indexOf("export function deliveryBody"));
  assert.match(body, /const item: DeliveryItem = \{ productId: line\.productId, qty: line\.qty \};/);
  assert.match(body, /if \(modifiers\.length\) \{\s*item\.modifiers = modifiers\.map\(\(choice\) => \(\{ modifierId: choice\.modifierId, quantity: choice\.quantity \}\)\);/);
});

test("o cliente da entrega declara o complemento da linha", () => {
  const item = payload.slice(payload.indexOf("export type DeliveryItem"), payload.indexOf("export type DeliveryBody"));
  assert.match(item, /modifiers\?: Array<\{ modifierId: string; quantity: number \}>/);
  assert.match(client, /export function createDelivery\(token: string, body: DeliveryBody, idempotencyKey: string\)/);
  assert.match(client, /apiFetch<[\s\S]*?>\(`\/delivery`, \{/);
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
  // ficava atras do `.ndl-overlay` (2700) nos modais de pedido, e o clique em
  // "Adicionar" caia na grade de produtos. O `.ndl-overlay` segue vivo no
  // "Editar pedido" (Pedidos), que ainda abre este dialogo de escolha.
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

test("as chaves da montagem existem nos dois idiomas", () => {
  for (const locale of ["pt-BR", "en-US"]) {
    const source = read(`../i18n/locales/parts/${locale}.novoPedido.ts`);
    const build = source.slice(source.indexOf("    build: {"), source.indexOf("    cart: {"));
    for (const key of ["add", "save", "required_one", "optional"]) {
      assert.match(build, new RegExp(`\\b${key}:`), `${locale}.novoPedido.build.${key}`);
    }
  }
});
