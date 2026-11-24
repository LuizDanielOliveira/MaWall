import { writeFileSync } from 'node:fs';
import { AppModule } from '../app.module';
import { collectModuleRoutes } from '../testing/module-route-graph';
import { PERMISSION_KEYS } from './rbac-catalog';

/**
 * INVENTARIO DE AUTORIDADE, ROTA A ROTA (matriz papel x rota GLOBAL).
 *
 * O QUE FALTAVA. O sistema ja tinha DUAS provas fortes de autorizacao, e as
 * duas param antes deste ponto:
 *
 *   - `route-authentication-contract.spec.ts` prova quem esta FORA do JWT — a
 *     fronteira publica. Nada diz sobre o que a rota autenticada exige.
 *   - `role-negative-authority.spec.ts` prova o que cada PAPEL nao pode, mas
 *     sobre 6 controllers escolhidos a mao (caixa, conta, pagamento, papeis,
 *     usuarios, MP). Ela e exaustiva no eixo dos PAPEIS e estreita no eixo das
 *     ROTAS.
 *
 * No meio das duas ficavam ~450 rotas autenticadas cuja permissao nao era
 * afirmada em lugar nenhum. Trocar `@RequirePermissions('cash_register.manage')`
 * por `('cash_register.view')`, ou apagar o decorador inteiro, nao derrubava um
 * unico teste — o efeito so aparecia como "fulano conseguiu fazer X" meses
 * depois, em producao. Este arquivo fecha esse eixo: a autoridade de CADA rota
 * vira uma linha cravada, e mudar permissao passa a exigir mudar o inventario.
 *
 * COMO ESTA LISTA E HONESTA:
 *
 *  1. Ela NAO e redigitada a partir dos controllers: e comparada, como
 *     CONJUNTO INTEIRO, contra os metadados reais lidos do grafo de `imports`
 *     do `AppModule` — a mesma travessia (`src/testing/module-route-graph.ts`)
 *     que o contrato de rota publica usa. Uma copia da travessia divergiria em
 *     silencio; uma so nao pode.
 *  2. A comparacao e de igualdade de conjunto, nao `toContain`. Rota NOVA sem
 *     linha reprova, e linha que sobrou de uma rota apagada tambem.
 *  3. Alem da lista congelada, ha INVARIANTES que valem para qualquer rota
 *     futura (guard presente, vocabulario fechado, /platform sob super-admin).
 *     A lista pega a mudanca; os invariantes pegam a classe de erro.
 *
 * FORMATO DE CADA LINHA: `VERB /caminho | autoridade | guards`
 *
 *   - `autoridade` e `PUBLIC` (fora do JWT — o motivo escrito mora no contrato
 *     de rota publica), `AUTHENTICATED` (dentro do JWT e sem exigir permissao
 *     alguma — so as revisadas em `AUTHENTICATED_ONLY` podem estar assim), ou
 *     as permissoes exigidas unidas por `+` (E logico: o `PermissionGuard`
 *     exige TODAS).
 *   - `guards` lista apenas os guards ALEM da dupla de base
 *     (`JwtAuthGuard` + `PermissionGuard`), que aparecem em quase toda rota e
 *     so fariam ruido. A dupla de base nao fica sem prova: os invariantes
 *     abaixo cobram `PermissionGuard` de toda rota com permissao, e o
 *     `JwtAuthGuard` e `APP_GUARD` global — afirmado no outro contrato.
 *
 * ACHADOS DA PRIMEIRA GERACAO (29/08/2026) — revisados a mao, um a um, e
 * CRAVADOS COMO ESTAO HOJE. Cravar nao e aprovar: e impedir que o proximo
 * movimento aconteca sem que alguem leia esta linha.
 *
 *   (a) `DELETE /assistant/autopilot/emergency-stop | table.manage` — SOLTAR o
 *       trinco de emergencia da IA autonoma custa `table.manage`, a mesma
 *       permissao de editar uma mesa do salao. Quem para a IA e quem a
 *       religa deveriam pesar o mesmo que `settings.manage`; hoje nao pesam.
 *       (`core-ai/ai.controller.ts:190-193`.) Fica cravado para que subir esse
 *       degrau seja uma decisao escrita, e nao um efeito colateral.
 *   (b) `POST /assistant/recommendations/:id/apply | report.view` — aplicar
 *       uma recomendacao da IA executa uma acao de verdade sob uma permissao de
 *       LEITURA. Aqui a rota e apenas o piso: `ActionService.apply`
 *       (`core-ai/actions/action.service.ts:507`) revalida
 *       `catalog.permission` do usuario no momento da execucao, entao a
 *       autoridade real e a da acao aplicada. O irmao `dismiss` NAO revalida —
 *       e correto, porque descartar sugestao nao move nada.
 *   (c) `POST /cash-registers/:id/movements | cash_register.view` — uma rota,
 *       quatro acoes (entrada, saida, sangria, ajuste). O piso e `view` de
 *       proposito e esta escrito no controller
 *       (`cash-registers/cash-registers.controller.ts:195-206`): a autoridade
 *       de dinheiro sai do CORPO, cobrada pelo `CashMovementAuthorityGuard`
 *       conforme o tipo — foi um `@RequirePermissions` estatico que um dia fez
 *       `manage` autorizar sangria.
 *   (d) `GET /settings/regionalization | AUTHENTICATED` e
 *       `GET /feature-flags/effective | AUTHENTICATED` — as duas unicas
 *       leituras de configuracao abertas a QUALQUER sessao. Deliberadas (toda
 *       tela precisa de moeda/fuso e das flags do tenant), e por isso
 *       aparecem em `AUTHENTICATED_ONLY` com motivo escrito.
 *   (e) `POST /assistant/chat/conversations/:id/share | report.view` —
 *       compartilhar uma conversa da IA com outro usuario da filial exige so
 *       leitura de relatorio. Aceitavel porque o alvo e um usuario do mesmo
 *       tenant e o conteudo ja e visivel a quem tem `report.view`.
 *   (f) Os oito `GET /integrations/connections/:publicId/finance/*` aparecem
 *       aqui SEM `ReleaseCapabilityGuard`. Nao e esquecimento: o guard saiu da
 *       classe em 29/08/2026 (`integrations/channel-finance.controller.ts:62-79`,
 *       pela frente do iFood) porque LEITURA DE RELATORIO NAO PODE DEPENDER DE
 *       UMA CAPABILITY DE ESCRITA — `INTEGRATION_WRITES_ENABLED` nasce `false`,
 *       e na classe ela trancava oito relatorios junto com o unico POST,
 *       respondendo 404 no painel financeiro de qualquer ambiente sem escrita de
 *       integracao ligada. A exigencia continua inteira onde e verdadeira:
 *       `POST .../finance/reconciliation/on-demand | settings.manage |
 *       ReleaseCapabilityGuard`, que cria artefato do lado do parceiro.
 *       Esta linha e o motivo de o inventario existir: um afrouxamento
 *       CORRETO, que agora so acontece por escrito.
 *   (g) `PATCH /kitchen/orders/:orderId/ready`, `/snooze` e `/snooze/undo |
 *       order.view | ReadyActionAuthorityGuard` (15/11/2026, pronto pelo
 *       tempo) — confirmar o pronto do pedido e dar +5 min tem piso de
 *       LEITURA de proposito, no molde do (c). O `PermissionGuard` exige TODAS
 *       as chaves da rota, e pedir `kitchen.item.ready` + `bar.item.ready`
 *       deixaria a Cozinha sem confirmar o pedido so de cozinha. A autoridade
 *       vem em dois degraus: o `ReadyActionAuthorityGuard` cobra PELO MENOS
 *       uma das duas chaves de pronto antes do recibo (o Garcom, o "Caixa da
 *       Tela de Tudo" e o Visualizador param ali), e o servico
 *       (`kitchen/order-ready.service.ts`) cobra a chave da praca de CADA
 *       comanda viva (bar pede `bar.item.ready`; o resto, `kitchen.item.ready`).
 *       O irmao `GET /kitchen/ready-clock | order.view` so le a hora do
 *       servidor e o modo da filial, sem dado pessoal.
 *
 * NAO houve nenhuma permissao FORA do catalogo RBAC na geracao (o invariante
 * de vocabulario fechado nasceu verde) e nenhuma rota com permissao sem
 * `PermissionGuard`.
 *
 * A LISTA E VIVA, e a arvore anda. Entre a primeira geracao e o fechamento
 * desta frente, outra frente adicionou o CRUD de preco por canal
 * (`/channel-prices/...`) e moveu a capability do financeiro acima — as duas
 * mudancas apareceram como diff aqui, que e exatamente o comportamento
 * desejado. Quando este teste reprovar depois de uma mudanca consciente, o
 * conserto e reler a linha e regerar (instrucao logo abaixo), nunca apagar a
 * asserção.
 */

/** A dupla de base, omitida da coluna de guards para a lista ficar legivel. */
const BASELINE_GUARDS = new Set(['JwtAuthGuard', 'PermissionGuard']);

/**
 * Rotas autenticadas que, por decisao, NAO exigem permissao nenhuma.
 *
 * Rotas de `/platform` nao entram aqui: elas nao usam RBAC porque passam pelo
 * `SuperAdminGuard`, que e um portao mais estreito que qualquer permissao — e
 * ha invariante proprio cobrando isso de todas elas.
 */
const AUTHENTICATED_ONLY: Readonly<Record<string, string>> = {
  'GET /auth/me':
    'A propria identidade da sessao. Exigir permissao para o usuario se ver seria circular.',
  'GET /auth/mfa':
    'Estado do segundo fator DA PROPRIA conta. Quem le e o dono; nao ha alvo alheio.',
  'POST /auth/mfa/enrollment':
    'Cadastro do proprio segundo fator. Exigir permissao aqui impediria justamente quem tem menos poder de se proteger melhor.',
  'POST /auth/mfa/enrollment/confirm':
    'Confirma o cadastro do proprio segundo fator com um codigo TOTP valido — a prova esta no corpo, nao no RBAC.',
  'POST /auth/mfa/step-up':
    'E a rota que EMITE a prova de segundo fator; ela nao pode depender do que so existe depois dela.',
  'POST /auth/mfa/recovery-codes/regenerate':
    'Regenera os proprios codigos de recuperacao. O portao aqui e o StepUpGuard (segundo fator agora), nao uma permissao de cargo.',
  'DELETE /auth/mfa':
    'Desliga o proprio segundo fator, e por isso exige StepUpGuard: so quem ACABOU de provar o fator pode remove-lo.',
  'GET /settings/regionalization':
    'Contexto minimo e nao sensivel da filial (moeda, fuso, formato). Toda tela autenticada precisa dele antes de saber quem e o usuario.',
  'GET /feature-flags/effective':
    'Flags EFETIVAS do proprio tenant, resolvidas pelo tenantId da sessao. Sao o que a UI daquele usuario ja consegue ver na pratica.',
  // App do dono v2 (24/11/2026): as duas leituras de partida.
  'GET /owner/bootstrap':
    'A partida do app do dono: a propria identidade, a loja, a regionalizacao e o `can.*` derivado das permissoes REAIS. E o que diz ao app o que ele pode; exigir uma permissao aqui seria circular, como em /auth/me.',
  'GET /owner/home':
    'O inicio do app do dono, bloco a bloco com a permissao de cada um (dinheiro so com report.view, pedidos com order.view, avisos com a visibilidade da Central, lojas com settings.view); sem ela o bloco vem vazio, nunca com o dado de outro cargo.',
};

/**
 * A UNICA rota fora de `/platform` que eleva para super-admin.
 *
 * Impersonacao nasce de uma sessao normal e por isso nao mora sob o prefixo —
 * mas e a mais poderosa do sistema. Fica nomeada aqui para que uma SEGUNDA
 * rota assim nao apareca sem revisao.
 */
const SUPER_ADMIN_OUTSIDE_PLATFORM = ['POST /auth/impersonate'];

/**
 * INVENTARIO CONGELADO. Gerado em 29/08/2026 a partir da main e revisado linha
 * a linha (ver ACHADOS acima). Mudar qualquer permissao ou guard de qualquer
 * rota obriga a mudar a linha correspondente aqui.
 *
 * COMO ATUALIZAR, quando a mudanca for consciente:
 *
 *   ROUTE_AUTHORITY_INVENTORY_PRINT=1 pnpm exec jest src/auth/route-authority-inventory
 *
 * Ele imprime a lista NOVA, ja no formato deste arquivo, pronta para colar.
 * Nao existe modo que atualize sozinho, e isso e deliberado: o valor inteiro
 * deste arquivo esta em alguem LER a linha que mudou. Um `--update-snapshot`
 * aqui transformaria uma revisao de autorizacao numa tecla.
 *
 * (Quando o teste reprova sem a variavel, o diff do Jest ja mostra linha a
 * linha o que entrou e o que saiu — costuma bastar.)
 */
