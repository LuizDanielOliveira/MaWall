import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readCatalogSource } from "./locale-catalog.mjs";
import test from "node:test";

/**
 * O botao "Ligar neste aparelho" nao pode terminar um clique em silencio.
 *
 * O DEFEITO QUE ISTO TRANCA (16/08/2026). O painel tinha um `catch` que, diante
 * de qualquer erro, recarregava o estado do zero — e o estado recarregado era
 * "DESLIGADO", exatamente o texto que ja estava na tela. O dono clicava, o erro
 * acontecia, a tela nao mudava um pixel, e nem ele nem quem fosse investigar
 * tinha como saber o que houve. Foi medido em producao que o encanamento de push
 * funciona (service worker ativo, `subscribe` devolvendo endpoint do FCM, chave
 * VAPID valida): quando o botao falha, ele falha por condicao do aparelho — e
 * condicao de aparelho so vira diagnostico se a tela CONTAR.
 */

const modulo = readFileSync(
  new URL("./alert-push.ts", import.meta.url),
  "utf8",
);
const painel = readFileSync(
  new URL("../components/settings/AlertDeliveryPanel.tsx", import.meta.url),
  "utf8",
);
/*
 * NUCLEO + PARTES, e nao so o nucleo.
 *
 * `settings.alertDelivery` mudou de arquivo em 26/08/2026 quando o namespace
 * `settings` saiu do catalogo base para uma parte lazy. Um contrato que le so
 * o nucleo passaria a nao enxergar exatamente as frases que ele existe para
 * cobrar — e ficaria verde sobre um catalogo vazio, que e a pior forma de
 * passar. `readCatalogSource` le nucleo e partes como um texto so.
 */
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

/** Todo motivo que o modulo sabe produzir precisa existir nos DOIS catalogos. */
const MOTIVOS = [
  "statusUnavailable",
  "serverUnreachable",
  "permissionRequestFailed",
  "serviceWorkerTimeout",
  "subscribeFailed",
  "subscriptionIncomplete",
  "serverRefused",
  "unsubscribeFailed",
  "unexpected",
];

