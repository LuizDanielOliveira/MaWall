import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

/**
 * O TRILHO DE PAGAMENTO ESTA CONGELADO — E ESTE ARQUIVO E A PROVA (29/09/2026).
 *
 * A campanha "Loja App v5" (plano 09-plan-v1) reescreve a vitrine inteira —
 * onze telas novas, App.tsx reorganizado em ondas, tres agentes editando o
 * mesmo arquivo em semanas seguidas. O DONO APROVOU a campanha com uma
 * condicao escrita em §4.1: o trilho de pagamento (Pix e cartao online, o
 * envio idempotente congelado em `localStorage`, a recuperacao apos timeout, o
 * desafio 3DS) NAO MUDA. Nem um byte. Ele custou o forense de 27/08 (pedido
 * pago que sumiu), a campanha do Pix real e a homologacao do Mercado Pago, e
 * "melhorar de passagem" e como se perde dinheiro de cliente sem ninguem ver.
 *
 * O QUE ESTE TESTE FAZ. Extrai o texto de cada bloco congelado pelos marcadores
 * `// [freeze:<nome>:start]` / `// [freeze:<nome>:end]` (comentarios
 * inseridos UMA vez na onda 0, e so eles), le inteiros os arquivos congelados
 * do estado e da pagina do 3DS, normaliza CRLF para LF (um clone Windows sem o
 * pino de `.gitattributes` entregaria os mesmos bytes com outro fim de linha)
 * e compara o SHA-256 de cada um com a constante gravada abaixo. Um `\r`
 * SOLTO (fora de `\r\n`) reprova em vez de ser normalizado: trocar um `\r`
 * literal por `\n` dentro de um template string muda o runtime, e uma
 * normalizacao que apagasse a diferenca esconderia exatamente isso.
 *
 * O QUE A REVISAO ADVERSARIAL DA ONDA 0 ACRESCENTOU (29/09/2026, achado M1 de
 * `waves/wave0-1a-review.md`) — a prova cobria menos do que o plano §4.1
 * congela:
 *
 *   - `api.ts`: a fatia de pagamento entra por CINCO blocos marcados (os
 *     tipos de pagamento, `PlaceOrderResult`/`CardChallenge`, os codigos de
 *     recusa, `api.placeOrderSnapshot`/`api.track`, `sealCardIntoSnapshot`/
 *     `newClientRequestId`). Blocos, e nao o arquivo: as ondas 1b/2/3
 *     alargam `Store`, `TrackedOrder` e os tipos da vitrine no MESMO arquivo.
 *   - `public-response-schemas.ts`: o enum `paymentStatus` e o
 *     `exactKeys(acao, ...)` do `paymentAction`, por marcador (mesmo motivo).
 *   - `vite.config.ts`: `connectSources()` e o bloco das origens do provedor +
 *     `buildCsp()`, por marcador.
 *   - `state/card-form.ts`, `state/checkout-failure.ts`,
 *     `state/checkout-rules.ts` inteiros; `state/lazy-screens.ts` so o bloco
 *     `CardPaymentForm`/`prefetchCardForm` (a onda 2 acrescenta as telas
 *     novas ao mesmo arquivo).
 *   - A ORIGEM dos imports que os blocos de `App.tsx` chamam: apontar `./api`
 *     ou `./state/public-order-transaction` para outro modulo preservava
 *     todos os hashes e trocava o comportamento. Cada simbolo congelado tem o
 *     modulo de origem conferido e nao pode ser redeclarado no arquivo.
 *
 * UM HASH DIFERENTE NAO E "ATUALIZE O TESTE". E a prova de que alguem mexeu
 * no trilho. As duas saidas legitimas: (a) desfazer a mudanca; (b) o dono
 * aprovar POR ESCRITO a mudanca especifica, e a PR que a traz regravar a
 * constante citando a aprovacao (data e frase) neste cabecalho. Uma PR que
 * regrava um hash sem essa citacao e recusada em revisao.
 *
 * EXCECAO EXPLICITA DE 30/09/2026 — nesta conversa o dono esclareceu:
 * "quando eu disse pagamento congelado, nao mexer eu quis dizer para nao
 * mexer na função do pagamento para ele nao parar de funcionar! ele precisa
 * continuar funcionando". A validação auxiliar de agenda em App.submit passa
 * freshStore.schedule a submittedScheduleProblem e scheduleProblemMessage.
 * Somente o pino submit muda (21b92f9d... -> 1efb22c9...), com revisão
 * independente que comparou o bloco inteiro por substituição dessas duas
 * chamadas. Valores, PSP, tokenização, snapshot, journal, recuperação e
 * idempotência continuam iguais. Diff, hashes completos e limites estão em
 * auditoria/loja-app-v5/ondas/wave2-payment-continuity-adjustment.md.
 *
 * INTEGRACAO TABLE/CAPTCHA REVISADA EM 30/09/2026, sob o mesmo esclarecimento
 * direto do dono acima. Seis blocos mudam: quatro coordenadores do App,
 * api:place-and-track e vite:csp. A regra vigente e continuidade funcional,
 * nao a imutabilidade textual historica. O snapshot guest, PSP, valores,
 * tokenizacao e arquivos inteiros protegidos continuam preservados. TABLE
 * compartilha journal/lock; CAPTCHA e prova efemera antes de markAttempt;
 * desfecho previamente incerto nunca e descartado por recusa de admissao.
 * Diff, justificativa, hashes, revisao independente e limites das provas:
 * auditoria/loja-app-v5/ondas/wave2-payment-table-captcha-adjustment.md.
 *
 * CONTA VERIFICADA REVISADA EM 30/09/2026, sob o esclarecimento direto do
 * dono acima e o pedido posterior de conta real. SMS permanece DESATIVADO
 * pela ultima decisao do dono. Tres coordenadores App mudam: sendFrozen,
 * recoverOrder e submit transportam/conferem a identidade da conta, barram
 * restauracao incerta e preservam o comando na retomada. Revisao root e
 * independente, com testes de troca de conta durante CAPTCHA e resposta401
 * tardia. completePlacement, PSP, valores, cifra, journal e dez arquivos
 * inteiros protegidos continuam iguais. Hashes/diff/provas e limites em
 * auditoria/loja-app-v5/ondas/repair-20260930-review.md.
 *
 * CARTEIRA E CLUBE REVISADOS EM 30/09/2026, sob a mesma autorizacao direta
 * de continuidade e o pedido de conta com formas de pagamento funcionais.
 * api:payment-types acrescenta apenas savedCardId opcional ao token efemero;
 * submit acrescenta itens da sacola a cotacao para exigir o produto de uma
 * recompensa. sealCardIntoSnapshot, journal, idempotencia e completePlacement
 * continuam iguais. Salvar exige consentimento e token SDK exclusivo; cobrar
 * usa outro token. Root revisou o diff e os testes de corrida/conta. A carteira
 * permanece OFF ate prova controlada do PSP, sem impedir cartao novo/Pix.
 * Hashes e limites no documento de revisao citado acima.
 *
 * EVENTOS VISUAIS DO CARTAO REVISADOS EM 30/09/2026, sob a mesma autorizacao
 * de continuidade e o pedido explicito de preencher/virar o cartao ao digitar.
 * card-tokenization.ts acrescenta somente callbacks SDK de validade, edicao
 * e foco, protegidos contra erro de apresentacao e eventos apos destroy.
 * Nao recebe PAN/CVV, nao entra em iframe e nao altera a criacao dos tokens,
 * cifra, valores ou envio. Root conferiu o diff; revisao independente passou
 * 56 testes de campos seguros, visitante, carteira e 3DS. Confirmar e apenas
 * apresentacao; pagamento continua sujeito a tokenizacao e servidor.
 * O pino antigo 98417c26... passa a 2736ce36..., com recibo e limites em
 * auditoria/loja-app-v5/ondas/repair-20260930-review.md.
 *
 * CUPOM CONFIRMADO NO ENVIO, 02/10/2026 — sob a regra escrita do dono para
 * esta onda: "Pix e cartao PRECISAM continuar funcionando; nada pode mudar o
 * comportamento funcional deles; mudancas auxiliares sao permitidas com
 * revisao". O defeito: o cliente novo da loja que exige conta escolhia o cupom
 * de boas-vindas, trocava a modalidade/se cadastrava, e o token enviado saia
 * SEM o cupom — pedido pelo preco cheio, calado (reproduzido em
 * scripts/check-menu-coupon-journey.mjs). So o pino `submit` muda
 * (f5a22d4d... -> 3690c76e...), e o diff e ADITIVO, em dois pontos:
 *   1. antes do journal e de qualquer rede, se ha cupom ESCOLHIDO e a cotacao
 *      da tela nao o carrega (ainda conferindo, ou recusado), o envio para com
 *      422 PUBLIC_COUPON_UNAVAILABLE local — nada e gravado, nada e cobrado;
 *   2. o corpo ganha `confirmedCouponCode` (o codigo do cupom APLICADO na
 *      cotacao enviada) so quando a API anuncia `couponConfirmation`; sem
 *      cupom, ou contra API anterior, o campo e `undefined` e o JSON canonico
 *      congela os MESMOS bytes de antes.
 * PSP, valores, tokenizacao do cartao, `sealCardIntoSnapshot`, journal,
 * idempotencia, recuperacao, `sendFrozen` e `completePlacement` nao mudam;
 * os gates de Pix e cartao (check-menu-browser-quality pix-online/card-online
 * e check-menu-payment-recovery) foram rodados depois da mudanca.
 *
 * PERFIL DE DISPOSITIVO SO NO FECHAMENTO, 02/10/2026 (onda R1, achado m5 da
 * analise de 01/10) — sob a mesma regra escrita do dono para as ondas de
 * correcao ("Pix e cartao PRECISAM continuar funcionando; mudancas auxiliares
 * sao permitidas com revisao"). So o ARQUIVO `serve.mjs` muda
 * (0bc6cb58... -> c90f9f16...), e o diff e de uma funcao: `withDeviceProfile`
 * continua costurando o MESMO nonce por requisicao no MESMO `script-src` (a
 * politica sai byte a byte igual), mas deixa de por a tag do `security.js` no
 * `<head>` de toda pagina. A tag passa a nascer no navegador, com o nonce lido
 * dessa mesma politica, quando o fechamento abre numa loja que oferece cartao
 * online (`src/state/device-session.ts`, chamado pelo `CheckoutScreen`). O
 * provedor documenta a tag "no checkout" (`view="checkout"`); o cartao le o
 * perfil na hora de selar e trata a ausencia como legitima. Valores, PSP,
 * tokenizacao, CSP, journal, idempotencia e recuperacao nao mudam; o percurso
 * `card-online` do gate de navegador continua exigindo `deviceId` igual ao
 * perfil dublado na cobranca, e o `check-menu-payment-recovery` foi rodado
 * depois da mudanca (recibos da onda R1).
 *
 * CARTAO RECUSADO NO ACOMPANHAMENTO, 03/10/2026 (onda R4, contrato k2;
 * revisao FINAL de pagamento da R3, nota N4) — sob a mesma regra escrita do
 * dono para as ondas de correcao ("Pix e cartao PRECISAM continuar
 * funcionando; mudancas auxiliares sao permitidas com revisao"; repino com o
 * motivo ao lado do pino). O defeito: o pedido cujo cartao foi RECUSADO (e
 * nada cobrado) aparecia no acompanhamento como `EXPIRED` — "o prazo de
 * pagamento terminou" sobre um cartao que ninguem deixou vencer. A API passa
 * a dizer `CARD_REFUSED`, mas so para o parser que o declara
 * (`paymentView=v2`, enviado por `api.trackOrder`, FORA dos blocos: `track`
 * continua byte a byte igual e segue servindo `completePlacement`). So o pino
 * `schemas:paymentStatus` muda (5f99b6c9... -> efbbbb4d...), e o diff e UMA
 * palavra a mais na lista fechada:
 *   - ["PENDING", "PAID", "REFUND_PENDING", "EXPIRED", "REFUNDED"],
 *   + ["PENDING", "PAID", "REFUND_PENDING", "EXPIRED", "REFUNDED", "CARD_REFUSED"],
 * E estritamente necessario: o enum e a UNIAO que o servidor emite
 * (`payment-status-contract.test.ts` le o union da API), e um valor fora da
 * lista derruba a resposta inteira. Nada de valor, PSP, tokenizacao, journal,
 * idempotencia, recuperacao ou envio muda; o tipo `PaymentStatus` do bloco
 * `api:payment-types` tambem nao (o acompanhamento usa `TrackedPaymentStatus`,
 * declarado fora dele).
 *
 * O que fica FORA dos blocos de proposito, e por isso pode mudar: o
 * inicializador de `openedAt` (S-10: boot-clock atravessa o F5 — a conta
 * `performance.now() - openedAt.current` DENTRO de `submit` nao muda), a
 * fiacao de props de `DoneScreen`/`CheckoutScreen` (re-skin), e tudo o que
 * nao e dinheiro.
 *
 * Irmao do lado do servidor: `services/api/src/public-store/
 * payment-rail-freeze.spec.ts`.
 *
 * CPF/CNPJ NA NOTA, 17/10/2026 — continuidade fiscal solicitada pelo dono,
 * sob o esclarecimento de 30/09 acima. Revisao independente do coordenador:
 * so App.submit recebe o campo auxiliar opcional e barra a perda da capacidade
 * fiscal ANTES do journal; envio, valores, PSP, cifra e recuperacao intactos.
 * Ausente, o campo some do JSON canonico: mesmos bytes de antes. Presente,
 * integra o comando congelado e seu fingerprint, inclusive depois de F5.
 * Pino submit: 3690c76e90d66ca987a8ee8d40713cf5dc739574c01768378310548106fd0091
 * -> 301c1091e02f874717c3b3214cf7d8a87d2ff3c71e15f5fe036eb2d9e615dd3d.
 * Provas e limites: docs/releases/fiscal-checkout-continuity-2026-10-17.md.
 *
 * MENSAGEM DO QR COM A MESA ENCERRADA, 19/10/2026 — o dono aprovou por escrito
 * no cartao de decisao do projeto, escolhendo "Liberar" na pergunta "Liberar a
 * mudança no trecho congelado do envio do cardápio para corrigir a mensagem do
 * QR?". O defeito: pedir pelo QR depois de a mesa fechar (ou reabrir com outro
 * atendimento) mostrava "Guardamos o comprovante anterior" num envio NOVO,
 * sem comprovante algum. So o texto da recusa muda: `ta.table.closed` ou
 * `ta.table.reopened`, conforme `resolved.table.sessionOpen`. A recusa continua
 * a mesma (SHOP_REFUSED, antes do journal, nada gravado nem cobrado); a
 * retomada de envio anterior segue com `ta.table.changed`. Pino submit:
 * 301c1091e02f874717c3b3214cf7d8a87d2ff3c71e15f5fe036eb2d9e615dd3d
 * -> 60de5084aec9fcff458f2d9c2bc489b14499eff484a9d45881095a0c23258da7.
 */

