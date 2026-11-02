import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * O TRILHO DE PAGAMENTO DO LINK PUBLICO ESTA CONGELADO — E ESTE SPEC E A PROVA
 * (29/09/2026).
 *
 * A campanha "Loja App v5" (plano 09-plan-v1) manda tres agentes editarem
 * `public-order.service.ts` (2.767 linhas) e `public-store.controller.ts` nas
 * ondas 1b/1c para linhas que NAO sao de pagamento (mesa por QR, agendamento
 * por settings, `firstOrderOnly`, `pricingMode`). O DONO APROVOU a campanha
 * com a condicao escrita em §4.1: as funcoes do trilho — a resolucao da
 * intencao de pagamento e do troco, a concordancia cartao x forma, a reserva
 * da cobranca na MESMA transacao do ticket, a fase 2 do Pix e do cartao depois
 * do commit, e os dois objetos de politica que a loja publica — NAO MUDAM. Nem
 * um byte. Elas custaram o forense de 27/08 (pedido pago que sumiu), a
 * campanha do Pix real em producao e a homologacao do Mercado Pago.
 *
 * O QUE ESTE SPEC FAZ. Extrai o texto de cada bloco pelos marcadores
 * `// [freeze:<nome>:start]` / `// [freeze:<nome>:end]` (comentarios
 * inseridos UMA vez na onda 0 — so eles), le inteiros os arquivos que o plano
 * congela por inteiro, normaliza CRLF para LF (um clone Windows sem o pino de
 * `.gitattributes` entregaria os mesmos bytes com outro fim de linha) e
 * compara o SHA-256 com a constante gravada abaixo. Um `\r` SOLTO (fora de
 * `\r\n`) reprova em vez de ser normalizado: trocar um `\r` literal por `\n`
 * dentro de um template string muda o runtime, e uma normalizacao que
 * apagasse a diferenca esconderia exatamente isso.
 *
 * O QUE A REVISAO ADVERSARIAL DA ONDA 0 ACRESCENTOU (29/09/2026, achado M1 de
 * `waves/wave0-1a-review.md`) — a prova era mais estreita que a regra:
 *
 *   1. O "card block do create()" tinha virado DOIS blocos com um vao de ~285
 *      linhas entre eles, e o vao tinha dinheiro: `retidoAtePagar` (a regra
 *      "o pedido que paga antes nao chega a loja antes de pagar"), a
 *      validacao do troco e as colunas `paymentIntent`/`cash*` do ticket.
 *      Agora sao QUATRO blocos, mais tres sentinelas literais (o gate do
 *      aceite automatico, a coluna `releasedToStoreAt` e o aviso condicionado
 *      a retencao) que precisam ocorrer exatamente uma vez.
 *   2. Os `import` dos simbolos que os blocos chamam nao eram hasheados:
 *      apontar `resolvePaymentIntent` para um `./payment-intent-v2` preservava
 *      todos os hashes. Agora cada simbolo congelado tem a ORIGEM do import
 *      conferida, e nao pode ser redeclarado localmente.
 *   3. `payment-intent.ts` e congelado INTEIRO (o plano §4.1 escreve
 *      "payment-intent.ts", e `publicCashChangeLimit` ficava fora do bloco).
 *   4. `store-account-gate.ts`, `online-card-policy.ts`, `online-pix-policy.ts`
 *      e `public-order-expiry.service.ts` entram inteiros; o bloco do cartao
 *      do DTO (`PublicOrderCardDto` e o campo `card`) entra por marcador,
 *      porque a onda 1c acrescenta `fulfillment: 'TABLE'` e `tableToken` ao
 *      MESMO arquivo.
 *   5. `services/api/src/payments/**` (45 arquivos `*.ts` que nao sao spec)
 *      entra como MANIFESTO: a lista ordenada `caminho<TAB>sha256(conteudo)`
 *      e hasheada uma vez. Um arquivo a mais, a menos, renomeado ou alterado
 *      muda o hash do manifesto.
 *
 * UM HASH DIFERENTE NAO E "ATUALIZE O SPEC". E a prova de que alguem mexeu no
 * trilho. As duas saidas legitimas: (a) desfazer a mudanca; (b) o dono aprovar
 * POR ESCRITO a mudanca especifica, e a PR que a traz regravar a constante
 * citando a aprovacao (data e frase) neste cabecalho. Uma PR que regrava um
 * hash sem essa citacao e recusada em revisao.
 *
 * ESCOPO AUTORIZADO E REVISADO EM 21/10/2026 — conclusao fiscal/maquininha.
 * Nesta conversa, o dono pediu: "então resolva tudo que falta no código,
 * principalmente a nota fiscal! use seus melhores agentes em paralelo e deixe
 * tudo pronto na main. o que depender de mim deixa por último, sem dar deploy
 * ainda". Esta e a autorizacao de concluir o codigo e integrar o escopo
 * revisado; nao houve uma aprovacao separada deste hash pelo dono.
 * A revisao independente conferiu PK09/PK10/PK11, recuperacao financeira,
 * grants e a exclusao de notificacoes refund ja superadas da lista pendente.
 * O manifesto passa de 64 para 72 arquivos: oito novos, doze alterados,
 * nenhum removido. A leitura administrativa de grants foi auditada antes do
 * pino final. TODOS os outros pinos, sentinelas, imports e criterios de
 * inclusao permanecem iguais. Escopo, hashes, provas e limites registrados
 * em docs/releases/payment-terminal-scope-review-2026-10-21.md.
 * Isto nao habilita producao, nao certifica PSP/hardware e nao dispensa o gate.
 *
 * APROVACAO ESPECIFICA DE 17/10/2026 — fiscal/Configuracoes/balcao.
 * Apos receber a revisao dos 64 arquivos e do SHA-256
 * 14cc490cc3bdce139983c2134ce81437cebe2a15ebf6f8c97e6befc60701d1a8,
 * o dono respondeu nesta conversa: "EU APROVO". A pergunta especificava o
 * codigo herdado Mini/Orders, o bloqueio em producao, a reserva
 * PENDING_REVIEW ja presente na main e a correcao de ID invalido Pix.
 * O manifesto continua integral, sem exclusoes novas; nenhum outro pino muda.
 * Revisao e provas em docs/releases/payment-machine-deferral-owner-approval-2026-10-17.md.
 * Isto nao libera maquininha, nao certifica PSP/hardware e nao dispensa o gate.
 *
 * EXCECAO REVISADA EM 30/09/2026. O dono esclareceu nesta conversa:
 * "quando eu disse pagamento congelado, nao mexer eu quis dizer para nao
 * mexer na função do pagamento para ele nao parar de funcionar! ele precisa
 * continuar funcionando"; depois exigiu conta e "formas de pagamento, tudo
 * PRECISA FUNCIONAR". A extensao revisada permite somente savedCardId com
 * identidade v5 autenticada, CVV tokenizado no PSP e vinculo comprovado entre
 * conta, customer, cartao, merchant e ambiente. A cobranca ja resolvida converge
 * antes de reconsultar a carteira; o valor e a chave continuam os da reserva.
 * Cartao novo e Pix conservam seus payloads e a autoridade financeira anterior.
 * Root e revisor independente conferiram o diff; detalhes, negativos e limites
 * em auditoria/loja-app-v5/ondas/repair-20260930-review.md. Mudam somente os
 * blocos cobrarCartaoSeNecessario/dto:card e o manifesto (46 arquivos). A
 * capacidade da carteira fica OFF ate prova controlada do PSP e conciliacao
 * da limpeza externa; repinar nao certifica cobranca real ou habilita a flag.
 *
 * Irmao do lado da loja: `apps/menu/payment-rail-freeze.test.mjs`.
 *
 * Comando: `pnpm --filter api exec jest --config ./test/jest-unit.json
 * --runInBand src/public-store/payment-rail-freeze`.
 */

