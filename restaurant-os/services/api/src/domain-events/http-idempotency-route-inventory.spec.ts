import { createHash } from 'node:crypto';
import { AppModule } from '../app.module';
import {
  collectIdempotencyRoutes,
  IDEMPOTENCY_UNSAFE_METHODS,
} from './http-idempotency-route-inventory';

/**
 * Baseline de transicao para IDEM-02. `LEGACY` nao significa aprovado: torna
 * a divida exata e impede que uma nova mutacao entre silenciosamente. Cada
 * familia migrada reduz legacy e atualiza este checkpoint na mesma revisao.
 */
const EXPECTED_UNSAFE_INVENTORY = {
  // +1 em `total` e `explicitSkip`: `POST /webhooks/providers/99food`, o
  // webhook assinado da 99Food (SIGNED_CALLBACK, como os do iFood).
  // +3 em `total`, +2 em `required`: editar e cancelar o pedido ja feito
  // (`POST /orders/:id/amend` e `/void`, 06/11/2026) e a previa da edicao,
  // `READ_ONLY_POST` explicito.
  // +2 REQUIRED: `POST` e `PATCH /v1/storefront/brands`, as marcas da filial.
  // +2 REQUIRED: product-uploads e product-uploads/confirm herdam o recibo
  // HTTP de mídia; somente product.manage autoriza essas duas rotas.
  // +2 em `total` e `required`: `POST /v1/media/uploads` e
  // `POST /v1/media/uploads/confirm`, o envio de imagem da loja (logo, capa,
  // foto de produto) que substitui o endereco colado a mao.
  //
  // As duas entram como REQUIRED, e nao como skip. A primeira nao escreve no
  // banco — so assina uma URL — mas o recibo importa mesmo assim: sem ele, um
  // duplo clique mina duas credenciais de escrita e deixa um objeto orfao pago
  // no bucket. A segunda cria a linha de `MediaAsset` e e o caso classico:
  // repetir a confirmacao nao pode gravar a mesma imagem duas vezes.
  //
  // Antes disto (+1 em `total` e `required`):
  // `POST /catalog-import/connections/:publicId/import`, o espelho inverso do
  // cardapio. Entrou como REQUIRED (e nao como skip explicito, ao contrario da
  // publicacao ao lado dela) porque escreve SO no nosso banco — o recibo de
  // idempotencia HTTP e exatamente a protecao certa contra o duplo clique que
  // importaria o cardapio duas vezes. A publicacao pula o recibo porque chama
  // o provedor direto, e ali o efeito externo ja e governado pelo diario de
  // comandos.
  // +2 em `required` e -2 em `explicitSkip` (18/08/2026): as quatro rotas do
  // PagSeguro sairam de `CANONICAL_DEFAULT_OFF`, que nunca foi dispensa e sim
  // parede — com a credencial presente elas respondiam 500, e o preflight
  // reprovava o deploy INTEIRO por causa disso.
  //
  // `POST /payments/bills/:billId/pix-charges` e `POST /payments/charges/:id/refund`
  // viraram comandos com recibo. A primeira abre o kernel no controller
  // (`domain`) porque o QR so pode ser emitido no provedor DEPOIS do commit; a
  // segunda deixa o interceptor ser dono (`http`) porque o request de estorno
  // nao toca a rede — ele grava RefundIntent + outbox e o worker do PX-02 fala
  // com o PSP.
  //
  // `refresh` e `reconcile` continuam sem recibo, agora por
  // `PROVIDER_CONVERGENCE`: sao reconsulta e varredura, e um recibo devolveria
  // a resposta ANTERIOR no lugar do estado atual. O que garante exatidao nelas
  // e a chave derivada `payment-charge:{id}` do registerPayment.
  //
  // +1 em `total` e `required` (22/08/2026): `POST /channel-orders/:id/cancel`,
  // o cancelamento de pedido do iFood JA ACEITO com aviso ao parceiro. Entra
  // como REQUIRED pelo mesmo motivo da recusa (`/reject`): grava pedido,
  // comandas, corrida e a intencao no diario numa transacao so, e um duplo
  // clique nao pode enfileirar dois REQUEST_CANCELLATION (o parceiro limita a
  // 5 eventos por codigo a cada 12 h).
  //
  // +1 em `total` e `required` (22/08/2026): `POST /channel-orders/:id/reopen`,
  // o desfazer do cancelamento que o iFood recusou. REQUIRED pelo mesmo
  // motivo do `/cancel` ao lado: devolve pedido, itens, comandas e corrida ao
  // estado anterior numa transacao so, e um duplo clique nao pode reabrir
  // (nem tentar reabrir) duas vezes.
  //
  // +2 em `total` e `required` (22/08/2026):
  // `POST /channel-orders/:id/consumer-cancellation/accept` e `.../deny`, a
  // resposta da loja ao cancelamento pedido pelo CLIENTE. REQUIRED como o
  // `/ready` ao lado: enfileira um comando no diario numa transacao, e um
  // duplo clique nao pode virar duas decisoes (a segunda seria 409 no
  // parceiro e uma linha REJECTED no diario sobre um pedido ja decidido).
  // 22/08 (W2 auditoria, webhook): +1 SIGNED_CALLBACK — a URL UNICA por app
  // do iFood (`POST /webhooks/providers/ifood`), mesma autenticacao HMAC e
  // mesma dedupe por `providerEventId` da rota por publicId, que continua.
  // +2 em `total` e `explicitSkip` (25/08/2026): o trilho do Mercado Pago.
  // `POST /payments/webhooks/mercadopago` e SIGNED_CALLBACK pela mesma razao do
  // callback do PagBank ao lado — HMAC do provedor sobre o manifesto e corpo
  // sem autoridade, com a liquidacao decidida por re-consulta idempotente.
  // `POST /payments/accounts/mercadopago/link` e READ_ONLY_POST porque, apesar
  // do verbo, ele nao move dinheiro nem troca credencial: cria (ou reaproveita)
  // uma linha PENDING_AUTHORIZATION e devolve uma URL. Quem de fato vincula e o
  // callback assinado, e um duplo clique aqui produz a mesma linha e outro
  // `state` — dois states validos para a mesma conta sao inofensivos porque
  // ambos apontam para ela.
  // +1 em `total` e `required` (26/08/2026): `POST /payments/accounts/mercadopago/unlink`,
  // a outra metade da tela do vinculo. Entra como REQUIRED — e nao como skip,
  // ao contrario do `/link` logo acima — porque as duas rotas nao fazem a mesma
  // coisa apesar de parecerem simetricas: `/link` devolve uma URL e nada mais,
  // enquanto `unlink` APAGA a credencial da filial e devolve o estado
  // resultante. Sem recibo, uma retentativa da rede devolveria um retrato
  // colhido depois, potencialmente ja com o lojista tendo revinculado — o
  // operador leria "desvinculado" numa filial que voltou a cobrar.
  //
  // `execution: 'http'` porque o handler nao toca a rede: revogar aqui nao
  // pede nada ao Mercado Pago (o token do lojista so morre quando ELE revoga no
  // painel dele), entao o interceptor pode ser dono da transacao sem segurar
  // conexao de banco esperando terceiro.
  // +1 em `total` e `explicitSkip` (26/08/2026): `POST /billing/webhooks/mercadopago`,
  // o aviso de que a MENSALIDADE foi paga. SIGNED_CALLBACK pela mesma razao do
  // callback do Pix ao lado — HMAC do provedor sobre o manifesto, corpo sem
  // autoridade, e a liquidacao decidida por re-consulta idempotente pela chave
  // que emitiu a cobranca.
  //
  // Segredo PROPRIO e nao o do Pix: as duas contas do Mercado Pago sao
  // diferentes (uma recebe as vendas do restaurante, a outra a mensalidade do
  // MaWall) e cada uma assina com a sua chave.
  // +7 em `total` (26/08/2026): o trilho da MAQUININHA, o unico deste modulo em
  // que o cartao esta PRESENTE. Quatro entram como REQUIRED e tres como skip
  // explicito, e a divisao nao segue o verbo — segue quem sofre o replay.
  //
  // REQUIRED (+4):
  //  - `POST /payments/bills/:billId/terminal-charges` e o comando de dinheiro,
  //    `execution: 'domain'` pela mesma divisao do Pix: o recibo fecha sobre a
  //    intencao duravel e a ordem so sai para o aparelho DEPOIS do commit. O
  //    replay que ele impede e concreto — sem recibo, o duplo toque do garcom
  //    cria duas intencoes, a maquininha pede o cartao de novo, e o cliente
  //    encosta achando que a primeira falhou. Sao duas cobrancas reais.
  //  - `pair`, `:publicId/activate` e `DELETE :publicId` sao configuracao, e
  //    ficam com `execution: 'http'` porque nao seguram transacao esperando
  //    rede. O recibo importa por REPLAY e nao por duplo clique: trocar a
  //    maquininha ativa da filial e uma escrita que uma retentativa perdida
  //    poderia refazer por cima de uma troca que alguem ja fez nos segundos
  //    seguintes — o aparelho voltaria a ser o que estava sem bateria.
  //
  // EXPLICIT SKIP (+3): `terminal/refresh`, `terminal/cancel` e
  // `terminals/discover`, cada um justificado na entrada correspondente de
  // `APPROVED_EXPLICIT_SKIPS`.
  // +3 em `total`, os TRES REQUIRED (28/08/2026): a administracao de cupom, que
  // existia como servico desde o primeiro dia da frente D1 e nunca teve rota —
  // ate hoje um cupom so nascia por INSERT no banco. `POST /v1/storefront/
  // coupons`, `PATCH /v1/storefront/coupons/:id` e `PUT /v1/storefront/
  // coupons/:id/active`, todas com `execution: 'http'` porque nenhuma segura
  // transacao esperando rede. O recibo importa aqui por duas razoes concretas:
  // o duplo clique do dono nao pode virar duas promocoes com o mesmo codigo (a
  // segunda falha na unique, mas com teto diferente ninguem sabe qual venceu), e
  // uma retentativa perdida de rede nao pode reescrever por cima de um teto que
  // alguem ja corrigiu nos segundos seguintes. Cupom e dinheiro com efeito
  // adiado: o desconto so aparece na conta do cliente, dias depois.
  // +2 em `total` e nos DOIS REQUIRED (29/08/2026): o preco por canal, que
  // existia como TABELA desde o espelho de cardapio e nunca teve rota —
  // `ProductChannelPrice` era escrita num unico lugar do sistema inteiro
  // (`catalog-import.service.ts:643`, dentro da importacao). Quem nao importou
  // do iFood publicava no canal o preco do salao, com a comissao do
  // marketplace comendo a margem.
  //
  // `PUT /channel-prices/connections/:publicId/products/:productId` e
  // `DELETE /channel-prices/connections/:publicId/products/:productId`, as duas
  // com `execution: 'http'` porque nenhuma segura transacao esperando rede —
  // escrevem so no nosso banco, e a subida para o parceiro continua sendo a
  // publicacao (essa sim travada por `INTEGRATION_WRITES_ENABLED`).
  //
  // REQUIRED e nao skip, pelo mesmo motivo da importacao ao lado: o recibo e
  // exatamente a protecao contra o duplo clique. E preco de canal e dinheiro
  // com efeito adiado — o numero so aparece na conta do cliente do
  // marketplace, depois, e uma retentativa perdida de rede nao pode reescrever
  // por cima de um preco que alguem ja corrigiu nos segundos seguintes.
  // +1 em `total` e `required` (29/08/2026): `DELETE /customers/:id`, a
  // primeira rota de ELIMINACAO de dado pessoal deste sistema. Ate 28/08 nao
  // existia um `@Delete` de cliente no repositorio inteiro, e o direito do
  // titular (LGPD art. 18, VI) nao era lento — era inexistente.
  //
  // REQUIRED, e o recibo aqui nao e cerimonia. A eliminacao e IRREVERSIVEL e
  // termina com o recurso inexistente: sem recibo, a retentativa de uma
  // requisicao cuja resposta se perdeu na rede responderia 404 para quem so
  // viu a conexao cair — e o operador leria "cliente nao encontrado" onde o
  // certo e "ja foi eliminado, aqui esta o relatorio". Duas leituras opostas
  // do mesmo estado.
  //
  // `execution: 'http'` (herdado de `@RequireTransactionalMutations`) porque o
  // handler nao toca a rede: apaga, redige e audita no nosso banco, e nao segura
  // conexao esperando terceiro.
  // +1 em `total` e `explicitSkip` (29/08/2026):
  // `POST /edge-print/watch/heartbeat`, o batimento do navegador que consome o
  // feed de impressao automatica. READ_ONLY_POST, e a leitura e literal: a rota
  // grava UMA chave de liveness com TTL e nao toca estado de dominio nenhum.
  //
  // O recibo seria o oposto do proposito. Repetir e o que a rota EXISTE para
  // fazer — o sinal e a repeticao —, e um recibo devolveria o retrato da
  // primeira batida em todas as seguintes, justamente quando ele mudou: a tela
  // continuaria dizendo "ninguem imprimindo" com o aparelho ja batendo. O que
  // protege contra abuso aqui e o throttle da rota, nao a identidade do
  // comando.
  //
  // +3 em `total` e `required` (29/08/2026): as tres operacoes do DONO da
  // assinatura — `POST /commercial/subscription/cancellation`, o `/revoke` dela
  // e `POST /commercial/subscription/plan-change`. Elas ja existiam no servico,
  // provadas contra Postgres, e nao tinham controller nenhum: ninguem
  // conseguia chama-las.
  //
  // As duas de cancelamento entram no embrulho HTTP (`execution: 'http'`, pelo
  // `@RequireTransactionalMutations` da classe) porque nao falam com ninguem de
  // fora — marcam intencao no banco e acabam. A troca de plano entra como
  // `domain` e esta justificada em `CRITICAL_COMMAND_ROUTES`.
  // +2 em `total` e `required` (29/08/2026): as duas SAIDAS de um estorno morto
  // — `POST /payments/refund-intents/:id/redrive` e `.../close`. Ate aqui o
  // `RefundIntent` em `DEAD_LETTER` nao tinha rota nenhuma: `processDue` nao o
  // reivindica e nada no sistema limpava `deadLetteredAt`, entao o alerta
  // CRITICAL ficava aberto para sempre e so "Ignorar" tinha efeito.
  //
  // As duas entram como REQUIRED com `execution: 'http'` — nao falam com o PSP,
  // so escrevem no nosso banco (journal, outbox, alerta), entao o interceptor
  // pode ser dono da transacao sem segurar conexao esperando terceiro. O recibo
  // importa pelo motivo classico: sao rotas que a pessoa aperta com dinheiro de
  // cliente parado na tela, e uma retentativa da rede nao pode virar duas
  // decisoes opostas sobre a mesma devolucao.
  // +4 em `total` e `required` (29/08/2026): os quatro degraus da ESCADA DE
  // ENCERRAMENTO de um cliente — `POST /platform/tenants/:id/lifecycle/`
  // `suspend`, `resume`, `deactivate` e `anonymize`.
  //
  // Entram como REQUIRED, herdando o recibo do
  // `@RequireTransactionalMutations('platform')` da classe, e o recibo aqui e
  // exatamente a protecao certa. Sao rotas que uma pessoa aperta uma vez, com
  // a conta de um cliente inteiro do outro lado; uma retentativa da rede nao
  // pode descer dois degraus da escada, e no caso da anonimizacao nao pode
  // sequer TENTAR duas vezes — o segundo passe encontraria a conta ja em
  // ANONYMIZED e a escrita condicional a recusaria, mas devolvendo 409 para
  // uma operacao que na verdade deu certo. O recibo devolve a MESMA resposta.
  //
  // Nenhuma delas fala com terceiro: escrevem so no nosso banco (tenant,
  // usuarios, assinatura, tabelas de dado pessoal e AuditLog), entao o
  // interceptor pode ser dono da transacao sem segurar conexao esperando rede.
  //
  // +1 em `total` e `explicitSkip` (29/08/2026): `POST /platform/users/:id/password`
  // — o super-admin define a senha de um usuario de qualquer cliente, sem link.
  // RECONFERIDA pela frente dona da rota, que transcreve aqui o argumento:
  //
  // `AUTH_PROTOCOL` como TODA mutacao de credencial deste projeto
  // (`/auth/account-action/complete`, `/auth/login`, `/auth/mfa/*`), por duas
  // razoes que se somam. A primeira e mecanica: `execution: 'http'` abriria a
  // transacao do interceptor em volta do handler INTEIRO, e o handler paga um
  // argon2 de centenas de milissegundos — segurar uma conexao do pool durante
  // um KDF e o jeito mais barato de transformar uma rota administrativa rara
  // num incidente de banco. A segunda e semantica: repetir esta chamada com
  // OUTRA senha e o caminho legitimo de correcao de quem digitou errado, e um
  // recibo devolveria o desfecho da primeira em vez de trocar a senha.
  //
  // O que substitui o recibo e mais forte que ele: a escrita e condicional e
  // reafirma o `passwordConfiguredAt` exato que a leitura viu, entao duas
  // chamadas concorrentes nunca passam as duas — a segunda encontra estado
  // diferente e recebe `PLATFORM_PASSWORD_STATE_CHANGED`.
  //
  // +3 em `total` e `required` (30/08/2026): os direitos do titular de quem
  // TRABALHA aqui — `DELETE /users/:id/personal-data`,
  // `PATCH /users/me/personal-data` e `DELETE /couriers/:id/personal-data`.
  // Ate 29/08 as tres rotas de direito do titular deste sistema eram todas de
  // `Customer`; funcionario e entregador nao tinham nenhuma.
  //
  // As duas eliminacoes entram como REQUIRED pelo mesmo argumento da
  // `DELETE /customers/:id` logo acima, com um agravante: elas terminam com o
  // nome do titular substituido por um marcador, e a confirmacao digitada e
  // conferida CONTRA esse nome. Sem recibo, a retentativa de uma requisicao
  // cuja resposta se perdeu na rede nao encontraria mais o par da confirmacao e
  // responderia 400 — "confirmacao nao confere" para quem so viu a conexao
  // cair, sobre uma operacao que ja tinha dado certo.
  //
  // A correcao do proprio nome entra como REQUIRED e nao como skip por ser uma
  // escrita comum de dominio: um duplo toque no celular do garcom nao pode
  // virar duas gravacoes, e uma retentativa perdida nao pode reescrever por
  // cima de uma correcao que alguem ja fez nos segundos seguintes.
  //
  // `execution: 'http'` nas tres (herdado dos `@RequireTransactionalMutations`
  // das classes) porque nenhuma toca a rede: escrevem no nosso banco — ficha,
  // sessao, aparelho, segundo fator e `AuditLog` — sem segurar conexao
  // esperando terceiro.
  // +1 em total e required: PUT /floor-maps/:id/studio salva o layout 3D
  // com recibo HTTP e CAS na mesma transacao. O replay deve devolver a
  // primeira resposta, sem incrementar a versao nem sobrescrever outra edicao.
  // +9 em `required`, -9 em `explicitSkip` (10/09/2026): as nove rotas de
  // integracao que eram `CANONICAL_DEFAULT_OFF` sob INTEGRATION_WRITES_ENABLED
  // (publicar catalogo, pausar/reabrir loja, horario da loja, responder
  // disputa, conferir codigo de coleta/entrega, contratar/cancelar entregador)
  // viraram REQUIRED com `execution: 'domain'`. A parede existia para o dia em
  // que a capacidade fosse ligada — e ele chegou com a homologacao do iFood:
  // com INTEGRATION_WRITES_ENABLED=true o interceptor respondia 500 por
  // construcao (IDEMPOTENCY_DEFAULT_OFF_CAPABILITY_ENABLED) e o catalogo nunca
  // chegava ao parceiro. `domain` e nao `http` porque todas chamam o provedor
  // inline: nenhuma pode segurar a transacao do recibo esperando a rede.
  // +6 em `total`, +5 em `required` e +1 em `explicitSkip` (18/09/2026): o
  // PORTAL DO ENTREGADOR POR LINK.
  //
  // REQUIRED (+5):
  //  - `POST /delivery/couriers/:id/link` e `.../link/revoke`, no painel,
  //    herdam o recibo `http` do `@RequireTransactionalMutations('delivery')`
  //    da classe. O duplo clique do operador nao pode contar dois envios nem
  //    revogar duas vezes — e a resposta do envio carrega o link, que uma
  //    retentativa perdida de rede precisa receber IGUAL, nao um segundo.
  //  - `POST /public/v1/run/:token/stops/:deliveryId/arrived`, `.../delivered`
  //    e `POST /public/v1/run/:token/return`, no portal ANONIMO, entram como
  //    `domain` pela mesma razao do cancelamento pelo cliente no storefront:
  //    nao ha `user`, entao o controller abre o kernel com o tenant DA
  //    CORRIDA (`runCriticalPublicCommand`). O recibo guarda so `{ ok: true }`
  //    — a vista do portal carrega nome, endereco e telefone de cliente, e
  //    isso nao pode ficar no journal — e o replay RELE o estado atual, que e
  //    o que a tela quer: o carimbo e first-write-wins por construcao, e o
  //    `returnLate` anda com o relogio do servidor.
  //
  // EXPLICIT SKIP (+1): `POST /public/v1/run/:token/position`, justificado
  // na entrada de `APPROVED_EXPLICIT_SKIPS`.
  //
  // +2 em `total` e `required`, e `legacy` DE VOLTA A ZERO (19/09/2026): o
  // CODIGO DA PORTA, nas suas duas pontas.
  //
  //  - `POST /delivery/:id/code/waive`, no painel: a loja libera a entrega sem
  //    a conferencia (o cliente nao atende, perdeu o codigo). Herda o recibo
  //    `http` do `@RequireTransactionalMutations('delivery')` da classe, e o
  //    recibo e o de sempre: o duplo clique do operador nao pode gravar duas
  //    liberacoes nem dois `AuditLog` da mesma decisao.
  //
  //  - `POST /public/v1/run/:token/stops/:deliveryId/code`, no portal anonimo.
  //    ELA ENTROU COMO `legacy` E FICOU ASSIM POR TRES CHECKPOINTS: sem
  //    politica nenhuma, e como o interceptor e global, o campo do codigo
  //    respondia 500 `IDEMPOTENCY_POLICY_MISSING` para o motoboy que digitava
  //    CERTO. Este pino era o unico lugar do sistema que sabia disso, e estava
  //    vermelho dizendo a verdade — nao afrouxamos o pino, consertamos a rota.
  //    Agora e REQUIRED com `execution: 'domain'`, como as tres irmas do mesmo
  //    controlador, e com a chave SORTEADA a cada envio (uma deterministica
  //    congelaria o primeiro digito errado no recibo e prenderia a entrega).
  //    O recibo dela e o unico do portal que pode guardar uma RECUSA em vez de
  //    `{ ok: true }`: a tentativa errada ja foi cobrada no banco, e lancar de
  //    dentro da transacao do kernel desfaria essa cobranca. O codigo digitado
  //    nao entra nem no recibo nem no fingerprint.
  // Explicit versioned GPS recording consent; legacy live position remains separate.
  // +1 REQUIRED (23/09/2026): POST /integrations/ifood/connections cadastra
  // o DRAFT gerenciado e seu segredo auditado na transacao HTTP. Retry nao
  // deve criar outra conexao ou selar outra credencial; nao e skip de provider.
  // +2 em `total` e `required` (25/09/2026): o vinculo item do iFood ->
  // produto daqui no piloto de pedidos. `PUT /integrations/connections/
  // :publicId/product-links` e `POST .../product-links/:productId/unlink`
  // herdam o recibo `http` do `@RequireTransactionalMutations` da classe:
  // escrevem so no nosso banco (arquivar, criar, resolver pendencia e
  // `AuditLog` numa transacao), sem rede. Um duplo clique nao pode arquivar e
  // recriar o vinculo duas vezes nem gravar duas trilhas da mesma decisao.
  //
  // +1 em `total` e `required` (26/09/2026): `POST /delivery/runs/:runId/collect`,
  // o RECOLHIMENTO da corrida do entregador — o clique unico do caminho normal
  // que baixa N paradas, devolve o fundo de troco e registra a presenca do
  // motoboy. Herda o recibo `http` do `@RequireTransactionalMutations
  // ('delivery')` da classe, EXATAMENTE como a baixa unitaria
  // (`POST /delivery/:id/deliver`) ao lado dela: por dentro o servico abre o
  // journal de DOMINIO `delivery.run.collect` (`IdempotencyService.run`, em
  // `MONEY_COMMAND_SCOPES`), que e o que vincula os `ExternalPaymentRecord` ao
  // comando e o que reconstroi o mesmo recibo quando a resposta se perdeu; o
  // embrulho HTTP em volta so garante `Idempotency-Key` obrigatorio na
  // fronteira e a transacao ambiente. Nao e skip: e dinheiro de rua entrando
  // no caixa, e um duplo clique nao pode receber duas vezes.
  //
  // +1 em `total` e `required` (26/09/2026): `POST /delivery/sinapse/
  // decisions/:decisionId/action`, a SINAPSE CHEGADA — o operador diz o que
  // fez com a sugestao de saida (aceitou, sobrepos com motivo, ignorou).
  // REQUIRED com `execution: 'http'` (`sinapse.arrival.decision-action`):
  // escreve so no nosso banco (`AiDecisionLog.decisionData` + `decidedBy`),
  // sem rede, e o recibo devolve a mesma resposta a uma retentativa. A acao e
  // naturalmente idempotente — repetir ACCEPTED nao muda nada —, e por isso
  // NAO e skip: o inventario pede que toda mutacao declare sua politica, e o
  // recibo e o que impede um duplo clique de gravar duas trilhas da mesma
  // decisao. Nao despacha, nao atribui e nao toca a entrega.
  //
  // +1 em `total` e `required` (27/09/2026, Entregas V3):
  // `POST /delivery/:id/physical-effects/apply`, a RECUPERACAO dos efeitos de
  // uma entrega que ja aconteceu (conclusao do pedido e baixa
  // `ON_ITEM_DELIVERED` que a regra de estoque recusou, ou linha legada).
  // REQUIRED com `execution: 'domain'` (`delivery.physical-effects.apply`),
  // como os comandos criticos do portal: o controller abre o kernel
  // (`runCriticalBranchCommand`), o servico trava conta -> entrega DENTRO da
  // transacao ambiente e os avisos saem depois do commit. O recibo guarda so
  // contagens e ids. Nao e skip: e escrita de estoque, e um duplo clique nao
  // pode baixar duas vezes (o nucleo e idempotente, e o recibo e a prova).
  //
  // +1 em `total` e `required` (28/09/2026, Entregas V3 4.3):
  // `POST /public/v1/run/:token/stops/:deliveryId/payment`, a CORRECAO da
  // declaracao da porta pelo motoboy (D2). REQUIRED com `execution: 'domain'`
  // (`courier-run.payment`), como as irmas do portal: o controller abre o
  // kernel publico, o servico trava conta -> entrega DENTRO da transacao
  // ambiente e grava a revisao nova; o recibo guarda so o desfecho. A chave e
  // da intencao (o ultimo pedaco e o `intentId` do corpo). Nao e skip: uma
  // retentativa nao pode gravar duas revisoes da mesma correcao.
  //
  // +6 em `total` e `required` (28/09/2026, Entregas V3 4.5): as ocorrencias.
  // TRES do portal, REQUIRED com `execution: 'domain'` como as irmas: o relato
  // da parada (`courier-run.incident`), o da corrida
  // (`courier-run.run-incident`, escopo proprio — um escopo, uma rota) e o
  // "Entendi" da instrucao (`courier-run.incident-ack`). A chave e da intencao
  // do gesto e o recibo guarda so `{ outcome, incidentId }` — nunca a nota.
  // TRES da Central (`seen`, `instruction`, `resolve`), que herdam o recibo
  // HTTP transacional da classe (`@RequireTransactionalMutations('delivery')`)
  // e respondem so id, estado e versao. Nenhuma e skip: um duplo clique nao
  // pode instruir duas vezes nem abrir dois relatos da mesma intencao.
  // E +1 em `total` e `required` (28/09/2026, Entregas V3 6.5):
  // `POST /delivery/runs/:runId/receipt/corrections`, a CORRECAO DA CONTAGEM
  // do recibo da corrida. Herda o recibo `http` do
  // `@RequireTransactionalMutations('delivery')` da classe, EXATAMENTE como o
  // Recolher ao lado: por dentro o servico abre o journal de DOMINIO
  // `delivery.run.receipt.correct` (`IdempotencyService.run`, em
  // `MONEY_COMMAND_SCOPES`), cujo id e o id da revisao `COUNT_CORRECTION` — e
  // por ela que a resposta perdida volta. Nao e skip: um duplo clique nao pode
  // gravar duas correcoes da mesma contagem.
  //
  // +2 em `total` e `required` (28/09/2026, Entregas V3 5.5):
  // `POST /delivery/runs/:runId/replan/preview` e `.../replan/apply`, o
  // REPLANEJAMENTO da corrida. REQUIRED com `execution: 'domain'`
  // (`delivery.run.replan.preview` / `.apply`): o servico abre o kernel
  // transacional (`runCriticalBranchCommand`). A previa grava so a linha
  // PREVIEW e o recibo guarda so o id dela (a geometria e dado pessoal e fica
  // na linha, com a retencao dela); a aplicacao trava, confere a base e
  // grava a revisao nova numa transacao so, e um 409 desfaz tudo. Nao e
  // skip: um duplo clique nao pode aplicar duas revisoes.
  //
  // +2 em `total` e `required` (28/09/2026, Entregas V3 5.7):
  // `POST /public/v1/run/:token/plan/received` e `.../plan/ack`, o recebido
  // e a ciencia da rota atualizada pela loja, no portal ANONIMO. REQUIRED com
  // `execution: 'domain'` (`courier-run.plan-received` /
  // `courier-run.plan-ack`), como as irmas do portal: o controller abre o
  // kernel publico com o tenant da corrida e o recibo guarda so o desfecho.
  // A chave e deterministica por corrida e revisao (reenvio e F5 repetem o
  // recibo); o primeiro carimbo vence. Nao e skip: a ciencia e um fato com
  // hora, e a retentativa nao pode mudar a hora gravada.
  //
  // Juntos (28/09/2026, integracao dos dois ramos): 298 + 7 (4.5 e 6.5) + 4
  // (5.5 e 5.7) = 309 em `total`, 248 + 7 + 4 = 259 em `required`.
  //
  // +1 em `total` e `required` (28/09/2026, Entregas V3 8.3):
  // `PUT /delivery/sinapse/config`, o modo e as regras de espera da Sinapse
  // Chegada por filial. REQUIRED com `execution: 'http'`
  // (`sinapse.arrival.config`): escreve so no nosso banco (a linha de
  // configuracao e a trilha, na mesma transacao), sem rede, com `If-Match` da
  // revisao. Nao e skip: um duplo clique nao pode gravar duas trilhas nem
  // subir duas revisoes. Nao liga entrega, preco, promessa ou dinheiro.
  //
  // +4 em `total` e `required` (28/09/2026, Entregas V3 8.5): criar e mudar
  // embalagem e regra de qualidade da Sinapse
  // (`POST|PUT /delivery/sinapse/quality/packaging[/:id]` e
  // `POST|PUT /delivery/sinapse/quality/rules[/:id]`). REQUIRED com
  // `execution: 'http'`: escrevem so no nosso banco (a linha e a trilha, na
  // mesma transacao), sem rede; o PUT com `If-Match` da revisao. Nao e skip:
  // um duplo clique nao pode criar duas embalagens (o nome e unico, mas a
  // segunda resposta seria 409 em vez da primeira) nem gravar duas trilhas.
  //
  // Com a Sinapse (28/09/2026, juncao do inc. 8): 309 + 5 (8.3 e 8.5) = 314
  // em `total`, 259 + 5 = 264 em `required`.
  //
  // +1 em `total` e `required` (28/09/2026, Entregas V3 4.6):
  // `POST /delivery/:id/destination`, a CORRECAO DO DESTINO da parada. Herda
  // o recibo HTTP transacional da classe
  // (`@RequireTransactionalMutations('delivery')`), como as rotas da Central
  // das ocorrencias ao lado: trava a entrega e a ocorrencia, grava o destino
  // novo, a entrada do fio e a resolucao numa transacao so, com `If-Match` da
  // versao da entrega. O recibo guarda so ids e versoes — nunca o endereco.
  // Nao e skip: um duplo clique nao pode gravar duas entradas no fio nem
  // subir a versao duas vezes.
  // E +1 (28/09/2026, Entregas V3 8.7):
  // `POST /delivery/sinapse/decisions/:decisionId/dispatch`, "Despachar esta
  // corrida" — a sugestao da Sinapse aplicada pelo nucleo canonico do
  // despacho. REQUIRED com `execution: 'domain'`
  // (`delivery.sinapse-plan-dispatch`): as pernas sao medidas FORA da
  // transacao; o kernel trava, confere tudo ou nada, atribui e despacha. Nao
  // e skip: um duplo clique nao pode criar duas corridas (e o indice unico
  // por decisao e a ultima linha de defesa). Com a do 4.6: 316 e 266.
  //
  // +1 REQUIRED (26/09/2026): `POST /payments/settlements/mercadopago/imports`,
  // a conciliacao D+1 do relatorio de liberacoes. `execution: 'http'` porque
  // o handler nao toca a rede (parse, casamento, tres escritas e `AuditLog`
  // no nosso banco). A idempotencia de NEGOCIO e pelo sha256 do arquivo
  // (unique no banco, devolve `duplicate: true` sem escrever); o recibo HTTP
  // cobre o duplo clique com o MESMO arquivo em voo e persiste so o resumo,
  // nunca as linhas.
  // Com a conciliacao D+1 (28/09/2026, juncao com a main da Entregas V3):
  // 316 + 1 = 317 em `total`, 266 + 1 = 267 em `required`.
  // +10 (29/09/2026, Loja App v5 — onda 1b/B2, a conta do cliente): 3 skips
  // `AUTH_PROTOCOL` (otp/request, otp/verify, logout), 3 escritas da conta em
  // `domain` (`customer-account.update`, `customer-address.add`,
  // `customer-address.remove`) e 4 rotas LGPD da conta em `http`
  // (`storefront-accounts`). Os quatro numeros abaixo sao UM para B1/B2/B3 na
  // mesma arvore: quem roda por ultimo re-mede e cola.
  // +3 em `total` e `explicitSkip` (02/10/2026, reparo do gate da onda R0): as
  // tres rotas da conta persistente que o #405 mesclou SEM passar por esta
  // catraca — `auth/session/refresh`, `auth/session/logout` e `auth/email/add`,
  // todas `AUTH_PROTOCOL` com justificativa no proprio decorator
  // (`public-customer-password.controller.ts`). Revisadas uma a uma: refresh
  // gira o cookie HttpOnly sob trava da conta, logout revoga o aparelho (um
  // recibo reproduziria `Set-Cookie`) e email/add prova a senha atual — nos
  // tres, um recibo duravel guardaria credencial. Medido com a suite inteira:
  // 352 + 3 = 355 em `total`, 61 + 3 = 64 em `explicitSkip`, `required` igual.
  // +2 em `total` e `explicitSkip` (02/10/2026, onda R1), revisadas uma a uma:
  // `POST /v1/storefront/accounts/:id/reset-access` (ONE_TIME_SECRET: devolve
  // o link de redefinicao de senha UMA vez; um recibo guardaria o token em
  // claro, e repetir emite outro link e mata o anterior) e
  // `POST /public/v1/s/:storeSlug/me/erase` (IDEMPOTENCY_PROTOCOL: "excluir
  // minha conta" e a lapide por CAS em `erasedAt: null`; a segunda chamada
  // encontra a sessao revogada e responde 401, e um recibo guardaria a resposta
  // de uma conta que nao existe mais). Medido com a suite inteira: 355 + 2 =
  // 357 em `total`, 64 + 2 = 66 em `explicitSkip`, `required` igual.
  // +2 em `total` e `required` (10/10/2026, AI_MODE=confirm):
  // `POST /assistant/chat/actions/:id/confirm` e `.../cancel`, a acao que a
  // Sinapse preparou no chat. REQUIRED com `execution: 'http'` herdado de
  // `@RequireTransactionalMutations('assistant')`: o confirmar cria categoria,
  // prato e ficha tecnica pelos servicos das telas, e so o recibo HTTP da a
  // eles UMA transacao (tudo ou nada) e devolve o mesmo resultado a um duplo
  // clique. Medido com a suite inteira: 357 + 2 = 359 em `total`, 291 + 2 =
  // 293 em `required`.
  // +3 REQUIRED: SSE reuses the chat domain journal; memory create/delete
  // own their domain receipt to avoid persisting human note text in replay.
  // +3 REQUIRED (13/10/2026), revisadas contra controllers e servicos:
  // selecionar uma comparacao cria apenas o rascunho pelo recibo HTTP
  // `assistant.select-dish-comparison`; criar/receber passagem de turno
  // usam recibos do dominio que guardam apenas { id } e releem a vista.
  // Nenhuma nova excecao ou rota sem politica: 66 explicitSkip, zero legacy.
  // +13 durable, one-shot print claim/result/review routes; replay must not regrant printer bytes.
  // +1 REQUIRED (15/10/2026), o cartao da Point Mini NFC 2:
  // `POST /payments/bills/:billId/card-machine-payments`, `execution: 'domain'`
  // aberto no controller (releitura no Mercado Pago antes do kernel; registro e
  // comprovante dentro). As duas leituras da busca sao GET. 366 / 300 / 66.
  // Juncao de 17/10/2026 da main (+15: impressao e recebimento) com a nota
  // fiscal e a maquininha (+11): 365 + 15 + 11 = 391.
  // +6 (17/10/2026, nota fiscal F4/F5/F6): ligar, desligar e o CPF na nota
  // com o recibo da classe (`execution: 'http'`, so o nosso banco); cadastrar
  // na Focus, emitir de novo e cancelar como PROVIDER_CONVERGENCE.
  // 391 + 6 = 397; 311 + 3 = 314; 80 + 3 = 83.
  // +1 envio explicito de DANFE por email: claim de dominio evita repetir a acao
  // concluida apos um duplo clique; falha de rede continua resultado incerto.
  // +3 inutilizacao: faixa duravel, reconsulta sem reenvio e nova tentativa
  // explicita somente depois de rejeicao definitiva, com claim atomico.
  // +3 PK10: human review, late adoption and refund use the domain kernel;
  // provider evidence is obtained before its transaction and replay cannot
  // create a second decision or refund intent.
  // +1 REQUIRED: PATCH /products/bulk atualiza produtos e grava a intencao
  // de catalogo na mesma transacao HTTP; replay nao pode enfileirar outro lote.
  // +1 REQUIRED: sincronizacao explicita da disponibilidade do complemento
  // grava auditoria/outbox na transacao HTTP; replay reutiliza o recibo.
  // Divulgacao (26/10/2026): +5 REQUIRED HTTP, criar/editar/aprovar/arquivar/
  // refinar campanhas; +1 BOUNDED_TELEMETRY, atribuicao por tracking + CAS.
  // Remover somente essas seis assinaturas do grafo atual reproduz o pin
  // anterior 2ba454e8...: 418/329/89/0, sem alterar politicas preexistentes.
  // +1 em `total` e `required` (04/11/2026): "Renovar todas desta conta",
  // `POST /platform/tenants/:tenantId/integrations/ifood-production-grants/renew-all`,
  // `execution: 'domain'` justificada em `CRITICAL_COMMAND_ROUTES`. Medido:
  // 431 + 1 = 432, 339 + 1 = 340; sha repinado.
  // +2 em `total` e `required` (05/11/2026): fechar e reabrir o iFood de uma
  // marca, `POST /v1/storefront/brands/:id/partner-stores/close` e `.../reopen`,
  // `execution: 'domain'` justificada em `CRITICAL_COMMAND_ROUTES`. Medido:
  // 432 + 2 = 434, 340 + 2 = 342; sha repinado.
  // +1 em `total` e `required` (05/11/2026): separar a marca da operacao,
  // `POST /v1/storefront/brands/:id/separation`, `execution: 'http'` atras do
  // `@RequireTransactionalMutations` da classe: a copia inteira e uma transacao
  // so, e o duplo clique nao pode copiar duas vezes. Medido: 434 + 1 = 435,
  // 342 + 1 = 343; sha repinado.
  // +2 em `total` e `required` (05/11/2026, onda 3 do iFood por marca): pausar
  // uma marca (`POST /v1/storefront/brands/:id/pause`) e pausar todas as lojas
  // (`POST /v1/storefront/stores/pause`), `execution: 'domain'` justificadas em
  // `CRITICAL_COMMAND_ROUTES`. Medido: 435 + 2 = 437, 343 + 2 = 345; sha repinado.
  // +2 em `total` (10/11/2026, ajustes do pedido): `PATCH /bills/:id/service`
  // REQUIRED `execution: 'http'` atras de `@RequireTransactionalMutations` da
  // conta, e `POST /auth/step-up/approve` em `explicitSkip` como
  // `ONE_TIME_SECRET` (a resposta e o comprovante de uso unico do gerente; um
  // recibo o guardaria em claro). Medido: 440 + 2 = 442, 347 + 1 = 348,
  // 93 + 1 = 94; sha repinado.
  // +1 em `total` e `required` (07/11/2026): "Criar produto e vincular" o item
  // retido do iFood, `POST /integrations/connections/:publicId/product-links/
  // create-from-held`, `execution: 'http'` herdado do
  // `@RequireTransactionalMutations('integration-product-links')` da classe: o
  // produto (pelo `ProductsService.create`) e o vinculo (pelo `save`) caem na
  // MESMA transacao, e o duplo clique nao cria dois produtos. Medido:
  // 440 + 1 = 441, 347 + 1 = 348; sha repinado.
  // Juncao de 11/11/2026 (main com o "Criar produto e vincular"): 442 + 1 =
  // 443 em `total`, 348 + 1 = 349 em `required`, 94 em `explicitSkip`; sha
  // repinado na juncao.
  // Juncao de 13/11/2026 (main com o webhook da 99Food): 443 + 1 = 444 em
  // `total`, 349 em `required`, 94 + 1 = 95 em `explicitSkip`; sha repinado
  // na juncao.
  // Juncao de 14/11/2026 (main com os pedidos do cliente da 99Food): 444 + 1 =
  // 445 em `total`, 349 + 1 = 350 em `required`, 95 em `explicitSkip`; sha
  // repinado na juncao.
  // Juncao de 14/11/2026 (main com o envio do cardapio da 99Food): 445 + 1 =
  // 446 em `total`, 350 + 1 = 351 em `required`, 95 em `explicitSkip`; sha
  // repinado na juncao.
  // +3 em `total` e `required` (15/11/2026, pronto pelo tempo): as acoes do
  // pronto na Tela de Tudo, `OrderReadyController`, todas `execution: 'http'`
  // (o recibo, o pronto, a trilha e o comando ao parceiro commitam juntos):
  // `PATCH /kitchen/orders/:orderId/ready` (`order-ready.confirm`, lista de
  // comandas sem ordem), `PATCH /kitchen/orders/:orderId/snooze`
  // (`order-ready.snooze`) e `PATCH /kitchen/orders/:orderId/snooze/undo`
  // (`order-ready.undo-snooze`, do `@RequireTransactionalMutations` da
  // classe). 447 + 3 = 450, 352 + 3 = 355; sha repinado na fronteira da onda,
  // com o codigo congelado. Medido: tirando so as 3 linhas do
  // `OrderReadyController` da lista, o sha volta ao anterior (269f5b3b...),
  // entao a mudanca e exatamente essas 3 rotas.
  // 19/11/2026: convite do meio a meio a dois (loja publica 2.0, prototipo v7)
  // +2 em `total` e `explicitSkip`, 0 em `required`:
  // `POST /public/v1/s/:storeSlug/half-invites` como `ONE_TIME_SECRET` (a
  // resposta e o codigo do convite, credencial dele; um recibo o gravaria em
  // claro, e repetir so cria outro codigo de 30 min preso ao teto por IP) e
  // `PUT /public/v1/s/:storeSlug/half-invites/:code` como
  // `IDEMPOTENCY_PROTOCOL` (estado absoluto por `SET XX KEEPTTL` no Redis:
  // repetir o corpo da o mesmo estado e nao estica o prazo). REQUIRED nao
  // cabia: `execution: 'http'` exige `request.user` e responderia 401 numa
  // rota anonima, e `domain` gravaria `IdempotencyKey` no Postgres para um
  // rascunho que de proposito nao toca o banco. 451 + 2 = 453, 95 + 2 = 97;
  // sha repinado.
  // +2 em `total` e `required` (24/11/2026, app do dono v2): pausar e reabrir
  // canal a canal pelo app, `POST /owner/stores/pause` e
  // `POST /owner/stores/reopen`, `execution: 'domain'` justificadas em
  // `CRITICAL_COMMAND_ROUTES` (o plano chama o parceiro inline, fora de
  // transacao; o recibo e o `IdempotencyService.run`). Medido: 453 + 2 = 455,
  // 356 + 2 = 358; sha repinado.
  total: 455,
  // +9 em `total` e `required` (29/09/2026, Loja App v5 — onda 1b/B1): os
  // editores da vitrine e o helper do frete gratis, todos `execution: 'http'`
  // atras de `@RequireTransactionalMutations` — `POST /v1/storefront/banners`,
  // `PATCH /v1/storefront/banners/:id`, `DELETE /v1/storefront/banners/:id`,
  // `PUT /v1/storefront/banners/order` (namespace `storefront-banners`), os
  // quatro gemeos de `/v1/storefront/stories` (`storefront-stories`) e
  // `PUT /v1/storefront/config/free-delivery` (`storefront-admin`). O recibo
  // importa pelo mesmo motivo do cupom acima: o duplo clique do dono nao pode
  // virar dois banners iguais no carrossel, e o helper do frete gratis escreve
  // um `Coupon` — dinheiro com efeito adiado. OS NUMEROS E O SHA ABAIXO NAO
  // FORAM REPINADOS POR ESTE AGENTE: a onda 1b tem tres agentes acrescentando
  // rotas no MESMO working tree (B2: auth/otp e `/me`; B3: clube, avaliacoes,
  // consentimento do entregador), e o sha256 muda com cada uma. Quem fecha a
  // onda repina uma vez, com a suite inteira: 317 + 9 (B1) + B2 + B3 em
  // `total`, 267 + 9 (B1) + ... em `required`.
  // B3 (29/09/2026, Loja App v5): +7 em `total` e `required`, 0 em
  // `explicitSkip` — tres REQUIRED `execution: 'domain'` pelo kernel publico
  // (`POST .../t/:trackingToken/review` = `public-order.review`,
  // `POST .../me/loyalty/redeem/:rewardId` = `loyalty.redeem`,
  // `POST /public/v1/run/:token/share-consent` = `courier-run.share-consent`)
  // e quatro REQUIRED `execution: 'http'` atras de
  // `@RequireTransactionalMutations('loyalty-admin')` (`PUT /v1/storefront/loyalty`,
  // `POST/PATCH/DELETE /v1/storefront/loyalty/rewards[/:id]`). Os GETs de
  // avaliacao e do clube nao sao inseguros. Mesma convencao da B1: o sha e os
  // numeros sao repinados UMA vez por quem fecha a onda.
  // +1 em `total` e `required` (30/09/2026, Loja App v5 — onda 1c, mesa por
  // QR): `POST /v1/storefront/tables/:tableId/qr`, `execution: 'http'` atras
  // de `@RequireTransactionalMutations('storefront-tables')`. Emitir QR
  // ROTACIONA o anterior: um duplo clique sem recibo invalidaria a folha que o
  // dono acabou de imprimir. `GET /v1/storefront/tables/qr` nao e inseguro.
  // Medido com a suite inteira: 341 + 1 = 342 em `total`, 288 + 1 = 289 em
  // `required`; sha repinado abaixo.
  // CORRIGIDO na revisao da onda 1c (M1, 30/09/2026): a mesma rota sai de
  // `required` e entra em `explicitSkip` como `ONE_TIME_SECRET` — o recibo
  // `http` gravava a resposta inteira, com o token do QR em claro, em
  // `IdempotencyKey.response` (medido na integracao: `expiresAt` 9999). O
  // duplo clique agora e resolvido pela trava da mesa no servico. `total`
  // igual (342), `required` 289 - 1 = 288, `explicitSkip` 53 + 1 = 54.
  // Password auth uses six purpose-bound/CAS AUTH_PROTOCOL routes. Address editing
  // retains the existing account-bound domain transaction and command receipt.
  // Garçom declara e caixa rejeita: ambos usam o kernel obrigatório (17/10/2026).
  // +6 em `total` (16/10/2026, nota fiscal F1, cadastro fiscal): cinco
  // REQUIRED `execution: 'http'` atras de `@RequireTransactionalMutations('fiscal')`
  // (`PUT /fiscal/profile`, `PUT /fiscal/categories/:categoryId/codes`,
  // `PUT`/`DELETE /fiscal/products/:productId/codes` e
  // `POST /fiscal/codes/import`) e um `READ_ONLY_POST`, a previa do CSV do
  // contador, que nao grava nada. Medido: 366 + 6 = 372 em `total`,
  // 300 + 5 = 305 em `required`, 66 + 1 = 67 em `explicitSkip`; sha repinado.
  // +4 em `total` e `required` (16/10/2026, PK-30, caixa de entrada da Point
  // Mini): `POST /payments/card-machine/inbox/:itemId/attach` com
  // `execution: 'domain'` aberto no controller (releitura no Mercado Pago
  // antes do kernel, comprovante e baixa do item dentro), e `dismiss`,
  // `restore` e `stop-auto` com `execution: 'http'` (so o nosso banco, CAS
  // sobre o status do item). O GET da caixa nao e inseguro. Medido: 372 + 4 =
  // 376 em `total`, 305 + 4 = 309 em `required`; sha repinado.
  // Juncao de 17/10/2026: 299 + 2 + 10 = 311 em `required`, 66 + 13 + 1 = 80
  // em `explicitSkip`; sha repinado na juncao.
  // PagBank Connect (31/10/2026): +3 required (desvincular, dados do titular,
  // escolha por metodo) e +2 skips (link READ_ONLY_POST, webhook
  // SIGNED_CALLBACK); 424 + 5 = 429 em `total`; sha repinado.
  // 99Food (14/11/2026): +1 required (pedidos do cliente na loja,
  // PUT merchant/customer-requests); 443 + 1 = 444 em `total`; sha repinado.
  // 99Food (14/11/2026): +1 required (envio do cardapio, POST
  // merchant/menu-upload); 444 + 1 = 445 em `total`; sha repinado.
  // 99Food (14/11/2026): +1 required (POST integrations/ninetynine-food/
  // connections, conexao gerenciada); 446 + 1 = 447 em `total`; sha repinado.
  // Pronto pelo tempo (15/11/2026): +3 required (confirmar, +5 e desfazer o
  // +5 da Tela de Tudo); 352 + 3 = 355; sha repinado.
  required: 358,
  explicitSkip: 97,
  legacy: 0,
  // Review live adds a domain receipt before the partner HTTP request.
  sha256: '659aab5c14e35ca2a010c9f1a70aeb4af2567d6107ab46e1f8bae130c2298ea7',
} as const;