const HERE = fileURLToPath(new URL("./", import.meta.url));

/** So `\r\n` vira `\n`. Um `\r` sozinho e conteudo, e conteudo e hasheado. */
const lf = (text) => text.replace(/\r\n/g, "\n");
const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const read = (relative) => lf(readFileSync(new URL(relative, import.meta.url), "utf8"));

/**
 * O texto entre os dois marcadores, SEM as linhas dos marcadores: da linha
 * seguinte ao `:start` ate a linha anterior ao `:end`, inclusive o `\n` final.
 * Marcador ausente ou fora de ordem e falha — um bloco que "sumiu" nao pode
 * virar hash de string vazia passando em silencio.
 */
export function frozenBlock(source, name) {
  const start = source.indexOf(`[freeze:${name}:start]`);
  const end = source.indexOf(`[freeze:${name}:end]`);
  assert.ok(start >= 0, `marcador [freeze:${name}:start] ausente`);
  assert.ok(end > start, `marcador [freeze:${name}:end] ausente ou antes do inicio`);
  assert.equal(
    source.indexOf(`[freeze:${name}:start]`, start + 1),
    -1,
    `marcador [freeze:${name}:start] duplicado`,
  );
  const from = source.indexOf("\n", start) + 1;
  const to = source.lastIndexOf("\n", end) + 1;
  const body = source.slice(from, to);
  assert.ok(body.trim().length > 0, `bloco ${name} vazio`);
  return body;
}