test("todo caminho de falha do aviso sai com motivo, e nenhum volta a recarregar o estado", () => {
  // O `catch` que apagava a evidencia nao pode voltar: recarregar o estado do
  // zero devolvia "DESLIGADO", o mesmo texto de antes do clique.
  assert.doesNotMatch(
    painel,
    /catch\s*\{\s*setEstado\(await consultarEstado/,
    "recarregar o estado no catch e o que apagava o erro da tela",
  );
  assert.match(
    painel,
    /catch \(erro: unknown\) \{[\s\S]*?setFalha\(\{/,
    "o catch de seguranca precisa registrar uma falha, nao engolir",
  );
  // A falha precisa chegar aos olhos, e interrompendo.
  assert.match(painel, /falha && !pedindoPermissao/);
  assert.match(painel, /className="set-error"\s+role="alert"/);
});

test("o modulo devolve estado E motivo, e nunca reporta ligado sem o servidor confirmar", () => {
  assert.match(modulo, /export type ResultadoDoAviso = \{[\s\S]*?falha: FalhaDoAviso \| null;/);

  // O servidor pode recusar SEM erro de rede (SEM_FILIAL_ATIVA). A versao
  // anterior ignorava o corpo e dizia LIGADO — mentira para o lado do silencio.
  assert.match(
    modulo,
    /if \(!resposta\.subscribed\) \{[\s\S]*?unsubscribe\(\)[\s\S]*?return comFalha\("DESLIGADO", "serverRefused"/,
    "recusa do servidor tem de desfazer a inscricao e reportar, nunca virar LIGADO",
  );

  // Inscricao no navegador sem registro no servidor e um aparelho que acha que
  // sera avisado e nao sera.
  assert.match(
    modulo,
    /catch \(erro\) \{[\s\S]*?await inscricao\.unsubscribe\(\)[\s\S]*?return comFalha\("DESLIGADO", "serverRefused"/,
  );

  // Desligar que nao foi confirmado NAO pode dizer "desligado".
  assert.match(
    modulo,
    /return comFalha\("LIGADO", "unsubscribeFailed"/,
    "sem confirmacao do servidor o aviso continua ligado, e a tela tem de dizer",
  );
});

test("a espera nao pode ser infinita nem muda", () => {
  // `navigator.serviceWorker.ready` nao tem timeout proprio: sem a corrida, um
  // worker que nunca ativa deixa o botao girando para sempre e o guarda de
  // "ocupado" recusa todo clique seguinte.
  assert.match(modulo, /Promise\.race\(\[\s*navigator\.serviceWorker\.ready/);
  assert.match(modulo, /return comFalha\("DESLIGADO", "serviceWorkerTimeout"\)/);

  // A bolha de permissao do navegador e discreta e passa despercebida; enquanto
  // ela estiver aberta a tela tem de dizer o que esta esperando.
  assert.match(modulo, /aoPedirPermissao\?\.\(\)/);
  assert.match(painel, /ligarAviso\(token, \(\) => setPedindoPermissao\(true\)\)/);
  assert.match(painel, /alertDelivery\.askingPermission/);
});

test("permissao ignorada e permissao bloqueada sao estados diferentes", () => {
  // "Libere nas configuracoes do navegador" e um conselho inutil para quem so
  // fechou a bolha sem responder — e era o unico texto que existia.
  assert.match(modulo, /\| "PERMISSAO_SEM_RESPOSTA"/);
  assert.match(modulo, /if \(permissao === "denied"\) return ok\("PERMISSAO_NEGADA"\)/);
  assert.match(
    modulo,
    /if \(permissao !== "granted"\) return ok\("PERMISSAO_SEM_RESPOSTA"\)/,
  );
  assert.match(painel, /estado === "PERMISSAO_SEM_RESPOSTA"/);

  // O texto de "sem resposta" manda clicar de novo — entao o botao TEM de
  // continuar la. Esconde-lo trocaria um beco sem saida por outro.
  assert.match(
    painel,
    /const podeAlternar =[\s\S]*?estado === "PERMISSAO_SEM_RESPOSTA";/,
    "sem resposta precisa manter o botao para a pessoa poder tentar de novo",
  );
  // Ja "negada" nao pode manter: enquanto o site estiver bloqueado no navegador
  // o clique nao tem como funcionar. A checagem le SO a declaracao — o render
  // logo abaixo cita "PERMISSAO_NEGADA" de forma legitima, para o aviso proprio.
  const declaracao = painel.match(/const podeAlternar =([\s\S]*?);/);
  assert.ok(declaracao, "podeAlternar precisa existir como declaracao unica");
  assert.doesNotMatch(
    declaracao[1],
    /PERMISSAO_NEGADA/,
    "permissao bloqueada nao pode oferecer um botao que nao tem como funcionar",
  );
  // O resumo "ligado/desligado" nao pode aparecer no estado de permissao.
  assert.match(painel, /const mostraResumo = estado === "LIGADO" \|\| estado === "DESLIGADO";/);
  assert.match(painel, /\{mostraResumo && \(/);
});

test("consultar estado que falha nao pode culpar o navegador do dono", () => {
  // Antes devolvia "NAO_SUPORTADO" quando a CHAMADA falhava, mandando a pessoa
  // procurar defeito no aparelho dela por um problema do servidor.
  assert.doesNotMatch(modulo, /catch \{[\s\S]{0,80}return ok\("NAO_SUPORTADO"\)/);
  assert.match(
    modulo,
    /return comFalha\("DESLIGADO", "statusUnavailable"/,
  );
});

test("cada motivo tem frase nos dois catalogos", () => {
  for (const motivo of MOTIVOS) {
    assert.match(
      ptBR,
      new RegExp(`${motivo}:`),
      `pt-BR sem frase para o motivo ${motivo}`,
    );
    assert.match(
      enUS,
      new RegExp(`${motivo}:`),
      `en-US sem frase para o motivo ${motivo}`,
    );
  }
  for (const chave of ["permissionUnanswered", "askingPermission"]) {
    assert.match(ptBR, new RegExp(`${chave}:`));
    assert.match(enUS, new RegExp(`${chave}:`));
  }
});
