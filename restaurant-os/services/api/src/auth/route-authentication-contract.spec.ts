import { MODULE_METADATA } from '@nestjs/common/constants';
import { APP_GUARD } from '@nestjs/core';
import { ProviderCommandType } from '@prisma/client';
import { AppModule } from '../app.module';
import { dueTransitions } from '../integrations/channel-logistics-reporter.service';
import {
  collectModuleRoutes,
  unwrapModule,
} from '../testing/module-route-graph';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { JWT_ALGORITHM, JWT_AUDIENCE, JWT_ISSUER } from './jwt.constants';

/**
 * Token interno do `@nestjs/jwt` (`JWT_MODULE_OPTIONS`). É uma string simples e
 * não é reexportada pela raiz do pacote; declará-la aqui evita depender de um
 * caminho `dist/` privado, e o teste falha alto se o valor mudar de versão.
 */
const JWT_MODULE_OPTIONS_TOKEN = 'JWT_MODULE_OPTIONS';

/**
 * O `JwtAuthGuard` é `APP_GUARD`: toda rota nasce FECHADA. Abrir exige
 * `@PublicRoute(motivo)`.
 *
 * Este contrato existe porque a garantia real não é o guard — é a revisão.
 * Um `@PublicRoute` adicionado sem que ninguém perceba tem exatamente o mesmo
 * efeito que a rota esquecida sem `@UseGuards` que existia antes. Então a
 * lista abaixo é a fronteira externa do sistema, escrita à mão: quem abrir uma
 * porta nova precisa vir aqui, escrever qual é, e explicar quem a guarda.
 *
 * NÃO percorremos o sistema de arquivos procurando `*.controller.ts` — isso
 * erraria por omissão (controller não registrado em módulo nenhum) e por
 * excesso (controller de exemplo). Percorremos o grafo de `imports` do
 * `AppModule`, que é a mesma fonte que o Nest usa para registrar as rotas.
 *
 * Essa travessia agora mora em `src/testing/module-route-graph.ts` porque o
 * inventário de autoridade (`route-authority-inventory.spec.ts`) precisa
 * EXATAMENTE do mesmo conjunto de rotas. Duas cópias divergiriam em silêncio:
 * o controller que uma delas deixasse de enxergar seria aprovado por omissão,
 * sem nenhum teste vermelho.
 */

/**
 * A fronteira externa da API. Cada linha é uma decisão consciente.
 *
 * Ao adicionar: confirme que a rota tem autenticação PRÓPRIA (chave, assinatura,
 * token de uso único) ou que não expõe absolutamente nada de nenhum tenant.
 */
