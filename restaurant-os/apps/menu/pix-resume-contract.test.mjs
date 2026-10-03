import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

/**
 * O PEDIDO SOBREVIVE AO F5 — e por que isto e um contrato de FONTE.
 *
 * O QR chegava so na resposta do envio, entao vivia na memoria de UMA aba.
 * Quem fechasse a aba, trocasse de aparelho ou recarregasse via "aguardando
 * pagamento" e nao tinha como pagar; o pedido morria na expiracao.
 *
 * Enquanto a retencao do metodo online era uma caixinha de configuracao, isso
 * era um incomodo: a loja mandava o pedido para a cozinha de qualquer jeito e o
 * QR era conveniencia. Desde 01/09/2026 nenhum pedido online chega a loja sem
 * pagar, entao perder a aba passou a significar venda perdida por construcao.
 *
 * A LEITURA MORA DENTRO DE UM `.then` DE COMPONENTE, que nenhum teste desta
 * pasta executa — o mesmo motivo pelo qual o contrato de `scheduledFor` e lido
 * da fonte. Sem estas amarras, apagar a linha deixaria a loja verde e o cliente
 * sem forma de pagar, que e o defeito mais caro que esta tela pode ter.
 */

const done = await readFile(
  fileURLToPath(new URL("./src/screens/DoneScreen.tsx", import.meta.url)),
  "utf8",
);
const schemas = await readFile(
  fileURLToPath(new URL("./src/public-response-schemas.ts", import.meta.url)),
  "utf8",
);

test("o QR do servidor sobrescreve a memoria da aba", () => {
  // A prop e SEMENTE do estado, e o render le o estado — nao a prop. Sem esta
  // troca o valor do servidor chegaria e nao teria onde pousar.
  assert.match(done, /charge: chargeDaSessao,/);
  assert.match(done, /const \[charge, setCharge\] = useState</);
  assert.match(done, /\|\s*null>\(chargeDaSessao\)/);
  assert.match(done, /setCharge\(result\.paymentAction\);/);
});

test("`undefined` e `null` mandam fazer coisas OPOSTAS", () => {
  /*
   * O CONTRAPESO, e ele e o mesmo de `scheduledFor`. Um `?? null` no lugar
   * desta comparacao compila, passa em todo teste de comportamento, e apaga o
   * QR de quem acabou de pedir assim que uma API antiga responder o primeiro
   * poll — quinze segundos depois de a pessoa enviar o pedido, e com o dinheiro
   * ainda por pagar.
   *
   * `undefined` = API anterior ao campo: a tela MANTEM o que a sessao sabia.
   * `null` = o servidor afirmando que nao ha mais o que pagar: a tela APAGA,
   * porque um QR que sobrevive ao desfecho convida a pagar duas vezes.
   */
  assert.match(done, /if \(result\.paymentAction !== undefined\) \{/);
  assert.doesNotMatch(
    done,
    /setCharge\(result\.paymentAction \?\? null\)/,
    "`?? null` colapsaria os dois casos e apagaria o QR contra uma API antiga",
  );
});

test("o campo esta na allow-list do parser, ou a resposta inteira e recusada", () => {
  // Chave fora das duas listas derruba o parse — foi o que `awaitingPayment`
  // causou em producao. Ele entra como OPCIONAL para a vitrine publicada antes
  // da API continuar aceitando a resposta.
  assert.match(schemas, /"paymentAction"/);
  assert.match(
    schemas,
    /exactKeys\(\s*acao,\s*\["qrCodeText", "qrCodeImageUrl", "expiresAt"\]/,
  );
  // Validado campo a campo: esta tela copia o texto para a area de
  // transferencia e conta um relogio ate o vencimento.
  assert.match(schemas, /timestamp\(acao\.expiresAt/);
});

test("codigo pagavel em maos sempre abre a tela do Pix (R3, A1)", async () => {
  // O copia-e-cola antigo do cartao de pagamento saiu do `DoneScreen` (era do
  // render que a R1+R2 cortou). O unico lugar que desenha o codigo agora e o
  // bloco v5 (`pixCode`) na `PixScreen` — entao o App precisa rotear para ela
  // SEMPRE que esse bloco existir, inclusive no estado estranho em que o
  // servidor diz `paymentStatus: null` e a aba ainda guarda o QR.
  //
  // A regra mora em `doneViewFor` (state/order-view.ts) e a matriz de estados
  // e provada por COMPORTAMENTO em `src/state/order-view.test.ts` (revisao de
  // engenharia da R3, E9: a expressao regular sobre o JSX reprovava reescrita
  // equivalente e aprovava errada com a mesma grafia). Aqui fica so a fiacao:
  // o App escolhe a tela por ela, e o "pix" abre a `PixScreen`.
  const app = await readFile(
    fileURLToPath(new URL("./src/App.tsx", import.meta.url)),
    "utf8",
  );
  assert.match(app, /import \{ doneViewFor \} from '\.\/state\/order-view';/);
  assert.match(app, /const shown = doneViewFor\(view, ratingOpen\);/);
  assert.match(app, /shown === "pix" \? <PixScreen view=\{view\} \/>/);
  assert.match(done, /const pixCode = charge && paymentNote === null \?/);
  assert.doesNotMatch(done, /payHowTo|payExpiresIn|formatCountdown/);
});
