import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/*
 * O TOAST QUE MENTIA, E O ALERTA QUE NAO TINHA BOTAO.
 *
 * Contado pelo dono: "esses estornos eu nao conseguia resolver pois eles
 * apareciam nas notificacoes do sistema mas nao tinha como resolver". A leitura
 * do codigo confirmou e mostrou que era pior — havia botao, ele so nao fazia
 * nada e AINDA POR CIMA dizia que tinha feito:
 *
 *   - `resolveAlert` devolve `{ ...contexto, resolved: boolean }`. O servidor
 *     responde 200 mesmo quando NAO resolve (a causa continua ativa).
 *   - `onSuccess: (_data, input)` descartava o corpo e cantava vitoria em cima
 *     do `input`, ou seja, em cima do que a TELA pediu — nunca do que o
 *     servidor respondeu.
 *
 * Um toast que mente e pior do que um erro: ensina o operador a nao confiar na
 * tela. Foi assim que oito ocorrencias CRITICAS de dinheiro terminaram
 * dispensadas na mao, com justificativas de uma letra.
 *
 * Este contrato le a tela como texto (nao ha renderizador nesta suite) e cobra
 * as tres coisas: o toast le `resolved`, o alerta de estorno morto tem acao
 * propria, e as duas acoes chamam rotas que o servidor de fato declara.
 */

const read = async (path) =>
  (await readFile(new URL(path, import.meta.url), "utf8")).replace(
    /\r\n/g,
    "\n",
  );

const lerServidor = (path) => read(`../../../../services/api/src/${path}`);

test("o toast de resolver le a resposta do servidor em vez de comemorar sozinho", async () => {
  const tela = await read("../components/alerts/AlertsCenter.tsx");

  // O handler passa a receber o corpo — `_data` descartado era o defeito.
  assert.match(
    tela,
    /onSuccess:\s*\(data,\s*input\)\s*=>/,
    "onSuccess continua descartando o corpo da resposta",
  );
  // E o caminho de 'resolve' pergunta ao corpo se resolveu mesmo.
  assert.match(
    tela,
    /input\.kind === "resolve"[\s\S]{0,400}resolved/,
    "o toast de resolver nao consulta o campo `resolved` da resposta",
  );
  assert.match(
    tela,
    /alerts\.toasts\.resolveRefused/,
    "falta a mensagem para o caso em que o servidor NAO resolveu",
  );
});

test("o alerta de estorno morto tem acao propria na tela", async () => {
  const tela = await read("../components/alerts/AlertsCenter.tsx");

  assert.match(
    tela,
    /PAYMENT_REFUND_DEAD_LETTER/,
    "AlertsCenter nao reconhece o tipo do alerta de estorno morto",
  );
  assert.match(
    tela,
    /alerts\.refundDeadLetter\.close/,
    "falta a acao de encerrar sem devolver",
  );
  assert.match(
    tela,
    /alerts\.refundDeadLetter\.redrive/,
    "falta a acao de tentar devolver de novo",
  );
  // DESTRUTIVO TEM QUE PARECER DESTRUTIVO — e a ligacao entre "esta acao e
  // destrutiva" e "este botao e vermelho" precisa ser LEGIVEL, senao a proxima
  // acao perigosa nasce com a cor do botao de salvar.
  assert.match(
    tela,
    /kind: "close"[\s\S]{0,200}destructive: true[\s\S]{0,200}closeConfirm/,
    "encerrar sem devolver nao esta declarado como acao destrutiva",
  );
  assert.match(
    tela,
    /destrutivo \? "ds-btn-danger" : "ds-btn-primary"/,
    "a acao destrutiva nao vira o botao de perigo do design system",
  );
  // E o aviso de irreversibilidade nao pode depender so da cor.
  assert.match(
    tela,
    /alerts\.refundDeadLetter\.closeWarning/,
    "falta o aviso, em texto, de que a acao nao se desfaz",
  );
});

test("as duas acoes chamam rotas que o servidor declara", async () => {
  const [cliente, controller] = await Promise.all([
    read("./api.ts"),
    lerServidor("payments/payments.controller.ts"),
  ]);

  assert.match(controller, /@Post\('refund-intents\/:id\/redrive'\)/);
  assert.match(controller, /@Post\('refund-intents\/:id\/close'\)/);
  assert.match(
    cliente,
    /`\/payments\/refund-intents\/\$\{refundIntentId\}\/redrive`/,
  );
  assert.match(
    cliente,
    /`\/payments\/refund-intents\/\$\{refundIntentId\}\/close`/,
  );
});

test("a confirmacao derivada da tela e a mesma que o servidor exige", async () => {
  const [cliente, servico] = await Promise.all([
    read("./api.ts"),
    lerServidor("payments/refund-intent.service.ts"),
  ]);

  // O servidor recusa qualquer corpo generico: a confirmacao carrega o id.
  assert.match(servico, /`REDRIVE:REFUND:\$\{id\}`/);
  assert.match(servico, /`CLOSE:REFUND:\$\{id\}`/);
  // E o cliente deriva a mesma string do id que o alerta ja carrega em claro.
  assert.match(cliente, /REDRIVE:REFUND:\$\{refundIntentId\}/);
  assert.match(cliente, /CLOSE:REFUND:\$\{refundIntentId\}/);
});

test("os dois catalogos ganham o texto novo (nenhum nasce so em pt-BR)", async () => {
  const [pt, en] = await Promise.all([
    read("../i18n/locales/pt-BR.ts"),
    read("../i18n/locales/en-US.ts"),
  ]);

  for (const chave of [
    "refundDeadLetter",
    "resolveRefused",
    "closeConfirm",
    "redriveConfirm",
  ]) {
    assert.match(pt, new RegExp(chave), `pt-BR sem a chave ${chave}`);
    assert.match(en, new RegExp(chave), `en-US sem a chave ${chave}`);
  }
});