const ROUTE_AUTHORITY_INVENTORY: readonly string[] = [
  // 23/09/2026: setup/diagnostico nao dependem de habilitar escrita externa.
  // RBAC e StepUp permanecem. As rotas de pedido acrescentam o guard do grant
  // por fonte; emitir/revogar esse grant exige SuperAdmin + StepUp. O cadastro
  // gerenciado novo cria somente DRAFT e nao prova posse comercial da loja.
  'DELETE /assistant/autopilot/emergency-stop | table.manage | ReleaseCapabilityGuard',
  'DELETE /assistant/chat/conversations/:id/share/:targetUserId | report.view | ReleaseCapabilityGuard',
  'DELETE /assistant/chat/requests/:requestId | report.view | ReleaseCapabilityGuard',
  'DELETE /assistant/memory/:id | settings.manage | ReleaseCapabilityGuard',
  'DELETE /auth/mfa | AUTHENTICATED | StepUpGuard',
  'DELETE /channel-prices/connections/:publicId/products/:productId | menu.manage+product.view',
  'DELETE /channel-shipping/requests/:id | delivery.manage | ReleaseCapabilityGuard',
  // 30/08/2026 — ELIMINACAO do dado pessoal do ENTREGADOR, que na pratica e
  // ANONIMIZACAO: `DeliveryOrder.courierId` aponta para a ficha e apagar
  // deixaria toda entrega orfa. Por isso o caminho e `:id/personal-data` e nao
  // `:id` — a URL promete o que o servidor cumpre.
  //
  // SEM `ReleaseCapabilityGuard`, e essa e a diferenca deliberada para as
  // irmas de `/delivery/**` logo acima: aquelas estao sob `DELIVERY_ENABLED`,
  // e um direito de titular nao pode ser desligado junto com um produto. No
  // dia em que a entrega for desativada numa conta, o dado do entregador
  // continua guardado — a porta para pedir copia ou eliminacao nao pode ter
  // fechado junto.
  'DELETE /couriers/:id/personal-data | delivery.courier.manage',
  // 29/08/2026 — ELIMINACAO de dado pessoal (LGPD art. 18, VI). `customer.manage`
  // e a mesma permissao de editar a ficha, e a decisao e deliberada: quem pode
  // corrigir o cadastro de uma pessoa e quem responde por ele. O que separa uma
  // edicao de uma eliminacao aqui nao e outra permissao — e a confirmacao
  // digitada com o nome exato do titular e a trilha nominal que sobra.
  'DELETE /customers/:id | customer.manage',
  // 16/10/2026, nota fiscal F1 (cadastro fiscal): sem permissao nova. A aba
  // Nota fiscal mora em Configuracoes, entao `settings.view` le e
  // `settings.manage` grava; o CEP do emitente e `settings.manage` porque so
  // serve para preencher o cadastro. Sem segundo fator: nada aqui move
  // dinheiro nem liga a nota (ligar e do assistente do F6, no teto D9).
  'DELETE /fiscal/products/:productId/codes | settings.manage',
  'DELETE /integrations/connections/:publicId/merchant/interruptions/:interruptionId | settings.manage | ReleaseCapabilityGuard',
  'DELETE /partner-applications/:applicationId/credentials/:credentialId | settings.manage | StepUpGuard',
  'DELETE /payments/terminals/:publicId | settings.manage',
  'DELETE /payments/terminals/orders/:publicId | settings.manage',
  // Loja App v5 / B2 — a conta do cliente da loja. `PUBLIC` porque a
  // credencial nao e JWT: capacidade de release (nasce desligada → 404), slug
  // da loja, setting da filial e o token opaco de sessao do cliente (401
  // uniforme), mais o teto POR CONTA em cima do teto por IP.
  'DELETE /public/v1/s/:storeSlug/me/addresses/:id | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'DELETE /public/v1/s/:storeSlug/me/cards/:id | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'DELETE /tables/:id | table.manage',
  // 30/08/2026 — ELIMINACAO do dado pessoal do FUNCIONARIO, tambem por
  // anonimizacao: `AuditLog.userId` aponta para a linha e apagar destruiria a
  // AUTORIA de todo movimento de dinheiro registrado por essa pessoa.
  //
  // `StepUpGuard` aqui e a diferenca para a rota do cliente: esta e
  // irreversivel E tira alguem do ar no meio de um expediente. As irmas de
  // `/users/**` que reduzem acesso (`deactivate`, `block`) ja exigem step-up;
  // seria incoerente que a unica sem volta nao exigisse.
  'DELETE /users/:id/personal-data | user.manage | StepUpGuard',
  // Loja App v5 / B2 — LGPD da conta do cliente da loja: `customer.manage` nas
  // quatro rotas (busca exata e exportacao inclusive), como `customers/:id/
  // personal-data`. Tenant-wide por desenho: a conta nao tem filial.
  'DELETE /v1/storefront/accounts/:id | customer.manage',
  'DELETE /v1/storefront/banners/:id | branch.manage',
  'DELETE /v1/storefront/config/opening-exceptions/:date | branch.manage',
  // Clube de pontos (Loja App v5 / B3): programa da REDE — `tenant.manage`,
  // nunca `branch.manage` (D7 rev): um gerente de filial nao muda a economia
  // de pontos de todas as filiais.
  'DELETE /v1/storefront/loyalty/rewards/:id | tenant.manage',
  'DELETE /v1/storefront/stories/:id | branch.manage',
  'GET /alerts/push/devices | alert.view',
  'GET /alerts/push/public-key | alert.view',
  'GET /assistant/autopilot | report.view | ReleaseCapabilityGuard',
  'GET /assistant/briefing | report.view | ReleaseCapabilityGuard',
  'GET /assistant/chat/capabilities | report.view | ReleaseCapabilityGuard',
  'GET /assistant/chat/conversations/:id/attachments/:ref | report.view+settings.manage | ReleaseCapabilityGuard',
  'GET /assistant/chat/conversations/:id/messages | report.view | ReleaseCapabilityGuard',
  'GET /assistant/chat/conversations/:id/summary | report.view | ReleaseCapabilityGuard',
  'GET /assistant/chat/history | report.view | ReleaseCapabilityGuard',
  'GET /assistant/chat/requests/:requestId/progress | report.view | ReleaseCapabilityGuard',
  'GET /assistant/eval | report.view | ReleaseCapabilityGuard',
  'GET /assistant/feedback/review-queue | report.view+settings.manage | ReleaseCapabilityGuard',
  'GET /assistant/interventions | report.view | ReleaseCapabilityGuard',
  'GET /assistant/labor-plan | report.view | ReleaseCapabilityGuard',
  'GET /assistant/learning | report.view | ReleaseCapabilityGuard',
  'GET /assistant/memory | report.view | ReleaseCapabilityGuard',
  'GET /assistant/recommendations | report.view | ReleaseCapabilityGuard',
  'GET /audit-logs | audit.view',
  'GET /auth/me | AUTHENTICATED',
  'GET /auth/mfa | AUTHENTICATED',
  'GET /auth/step-up/approvers | bill.discount.apply',
  'GET /bar/tickets | bar.queue.view',
  'GET /bar/tickets/:id | bar.queue.view',
  'GET /bills | bill.view',
  'GET /bills/:id | bill.view',
  'GET /bills/outstanding | bill.view',
  'GET /bills/session/:tableSessionId | bill.view',
  'GET /brain | report.view | ReleaseCapabilityGuard',
  'GET /brain/agents | report.view | ReleaseCapabilityGuard',
  'GET /brain/autonomy | report.view | ReleaseCapabilityGuard',
  'GET /brain/benchmark | report.view | ReleaseCapabilityGuard',
  'GET /brain/council | report.view | ReleaseCapabilityGuard',
  'GET /brain/daily | report.view | ReleaseCapabilityGuard',
  'GET /brain/economics | report.view | ReleaseCapabilityGuard',
  'GET /brain/episodes | report.view | ReleaseCapabilityGuard',
  'GET /brain/forecast | report.view | ReleaseCapabilityGuard',
  'GET /brain/hypotheses | report.view | ReleaseCapabilityGuard',
  'GET /brain/initiative | report.view | ReleaseCapabilityGuard',
  'GET /brain/learning | report.view | ReleaseCapabilityGuard',
  'GET /brain/memory/recall | report.view | ReleaseCapabilityGuard',
  'GET /brain/menu | report.view | ReleaseCapabilityGuard',
  'GET /brain/metacognition | report.view | ReleaseCapabilityGuard',
  'GET /brain/profile | report.view | ReleaseCapabilityGuard',
  'GET /brain/state | report.view | ReleaseCapabilityGuard',
  'GET /brain/stock | report.view | ReleaseCapabilityGuard',
  'GET /branches | branch.manage',
  'GET /branches/current | system.access',
  'GET /cash-registers | cash_register.view',
  'GET /cash-registers/:id | cash_register.view',
  'GET /cash-registers/:id/summary | cash_register.view',
  'GET /cash-registers/current | cash_register.view',
  'GET /cash-registers/pending-bills | cash_register.view',
  'GET /cash-registers/unlinked-payments | cash_register.view',
  'GET /cash-registers/wallet | cash_register.view',
  'GET /catalog-import/connections/:publicId/preview | product.view+settings.view',
  'GET /catalog-publication/connections/:publicId/preview | product.view+settings.view | ReleaseCapabilityGuard',
  'GET /categories | product.view',
  'GET /categories/:id | product.view',
  'GET /channel-orders/:id/cancellation-reasons | order.item.cancel | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'GET /channel-orders/:id/logistics | order.view | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'GET /channel-orders/:id/tracking | order.view | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'GET /channel-orders/awaiting | order.view | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'GET /channel-orders/disputes | order.view | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'GET /channel-orders/menu-stock-diagnosis | product.view+inventory.view',
  'GET /channel-prices/connections/:publicId | product.view+settings.view',
  'GET /channel-reviews | report.view | ReleaseCapabilityGuard',
  'GET /channel-reviews/:id/partner | report.view | ReleaseCapabilityGuard',
  'GET /channel-reviews/live | report.view | ReleaseCapabilityGuard',
  'GET /channel-reviews/live/:externalId | report.view | ReleaseCapabilityGuard',
  'GET /channel-shipping/external-order/:deliveryOrderId | delivery.view | ReleaseCapabilityGuard',
  'GET /channel-shipping/requests/:deliveryOrderId | delivery.view | ReleaseCapabilityGuard',
  'GET /commercial/entitlements | settings.manage',
  'GET /commercial/subscription | settings.manage',
  'GET /commercial/usage | settings.manage',
  // 30/08/2026 — ACESSO e PORTABILIDADE do ENTREGADOR (art. 18, II e V).
  // `delivery.courier.manage` e nao `delivery.view`, pelo mesmo argumento da
  // rota do cliente: `view` opera a lista na tela, a exportacao produz um
  // documento que sai do sistema.
  //
  // NAO EXISTE `me` AQUI, e a ausencia continua sendo decisao: a ficha do
  // entregador nao tem senha, e o link de corrida (`CourierRunToken`, com
  // escritor desde 18/09/2026 — `CourierLinkService`) e uma credencial de
  // RELATO da rota, nao de exercicio de direitos do titular: circula em
  // WhatsApp e vive 30 dias, e um documento com tudo o que o sistema sabe da
  // pessoa nao pode sair por ele. Este e o caminho OPERADO PELO RESTAURANTE,
  // e a trilha registra quem executou.
  'GET /couriers/:id/personal-data | delivery.courier.manage',
  'GET /customers | customer.view',
  'GET /customers/:id | customer.view',
  'GET /customers/:id/history | customer.view',
  'GET /customers/:id/notes | customer.view',
  // 29/08/2026 — ACESSO e PORTABILIDADE (art. 18, II e V). `customer.manage` e
  // NAO `customer.view` como as quatro linhas acima: `view` e a permissao de
  // quem atende o salao e mostra um cliente por vez na tela; esta rota produz um
  // documento com tudo que o sistema sabe sobre uma pessoa — reservas, visitas,
  // enderecos de entrega, anotacoes internas da equipe — que sai do sistema e
  // passa a viver no computador de alguem.
  'GET /customers/:id/personal-data | customer.manage',
  'GET /delivery/config | delivery.view | ReleaseCapabilityGuard',
  'GET /delivery/couriers | delivery.view | ReleaseCapabilityGuard',
  // 18/09/2026 — O LINK DO ENTREGADOR. Ver o estado do link e `delivery.view`,
  // como a ficha; o token NUNCA sai daqui, so `active`/`expiresAt`/`sentAt`.
  // A capacidade `COURIER_LINK` esta no metodo e vence a da classe: portal
  // desligado, as tres rotas do link somem (404) sem tocar nas outras.
  'GET /delivery/couriers/:id/link | delivery.view | ReleaseCapabilityGuard',
  'GET /delivery/couriers/summary | delivery.view | ReleaseCapabilityGuard',
  // 27/09/2026 — O RECIBO DA CORRIDA NO CAIXA (Entregas V3 6.2, P3). O MESMO
  // historico e o MESMO recibo da operacao (uma leitura so,
  // `DeliveryRunReceiptService`), por `cash_register.view`: quem confere o
  // caixa le o recolhimento sem precisar ver o mapa. Duas rotas, e nao uma com
  // "uma OU outra", porque `PermissionGuard` exige TODAS as chaves listadas.
  // Moram em `DeliveryController` porque um controller de caixa importando o
  // modulo de entregas fecharia o ciclo Delivery -> Bills -> CashRegisters.
  'GET /delivery/finance/runs | cash_register.view | ReleaseCapabilityGuard',
  'GET /delivery/finance/runs/:runId/receipt | cash_register.view | ReleaseCapabilityGuard',
  // 28/09/2026 (Entregas V3 4.5) — as OCORRENCIAS na Central. Ler a lista e o
  // detalhe e `delivery.view`, como o mapa: estado do problema, a conversa
  // curta e a instrucao — nunca telefone, endereco ou link do portal.
  'GET /delivery/incidents | delivery.view | ReleaseCapabilityGuard',
  'GET /delivery/incidents/:incidentId | delivery.view | ReleaseCapabilityGuard',
  'GET /delivery/isochrone | delivery.view | ReleaseCapabilityGuard',
  'GET /delivery/location | delivery.view | ReleaseCapabilityGuard',
  // 29/09/2026 (Entregas V3, V2-P23) — as coordenadas das pernas por
  // referencia, a outra metade de `map-snapshot?geometry=ref`. `delivery.view`,
  // como o mapa, e escopada pela filial do token: a referencia de outra filial
  // nao e achada. So coordenadas de rota — nenhum dado de cliente.
  'GET /delivery/map-geometry | delivery.view | ReleaseCapabilityGuard',
  'GET /delivery/map-snapshot | delivery.view | ReleaseCapabilityGuard',
  'GET /delivery/overview | delivery.view | ReleaseCapabilityGuard',
  // 26/09/2026 — A CORRIDA. Ler a ficha (resumo do recolhimento: especie
  // esperada, eletronicos, pendencias) e o recibo e `delivery.view`, como o
  // mapa: sao leituras de estado, e o valor do codigo da porta nao sai delas.
  // 27/09/2026 (Entregas V3 6.2) — o HISTORICO de corridas tambem: uma linha
  // por corrida, sem paradas nem dado de cliente, e a busca e por codigo.
  'GET /delivery/runs | delivery.view | ReleaseCapabilityGuard',
  'GET /delivery/runs/:runId | delivery.view | ReleaseCapabilityGuard',
  'GET /delivery/runs/:runId/receipt | delivery.view | ReleaseCapabilityGuard',
  // 26/09/2026 — SINAPSE CHEGADA. Ler o plano de saidas e `delivery.view`,
  // como o mapa: e leitura de estado (ids de parada e horas), sem nome,
  // telefone nem endereco. A capability e a do modulo de entregas.
  // 28/09/2026 (Entregas V3 8.3) — a configuracao da Sinapse da filial: modo
  // efetivo, as tres camadas e as regras de espera. Leitura como a doca.
  'GET /delivery/sinapse/config | delivery.view | ReleaseCapabilityGuard',
  'GET /delivery/sinapse/departures | delivery.view | ReleaseCapabilityGuard',
  // 28/09/2026 (Entregas V3 8.8) — o resumo do resultado das sugestoes de
  // saida: so agregados (seguido, erros por base, P80), nenhuma linha.
  'GET /delivery/sinapse/outcomes/summary | delivery.view | ReleaseCapabilityGuard',
  // 28/09/2026 (Entregas V3 8.5) — embalagens e regras de qualidade da
  // filial, com os nomes das categorias e produtos para escolher o alvo.
  // Leitura como a doca: regra operacional, sem dado de cliente.
  'GET /delivery/sinapse/quality | delivery.view | ReleaseCapabilityGuard',
  'GET /delivery/summary | delivery.view | ReleaseCapabilityGuard',
  'GET /documents/bar-ticket/:ticketId | document.print_bar',
  'GET /documents/bar-ticket/:ticketId/escpos | document.print_bar',
  'GET /documents/bills/:billId/final-bill | document.print_bill',
  'GET /documents/bills/:billId/final-bill/escpos | document.print_bill',
  'GET /documents/bills/:billId/pre-bill | document.print_bill',
  'GET /documents/bills/:billId/pre-bill/escpos | document.print_bill',
  'GET /documents/cash-registers/:id/summary | document.print_cash',
  'GET /documents/cash-registers/:id/summary/escpos | document.print_cash',
  'GET /documents/kitchen-ticket/:ticketId | document.print_kitchen',
  'GET /documents/kitchen-ticket/:ticketId/escpos | document.print_kitchen',
  'GET /documents/nfce/:documentId | document.print_bill',
  'GET /documents/nfce/:documentId/escpos | document.print_bill',
  'GET /documents/order-receipt/:orderId | document.print_bill',
  'GET /documents/order-receipt/:orderId/escpos | document.print_bill',
  'GET /documents/payments/:paymentId/receipt | document.print_bill',
  'GET /documents/payments/:paymentId/receipt/escpos | document.print_bill',
  'GET /documents/production-print/dispatches | document.view',
  'GET /documents/purchase-orders/:id | document.print_purchase_order',
  'GET /documents/purchase-orders/:id/escpos | document.print_purchase_order',
  'GET /documents/reports/daily | document.print_report',
  // 29/08/2026 — VIGIA do feed de impressao automatica. `order.view` e a
  // MESMA permissao do feed que estas rotas observam
  // (`GET /orders/auto-print-candidates`): quem nao pode ler as comandas
  // candidatas nao pode declarar que as esta imprimindo, nem perguntar quem
  // esta. Nao ha permissao nova, e de proposito — inventar uma faria a
  // impressao parar para quem imprime hoje.
  'GET /edge-print/watch/status | order.view',
  'GET /feature-flags/effective | AUTHENTICATED',
  'GET /fiscal/alerts | settings.view',
  'GET /fiscal/bills/:billId/document | bill.view',
  'GET /fiscal/codes | settings.view',
  'GET /fiscal/company-lookup/:cnpj | settings.manage',
  'GET /fiscal/documents | settings.view',
  'GET /fiscal/documents.csv | settings.view',
  'GET /fiscal/documents.zip | settings.view',
  'GET /fiscal/number-voids | settings.view',
  'GET /fiscal/number-voids/:id/xml | settings.view',
  'GET /fiscal/postal-codes/:postalCode | settings.manage',
  'GET /fiscal/products/:productId/codes | settings.view',
  'GET /fiscal/profile | settings.view',
  'GET /fiscal/readiness | settings.view',
  'GET /floor-maps/:id | floor_map.view',
  'GET /floor-maps/:id/studio | floor_map.view',
  'GET /floor-maps/active | floor_map.view',
  'GET /forensics/session/:tableSessionId | report.view',
  'GET /forensics/timeline/:correlationId | report.view',
  'GET /health | PUBLIC',
  'GET /health/background-jobs | PUBLIC',
  'GET /health/fleet | PUBLIC',
  'GET /health/live | PUBLIC',
  'GET /health/operations/outbox | PUBLIC',
  'GET /health/ready | PUBLIC',
  'GET /health/version | PUBLIC',
  'GET /idempotency/commands/ambiguous | settings.manage',
  'GET /impact/cockpit | report.view',
  'GET /ingredients | inventory.view',
  'GET /ingredients/:id | inventory.view',
  'GET /integrations/connections | settings.manage',
  'GET /integrations/connections/:publicId/authority | settings.view | ReleaseCapabilityGuard',
  'GET /integrations/connections/:publicId/catalog-commands/unresolved | settings.manage+product.view | ReleaseCapabilityGuard',
  'GET /integrations/connections/:publicId/commands | settings.manage',
  'GET /integrations/connections/:publicId/finance/anticipations | report.view',
  'GET /integrations/connections/:publicId/finance/events | report.view',
  'GET /integrations/connections/:publicId/finance/reconciliation | report.view',
  'GET /integrations/connections/:publicId/finance/reconciliation/on-demand | report.view',
  'GET /integrations/connections/:publicId/finance/reconciliation/on-demand/:requestId | report.view',
  'GET /integrations/connections/:publicId/finance/sales | report.view',
  'GET /integrations/connections/:publicId/finance/sales.csv | report.view+report.export',
  'GET /integrations/connections/:publicId/finance/settlements | report.view',
  'GET /integrations/connections/:publicId/merchant/authorization-url | settings.manage | ReleaseCapabilityGuard',
  'GET /integrations/connections/:publicId/merchant/interruptions | settings.view | ReleaseCapabilityGuard',
  'GET /integrations/connections/:publicId/merchant/menu-upload | settings.view | ReleaseCapabilityGuard',
  'GET /integrations/connections/:publicId/merchant/menu-upload/:taskId | settings.view | ReleaseCapabilityGuard',
  'GET /integrations/connections/:publicId/merchant/opening-hours | settings.view | ReleaseCapabilityGuard',
  'GET /integrations/connections/:publicId/merchant/profile | settings.view | ReleaseCapabilityGuard',
  'GET /integrations/connections/:publicId/merchant/status | settings.view | ReleaseCapabilityGuard',
  'GET /integrations/connections/:publicId/misuse | settings.view | ReleaseCapabilityGuard',
  'GET /integrations/connections/:publicId/product-links | settings.manage | ReleaseCapabilityGuard',
  'GET /integrations/connections/:publicId/receipts | settings.manage',
  'GET /integrations/connections/:publicId/reconciliation/issues | settings.manage',
  'GET /integrations/connections/:publicId/reconciliation/mapping-suggestions | settings.manage',
  'GET /integrations/connections/:publicId/runs | settings.manage',
  'GET /integrations/data-health | settings.manage',
  'GET /integrations/ifood/onboarding | settings.manage',
  'GET /integrations/mapping-targets/:entityType | settings.manage',
  'GET /integrations/ninetynine-food/onboarding | settings.manage',
  'GET /integrations/providers | settings.manage',
  'GET /integrations/readiness | settings.view',
  'GET /kitchen-stations | product.view',
  'GET /kitchen-stations/:id | product.view',
  // 26/09/2026 — SINAPSE CHEGADA: a dica de "pronto ate quando" para a
  // cozinha custa a mesma permissao da fila do KDS. Sob `ReleaseCapabilityGuard`
  // (DELIVERY_ENABLED) porque deriva do plano de entregas.
  'GET /kitchen/departure-hints | kitchen.queue.view | ReleaseCapabilityGuard',
  'GET /kitchen/ranking | kitchen.queue.view',
  // 15/11/2026 — pronto pelo tempo: a hora do servidor e o modo do pronto da
  // filial, para a Tela de Tudo (ver o achado (g)).
  'GET /kitchen/ready-clock | order.view',
  'GET /kitchen/tickets | kitchen.queue.view',
  'GET /kitchen/tickets/:id | kitchen.queue.view',
  'GET /marketing/campaigns | branch.manage+product.view',
  'GET /marketing/campaigns/:id | branch.manage+product.view',
  'GET /marketing/campaigns/:id/results | branch.manage+product.view+report.view',
  'GET /marketing/context | branch.manage+product.view',
  'GET /metrics | PUBLIC',
  'GET /modifier-groups | product.view',
  'GET /modifier-groups/:id | product.view',
  'GET /onboarding/current | settings.manage',
  'GET /operational-alerts | alert.view',
  'GET /operational-alerts/:id/context | alert.view',
  'GET /operational-alerts/assignable-users | alert.manage',
  'GET /operational-alerts/summary | alert.view',
  'GET /operational-load/current | kitchen.queue.view',
  'GET /operational-load/history | report.view',
  'GET /orders | order.view',
  'GET /orders/:id | order.view',
  'GET /orders/auto-print-candidates | order.view',
  'GET /orders/auto-print-receipts | order.view',
  'GET /orders/customer-suggestions | order.create',
  'GET /orders/intake-context | order.create',
  'GET /orders/projection/consistency | order.view',
  'GET /orders/projection/session/:tableSessionId | order.view',
  'GET /orders/session/:tableSessionId | order.view',
  'GET /orders/summary | order.view',
  // App do dono v2 (24/11/2026): partida e inicio de qualquer sessao (o corpo
  // e recortado por permissao no servico); lojas com a autoridade do
  // `overview` da central por loja.
  'GET /owner/bootstrap | AUTHENTICATED',
  'GET /owner/home | AUTHENTICATED',
  'GET /owner/stores | settings.view',
  'GET /partner-applications | settings.manage',
  'GET /payments/accounts/mercadopago | settings.view',
  'GET /payments/accounts/mercadopago/callback | PUBLIC',
  'GET /payments/accounts/pagbank | settings.view',
  'GET /payments/accounts/pagbank/callback | PUBLIC',
  'GET /payments/accounts/routing | settings.view',
  // 15/10/2026: o cartao da Point Mini NFC 2 (maquininha nao integrada). As
  // duas leituras e o registro com comprovante usam a chave de quem anota
  // "debito na maquininha" a mao: vincular so prova o que ja se podia anotar.
  'GET /payments/bills/:billId/card-machine-candidates | bill.payment.register',
  'GET /payments/card-machine/availability | bill.payment.register',
  // 16/10/2026 (PK-30): a caixa de entrada da Point Mini. A leitura e o
  // vinculo usam a chave de quem anota "debito na maquininha"; a especificacao
  // tambem admite `cash_register.view` (OU), que o guard so conhecendo E nao
  // expressa: pendencia registrada, a chave aqui e a do registro.
  'GET /payments/card-machine/inbox | bill.payment.register',
  'GET /payments/charges | bill.payment.register',
  'GET /payments/charges/:id | bill.payment.register',
  'GET /payments/charges/:id/terminal | bill.payment.register',
  // 26/09/2026: conciliacao D+1 do relatorio de liberacoes do Mercado Pago.
  // As tres leituras (por dia, lista de imports, um import com as linhas)
  // sao `settings.view`, a mesma chave da aba Recebimento onde moram — quem
  // ve a conta que recebe ve como cada dia fechou. Nenhuma devolve dado de
  // pagador: as tabelas nao o tem por desenho (allowlist do parser).
  'GET /payments/settlements/mercadopago/days | settings.view',
  'GET /payments/settlements/mercadopago/imports | settings.view',
  'GET /payments/settlements/mercadopago/imports/:id | settings.view',
  'GET /payments/terminal-charges/live | bill.payment.register',
  'GET /payments/terminals | settings.view',
  'GET /payments/terminals/orders | settings.view',
  'GET /payments/terminals/orders/available | bill.payment.register',
  'GET /permissions | role.view',
  'GET /platform/background-jobs/dead-letter | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/background-jobs/dead-letter/:id/preview | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/background-jobs/dead-letter/summary | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/commercial/plans | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/outbox/dead-letter | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/overview | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/provision-runs/:onboardingRunId | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/tenants | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/tenants/:id | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/tenants/:id/lifecycle | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/tenants/:tenantId/branches/:branchId/terminal-orders-grants | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/tenants/:tenantId/commercial/billing | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/tenants/:tenantId/commercial/subscription | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/tenants/:tenantId/commercial/usage | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/tenants/:tenantId/integrations/data-health | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/tenants/:tenantId/integrations/ifood-production-grants | AUTHENTICATED | SuperAdminGuard',
  'GET /platform/tenants/:tenantId/onboarding | AUTHENTICATED | SuperAdminGuard',
  'GET /products | product.view',
  'GET /products/:id | product.view',
  'GET /products/:id/modifier-groups | product.view',
  'GET /products/:id/recipe | inventory.view',
  // 18/09/2026 — O PORTAL DO ENTREGADOR. PUBLIC porque o motoboy nao tem
  // conta; o que autentica e o token opaco no CAMINHO, conferido pelo
  // `CourierLinkGuard` (hash, tempo constante, prazo, revogacao) DEPOIS de o
  // `ReleaseCapabilityGuard` ter conferido `COURIER_LINK` — desligada, a rota
  // some antes de ler o token. Le a corrida do PROPRIO entregador e o
  // historico dele sem nome, telefone ou endereco de cliente.
  'GET /public/v1/run/:token | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  // 28/09/2026 — o canal de mudancas do mesmo portal (Entregas V3 3.6): os
  // MESMOS dois guards, e o corpo e so `{ revision, serverNow }`.
  'GET /public/v1/run/:token/changes | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  // 28/09/2026 — o recibo da corrida no portal (Entregas V3 6.6, FIN06): os
  // MESMOS dois guards; o servico filtra pelo entregador do token (a corrida
  // de outro e 404) e devolve a reducao do entregador (`toCourierView`).
  'GET /public/v1/run/:token/runs | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  'GET /public/v1/run/:token/runs/:runId/receipt | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  // Consentimento do entregador para aparecer ao cliente (B3, D14): mesma
  // porta do portal, no modulo `couriers`.
  'GET /public/v1/run/:token/share-consent | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  'GET /public/v1/run/:token/stops/:deliveryId/journey | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  'GET /public/v1/s/:storeSlug | PUBLIC | PublicStoreGuard',
  'GET /public/v1/s/:storeSlug/branches | PUBLIC | PublicStoreGuard',
  'GET /public/v1/s/:storeSlug/coupons | PUBLIC | PublicStoreGuard',
  // Loja publica 2.0 (prototipo v7, 19/11/2026): o meio a meio a dois. Posse
  // do codigo de 8 letras (30 min, chave presa a tenant e filial no Redis).
  'GET /public/v1/s/:storeSlug/half-invites/:code | PUBLIC | PublicStoreGuard',
  // Loja App v5 / B2 — leituras da conta do cliente (perfil, um endereco
  // inteiro, "meus pedidos" pelo vinculo da conta e nunca pelo telefone).
  'GET /public/v1/s/:storeSlug/me | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'GET /public/v1/s/:storeSlug/me/addresses/:id | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'GET /public/v1/s/:storeSlug/me/cards | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'GET /public/v1/s/:storeSlug/me/loyalty | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'GET /public/v1/s/:storeSlug/me/orders | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'GET /public/v1/s/:storeSlug/menu | PUBLIC | PublicStoreGuard',
  'GET /public/v1/s/:storeSlug/session | PUBLIC | PublicStoreGuard',
  'GET /public/v1/s/:storeSlug/status | PUBLIC | PublicStoreGuard',
  'GET /public/v1/s/:storeSlug/t/:trackingToken | PUBLIC | PublicStoreGuard',
  'GET /public/v1/s/:storeSlug/t/:trackingToken/fiscal | PUBLIC | PublicStoreGuard',
  'GET /public/v1/s/:storeSlug/t/:trackingToken/review | PUBLIC | PublicStoreGuard',
  'GET /public/v1/s/:storeSlug/table/:tableToken | PUBLIC | PublicStoreGuard',
  'GET /purchase-orders | inventory.view',
  'GET /reports/cash | report.view',
  'GET /reports/categories | report.view',
  'GET /reports/channels | report.view',
  'GET /reports/consistency | report.view',
  'GET /reports/customers | report.view',
  'GET /reports/discounts | report.view',
  'GET /reports/full | report.view',
  'GET /reports/inventory | report.view',
  'GET /reports/overview | report.view',
  'GET /reports/payments | report.view',
  'GET /reports/production | report.view',
  'GET /reports/products | report.view',
  'GET /reports/projection-drift | report.view',
  'GET /reports/reconciliation | report.view',
  'GET /reports/reservations | report.view',
  'GET /reports/sales-pace | report.view',
  'GET /reports/tables | report.view',
  'GET /reservations | reservation.manage',
  'GET /reservations/:id | reservation.manage',
  'GET /reservations/suggestions/tables | reservation.manage',
  'GET /roles | role.view',
  'GET /roles/:id | role.view',
  'GET /settings/branch | settings.view',
  'GET /settings/effective | settings.view',
  'GET /settings/operational-flags | system.access',
  'GET /settings/regionalization | AUTHENTICATED',
  'GET /shifts | shift.view',
  'GET /shifts/:id/summary | shift.view',
  'GET /shifts/current | shift.view',
  // 13/10/2026: recibos agregam fontes de dinheiro, entrega e producao;
  // as sete permissoes da classe sao cumulativas inclusive para ler/repetir.
  'GET /shifts/handoff/:id | shift.view+shift.manage+bill.view+cash_register.view+bill.payment.register+delivery.view+kitchen.queue.view',
  'GET /shifts/handoff/context | shift.view+shift.manage+bill.view+cash_register.view+bill.payment.register+delivery.view+kitchen.queue.view',
  'GET /stock-movements | inventory.view',
  'GET /suppliers | inventory.view',
  'GET /table-sessions/:id | table.view',
  'GET /table-sessions/:id/bill | bill.view',
  'GET /table-sessions/open | table.view',
  'GET /tables | table.view',
  'GET /tables/:id | table.view',
  'GET /tenants/current | system.access',
  'GET /users | user.view',
  'GET /users/:id | user.view',
  // 30/08/2026 — ACESSO e PORTABILIDADE do FUNCIONARIO por um TERCEIRO.
  // `user.manage` e nao `user.view` como a linha acima: `view` mostra a ficha
  // na tela, esta gera o documento com tudo que o sistema sabe sobre a pessoa.
  // Alem da permissao, o servico cobra o teto de privilegio — um gerente nao
  // exporta o dono.
  'GET /users/:id/personal-data | user.manage',
  'GET /users/me | system.access',
  // 30/08/2026 — o MESMO direito, pedido pelo PROPRIO titular. `system.access`
  // e o piso que todo cargo tem (`RolesService.withBaseAccess`), e exigir mais
  // seria condicionar um direito a um privilegio: o garcom nao pode depender do
  // gerente para ler o que o sistema guarda sobre ele. Nao ha id na URL — o
  // alvo e sempre a propria sessao.
  'GET /users/me/personal-data | system.access',
  'GET /v1/branches | PUBLIC | PartnerApiKeyGuard,PartnerScopeGuard',
  'GET /v1/orders | PUBLIC | PartnerApiKeyGuard,PartnerScopeGuard',
  'GET /v1/orders/:id | PUBLIC | PartnerApiKeyGuard,PartnerScopeGuard',
  'GET /v1/payments | PUBLIC | PartnerApiKeyGuard,PartnerScopeGuard',
  'GET /v1/products | PUBLIC | PartnerApiKeyGuard,PartnerScopeGuard',
  // Loja App v5 / B2 — LGPD da conta do cliente da loja (ver a linha do DELETE).
  'GET /v1/storefront/accounts | customer.manage',
  'GET /v1/storefront/accounts/:id/personal-data | customer.manage',
  'GET /v1/storefront/banners | branch.manage',
  'GET /v1/storefront/brands | branch.manage',
  'GET /v1/storefront/brands/:id/separation | branch.manage',
  'GET /v1/storefront/config | branch.manage',
  'GET /v1/storefront/config/opening-hours | branch.manage',
  'GET /v1/storefront/coupons | branch.manage',
  'GET /v1/storefront/coupons/:id | branch.manage',
  // Onda R1 (c4): recusas por motivo de UM cupom da filial — so contagem, sem
  // cliente. Mesma permissao da administracao de cupons.
  'GET /v1/storefront/coupons/:id/refusals | branch.manage',
  'GET /v1/storefront/loyalty | tenant.manage',
  'GET /v1/storefront/loyalty/rewards | tenant.manage',
  'GET /v1/storefront/orders | order.view',
  // Avaliacoes (B3, S-14 (5)): lista e resumo so com `displayCode` — nunca
  // nome ou telefone do cliente. Leitura, sem mutacao (a resposta e D10).
  'GET /v1/storefront/reviews | branch.manage',
  'GET /v1/storefront/reviews/summary | branch.manage',
  // Central por loja: leitura pura, a mesma autoridade da prontidao.
  'GET /v1/storefront/stores/finance-summary | report.view',
  'GET /v1/storefront/stores/overview | settings.view',
  'GET /v1/storefront/stores/reviews-summary | settings.view',
  'GET /v1/storefront/stories | branch.manage',
  // 1c (Loja App v5): a lista dos QRs das mesas so traz HASHES; `table.view`
  // junto porque e leitura de recurso de mesa.
  'GET /v1/storefront/tables/qr | branch.manage+table.view',
  'GET /waitlist | waitlist.manage',
  'GET /webhook-endpoints | settings.manage',
  'GET /webhook-endpoints/:id/deliveries | settings.manage',
  'PATCH /bar/tickets/:id/deliver | bar.item.ready',
  'PATCH /bar/tickets/:id/items/:itemId/ready | bar.item.ready',
  'PATCH /bar/tickets/:id/prioritize | bar.item.start',
  'PATCH /bar/tickets/:id/ready | bar.item.ready',
  'PATCH /bar/tickets/:id/start | bar.item.start',
  'PATCH /bills/:id/close | bill.close',
  'PATCH /bills/:id/discount | bill.discount.apply',
  'PATCH /bills/:id/request-payment | bill.request_payment',
  'PATCH /bills/:id/resume | bill.request_payment',
  'PATCH /bills/:id/service | bill.discount.apply',
  'PATCH /categories/:id | product.manage',
  'PATCH /customers/:id | customer.manage',
  'PATCH /customers/:id/notes/:noteId | customer.manage',
  'PATCH /delivery/couriers/:id | delivery.courier.manage | ReleaseCapabilityGuard',
  'PATCH /delivery/couriers/:id/status | delivery.courier.manage | ReleaseCapabilityGuard',
  'PATCH /feature-flags/:key | tenant.manage',
  'PATCH /floor-maps/:id | floor_map.edit',
  'PATCH /ingredients/:id | inventory.manage',
  'PATCH /integrations/connections/:publicId | settings.manage | StepUpGuard',
  'PATCH /kitchen-stations/:id | product.manage',
  // 15/11/2026 — pronto pelo tempo: piso `order.view`, a chave de pronto no
  // guard e a da praca viva no servico (achado (g)).
  'PATCH /kitchen/orders/:orderId/ready | order.view | ReadyActionAuthorityGuard',
  'PATCH /kitchen/orders/:orderId/snooze | order.view | ReadyActionAuthorityGuard',
  'PATCH /kitchen/orders/:orderId/snooze/undo | order.view | ReadyActionAuthorityGuard',
  'PATCH /kitchen/tickets/:id/deliver | kitchen.item.ready',
  'PATCH /kitchen/tickets/:id/items/:itemId/ready | kitchen.item.ready',
  'PATCH /kitchen/tickets/:id/prioritize | kitchen.item.start',
  'PATCH /kitchen/tickets/:id/ready | kitchen.item.ready',
  'PATCH /kitchen/tickets/:id/start | kitchen.item.start',
  'PATCH /marketing/campaigns/:id | branch.manage+product.view',
  'PATCH /modifier-groups/:id | product.manage',
  'PATCH /modifier-groups/:id/modifiers/:modifierId | product.manage',
  'PATCH /operational-alerts/:id/acknowledge | alert.manage',
  'PATCH /operational-alerts/:id/assign | alert.manage',
  'PATCH /operational-alerts/:id/dismiss | alert.manage',
  'PATCH /operational-alerts/:id/note | alert.manage',
  'PATCH /operational-alerts/:id/resolve | alert.manage',
  'PATCH /operational-alerts/:id/snooze | alert.manage',
  'PATCH /orders/:id/cancel | order.item.cancel',
  'PATCH /orders/:id/items/:itemId | order.item.add',
  'PATCH /orders/:id/items/:itemId/cancel | order.item.cancel',
  'PATCH /orders/:id/send | order.send_to_kitchen',
  'PATCH /payments/terminals/orders/:publicId | settings.manage',
  'PATCH /platform/tenants/:tenantId/commercial/subscription | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'PATCH /platform/users/:id/email | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'PATCH /products/:id | product.manage',
  'PATCH /products/:id/availability | product.manage',
  'PATCH /products/bulk | product.manage',
  'PATCH /purchase-orders/:id/receive | inventory.manage',
  'PATCH /reservations/:id | reservation.manage',
  'PATCH /reservations/:id/cancel | reservation.manage',
  'PATCH /reservations/:id/confirm | reservation.manage',
  'PATCH /reservations/:id/no-show | reservation.manage',
  'PATCH /reservations/:id/seat | reservation.manage',
  'PATCH /roles/:id | role.manage | StepUpGuard',
  'PATCH /settings/branch | settings.manage',
  'PATCH /suppliers/:id | supplier.manage',
  'PATCH /table-sessions/:id/cancel | table.session.close',
  'PATCH /table-sessions/:id/close | table.session.close',
  'PATCH /table-sessions/:id/customer | table.session.open',
  'PATCH /table-sessions/:id/merge | table.session.merge',
  'PATCH /table-sessions/:id/tickets/:ticketId/deliver | table.manage',
  'PATCH /table-sessions/:id/transfer | table.session.transfer',
  'PATCH /tables/:id | table.manage',
  'PATCH /tables/:id/status | table.manage',
  'PATCH /users/:id | user.manage | StepUpGuard',
  'PATCH /users/:id/activate | user.manage | StepUpGuard',
  'PATCH /users/:id/block | user.manage | StepUpGuard',
  'PATCH /users/:id/deactivate | user.manage | StepUpGuard',
  'PATCH /users/:id/password | user.manage | StepUpGuard',
  // 30/08/2026 — CORRECAO pelo PROPRIO titular (art. 18, III), e a metade que
  // faltava: a linha `PATCH /users/:id` acima serve ao encarregado, e ate hoje
  // o garcom dependia do gerente para corrigir a grafia do proprio nome.
  //
  // `system.access` e SEM `StepUpGuard`, ao contrario da irma: o DTO desta rota
  // so tem `name`. O e-mail continua exclusivo do caminho com `user.manage` +
  // step-up porque ele e o identificador de LOGIN — auto-servico sobre ele nao
  // seria correcao de dado, seria uma primitiva de tomada de conta.
  'PATCH /users/me/personal-data | system.access',
  'PATCH /v1/storefront/banners/:id | branch.manage',
  'PATCH /v1/storefront/brands/:id | branch.manage',
  'PATCH /v1/storefront/coupons/:id | branch.manage',
  'PATCH /v1/storefront/loyalty/rewards/:id | tenant.manage',
  'PATCH /v1/storefront/stories/:id | branch.manage',
  'PATCH /waitlist/:id | waitlist.manage',
  'PATCH /waitlist/:id/call | waitlist.manage',
  'PATCH /waitlist/:id/cancel | waitlist.manage',
  'PATCH /waitlist/:id/no-show | waitlist.manage',
  'PATCH /waitlist/:id/seat | waitlist.manage',
  'PATCH /webhook-endpoints/:id | settings.manage | StepUpGuard,ReleaseCapabilityGuard',
  'POST /alerts/push/subscribe | alert.view',
  'POST /alerts/push/unsubscribe | alert.view',
  'POST /assistant/autopilot | table.manage | ReleaseCapabilityGuard',
  'POST /assistant/autopilot/emergency-stop | table.manage | ReleaseCapabilityGuard',
  'POST /assistant/chat | report.view | ReleaseCapabilityGuard',
  // AI_MODE=confirm: report.view e o piso; o ChatActionAccessGuard confere
  // a autoridade da acao e da comparacao antes do interceptor idempotente,
  // inclusive no replay. A confirmacao tambem revalida no servico.
  'POST /assistant/chat/actions/:id/cancel | report.view | ReleaseCapabilityGuard,ChatActionAccessGuard',
  'POST /assistant/chat/actions/:id/confirm | report.view | ReleaseCapabilityGuard,ChatActionAccessGuard',
  'POST /assistant/chat/conversations/:id/share | report.view | ReleaseCapabilityGuard',
  'POST /assistant/chat/dish-comparisons/select | report.view+product.view+inventory.view+product.manage+inventory.manage | ReleaseCapabilityGuard',
  'POST /assistant/chat/stream | report.view | ReleaseCapabilityGuard',
  'POST /assistant/feedback | report.view | ReleaseCapabilityGuard',
  'POST /assistant/memory | settings.manage | ReleaseCapabilityGuard',
  'POST /assistant/recommendations/:id/apply | report.view | ReleaseCapabilityGuard',
  'POST /assistant/recommendations/:id/dismiss | report.view | ReleaseCapabilityGuard',
  'POST /auth/account-action/complete | PUBLIC',
  'POST /auth/impersonate | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /auth/login | PUBLIC',
  'POST /auth/logout | PUBLIC',
  'POST /auth/mfa/enrollment | AUTHENTICATED',
  'POST /auth/mfa/enrollment/confirm | AUTHENTICATED',
  'POST /auth/mfa/login/complete | PUBLIC',
  'POST /auth/mfa/recovery-codes/regenerate | AUTHENTICATED | StepUpGuard',
  'POST /auth/mfa/step-up | AUTHENTICATED',
  'POST /auth/password-reset/request | PUBLIC',
  'POST /auth/refresh | PUBLIC',
  'POST /auth/step-up/approve | bill.discount.apply',
  'POST /auth/support/stop | PUBLIC',
  'POST /billing/webhooks/mercadopago | PUBLIC',
  'POST /bills/:id/payments | bill.payment.register | BillPaymentAuthorityGuard',
  'POST /bills/:id/payments/:paymentId/reversals | bill.payment.reverse',
  'POST /bills/:id/receipt-declarations | bill.view+bill.request_payment',
  'POST /bills/:id/receipt-declarations/:declarationId/reject | bill.view+bill.payment.register',
  'POST /bills/session/:tableSessionId/recalculate | bill.view',
  'POST /brain/council/deliberations | report.view | ReleaseCapabilityGuard',
  'POST /brain/daily/summaries | report.view | ReleaseCapabilityGuard',
  'POST /brain/initiative/config | settings.manage | ReleaseCapabilityGuard',
  'POST /cash-registers/:id/close | cash_register.manage',
  'POST /cash-registers/:id/link-payments | cash_register.manage',
  'POST /cash-registers/:id/movements | cash_register.view | CashMovementAuthorityGuard',
  'POST /cash-registers/:id/reopen | cash_register.manage',
  'POST /cash-registers/open | cash_register.manage',
  'POST /cash-registers/payments/ignore | cash_register.manage',
  'POST /cash-registers/payments/mark-reviewed-outside | cash_register.manage',
  'POST /cash-registers/wallet/hold | cash_register.manage',
  'POST /cash-registers/wallet/settle | cash_register.manage',
  'POST /cash-registers/wallet/withdraw | cash_register.withdraw',
  'POST /catalog-import/connections/:publicId/import | menu.manage+product.view | StepUpGuard',
  'POST /catalog-publication/connections/:publicId/publish | menu.manage+product.view | ReleaseCapabilityGuard,StepUpGuard',
  'POST /categories | product.manage',
  'POST /channel-orders/:id/accept | order.send_to_kitchen | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'POST /channel-orders/:id/cancel | order.item.cancel | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'POST /channel-orders/:id/consumer-cancellation/accept | order.item.cancel | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'POST /channel-orders/:id/consumer-cancellation/deny | order.item.cancel | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'POST /channel-orders/:id/dispatch | delivery.dispatch | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'POST /channel-orders/:id/ready | order.notify_ready | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'POST /channel-orders/:id/reject | order.item.cancel | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'POST /channel-orders/:id/reopen | order.item.cancel | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'POST /channel-orders/:id/validate-pickup-code | order.view | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'POST /channel-orders/:id/verify-delivery-code | delivery.deliver | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'POST /channel-orders/disputes/:disputeId/respond | order.item.cancel | ReleaseCapabilityGuard,IfoodOrdersScopeGuard',
  'POST /channel-reviews/:id/answer | report.view+settings.manage | ReleaseCapabilityGuard',
  'POST /channel-reviews/live/:externalId/answer | report.view+settings.manage | ReleaseCapabilityGuard',
  'POST /channel-shipping/quotes | delivery.manage | ReleaseCapabilityGuard',
  'POST /channel-shipping/requests | delivery.manage | ReleaseCapabilityGuard',
  /*
   * AS TRES OPERACOES DO DONO DA ASSINATURA (29/08/2026) — as unicas rotas
   * `tenant.manage` fora de `/feature-flags`, e e deliberado.
   *
   * `requestCancellation`, `revokeCancellation` e `changePlan` existiam
   * implementadas, testadas contra Postgres e SEM CONTROLLER NENHUM: para
   * cancelar a propria assinatura o cliente dependia de alguem com super-admin.
   *
   * `tenant.manage` e nao `settings.manage` (que as tres LEITURAS vizinhas de
   * `/commercial` usam) porque `settings.manage` e "gerenciar configuracoes da
   * FILIAL" e mora tambem no `manager`; `tenant.manage` e a unica permissao que
   * o template `manager` explicitamente nao recebe. Cancelar o contrato e
   * trocar de plano — que cobra pro-rata de verdade — sao decisoes da EMPRESA.
   *
   * `StepUpGuard` pelo motivo escrito no proprio guard ("mexer em dinheiro"), e
   * pela simetria com as mutacoes de `/platform/tenants/:tenantId/commercial`,
   * que sao estas mesmas operacoes pelo lado do super-admin.
   */
  'POST /commercial/subscription/cancellation | tenant.manage | StepUpGuard',
  'POST /commercial/subscription/cancellation/revoke | tenant.manage | StepUpGuard',
  'POST /commercial/subscription/plan-change | tenant.manage | StepUpGuard',
  'POST /customers | customer.manage',
  'POST /customers/:id/notes | customer.manage',
  'POST /delivery | delivery.create | ReleaseCapabilityGuard',
  'POST /delivery/:id/assign | delivery.assign | ReleaseCapabilityGuard',
  'POST /delivery/:id/cancel | delivery.cancel | ReleaseCapabilityGuard',
  // 19/09/2026 — liberar a entrega SEM o codigo da porta tem chave propria e
  // nao herda de `delivery.cancel`: cancelar mata a entrega, liberar deixa ela
  // seguir sem a prova de que o motoboy chegou.
  'POST /delivery/:id/code/waive | delivery.code.waive | ReleaseCapabilityGuard',
  'POST /delivery/:id/deliver | delivery.deliver | ReleaseCapabilityGuard',
  // 28/09/2026 (Entregas V3 4.6) — CORRIGIR O DESTINO da parada e
  // `delivery.dispatch` (D8), como instruir e resolver a ocorrencia que ela
  // resolve: quem manda na rua corrige para onde a rua vai. Nao muda preco,
  // taxa nem repasse; a geometria nova e do replanejamento (mesma permissao).
  'POST /delivery/:id/destination | delivery.dispatch | ReleaseCapabilityGuard',
  'POST /delivery/:id/dispatch | delivery.dispatch | ReleaseCapabilityGuard',
  // 27/09/2026 — ENTREGAS V3: REAPLICAR os efeitos fisicos (conclusao do
  // pedido e baixa `ON_ITEM_DELIVERED`) de uma entrega JA entregue, depois de
  // uma pendencia de estoque ou em linha legada. `delivery.deliver`, a mesma
  // autoridade de quem baixa a entrega; nao move dinheiro.
  'POST /delivery/:id/physical-effects/apply | delivery.deliver | ReleaseCapabilityGuard',
  'POST /delivery/:id/reassign | delivery.assign | ReleaseCapabilityGuard',
  'POST /delivery/:id/return | delivery.return | ReleaseCapabilityGuard',
  'POST /delivery/:id/route-options | delivery.dispatch | ReleaseCapabilityGuard',
  'POST /delivery/:id/unassign | delivery.assign | ReleaseCapabilityGuard',
  'POST /delivery/address/search | delivery.create | ReleaseCapabilityGuard',
  'POST /delivery/config | delivery.config.manage | ReleaseCapabilityGuard',
  'POST /delivery/courier/:courierId/optimize | delivery.dispatch | ReleaseCapabilityGuard',
  'POST /delivery/couriers | delivery.courier.manage | ReleaseCapabilityGuard',
  // 18/09/2026 — MANDAR o link e `delivery.dispatch`: quem despacha e quem
  // poe o motoboy na rua com o link na mao (e a unica resposta em que o
  // token cru sai). REVOGAR e `delivery.courier.manage`: o link e a
  // credencial da pessoa, e a mesma autoridade que desativa a ficha.
  'POST /delivery/couriers/:id/link | delivery.dispatch | ReleaseCapabilityGuard',
  'POST /delivery/couriers/:id/link/revoke | delivery.courier.manage | ReleaseCapabilityGuard',
  // 28/09/2026 (Entregas V3 4.5) — "Vi" e `delivery.view`: carimba que a
  // Central olhou, nao decide nada. INSTRUIR o motoboy e RESOLVER a ocorrencia
  // sao `delivery.dispatch`: quem poe o motoboy na rua e quem responde pelo
  // que ele faz com a comida. Resolver nao move dinheiro nem estoque —
  // encaminhar abre alerta; fechar com evidencia so CONFERE o que ja existe.
  'POST /delivery/incidents/:incidentId/instruction | delivery.dispatch | ReleaseCapabilityGuard',
  'POST /delivery/incidents/:incidentId/resolve | delivery.dispatch | ReleaseCapabilityGuard',
  'POST /delivery/incidents/:incidentId/seen | delivery.view | ReleaseCapabilityGuard',
  'POST /delivery/location | delivery.config.manage | ReleaseCapabilityGuard',
  'POST /delivery/quote | delivery.create | ReleaseCapabilityGuard',
  // 26/09/2026 — RECOLHER a corrida exige as DUAS autoridades (o `+` e E
  // logico): o clique registra DINHEIRO — a baixa de cada parada, que no
  // caminho unitario custa `delivery.deliver` — e registra PRESENCA — o
  // retorno do entregador, que no unitario custa `delivery.return`. Um cargo
  // que pode uma e nao a outra nao pode o gesto que faz as duas.
  'POST /delivery/runs/:runId/collect | delivery.deliver+delivery.return | ReleaseCapabilityGuard',
  // 28/09/2026 (Entregas V3 6.5) — CORRIGIR A CONTAGEM do recibo da corrida
  // exige as DUAS autoridades: `delivery.deliver`, de quem mexe no dinheiro
  // da porta, e `cash_register.adjust`, a de reescrever o saldo esperado do
  // caixa — corrigir o que foi CONTADO na volta do motoboy e a mesma coisa.
  // Nao move dinheiro: acrescenta uma revisao ao recibo e sobe a versao.
  'POST /delivery/runs/:runId/receipt/corrections | delivery.deliver+cash_register.adjust | ReleaseCapabilityGuard',
  // 28/09/2026 — Entregas V3 5.5: REPLANEJAR a corrida na rua (previa e
  // aplicacao) e `delivery.dispatch` (D12): quem monta a saida e quem
  // reordena o que falta dela. Nao move dinheiro nem troca parada.
  'POST /delivery/runs/:runId/replan/apply | delivery.dispatch | ReleaseCapabilityGuard',
  'POST /delivery/runs/:runId/replan/preview | delivery.dispatch | ReleaseCapabilityGuard',
  // 26/09/2026 — SINAPSE CHEGADA: dizer o que fez com a sugestao (aceitou,
  // sobrepos, ignorou) e `delivery.dispatch` — quem pode despachar e quem
  // responde pela decisao de sair ou esperar. Nao move entrega nenhuma.
  'POST /delivery/sinapse/decisions/:decisionId/action | delivery.dispatch | ReleaseCapabilityGuard',
  // Entregas V3 8.7: "Despachar esta corrida" atribui E despacha — as duas
  // autoridades (PD12).
  'POST /delivery/sinapse/decisions/:decisionId/dispatch | delivery.assign+delivery.dispatch | ReleaseCapabilityGuard',
  // 28/09/2026 (Entregas V3 8.5) — criar embalagem e regra de qualidade da
  // Sinapse: `delivery.config.manage`, como a configuracao da filial.
  'POST /delivery/sinapse/quality/packaging | delivery.config.manage | ReleaseCapabilityGuard',
  'POST /delivery/sinapse/quality/rules | delivery.config.manage | ReleaseCapabilityGuard',
  'POST /documents/bar-ticket/:ticketId/dispatch/claim | document.print_bar',
  'POST /documents/bar-ticket/:ticketId/dispatch/confirm | document.print_bar',
  'POST /documents/bar-ticket/:ticketId/dispatch/reprint | document.print_bar+document.reprint',
  'POST /documents/bar-ticket/:ticketId/dispatch/result | document.print_bar',
  'POST /documents/kitchen-ticket/:ticketId/dispatch/claim | document.print_kitchen',
  'POST /documents/kitchen-ticket/:ticketId/dispatch/confirm | document.print_kitchen',
  'POST /documents/kitchen-ticket/:ticketId/dispatch/reprint | document.print_kitchen+document.reprint',
  'POST /documents/kitchen-ticket/:ticketId/dispatch/result | document.print_kitchen',
  'POST /documents/order-receipt/:orderId/dispatch/claim | document.print_bill',
  'POST /documents/order-receipt/:orderId/dispatch/confirm | document.print_bill',
  'POST /documents/order-receipt/:orderId/dispatch/reprint | document.print_bill+document.reprint',
  'POST /documents/order-receipt/:orderId/dispatch/result | document.print_bill',
  'POST /documents/print-log | document.view',
  'POST /documents/production-print/activate | document.view',
  // 29/08/2026 — o batimento do vigia, mesma permissao da leitura ao lado.
  'POST /edge-print/watch/heartbeat | order.view',
  'POST /fiscal/bills/:billId/reissue | bill.payment.reverse',
  'POST /fiscal/codes/import | settings.manage',
  'POST /fiscal/codes/import/preview | settings.manage',
  // 17/10/2026, nota fiscal F4/F5/F6: cancelar e estorno fiscal
  // (`bill.payment.reverse`); emitir de novo e o CPF na nota sao do caixa
  // (`bill.payment.register`); cadastrar na Focus e ligar/desligar sao da
  // configuracao (`settings.manage`).
  'POST /fiscal/documents/:documentId/cancel | bill.payment.reverse',
  'POST /fiscal/documents/:documentId/email | bill.view',
  'POST /fiscal/issuance/disable | settings.manage',
  'POST /fiscal/issuance/enable | settings.manage',
  'POST /fiscal/issuer/company | settings.manage',
  'POST /fiscal/number-voids | settings.manage',
  'POST /fiscal/number-voids/:id/reconcile | settings.manage',
  'POST /fiscal/number-voids/:id/retry | settings.manage',
  'POST /floor-maps | floor_map.edit',
  'POST /floor-maps/seed-default | floor_map.edit',
  'POST /idempotency/commands/:id/reconcile | settings.manage | StepUpGuard',
  'POST /ingredients | inventory.manage',
  'POST /integrations/connections | settings.manage | StepUpGuard',
  'POST /integrations/connections/:publicId/adapter-version | settings.manage | StepUpGuard,ReleaseCapabilityGuard',
  'POST /integrations/connections/:publicId/catalog-commands/:commandId/resolve | settings.manage+product.manage | ReleaseCapabilityGuard,StepUpGuard',
  'POST /integrations/connections/:publicId/finance/reconciliation/on-demand | settings.manage | ReleaseCapabilityGuard',
  'POST /integrations/connections/:publicId/merchant/interruptions | settings.manage | ReleaseCapabilityGuard',
  'POST /integrations/connections/:publicId/merchant/menu-upload | settings.manage | ReleaseCapabilityGuard',
  'POST /integrations/connections/:publicId/product-links/:productId/unlink | settings.manage | ReleaseCapabilityGuard,StepUpGuard',
  // "Criar produto e vincular" o item retido do iFood (07/11/2026): cadastra
  // produto, entao pede `product.manage` alem de `settings.manage`, como o
  // resolver de comando de cardapio acima.
  'POST /integrations/connections/:publicId/product-links/create-from-held | settings.manage+product.manage | ReleaseCapabilityGuard,StepUpGuard',
  'POST /integrations/connections/:publicId/reconcile | settings.manage | ReleaseCapabilityGuard',
  'POST /integrations/connections/:publicId/reconciliation/issues/:issueId/map | settings.manage | StepUpGuard,ReleaseCapabilityGuard',
  'POST /integrations/connections/:publicId/reconciliation/mapping-suggestions/apply | settings.manage | StepUpGuard,ReleaseCapabilityGuard',
  'POST /integrations/connections/:publicId/replay/:stream | settings.manage | StepUpGuard,ReleaseCapabilityGuard',
  'POST /integrations/connections/:publicId/sync/:stream | settings.manage | ReleaseCapabilityGuard',
  'POST /integrations/connections/:publicId/test | settings.manage | StepUpGuard',
  'POST /integrations/connections/:publicId/webhook-secret/rotate | settings.manage | StepUpGuard',
  'POST /integrations/ifood/connections | settings.manage | StepUpGuard',
  'POST /integrations/ninetynine-food/connections | settings.manage | StepUpGuard',
  'POST /integrations/secrets/:provider | settings.manage | StepUpGuard',
  'POST /integrations/v1/providers/:provider/connections/:publicId/events | PUBLIC',
  'POST /kitchen-stations | product.manage',
  'POST /marketing/campaigns | branch.manage+product.view',
  'POST /marketing/campaigns/:id/archive | branch.manage+product.view',
  'POST /marketing/campaigns/:id/ready | branch.manage+product.view',
  'POST /marketing/campaigns/:id/refine | branch.manage+product.view',
  'POST /modifier-groups | product.manage',
  'POST /modifier-groups/:id/modifiers | product.manage',
  'POST /modifier-groups/:id/modifiers/:modifierId/sync-availability | product.manage',
  'POST /modifier-groups/options/availability-by-name | product.manage',
  'POST /onboarding/:runId/complete | settings.manage',
  'POST /onboarding/:runId/steps/:key | settings.manage',
  'POST /onboarding/:runId/steps/:key/verify | settings.manage',
  'POST /onboarding/start | settings.manage',
  'POST /orders | order.create',
  'POST /orders/:id/amend | order.item.add',
  'POST /orders/:id/amend/preview | order.item.add',
  'POST /orders/:id/items | order.item.add',
  'POST /orders/:id/void | order.item.cancel',
  'POST /orders/direct | order.create',
  // App do dono v2: pausar e reabrir com a autoridade da pausa da loja
  // publica; o parceiro canal a canal cobra ainda `settings.manage` e a
  // capacidade dele, linha a linha no servico (`can.partnerPause`).
  'POST /owner/stores/pause | branch.manage',
  'POST /owner/stores/reopen | branch.manage',
  'POST /partner-applications | settings.manage | StepUpGuard',
  'POST /partner-applications/:applicationId/credentials | settings.manage | StepUpGuard',
  'POST /payments/accounts/mercadopago/link | settings.manage',
  'POST /payments/accounts/mercadopago/unlink | settings.manage',
  'POST /payments/accounts/pagbank/link | settings.manage',
  'POST /payments/accounts/pagbank/unlink | settings.manage',
  'POST /payments/bills/:billId/card-machine-payments | bill.payment.register',
  'POST /payments/bills/:billId/pix-charges | bill.payment.register',
  'POST /payments/bills/:billId/terminal-charges | bill.payment.register',
  // PK-30: anexar o comprovante e "Nao vincular" sao de quem vincula;
  // "Nao e de conta" e "Desfazer" sao de quem confere o caixa (D-30), porque
  // tiram um pagamento aprovado da conta e o mandam ao fechamento.
  'POST /payments/card-machine/inbox/:itemId/attach | bill.payment.register',
  'POST /payments/card-machine/inbox/:itemId/dismiss | cash_register.manage',
  'POST /payments/card-machine/inbox/:itemId/restore | cash_register.manage',
  'POST /payments/card-machine/inbox/:itemId/stop-auto | bill.payment.register',
  'POST /payments/charges/:id/refresh | bill.payment.register',
  'POST /payments/charges/:id/refund | bill.payment.reverse',
  'POST /payments/charges/:id/terminal/cancel | bill.payment.register',
  'POST /payments/charges/:id/terminal/late-payment/adopt | bill.payment.register',
  'POST /payments/charges/:id/terminal/late-payment/refund | bill.payment.reverse',
  'POST /payments/charges/:id/terminal/refresh | bill.payment.register',
  'POST /payments/charges/:id/terminal/review | bill.payment.register',
  'POST /payments/charges/reconcile | bill.payment.register',
  'POST /payments/refund-intents/:id/close | bill.payment.reverse',
  'POST /payments/refund-intents/:id/redrive | bill.payment.reverse',
  // 26/09/2026: importar o relatorio de liberacoes grava, em nome da filial,
  // "isto e o que o provedor liberou" — a mesma classe de acao que vincular a
  // conta, e por isso `settings.manage` + segundo fator (guard de metodo, como
  // nas rotas de vinculo de produto do iFood). Nao move dinheiro; confere.
  'POST /payments/settlements/mercadopago/imports | settings.manage | StepUpGuard',
  'POST /payments/terminals/:publicId/activate | settings.manage',
  'POST /payments/terminals/discover | settings.manage',
  'POST /payments/terminals/orders/:publicId/setup | settings.manage',
  'POST /payments/terminals/orders/:publicId/verify | settings.manage',
  'POST /payments/terminals/orders/discover | settings.manage',
  'POST /payments/terminals/orders/pair | settings.manage',
  'POST /payments/terminals/pair | settings.manage',
  'POST /payments/webhooks/mercadopago | PUBLIC',
  'POST /payments/webhooks/pagbank/:segredo | PUBLIC',
  'POST /payments/webhooks/pagseguro | PUBLIC',
  'POST /platform/background-jobs/dead-letter/:id/discard | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/background-jobs/dead-letter/:id/redrive | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/background-jobs/dead-letter/discard-batch | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/background-jobs/dead-letter/redrive-batch | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/billing/:provider/events/:eventId | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/outbox/dead-letter/:id/redrive | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/outbox/notifications/dispose | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/outbox/notifications/preview | AUTHENTICATED | SuperAdminGuard',
  'POST /platform/provision-runs/:onboardingRunId/rollback | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants/:id/lifecycle/anonymize | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants/:id/lifecycle/deactivate | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants/:id/lifecycle/resume | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants/:id/lifecycle/suspend | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants/:tenantId/branches/:branchId/terminal-orders-grants | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants/:tenantId/branches/:branchId/terminal-orders-grants/:grantId/revoke | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants/:tenantId/commercial/billing/reconcile | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants/:tenantId/commercial/overrides | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants/:tenantId/commercial/overrides/:overrideId/revoke | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants/:tenantId/commercial/subscription | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants/:tenantId/commercial/subscription/reactivate | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants/:tenantId/integrations/branches/:branchId/connections/:publicId/ifood-production-grants | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants/:tenantId/integrations/branches/:branchId/ifood-production-grants/:grantId/revoke | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants/:tenantId/integrations/branches/:branchId/secrets/:provider/environment | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/tenants/:tenantId/integrations/ifood-production-grants/renew-all | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  /*
   * 29/08/2026 — A ROTA MAIS FORTE DE `/platform`, e por isso ela esta escrita
   * aqui e nao so na lista.
   *
   * As vizinhas criam conta, OFERECEM um caminho ao titular (o link) ou trocam
   * o e-mail de login. Esta DEFINE a credencial de um usuario de outro tenant:
   * e o poder de tomar a conta de um cliente. `AUTHENTICATED | SuperAdminGuard`
   * como todas as de `/platform` — o portao e mais estreito que qualquer
   * permissao de RBAC —, e `StepUpGuard` porque um access token roubado de
   * super-admin, sozinho, nao pode virar a conta de nenhum cliente.
   *
   * O que NAO cabe num inventario de autoridade, e por isso vive no servico
   * (`identity-action.service.ts`): finalidade escrita, auditoria antes da
   * mutacao, escrita condicional que reafirma o estado lido, recusa de mirar
   * outra conta de plataforma e aviso por e-mail ao titular.
   */
  'POST /platform/users/:id/password | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /platform/users/:id/password-reset-link | AUTHENTICATED | SuperAdminGuard,StepUpGuard',
  'POST /products | product.manage',
  // Telemetria anonima da loja: erro nao tratado no navegador do cliente e
  // degrau do MEIO do funil. PUBLIC pelo mesmo motivo das irmas — quem chama e
  // o consumidor final, que nao tem conta —, e com a mesma autoridade real: o
  // `PublicStoreGuard` resolve o slug e amarra o tenant. Nao le nem grava dado
  // de dominio, responde 204 sem corpo, e todo campo aceito e vocabulario
  // fechado ou preso por expressao regular.
  // Medida de campo do navegador (LCP/INP/CLS). PUBLIC como as irmas, mas SEM
  // `PublicStoreGuard` de proposito: metade do que ela mede e o painel, que nao
  // tem slug de loja. A autoridade real e a origem declarada (CsrfOriginGuard
  // global) mais o teto por IP; o corpo e vocabulario fechado com numero de
  // teto e nao alcanca banco, fila nem Redis.
  'POST /public/v1/rum | PUBLIC',
  // 18/09/2026 — as escritas do portal do entregador: RELATOS, nunca baixa.
  // Todas sobre entrega do proprio entregador da corrida (a de outro recebe o
  // 404 da inexistente). `deliveredAt`/`settledAt` continuam em
  // `POST /delivery/:id/deliver` e `returnedAt` em `POST /delivery/:id/return`.
  //
  // RELATO NAO QUER DIZER "SO NO BANCO". `.../arrived` grava `arrivedAt`, e
  // `ChannelLogisticsReporterService` transforma esse carimbo em
  // `REPORT_ARRIVED_AT_DESTINATION`: num pedido de canal, tocar "Cheguei"
  // neste link anonimo faz o restaurante avisar o CANAL EXTERNO (iFood) que o
  // entregador chegou ao cliente. E o que o canal quer saber — e por isso
  // fica, declarado, em vez de acontecer calado.
  // 28/09/2026 (Entregas V3 4.5) — as OCORRENCIAS do portal: RELATO do
  // motoboy (da parada ou da corrida) e o "Entendi" da instrucao. Mesma dupla
  // de guards; relato, nunca baixa, pagamento, estorno ou estoque — so a linha
  // da ocorrencia, na entrega/corrida do proprio entregador.
  'POST /public/v1/run/:token/incidents | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  'POST /public/v1/run/:token/incidents/:incidentId/ack | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  // Entregas V3 5.7: o recebido e a ciencia da rota atualizada pela loja —
  // mesma dupla de guards; carimbos na revisao do plano da corrida ATIVA do
  // proprio entregador, nunca dinheiro nem status.
  'POST /public/v1/run/:token/plan/ack | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  'POST /public/v1/run/:token/plan/received | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  'POST /public/v1/run/:token/position | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  'POST /public/v1/run/:token/return | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  'POST /public/v1/run/:token/share-consent | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  'POST /public/v1/run/:token/stops/:deliveryId/arrived | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  // 19/09/2026 — o motoboy digita o codigo que o cliente leu na porta. Fora do
  // JWT como o resto do portal (a autoridade e o token do link, pelo
  // `CourierLinkGuard`), e com rota propria porque o codigo nao pode viajar no
  // corpo do "Entreguei": aquele toque tem chave de idempotencia
  // deterministica, e um digito errado prenderia a entrega legitima num 409.
  'POST /public/v1/run/:token/stops/:deliveryId/code | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  'POST /public/v1/run/:token/stops/:deliveryId/delivered | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  'POST /public/v1/run/:token/stops/:deliveryId/incidents | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  // Entregas V3 4.3 (D2): a CORRECAO da declaracao da porta — mesma dupla de
  // guards do portal; declaracao, nunca recebimento (nada de baixa, pagamento
  // ou conta), so na entrega do proprio entregador, antes do acerto.
  'POST /public/v1/run/:token/stops/:deliveryId/payment | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  'POST /public/v1/run/:token/tracking | PUBLIC | ReleaseCapabilityGuard,CourierLinkGuard',
  // Loja App v5 / B2 — o login do cliente: pedir o codigo (202 uniforme, captcha
  // estrito, tetos por IP/telefone/filial/tenant), trocar o codigo pela sessao
  // (400 uniforme, CAS) e revogar a sessao apresentada.
  // Conta persistente (#405, revisada em 02/10/2026): `email/add` exige o
  // Bearer do PROPRIO cliente (`@RequireCustomerSession`) mais a senha atual,
  // com teto por IP (5/h) e por conta (3/h); nada de credencial vai para
  // recibo HTTP. As duas de `session/*` giram/revogam o cookie HttpOnly do
  // dispositivo atras da mesma capacidade default-off e da guarda de
  // transporte (`StoreCustomerDeviceSessionService.assertTransport`: Origin
  // publica, Sec-Fetch-Site e CSRF de duplo envio), com teto por IP.
  'POST /public/v1/s/:storeSlug/auth/email/add | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'POST /public/v1/s/:storeSlug/auth/email/resend | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'POST /public/v1/s/:storeSlug/auth/email/verify | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'POST /public/v1/s/:storeSlug/auth/logout | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'POST /public/v1/s/:storeSlug/auth/otp/request | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'POST /public/v1/s/:storeSlug/auth/otp/verify | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'POST /public/v1/s/:storeSlug/auth/password/forgot | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'POST /public/v1/s/:storeSlug/auth/password/login | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'POST /public/v1/s/:storeSlug/auth/password/register | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'POST /public/v1/s/:storeSlug/auth/password/reset | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'POST /public/v1/s/:storeSlug/auth/session/logout | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'POST /public/v1/s/:storeSlug/auth/session/refresh | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'POST /public/v1/s/:storeSlug/beacon | PUBLIC | PublicStoreGuard',
  'POST /public/v1/s/:storeSlug/half-invites | PUBLIC | PublicStoreGuard',
  'POST /public/v1/s/:storeSlug/marketing-attribution | PUBLIC | PublicStoreGuard',
  // Resgate do clube (B3): o Bearer do CLIENTE (`StoreCustomerGuard`, B2) e o
  // teto por conta por cima do `PublicStoreGuard`; CAS de saldo no servico.
  'POST /public/v1/s/:storeSlug/me/cards | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  // Onda R1: "Excluir minha conta" — Bearer do proprio cliente + confirmacao.
  'POST /public/v1/s/:storeSlug/me/erase | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'POST /public/v1/s/:storeSlug/me/loyalty/redeem/:rewardId | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'POST /public/v1/s/:storeSlug/orders | PUBLIC | PublicStoreGuard',
  'POST /public/v1/s/:storeSlug/orders/receipt | PUBLIC | PublicOrderProtocolGuard,PublicStoreGuard',
  'POST /public/v1/s/:storeSlug/quote | PUBLIC | PublicStoreGuard',
  'POST /public/v1/s/:storeSlug/t/:trackingToken/cancel | PUBLIC | PublicStoreGuard',
  // Avaliacao do pedido pelo link (B3): posse do token de acompanhamento,
  // uso unico por pedido, 409 fora do ENTREGUE/janela, 404 com avaliacoes
  // desligadas.
  'POST /public/v1/s/:storeSlug/t/:trackingToken/review | PUBLIC | PublicStoreGuard',
  'POST /public/v1/signup | PUBLIC | SelfSignupGuard',
  'POST /purchase-orders | inventory.manage',
  'POST /reservations | reservation.manage',
  'POST /roles | role.manage | StepUpGuard',
  'POST /shifts/:id/close | shift.manage',
  'POST /shifts/handoff | shift.view+shift.manage+bill.view+cash_register.view+bill.payment.register+delivery.view+kitchen.queue.view',
  'POST /shifts/handoff/:id/acknowledge | shift.view+shift.manage+bill.view+cash_register.view+bill.payment.register+delivery.view+kitchen.queue.view',
  'POST /shifts/open | shift.manage',
  'POST /simulator/what-if | report.view',
  'POST /stock-movements/adjustment | inventory.manage',
  'POST /stock-movements/manual-in | inventory.manage',
  'POST /stock-movements/manual-out | inventory.manage',
  'POST /stock-movements/waste | inventory.manage',
  'POST /suppliers | supplier.manage',
  'POST /table-sessions/:id/events | table.view',
  'POST /table-sessions/open | table.session.open',
  'POST /tables | table.manage',
  'POST /users | user.manage | StepUpGuard',
  'POST /users/:id/revoke-sessions | user.manage',
  'POST /v1/media/product-uploads | product.manage',
  'POST /v1/media/product-uploads/confirm | product.manage',
  'POST /v1/media/uploads | branch.manage',
  'POST /v1/media/uploads/confirm | branch.manage',
  // Loja App v5 / B2 — "encerrar sessoes" da conta do cliente (LGPD, S-07).
  // Onda R1 (X9): "redefinir acesso" — mesma autoridade das outras acoes do
  // encarregado sobre a conta (customer.manage), auditada.
  'POST /v1/storefront/accounts/:id/reset-access | customer.manage',
  'POST /v1/storefront/accounts/:id/sessions/revoke | customer.manage',
  'POST /v1/storefront/banners | branch.manage',
  'POST /v1/storefront/brands | branch.manage',
  // Fechar e reabrir o iFood da marca: mesma autoridade de ligar e desligar ela.
  'POST /v1/storefront/brands/:id/partner-stores/close | branch.manage',
  'POST /v1/storefront/brands/:id/partner-stores/reopen | branch.manage',
  // Separar a marca da operacao: mesma autoridade de criar e editar a marca.
  // "Volto em 40 min" so nesta marca: a mesma autoridade da pausa da loja.
  'POST /v1/storefront/brands/:id/pause | branch.manage',
  'POST /v1/storefront/brands/:id/separation | branch.manage',
  'POST /v1/storefront/coupons | branch.manage',
  'POST /v1/storefront/loyalty/rewards | tenant.manage',
  'POST /v1/storefront/orders/:id/accept | order.create',
  'POST /v1/storefront/orders/:id/reject | order.create',
  'POST /v1/storefront/stores/pause | branch.manage',
  'POST /v1/storefront/stories | branch.manage',
  // 1c (Loja App v5): emitir/rotacionar o QR da mesa e ESCREVER em recurso de
  // mesa — `table.manage` em serie com `branch.manage` (rbac-catalog.ts).
  'POST /v1/storefront/tables/:tableId/qr | branch.manage+table.manage',
  'POST /waitlist | waitlist.manage',
  'POST /webhook-endpoints | settings.manage | StepUpGuard,ReleaseCapabilityGuard',
  'POST /webhook-endpoints/:id/signing-secret/rotate | settings.manage | StepUpGuard,ReleaseCapabilityGuard',
  'POST /webhook-endpoints/deliveries/:id/replay | settings.manage | StepUpGuard,ReleaseCapabilityGuard',
  'POST /webhooks/providers/99food | PUBLIC',
  'POST /webhooks/providers/ifood | PUBLIC',
  'POST /webhooks/providers/ifood/:publicId | PUBLIC',
  'PUT /bills/:id/splits | bill.payment.register',
  'PUT /channel-prices/connections/:publicId/products/:productId | menu.manage+product.view',
  'PUT /channel-shipping/external-order/:deliveryOrderId | delivery.manage | ReleaseCapabilityGuard',
  // 28/09/2026 (Entregas V3 8.3) — mudar o modo e as regras da Sinapse da
  // filial e configurar a entrega: `delivery.config.manage`, a mesma das
  // zonas e da taxa. If-Match da revisao e trilha na mesma transacao.
  'PUT /delivery/sinapse/config | delivery.config.manage | ReleaseCapabilityGuard',
  // 28/09/2026 (Entregas V3 8.5) — mudar ou desativar embalagem e regra de
  // qualidade: a mesma permissao, If-Match da revisao da linha.
  'PUT /delivery/sinapse/quality/packaging/:id | delivery.config.manage | ReleaseCapabilityGuard',
  'PUT /delivery/sinapse/quality/rules/:id | delivery.config.manage | ReleaseCapabilityGuard',
  'PUT /fiscal/bills/:billId/recipient | bill.payment.register',
  'PUT /fiscal/categories/:categoryId/codes | settings.manage',
  'PUT /fiscal/products/:productId/codes | settings.manage',
  'PUT /fiscal/profile | settings.manage',
  'PUT /floor-maps/:id/layout | floor_map.edit',
  'PUT /floor-maps/:id/studio | floor_map.edit',
  'PUT /integrations/connections/:publicId/authority | settings.manage | ReleaseCapabilityGuard',
  'PUT /integrations/connections/:publicId/merchant/customer-requests | settings.manage | ReleaseCapabilityGuard',
  'PUT /integrations/connections/:publicId/merchant/opening-hours | settings.manage | ReleaseCapabilityGuard',
  'PUT /integrations/connections/:publicId/product-links | settings.manage | ReleaseCapabilityGuard,StepUpGuard',
  'PUT /payments/accounts/pagbank/identity | settings.manage',
  'PUT /payments/accounts/routing | settings.manage',
  'PUT /products/:id/modifier-groups | product.manage',
  'PUT /products/:id/recipe | inventory.manage',
  'PUT /products/reorder | product.manage',
  'PUT /public/v1/s/:storeSlug/half-invites/:code | PUBLIC | PublicStoreGuard',
  // Loja App v5 / B2 — escritas da conta do cliente (perfil, novo endereco
  // copiado do token de cotacao assinado); uso unico por Idempotency-Key.
  'PUT /public/v1/s/:storeSlug/me | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'PUT /public/v1/s/:storeSlug/me/addresses | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'PUT /public/v1/s/:storeSlug/me/addresses/:id | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard',
  'PUT /roles/:id/permissions | role.manage | StepUpGuard',
  'PUT /users/:id/roles | user.manage | StepUpGuard',
  'PUT /v1/storefront/banners/order | branch.manage',
  'PUT /v1/storefront/config | branch.manage',
  'PUT /v1/storefront/config/free-delivery | branch.manage',
  'PUT /v1/storefront/config/opening-exceptions | branch.manage',
  'PUT /v1/storefront/config/opening-hours | branch.manage',
  'PUT /v1/storefront/config/pause | branch.manage',
  'PUT /v1/storefront/config/slug | branch.manage',
  'PUT /v1/storefront/coupons/:id/active | branch.manage',
  'PUT /v1/storefront/loyalty | tenant.manage',
  'PUT /v1/storefront/stories/order | branch.manage',
];