/**
 * De onde `symbol` e importado neste fonte: todas as declaracoes
 * `import { ... } from "..."` (uma ou varias linhas, com `type` e `as`).
 */
export function importSourcesOf(source, symbol) {
  const sources = [];
  for (const match of source.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*"([^"]+)";/g)) {
    const names = match[1]
      .split(",")
      .map((part) => part.trim().replace(/^type\s+/, "").split(/\s+as\s+/).pop() ?? "")
      .filter((name) => name.length > 0);
    if (names.includes(symbol)) sources.push(match[2]);
  }
  return sources;
}

/**
 * Uma declaracao local com o mesmo nome faria sombra ao import congelado.
 * `type X,` dentro da LISTA de um import nao e declaracao — por isso o nome
 * seguido de virgula ou de chave nao conta.
 */
export function declaredLocally(source, symbol) {
  return new RegExp(
    `^\\s*(?:export\\s+)?(?:const|let|var|function|class|enum|type|interface)\\s+${symbol}\\b(?!\\s*[,}])`,
    "m",
  ).test(source);
}

/*
 * AS CONSTANTES. Gravadas em 29/09/2026 (onda 0 da Loja App v5) a partir da
 * branch `feat/loja-app-v5` em `df8bfda7` + os marcadores desta onda; os
 * blocos e arquivos acrescentados pela revisao adversarial (M1) foram gravados
 * no mesmo dia, todos byte-identicos ao HEAD (`waves/wave0-1a-verification.md`,
 * secao "Fixes after review"). O numero de linhas ao lado e so para o revisor
 * localizar o bloco; quem decide e o hash.
 */