const APPROVED_EXPLICIT_SKIPS = {
  'DELETE /auth/mfa': 'AUTH_PROTOCOL',
  'POST /auth/account-action/complete': 'AUTH_PROTOCOL',
  'POST /auth/impersonate': 'AUTH_PROTOCOL',
  'POST /auth/login': 'AUTH_PROTOCOL',
  'POST /auth/logout': 'AUTH_PROTOCOL',
  'POST /auth/mfa/enrollment': 'ONE_TIME_SECRET',
  'POST /auth/mfa/enrollment/confirm': 'AUTH_PROTOCOL',
  'POST /auth/mfa/login/complete': 'AUTH_PROTOCOL',
  'POST /auth/mfa/recovery-codes/regenerate': 'ONE_TIME_SECRET',
  'POST /auth/mfa/step-up': 'AUTH_PROTOCOL',
  'POST /auth/password-reset/request': 'AUTH_PROTOCOL',
  'POST /auth/refresh': 'AUTH_PROTOCOL',
  'POST /auth/step-up/approve': 'ONE_TIME_SECRET',
  'POST /auth/support/stop': 'AUTH_PROTOCOL',
  'POST /delivery/:id/route-options': 'READ_ONLY_POST',
  'POST /delivery/address/search': 'READ_ONLY_POST',
  'POST /delivery/quote': 'READ_ONLY_POST',
  'POST /orders/:id/amend/preview': 'READ_ONLY_POST',
  // A reserva de impressao nunca devolve bytes em um replay. A chave duravel,
  // o token da tentativa e a trava do recurso pertencem ao protocolo de dominio.
  'POST /documents/bar-ticket/:ticketId/dispatch/claim': 'IDEMPOTENCY_PROTOCOL',
  'POST /documents/bar-ticket/:ticketId/dispatch/confirm':
    'IDEMPOTENCY_PROTOCOL',
  'POST /documents/bar-ticket/:ticketId/dispatch/reprint':
    'IDEMPOTENCY_PROTOCOL',
  'POST /documents/bar-ticket/:ticketId/dispatch/result':
    'IDEMPOTENCY_PROTOCOL',
  'POST /documents/kitchen-ticket/:ticketId/dispatch/claim':
    'IDEMPOTENCY_PROTOCOL',
  'POST /documents/kitchen-ticket/:ticketId/dispatch/confirm':
    'IDEMPOTENCY_PROTOCOL',
  'POST /documents/kitchen-ticket/:ticketId/dispatch/reprint':
    'IDEMPOTENCY_PROTOCOL',
  'POST /documents/kitchen-ticket/:ticketId/dispatch/result':
    'IDEMPOTENCY_PROTOCOL',
  'POST /documents/order-receipt/:orderId/dispatch/claim':
    'IDEMPOTENCY_PROTOCOL',
  'POST /documents/order-receipt/:orderId/dispatch/confirm':
    'IDEMPOTENCY_PROTOCOL',
  'POST /documents/order-receipt/:orderId/dispatch/reprint':
    'IDEMPOTENCY_PROTOCOL',
  'POST /documents/order-receipt/:orderId/dispatch/result':
    'IDEMPOTENCY_PROTOCOL',
  'POST /documents/production-print/activate': 'IDEMPOTENCY_PROTOCOL',
  // Batimento do vigia da impressao: grava uma chave de liveness com TTL e
  // devolve o retrato. Repetir e o proposito da rota, e um recibo devolveria o
  // retrato da PRIMEIRA batida em todas as seguintes.
  'POST /edge-print/watch/heartbeat': 'READ_ONLY_POST',
  // A previa do CSV do contador (nota fiscal F1): le o cardapio e devolve o
  // plano, sem gravar linha nenhuma. POST so porque o arquivo viaja no corpo;
  // a importacao de verdade, ao lado, leva o recibo.
  'POST /fiscal/codes/import/preview': 'READ_ONLY_POST',
  // Nota fiscal F4/F5/F6 (17/10/2026): falam com a Focus por ate 30 s, fora de
  // transacao; a convergencia vem da chave derivada da conta (tentativa
  // `nfce-issue:`/`nfce-cancel:<conta>:<n>`) e do CNPJ unico no provedor.
  'POST /fiscal/issuer/company': 'PROVIDER_CONVERGENCE',
  'POST /fiscal/number-voids': 'PROVIDER_CONVERGENCE',
  'POST /fiscal/number-voids/:id/reconcile': 'PROVIDER_CONVERGENCE',
  'POST /fiscal/number-voids/:id/retry': 'PROVIDER_CONVERGENCE',
  'POST /fiscal/bills/:billId/reissue': 'PROVIDER_CONVERGENCE',
  'POST /fiscal/documents/:documentId/cancel': 'PROVIDER_CONVERGENCE',
  'POST /idempotency/commands/:id/reconcile': 'IDEMPOTENCY_PROTOCOL',
  'POST /integrations/connections/:publicId/webhook-secret/rotate':
    'ONE_TIME_SECRET',
  'POST /integrations/v1/providers/:provider/connections/:publicId/events':
    'SIGNED_CALLBACK',
  'POST /partner-applications': 'ONE_TIME_SECRET',
  'POST /partner-applications/:applicationId/credentials': 'ONE_TIME_SECRET',
  // Conciliacao sob demanda do iFood: o parceiro deduplica por periodo (409
  // reaproveita o requestId) e a resposta e uma leitura — repetir converge.
  'POST /integrations/connections/:publicId/finance/reconciliation/on-demand':
    'PROVIDER_CONVERGENCE',
  'POST /payments/charges/:id/refresh': 'PROVIDER_CONVERGENCE',
  'POST /payments/charges/reconcile': 'PROVIDER_CONVERGENCE',
  // O poll da maquininha enquanto o cliente esta com o cartao na mao. Mesma
  // razao do `refresh` do Pix logo acima — um recibo guardaria a PRIMEIRA
  // resposta —, com a janela encurtada: o garcom pergunta "e agora?" a cada
  // segundo, e receber o estado de trinta segundos atras e a diferenca entre
  // "peca para encostar o cartao" e "pronto".
  'POST /payments/charges/:id/terminal/refresh': 'PROVIDER_CONVERGENCE',
  // Mesmo rotulo do poll ao lado, argumento MAIS FORTE: o desfecho desta rota e
  // uma corrida com o cliente, e nao uma consulta. Um recibo devolveria
  // "cancelei" — o veredito da primeira tentativa — para uma segunda feita
  // depois de ele ja ter pago, e a tela reabriria uma conta que tem dinheiro
  // dentro. Isso produz dinheiro na conta do lojista sem cobranca
  // correspondente, que e o unico estado deste modulo que ninguem procura,
  // porque nao esta registrado em lugar nenhum. Sem recibo, o `ALREADY_PAID` do
  // provedor chega inteiro e liquida pela chave derivada `payment-charge:{id}`.
  'POST /payments/charges/:id/terminal/cancel': 'PROVIDER_CONVERGENCE',
  // POST por CUSTO e nao por efeito: le a lista de aparelhos da conta do
  // lojista para a tela de pareamento. Nao escreve linha nenhuma, nao move
  // dinheiro e nao troca credencial — um recibo aqui gravaria journal a cada
  // abertura de tela para congelar uma resposta que o lojista abriu a tela
  // justamente para ver atualizada (ele acabou de ligar a maquininha nova).
  'POST /payments/terminals/discover': 'READ_ONLY_POST',
  'POST /payments/terminals/orders/discover': 'READ_ONLY_POST',
  'POST /payments/terminals/orders/:publicId/verify': 'PROVIDER_CONVERGENCE',
  'POST /payments/accounts/mercadopago/link': 'READ_ONLY_POST',
  // Mesmo argumento do link do Mercado Pago: linha PENDING, sem dinheiro.
  'POST /payments/accounts/pagbank/link': 'READ_ONLY_POST',
  'POST /billing/webhooks/mercadopago': 'SIGNED_CALLBACK',
  'POST /payments/webhooks/mercadopago': 'SIGNED_CALLBACK',
  // Segredo no caminho + reconsulta com o token da conta que recebeu.
  'POST /payments/webhooks/pagbank/:segredo': 'SIGNED_CALLBACK',
  'POST /payments/webhooks/pagseguro': 'SIGNED_CALLBACK',
  'POST /platform/background-jobs/dead-letter/:id/discard':
    'CANONICAL_DEFAULT_OFF',
  'POST /platform/background-jobs/dead-letter/:id/redrive':
    'CANONICAL_DEFAULT_OFF',
  'POST /platform/background-jobs/dead-letter/discard-batch':
    'CANONICAL_DEFAULT_OFF',
  'POST /platform/background-jobs/dead-letter/redrive-batch':
    'CANONICAL_DEFAULT_OFF',
  'POST /platform/outbox/dead-letter/:id/redrive': 'CANONICAL_DEFAULT_OFF',
  'POST /platform/outbox/notifications/preview': 'READ_ONLY_POST',
  'POST /platform/tenants': 'ONE_TIME_SECRET',
  // Mutacao de credencial: o KDF nao pode rodar dentro da transacao do
  // interceptor, e repetir com outra senha e correcao, nao replay. Argumento
  // inteiro na nota de EXPECTED_UNSAFE_INVENTORY.
  'POST /platform/users/:id/password': 'AUTH_PROTOCOL',
  'POST /platform/users/:id/password-reset-link': 'ONE_TIME_SECRET',
  // Telemetria anonima da loja publica. READ_ONLY_POST pela mesma leitura do
  // `/quote` logo abaixo, e com um argumento ate mais simples: ela nao persiste
  // pedido nem estado de dominio nenhum — emite uma linha do
  // `SafeStructuredLogger` e responde 204 SEM CORPO. Um recibo HTTP aqui
  // gravaria journal a cada erro de tela para congelar e devolver uma resposta
  // vazia, e no unico cenario em que essa rota chega repetida (uma tela
  // quebrando em laco no celular do cliente) o recibo transformaria o sintoma
  // que queremos enxergar numa escrita nossa por ocorrencia.
  // Medida de campo do navegador (LCP/INP/CLS). READ_ONLY_POST pela mesma
  // leitura do beacon logo abaixo, e com um argumento ainda mais simples: ela
  // nao toca banco, fila nem Redis — soma 1 num histograma em memoria do
  // processo e responde 204 SEM CORPO. Um recibo HTTP gravaria journal por
  // medida de desempenho para congelar e devolver uma resposta vazia.
  'POST /public/v1/rum': 'READ_ONLY_POST',
  // GPS limitado e consentido: timestamp deduplica sob lock por entregador.
  // Nao ha transicao de entrega ou dinheiro; throttle limita a 30/min.
  'POST /public/v1/run/:token/position': 'BOUNDED_TELEMETRY',
  'POST /public/v1/s/:storeSlug/beacon': 'READ_ONLY_POST',
  // Meio a meio a dois (19/11/2026): a criacao devolve o codigo do convite
  // (credencial de leitura e escrita dele) e a resposta grava estado absoluto
  // por SET XX KEEPTTL no Redis. Nenhuma das duas toca banco ou dinheiro.
  'POST /public/v1/s/:storeSlug/half-invites': 'ONE_TIME_SECRET',
  'PUT /public/v1/s/:storeSlug/half-invites/:code': 'IDEMPOTENCY_PROTOCOL',
  // O segredo de acompanhamento identifica o ticket na loja/tenant/filial;
  // CAS preserva a primeira atribuicao. Nao altera dinheiro nem status do pedido.
  'POST /public/v1/s/:storeSlug/marketing-attribution': 'BOUNDED_TELEMETRY',
  'POST /public/v1/s/:storeSlug/quote': 'READ_ONLY_POST',
  'POST /public/v1/s/:storeSlug/orders/receipt': 'READ_ONLY_POST',
  // Loja App v5 / B2 — o protocolo de login do cliente da loja, `AUTH_PROTOCOL`
  // como TODA mutacao de credencial deste projeto: o pedido do codigo emite um
  // desafio por chamada (um recibo devolveria um challengeId ja substituido
  // pela reemissao) e fala com captcha e provedor fora de transacao; a
  // verificacao consome o codigo por CAS e emite o token opaco (a repeticao ja
  // e recusada pelo protocolo); o logout revoga a propria sessao e a segunda
  // chamada encontra-a revogada. A protecao contra repeticao sao os tetos por
  // telefone/IP, nao o recibo.
  'POST /public/v1/s/:storeSlug/auth/logout': 'AUTH_PROTOCOL',
  'POST /public/v1/s/:storeSlug/auth/otp/request': 'AUTH_PROTOCOL',
  'POST /public/v1/s/:storeSlug/auth/otp/verify': 'AUTH_PROTOCOL',
  'POST /public/v1/s/:storeSlug/auth/password/register': 'AUTH_PROTOCOL',
  'POST /public/v1/s/:storeSlug/auth/password/login': 'AUTH_PROTOCOL',
  'POST /public/v1/s/:storeSlug/auth/password/forgot': 'AUTH_PROTOCOL',
  'POST /public/v1/s/:storeSlug/auth/password/reset': 'AUTH_PROTOCOL',
  'POST /public/v1/s/:storeSlug/auth/email/verify': 'AUTH_PROTOCOL',
  'POST /public/v1/s/:storeSlug/auth/email/resend': 'AUTH_PROTOCOL',
  // Conta persistente (#405, registradas em 02/10/2026): o cookie HttpOnly do
  // aparelho gira (refresh) e e revogado (logout) sob trava da conta, e o
  // e-mail de recuperacao so entra com a senha atual. Recibo nenhum pode
  // guardar ou reproduzir credencial ou `Set-Cookie`.
  'POST /public/v1/s/:storeSlug/auth/session/refresh': 'AUTH_PROTOCOL',
  'POST /public/v1/s/:storeSlug/auth/session/logout': 'AUTH_PROTOCOL',
  'POST /public/v1/s/:storeSlug/auth/email/add': 'AUTH_PROTOCOL',
  // Onda R1 (02/10/2026): "excluir minha conta" — a lapide e um CAS em
  // `erasedAt: null`; repetir encontra a sessao revogada (401), sem segundo
  // efeito, e o recibo guardaria a resposta de uma conta apagada.
  'POST /public/v1/s/:storeSlug/me/erase': 'IDEMPOTENCY_PROTOCOL',
  'POST /public/v1/signup': 'CANONICAL_DEFAULT_OFF',
  'POST /simulator/what-if': 'READ_ONLY_POST',
  // Loja App v5 (onda 1c, M1): a emissao do QR da mesa devolve o token em
  // claro uma vez; o recibo comum o guardaria no journal (S-24).
  'POST /v1/storefront/tables/:tableId/qr': 'ONE_TIME_SECRET',
  // Onda R1 (02/10/2026, X9): o link de "redefinir acesso" da equipe sai UMA
  // vez na resposta; o recibo comum o persistiria em claro.
  'POST /v1/storefront/accounts/:id/reset-access': 'ONE_TIME_SECRET',
  'POST /webhook-endpoints': 'ONE_TIME_SECRET',
  'POST /webhook-endpoints/:id/signing-secret/rotate': 'ONE_TIME_SECRET',
  // Webhook da 99Food: mesma classe do iFood — corpo cru autenticado por
  // assinatura do parceiro e dedupe pelo recibo de ingestao.
  'POST /webhooks/providers/99food': 'SIGNED_CALLBACK',
  'POST /webhooks/providers/ifood': 'SIGNED_CALLBACK',
  'POST /webhooks/providers/ifood/:publicId': 'SIGNED_CALLBACK',
} as const;