/** So `\r\n` vira `\n`. Um `\r` sozinho e conteudo, e conteudo e hasheado. */
const lf = (text: string) => text.replace(/\r\n/g, '\n');
const sha256 = (text: string) =>
  createHash('sha256').update(text, 'utf8').digest('hex');
const read = (file: string) => lf(readFileSync(join(__dirname, file), 'utf8'));

/**
 * O texto entre os dois marcadores, SEM as linhas dos marcadores. Marcador
 * ausente, duplicado ou fora de ordem e falha — um bloco que "sumiu" nao pode
 * virar hash de string vazia passando em silencio.
 */
function frozenBlock(source: string, name: string): string {
  const start = source.indexOf(`[freeze:${name}:start]`);
  const end = source.indexOf(`[freeze:${name}:end]`);
  if (start < 0) throw new Error(`marcador [freeze:${name}:start] ausente`);
  if (end <= start) throw new Error(`marcador [freeze:${name}:end] ausente`);
  if (source.indexOf(`[freeze:${name}:start]`, start + 1) >= 0) {
    throw new Error(`marcador [freeze:${name}:start] duplicado`);
  }
  const from = source.indexOf('\n', start) + 1;
  const to = source.lastIndexOf('\n', end) + 1;
  const body = source.slice(from, to);
  if (body.trim().length === 0) throw new Error(`bloco ${name} vazio`);
  return body;
}

/** Quantas vezes `needle` ocorre em `haystack`, sem sobreposicao. */
function occurrences(haystack: string, needle: string): number {
  let count = 0;
  let at = haystack.indexOf(needle);
  while (at >= 0) {
    count += 1;
    at = haystack.indexOf(needle, at + needle.length);
  }
  return count;
}

/**
 * De onde `symbol` e importado neste fonte. Le TODAS as declaracoes
 * `import { ... } from '...'` (uma ou varias linhas, com `type` e `as`) e
 * devolve a lista de origens que trazem o nome — a prova exige exatamente uma,
 * e a esperada.
 */