const FROZEN_BLOCKS = {
  "src/App.tsx": {
    // 85 linhas
    completePlacement:
      "0e23eb0621c997697ced3bd7f3fad1a05d05f209cb0784be1536e3f4a47f36fe",
    // 95 linhas
    sendFrozen:
      "3c59cd38f049c88a770f97a081b85f880fd6acc2024c899b5c084d8ef988e648",
    // 27 linhas
    recoverOrder:
      "c38947f0a36a0db261c59a75b8970e21c564c2f6dacf462dac812086f8439c26",
    // 305 linhas
    // Round 3: account guard follows unresolved replay; notice presentation is distinct from consent.
    // Independent review and adversarial proof: auditoria/loja-app-v5/ondas/repair-20261001-persistent-review.md.
    // 02/10/2026 (f5a22d4d... -> 3690c76e...): diff ADITIVO revisado linha a
    // linha — guarda do cupom escolhido ANTES do journal (422 local, nada
    // gravado/cobrado) e `confirmedCouponCode` opcional no corpo, so com
    // `capabilities.couponConfirmation` e cupom aplicado; sem eles os bytes do
    // corpo sao os de antes. Motivo e limites no cabecalho deste arquivo.
    submit: "60de5084aec9fcff458f2d9c2bc489b14499eff484a9d45881095a0c23258da7",
  },
  "src/api.ts": {
    // 227 linhas — PaymentIntent, OnlinePayment, OnlineCardPayment, SealedCard,
    // OnDeliveryPayment, OnlineCharge, PaymentStatus
    "api:payment-types":
      // 31/10/2026: PagBank como segunda conta — aprovacao do dono no chat ("junto com o mercado pago, como se fosse mais opcoes", "Sim, pode comecar").
      "548fb6eb21ae31b459d371e0d8f1e31cbe6c91907bfaa37ece733ecbc8ff1a26",
    // 37 linhas — PlaceOrderResult e CardChallenge
    "api:order-result":
      "34d9dcca799f2aa531943aca720b2b704d3ee8e16e4dcb083d4c14b18a252462",
    // 45 linhas — SHOP_REFUSED, CARD_CHALLENGE_CODE, CARD_DECLINED_CODE
    "api:refusal-codes":
      "de8f12ee5d9fcc45a1c13943fb3ffd5a7b356a577a51922512c72472b3f9957b",
    // 31 linhas — api.placeOrderSnapshot e api.track
    "api:place-and-track":
      "f49a3104b1d1ba7273ac7fe98cc8a804e495959c645990f797cea79f62c16853",
    // 58 linhas — sealCardIntoSnapshot e newClientRequestId
    "api:seal-and-request-id":
      "531969dff03223e134b97023cb0885eea8eddccfd4a7f7eaa8853c27a351b7fe",
  },
  "src/public-response-schemas.ts": {
    // 13 linhas — o enum paymentStatus do acompanhamento.
    // 03/10/2026 (5f99b6c9... -> efbbbb4d...): `CARD_REFUSED` entra na lista
    // fechada (R4, contrato k2) — a API so o emite para `paymentView=v2`.
    // Diff de uma palavra; motivo e limites no cabecalho ("CARTAO RECUSADO NO
    // ACOMPANHAMENTO").
    "schemas:paymentStatus":
      "efbbbb4d19274c0cb09f83f1238132e4d465311d90e65e399c9687f1f405cb4b",
    // 30 linhas — exactKeys(acao, ...) do paymentAction
    "schemas:acao-exactKeys":
      "00bd3d3f242a1899bc67e4585f6a0be41d2c11628db58fdb23f80859d221560e",
  },
  "vite.config.ts": {
    // 24 linhas — connect-src: 'self', as origens do provedor e a API
    "vite:connect-sources":
      "ee997181f9a55299374a1c20decc16d6fc023a313cd8213ba1674061117286df",
    // 84 linhas — as origens CARD_*_ORIGIN e buildCsp()
    "vite:csp":
      // 31/10/2026: PagBank como segunda conta — aprovacao do dono no chat ("junto com o mercado pago, como se fosse mais opcoes", "Sim, pode comecar").
      "a32fb96d9b793f5bd87308b695f315876f9b8d0dda27351c73504c581b28fd71",
  },
  "src/state/lazy-screens.ts": {
    // 33 linhas — CardPaymentForm e prefetchCardForm
    "lazy:card-form":
      "3267b4fef1f477e9d7c224c23bf860da457f4274c33001aa1c996a2cbb312f89",
  },
};