const APPROVED_DEFAULT_OFF_CAPABILITIES = {
  'POST /platform/background-jobs/dead-letter/:id/discard':
    'BACKGROUND_JOBS_DISCARD_ENABLED:TRUE',
  'POST /platform/background-jobs/dead-letter/:id/redrive':
    'BACKGROUND_JOBS_REDRIVE_ENABLED:TRUE',
  'POST /platform/background-jobs/dead-letter/discard-batch':
    'BACKGROUND_JOBS_DISCARD_ENABLED:TRUE',
  'POST /platform/background-jobs/dead-letter/redrive-batch':
    'BACKGROUND_JOBS_REDRIVE_ENABLED:TRUE',
  'POST /platform/outbox/dead-letter/:id/redrive':
    'OUTBOX_REDRIVE_ENABLED:TRUE',
  'POST /public/v1/signup': 'SELF_SIGNUP_ENABLED:TRUE',
} as const;

const CRITICAL_COMMAND_ROUTES = {
  // Claim duravel anterior ao HTTP e reconciliacao do resultado no servico.
  'POST /channel-reviews/live/:externalId/answer': 'channel-review.live-answer',
  'POST /platform/outbox/notifications/dispose':
    'outbox.notification-disposition',
  // Cada linha tem a propria transacao: sob o recibo HTTP da classe, todas
  // entrariam numa so, e a falha de uma desfaria as outras. A identidade e do
  // grant vivo, que a linha renova ou recusa, sem nunca emitir outro.
  'POST /platform/tenants/:tenantId/integrations/ifood-production-grants/renew-all':
    'integration-platform.renew-all-ifood-orders',
  // Claim duravel antes da Focus; falha apos envio nunca pode fazer rollback
  // do claim e liberar reenvio do email pela mesma chave.
  'POST /fiscal/documents/:documentId/email': 'fiscal.email',
  'POST /assistant/chat': 'assistant.ask-chat',
  'POST /assistant/chat/stream': 'assistant.ask-chat',
  'POST /assistant/memory': 'assistant.memory.create',
  'DELETE /assistant/memory/:id': 'assistant.memory.delete',
  'PATCH /orders/:id/cancel': 'order.cancel',
  'PATCH /orders/:id/items/:itemId': 'order.item.update',
  'PATCH /orders/:id/items/:itemId/cancel': 'order.item.cancel',
  'PATCH /orders/:id/send': 'order.send',
  'POST /bills/:id/payments': 'bill.payment.register',
  'POST /bills/:id/payments/:paymentId/reversals': 'bill.payment.reverse',
  'POST /bills/:id/receipt-declarations': 'bill.receipt.declare',
  'POST /bills/:id/receipt-declarations/:declarationId/reject':
    'bill.receipt.reject',
  'POST /cash-registers/:id/close': 'cash-register.close',
  'POST /cash-registers/:id/movements': 'cash-register.movement.create',
  'POST /cash-registers/:id/reopen': 'cash-register.reopen',
  'POST /cash-registers/open': 'cash-register.open',
  // A troca de plano entra aqui pela MESMA divisao do Pix e da maquininha
  // abaixo: o upgrade cobra a diferenca pro-rata no provedor DEPOIS do commit,
  // e o servico ja diz por escrito que "I/O de provider nunca dentro de tx".
  // Sob o embrulho do interceptor essa chamada de rede rodaria com a transacao
  // aberta e o lock consultivo do tenant na mao, esperando o Mercado Pago. A
  // identidade nao se perde: ela e do dominio, em `BillingEventReceipt` sob
  // `unique(provider, eventId)`, e um replay com corpo diferente e recusado.
  'POST /commercial/subscription/plan-change':
    'commercial-subscription.change-plan',
  // Entregas V3 (27/09/2026): reaplicar os efeitos fisicos de uma entrega ja
  // entregue. O kernel e aberto pelo controller para o servico travar conta ->
  // entrega dentro da transacao ambiente, como a baixa canonica.
  'POST /delivery/:id/physical-effects/apply':
    'delivery.physical-effects.apply',
  // Entregas V3 5.5: o REPLANEJAMENTO da corrida. A previa mede as pernas no
  // roteirizador FORA de qualquer transacao (ate 8 s, sem trava) e so entao
  // grava a linha PREVIEW pelo kernel; embrulhar o handler seguraria a
  // transacao esperando a rede. A aplicacao roda inteira no kernel do
  // servico (travas por id, CAS da revisao), sem rede.
  'POST /delivery/runs/:runId/replan/apply': 'delivery.run.replan.apply',
  'POST /delivery/runs/:runId/replan/preview': 'delivery.run.replan.preview',
  // Entregas V3 8.7: "Despachar esta corrida". As pernas da ordem APROVADA
  // sao medidas fora da transacao; o kernel do servico trava entregas por id
  // e o entregador, confere tudo ou nada e grava atribuicao, corrida e o
  // registro da decisao. Uma repeticao da mesma chave nao mede de novo.
  'POST /delivery/sinapse/decisions/:decisionId/dispatch':
    'delivery.sinapse-plan-dispatch',
  'POST /orders': 'order.create',
  'POST /orders/:id/amend': 'order.amend',
  'POST /orders/:id/items': 'order.item.add',
  'POST /orders/:id/void': 'order.void',
  'POST /orders/direct': 'order.direct.create',
  // App do dono v2 (24/11/2026): o plano de pausar/reabrir roda no servidor
  // canal a canal, com chamadas inline ao iFood/99Food (uma por conexao). A
  // transacao do recibo nao pode esperar a rede, como em "pausar todas as
  // lojas": o kernel e o `IdempotencyService.run`, aberto no servico.
  'POST /owner/stores/pause': 'owner.stores-pause',
  'POST /owner/stores/reopen': 'owner.stores-reopen',
  // A cobranca Pix entra aqui, e nao no interceptor, porque a rota tem duas
  // metades: o recibo fecha sobre a intencao duravel e o QR so e emitido no
  // PagBank DEPOIS do commit. Embrulhar o handler inteiro seria segurar banco e
  // trava da conta esperando a rede do provedor.
  'POST /payments/bills/:billId/pix-charges': 'payment.pix-charge.create',
  // A cobranca na maquininha entra aqui pela mesma divisao do Pix acima, e o
  // que fica FORA da transacao e mais caro: a fase 2 acende um aparelho e a
  // resposta dele depende de uma pessoa procurando o cartao na carteira.
  // Embrulhar o handler inteiro no interceptor seguraria a conexao do Postgres
  // e a trava da comanda por esse tempo — em toda cobranca, na hora do rush.
  'POST /payments/bills/:billId/terminal-charges':
    'payment.terminal-charge.create',
  // PK10: authoritative PSP query precedes the atomic decision; financial
  // convergence happens after commit, never with an open transaction.
  'POST /payments/charges/:id/terminal/review':
    'payment.terminal-charge.review',
  'POST /payments/charges/:id/terminal/late-payment/adopt':
    'payment.terminal-charge.late-adopt',
  'POST /payments/charges/:id/terminal/late-payment/refund':
    'payment.terminal-charge.late-refund',
  // O cartao da Point Mini NFC 2 (15/10/2026): a releitura no Mercado Pago fica
  // FORA da transacao (antes do kernel) e o registro com o comprovante fica
  // dentro. Embrulhar o handler no interceptor seguraria a conexao esperando
  // a rede do provedor.
  'POST /payments/bills/:billId/card-machine-payments':
    'payment.card-machine.register',
  // O anexo do comprovante da Mini a um registro manual (PK-30), pela mesma
  // divisao do vinculo acima: a releitura no provedor fica fora da transacao.
  'POST /payments/card-machine/inbox/:itemId/attach':
    'payment.card-machine.attach',
  // Os relatos do portal do entregador (18/09/2026): sem `user`, o controller
  // abre o kernel com o tenant da corrida, como o cancelamento pelo cliente.
  // O recibo guarda `{ ok: true }` e o replay rele a vista — ver a nota em
  // EXPECTED_UNSAFE_INVENTORY.
  'POST /public/v1/run/:token/return': 'courier-run.return',
  'POST /public/v1/run/:token/tracking': 'courier-run.tracking',
  // O recebido e a ciencia da rota atualizada (Entregas V3 5.7): a mesma
  // abertura do kernel publico das irmas acima.
  'POST /public/v1/run/:token/plan/ack': 'courier-run.plan-ack',
  'POST /public/v1/run/:token/plan/received': 'courier-run.plan-received',
  'POST /public/v1/run/:token/stops/:deliveryId/arrived': 'courier-run.arrived',
  // O codigo da porta (19/09/2026) entra pela MESMA razao das irmas acima —
  // sem `user`, o controller abre o kernel com o tenant da corrida. O que ele
  // tem a mais: o recibo pode guardar a RECUSA do digito errado, porque a
  // tentativa ja foi cobrada no banco e lancar de dentro da transacao do
  // kernel desfaria a cobranca.
  'POST /public/v1/run/:token/stops/:deliveryId/code': 'courier-run.code',
  'POST /public/v1/run/:token/stops/:deliveryId/delivered':
    'courier-run.delivered',
  'POST /public/v1/run/:token/stops/:deliveryId/payment': 'courier-run.payment',
  // As ocorrencias do portal (Entregas V3 4.5), pela mesma razao das irmas.
  'POST /public/v1/run/:token/stops/:deliveryId/incidents':
    'courier-run.incident',
  'POST /public/v1/run/:token/incidents': 'courier-run.run-incident',
  'POST /public/v1/run/:token/incidents/:incidentId/ack':
    'courier-run.incident-ack',
  'POST /public/v1/s/:storeSlug/orders': 'public-order.create',
  'POST /public/v1/s/:storeSlug/t/:trackingToken/cancel': 'public-order.cancel',
  // Loja App v5 / B3 (29/09/2026), pela MESMA abertura do kernel publico das
  // irmas acima (sem `user`; o controller abre com o tenant da loja ou da
  // corrida): a avaliacao do pedido (uso unico por ticket, agregado da nota
  // na mesma transacao), o resgate do clube (CAS de saldo + trava por conta
  // — o replay devolve o MESMO cupom em vez de debitar de novo) e o
  // consentimento do entregador (duas colunas da propria ficha).
  'POST /public/v1/s/:storeSlug/t/:trackingToken/review': 'public-order.review',
  'POST /public/v1/s/:storeSlug/me/loyalty/redeem/:rewardId': 'loyalty.redeem',
  // Loja App v5 / B2 — as tres escritas da conta do cliente abrem o kernel no
  // controller (`runCriticalPublicCommand`, `domain`) porque a rota e publica
  // sem `user` e o interceptor `http` exige identidade autenticada. Cada uma
  // e so banco: o kernel envolve a escrita inteira e o `Idempotency-Key` do
  // cliente e a chave.
  'PUT /public/v1/s/:storeSlug/me': 'customer-account.update',
  'PUT /public/v1/s/:storeSlug/me/addresses': 'customer-address.add',
  'PUT /public/v1/s/:storeSlug/me/addresses/:id': 'customer-address.update',
  'DELETE /public/v1/s/:storeSlug/me/addresses/:id': 'customer-address.remove',
  'POST /public/v1/s/:storeSlug/me/cards': 'customer-card.save',
  'DELETE /public/v1/s/:storeSlug/me/cards/:id': 'customer-card.remove',
  'POST /public/v1/run/:token/share-consent': 'courier-run.share-consent',
  // Passagem de turno: o servico abre o kernel com tenant/filial/ator,
  // grava somente { id } no recibo e rele a vista apos commit. O wrapper
  // HTTP guardaria snapshot/notas humanas no replay; nao deve envolve-lo.
  'POST /shifts/handoff': 'shift.handoff.create',
  'POST /shifts/handoff/:id/acknowledge': 'shift.handoff.acknowledge',
  'POST /stock-movements/adjustment': 'stock.adjustment',
  'POST /stock-movements/manual-in': 'stock.manual-in',
  'POST /stock-movements/manual-out': 'stock.manual-out',
  'POST /stock-movements/waste': 'stock.waste',
  // As nove rotas de integracao que chamam o provedor INLINE (10/09/2026).
  // Ficam fora do embrulho HTTP pelo mesmo motivo do Pix e da maquininha: a
  // resposta depende da rede do iFood, e a transacao do recibo nao pode ficar
  // aberta esperando por ela. A identidade e do dominio/provedor: a publicacao
  // re-le o parceiro e converge (segunda vez = UNCHANGED); disputa aceita uma
  // decisao so; codigos de coleta/entrega sao conferencias; horario e PUT da
  // semana inteira; pausa e entregador respondem com o recurso ja criado.
  'DELETE /channel-shipping/requests/:id': 'channel-shipping.cancel',
  'DELETE /integrations/connections/:publicId/merchant/interruptions/:interruptionId':
    'channel-merchant.delete-interruption',
  'POST /catalog-publication/connections/:publicId/publish':
    'catalog-publication.publish',
  'POST /channel-orders/:id/validate-pickup-code':
    'channel-order.validate-pickup-code',
  'POST /channel-orders/:id/verify-delivery-code':
    'channel-order.verify-delivery-code',
  'POST /channel-orders/disputes/:disputeId/respond':
    'channel-order.respond-dispute',
  'POST /channel-shipping/requests': 'channel-shipping.request',
  'POST /integrations/connections/:publicId/merchant/interruptions':
    'channel-merchant.create-interruption',
  'POST /integrations/connections/:publicId/merchant/menu-upload':
    'channel-merchant.menu-upload',
  'PUT /integrations/connections/:publicId/merchant/customer-requests':
    'channel-merchant.customer-requests',
  'PUT /integrations/connections/:publicId/merchant/opening-hours':
    'channel-merchant.save-opening-hours',
  // Fechar e reabrir o iFood de uma marca (05/11/2026): a mesma pausa de cima,
  // uma por loja, inline. Dentro do recibo do PATCH, o iFood lento estourava a
  // transacao, a marca voltava a ficar ligada e a pausa de 7 dias ficava la.
  'POST /v1/storefront/brands/:id/partner-stores/close':
    'storefront-brand.partner-stores-close',
  'POST /v1/storefront/brands/:id/partner-stores/reopen':
    'storefront-brand.partner-stores-reopen',
  // Pausar uma marca ou todas as lojas: chamadas inline ao parceiro, uma por
  // loja, pelo mesmo motivo de fechar o iFood da marca.
  'POST /v1/storefront/brands/:id/pause': 'storefront-brand.pause',
  'POST /v1/storefront/stores/pause': 'storefront-stores.pause',
} as const;