function importSourcesOf(source: string, symbol: string): string[] {
  const sources: string[] = [];
  const declarations = source.matchAll(
    /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*'([^']+)';/g,
  );
  for (const match of declarations) {
    const names = match[1]
      .split(',')
      .map(
        (part) =>
          part
            .trim()
            .replace(/^type\s+/, '')
            .split(/\s+as\s+/)
            .pop() ?? '',
      )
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
function declaredLocally(source: string, symbol: string): boolean {
  return new RegExp(
    `^\\s*(?:export\\s+)?(?:const|let|var|function|class|enum|type|interface)\\s+${symbol}\\b(?!\\s*[,}])`,
    'm',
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
const FROZEN: ReadonlyArray<{
  file: string;
  block: string;
  sha256: string;
  what: string;
}> = [
  {
    file: 'public-order.service.ts',
    block: 'create:payment-intent',
    // 108 linhas
    sha256: 'a800926f010b1f5de258fe39e404cf7355dd139180f8c9b34187bfb1bd0b470e',
    what: 'create(): resolvePaymentIntent + cartao x forma + parcelas + exigencia de pre-pagamento',
  },
  {
    file: 'public-order.service.ts',
    block: 'create:payment-retention',
    // 9 linhas
    sha256: '59757c66fd50a1657ad414c915fccde2b2736e607fd8fc4910ded40cbf8e5962',
    what: 'create(): `retidoAtePagar = pagaAntes` (o pedido pago online nao chega a loja antes de pagar) + validacao do troco contra o teto por hora',
  },
  {
    file: 'public-order.service.ts',
    block: 'create:payment-columns',
    // 5 linhas
    sha256: 'eb8b90d08138dbdc392d0ac071dc35d8f50fce40f46f40263469fa7695d39df2',
    what: 'create(): as colunas paymentIntent/cashTenderedCents/cashChangeCents/paymentIntentNote gravadas no ticket',
  },
  {
    file: 'public-order.service.ts',
    block: 'create:payment-reserve',
    // 33 linhas
    sha256: '1b79ef0f1e7b94ef8bd4b198f140e9bf27868956a24be2f24e621c88bfbf9782',
    what: 'create(): fase 1 do cartao e do Pix — a reserva na mesma transacao do ticket',
  },
  {
    file: 'public-order.service.ts',
    block: 'reservarPrePagamento',
    // 19 linhas
    sha256: '5b9bc5f51891cd2087cb3bf07a9d3b272123fbeb5840d239a5193bf8726112e4',
    what: 'reservarPrePagamento()',
  },
  {
    file: 'public-order.service.ts',
    block: 'emitirPixSeNecessario',
    // 64 linhas
    /*
     * REPINADO EM 01/11/2026: `c34c325b…` → `7ec7f6c2…`. O DIFF INTEIRO: o log
     * `public_order_prepayment_failed` ganhou `reason` (codigo do erro, status
     * HTTP e codigos do provedor), porque o Pix do PagBank falhou em producao
     * e o motivo so existia como fingerprint. Nenhuma decisao mudou. Pedido do
     * dono no chat de 01/11 ("precisa funcionar producao!! veja se esta tudo
     * certo e faca funcionar da melhor forma").
     */
    sha256: '7ec7f6c2086e961d6e1e809896abaef6fe47e5d0ed3f254a3b8489dca59e53f0',
    what: 'emitirPixSeNecessario() — fase 2 do Pix, depois do commit',
  },
  {
    file: 'public-order.service.ts',
    block: 'cobrarCartaoSeNecessario',
    // 240 linhas
    /*
     * REPINADO NA ONDA R4 (03/10/2026): `fa68b1c3…` → `c51a7101…`. O DIFF
     * INTEIRO do bloco: o corpo do 402 `PUBLIC_ORDER_CARD_DECLINED` ganhou UMA
     * linha, `cardRefusalReason: resultado.cardRefusalReason` (o motivo
     * fechado que `chargeReservedCard` passou a devolver no `declined`), e o
     * comentario logo acima ganhou duas linhas dizendo por que. Nada mais: os
     * quatro desfechos, a ordem, o aceite automatico, o desafio, o token, a
     * chave e a recusa do ticket sao byte-identicos. O MOTIVO: a loja so tinha
     * a frase para decidir a saida, e na recusa por VALOR "Usar outro cartao"
     * nao resolve (revisao de UX da R3, m7, adiada para a R4 por morar neste
     * bloco). Campo aditivo: a loja antiga le `code`/`message` e o ignora.
     * Mesma regra escrita do dono ("Pix e cartao precisam continuar
     * funcionando; repinar so com o diff revisado e o motivo ao lado do
     * pino"). Prova: `cartao-online-no-link.spec.ts` (o corpo inteiro do 402,
     * do emissor e da criacao). NAO dispensa a revisao de pagamento.
     *
     * REPINADO EM 31/10/2026 (PagBank Connect como segunda conta): o cartao
     * do PagBank chega como `encrypted` + `holderName` e atravessa pelo MESMO
     * campo opaco da porta; o nome impresso so viaja quando o blob e do
     * PagBank. Aprovacao do dono no chat de 31/10: "fazer integracao com
     * pagamento no link publico via pag seguro ... direto na conta do
     * cliente" e "tem que ser junto com o mercado pago, como se fosse mais
     * opcoes", seguido de "Sim, pode comecar". Prova: `pagbank-connect.spec.ts`
     * e `cartao-online-no-link.spec.ts` (o Mercado Pago segue sem o nome).
     */
    sha256: '93aa2ef96762f406c428a9a5b59445cd22f2c1c46f880b0fd3c3ddfa83e6e14b',
    what: 'cobrarCartaoSeNecessario() — fase 2 do cartao, depois do commit',
  },
  {
    file: 'public-store.controller.ts',
    block: 'store:onlinePayment',
    // 64 linhas
    sha256: '5976ad7c109c8c0d36f1cd014f22d3bffe700ce2487b1f93394bfe2ba175b126',
    what: 'store(): o objeto `onlinePayment` publicado para a loja',
  },
  {
    file: 'public-store.controller.ts',
    block: 'store:onDeliveryPayment',
    // 26 linhas
    sha256: 'edc5d624cbeb57c8e2a70c13e43ee1f058aaefca8af49c611c75cf07502cf7c1',
    what: 'store(): o objeto `onDeliveryPayment` publicado para a loja',
  },
  {
    file: 'dto/create-public-order.dto.ts',
    block: 'dto:card',
    // 144 linhas
    // 31/10/2026: `encrypted`/`holderName` do PagBank (aprovacao no pino acima).
    sha256: '20195725c4822a4e478d53cc203db3ed89e8423ac1e341e741c9a427ea79224a',
    what: 'PublicOrderCardDto — a lista de campos e a fronteira do escopo PCI',
  },
  {
    file: 'dto/create-public-order.dto.ts',
    block: 'dto:card-field',
    // 11 linhas
    sha256: 'c71c559efa19e9b84ca0c03a99741585a7efbb1bd06a6620600eaba313858c4c',
    what: 'CreatePublicOrderDto.card — o unico lugar por onde o cartao entra',
  },
  /*
   * A AUTORIZACAO DO CARTAO SALVO (revisao de pagamento da onda R0, achado F3,
   * 02/10/2026). Ela ficava FORA de todo bloco: `preflightSavedCard` e
   * `authorizeSavedCard` estao logo depois do fim de `cobrarCartaoSeNecessario`,
   * e a carteira (`StoreCustomerWalletService`) nem era lida por este spec — foi
   * por esse vao que o #405 mudou a cobranca com cartao salvo sem disparar
   * hash nenhum. Com a carteira LIGADA (decisao D1) e sem GitHub Actions, este
   * congelamento e a unica barreira. Gravados em 02/10/2026 com os marcadores
   * desta onda (so comentarios de linha), cada corpo byte-identico ao HEAD
   * `6a7196bd` — o estado revisado em `r0-review-payment.md` §2.2/F2.
   */
  {
    file: 'public-order.service.ts',
    block: 'savedCard:authorization',
    // 59 linhas
    sha256: 'ffac5b9f72ef1aeb338cde38314d55253e48b181a67dee64986fc2f838dfb077',
    what: 'authorizeSavedCard() + preflightSavedCard() — quem pode cobrar com cartao salvo, e quando',
  },
  {
    file: 'customer/store-customer-wallet.service.ts',
    block: 'wallet:gate',
    // 59 linhas
    sha256: 'a77884188d89c0a637088e9f65045c6e39846ade35529bd0b33dfca1696fa244',
    what: 'StoreCustomerWalletService.enabled()/context()/profile() — env + interruptor da filial + e-mail verificado + perfil do PSP',
  },
  {
    file: 'customer/store-customer-wallet.service.ts',
    block: 'wallet:authorizePayment',
    // 32 linhas
    sha256: '3a28cfdd300add13fe1a88264a1b6f7b11132a39e03a5082446ff4e20873f8d7',
    what: 'StoreCustomerWalletService.authorizePayment() — as tres provas (cliente, cartao, token) antes da cobranca com cartao salvo',
  },
];

/**
 * ARQUIVOS CONGELADOS INTEIROS (plano §4.1). Caminhos relativos a este
 * diretorio (`public-store/`).
 */
const FROZEN_FILES: ReadonlyArray<{
  file: string;
  sha256: string;
  what: string;
}> = [
  {
    file: 'payment-intent.ts',
    // 266 linhas
    sha256: '325e517dc707c6bf12e4226e885c21c4e2bd31ee887aa0246be3af5869f6a91c',
    what: 'resolvePaymentIntent() + publicCashChangeLimit() — a intencao e o troco calculados no servidor',
  },
  {
    file: 'store-account-gate.ts',
    // 265 linhas
    sha256: 'f17b62b09ef2516b44350934216707ea5d9a3f5ea678f6afd5f2b14e6d3fedd4',
    what: 'o gate da conta que recebe: quem pode publicar Pix/cartao online',
  },
  {
    file: 'online-card-policy.ts',
    // 201 linhas
    // 31/10/2026: lista fechada mercadopago|pagbank (aprovacao no pino de
    // cobrarCartaoSeNecessario).
    sha256: 'be3761b5c7e5452d80c53cfb629c75b034f7aba840989f41fa240fccb99c8792',
    what: 'a politica do cartao online publicada para a loja',
  },
  {
    file: 'online-pix-policy.ts',
    // 89 linhas
    sha256: 'a3974718da80b8758094a433c2fc9f4ba489574c8d65f0b6322ecf0bd9962e1d',
    what: 'a politica do Pix online publicada para a loja',
  },
  {
    file: 'public-order-expiry.service.ts',
    // 614 linhas
    sha256: '9db7ddbe685c7ecc0b24dc42ab9006203eb62079850077dce2613cdd0de26f72',
    what: 'expiracao, liberacao do ticket pago retido e conciliacao das cobrancas presas',
  },
];

/**
 * O MANIFESTO DE `services/api/src/payments/**`: todo `*.ts` que nao e
 * `.spec.ts`/`.test.ts`/`.d.ts`, em ordem lexicografica do caminho relativo
 * (com `/`), uma linha `caminho<TAB>sha256(conteudo LF)` por arquivo, com `\n`
 * final. O hash e do manifesto inteiro — um arquivo alterado, a mais, a menos
 * ou renomeado muda o hash. Os specs ficam de fora de proposito: um teste que
 * ganha um caso nao e o trilho mudando.
 */
const PAYMENTS_DIR = join(__dirname, '..', 'payments');
/*
 * REPINADO EM 02/10/2026: 46 → 47 arquivos. O #405 (`69fca707`, "conta
 * persistente por telefone") mudou `payments/**` e foi mesclado SEM repinar —
 * a main ficou vermelha aqui (achado X6 da analise de 01/10). Aprovacao do
 * dono na mesma conversa de 02/10: "te dou autorizacao para fazer tudo isso",
 * sobre a regra escrita "Pix e cartao precisam continuar funcionando; repinar
 * so depois de revisar o diff exato e escrever o motivo ao lado do pino".
 *
 * O DIFF REVISADO (`git diff fad1d80f 6a7196bd -- services/api/src/payments`,
 * fora specs, exatamente dois arquivos):
 *
 *   1. `payment-profile-recovery.ts` (NOVO, 29 linhas): funcao pura que deriva
 *      o `SecretScope` do cofre onde mora a prova de recuperacao do perfil da
 *      CARTEIRA (sha256 de perfil+merchant+ambiente). Usada so por
 *      `store-customer-wallet.service.ts` (salvar/gerir cartao) e
 *      `secret-rewrap.service.ts` (rotacao de chave). Nao fala com rede nem
 *      com cobranca.
 *   2. `mercadopago-wallet.client.ts`: `createCustomer` passou a delegar a
 *      recuperacao do create incerto a `recoverCustomer`, que ficou MAIS
 *      estrito (dois clientes nossos ou resposta paginada truncada → recusa, em
 *      vez de adotar o primeiro); e ganhou `assertProfile` (gestao/eliminacao
 *      sem e-mail). Os dois so rodam no cofre da carteira.
 *
 * O QUE NAO MUDOU, conferido: `payment-charges.service.ts`,
 * `mercadopago-card.client.ts`, `mercadopago.client.ts` (Pix) e todo o resto
 * do manifesto tem o MESMO sha256 do pino anterior. A cobranca com cartao
 * salvo (`authorizePayment` → `assertCustomer`/`cards`/`assertToken`) nao
 * chama nenhuma das funcoes alteradas; payload, valor e chave de idempotencia
 * do cartao novo e do Pix sao byte-identicos. Repinar NAO certifica cobranca
 * real nem muda a decisao D1 (carteira ligada, teste real com o dono).
 *
 * O QUE O MANIFESTO NAO VIU (revisao de pagamento da onda R0, achado F2): o
 * #405 TAMBEM mudou a cobranca com cartao salvo FORA de `payments/**` —
 * `StoreCustomerWalletService.enabled()` passou a exigir, alem da env, a
 * coluna nova `BranchSettings.publicCustomerSavedCardsEnabled` (padrao
 * `false`, migration `20261001005000`). Sem o interruptor "Permitir cartoes
 * salvos nesta filial" ligado no painel, `preflightSavedCard` recusa o pedido
 * com `savedCardId` ANTES de qualquer escrita (nada e cobrado). Por isso o
 * teste real D1 comeca ligando esse interruptor; e por isso a autorizacao do
 * cartao salvo ganhou o proprio congelamento logo abaixo (F3).
 *
 * REPINADO EM 03/10/2026 (onda R3, P0 "recusa definitiva do Mercado Pago vira
 * desfecho desconhecido"): 47 → 47 arquivos, um so alterado. O MOTIVO, medido
 * no teste real do dono em 02/10 17:49 UTC: cartao de R$ 0,10, o provedor
 * respondeu 400 com a causa `4037` e o `catch` da criacao gravou `unknown` —
 * cobranca PENDING sem saida, ticket em "verificando pagamento", cliente
 * cancelando a mao. A decisao e a ordem de corrigir estao no adendo do
 * orquestrador de `auditoria/loja-app-v5/correcoes-20261002/r3-plan.md`
 * ("P0 novo"), que manda corrigir com re-pino e o motivo ao lado, sob a regra
 * escrita do dono de 30/09 citada acima ("ele precisa continuar
 * funcionando"). Este repino NAO dispensa a revisao de pagamento antes do
 * merge.
 *
 * O DIFF REVISADO (`git diff 8a4c7355 -- services/api/src/payments`, fora
 * specs, exatamente um arquivo): `payment-charges.service.ts` ganhou
 * `recusaComprovadaNaCriacao` (tabela FECHADA de causas de validacao do
 * `POST /v1/payments`, com frase pt-BR por familia e generica de reserva) e
 * `recordCardCreationRefusal`; o `catch` de `chargeReservedCard` so a chama
 * DEPOIS dos dois caminhos tipados que ja existiam (2034/2131). O FAILED exige
 * dois fatos — 4xx nao retentavel do codigo da criacao com TODAS as causas na
 * tabela (ENDURECIDO NO 3o REPINO, abaixo: so HTTP 400, nunca 404/408/409), e
 * a busca pela referencia (`findChargeByReference`) devolvendo nenhum
 * pagamento — e a escrita e CAS sobre CARD/PENDING/sem id/sem `paidAt`.
 * Timeout, 5xx, 429, corpo ilegivel, causa ausente, desconhecida ou mista
 * continuam `unknown`, como antes (e a causa ILEGIVEL ou alem da 8a so
 * passou a chegar ao classificador no repino da R4, abaixo). O desfecho novo
 * e o `declined` que ja
 * existia, entao o bloco congelado `cobrarCartaoSeNecessario` trata a recusa
 * pelo caminho do emissor sem mudar um byte (402 `PUBLIC_ORDER_CARD_DECLINED`
 * e `recusarPorCartaoNaoAutorizado`). Payload, valor e chave de idempotencia
 * (`charge.id`) do cartao novo, do cartao salvo e do Pix sao byte-identicos.
 * Provas: `card-creation-refusal.spec.ts` e o caso novo de
 * `cartao-online-no-link.spec.ts`.
 *
 * REPINADO DE NOVO NA INTEGRACAO DA R3 (03/10/2026), ainda o mesmo P0 e o
 * mesmo arquivo: `08d9ab49…` → `bc11e70f…`. So as SETE FRASES de
 * `MENSAGEM_DE_RECUSA_NA_CRIACAO` (e o comentario delas) mudaram, encurtadas
 * para no maximo 50 caracteres pela regra do dono do mesmo dia ("mensagem com
 * no maximo 2 linhas"): na loja, titulo + frase passavam de 3 linhas a 360 px.
 * A saida (Pix, outro cartao) ja e dada pelos botoes do bloco da recusa. A
 * tabela de causas, as familias, o marcador, o CAS e a busca pela referencia
 * sao byte-identicos ao pino anterior. Prova: `card-creation-refusal.spec.ts`
 * (frase por familia e o teto de 50) e o percurso `card-online-refused` do
 * gate de navegador, que confere a frase inteira e mede as duas linhas.
 *
 * REPINADO NO CORRETOR DA R3 (03/10/2026): `bc11e70f…` → `fd4c53cf…`, 47
 * arquivos, DOIS alterados — o TERCEIRO repino da onda R3 (`95eee35b…` →
 * `08d9ab49…` no P0, → `bc11e70f…` na integracao, → `fd4c53cf…` aqui; o
 * "repinado uma vez" do relatorio do corretor contava so esta etapa) —, pelas
 * revisoes de pagamento (m1, m2) e de UX (B1)
 * da propria R3 — ainda o mesmo P0, sob a mesma regra escrita do dono ("Pix e
 * cartao precisam continuar funcionando; repinar so com o diff revisado e o
 * motivo ao lado do pino"). O DIFF, contra `bc11e70f…`:
 *
 *   1. `payment-charges.service.ts`, `recusaComprovadaNaCriacao`: (m1) sairam
 *      da tabela fechada as causas de token invalido/vencido/JA USADO (`2006`,
 *      `2062`, `3003`, `3006`, `3008`) — numa fase 2 duplicada e simultanea,
 *      "ja usado" pode ser o pagamento da outra chamada, e a busca pela
 *      referencia ainda nao o acharia; voltam a `unknown`, como antes do P0.
 *      Fica so `4000` (token ausente, deterministico). (m2) a prova passou a
 *      exigir `httpStatus === 400`: 404, 408 (timeout) e 409 (conflito de
 *      idempotencia) chegavam nao retentaveis e viravam FAILED. E a reserva
 *      `CARD_DECLINED_FALLBACK_MESSAGE` ficou curta e acentuada (B1).
 *   2. `mercadopago-card.client.ts`: `recusa()` anexa `httpStatus` ao erro
 *      (campo opcional novo de `IntegrationAdapterError`, fora de
 *      `payments/**`), e `CARD_DECLINE_MESSAGES` (a recusa do EMISSOR) caiu
 *      para "Nada foi cobrado: …" com no maximo 46 caracteres (B1): as frases
 *      de 90 a 160 caracteres davam 3 a 4 linhas a 360 px no bloco da loja.
 *
 * O QUE NAO MUDOU, conferido: payload, valor, chave de idempotencia
 * (`charge.id`), o CAS, a busca pela referencia, o marcador, as outras causas
 * da tabela, `mercadopago.client.ts` (Pix) e todo o resto do manifesto. As
 * mudancas so podem DEIXAR de gravar FAILED (m1, m2) ou trocar texto (B1) —
 * nenhuma cria cobranca. Provas: `card-creation-refusal.spec.ts` (3003, 408,
 * 409 e 404 em `unknown`), `card-creation-refusal.adapter.spec.ts` (o
 * adaptador real ate o classificador), `cartao-online.adapter-proof.spec.ts`
 * (toda recusa do emissor com "Nada foi cobrado" e no maximo 46 caracteres) e
 * os percursos `card-online-refused`/`card-online-declined` do gate de
 * navegador, com o dublê exigindo o 400. Este repino NAO dispensa a revisao
 * de pagamento antes do merge.
 *
 * REPINADO NA ONDA R4 (03/10/2026): `fd4c53cf…` → `900ef9cf…`, 47 → 47
 * arquivos, DOIS alterados, sob a mesma regra escrita do dono ("Pix e cartao
 * precisam continuar funcionando; repinar so com o diff revisado e o motivo
 * ao lado do pino"). O DIFF, contra `fd4c53cf…` (gravado no momento do
 * repino, como pediu a nota N3 da revisao de pagamento da R3):
 *
 *   1. `payment-charges.service.ts`: o `declined` de `chargeReservedCard`
 *      ganhou `cardRefusalReason` (enum FECHADO `CardRefusalReason`: as sete
 *      familias da tabela da criacao e `ISSUER_DECLINED` para o emissor, sem
 *      abrir o balde), preenchido nos TRES lugares que ja devolviam
 *      `declined` — recusa do emissor, recusa comprovada na criacao, e o
 *      reenvio sobre linha FAILED (lido do marcador por `cardRefusalReasonOf`,
 *      o leitor que mora ao lado de quem grava o marcador). E so dado a mais
 *      no retorno: nenhuma escrita, nenhuma condicao, nenhuma chamada mudou.
 *   2. `payment-account-mismatch.ts`, `mercadoPagoErrorCauses` (nota N1 da
 *      mesma revisao): item ilegivel de `cause[]` deixou de SUMIR e vira
 *      `malformed`; a 9a causa em diante acrescenta `truncated`. Nenhuma das
 *      duas marcas esta na tabela fechada, entao "qualquer causa desconhecida
 *      ou ilegivel => unknown" passou a ser literalmente verdade — antes, um
 *      400 com `[{code: 4037}, {description: "x"}]` era classificado pela parte
 *      legivel. So pode DEIXAR de gravar FAILED. No Pix o campo
 *      (`providerCauses`, gravado em `mercadopago.client.ts`) nao tem leitor:
 *      os unicos leitores sao o classificador do cartao e o log do desfecho
 *      desconhecido do cartao (revisao de pagamento da R4, P6). As marcas sao
 *      texto nosso.
 *
 * O QUE NAO MUDOU, conferido: payload, valor, chave de idempotencia
 * (`charge.id`), a tabela de causas, o 400 exigido, o CAS, a busca pela
 * referencia, o marcador gravado, as frases, `mercadopago-card.client.ts`,
 * `mercadopago.client.ts` (Pix) e os outros 45 arquivos. O bloco congelado
 * `cobrarCartaoSeNecessario` foi repinado junto, com o motivo ao lado do pino
 * dele (uma linha no corpo do 402). Provas: `card-creation-refusal.spec.ts`
 * (o motivo por familia, no reenvio e o leitor do marcador),
 * `card-creation-refusal.adapter.spec.ts` (causa ilegivel e 9a causa pelo
 * adaptador real, em `unknown`), `payment-account-mismatch.spec.ts` e
 * `card-charge-lifecycle.spec.ts` (`ISSUER_DECLINED`). Este repino NAO
 * dispensa a revisao de pagamento antes do merge.
 *
 * REPINADO EM 10/10/2026 (PR #422, itens 2 e 9 do GO): `900ef9cf…` →
 * `41888b42…`, 47 → 50 arquivos. Aprovacao do dono nesta conversa, por
 * escrito, sobre a lista exata abaixo: "Aprovo" a pergunta "Aprova regravar a
 * trava citando esta aprovacao?", que descrevia (1) estorno nunca sai em
 * dobro, (2) disposicao dos estornos travados so com GET no PSP e verificacao
 * so leitura do Pix real, (3) conciliacao D+1 corrigida, e dizia que NAO
 * mudam a criacao do Pix, a cobranca do cartao, a reserva da cobranca nem
 * `payment-charges.service.ts`. O pedido original do dono: "quero essa
 * verificacao para ter certeza e uma blindagem disso, para nunca ocorrer erro
 * com isso".
 *
 * O DIFF, contra `900ef9cf…` (`git diff 17796c58 -- services/api/src/payments`,
 * fora specs):
 *
 *   1. `refund-intent.service.ts`: antes de QUALQUER chamada de devolucao ao
 *      PSP (primeira, retry, redrive) o worker confere o pagamento no PSP e o
 *      caixa; devolucao ja feita (inteira, parcial ou em andamento) ou ja
 *      lancada no caixa nunca gera segunda devolucao; recuperacao de queda
 *      entre a compensacao e o commit reconhece a propria reversao pela chave;
 *      e os encerramentos auditados dos estornos mortos (prova do PSP, ou
 *      declaracao do titular quando a conta que recebeu nao pode ser lida).
 *   2. `mercadopago.client.ts` e `pix-online-provider.port.ts`: SO LEITURA a
 *      mais — `providerRefundCount` na consulta do pagamento e
 *      `listChargesByReference` (GET `/v1/payments/search`). Criacao do Pix e
 *      pedido de devolucao intocados.
 *   3. Novos: `refund-dead-letter-disposition.ts` e `.cli.ts` (so GET no PSP;
 *      grava so com `--apply` e confirmacao do banco) e
 *      `refund-payment-verification.ts` (zero escrita no PSP e no banco).
 *   4. `settlement/*`: liberacao esperada por `money_release_date`, datas sem
 *      offset no fuso do relatorio, valor ilegivel recusa o arquivo, liquido
 *      comparado, chargeback/saque no saldo do dia, recasamento idempotente e
 *      conta Mercado Pago compartilhada entre filiais do mesmo tenant. A
 *      conciliacao so le o razao; nao cobra nem devolve.
 *
 * O QUE NAO MUDOU, conferido: `payment-charges.service.ts`,
 * `mercadopago-card.client.ts`, a criacao e o payload do Pix e do cartao, o
 * valor, a chave de idempotencia da cobranca e da devolucao
 * (`refund-intent:{id}`), o CAS, a reserva na transacao do ticket e os blocos
 * congelados deste spec (nenhum outro pino mudou). Provas:
 * `estorno-sem-segunda-devolucao.spec.ts` (20 de 52 casos reprovam com so as
 * correcoes do worker desfeitas), `estorno-morto-sem-leitura-do-psp.spec.ts`,
 * `refund-dead-letter-disposition.integration.spec.ts`,
 * `pix-charge-lifecycle.integration.spec.ts`, os specs de `settlement/` (21 de
 * 88 reprovam no codigo antigo) e `payment-settlement-import.integration.spec.ts`.
 * Este repino NAO dispensa a revisao de pagamento antes do merge.
 *
 * REPINADO EM 31/10/2026 (PagBank Connect, segunda conta ao lado do Mercado
 * Pago): `fdfecec9…` → `f7b9431e…`, 72 → 78 arquivos. Aprovacao do dono no chat
 * de 31/10 ("integracao com pagamento no link publico via pag seguro ... direto
 * na conta do cliente", "junto com o mercado pago, como se fosse mais opcoes",
 * "Sim, pode comecar"). O DIFF:
 *
 *   1. Novos: `pagbank-account.client.ts` (o cliente da Orders API com o token
 *      DA CONTA DO RESTAURANTE), `pagbank-connect.service.ts`/`.controller.ts`
 *      (vinculo OAuth, dados do titular, escolha por metodo),
 *      `pagbank-webhook.controller.ts` (aviso sem autoridade, reconsulta com o
 *      token da conta), `online-payment-router.ts` (so a EMISSAO le a escolha)
 *      e `dto/pagbank-account.dto.ts`.
 *   2. `payment-charges.service.ts`: emissao pelo roteador; cobranca `pagbank`
 *      consultada so com a conta que recebeu (`accountRef` igual); 400 de
 *      validacao do PagBank vira recusa comprovada (nada criado).
 *   3. `refund-intent.service.ts`: estorno `pagbank` pelo cliente da conta que
 *      recebeu, com a mesma prova por centavo do trilho antigo.
 *   4. `pagseguro.client.ts`: quatro leituras de configuracao viram
 *      `protected` (sobrescritas pela conta) e o 400 leva `httpStatus`.
 *   5. `card-online-provider.port.ts`: `holderName` opcional (so PagBank).
 *   6. `payments.module.ts`: registro dos novos.
 *
 * O QUE NAO MUDOU: o caminho do Mercado Pago (registries, clientes, consulta,
 * estorno, maquininha), a chave de idempotencia (`charge.id`), o CAS e a
 * reserva na transacao do ticket. A filial nasce no Mercado Pago
 * (`publicOrderPixProvider`/`publicOrderCardProvider` = `mercadopago`).
 *
 * REPINADO EM 01/11/2026: `f7b9431e…` → `676cd0f9…`, 78 arquivos. Pedido do
 * dono no chat de 01/11 ("conectei a pagseguro mas nao aparece as opcoes de
 * pagamento online", "precisa funcionar producao!!"). O DIFF:
 *
 *   1. `online-payment-router.ts`: `efetivo()` — cobra a conta escolhida se ela
 *      esta pronta; senao a OUTRA, se essa esta. Emissao e tela passam por ele.
 *   2. `pagbank-connect.controller.ts`: a rota de escolha devolve tambem quem
 *      cobra de fato (`effective`).
 *   3. `pagseguro.client.ts`: falha de criacao (Pix e cartao) leva
 *      `providerCauses` — status HTTP, codigos e nome do campo, sem texto livre.
 *   4. `payment-charges.service.ts`: o rotulo do log das causas vira
 *      `provider-causes` (servia so ao Mercado Pago).
 *
 * REPINADO EM 02/11/2026: `676cd0f9…` → `003efdc3…`, 78 arquivos. Pedido do
 * dono no chat ("precisa funcionar producao!!"; chamado PagBank 1473478098, que
 * cobrou `type` em `payment_method`). Medido no sandbox do PagBank em 02/11. O DIFF:
 *
 *   1. `pagbank-account.client.ts`: o Pix da conta do restaurante sai como
 *      cobranca `type: PIX`; o cartao leva `items` (sem eles, 400 no sandbox).
 *   2. `pagseguro.client.ts`: `pixOrderPayment` sobrescrevivel (a conta global
 *      segue em `qr_codes`), leitura do QR em `charges[]`, `items` no corpo e
 *      nome do item na parede de PCI; falha de estorno leva `providerCauses`.
 *   3. `pagbank-account.client.ts`: comprador nunca com o e-mail do vendedor
 *      (40002 no sandbox); sem e-mail do cliente vai o de preenchimento.
 */
const PAYMENTS_MANIFEST = {
  // Escopo revisto em 01/11/2026; autorizacao e provas no cabecalho e registro.
  files: 78,
  sha256: '003efdc372e9f90d44950e180bdb65b6b551761ca2593eebd5f194441b74e952',
};

function paymentsManifest(): { rows: string[]; text: string } {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (
        entry.endsWith('.ts') &&
        !/\.(spec|test)\.ts$/.test(entry) &&
        !entry.endsWith('.d.ts')
      ) {
        files.push(full);
      }
    }
  };
  walk(PAYMENTS_DIR);
  const rows = files
    .map((full) => relative(PAYMENTS_DIR, full).replace(/\\/g, '/'))
    .sort()
    .map(
      (rel) =>
        `${rel}\t${sha256(lf(readFileSync(join(PAYMENTS_DIR, rel), 'utf8')))}`,
    );
  return { rows, text: `${rows.join('\n')}\n` };
}

/**
 * A ORIGEM DE CADA SIMBOLO CONGELADO, por arquivo. Os blocos hasheados chamam
 * estes nomes; se o import apontasse para outro modulo, o hash do bloco nao
 * mudaria e o comportamento sim. Cada nome precisa ser importado de EXATAMENTE
 * um lugar, o esperado, e nao pode ser redeclarado no arquivo.
 */
const FROZEN_IMPORTS: ReadonlyArray<{
  file: string;
  bindings: ReadonlyArray<[symbol: string, from: string]>;
}> = [
  {
    file: 'public-order.service.ts',
    bindings: [
      ['resolvePaymentIntent', './payment-intent'],
      ['publicCashChangeLimit', './payment-intent'],
      ['PaymentChargesService', '../payments/payment-charges.service'],
      ['RefundIntentService', '../payments/refund-intent.service'],
      ['hasPaymentAccountMismatch', '../payments/payment-account-mismatch'],
      ['PaymentAccountMismatchError', '../payments/payment-account-mismatch'],
      ['hasPaymentMethodUnresolved', '../payments/payment-method-unresolved'],
      ['PaymentMethodUnresolvedError', '../payments/payment-method-unresolved'],
      // F3 (02/10/2026): o bloco `savedCard:authorization`.
      ['invalidSavedCard', '../payments/mercadopago-wallet.client'],
      [
        'StoreCustomerWalletService',
        './customer/store-customer-wallet.service',
      ],
    ],
  },
  {
    file: 'public-store.controller.ts',
    bindings: [
      ['publicCashChangeLimit', './payment-intent'],
      ['podeOferecerCartao', './online-card-policy'],
      ['resolveOnlineCardPolicy', './online-card-policy'],
      ['podeOferecerPix', './online-pix-policy'],
      ['resolveOnlinePixMode', './online-pix-policy'],
      [
        'CARD_ONLINE_PROVIDER_REGISTRY',
        '../payments/card-online-provider.port',
      ],
      ['PIX_ONLINE_PROVIDER_REGISTRY', '../payments/pix-online-provider.port'],
      ['OPEN_STORE_ACCOUNT_GATE', './store-account-gate'],
      ['StoreAccountGate', './store-account-gate'],
    ],
  },
  // F3 (02/10/2026): os nomes que os blocos do cartao salvo chamam.
  {
    file: 'customer/store-customer-wallet.service.ts',
    bindings: [
      ['invalidSavedCard', '../../payments/mercadopago-wallet.client'],
      ['walletUnavailable', '../../payments/mercadopago-wallet.client'],
      ['MercadoPagoCardRegistry', '../../payments/mercadopago-card.registry'],
    ],
  },
];

/**
 * SENTINELAS LITERAIS de `create()` que ficam FORA dos blocos (a onda 1b edita
 * o texto ao redor delas) e que precisam continuar existindo exatamente uma
 * vez. Sao as tres consequencias de `retidoAtePagar` no vao entre os blocos:
 * o gate do aceite automatico, a coluna que segura o ticket fora da fila e o
 * aviso que so sai quando a loja recebeu.
 */
const CREATE_SENTINELS: ReadonlyArray<string> = [
  'if (!scheduledFor && !querCartao && !retidoAtePagar) {',
  'releasedToStoreAt: retidoAtePagar ? null : agora,',
  'if (!retidoAtePagar) scheduleAfterCommit(notifyCreated);',
];

const MARKED_FILES = [
  'public-order.service.ts',
  'public-store.controller.ts',
  'dto/create-public-order.dto.ts',
  'customer/store-customer-wallet.service.ts',
];

const APPROVAL_HINT =
  'O trilho de pagamento esta congelado por decisao do dono (plano §4.1/§4.4): ' +
  'desfaça a mudanca ou traga a aprovacao escrita e cite-a no cabecalho deste ' +
  'spec ao regravar a constante.';

describe('trilho de pagamento congelado (plano Loja App v5 §4.1/§4.4)', () => {
  it.each(
    FROZEN.map((entry) => [`${entry.file} [${entry.block}]`, entry] as const),
  )('%s tem exatamente o hash aprovado pelo dono', (_label, entry) => {
    const actual = sha256(frozenBlock(read(entry.file), entry.block));
    if (actual !== entry.sha256) {
      throw new Error(
        `${entry.file} [freeze:${entry.block}] mudou (sha256 ${actual}).\n` +
          `Bloco: ${entry.what}.\n${APPROVAL_HINT}`,
      );
    }
    expect(actual).toBe(entry.sha256);
  });

  it.each(FROZEN_FILES.map((entry) => [entry.file, entry] as const))(
    '%s (arquivo inteiro) tem exatamente o hash aprovado pelo dono',
    (_label, entry) => {
      const actual = sha256(read(entry.file));
      if (actual !== entry.sha256) {
        throw new Error(
          `${entry.file} mudou (sha256 ${actual}).\nArquivo: ${entry.what}.\n${APPROVAL_HINT}`,
        );
      }
      expect(actual).toBe(entry.sha256);
    },
  );

  it('services/api/src/payments/** e byte-identico ao manifesto aprovado', () => {
    const { rows, text } = paymentsManifest();
    const actual = sha256(text);
    if (
      rows.length !== PAYMENTS_MANIFEST.files ||
      actual !== PAYMENTS_MANIFEST.sha256
    ) {
      throw new Error(
        `services/api/src/payments/** mudou: ${rows.length} arquivo(s) (esperava ` +
          `${PAYMENTS_MANIFEST.files}), sha256 do manifesto ${actual}.\n` +
          `Manifesto atual (compare com \`git status -- services/api/src/payments\`):\n  ` +
          `${rows.join('\n  ')}\n${APPROVAL_HINT}`,
      );
    }
    expect(actual).toBe(PAYMENTS_MANIFEST.sha256);
  });

  it.each(FROZEN_IMPORTS.map((entry) => [entry.file, entry] as const))(
    '%s importa cada simbolo congelado da origem congelada, e so dela',
    (_label, entry) => {
      const source = read(entry.file);
      for (const [symbol, from] of entry.bindings) {
        expect({ symbol, sources: importSourcesOf(source, symbol) }).toEqual({
          symbol,
          sources: [from],
        });
        // Redeclarar o nome no arquivo faria sombra ao import sem tocar nele.
        expect({
          symbol,
          declaredLocally: declaredLocally(source, symbol),
        }).toEqual({ symbol, declaredLocally: false });
      }
    },
  );

  it('as tres consequencias de `retidoAtePagar` em create() continuam escritas uma vez cada', () => {
    const source = read('public-order.service.ts');
    for (const sentinel of CREATE_SENTINELS) {
      expect({ sentinel, occurrences: occurrences(source, sentinel) }).toEqual({
        sentinel,
        occurrences: 1,
      });
    }
    // E `retidoAtePagar` nasce SO dentro do bloco congelado — uma segunda
    // atribuicao fora dele poderia sobrescrever a regra depois do hash.
    expect(occurrences(source, 'const retidoAtePagar =')).toBe(1);
    expect(occurrences(source, 'retidoAtePagar =')).toBe(1);
  });

  it('todo bloco marcado como congelado tem constante — e vice-versa', () => {
    const marked: string[] = [];
    for (const file of MARKED_FILES) {
      const source = read(file);
      for (const match of source.matchAll(/\[freeze:([A-Za-z:-]+):start\]/g)) {
        marked.push(`${file}#${match[1]}`);
      }
      // O marcador so pode estar em comentario de linha: nunca dentro de codigo.
      for (const line of source
        .split('\n')
        .filter((l) => l.includes('[freeze:'))) {
        expect(line).toMatch(/^\s*\/\/ \[freeze:/);
      }
    }
    expect(marked.sort()).toEqual(
      FROZEN.map((entry) => `${entry.file}#${entry.block}`).sort(),
    );
    // Arquivo congelado inteiro nao carrega marcador: seria bloco redundante
    // dentro de um hash que ja cobre tudo.
    for (const { file } of FROZEN_FILES) {
      expect(read(file)).not.toContain('[freeze:');
    }
  });

  it('nenhum arquivo congelado contem \\r solto (a normalizacao so aceita \\r\\n)', () => {
    const files = [...MARKED_FILES, ...FROZEN_FILES.map((entry) => entry.file)];
    for (const file of files) {
      expect({ file, loneCr: /\r/.test(read(file)) }).toEqual({
        file,
        loneCr: false,
      });
    }
    for (const row of paymentsManifest().rows) {
      const rel = row.split('\t')[0];
      const text = lf(readFileSync(join(PAYMENTS_DIR, rel), 'utf8'));
      expect({ rel, loneCr: /\r/.test(text) }).toEqual({ rel, loneCr: false });
    }
  });

  it('a extracao nao depende do fim de linha do clone', () => {
    const sample =
      'a\n// [freeze:x:start]\nlinha 1\nlinha 2\n// [freeze:x:end]\nb\n';
    expect(frozenBlock(sample, 'x')).toBe('linha 1\nlinha 2\n');
    expect(sha256(lf(sample.replace(/\n/g, '\r\n')))).toBe(sha256(sample));
    // `\r` sozinho NAO e fim de linha: ele sobrevive a normalizacao e muda o hash.
    expect(sha256(lf('a\rb'))).not.toBe(sha256('a\nb'));
    expect(() => frozenBlock('sem marcador', 'x')).toThrow(/ausente/);
    expect(
      importSourcesOf(
        "import {\n  a,\n  type B,\n  c as d,\n} from './x';\nimport type { e } from './y';\n",
        'd',
      ),
    ).toEqual(['./x']);
    expect(
      declaredLocally(
        'const resolvePaymentIntent = 1;',
        'resolvePaymentIntent',
      ),
    ).toBe(true);
    expect(
      declaredLocally('  resolvePaymentIntent(dto);', 'resolvePaymentIntent'),
    ).toBe(false);
    // O nome dentro da lista de um import nao e declaracao local.
    expect(
      declaredLocally(
        "import {\n  type StoreAccountGate,\n} from './store-account-gate';",
        'StoreAccountGate',
      ),
    ).toBe(false);
  });
});