const FROZEN_FILES = {
  // 808 linhas — cifra do cartao, CSP byte a byte com vite.config.ts
  "src/state/card-tokenization.ts":
    "2736ce36a06896a9eed47f162c374bc3fa1ccd344c4745064e357419839c76e5",
  // 432 linhas — politica das formas online (paymentCardsFor, paymentPolicy)
  "src/state/online-payment.ts":
    // 31/10/2026: PagBank como segunda conta — aprovacao do dono no chat ("junto com o mercado pago, como se fosse mais opcoes", "Sim, pode comecar").
    "8ccab9a14a0068ac7923246d762112c4f660cc4b08df3340d9a8b70ce6fc7af5",
  // 885 linhas — o comando congelado em localStorage e a chave idempotente
  "src/state/public-order-transaction.ts":
    "d5bfdc679a3ad071d5dcf9509be7ddfca8af3c16db9d248c05997159509f622b",
  // 49 linhas — o poll serial do acompanhamento
  "src/state/serial-poll.ts":
    "378bebc70ac7c9def0c128f4faf109a6b83b2bc268cd20a9a0e110fddcd5f36a",
  // 299 linhas — o estado do formulario de cartao (bandeira, parcelas, titular)
  "src/state/card-form.ts":
    "db9ea65d4afb957453ee0bb309b8c96e8a6717f64775203255e81c9ec57e2498",
  // 213 linhas — a leitura do desfecho do envio (veredito do servidor x rede)
  "src/state/checkout-failure.ts":
    "40daaf8cb3790112917973963754371b5b702468133eb428cdbde57675d20a62",
  // 193 linhas — as regras do fechamento (teto de troco, pedir com a loja fechada)
  "src/state/checkout-rules.ts":
    "05641ea38d243c3463d2c9c1f0a9dce92c7ec5e33bf8d8a776f673f36794d779",
  // 197 linhas — a pagina do desafio do banco
  "public/3ds.js":
    "6eb13ed9edeabc38888cf1ddbc6babbb5cf62576fc9ce322497c042fdff7448b",
  // 74 linhas
  "public/3ds.html":
    "7cb772adfdd0814d7f91df461c1e5eefd385ce7e4700ff5a7c1b6e38d74c2487",
  // 1242 linhas — o servidor estatico da loja (rotas /p/, cabecalhos, CSP).
  // 02/10/2026 (0bc6cb58... -> c90f9f16...): `withDeviceProfile` mantem o
  // nonce na politica e deixa de injetar a tag do `security.js` em toda
  // pagina — ela nasce no fechamento com cartao (achado m5). Motivo e limites
  // no cabecalho deste arquivo ("PERFIL DE DISPOSITIVO SO NO FECHAMENTO").
  "serve.mjs":
    "c90f9f1666ccec5d5f1c5967f8e2913a9fd0116bc1c137aa829381f228a0f0e9",
};