describe('inventario de autoridade das rotas', () => {
  const routes = collectModuleRoutes(AppModule);

  /** A mesma linha que a lista congelada guarda, montada a partir do real. */
  function describeAuthority(route: (typeof routes)[number]) {
    const authority = route.publicReason
      ? 'PUBLIC'
      : (route.permissions?.join('+') ?? 'AUTHENTICATED');
    const extraGuards = [
      ...new Set(route.guards.filter((guard) => !BASELINE_GUARDS.has(guard))),
    ].join(',');
    return `${route.route} | ${authority}${
      extraGuards ? ` | ${extraGuards}` : ''
    }`;
  }

  it('enxerga o grafo inteiro de rotas do AppModule', () => {
    // Piso de sanidade, nao alvo: se a travessia quebrar (mudanca no Nest,
    // modulo dinamico novo), a comparacao abaixo poderia passar vazia contra
    // uma lista vazia e dar falsa seguranca. Eram 488 rotas em 29/08/2026.
    expect(routes.length).toBeGreaterThan(400);
  });

  it('afirma a autoridade de CADA rota registrada, sem sobra nem falta', () => {
    const current = routes.map(describeAuthority).sort();

    if (process.env.ROUTE_AUTHORITY_INVENTORY_PRINT === '1') {
      // Modo AJUDANTE, nunca modo automatico: emite a lista nova para quem vai
      // revisar colar aqui. O teste continua afirmando o mesmo.
      //
      // ATENCAO AO COLAR — a armadilha medida em 29/08/2026. A lista gerada
      // contem SO as linhas de rota. Os comentarios que explicam cada achado
      // revisado (a permissao de LGPD, a das tres operacoes do dono da
      // assinatura, a do vigia da impressao) vivem INTERCALADOS neste array e
      // nao existem no que sai daqui. Colar a lista inteira por cima do array
      // apaga essa prosa em silencio, e o `git diff` e o unico lugar onde ela
      // ainda aparece. Reponha os blocos antes de dar a regeneracao por feita.
      //
      // `ROUTE_AUTHORITY_INVENTORY_FILE` escreve num arquivo em vez do console:
      // e o canal exato, sem prefixo de jest para limpar linha a linha.
      const rendered = `\n${current
        .map((line) => `  '${line.replace(/'/gu, "\\'")}',`)
        .join('\n')}\n`;
      const target = process.env.ROUTE_AUTHORITY_INVENTORY_FILE;
      if (target) {
        writeFileSync(target, rendered, 'utf8');
      } else {
        console.log(rendered);
      }
    }

    // Igualdade de conjunto inteiro: pega a rota nova sem revisao E a linha
    // orfa de uma rota que deixou de existir.
    expect(current).toEqual([...ROUTE_AUTHORITY_INVENTORY]);
  });

  it('nao deixa @RequirePermissions decorativo: quem exige permissao declara o PermissionGuard', () => {
    // `@RequirePermissions` sozinho e um comentario: sem o guard na cadeia,
    // ninguem le o metadado e a rota fica aberta a qualquer sessao. O guard
    // pode vir da classe ou do metodo — as duas formas contam.
    const decorative = routes
      .filter(
        (route) =>
          route.permissions !== null &&
          !route.guards.includes('PermissionGuard'),
      )
      .map((route) => `${route.route} (${route.controller}.${route.handler})`);

    expect(decorative).toEqual([]);
  });

  it('so aceita rota autenticada sem permissao na lista revisada', () => {
    // Rota dentro do JWT e sem permissao nenhuma vale para TODO usuario
    // logado, do faxineiro ao dono. Isso pode ser certo (a propria identidade,
    // o proprio MFA) — mas nunca por esquecimento.
    const unreviewed = routes
      .filter(
        (route) =>
          !route.publicReason &&
          route.permissions === null &&
          !route.guards.includes('SuperAdminGuard') &&
          !(route.route in AUTHENTICATED_ONLY),
      )
      .map((route) => `${route.route} (${route.controller}.${route.handler})`);

    expect(unreviewed).toEqual([]);
  });

  it('exige justificativa descritiva em cada rota apenas-autenticada', () => {
    for (const [route, reason] of Object.entries(AUTHENTICATED_ONLY)) {
      expect(`${route}: ${reason}`.length).toBeGreaterThanOrEqual(60);
    }
  });

  it('nao deixa entrada morta em AUTHENTICATED_ONLY', () => {
    // A excecao que deixou de ser necessaria e tao perigosa quanto a que
    // faltou: ela envelhece como aprovacao herdada de uma rota que mudou.
    const registered = new Set(routes.map((route) => route.route));
    const stale = Object.keys(AUTHENTICATED_ONLY).filter(
      (route) => !registered.has(route),
    );

    expect(stale).toEqual([]);
  });

  it('poe toda rota de /platform sob o SuperAdminGuard', () => {
    const platform = routes.filter((route) =>
      route.path.startsWith('/platform'),
    );
    expect(platform.length).toBeGreaterThan(20);

    const unguarded = platform
      .filter((route) => !route.guards.includes('SuperAdminGuard'))
      .map((route) => route.route);

    expect(unguarded).toEqual([]);
  });

  it('so eleva a super-admin fora de /platform na impersonacao', () => {
    // O `SuperAdminGuard` chama `elevateToPlatform`, que abre escopo
    // CROSS-TENANT. Uma segunda rota assim, fora do prefixo que a torre
    // inteira vigia, e exatamente o tipo de porta que ninguem procura.
    const elevated = routes
      .filter(
        (route) =>
          route.guards.includes('SuperAdminGuard') &&
          !route.path.startsWith('/platform'),
      )
      .map((route) => route.route)
      .sort();

    expect(elevated).toEqual([...SUPER_ADMIN_OUTSIDE_PLATFORM].sort());
  });

  it('fecha o vocabulario: nenhuma rota exige permissao fora do catalogo RBAC', () => {
    // Este e o invariante que nao tem como ser pego por revisao humana:
    // `@RequirePermissions('report.veiw')` compila, passa no lint, e torna a
    // rota inalcancavel por TODO MUNDO — inclusive pelo dono — porque nenhum
    // cargo jamais tera essa chave. O sintoma e "a tela nao abre para
    // ninguem", e a causa esta a tres letras de distancia.
    //
    // O catalogo NAO e redigitado aqui: e `PERMISSION_CATALOG`, o mesmo que
    // `prisma/seed.ts` grava e do qual `TenantsService` clona os cargos.
    const known = new Set(PERMISSION_KEYS);
    const orphans = routes
      .flatMap((route) =>
        (route.permissions ?? []).map((permission) => ({ route, permission })),
      )
      .filter(({ permission }) => !known.has(permission))
      .map(({ route, permission }) => `${route.route} -> ${permission}`);

    expect(orphans).toEqual([]);
  });

  it('nao deixa rota publica carregando permissao (contradicao de contrato)', () => {
    // Rota fora do JWT nunca tem usuario para o `PermissionGuard` inspecionar.
    // Uma permissao ali e uma falsa sensacao de defesa: o guard responderia
    // 401 por falta de sessao, e nao 403 por falta de autoridade — ou, pior,
    // deixaria passar se a rota tambem fosse marcada publica no guard.
    const contradictory = routes
      .filter((route) => route.publicReason !== null && route.permissions)
      .map((route) => `${route.route} (${route.controller}.${route.handler})`);

    expect(contradictory).toEqual([]);
  });
});