const MANDATED_OPERATIONAL_CONTROLLERS = new Set([
  'BarController',
  'BillsController',
  'CashRegistersController',
  'HandoffController',
  'KitchenController',
  // Pronto pelo tempo (15/11/2026): o confirmar e o +5 da Tela de Tudo.
  'OrderReadyController',
  'PublicOrderInboxController',
  'PurchaseOrdersController',
  'ShiftsController',
  'TableSessionsController',
]);

describe('HTTP idempotency route inventory', () => {
  const allRoutes = collectIdempotencyRoutes(AppModule);
  const unsafe = allRoutes.filter((route) =>
    IDEMPOTENCY_UNSAFE_METHODS.has(route.method),
  );

  it('walks the actual Nest module graph instead of a filesystem approximation', () => {
    expect(allRoutes.length).toBeGreaterThan(300);
    expect(unsafe.length).toBeGreaterThan(200);
  });

  it('never combines required kernel ownership with a skip policy', () => {
    const conflicts = unsafe
      .filter((route) => route.required && route.skip)
      .map((route) => `${route.route} (${route.controller}.${route.handler})`);

    expect(conflicts).toEqual([]);
  });

  it('rejects every unsafe route without an explicit policy', () => {
    const legacy = unsafe
      .filter((route) => !route.required && !route.skip)
      .map((route) => `${route.route} (${route.controller}.${route.handler})`);

    expect(legacy).toEqual([]);
  });

  it('keeps exceptional skips explicit and reviewable', () => {
    const skips = Object.fromEntries(
      unsafe
        .filter((route) => route.skip)
        .map((route) => [route.route, route.skip?.reason]),
    );

    expect(skips).toEqual(APPROVED_EXPLICIT_SKIPS);
    expect(
      Object.fromEntries(
        unsafe
          .filter((route) => route.skip?.reason === 'CANONICAL_DEFAULT_OFF')
          .map((route) => [
            route.route,
            route.skip!.reason === 'CANONICAL_DEFAULT_OFF'
              ? `${route.skip!.capability}:${route.skip!.activation ?? 'TRUE'}`
              : null,
          ]),
      ),
    ).toEqual(APPROVED_DEFAULT_OFF_CAPABILITIES);
    expect(
      unsafe
        .filter((route) => route.skip)
        .every(
          (route) =>
            route.skip!.justification.trim().length >= 24 &&
            !route.skip!.justification.includes('Compatibilidade legada'),
        ),
    ).toBe(true);
  });

  it('pins every unsafe route and policy so new mutations require review', () => {
    const signatures = unsafe.map((route) =>
      [
        route.route,
        route.controller,
        route.handler,
        route.required
          ? `REQUIRED:${route.required.scope}:v${route.required.receiptVersion}:${route.required.execution ?? 'domain'}`
          : route.skip
            ? `EXPLICIT_SKIP:${route.skip.reason}`
            : 'LEGACY',
      ].join('|'),
    );
    const actual = {
      total: unsafe.length,
      required: unsafe.filter((route) => route.required).length,
      explicitSkip: unsafe.filter((route) => route.skip).length,
      legacy: unsafe.filter((route) => !route.required && !route.skip).length,
      sha256: createHash('sha256').update(signatures.join('\n')).digest('hex'),
    };

    expect(actual).toEqual(EXPECTED_UNSAFE_INVENTORY);
  });

  it('keeps handoff receipts owned by their domain kernel', () => {
    for (const [path, handler, scope] of [
      ['POST /shifts/handoff', 'create', 'shift.handoff.create'],
      [
        'POST /shifts/handoff/:id/acknowledge',
        'acknowledge',
        'shift.handoff.acknowledge',
      ],
    ] as const) {
      const route = unsafe.find((entry) => entry.route === path);
      expect(route).toMatchObject({
        controller: 'HandoffController',
        handler,
        required: { scope, receiptVersion: 1, execution: 'domain' },
      });
      expect(route?.skip).toBeNull();
    }
  });

  it('wraps dish comparison selection in an HTTP transaction receipt', () => {
    const route = unsafe.find(
      (entry) => entry.route === 'POST /assistant/chat/dish-comparisons/select',
    );
    expect(route).toMatchObject({
      controller: 'AiController',
      handler: 'selectDishComparison',
      required: {
        scope: 'assistant.select-dish-comparison',
        receiptVersion: 1,
        execution: 'http',
      },
    });
    expect(route?.skip).toBeNull();
  });

  it('requires an HTTP transaction receipt for the managed iFood draft', () => {
    const route = unsafe.find(
      (entry) => entry.route === 'POST /integrations/ifood/connections',
    );
    expect(route).toMatchObject({
      controller: 'IntegrationsController',
      handler: 'createManagedIfoodConnection',
      required: {
        scope: 'integration.create-managed-ifood-connection',
        receiptVersion: 1,
        execution: 'http',
      },
    });
    expect(route?.skip).toBeNull();
  });

  it('wraps a product bulk change and its catalog intentions in one HTTP receipt', () => {
    const route = unsafe.find(
      (entry) => entry.route === 'PATCH /products/bulk',
    );
    expect(route).toMatchObject({
      controller: 'ProductsController',
      handler: 'bulkUpdate',
      required: {
        scope: 'product.bulk-update',
        receiptVersion: 1,
        execution: 'http',
      },
    });
    expect(route?.skip).toBeNull();
  });

  it('requires an HTTP transaction receipt for the iFood product links', () => {
    for (const [path, handler, scope] of [
      [
        'PUT /integrations/connections/:publicId/product-links',
        'save',
        'integration-product-links.save',
      ],
      [
        'POST /integrations/connections/:publicId/product-links/:productId/unlink',
        'unlink',
        'integration-product-links.unlink',
      ],
      [
        'POST /integrations/connections/:publicId/product-links/create-from-held',
        'createFromHeld',
        'integration-product-links.create-from-held',
      ],
    ] as const) {
      const route = unsafe.find((entry) => entry.route === path);
      expect(route).toMatchObject({
        controller: 'IntegrationProductLinksController',
        handler,
        required: { scope, receiptVersion: 1, execution: 'http' },
      });
      expect(route?.skip).toBeNull();
    }
  });

  it('wraps the ready actions of the Tudo screen in one HTTP receipt each', () => {
    // Pronto pelo tempo (15/11/2026): o pronto, a trilha e o readyToPickup do
    // iFood commitam com o recibo; o duplo toque devolve o mesmo resultado.
    for (const [path, handler, scope] of [
      [
        'PATCH /kitchen/orders/:orderId/ready',
        'confirm',
        'order-ready.confirm',
      ],
      ['PATCH /kitchen/orders/:orderId/snooze', 'snooze', 'order-ready.snooze'],
      [
        'PATCH /kitchen/orders/:orderId/snooze/undo',
        'undoSnooze',
        'order-ready.undo-snooze',
      ],
    ] as const) {
      const route = unsafe.find((entry) => entry.route === path);
      expect(route).toMatchObject({
        controller: 'OrderReadyController',
        handler,
        required: { scope, receiptVersion: 1, execution: 'http' },
      });
      expect(route?.skip).toBeNull();
    }
  });

  it('commits a catalog disposition and its audit in one HTTP receipt', () => {
    const disposition = unsafe.find(
      (entry) =>
        entry.route ===
        'POST /integrations/connections/:publicId/catalog-commands/:commandId/resolve',
    );
    expect(disposition).toMatchObject({
      controller: 'CatalogCommandResolutionController',
      handler: 'resolve',
      required: {
        scope: 'catalog-command-resolution.resolve',
        receiptVersion: 1,
        execution: 'http',
      },
    });
    expect(disposition?.skip).toBeNull();
  });

  it('shares a scope only between the JSON and SSE transports of the same chat command', () => {
    const byScope = new Map<string, string[]>();
    for (const route of unsafe) {
      if (!route.required) continue;
      const routes = byScope.get(route.required.scope) ?? [];
      routes.push(route.route);
      byScope.set(route.required.scope, routes);
    }
    const duplicates = [...byScope.entries()].filter(
      ([, routes]) => routes.length > 1,
    );

    // A reconnect/fallback changes transport, never the question identity.
    // Pin this exact pair so no unrelated command can reuse a journal scope.
    expect(duplicates).toEqual([
      [
        'assistant.ask-chat',
        ['POST /assistant/chat', 'POST /assistant/chat/stream'],
      ],
    ]);
  });

  it('requires identity for every command in the mandated operational families', () => {
    const violations = unsafe
      .filter((route) => MANDATED_OPERATIONAL_CONTROLLERS.has(route.controller))
      .filter((route) => !route.required)
      .map((route) => `${route.route} (${route.controller}.${route.handler})`);

    expect(violations).toEqual([]);
  });

  it('lets only the explicit domain-owned core bypass the HTTP transaction wrapper', () => {
    const domainOwned = Object.fromEntries(
      unsafe
        .filter(
          (route) => route.required && route.required.execution !== 'http',
        )
        .map((route) => [route.route, route.required!.scope]),
    );

    expect(domainOwned).toEqual(CRITICAL_COMMAND_ROUTES);
  });

  it('fails if any enabled critical command loses its required policy', () => {
    const actual = Object.fromEntries(
      unsafe
        .filter((route) => route.route in CRITICAL_COMMAND_ROUTES)
        .map((route) => [route.route, route.required?.scope ?? null]),
    );

    expect(actual).toEqual(CRITICAL_COMMAND_ROUTES);
  });
});