/**
 * A ORIGEM DE CADA SIMBOLO CONGELADO QUE OS BLOCOS DE App.tsx CHAMAM. Cada
 * nome precisa vir de EXATAMENTE um import, o esperado, e nao pode ser
 * redeclarado no arquivo (uma `const api = ...` local faria sombra ao import
 * sem tocar em nenhuma linha hasheada).
 */
const APP_FROZEN_IMPORTS = [
  ["api", "./api"],
  ["newClientRequestId", "./api"],
  ["SHOP_REFUSED", "./api"],
  ["ShopError", "./api"],
  ["SealedCard", "./api"],
  ["PlaceOrderResult", "./api"],
  ["PlaceOrderPayload", "./api"],
  ["PaymentIntent", "./api"],
  ["hasServerVerdict", "./state/checkout-failure"],
  ["allowsOrderAtAvailability", "./state/checkout-rules"],
  ["changeLimitFor", "./state/checkout-rules"],
  ["paymentCardsFor", "./state/online-payment"],
  ["paymentLabelOf", "./state/online-payment"],
  ["paymentPolicy", "./state/online-payment"],
  ["createOrderTransaction", "./state/public-order-transaction"],
  ["forgetOrderTransaction", "./state/public-order-transaction"],
  ["isReplayOrderTransaction", "./state/public-order-transaction"],
  ["markAttempt", "./state/public-order-transaction"],
  ["markConfirmed", "./state/public-order-transaction"],
  ["markRejected", "./state/public-order-transaction"],
  ["markUnknown", "./state/public-order-transaction"],
  ["orderTransactionStorageKey", "./state/public-order-transaction"],
  ["readConfirmedOrders", "./state/public-order-transaction"],
  ["readOrderState", "./state/public-order-transaction"],
  ["readOrderTransaction", "./state/public-order-transaction"],
  ["settleConfirmedOrder", "./state/public-order-transaction"],
  ["verifyOrderTransaction", "./state/public-order-transaction"],
  ["withOrderSubmissionLock", "./state/public-order-transaction"],
  ["writeOrderTransaction", "./state/public-order-transaction"],
  ["startSerialPolling", "./state/serial-poll"],
];