// Nota: `AppController` (`GET /`) NÃO aparece aqui porque não está registrado
// em módulo nenhum — é sobra do scaffold do Nest, código morto. Deixá-lo sem
// `@PublicRoute` é deliberado: se alguém registrá-lo um dia, este contrato
// falha e obriga a decisão em vez de herdar uma aprovação antiga.
const EXPECTED_PUBLIC_ROUTES = [
  'GET /health',
  // Alias de liveness para o balanceador. Assim como `/health`, nao consulta
  // banco/fila, nao recebe identificador e nao expoe qualquer dado de tenant.
  'GET /health/live',
  'GET /health/background-jobs',
  // Identidade de release da FROTA (API + os quatro workers) numa resposta só.
  // Mesma justificativa e mesmo METRICS_TOKEN de `/health/version`, com um
  // agravante que vale escrito: aqui uma única resposta descreve a topologia
  // inteira do parque, e não a versão de um processo.
  'GET /health/fleet',
  'GET /health/operations/outbox',
  'GET /health/ready',
  // Rastreabilidade de release. Aberta ao guard de JWT porque a sonda de deploy
  // consulta antes de existir sessão, mas NÃO aberta ao mundo: exige o mesmo
  // METRICS_TOKEN do outbox, porque a versão exata em produção diz a um terceiro
  // quais vulnerabilidades conhecidas se aplicam.
  'GET /health/version',
  'GET /metrics',
  // Volta do OAuth do Mercado Pago. Quem retorna da tela do provedor nao carrega
  // sessao nossa, e por isso o que autentica e o `state` assinado por HMAC,
  // emitido na metade AUTENTICADA do fluxo (POST /payments/accounts/.../link,
  // com permissao e segundo fator) e amarrado a uma linha que nos criamos para
  // a filial em que o operador ja estava logado. Nenhum identificador de filial
  // vindo da URL e aceito — sem isso, alguem chamaria este callback com um
  // `code` proprio e a filial de outra pessoa, e passaria a receber as vendas
  // dela sem que nada parecesse errado.
  'GET /payments/accounts/mercadopago/callback',
  'GET /payments/accounts/pagbank/callback',
  'GET /v1/branches',
  'GET /v1/orders',
  'GET /v1/orders/:id',
  'GET /v1/payments',
  'GET /v1/products',
  'POST /auth/account-action/complete',
  'POST /auth/login',
  'POST /auth/logout',
  'POST /auth/mfa/login/complete',
  'POST /auth/password-reset/request',
  'POST /auth/refresh',
  // Encerra somente a sessao support curta. A autenticacao propria e o access
  // token assinado dessa mesma sessao; refresh e authVersion ficam intactos.
  'POST /auth/support/stop',
  'POST /integrations/v1/providers/:provider/connections/:publicId/events',
  'POST /payments/webhooks/pagseguro',
  // Webhook do Mercado Pago. Autentica a origem por HMAC-SHA256 sobre o
  // manifesto `id;request-id;ts` do provedor, fail-closed e SEM valvula de
  // escape — a que existe no do PagBank nasceu de uma necessidade real (o
  // sandbox dele nao assina) que aqui nao existe. O corpo nao tem autoridade:
  // ele so aponta QUAL cobranca olhar, e quem decide "pago" e a re-consulta
  // autenticada feita com a credencial DA FILIAL dona daquela cobranca.
  'POST /billing/webhooks/mercadopago',
  'POST /payments/webhooks/mercadopago',
  'POST /payments/webhooks/pagbank/:segredo',
  // Webhook do iFood. Porta SEPARADA da de cima porque o segredo é do outro
  // lado: lá a assinatura é a nossa (emitida por `rotateSecret`), aqui é a do
  // parceiro sobre o corpo cru. O que NÃO se separa é o que acontece depois —
  // o evento entra no mesmo `receiveWebhook`, com o mesmo recibo e a mesma
  // idempotência por `providerEventId`. A forma SEM publicId é a URL única
  // por app (a que o Portal do parceiro aceita): a conexão dona é resolvida
  // pelo merchantId do corpo e a assinatura conferida contra o clientSecret
  // dela; allowlist de IPs de origem antes do HMAC nas duas.
  // Webhook da 99Food: assinado pelo parceiro (didi-header-sign), fechado
  // por flag propria e indisponivel em producao.
  'POST /webhooks/providers/99food',
  'POST /webhooks/providers/ifood',
  'POST /webhooks/providers/ifood/:publicId',
  // Storefront público. Não são rotas sem guarda: o `PublicStoreGuard` toma o
  // lugar do JWT, resolvendo o slug, vinculando o tenant ao contexto e exigindo
  // isolamento estrito. O POST grava intenção numa única tabela; quem
  // materializa o pedido é o aceite autenticado do operador.
  'GET /public/v1/s/:storeSlug',
  'GET /public/v1/s/:storeSlug/menu',
  // A sessão de carrinho, separada do cabeçalho em 02/09/2026: token assinado
  // por chamada não pode viver num corpo cacheável (PUB-02). Mesmo guard e
  // mesmo teto por IP do cabeçalho; não lê nem grava dado de domínio.
  'GET /public/v1/s/:storeSlug/session',
  'GET /public/v1/s/:storeSlug/status',
  'GET /public/v1/s/:storeSlug/t/:trackingToken',
  'GET /public/v1/s/:storeSlug/t/:trackingToken/fiscal',
  // Scoped read of the same opaque order: own rating and eligibility only.
  'GET /public/v1/s/:storeSlug/t/:trackingToken/review',
  // Loja App v5 (onda 1b/B1, `public-catalog.controller.ts`) — tres LEITURAS
  // anonimas atras do mesmo `PublicStoreGuard`. As filiais irmas da rede que
  // publicam (cacheadas por tenant, coordenada so onde a filial ligou a
  // distancia), os cupons que o dono marcou como PUBLICOS (projecao fechada:
  // nunca id, teto, contador ou cota por telefone — a cotacao continua sendo a
  // unica resposta sobre um codigo digitado) e o rotulo da mesa de um token
  // opaco impresso no QR, com 404 uniforme e `no-store`.
  'GET /public/v1/s/:storeSlug/branches',
  'GET /public/v1/s/:storeSlug/coupons',
  'GET /public/v1/s/:storeSlug/table/:tableToken',
  // O MEIO A MEIO A DOIS (loja publica 2.0, prototipo v7, 19/11/2026,
  // `half-invite.controller.ts`). A pessoa A cria um convite com a primeira
  // metade, B abre o link e escolhe a segunda, e o celular de A pergunta. A
  // autorizacao e a posse de um codigo aleatorio de 8 letras que vive 30
  // minutos no Redis, com a chave presa a tenant e filial da loja resolvida
  // pelo `PublicStoreGuard`; inexistente, vencido, malformado e de outra loja
  // dao o mesmo 404. Nao toca o banco, nao cria pedido nem preco: guarda so
  // ids do catalogo. Teto por IP de 10 criacoes e 20 respostas por 10 minutos
  // (ambos falham fechado) e 120 leituras por minuto.
  'POST /public/v1/s/:storeSlug/half-invites',
  'GET /public/v1/s/:storeSlug/half-invites/:code',
  'PUT /public/v1/s/:storeSlug/half-invites/:code',
  // Telemetria anônima da loja — a rota por onde um erro no celular do cliente
  // finalmente sai do console dele. Ela NÃO lê nem grava dado de domínio e não
  // devolve corpo (204): o que entra é vocabulário fechado e campos presos por
  // expressão regular (classe de falha, classe de rota, sha do release,
  // fingerprint, degrau do funil), sem um único campo capaz de carregar
  // mensagem, nome, telefone, endereço, slug da loja ou token de
  // acompanhamento. Mesmo `PublicStoreGuard` das demais, com teto por IP.
  'POST /public/v1/s/:storeSlug/beacon',
  // Atribuicao exige o segredo de acompanhamento no corpo, consultado por hash
  // na loja/tenant/filial atuais. CAS de primeira escrita, teto de 12/min e
  // resposta generica 204; nao cria pedido nem altera pagamento ou status.
  'POST /public/v1/s/:storeSlug/marketing-attribution',
  'POST /public/v1/s/:storeSlug/orders',
  // Recibo v5 exige Bearer da conta original ou QR do atendimento original;
  // contextRef e UUID nao autorizam e este POST nunca executa dinheiro.
  'POST /public/v1/s/:storeSlug/orders/receipt',
  // Cancelamento pelo próprio cliente (§C3a) — a sétima rota anônima, e a
  // ÚNICA escrita pública que muda um registro já existente em vez de criar
  // um novo. O que a autoriza é a posse do token opaco de acompanhamento: a
  // busca é pelo SHA-256 dele com `tenantId+branchId` no `where`, e token de
  // outra loja recebe o mesmo 404 de token inexistente.
  //
  // O ALCANCE É O QUE A TORNA ACEITÁVEL: ela só age enquanto o ticket está em
  // `PENDING_REVIEW`, que é o estado em que NADA foi materializado — sem
  // `Order`, sem comanda, sem conta, sem baixa de estoque. Depois do aceite
  // ela responde 409 mandando ligar para a loja, porque a partir dali cancelar
  // é decisão de um humano do outro lado. A transição é por CAS no status, e o
  // segundo clique devolve o mesmo corpo em vez de transicionar de novo.
  'POST /public/v1/s/:storeSlug/t/:trackingToken/cancel',
  // Cotação de entrega: não grava nada e não cria pedido. Devolve taxa,
  // distância e coordenada dentro de um token assinado por HMAC, vinculado à
  // loja e válido por 30 minutos — é ele, e não o corpo da requisição, que
  // informa o preço da entrega ao POST de pedido.
  'POST /public/v1/s/:storeSlug/quote',
  // AVALIACAO DO PEDIDO pelo link (Loja App v5 / B3, 29/09/2026). Mesma
  // autoridade do cancelamento: a posse do token de acompanhamento (SHA-256
  // no banco, tenantId+branchId no where, 404 uniforme). So em pedido
  // ENTREGUE e dentro da janela da filial (409 fora); uso unico por pedido
  // por indice unico — o segundo envio devolve o primeiro; 404 quando a
  // filial nao liga avaliacoes; teto por IP + teto por hora por filial (503).
  // Devolve nota, etiquetas e pontos do clube; nunca nome, telefone ou id.
  'POST /public/v1/s/:storeSlug/t/:trackingToken/review',
  // RESGATE DO CLUBE (Loja App v5 / B3). Anonima no sentido do JWT de STAFF,
  // mas exige o Bearer opaco do CLIENTE (`StoreCustomerGuard`, sessao no
  // tenant da loja) por cima do `PublicStoreGuard`. Uso unico por resgate:
  // Idempotency-Key obrigatoria + CAS de saldo com trava consultiva por
  // conta (dois resgates simultaneos produzem UM cupom), teto por IP e por
  // conta. Devolve o codigo do cupom preso a conta e a validade.
  'POST /public/v1/s/:storeSlug/me/loyalty/redeem/:rewardId',
  // Medida de campo do navegador (RUM): LCP, INP e CLS do celular do cliente e
  // do aparelho do garçom. NÃO é escopada por loja de propósito — metade do que
  // ela mede é o painel, que não tem slug; por isso não fica sob o
  // `PublicStoreGuard` como o beacon acima. Quem a guarda é o `CsrfOriginGuard`
  // global (a origem precisa estar declarada em `PUBLIC_STORE_ORIGIN` ou em
  // `CORS_ORIGIN`/`FRONTEND_URL`) mais o teto por IP do throttler. O corpo é
  // vocabulário fechado com número de teto: app, classe de rota colapsada
  // contra lista fixa, métrica, valor, classe de rede e classe de aparelho.
  // Não lê nem grava nada — soma 1 num histograma em memória e responde 204.
  'POST /public/v1/rum',
  // O PORTAL DO ENTREGADOR (18/09/2026). Não são rotas sem guarda: o
  // `ReleaseCapabilityGuard` (COURIER_LINK, nasce desligada → 404) e o
  // `CourierLinkGuard` tomam o lugar do JWT. A credencial é o token opaco de
  // 32 bytes no CAMINHO — nunca em query — com só o hash no banco, conferido
  // em tempo constante, com prazo de 30 dias e revogação; inexistente,
  // vencido e revogado recebem o mesmo 404. Tenant e filial vêm da LINHA do
  // token (`bindCourierRunTenant`, isolamento estrito como o storefront).
  //
  // O ALCANCE É O QUE AS TORNA ACEITÁVEIS: a leitura mostra as paradas ATIVAS
  // do próprio entregador (nome, endereço e telefone do cliente, itens sem
  // preço) e o histórico dele SEM nome, telefone ou endereço. As quatro
  // escritas gravam RELATOS — chegada, "entreguei", "voltei" e posição — em
  // entregas do próprio entregador; nenhuma escreve `deliveredAt`, `settledAt`
  // nem `returnedAt`, muda `status` ou libera o entregador. A baixa (dinheiro,
  // conta) e a confirmação de retorno continuam nas rotas autenticadas.
  //
  // UM RELATO SAI DA CASA, e está escrito porque não era óbvio: "Cheguei"
  // grava `arrivedAt`, e `ChannelLogisticsReporterService` transforma esse
  // carimbo em `REPORT_ARRIVED_AT_DESTINATION`. Num pedido de canal, tocar
  // "Cheguei" neste link anônimo faz o restaurante AVISAR O CANAL EXTERNO
  // (iFood) que o entregador chegou ao cliente — e o cliente vê isso no app
  // do canal. Até 18/09/2026 `arrivedAt` só nascia dentro da baixa feita por
  // um humano autenticado; a escrita externa é desejada (a chegada é
  // exatamente o que o canal quer saber), mas deixa de ser silenciosa.
  'GET /public/v1/run/:token',
  'GET /public/v1/run/:token/stops/:deliveryId/journey',
  'POST /public/v1/run/:token/tracking',
  'POST /public/v1/run/:token/position',
  'POST /public/v1/run/:token/stops/:deliveryId/arrived',
  'POST /public/v1/run/:token/stops/:deliveryId/delivered',
  /*
   * 19/09/2026 — o codigo da porta. Rota anonima NOVA, e por isso ela esta
   * aqui com a justificativa ao lado, como o contrato exige.
   *
   * Ela nao expoe nada: recebe seis digitos e responde a MESMA vista que o
   * `GET :token` ja devolve. Quem tem o token ja ve a corrida inteira; o que
   * esta rota acrescenta e a chance de PROVAR o codigo — e a prova e cobrada
   * por um contador por entrega que falha fechado, nao pelo teto por origem.
   *
   * E ela existe separada do "Entreguei" por um motivo de kernel, nao de
   * arrumacao: o toque de entrega usa chave de idempotencia deterministica, e
   * o kernel recusa a mesma chave com corpo diferente — um digito errado
   * prenderia a entrega legitima num 409 de idempotencia.
   */
  'POST /public/v1/run/:token/stops/:deliveryId/code',
  /*
   * 28/09/2026 (Entregas V3 4.3, D2) — a correcao da declaracao da porta.
   * Rota anonima NOVA, com a justificativa ao lado: o motoboy corrige o que
   * disse na porta ("era debito") enquanto a loja nao acertou. Mesmo portal,
   * mesmos guards (`CourierLinkGuard` com o token do caminho), mesma
   * fronteira: DECLARACAO, nunca recebimento — nao grava baixa, pagamento nem
   * conta, so uma revisao nova (no maximo tres) na entrega do proprio
   * entregador, com a base conferida sob trava e recibo de idempotencia.
   */
  'POST /public/v1/run/:token/stops/:deliveryId/payment',
  'POST /public/v1/run/:token/return',
  /*
   * 28/09/2026 (Entregas V3 4.5) — as OCORRENCIAS do portal. Tres rotas
   * anonimas NOVAS, com a justificativa ao lado: o motoboy relata o problema
   * na parada ("cliente nao atende", "pagamento") ou na corrida ("pneu
   * furou"), e confirma que leu a instrucao da Central ("Entendi"). Mesmos
   * guards (`CourierLinkGuard` com o token do caminho), mesmo 404 uniforme,
   * recibo de idempotencia com chave da intencao. RELATO, nunca efeito:
   * nenhuma baixa, pagamento, estorno, estoque ou caixa — so a linha da
   * ocorrencia (vocabulario fechado, nota de ate 140 caracteres) na
   * entrega/corrida do proprio entregador. A resposta devolve a MESMA vista
   * do `GET :token`, sem dado a mais.
   */
  'POST /public/v1/run/:token/stops/:deliveryId/incidents',
  'POST /public/v1/run/:token/incidents',
  'POST /public/v1/run/:token/incidents/:incidentId/ack',
  /*
   * 28/09/2026 (Entregas V3 5.7) — o RECEBIDO e a CIENCIA da rota atualizada
   * pela loja. Duas rotas anonimas novas, com a justificativa ao lado: a tela
   * do motoboy diz "chegou ao celular" sozinha e "Entendi" num toque. Mesmos
   * guards e mesmo 404 das irmas; so carimbam a revisao em vigor da corrida
   * ATIVA do proprio entregador (outra corrida ou revisao: 409), sem
   * dinheiro, status ou dado de cliente, e sem subir a revisao do portal.
   */
  'POST /public/v1/run/:token/plan/received',
  'POST /public/v1/run/:token/plan/ack',
  /*
   * 28/09/2026 — o CANAL DE MUDANCAS do portal (Entregas V3 3.6). Long-poll
   * atras dos MESMOS guards e do MESMO 404: quem tem o token ja le a vista
   * inteira, e esta rota diz MENOS que ela — so `{ revision, serverNow }`
   * ("a sua vista mudou, releia"), nunca nome, endereco, valor ou parada. O
   * link revogado durante a espera responde o 404 do guard (a credencial e
   * relida a cada despertar e a cada 10 s). Teto proprio de 20/min, um pedido
   * segurado por vez por aparelho, e 503 com Retry-After quando a instancia
   * ja segura o maximo de esperas. GET sem efeito: nenhuma politica de
   * idempotencia.
   */
  'GET /public/v1/run/:token/changes',
  /*
   * 28/09/2026 (Entregas V3 6.6, FIN06) — o RECIBO DA CORRIDA no portal. Duas
   * leituras anonimas novas, com a justificativa ao lado: o motoboy ve, das
   * PROPRIAS corridas (a de outro entregador e o mesmo 404 da inexistente), a
   * mesma projecao canonica que a doca e o caixa leem, reduzida por
   * `toCourierView` — especie esperada, fundo, eletronicos por parada,
   * contado e diferenca, estado e a remuneracao num bloco separado. Nada de
   * operador, texto do motivo, pagamento, conta ou caixa. A lista e dos
   * ultimos 30 dias, por cursor assinado com o entregador e a janela. GET sem
   * efeito: nenhuma politica de idempotencia.
   */
  'GET /public/v1/run/:token/runs',
  'GET /public/v1/run/:token/runs/:runId/receipt',
  // CONSENTIMENTO DO ENTREGADOR para aparecer ao cliente (Loja App v5 / B3,
  // D14). Mesma porta do portal: `ReleaseCapabilityGuard` (COURIER_LINK) +
  // `CourierLinkGuard` (token opaco no caminho, hash em tempo constante,
  // tenant/filial/entregador vindos da credencial). Escreve duas colunas da
  // PROPRIA ficha (versao do aviso + instante) com Idempotency-Key; o GET le
  // o estado atual. Vive em `couriers/` porque e ato da pessoa sobre os
  // proprios dados, nao operacao de entrega.
  'GET /public/v1/run/:token/share-consent',
  'POST /public/v1/run/:token/share-consent',
  // Funil público de signup self-service (ONB-SELF-001). DEFAULT-OFF em três
  // camadas: `SELF_SIGNUP_ENABLED` nasce false, o `SelfSignupGuard` responde
  // 404 indistinguível de rota inexistente enquanto a flag não for true, e o
  // superRefine do env.schema recusa ligá-la em produção (o boot nem acontece).
  // A escrita é idempotente por `clientRequestId` (uso único no banco), tem
  // isca contra robô e teto por IP, e o handoff é o provisionamento assistido —
  // a conta só vira utilizável quando o titular consome o token de convite.
  'POST /public/v1/signup',
  // A CONTA DO CLIENTE DA LOJA (Loja App v5, onda 1b/B2, plano §3.2 e D8).
  // Nao sao rotas sem guarda: `ReleaseCapabilityGuard` (PUBLIC_CUSTOMER_LOGIN,
  // nasce desligada e so resolve `true` com captcha ativo + canal de mensagem
  // real + credencial no cofre; desligada → 404 identico a rota inexistente),
  // `PublicStoreGuard` (slug, tenant vinculado) e `StoreCustomerGuard` (o
  // setting da filial, mesmo 404; e, nas rotas `me*`/logout, o token opaco de
  // sessao do cliente — 32 bytes aleatorios, SHA-256 no banco, validade
  // absoluta + janela deslizante, revogavel; token de outra loja, revogado ou
  // vencido → 401 uniforme). O pedido do codigo responde 202 uniforme e so
  // envia com captcha aprovado, dentro dos tetos por IP/telefone/filial/
  // tenant; a verificacao consome o codigo por CAS e responde 400 uniforme.
  // Nenhuma delas le `customerPhone` como chave (S-09).
  'POST /public/v1/s/:storeSlug/auth/otp/request',
  'POST /public/v1/s/:storeSlug/auth/otp/verify',
  // Password identity is tenant-scoped, guarded by its own default-OFF flag,
  // strict CAPTCHA and quotas. Recovery tokens are hashed, scoped and single-use.
  'POST /public/v1/s/:storeSlug/auth/password/register',
  'POST /public/v1/s/:storeSlug/auth/password/login',
  'POST /public/v1/s/:storeSlug/auth/password/forgot',
  'POST /public/v1/s/:storeSlug/auth/password/reset',
  'POST /public/v1/s/:storeSlug/auth/email/verify',
  'POST /public/v1/s/:storeSlug/auth/email/resend',
  'POST /public/v1/s/:storeSlug/auth/logout',
  // Conta persistente (#405), revisadas em 02/10/2026 e registradas aqui com
  // atraso — o merge as publicou sem passar por este contrato. `email/add`
  // exige o Bearer do proprio cliente E a senha atual (teto por IP e por
  // conta). `session/refresh` e `session/logout` so operam o cookie HttpOnly
  // do dispositivo com Origin publica, Sec-Fetch-Site nao cross-site, header
  // de transporte `cookie-v1` e CSRF de duplo envio conferido contra o hash
  // no banco; refresh reusado revoga a familia. Mesma capacidade default-off
  // (PUBLIC_CUSTOMER_PASSWORD_LOGIN → 404 desligada).
  'POST /public/v1/s/:storeSlug/auth/email/add',
  'POST /public/v1/s/:storeSlug/auth/session/refresh',
  'POST /public/v1/s/:storeSlug/auth/session/logout',
  'GET /public/v1/s/:storeSlug/me',
  'GET /public/v1/s/:storeSlug/me/addresses/:id',
  'GET /public/v1/s/:storeSlug/me/orders',
  'PUT /public/v1/s/:storeSlug/me',
  'PUT /public/v1/s/:storeSlug/me/addresses',
  'PUT /public/v1/s/:storeSlug/me/addresses/:id',
  'DELETE /public/v1/s/:storeSlug/me/addresses/:id',
  // All account resources require the private customer Bearer plus branch and
  // release guards. Wallet additionally verifies email and PSP ownership; no PAN/CVV.
  'GET /public/v1/s/:storeSlug/me/loyalty',
  'GET /public/v1/s/:storeSlug/me/cards',
  'POST /public/v1/s/:storeSlug/me/cards',
  'DELETE /public/v1/s/:storeSlug/me/cards/:id',
  // Onda R1 (02/10/2026): "Excluir minha conta" (LGPD art. 18, VI). Mesmo
  // Bearer privado do cliente e os mesmos guards das rotas /me; confirmacao
  // digitada EXCLUIR, teto por IP (10/10 min) e por conta (3/h), e a mesma
  // eliminacao do encarregado (retencao legal e pedido em andamento recusam).
  'POST /public/v1/s/:storeSlug/me/erase',
] as const;