const APPROVAL_HINT =
  "O trilho de pagamento esta congelado por decisao do dono (plano §4.1/§4.4): " +
  "desfaça a mudanca ou traga a aprovacao escrita e cite-a no cabecalho deste " +
  "teste ao regravar a constante.";

test("os blocos congelados (App.tsx, api.ts, schemas, vite.config.ts, lazy-screens) tem exatamente o hash aprovado", () => {
  for (const [file, blocks] of Object.entries(FROZEN_BLOCKS)) {
    const source = read(`./${file}`);
    for (const [name, expected] of Object.entries(blocks)) {
      const actual = sha256(frozenBlock(source, name));
      assert.equal(
        actual,
        expected,
        `${file} [freeze:${name}] mudou (sha256 ${actual}). ${APPROVAL_HINT}`,
      );
    }
  }
});

test("os dez arquivos congelados do trilho tem exatamente o hash aprovado", () => {
  for (const [relative, expected] of Object.entries(FROZEN_FILES)) {
    const actual = sha256(read(`./${relative}`));
    assert.equal(
      actual,
      expected,
      `${relative} mudou (sha256 ${actual}). Arquivo congelado do trilho de pagamento ` +
        "(plano §4.1): desfaça a mudanca ou traga a aprovacao escrita do dono.",
    );
  }
});

test("App.tsx importa cada simbolo congelado da origem congelada, e so dela", () => {
  const app = read("./src/App.tsx");
  for (const [symbol, from] of APP_FROZEN_IMPORTS) {
    assert.deepEqual(
      importSourcesOf(app, symbol),
      [from],
      `App.tsx: \`${symbol}\` precisa vir de exatamente um import, "${from}" — ` +
        "redirecionar a origem preserva os hashes e troca o trilho",
    );
    assert.equal(
      declaredLocally(app, symbol),
      false,
      `App.tsx redeclara \`${symbol}\` localmente, fazendo sombra ao import congelado`,
    );
  }
});

test("os marcadores existem uma vez cada, na ordem, e nao ha bloco marcado sem constante", () => {
  for (const [file, blocks] of Object.entries(FROZEN_BLOCKS)) {
    const source = read(`./${file}`);
    const marked = [...source.matchAll(/\[freeze:([A-Za-z:-]+):start\]/g)].map((m) => m[1]);
    assert.deepEqual(
      marked,
      Object.keys(blocks),
      `${file}: um bloco marcado como congelado sem hash gravado e um congelamento de mentira`,
    );
    // E o marcador so pode estar em comentario de linha: nunca dentro de codigo.
    for (const line of source.split("\n").filter((l) => l.includes("[freeze:"))) {
      assert.match(line, /^\s*\/\/ \[freeze:/, `${file}: marcador fora de comentario: ${line}`);
    }
  }
  // Arquivo congelado inteiro nao carrega marcador: seria bloco redundante
  // dentro de um hash que ja cobre tudo.
  for (const relative of Object.keys(FROZEN_FILES)) {
    assert.equal(read(`./${relative}`).includes("[freeze:"), false, `${relative} tem marcador`);
  }
  // A conta do honeypot continua DENTRO do bloco congelado — o S-10 mexe so
  // no inicializador de `openedAt`, fora dele.
  assert.match(
    frozenBlock(read("./src/App.tsx"), "submit"),
    /Math\.round\(performance\.now\(\) - openedAt\.current\)/,
  );
  assert.equal(HERE.length > 0, true);
});

test("nenhum arquivo congelado contem \\r solto (a normalizacao so aceita \\r\\n)", () => {
  const files = [...Object.keys(FROZEN_BLOCKS), ...Object.keys(FROZEN_FILES)];
  for (const relative of files) {
    assert.equal(/\r/.test(read(`./${relative}`)), false, `${relative} contem \\r solto`);
  }
});

test("a extracao por marcadores nao depende do fim de linha do clone", () => {
  const sample = "a\n// [freeze:x:start]\nlinha 1\nlinha 2\n// [freeze:x:end]\nb\n";
  assert.equal(frozenBlock(sample, "x"), "linha 1\nlinha 2\n");
  assert.equal(
    sha256(lf(sample.replaceAll("\n", "\r\n"))),
    sha256(sample),
    "CRLF e LF tem de dar o mesmo hash depois da normalizacao",
  );
  // `\r` sozinho NAO e fim de linha: ele sobrevive a normalizacao e muda o hash.
  assert.notEqual(sha256(lf("a\rb")), sha256("a\nb"));
  assert.throws(() => frozenBlock("sem marcador", "x"), /ausente/);
  assert.throws(
    () => frozenBlock("// [freeze:x:start]\n// [freeze:x:start]\n// [freeze:x:end]\n", "x"),
    /duplicado|vazio/,
  );
  assert.deepEqual(
    importSourcesOf('import {\n  a,\n  type B,\n  c as d,\n} from "./x";\nimport type { e } from "./y";\n', "d"),
    ["./x"],
  );
  assert.deepEqual(importSourcesOf('import { api } from "./api";\nimport { api } from "./api-v2";\n', "api"), [
    "./api",
    "./api-v2",
  ]);
  assert.equal(declaredLocally("const api = 1;", "api"), true);
  assert.equal(declaredLocally("export type SealedCard = { token: string };", "SealedCard"), true);
  assert.equal(declaredLocally("  api.track(slug);", "api"), false);
  // O nome dentro da lista de um import nao e declaracao local.
  assert.equal(declaredLocally('import {\n  type SealedCard,\n} from "./api";', "SealedCard"), false);
});