describe('contrato de autenticação das rotas', () => {
  const routes = collectModuleRoutes(AppModule);
  const publicRoutes = routes.filter(
    (route): route is (typeof routes)[number] & { publicReason: string } =>
      route.publicReason !== null,
  );

  it('registra o JwtAuthGuard como guard global', () => {
    // Sem esta linha no `AppModule`, tudo o mais neste arquivo continua verde
    // e a API inteira fica aberta: as rotas seguem "não marcadas como
    // públicas", mas não haveria nada exigindo credencial delas. É a única
    // asserção aqui que olha a ligação em vez do metadado.
    const providers: unknown = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      AppModule,
    );

    const providerList: unknown[] = Array.isArray(providers)
      ? (providers as unknown[])
      : [];
    const globalGuards = providerList
      .filter(
        (provider): provider is Record<string, unknown> =>
          !!provider &&
          typeof provider === 'object' &&
          'provide' in provider &&
          provider.provide === APP_GUARD,
      )
      .map((provider) => (provider.useClass as { name?: string })?.name);

    expect(globalGuards).toContain(JwtAuthGuard.name);
    // O protocolo marcado e recusado antes de CSRF/throttle/pipes. Este
    // guard passa sem efeito nas rotas que nao possuem metadata explicita.
    expect(globalGuards[0]).toBe('PublicOrderProtocolGuard');
  });

  it('registra o JwtModule uma única vez, com algoritmo, emissor e audiência pinados', () => {
    // O guard global acima só vale o que vale o JwtService que ele injeta.
    //
    // Um segundo `JwtModule.register({})` em qualquer módulo cria outro
    // JwtService — sem `algorithms`, sem `issuer`, sem `audience` — e, por ser
    // import do próprio módulo, ele VENCE o global do `AuthModule` para tudo
    // que é instanciado ali, inclusive o `JwtAuthGuard` daquelas rotas.
    // `app.get(JwtService)` passa a devolver o instrumento sem trava.
    //
    // Isso não é hipotético: `users`, `branches` e `tenants` carregavam esse
    // registro morto (nenhum provider deles injeta JwtService), e por causa
    // dele as duas suítes e2e de banco assinavam tokens sem `aud` — tokens que
    // a própria API recusava com 401. O CI ficou vermelho meses por isto.
    const registrations = collectJwtModuleOptions();

    expect(registrations).toHaveLength(1);
    expect(registrations[0]).toMatchObject({
      signOptions: {
        algorithm: JWT_ALGORITHM,
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      },
      verifyOptions: {
        algorithms: [JWT_ALGORITHM],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      },
    });
  });

  it('encontra o grafo de rotas do AppModule', () => {
    // Sanidade: se a travessia quebrar (mudança no Nest, módulo dinâmico novo),
    // o teste passaria vazio e daria falsa segurança. Este número é um piso,
    // não um alvo — a API tinha ~356 rotas quando o contrato foi escrito.
    expect(routes.length).toBeGreaterThan(300);
  });

  it('só expõe publicamente as rotas revisadas', () => {
    const found = publicRoutes.map((route) => route.route).sort();

    // Comparação de conjuntos inteiros, não `toContain`: pega tanto a rota
    // aberta sem revisão quanto a exceção que deixou de ser necessária e
    // ficou para trás.
    expect(found).toEqual([...EXPECTED_PUBLIC_ROUTES].sort());
  });

  it('exige justificativa descritiva em cada exceção', () => {
    for (const route of publicRoutes) {
      expect(route.publicReason.length).toBeGreaterThanOrEqual(40);
    }
  });

  it('nenhuma rota de escrita pública fica sem defesa declarada no motivo', () => {
    // Toda rota pública que MUDA estado precisa dizer, por escrito, o que a
    // autentica no lugar do JWT. Ler o motivo tem que bastar para o revisor
    // decidir — sem abrir o controller.
    const evidence =
      /assinatura|token|chave|challengeToken|refresh|isca|teto de|uso unico|re-consulta/i;

    const writes = publicRoutes.filter((route) =>
      route.route.startsWith('POST '),
    );
    expect(writes.length).toBeGreaterThan(0);

    for (const route of writes) {
      expect(evidence.test(route.publicReason)).toBe(true);
    }
  });

  /*
   * 18/09/2026 — O RELATO ANÔNIMO QUE SAI DA CASA.
   *
   * O motivo do portal dizia "escreve apenas relatos", e a frase era lida como
   * "fica no banco". Não fica: `arrivedAt` é a entrada de
   * `REPORT_ARRIVED_AT_DESTINATION`, então "Cheguei" num pedido de canal faz o
   * restaurante avisar o iFood que o entregador chegou ao cliente. É o que o
   * canal quer saber — e é justamente por ser desejado que precisa estar
   * escrito, em vez de acontecer calado atrás de um link que circula no
   * WhatsApp.
   *
   * O caso prende os DOIS lados: o texto e a ponte que o torna verdadeiro. Se
   * o relatório do canal deixar de existir, este caso manda apagar o aviso;
   * se o aviso for apagado enquanto a ponte existe, ele reprova.
   */
  it('declara que o "Cheguei" do portal pode avisar o canal externo', () => {
    const portal = publicRoutes.filter((route) =>
      route.route.includes('/public/v1/run/:token'),
    );
    expect(portal.length).toBeGreaterThan(0);

    for (const route of portal) {
      expect(route.publicReason).toMatch(/canal externo/i);
      expect(route.publicReason).toMatch(/ifood/i);
      expect(route.publicReason).toMatch(/chegou ao cliente/i);
    }

    // A ponte existe mesmo: o carimbo do portal vira comando para o parceiro.
    const since = new Date('2026-09-18T20:00:00.000Z');
    expect(
      dueTransitions(
        {
          assignedAt: null,
          dispatchedAt: null,
          arrivedAt: new Date(since.getTime() + 60_000),
        },
        since,
      ),
    ).toContain(ProviderCommandType.REPORT_ARRIVED_AT_DESTINATION);
  });
});

/**
 * Todas as opções passadas a `JwtModule.register*` alcançáveis pelo grafo de
 * `imports` do `AppModule` — uma entrada por REGISTRO, não por módulo, que é
 * exatamente o que precisa ser contado aqui.
 */
function collectJwtModuleOptions() {
  const options: unknown[] = [];
  const visited = new Set<unknown>();
  const queue: unknown[] = [AppModule];

  while (queue.length > 0) {
    const entry = queue.shift();
    const moduleClass = unwrapModule(entry);
    if (!moduleClass) continue;

    // A leitura do registro vem ANTES do corte por `visited`: todas as
    // instâncias dinâmicas do JwtModule desembrulham para a MESMA classe, e
    // cortar antes esconderia justamente o registro duplicado que procuramos.
    if ((moduleClass as { name?: string }).name === 'JwtModule') {
      const providers = (entry as { providers?: unknown[] }).providers ?? [];
      for (const provider of providers) {
        if (
          provider &&
          typeof provider === 'object' &&
          (provider as { provide?: unknown }).provide ===
            JWT_MODULE_OPTIONS_TOKEN
        ) {
          options.push((provider as { useValue?: unknown }).useValue);
        }
      }
    }

    if (visited.has(moduleClass)) continue;
    visited.add(moduleClass);

    const imports: unknown = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      moduleClass,
    );
    if (Array.isArray(imports)) {
      queue.push(...(imports as unknown[]));
    }
  }

  return options;
}
