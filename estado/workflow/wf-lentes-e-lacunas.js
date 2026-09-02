export const meta = {
  name: 'plano-unico-lentes-e-lacunas',
  description: 'Segunda lente de revisão (dinheiro; segurança e tenant) nos clusters de pagamento E1, análise de interações entre os 5 clusters fundidos e crítico de completude do plano',
  phases: [
    { title: 'Lentes E1', detail: 'duas lentes independentes por cluster de pagamento' },
    { title: 'Interações', detail: 'árvore fundida dos 5 clusters, interações semânticas' },
    { title: 'Lacunas', detail: 'o que do plano nenhum cluster nem PR cobre' },
  ],
}

const PRE = '/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/agent-preamble.md'

const CLUSTERS = [
  { id: 'e1-cupom-e-aceite', etapa: 'E1', title: 'Cupom fecha de ponta a ponta e o pos-pagamento nao se perde', spec: `
Arquivos-chave: services/api/src/public-store/public-order-inbox.service.ts (aceite/materializacao e releaseAfterPayment), services/api/src/coupons/coupons.service.ts (redeemOnAccept, ~linha 351), specs vizinhos.
(a) P0 verificado: CouponsService.redeemOnAccept nunca e chamado em producao. Chame-o dentro da transacao de materializacao do aceite (o cabecalho do metodo diz que ele e "a unica escrita que move redeemedCount" e que "e chamado pelo ACEITE, dentro da transacao dele"). Teto global (maxRedemptions) e cota por telefone (maxRedemptionsPerPhone) passam a ser exequiveis. Teste de integracao: dois aceites com o mesmo telefone acima da cota -> o segundo e recusado/registrado conforme a regra do dominio; o contador global sai de zero.
(b) P0 verificado: o select do aceite (~linhas 885-916) nao le discountCents nem couponId, e directOrders.create (~1147-1177) nasce sem desconto. Trace ate o fim: o total da conta interna e recalculado dos itens ou herda totalCents? Faca o desconto e o couponId atravessarem o aceite de forma consistente, e prove por teste que a conta interna fecha no mesmo total que o cliente viu e pagou (totalCents do ticket).
(c) P1: releaseAfterPayment deixa o aviso de pedido novo e o aceite automatico do pedido PAGO fora do CAS, e nenhuma varredura os recupera (um crash entre o commit e o efeito perde o efeito). Escolha entre: registrar os efeitos pendentes de forma idempotente e reexecuta-los por varredura/job (preferido), ou executa-los dentro do mesmo mecanismo transacional pos-commit com retry. Teste que simula a falha entre commit e efeito e prova a recuperacao.
Regras de dinheiro: nunca liberar pedido nao pago; nunca cobrar/descontar duas vezes; idempotencia por chave existente. Rode as suites de integracao de public-store, coupons e payments pertinentes.` },
  { id: 'e1-cartao-valor-e-cancelamento', etapa: 'E1', title: 'Cartao confere o valor capturado; cancelar devolve estoque e respeita cobranca ativa', spec: `
Arquivos-chave: services/api/src/payments/payment-charges.service.ts (trilho de cartao que marca PAID; compare com a guarda de valor que o Pix tem), services/api/src/orders/orders.service.ts (cancelar pedido enviado), services/api/src/inventory/* (baixa de estoque no envio), specs vizinhos.
(a) P1: o trilho de CARTAO marca a cobranca PAID e libera o pedido sem conferir o VALOR capturado. Aplique a mesma guarda do Pix: valor capturado diferente do cobrado -> nao marca PAID, marca para conciliacao (estado/flag existente do reconciliador) e alerta. Teste de integracao/unitario com valor divergente -> pedido nao liberado; valor igual -> liberado.
(b) P1: cancelar pedido ja enviado nunca devolve o estoque baixado no envio. Devolva o estoque no cancelamento (idempotente; nao devolver duas vezes). Teste.
(c) P1: cancelar pedido enviado apaga itens da conta e derruba o total sem a guarda de cobranca online ativa - o QR continua cobravel pelo valor antigo. Regra conservadora: com cobranca online PENDING ativa, cancelar precisa expirar/cancelar a cobranca no provedor (via porta existente) ou recusar com motivo claro; nunca deixar QR vivo para pedido cancelado. Teste.
Rode as suites de integracao de payments, orders e inventory pertinentes.` },
  { id: 'e1-chargeback', etapa: 'E1', title: 'Chargeback e disputa deixam de nao existir', spec: `
Hoje nao ha estado, webhook, tela nem runbook para chargeback/disputa de cartao (Mercado Pago). Implemente o minimo correto e conservador:
- estado de cobranca para disputa/chargeback (enum existente de status de charge ou tabela de eventos; se precisar de migration Prisma, crie-a com nome canonico e observe que migration muda fingerprint de schema - registre em notes);
- ingestao: o webhook do Mercado Pago (services/api/src/payments/mercadopago-*; veja como o webhook de pagamento reconsulta o provedor) passa a reconhecer pagamento com status charged_back / in_mediation / refunded originado do provedor e o topico de chargebacks, sempre reconsultando o provedor antes de mudar estado (nunca confiar no corpo do webhook);
- efeito no dominio: pedido/charge marcados como em disputa; razao (ledger) registra o lancamento de estorno forcado quando o chargeback e consumado; nada libera pedido novo;
- alerta pelo canal de observabilidade existente (services/api/src/observability ou alert delivery) com texto em portugues para o dono;
- superficie no painel: lista/estado visivel onde ja existem cobrancas (componente de pagamentos ou pedido) - minimo: badge e texto explicando;
- runbook docs/runbooks/chargeback.md (o que fazer, prazos, como responder no Mercado Pago).
Testes: webhook de chargeback simulado (com reconsulta dublada) -> estado muda, alerta emitido, ledger consistente; webhook forjado sem confirmacao do provedor -> ignorado. Nao invente formato de API: leia o cliente Mercado Pago existente e a documentacao ja citada em comentarios; se um campo do provedor for desconhecido, trate como opcional e registre em notes.` },
  { id: 'e2-readiness-e-shutdown', etapa: 'E2', title: 'Readiness responde so pelo proprio processo; shutdown respeita o lock dos jobs', spec: `
Arquivos-chave: services/api/src/health/health.controller.ts (~116-136 e ~469-475: fleetReady exige os 4 workers), services/api/src/telemetry/graceful-shutdown.ts (orcamento 20s), deploy/railway/*/railway.json (drainingSeconds), scripts/check-deploy-contract.mjs (pode fixar valores), specs de health.
(a) P0 de operacao: /api/health/ready (healthcheck da Railway) reprova quando QUALQUER dos 4 workers some ou quando o Redis oscila - um worker-analytics em OOM tira a loja do ar. Separe as perguntas: /ready responde SO o que ESTE processo precisa para servir HTTP com seguranca (banco; e Redis apenas se o processo nao consegue aceitar pedido sem ele - justifique no comentario); a saude da frota continua em /health/fleet (rota propria, ja existe) e e o vigia externo quem alerta. O corpo do 503 publico de /ready nao pode expor topologia interna (nomes de servico Railway) - isso fica no /health/fleet autenticado.
(b) P1: orcamento de graceful shutdown (20s) menor que o lockDuration dos jobs (120s) e que o drainingSeconds da Railway: job em voo e abortado. Alinhe: orcamento >= lock dos jobs e <= draining da Railway; adicione estado 'draining' em que readiness responde 503 ANTES de fechar o socket.
Testes unitarios do controller e do shutdown que falham no codigo atual. Rode node ./scripts/check-deploy-contract.mjs e ajuste o contrato se ele fixar os numeros antigos (explicando no comentario).` },
  { id: 'e2-tenant-harness-e-retencao', etapa: 'E2', title: 'Harness seguro de tenant enforce e retencao que roda no boot', spec: `
(a) GO-TOOL-06: crie scripts/tenant-enforce-harness.mjs (ou em services/api/scripts se precisar do Prisma) que, contra uma API alvo (URL + credenciais por env), cria/usa um par de tenants sinteticos e executa sondas cross-tenant de leitura e escrita esperando negacao, com sonda de controle (mesmo tenant) esperando sucesso, kill-switch por env, saida JSON sanitizada (evidencia) e codigo de saida fail-closed. Leia antes: services/api/src/tenancy ou guard de tenant (TENANT_GUARD_MODE log/canary/enforce), docs/runbooks existentes sobre tenant, scripts/check-tenant-isolation.mjs e check-tenant-query-scoping.mjs. Testes em scripts/tests com servidor HTTP dublado. Runbook docs/runbooks/tenant-enforce.md com a sequencia canary 60 min + 24 h -> enforce.
(b) Retencao (LGPD): services/api/src/data-retention/retention.monitor.ts - a primeira varredura so ocorre 24h apos o boot, entao qualquer restart zera o contador e a purga pode nunca rodar. Faca a primeira varredura ocorrer no boot (com jitter curto e lock distribuido se existir), mantendo as flags com default false (ligar e decisao juridica do dono - registre em ownerActions). Documente as envs. Teste unitario que prova varredura no boot quando a flag esta ligada.` },
  { id: 'e3-sinapse', etapa: 'E3', title: 'Sinapse deixa de fingir normalidade e o chat cabe na tela', spec: `
Arquivos-chave: apps/web/src/components/brain/ShiftCommand.tsx (~236-241: degraded vem de regex sobre texto e da origem do briefing), apps/web/src/components/brain/BrainCenter.tsx (24 ocorrencias de '?? []'), apps/web/src/components/brain/shift-command-model.ts (~429-441 ramo 'controlled' com zeros), CSS do chat espalhado em apps/web/src/styles.css (~15256: height calc(100dvh - 142px); min-height 500px; overflow hidden), shift-command.css (~1738 e ~1934: duas outras formulas de altura) e brain-legacy (classes .bchat-*), apps/web/src/components/brain/BrainChat.tsx.
(a) P0: derive 'degraded' do estado das consultas obrigatorias (isError || isPending || isPaused), nao do briefing nem de regex sobre string de interface; troque '?? []' por um envelope { state, data } nas fontes obrigatorias; o modelo ja tem 'limited' e 'unknown' - alimente-os. Teste: API caida -> tela diz que nao sabe, nunca 'sob controle'.
(b) 4 P0 mecanicos do CSS: consolide as regras do chat (hoje ~113 em tres arquivos) num unico apps/web/src/components/brain/brain-chat.css importado pelo componente; UMA formula de altura vinda das variaveis do shell (o painel irmao em shift-command.css ~1738 faz certo, 'SEM PISO DE ALTURA, de proposito'); cadeia height:100% + min-height:0 no filho flex; scroll pertence ao transcript; sem min-height 500px; tipografia em rem; input em 16px (zoom do iOS); alvos de 44px (.bchat-back); prefers-reduced-motion cobrindo os 9 keyframes; icone da Sinapse nao pintado de cinza por seletor de tipo (.bchat-title span); banner de suporte nao empurra o compositor. Verifique em Chromium 320x568 e 980x600 (use o gate do painel na rota /app/ai apos build, ou um script CDP curto) que o compositor fica visivel e nao ha corte no rodape. Remova as regras antigas dos tres arquivos no mesmo commit.
Rode typecheck, lint (orcamento) e testes do painel.` },
  { id: 'e3-verdade-remota-kds-erros', etapa: 'E3', title: 'Erro nunca parece vazio; KDS desfaz com estado; loja nao mostra transporte como titulo', spec: `
(a) Painel (apps/web): 403 nao existe como estado - permissao negada aparece como falha de servidor com 'tentar de novo'. Introduza o estado 'forbidden' nos componentes de dados/estado (procure o componente de estado vazio/erro do design system, ex. DataState/EmptyState) com texto proprio e sem botao de retry; erro nunca renderiza com a classe de vazio; 'descartar sugestao' que falha em silencio passa a dar feedback. Adicione os PRIMEIROS testes de componente MONTADO do repositorio: verifique se @testing-library/react e jsdom existem no store offline (pnpm add so se existirem offline; senao use react-dom/server renderToString + node:test para asserir o HTML). Testes: 403 -> texto de permissao; erro -> nunca a classe/texto de vazio.
(b) KDS (apps/web/src/kds/KdsBoard.tsx, KdsTicketCard.tsx): o 'desfazer' de 5s aplica .kds-ticket.is-pending que nao tem regra CSS (sem estado visual) e nao sobrevive a F5; o monitor reimprime a fila inteira a cada carregamento com todas as previas abertas. De estado visual ao pendente (barra/contador), persista o pendente (sessionStorage/localStorage com expiracao) para sobreviver a F5, e nao reimprima em massa no carregamento (so novos tickets). Testes de logica pura + o que for possivel montado.
(c) Loja (apps/menu/src/api.ts ~903-914 e telas): 'unavailable', 'malformed' e nomes de header HTTP chegam a tela como titulo; todo 409 no checkout vira 'loja fechada' e todo 400 'revise a sacola'; o limite de tentativas de pagamento nao diz se alguma cobranca passou. Ramifique por 'code' do corpo (nunca por status), nunca renderize string de transporte; quando o limite de tentativas bate, diga se ha cobranca em aberto e o que fazer. Na API, as ~14 mensagens publicas sem acento (grep em services/api/src/public-store por strings de erro ao cliente) ganham acento. Contratos de texto da loja (apps/menu/*.test.mjs) e allow-lists precisam continuar verdes; teste que reprova a string interna.` },
  { id: 'e4-loja-cascata-e-escala', etapa: 'E4', title: 'A loja publica ganha cascata declarada, escala inteira e accent de verdade', spec: `
Arquivos-chave: apps/menu/src/shop-tokens.css, shop.css, shop-v2.css, shop-paridade.css, shop-rodada2.css (7 folhas; 214 conflitos por ordem de import), apps/menu/src/main.tsx (ordem de import), apps/menu/src/components/ProductCard.tsx, MenuScreen.tsx, CartScreen/CheckoutScreen.
(a) Declare '@layer reset, tokens, base, primitives, components, screens, a11y' UMA vez no topo (main.tsx ou shop-tokens.css) e envolva CADA folha existente na sua camada (shop-paridade e shop-rodada2 em screens; demais em components/base) SEM mudar regra alguma - a ordem declarada substitui 'vence quem importa por ultimo'. Depois, remova o piso de 14px com !important que mata a escala em p/li/label; defina a escala de 5 degraus em tokens (clamp) e troque literais de font-size por tokens; adicione um teste (node --test, varrendo os .css) que reprova font-size literal fora de shop-tokens.css e !important novo.
(b) O accent da filial nao pinta 21 seletores, inclusive o anel de foco (fica terracota em toda loja): faca todos derivarem do token de accent da filial; teste de token.
(c) Controles mortos medidos pelo gate (o card do produto nao responde ao toque, so o '+') e CTA da sacola abaixo da dobra no desktop com 8 itens: torne o card inteiro acionavel (mesma acao do '+', com semantica de botao/acessibilidade) e deixe o CTA da sacola fixo/visivel. Rode o gate de navegador nos dois modos; os numeros de controles mortos e CTA devem MELHORAR - regrave a baseline com --update-baseline e diga o antes/depois no retorno. Nenhum numero pode piorar.
Rode typecheck, testes, build da loja e o gate.` },
  { id: 'e4-loja-desempenho', etapa: 'E4', title: 'A loja publica fica rapida de verdade', spec: `
Achados (audit-achados.json, area de desempenho): apps/menu/serve.mjs comprime cada resposta com brotliCompressSync sem cache e em processo unico (TTFB degrada com concorrencia) e nao emite cache HTTP util; vite.config.ts com cssCodeSplit:false (292KB de CSS render-blocking); index.html sem preconnect/preload de fonte e boot em cascata de 5 niveis ate o LCP; shop-v2.css poe todo card com opacity:0 e delay ate 200ms (LCP adiado 300-500ms); fontsSettled segura a troca esqueleto->conteudo ate 350ms; formatMoney (packages/money-core) instancia dois Intl.NumberFormat por chamada; App.tsx sem React.memo, useCart devolve objeto novo a cada render; MenuScreen busca sem debounce e sem virtualizacao; poll de disponibilidade a cada 25s com 6 consultas; dois backdrop-filter na rolagem; API: GET /public/v1/s/:storeSlug (public-store.controller.ts) sem Cache-Control e emitindo cartSession assinado a cada resposta; public-menu.service.ts encadeia 5 idas ao Postgres em serie.
Implemente, medindo antes/depois com o gate de navegador (LCP/INP/CLS) e o tamanho do build: cache de brotli por asset (pre-comprimir no boot ou cache por etag) em serve.mjs; cssCodeSplit true (verifique que o CSS das telas lazy continua carregando sem FOUC); preconnect/preload das duas fontes latin no index.html; cards visiveis no primeiro frame (animar so depois do LCP ou so no scroll); cache do Intl em formatMoney; React.memo no ProductCard e useCart estavel; debounce de 150ms na busca; catalogo com Cache-Control adequado e ETag no GET publico (cartSession nao pode virar cacheavel - separe o que e por sessao do que e catalogo); consultas do catalogo em paralelo (Promise.all) onde nao ha dependencia. Virtualizacao so se for simples e sem quebrar o scroll-spy; senao registre em notes. srcset/pipeline de imagem: investigue o formato das URLs de midia; se a API/servidor de midia aceita parametro de largura, gere srcset; se nao, deixe 'sizes' e 'decoding=async' e registre em ownerActions que o bucket R2 de midia e pre-requisito.
Rode typecheck, testes e build da loja, gate nos dois modos (numeros nao podem piorar; regrave baseline so na melhora), e os testes de public-store da API se tocar no controller.` },
  { id: 'e5-salao-impressao-fila-turno', etapa: 'E5', title: 'Comanda no papel, fila offline honesta, turno que so fecha certo', spec: `
Achados: services/api/src/edge-print/edge-print-spool.service.ts (spool in-memory sem transporte nem produtor; unico caminho real e window.print); apps/web/src/lib/thermal-printer.ts (todo documento vai para a primeira porta autorizada; sem roteamento cozinha/bar/caixa); apps/web/src/components/documents/PrintButton.tsx (carimbo 'impressa' gravado ANTES do dialogo do SO; cancelar apaga da fila de auto-print para sempre); packages/offline-sync/src/index.ts (fila do garcom descarta item recusado e MESMO ASSIM envia a comanda; sem trava entre abas; execute() fura FIFO com rede de pe); apps/web/src/kds/offline-queue-schema.ts (justificativa aponta para @SkipHttpIdempotency inexistente); services/api/src/shifts/shifts.service.ts (turno fecha com mesa aberta/conta aberta/producao pendente; bloqueio furavel por force sem CAS); apps/web/src/components/table-action/TableOperationModal.tsx (enviar rodada e no-op silencioso quando o rascunho nao voltou; ignora itens otimistas que falharam).
Implemente: (a) roteamento de impressao por tipo de documento (cozinha/bar/caixa) com configuracao por impressora nas configuracoes da filial (persistida onde as configuracoes de impressao ja vivem; migration so se inevitavel) e carimbo 'impressa' apenas apos confirmacao (evento afterprint / promessa do transporte), sem apagar da fila no cancelamento; spool do edge-print persistido (DB) com API de claim/ack para um agente local futuro - se exigir migration, faca-a e registre em notes; (b) offline-sync: item recusado nunca vai para a cozinha (a comanda so segue com os itens aceitos e o garcom ve o recusado), trava entre abas com Web Locks (a loja ja usa), FIFO respeitado; corrija a justificativa do KDS; (c) fechar turno com CAS (versao/expectedState) e motivo obrigatorio para forcar, registrado; (d) enviar rodada nunca e no-op silencioso: avisa e reenvia quando o rascunho voltar; itens otimistas que falharam sao mostrados.
Testes: unitarios do offline-sync (falham antes), integracao de shifts, unit do PrintButton/thermal-printer (logica pura extraida se preciso). ownerActions: impressora termica real para a prova de papel.` },
  { id: 'e5-painel-tipografia-rem-css', etapa: 'E5', title: 'O painel respeita a fonte do sistema e carrega menos CSS', spec: `
Medido: apps/web tem 2.143 font-size em px em 68 folhas CSS; 176 !important; CSS de entrada de 437KB (75KB gzip) em toda rota; 838 seletores usam [data-ui-version="2"] so para vencer especificidade.
(a) Codemod controlado: converta 'font-size: <N>px' para rem (base 16: N/16, 4 casas) em apps/web/src/**/*.css e em estilos inline/CSS-in-JS onde houver literal de font-size, preservando geometria identica em 100% de zoom; ignore valores de icones/afins onde px e intencional (documente a lista de excecoes). Preferivel: mapear os tamanhos mais frequentes para tokens de tipografia do design system (apps/web/src/design-system/v2/tokens.css) e usar var(--...) onde o tamanho coincide com um degrau. Adicione um teste (node --test) que reprova font-size literal em px fora da lista de excecoes.
(b) CSS por rota: habilite cssCodeSplit no vite do painel e garanta que folhas de rotas lazy nao entrem no entry; meca o CSS do entry antes/depois (alvo <= 40KB gzip; registre o numero alcancado mesmo se nao bater).
Verificacao: build do painel; gate do painel em ao menos 3 rotas (/app/overview, /app/kitchen, /waiter/tables) em compact e desktop comparando com scripts/baselines/web-browser-quality.json - geometria deve ficar identica (baseline compara estrutura/geometria). Se alguma rota divergir, restrinja a conversao ate ficar identica. Registre em notes que o PR de integracao precisa do marcador mawall-full-ci para os 8 shards Chromium.` },
  { id: 'e6-seguranca-ci-e-auth', etapa: 'E6', title: 'ZAP com dono, lane de analise estatica de verdade, MFA e senha por permissao', spec: `
(a) ZAP: o job dast-baseline em .github/workflows/security.yml roda com fail_action:false e os alertas Medium (M4) nunca foram nomeados. Use as ferramentas do GitHub (ToolSearch: mcp__github__actions_list / actions_get download_workflow_run_artifact) para baixar o artifact ZAP mais recente do repositorio, nomeie cada alerta (id, nome, count, evidencia) num arquivo docs/security/zap-triage.md com decisao por alerta (corrigir na origem, aceitar com justificativa, falso positivo), crie .zap/rules.tsv com a triagem e torne o job bloqueante para High (e Medium sem triagem) - mantendo-o manual (workflow_dispatch) como hoje. Corrija na origem o que for header/config simples (Caddyfile ou serve.mjs). Se nao houver artifact, faca a triagem pelo ultimo relatorio disponivel em docs/releases/evidence e diga no retorno.
(b) GO-TOOL-07: CodeQL fica skipped (repositorio privado sem GHAS). Adicione na ronda diaria (schedule/dispatch) uma lane 'Semgrep registry rulesets' com rede (p/security-audit, p/nodejs, p/typescript, p/react), nao bloqueante, gerando artifact SARIF/JSON - documentada como equivalente formal ate haver CodeQL. Como voce toca em security.yml, atualize o pin TRUSTED_SECURITY_WORKFLOW_SHA256 em scripts/lib/go-promotion-git.mjs e o runbook docs/runbooks/go-promotion.md, e rode node ./scripts/gate-local.mjs --self-test-plan e node --test scripts/tests/go-promotion-git.test.mjs.
(c) Auth: services/api/src/auth/mfa.service.ts - desafio de MFA sem contador de tentativas e o segundo fator errado nao arma o lockout: adicione contador e lockout coerentes com o lockout de senha; services/api/src/auth/password-policy.ts - politica de senha forte decidida pela chave do cargo, nao pelas permissoes efetivas, e a promocao de cargo nao reavalia: decida pelas permissoes efetivas e reavalie na promocao; services/api/src/auth/identity-action.service.ts - anonimo que sabe o e-mail revoga o link de recuperacao vigente da vitima: exija prova (o proprio token) ou restrinja. Testes unitarios/integracao que falham antes.` },
  { id: 'e6-lgpd', etapa: 'E6', title: 'A loja pede consentimento, o dado pessoal tem prazo e a eliminacao e completa', spec: `
Achados: apps/menu/src/screens/CheckoutScreen.tsx (loja nao registra consentimento nem identifica o controlador; privacyConsentAt nunca e escrito); apps/menu/src/state/customer.ts (nome, telefone e endereco no localStorage sem prazo); apps/menu/src/state/public-order-transaction.ts (snapshot completo do pedido no localStorage para sempre); services/api/src/customers/data-subject.service.ts (eliminacao nao toca Order.customerName/customerPhone e nem os reporta; acesso/eliminacao escopados a UMA filial sem dizer que existem outras); services/api/src/public-store/public-order-inbox.service.ts (Order.fulfillmentNote recebe o endereco completo e nao existe para nenhum mecanismo de LGPD); apps/web/src/components/customers/CustomerPrivacyActions.tsx (exportacao em JSON claro sem expiracao).
Implemente: consentimento explicito no checkout com identificacao do controlador (nome da filial/razao social disponivel no perfil publico; se nao houver campo, use o nome da loja e registre em ownerActions o CNPJ/razao social), gravando privacyConsentAt no ticket/pedido (respeite allow-lists dos dois lados); TTL de 30 dias para a identidade do cliente e para o snapshot do pedido no localStorage (savedAt + expiracao na leitura); eliminacao do titular cobrindo Order.customerName/customerPhone e fulfillmentNote (anonimizacao preservando o razao financeiro), com relatorio dizendo o que sobrou e que outras filiais podem ter dados; exportacao com aviso e expiracao do arquivo (sem cifragem se nao houver primitiva pronta - registre). Textos em portugues com acento. Testes: integracao de data-subject (falham antes), contratos da loja (allow-list e TTL).` },
  { id: 'e6-observabilidade-rum', etapa: 'E6', title: 'Medir o que o cliente e o garcom sentem, e correlacionar jobs', spec: `
(a) RUM leve, sem dependencia externa: endpoint POST /api/public/v1/rum (rate-limited pelo throttle existente, amostrado, sem PII, corpo minusculo validado: app, route, metric LCP|INP|CLS, value, connection, device class) alimentando histogramas/gauges Prometheus expostos em /api/metrics (veja services/api/src/observability/metrics.controller.ts e o registro de metricas existente). Coletor de ~60 linhas na loja (apps/menu) e no painel (apps/web) usando PerformanceObserver (largest-contentful-paint, event timing para INP, layout-shift para CLS), enviado por sendBeacon no pagehide, com amostragem por env/flag e desligado em teste. Respeite CSP e allow-lists; documente em docs/runbooks/observability (secao RUM) como ler.
(b) services/api/src/observability/structured-logger.ts e processadores de job (services/api/src/jobs ou background): logs de worker e de execucao de job nao carregam requestId nem traceId. Propague um traceId/jobId por execucao (AsyncLocalStorage ja existe no kernel de idempotencia - reuse o padrao) e inclua nos logs.
Testes: unit do endpoint (validacao, amostragem, rate-limit), unit do logger (traceId presente), contratos da loja se tocar em allow-list.` },
]

const IMPL_SCHEMA = {
  type: 'object',
  properties: {
    cluster: { type: 'string' },
    status: { type: 'string', enum: ['done', 'partial', 'failed'] },
    branch: { type: 'string' },
    headSha: { type: 'string' },
    commits: { type: 'array', items: { type: 'string' } },
    changedFiles: { type: 'array', items: { type: 'string' } },
    validations: { type: 'array', items: { type: 'object', properties: { command: { type: 'string' }, ok: { type: 'boolean' }, detail: { type: 'string' } }, required: ['command', 'ok', 'detail'] } },
    testsFailingBefore: { type: 'array', items: { type: 'string' } },
    ownerActions: { type: 'array', items: { type: 'string' } },
    blockers: { type: 'array', items: { type: 'string' } },
    notes: { type: 'string' },
  },
  required: ['cluster', 'status', 'branch', 'headSha', 'commits', 'changedFiles', 'validations', 'testsFailingBefore', 'ownerActions', 'blockers', 'notes'],
}

const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    cluster: { type: 'string' },
    verdict: { type: 'string', enum: ['approve', 'changes'] },
    blocking: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, issue: { type: 'string' }, fix: { type: 'string' } }, required: ['file', 'issue', 'fix'] } },
    nonBlocking: { type: 'array', items: { type: 'string' } },
    validationsRun: { type: 'array', items: { type: 'object', properties: { command: { type: 'string' }, ok: { type: 'boolean' }, detail: { type: 'string' } }, required: ['command', 'ok', 'detail'] } },
    summary: { type: 'string' },
  },
  required: ['cluster', 'verdict', 'blocking', 'nonBlocking', 'validationsRun', 'summary'],
}

const implPrompt = (c) => `Leia primeiro, na integra, o preambulo em ${PRE} e siga-o a risca (worktree proprio, bootstrap, regras, commit, push, sem PR).

CLUSTER: ${c.id} (etapa ${c.etapa}) — ${c.title}

ESCOPO E DETALHE:
${c.spec}

CRITERIO DE PRONTO: cada defeito do escopo corrigido com teste que falha no codigo anterior; typecheck, lint (orcamento) e prettier dos pacotes tocados verdes; testes pertinentes verdes; commits pequenos e pushados em claude/plano/${c.id}. O que depender do dono vai em ownerActions e nao bloqueia o resto. Em duvida entre duas leituras, escolha a mais conservadora para dinheiro e isolamento (nunca liberar, pagar ou expor a mais) e explique em notes. Se um item do escopo se mostrar inviavel, faca os outros e registre o motivo em blockers com precisao (arquivo, linha, razao).`

const reviewPrompt = (c, r) => `Leia primeiro o preambulo em ${PRE}. Voce e um revisor ADVERSARIAL: seu trabalho e encontrar o que esta errado antes que va para producao (o merge em main faz deploy automatico na Railway).

CLUSTER: ${c.id} — ${c.title}
BRANCH: ${r.branch} (head ${r.headSha}); worktree em /home/user/MaWall-wt/${c.id} (se nao existir: git worktree add /home/user/MaWall-wt/${c.id} ${r.branch} e rode o bootstrap do preambulo).
O IMPLEMENTADOR AFIRMOU: ${JSON.stringify({ status: r.status, commits: r.commits, changedFiles: r.changedFiles, validations: r.validations, testsFailingBefore: r.testsFailingBefore, blockers: r.blockers, notes: r.notes })}

ESCOPO ORIGINAL:
${c.spec}

Faca: (1) git -C /home/user/MaWall-wt/${c.id} diff origin/main...HEAD — leia o diff inteiro; (2) confirme que cada defeito do escopo esta corrigido e coberto por teste que falharia antes (verifique revertendo mentalmente ou com git stash de um trecho quando for barato); (3) procure regressao: invariantes de dinheiro (nunca liberar sem pagar, nunca cobrar duas vezes), isolamento de tenant, allow-lists de resposta publica, orcamento de lint, prettier, skip/only, arquivos proibidos pelo preambulo (RELEASE_TRIGGER.md, docs/program, workflows sem pin), comentarios com acento dentro de codigo, dependencia nova nao offline; (4) RODE de verdade: typecheck e lint dos pacotes tocados e os testes adicionados/pertinentes (nao a suite integral); (5) verdict 'changes' com blocking preciso (arquivo, problema, correcao) se algo reprovar ou faltar; 'approve' so com evidencia. Itens de estilo vao em nonBlocking.`

const fixPrompt = (c, x) => `Leia primeiro o preambulo em ${PRE}. Voce corrige o branch ${x.impl.branch} do cluster ${c.id} (worktree /home/user/MaWall-wt/${c.id}; se nao existir, git worktree add nesse caminho com o branch e rode o bootstrap).

ITENS BLOQUEANTES DO REVISOR (todos precisam ser resolvidos):
${JSON.stringify(x.review.blocking, null, 1)}
NAO BLOQUEANTES (faca se for barato):
${JSON.stringify(x.review.nonBlocking, null, 1)}
RESUMO DO REVISOR: ${x.review.summary}

Corrija com testes, rode as validacoes dos pacotes tocados, commit(s) pequenos com o rodape obrigatorio, e git push. Retorne o objeto no schema.`


const DONE = [
 {
  "cluster": "e1-cartao-valor-e-cancelamento",
  "impl": {
   "status": "done",
   "branch": "claude/plano/e1-cartao-valor-e-cancelamento",
   "headSha": "e9c5f42a851e1c62cb1968681ffd805ab9897ba2",
   "commits": [
    "db7c1a6cefa3a9391daa8a2e9de1ea6f327fa7ae fix(pagamentos): cartão confere o valor capturado antes de marcar PAID",
    "9abace5037b65f2a7f44e9e5ba31fc9db3a331e6 fix(pedidos): cancelar pedido enviado devolve o estoque baixado no envio",
    "e9c5f42a851e1c62cb1968681ffd805ab9897ba2 fix(pedidos): cobrança online ativa trava o cancelamento do pedido enviado"
   ],
   "changedFiles": [
    "/home/user/MaWall-wt/e1-cartao-valor-e-cancelamento/restaurant-os/services/api/src/payments/payment-charges.service.ts",
    "/home/user/MaWall-wt/e1-cartao-valor-e-cancelamento/restaurant-os/services/api/src/payments/card-charge-lifecycle.spec.ts",
    "/home/user/MaWall-wt/e1-cartao-valor-e-cancelamento/restaurant-os/services/api/src/orders/orders.service.ts",
    "/home/user/MaWall-wt/e1-cartao-valor-e-cancelamento/restaurant-os/services/api/src/orders/order-cancel-stock-release.integration.spec.ts",
    "/home/user/MaWall-wt/e1-cartao-valor-e-cancelamento/restaurant-os/services/api/src/orders/order-cancel-active-charge.integration.spec.ts",
    "/home/user/MaWall-wt/e1-cartao-valor-e-cancelamento/restaurant-os/services/api/src/payments/pix-online-webhook.integration.spec.ts",
    "/home/user/MaWall-wt/e1-cartao-valor-e-cancelamento/restaurant-os/services/api/test/jest-integration.json"
   ],
   "validations": [
    {
     "command": "pnpm --filter api typecheck",
     "ok": true,
     "detail": "exit 0, sem erros TS"
    },
    {
     "command": "pnpm --filter api lint (lint-budget.mjs, inclui prettier)",
     "ok": true,
     "detail": "status PASS; divida total 1039, nenhuma regra acima do orcamento (no-unsafe-argument 222/222, no-unsafe-member-access 254/254, require-await 300/300, ...)"
    },
    {
     "command": "pnpm exec prettier --check <7 arquivos tocados>",
     "ok": true,
     "detail": "todos os .ts limpos; test/jest-integration.json ja nao era prettier-clean em origin/main (array moduleFileExtensions) e nao faz parte do gate — mantive so as 2 linhas inseridas, sem reformatar"
    },
    {
     "command": "pnpm check:spec-emit",
     "ok": true,
     "detail": "612 specs compilam para JS valido"
    },
    {
     "command": "node scripts/check-integration-specs-registered.mjs",
     "ok": true,
     "detail": "611 specs no disco, todos executados por alguma das 7 suites (as 2 novas registradas em jest-integration.json)"
    },
    {
     "command": "pnpm check:tenant-query-scoping",
     "ok": true,
     "detail": "2007 queries analisadas, nenhuma query nova sem tenantId (a consulta nova a paymentCharge em orders.service leva tenantId/branchId literais no where)"
    },
    {
     "command": "pnpm check:tenant-isolation",
     "ok": true,
     "detail": "160 models classificados, 58 relacoes criticas compostas, 112 constraints validadas"
    },
    {
     "command": "jest --config test/jest-unit.json src/payments/card-charge-lifecycle.spec.ts (ANTES da correcao, servico revertido via stash)",
     "ok": true,
     "detail": "2 failed, 16 passed — falharam exatamente 'valor DIVERGENTE nao vira PAID...' e 'valor ILEGIVEL ... tambem nao libera'; o caso 'valor IGUAL libera' passa no codigo antigo (guarda de regressao)"
    },
    {
     "command": "jest --config test/jest-unit.json src/payments/card-charge-lifecycle.spec.ts (DEPOIS)",
     "ok": true,
     "detail": "18 passed, 18 total"
    },
    {
     "command": "pnpm test:db-suite ./test/jest-integration.json --testPathPatterns='order-cancel-(stock-release|active-charge)' (ANTES, orders.service revertido via stash)",
     "ok": true,
     "detail": "5 failed, 1 passed — estoque ficou em 8 (esperado 10); devolucao repetida sem devolver; item em preparo: cancelamento resolveu; cobranca PENDING/PAID: cancelamento resolveu em vez de recusar. O caso 'EXPIRED nao trava' passa no codigo antigo (guarda de regressao)"
    },
    {
     "command": "pnpm test:db-suite ./test/jest-integration.json --testPathPatterns='(order-cancel-|pix-online-webhook|pix-charge-lifecycle|stranded-paid-release|inventory/)' (DEPOIS)",
     "ok": true,
     "detail": "11 suites: 10 passaram na primeira rodada (67 testes, 65 ok); as 2 falhas eram os casos de CORRIDA 'webhook PAID x cancelamento' em pix-online-webhook.integration.spec.ts, cuja expectativa antiga aceitava o ramo 'cancel venceu' (conta zerada com cobranca PAID presa) — o desfecho que a guarda (c) elimina. Teste atualizado; re-rodado: 13 passed, 13 total. Total pertinente verde: order-cancel-financial-floor, -concurrency, -payment-race, -stock-release, -active-charge, pix-online-webhook, pix-charge-lifecycle, stranded-paid-release, inventory/order-item-cost-snapshot, stock-concurrency, stock-negative-guard"
    },
    {
     "command": "jest --config test/jest-unit.json src/payments src/inventory/release-order-items.spec.ts src/orders/orders.service.spec.ts",
     "ok": true,
     "detail": "30 suites, 444 testes passaram"
    },
    {
     "command": "git push -u origin claude/plano/e1-cartao-valor-e-cancelamento",
     "ok": true,
     "detail": "novo branch publicado na 1a tentativa; 3 commits; arvore limpa"
    }
   ],
   "testsFailingBefore": [
    "card-charge-lifecycle.spec.ts › cobranca de cartao — o valor capturado tem de ser o valor cobrado › valor DIVERGENTE nao vira PAID, nao libera o pedido e avisa a conciliacao",
    "card-charge-lifecycle.spec.ts › ... › valor ILEGIVEL (provedor autorizou sem dizer quanto) tambem nao libera",
    "order-cancel-stock-release.integration.spec.ts › cancelar pedido enviado devolve ao ingrediente o que a baixa congelou (estoque ficou em 8, esperado 10)",
    "order-cancel-stock-release.integration.spec.ts › a devolucao e idempotente: repetir nao dobra o saldo",
    "order-cancel-stock-release.integration.spec.ts › item que ja entrou em preparo derruba o cancelamento inteiro: nada volta ao estoque (promise resolveu em vez de rejeitar)",
    "order-cancel-active-charge.integration.spec.ts › cobranca PENDING na conta recusa o cancelamento com PIX_CHARGE_ACTIVE e nao escreve nada (resolveu em vez de rejeitar)",
    "order-cancel-active-charge.integration.spec.ts › cobranca PAID na conta recusa o cancelamento com PIX_CHARGE_ACTIVE e nao escreve nada (resolveu em vez de rejeitar)"
   ],
   "ownerActions": [
    "Decisão de produto: com a regra nova, um pedido enviado cuja conta tem QR Pix PENDING não pode ser cancelado até a cobrança expirar (prazo do QR) ou ser conciliada — não existe hoje porta nem rota para cancelar um QR no provedor (a porta Pix só cria, consulta e estorna; só a maquininha tem cancelIntent). Se o dono quiser 'cancelar pedido' derrubando o QR na hora, isso exige uma porta nova no provedor (Mercado Pago/PagBank) e é trabalho fora deste cluster.",
    "Fase D ao vivo (plano §E1): a guarda de valor do cartão só ganha prova real com a matriz ao vivo na filial pronta (frictionless, challenge 3DS, recusa, refund) — depende de conta Mercado Pago vinculada (linked=true, cardReady=true) e cartão de teste real."
   ],
   "blockers": [],
   "notes": "Leituras conservadoras adotadas (dinheiro e isolamento): (a) No cartão, valor divergente OU ilegível (paidCents null em AUTHORIZED — o adapter do MP preenche paidCents sempre que pago, então null é corpo ilegível, mesma leitura do Pix desde 24/08) NÃO vira PAID: a linha fica PENDING com providerChargeId, retrato e settleError no mesmo marcador do Pix (PAGSEGURO_AMOUNT_MISMATCH/UNREADABLE, já lido pelo reconciliador e por attentionOf como AMOUNT_UNVERIFIED), avisarDinheiroPreso dispara o alerta CRITICAL e o desfecho devolvido é 'unknown' (para a loja: processando; o aceite exige PAGA e recusa; a varredura reconsulta). Rejeitei 'paid' (liberaria comida) e 'declined' (faria o cliente pagar de novo com dinheiro já capturado). A construção da recusa foi extraída para `recusaDeValor(cobrado, pago, trilho)` e o caminho do Pix passou a usá-la (eventos do Pix inalterados: pix_charge_amount_*; cartão: card_charge_amount_*). (b) Devolução chamada como `releaseOrderItemsWithin` direto no tx (mesmo desenho de cancelDeliveryWithin no mesmo método; é a implementação única que StockService.releaseOrderItems delega) — evita quebrar os dublês de estoque das 3 specs de integração existentes e mantém a ordem de locks de `send` (ingredientes -> conta). PREPARATION_STARTED derruba a transação. Só roda em pedido não-rascunho (rascunho nunca baixou estoque). (c) Sem porta para cancelar QR no provedor, a regra é RECUSAR com ConflictException code PIX_CHARGE_ACTIVE (mesmo código de bills.service) quando há cobrança PENDING ou PAID na conta, com lockBillForUpdate tomado antes da leitura (a reserva de cobrança toma o mesmo lock, fechando a corrida). PAID também trava por ser dinheiro já capturado e ainda não lançado. Consequência medida: no teste de corrida 'webhook PAID x cancelamento' do pix-online-webhook.integration.spec.ts, o ramo 'cancel venceu' (conta zerada, cobrança PAID presa em conciliação — exatamente o dano do achado) deixa de existir; o teste foi reescrito para exigir recusa em qualquer serialização (mensagem da guarda ou do piso, conforme a janela PAID->SETTLED), webhook liquidando e requiresManual 0. Ajustes de ambiente: o jest instalado é o 30 e a flag é --testPathPatterns (o preâmbulo cita --testPathPattern, que falha). Não toquei em cancelItem (só aceita item DRAFT; não mexe em conta nem estoque). Commits divididos em 3 (pagamentos / estoque / cobrança ativa) com o orders.service.ts particionado por edição temporária para cada commit carregar só o seu teste; a árvore final foi conferida por hash contra a versão validada. Sem PR aberto, conforme o preâmbulo."
  }
 },
 {
  "cluster": "e1-cupom-e-aceite",
  "impl": {
   "status": "done",
   "branch": "claude/plano/e1-cupom-e-aceite",
   "headSha": "68c4b6218cd609a85db9dda8d37b016dce4900b4",
   "commits": [
    "f8673342 fix(loja): cupom debita no aceite e o desconto chega à conta interna",
    "68c4b621 fix(loja): aviso e aceite automático do pedido pago não se perdem após o commit"
   ],
   "changedFiles": [
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/src/public-store/public-order-inbox.service.ts",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/src/public-store/public-order-expiry.service.ts",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/src/payments/public-order-release.port.ts",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/src/background-jobs/background-job.processor.ts",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/prisma/schema.prisma",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/prisma/migrations/20260902120000_o_aviso_do_pedido_pago_nao_se_perde/migration.sql",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/src/journey/journey-harness.ts",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/scripts/check-public-store-isolation.mjs",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/test/jest-integration.json",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/src/public-store/cupom-fecha-no-aceite.integration.spec.ts",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/src/public-store/liberacao-nao-se-perde.integration.spec.ts",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/src/public-store/pedido-so-chega-pago.spec.ts",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/src/public-store/stranded-paid-release.integration.spec.ts",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/src/public-store/public-store.integration.spec.ts",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/src/public-store/public-order-inbox-delivery-run.spec.ts",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/src/background-jobs/background-job.processor.spec.ts",
    "/home/user/MaWall-wt/e1-cupom-e-aceite/restaurant-os/services/api/src/grafo-de-injecao.spec.ts"
   ],
   "validations": [
    {
     "command": "pnpm --filter api typecheck",
     "ok": true,
     "detail": "tsc --noEmit -p tsconfig.build.json sem erros (rodado no estado final e tambem no estado intermediario do commit 1)"
    },
    {
     "command": "pnpm --filter api lint",
     "ok": true,
     "detail": "lint-budget PASS, divida total 1039, nenhum teto alterado (inclui prettier)"
    },
    {
     "command": "pnpm exec prettier --write <14 arquivos tocados> (a partir de restaurant-os/)",
     "ok": true,
     "detail": "todos os arquivos tocados formatados; prettier --check verde nas versoes commitadas"
    },
    {
     "command": "pnpm check:spec-emit",
     "ok": true,
     "detail": "612 specs compilam para JS valido"
    },
    {
     "command": "node scripts/check-public-store-isolation.mjs",
     "ok": true,
     "detail": "35 arquivos, 99 queries, 0 violacoes, 2 varreduras globais autorizadas (baseline zero mantido)"
    },
    {
     "command": "DATABASE_URL=... pnpm exec prisma validate (services/api)",
     "ok": true,
     "detail": "schema valido; cliente regenerado com a coluna releaseEffectsPendingAt"
    },
    {
     "command": "cd services/api && TEST_DATABASE_URL=... TEST_REDIS_URL=... pnpm test:db-suite ./test/jest-integration.json --testPathPatterns='cupom-fecha-no-aceite|liberacao-nao-se-perde' (ANTES da correcao)",
     "ok": true,
     "detail": "prova de falha previa: 10 falharam / 1 passou de 11 (o unico verde e a guarda de regressao 'ticket que nunca foi retido continua saindo em silencio')"
    },
    {
     "command": "cd services/api && TEST_DATABASE_URL=... TEST_REDIS_URL=... pnpm test:db-suite ./test/jest-integration.json --testPathPatterns='cupom-fecha-no-aceite|liberacao-nao-se-perde|coupon-redemption|stranded-paid-release|public-store.integration|public-order-claim|pix-charge-lifecycle'",
     "ok": true,
     "detail": "7 suites, 92 testes passaram (Postgres real, migration nova aplicada no banco descartavel)"
    },
    {
     "command": "cd services/api && TEST_DATABASE_URL=... TEST_REDIS_URL=... pnpm test:db-suite ./test/jest-integration.json --testPathPatterns='delivery-journey'",
     "ok": true,
     "detail": "12 testes passaram (journey-harness passa CouponsService ao inbox)"
    },
    {
     "command": "cd services/api && pnpm exec jest --config ./test/jest-unit.json --runInBand <13 specs de public-store, coupons e background-jobs>",
     "ok": true,
     "detail": "13 suites, 220 testes passaram (pedido-so-chega-pago com 4 casos novos, processor.spec com releaseRedelivered, delivery-run com duble que calcula o total como o servico real)"
    },
    {
     "command": "cd services/api && pnpm exec jest --config ./test/jest-unit.json --runInBand src/grafo-de-injecao.spec.ts",
     "ok": true,
     "detail": "3 testes; asserção nova prova que o container injeta CouponsService em PublicOrderInboxService"
    },
    {
     "command": "git push -u origin claude/plano/e1-cupom-e-aceite",
     "ok": true,
     "detail": "branch publicado na 1a tentativa; HEAD 68c4b621; arvore limpa; arquivos commitados identicos aos testados (cmp)"
    }
   ],
   "testsFailingBefore": [
    "cupom-fecha-no-aceite.integration.spec.ts › o aceite debita o cupom: linha em CouponRedemption e contador movido (recebia [] em vez da redencao)",
    "cupom-fecha-no-aceite.integration.spec.ts › o teto global vale: o segundo aceite do ultimo cupom e recusado e nao materializa (o segundo aceite resolvia)",
    "cupom-fecha-no-aceite.integration.spec.ts › a cota por telefone vale: depois do aceite, o mesmo telefone nao aplica de novo (resolveForOrder resolvia porque CouponRedemption ficava vazia)",
    "cupom-fecha-no-aceite.integration.spec.ts › a conta interna fecha no MESMO total que o cliente viu (retirada) (Bill.totalCents 10000 vs 9000)",
    "cupom-fecha-no-aceite.integration.spec.ts › a conta interna fecha no MESMO total que o cliente viu (entrega com taxa) (Bill.totalCents 10800 vs 8800)",
    "cupom-fecha-no-aceite.integration.spec.ts › total divergente derruba o aceite em vez de virar cobranca a maior (na rodada 'antes' a versao inicial falhou pela restricao money01 do banco; foi reescrita para o cenario real de complemento reprecificado — no codigo anterior o aceite materializa em silencio, sem guarda, logo o 'rejects 409' falha por construcao)",
    "cupom-fecha-no-aceite.integration.spec.ts › sem o servico de cupom no processo, o aceite de pedido com cupom falha fechado (o aceite resolvia sem debitar)",
    "liberacao-nao-se-perde.integration.spec.ts › crash entre o commit e o AVISO: o webhook reentregue recupera o aviso e o aceite (releaseEffectsPendingAt nulo; segunda chamada saia em silencio)",
    "liberacao-nao-se-perde.integration.spec.ts › crash entre o AVISO e o ACEITE AUTOMATICO: a varredura reexecuta os dois (marcador nulo; varredura nao achava o ticket)",
    "liberacao-nao-se-perde.integration.spec.ts › marcador pendente num ticket ja decidido e limpo sem aviso (marcador ficava para sempre)"
   ],
   "ownerActions": [
    "Deploy: a migration 20260902120000_o_aviso_do_pedido_pago_nao_se_perde (coluna anulavel PublicOrderTicket.releaseEffectsPendingAt, sem backfill, sem indice) e aplicada pelo `prisma migrate deploy` do start:prod:migrate; nenhuma acao manual, mas vale saber que ela existe antes de promover.",
    "Observar depois do deploy o campo `releaseRedelivered` no detalhe do job public-order.expire (e o log 'Falha ao reentregar o aviso de pedido pago'): diferente de zero significa que houve crash entre o commit da liberacao e o aviso — hoje isso e recuperado, mas indica pod/pool sob pressao.",
    "Decisao de produto: quando o cupom se esgota entre o envio e o aceite, o aceite (humano e automatico) e recusado com 409 e o ticket fica na fila; num pedido PRE-PAGO isso exige que o operador recuse (estorno pelo caminho existente) ou combine outra coisa com o cliente. Se o dono preferir aceitar sem desconto ou estornar sozinho, e regra nova a decidir."
   ],
   "blockers": [],
   "notes": "Escopo (a)+(b) no commit f8673342 e (c) no commit 68c4b621; a mesma versao final do inbox esta nos dois (o primeiro contem a versao intermediaria so com o cupom, que tambem passou no typecheck). Decisoes conservadoras: (1) CouponsService entra no inbox como @Optional() (dezenas de specs constroem por posicao) mas ticket com couponId sem o servico FALHA FECHADO (503) — nunca desconto sem registro; grafo-de-injecao.spec prova a injecao real em producao. (2) Conferencia dura de total dentro da transacao: order.totalCents deve ser exatamente ticket.totalCents; a UNICA diferenca tolerada e a taxa da corrida que nao nasce em ticket de entrega sem coordenada (regra pre-existente 'sem corrida nao ha entrega a cobrar', provada em public-order-inbox-delivery-run.spec) — cobrar MENOS e o lado seguro; mantive essa regra em vez de passar a cobrar a taxa. (3) A cota por telefone continua sendo conferida no ENVIO (resolveForOrder le CouponRedemption), como o dominio desenhou; o aceite so debita e aplica o teto global por CAS. Risco residual conhecido: dois tickets do mesmo telefone enviados ANTES de qualquer aceite passam os dois (a segunda conferencia seria check-then-act sem CAS e bloquearia um pedido pago) — nao alterei o contrato de redeemOnAccept. (4) Para (c) escolhi a opcao preferida (marcador idempotente + varredura): CAS e auditoria na mesma transacao, marcador gravado no MESMO statement do CAS e limpo DEPOIS do efeito; carencia de 60 s (PUBLIC_ORDER_RELEASE_REDELIVERY_GRACE_MS, exportada pela porta) para nao brigar com a entrega sincrona em voo. Contrato: aviso AO MENOS uma vez, aceite NO MAXIMO uma vez (CAS de status). Marcador que sobra em ticket ja decidido/vencido e inerte (nenhum leitor sai do recorte PENDING_REVIEW) e esta documentado no schema. (5) releaseStrandedPaid ganhou a segunda descoberta no mesmo metodo (o processor e seu spec so ganharam o campo releaseRedelivered); `failed` soma as duas fases. Observacao operacional: o Jest deste repositorio exige `--testPathPatterns` (plural); o preambulo cita `--testPathPattern`, que aborta a suite. Nao toquei em RELEASE_TRIGGER.md, docs/program nem workflows. Nenhum orcamento de lint alterado; nenhuma dependencia nova."
  }
 },
 {
  "cluster": "e2-readiness-e-shutdown",
  "impl": {
   "status": "done",
   "branch": "claude/plano/e2-readiness-e-shutdown",
   "headSha": "606bbd91165e92f0999d2dd0afa69d48bb7f489e",
   "commits": [
    "4b35e048 feat(saude): estado draining e orcamento de shutdown derivado do lock dos jobs",
    "2df8a8c7 fix(saude): readiness da API responde so pelo proprio processo",
    "606bbd91 fix(deploy): draining dos workers cobre o lock dos jobs e o contrato fixa a relacao"
   ],
   "changedFiles": [
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/services/api/src/telemetry/shutdown-state.ts (novo)",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/services/api/src/telemetry/graceful-shutdown.ts",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/services/api/src/telemetry/graceful-shutdown.spec.ts",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/services/api/src/telemetry/graceful-shutdown.draining.spec.ts (novo)",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/services/api/src/health/health.controller.ts",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/services/api/src/health/health.module.ts",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/services/api/src/health/health.controller.spec.ts",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/services/api/src/health/health.controller.draining.spec.ts (novo)",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/services/api/src/worker-health.ts",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/services/api/src/worker-health.draining.spec.ts (novo)",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/services/api/src/api-entrypoint.ts",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/services/api/src/worker-entrypoint.ts",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/services/api/src/worker-entrypoint.spec.ts",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/services/api/src/config/env.schema.ts",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/services/api/.env.example",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/deploy/railway/worker/railway.json",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/deploy/railway/worker-outbound/railway.json",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/deploy/railway/worker-analytics/railway.json",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/scripts/check-deploy-contract.mjs",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/deploy/observability/prometheus/alerts.yml",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/docs/background-jobs-operacao.md",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/docs/deploy-railway.md",
    "/home/user/MaWall-wt/e2-readiness-e-shutdown/restaurant-os/docs/resposta-a-incidentes.md"
   ],
   "validations": [
    {
     "command": "cd services/api && pnpm exec jest --config ./test/jest-unit.json --runInBand src/health/health.controller.spec.ts (ANTES da correcao)",
     "ok": false,
     "detail": "Esperado: 3 failed, 32 passed — os 3 testes novos (worker morto nao derruba a loja; Redis da frota mudo nem le o registro; corpo do 503 sem topologia) reprovam no codigo anterior"
    },
    {
     "command": "cd services/api && pnpm exec jest --config ./test/jest-unit.json --runInBand src/health/health.controller.draining.spec.ts src/telemetry/graceful-shutdown.draining.spec.ts src/worker-health.draining.spec.ts (ANTES)",
     "ok": false,
     "detail": "Esperado: 3 suites falham (Cannot find module shutdown-state; opcoes drainDelayMs/environment/shutdownState inexistentes)"
    },
    {
     "command": "node ./scripts/check-deploy-contract.mjs (ANTES)",
     "ok": true,
     "detail": "Passa com os numeros antigos (60/60/90) — o gate nao afirmava a relacao orcamento x lock x draining"
    },
    {
     "command": "pnpm --filter api typecheck",
     "ok": true,
     "detail": "tsc --noEmit -p tsconfig.build.json sem erros (rodado duas vezes: apos codigo e apos env.schema)"
    },
    {
     "command": "cd services/api && pnpm exec jest --config ./test/jest-unit.json --runInBand src/health/health.controller.spec.ts src/health/health.controller.draining.spec.ts src/telemetry/graceful-shutdown.spec.ts src/telemetry/graceful-shutdown.draining.spec.ts src/worker-health.spec.ts src/worker-health.draining.spec.ts src/worker-entrypoint.spec.ts src/api-entrypoint.spec.ts (DEPOIS)",
     "ok": true,
     "detail": "8 suites, 69 testes verdes"
    },
    {
     "command": "cd services/api && pnpm exec jest --config ./test/jest-unit.json --runInBand src/grafo-de-injecao.spec.ts src/auth/route-authentication-contract.spec.ts src/observability/observability-env.spec.ts src/worker-bootstrap.spec.ts",
     "ok": true,
     "detail": "4 suites, 18 testes verdes (grafo de DI com o provider SHUTDOWN_STATE, contrato de rotas, env)"
    },
    {
     "command": "pnpm --filter api lint",
     "ok": true,
     "detail": "Orcamento de lint verde: divida total 1039 (todas as regras dentro do teto; unbound-method 0/0 apos trocar expect(obj.metodo) por variaveis no spec de draining — primeira rodada estourou 4>0)"
    },
    {
     "command": "pnpm check:spec-emit",
     "ok": true,
     "detail": "612 specs compilam para JS valido"
    },
    {
     "command": "pnpm exec prettier --write <arquivos tocados>",
     "ok": true,
     "detail": "Todos os .ts/.mjs/.json/.yml/.md tocados formatados (gate de prettier da API incluso no lint)"
    },
    {
     "command": "node ./scripts/check-deploy-contract.mjs (DEPOIS)",
     "ok": true,
     "detail": "Passa com drainingSeconds=150 nos 3 workers; prova negativa: manifesto em 90 -> WORKER_ANALYTICS_TEARDOWN_TIMINGS_INVALID; 140 -> WORKER_DRAINING_BELOW_SHUTDOWN_BUDGET; espelho do lock em 90_000 -> SHUTDOWN_LOCK_DEFAULT_DRIFT (estado restaurado e verde)"
    },
    {
     "command": "node ./scripts/check-operations-contract.mjs",
     "ok": true,
     "detail": "Passa apos ajustar a descricao do alerta MaWallFleetUnhealthy (fonte agora e /health/fleet)"
    },
    {
     "command": "git push -u origin claude/plano/e2-readiness-e-shutdown",
     "ok": true,
     "detail": "Branch nova publicada na primeira tentativa; 3 commits sobre origin/main (37b2e821)"
    }
   ],
   "testsFailingBefore": [
    "health.controller.spec.ts › worker morto nao derruba a loja: readiness aprova com worker-analytics ausente e snapshot dos jobs reprovado",
    "health.controller.spec.ts › Redis da frota mudo nao reprova readiness, e a readiness nem le o registro",
    "health.controller.spec.ts › corpo publico do 503 nao expoe topologia interna nem nomes de servico Railway",
    "health.controller.draining.spec.ts (3 testes: 503 draining sem tocar banco/jobs/frota; liveness 200 em draining; volta a aprovar fora do draining) — suite inteira falhava por modulo inexistente",
    "graceful-shutdown.draining.spec.ts (7 testes: draining antecede o close; job de 119,9 s termina sem saida forcada; etapa de close >= lock; acompanha BACKGROUND_JOBS_LOCK_DURATION_MS; API/consumer no orcamento curto; GRACEFUL_SHUTDOWN_TIMEOUT_MS explicito e teto; drenagem cabe no watchdog) — suite falhava por modulo/opcoes inexistentes",
    "worker-health.draining.spec.ts › responde 503 {status: draining} sem sondar o banco e mantem live 200 — suite falhava por modulo inexistente",
    "check-deploy-contract.mjs (gate, nao jest): nao existia invariante; agora reprova WORKER_*_TEARDOWN_TIMINGS_INVALID / WORKER_DRAINING_BELOW_SHUTDOWN_BUDGET / SHUTDOWN_LOCK_DEFAULT_DRIFT com os numeros antigos"
   ],
   "ownerActions": [
    "Railway: confirmar no painel que os tres servicos de worker (worker, worker-outbound, worker-analytics) aceitam drainingSeconds=150 (a doc oficial nao publica teto; o redpanda ja usa 120) e que o Custom Config File aponta para cada railway.json — o merge dispara rebuild dos tres workers pelos watchPatterns.",
    "No primeiro rollout apos o merge, observar nos logs dos workers os eventos worker.shutdown.draining -> worker.shutdown.completed e a AUSENCIA de worker.shutdown.forced com job em voo; na API, api.shutdown.draining seguido de api.shutdown.completed.",
    "Vigia externo: como /api/health/ready deixou de acusar frota, o UNICO caminho de alerta para worker morto passa a ser a sonda api-fleet (FLEET_* codes) — ela exige METRICS_TOKEN e WATCHDOG_ACTIVATION publicados (achado CACE-05). Garantir que a sonda api-fleet esta ativa em producao.",
    "Se algum dia BACKGROUND_JOBS_LOCK_DURATION_MS for elevado acima de 120000 no painel, elevar drainingSeconds dos workers junto (orcamento derivado = 3 s + lock + 10 s, mais 10 s de margem) ou fixar GRACEFUL_SHUTDOWN_TIMEOUT_MS abaixo do draining."
   ],
   "blockers": [],
   "notes": "Leituras conservadoras e decisoes: (1) Redis NAO entra na readiness de producao — justificativa medida: enqueueCritical nao tem chamador fora de testes, BackgroundJobsService so e injetado nas duas sondas de health, rate-limit e quota degradam para memoria com metrica, realtime falha suave; producer.state oscila com o Redis (client.on('close') -> down), entao exigi-lo reproduziria o 'Redis oscila -> loja fora do ar'. O que a readiness exige dos jobs e a TOPOLOGIA deste processo (mode=queue, role=api, producer ligado — config de boot), que continua reprovando mode=off/inline em producao (teste existente mantido). (2) Descobri que jobs.ready da API tambem agregava heartbeat de TODAS as lanes de worker + lag + DLQ recente (background-jobs-observability.service.ts), ou seja, worker morto derrubava a readiness por DOIS caminhos (frota e jobs.ready); os dois foram separados. (3) Fora de producao a readiness segue usando jobs.ready (comportamento anterior, fora do escopo). (4) Corpo publico do /ready mantem backgroundJobs.mode/role/producerState/reason (estados genericos, mesmo patamar dos nomes de env VAPID ja publicados) — so a frota/topologia saiu; checks.fleet foi removido do corpo (nao ha consumidor: o vigia le apenas checks.*.status). (5) Metricas: dependency_ready{fleet} passou a ser emitida por /health/fleet com o MESMO significado (missing/stale/role-mismatch/registro ilegivel; deriva de commit continua fora) para MaWallFleetUnhealthy nao ficar orfa; dependency_ready{background_jobs} continua medindo o pipeline inteiro (producer up + snapshot). (6) O codigo READY_FLEET_DOWN do vigia (probes.mjs/message.mjs) ficou inalcancavel — deixado intacto por ser inofensivo e fora do escopo; a mesma situacao chega pelo api-fleet (FLEET_*). (7) Orcamento: worker BullMQ = 3 s drenagem + lockDuration (120 s) + 10 s flush = 133 s, etapa de close() = exatamente o lock; API e consumer Kafka (jobs off) = 30 s (close() agora com 17 s em vez de 20 s, pela drenagem de 3 s). drainingSeconds uniformizado em 150 nos tres workers (compartilham o mesmo lock); API 45 e consumer 60 mantidos (>= 30 s + 10 s de margem). Teto do orcamento subiu de 120_000 para 913_000 (lock maximo do schema + 13 s). (8) GRACEFUL_SHUTDOWN_TIMEOUT_MS foi adicionado ao env.schema (opcional, so documentacao/validacao de forma) e ao .env.example; o entrypoint le o env cru antes do Nest. (9) O contrato de deploy agora le os tres espelhos do lock (graceful-shutdown.ts, env.schema.ts, fallback do Worker em background-jobs.service.ts) e reprova divergencia; provas negativas registradas em validations. (10) Nao toquei em RELEASE_TRIGGER.md, docs/program nem workflows."
  }
 },
 {
  "cluster": "e1-chargeback",
  "impl": {
   "status": "done",
   "branch": "claude/plano/e1-chargeback",
   "headSha": "8c4b7f3df7692760d2891dda19e1d465a4808714",
   "commits": [
    "7d40ccdc feat(pagamentos): disputa e chargeback ganham estado na cobranca",
    "6ba5d0fd feat(pagamentos): a reconsulta ao Mercado Pago diz se ha disputa",
    "7b6ff0c6 feat(pagamentos): chargeback e disputa convergem pelo webhook, com estorno forcado no razao e alerta",
    "7abc5a0e feat(painel): dinheiro preso lista contestacao e chargeback",
    "8c4b7f3d docs(runbooks): chargeback e disputa de cartao no Mercado Pago"
   ],
   "changedFiles": [
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/prisma/schema.prisma",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/prisma/migrations/20260902120000_a_disputa_do_cartao_tem_estado/migration.sql",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/src/payments/pix-online-provider.port.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/src/payments/card-online-provider.port.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/src/payments/mercadopago.client.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/src/payments/mercadopago-card.client.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/src/payments/mercadopago-disputa.client.spec.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/src/payments/payment-charges.service.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/src/payments/mercadopago-webhook.controller.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/src/payments/mercadopago-webhook.controller.spec.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/src/payments/chargeback-e-disputa.spec.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/src/payments/payment-attention.query.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/src/payments/payment-attention.spec.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/src/database/tenant-context.service.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/src/operational-alerts/alert.constants.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/src/operational-alerts/operational-alerts.service.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/services/api/src/operational-alerts/disputa-fecha-o-alerta.spec.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/apps/web/src/lib/api.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/apps/web/src/lib/stuck-charge-link.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/apps/web/src/components/reports/GatewayPanel.tsx",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/apps/web/src/components/alerts/AlertsCenter.tsx",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/apps/web/src/i18n/locales/parts/pt-BR.reports.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/apps/web/src/i18n/locales/parts/en-US.reports.ts",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/apps/web/src/lib/gateway-statement-reachability-contract.test.mjs",
    "/home/user/MaWall-wt/e1-chargeback/restaurant-os/docs/runbooks/chargeback.md"
   ],
   "validations": [
    {
     "command": "pnpm --filter api typecheck",
     "ok": true,
     "detail": "tsc --noEmit -p tsconfig.build.json sem erros (apos registrar o owner 'PaymentChargesService.settleFromChargebackNotice' em payment-webhook-lookup)"
    },
    {
     "command": "pnpm --filter api lint",
     "ok": true,
     "detail": "status PASS, divida total 1039 (abaixo da baseline; nenhum teto subiu). Uma rodada intermediaria estourou no-unsafe-member-access/no-unsafe-assignment/no-base-to-string por causa dos specs novos; corrigido tipando os dubles, sem tocar o orcamento"
    },
    {
     "command": "pnpm check:spec-emit",
     "ok": true,
     "detail": "612 specs compilam para JS valido"
    },
    {
     "command": "cd services/api && pnpm exec jest --config ./test/jest-unit.json --runInBand src/payments src/operational-alerts/disputa-fecha-o-alerta.spec.ts src/operational-alerts/estorno-morto-fecha-o-alerta.spec.ts src/operational-alerts/operational-alerts.service.spec.ts",
     "ok": true,
     "detail": "33 suites, 470 testes verdes (inclui os 5 specs novos/alterados: 63 casos)"
    },
    {
     "command": "cd services/api && pnpm exec jest --config ./test/jest-unit.json --runInBand src/grafo-de-injecao.spec.ts src/database",
     "ok": true,
     "detail": "14 suites, 224 testes verdes (grafo de injecao e contexto de tenant)"
    },
    {
     "command": "cd services/api && TEST_DATABASE_URL=... TEST_REDIS_URL=... pnpm test:db-suite ./test/jest-integration.json --testPathPatterns=pix-online-webhook",
     "ok": true,
     "detail": "migration 20260902120000 aplicada no banco descartavel; 13/13 verdes. Uma rodada intermediaria falhou 3 casos (SETTLED do PagBank sendo reconsultada pelo webhook) e originou a flag reportsDisputes no adapter"
    },
    {
     "command": "cd services/api && ... pnpm test:db-suite ./test/jest-integration.json --testPathPatterns=pix-charge-lifecycle",
     "ok": true,
     "detail": "17/17 verdes contra Postgres real"
    },
    {
     "command": "cd services/api && ... pnpm test:db-suite ./test/jest-integration.json --testPathPatterns=terminal-charge-lifecycle",
     "ok": true,
     "detail": "17/17 verdes contra Postgres real"
    },
    {
     "command": "pnpm --filter @restaurant-os/web typecheck && pnpm --filter @restaurant-os/web lint && pnpm --filter @restaurant-os/web test",
     "ok": true,
     "detail": "typecheck sem erros; lint PASS (exhaustive-deps 36/39, only-export-components 7/7); node --test 1388 testes, 0 falhas (1 skip pre-existente)"
    },
    {
     "command": "node scripts/check-tenant-query-scoping.mjs",
     "ok": true,
     "detail": "2017 queries analisadas, nenhuma nova sem tenantId (a busca de conta por externalAccountRef segue o mesmo padrao de lookupWebhookCharge, em system scope auditado)"
    },
    {
     "command": "node scripts/check-i18n-adoption.mjs",
     "ok": true,
     "detail": "nenhuma regressao de acentos hardcoded em TSX (textos novos do painel vivem em pt-BR/en-US.reports.ts)"
    },
    {
     "command": "pnpm exec prettier --write <arquivos tocados>",
     "ok": true,
     "detail": "API, painel e runbook formatados; lint da API (que inclui prettier) verde"
    }
   ],
   "testsFailingBefore": [
    "services/api/src/payments/chargeback-e-disputa.spec.ts (19 casos: charged_back -> CHARGED_BACK + estorno forcado + alerta; reentrega idempotente; valor do estorno; razao recusa -> marcador + RETRY + retentativa; pre-pagamento sem liberar pedido; in_mediation -> DISPUTED; disputa ganha -> SETTLED e alerta resolvido; webhook forjado com approved -> nada muda; refunded com/sem RefundIntent; topico de chargebacks) — todos falhavam no codigo anterior (metodos/campos inexistentes)",
    "services/api/src/payments/mercadopago-disputa.client.spec.ts (mapeamento dispute nos clientes Pix e cartao, findChargeback 200/404/5xx/malformado) — falhava antes",
    "services/api/src/payments/mercadopago-webhook.controller.spec.ts (5 casos novos do topico topic_chargebacks_wh/chargebacks, user_id como dica de conta, 401 antes de consultar, RETRY -> 503) — falhavam antes",
    "services/api/src/payments/payment-attention.spec.ts (classe DISPUTE por status e filtro por DISPUTED/CHARGED_BACK) — falhava antes",
    "services/api/src/operational-alerts/disputa-fecha-o-alerta.spec.ts (inspect le a cobranca real escopada; causa desliga ao voltar a SETTLED; encerrar como revisado; cobranca inexistente nao mantem cartao imortal) — falhava antes",
    "Resultado medido antes da correcao: 5 suites, 39 testes falhando / 24 passando (os 24 sao casos pre-existentes das duas suites alteradas)"
   ],
   "ownerActions": [
    "Marcar o topico 'Chargebacks' (topic_chargebacks_wh) no webhook da aplicacao no painel do Mercado Pago (Suas integracoes > aplicacao > Webhooks), com a MESMA URL (MERCADOPAGO_WEBHOOK_URL) e o MESMO segredo (MERCADOPAGO_WEBHOOK_SECRET). Opcional: o topico 'payment' (ja configurado por pagamento via notification_url) entrega a mesma mudanca de status; o de chargebacks e complementar.",
    "Fase D ao vivo: incluir um chargeback real na matriz do cartao e anexar ao evidence pack (payments-live.json) o webhook assinado, a reconsulta com charged_back, a cobranca em CHARGED_BACK, o PaymentReversal com chave payment-charge-chargeback:{id} e o alerta PAYMENT_CHARGE_DISPUTED entregue — o formato de GET /v1/chargebacks/{id} e o nome do topico so ficam provados ali (ver notes).",
    "Esta entrega inclui migration Prisma: o schemaFingerprint muda e um novo candidato de release precisa ser cortado (regra 3 do plano: PR que muda fingerprint cria novo candidato). Nao ha nada a fazer no RELEASE_TRIGGER por mim.",
    "Ler docs/runbooks/chargeback.md antes do piloto com cartao: o alerta de disputa e CRITICAL (entrega imediata, sem silencio noturno) e o prazo de resposta corre no painel do Mercado Pago, nao no sistema."
   ],
   "blockers": [],
   "notes": "DESENHO (leituras conservadoras escolhidas):\n1) Estado no enum existente (DISPUTED, CHARGED_BACK) + 3 colunas anulaveis em PaymentCharge (disputedAt, chargedBackAt, disputeDetail). Migration canonica 20260902120000_a_disputa_do_cartao_tem_estado. Isso MUDA o schemaFingerprint (scripts/lib/schema-identity.mjs hasheia migrations + schema.prisma) -> novo candidato.\n2) Ingestao: a cobranca so muda pela reconsulta autenticada (settleIfPaid). O webhook e a UNICA porta que reconsulta cobranca ja liquidada (SETTLED/DISPUTED/PAID de ticket), e so quando o adapter declara reportsDisputes (Mercado Pago sim; PagBank nao — o contrato do trilho legado, medido em pix-online-webhook.integration.spec.ts, promete zero consultas sobre cobranca liquidada e continua valendo). Poll da UI e varredura continuam parando em SETTLED.\n3) in_mediation -> DISPUTED sem tocar no razao (o dinheiro pode voltar); approved de novo -> volta a SETTLED (ou PAID se era pre-pagamento) e alerts.resolveByReference fecha o alerta; disputedAt fica como historico.\n4) charged_back -> CHARGED_BACK (terminal) + bills.reversePayment(kind REFUND, providerReference = providerChargeId, chave payment-charge-chargeback:{id}). Valor revertido = transaction_amount_refunded quando inteiro positivo <= amountCents; senao o valor INTEIRO (leitura conservadora para a casa). refunded SEM RefundIntent = mesmo tratamento (motivo 'Devolucao feita no painel do provedor'); refunded COM RefundIntent = intocado (o saga e dono do razao); chargeback COM RefundIntent = status e alerta mudam, razao fica com o saga (dois lancamentos seriam recusados pelo saldo reversivel e a ordem seria sorte).\n5) O status muda ANTES do razao. Recusa do lancamento (caixa fechado, journal ausente) carimba settleError = CHARGEBACK_UNSETTLED:<centavos>:<CHARGEBACK|REFUNDED>:<erro>, o webhook responde RETRY (503) e a reentrega ou o POST charges/:id/refresh retentam pela MESMA chave (valor e forma viajam no marcador). A linha aparece em Dinheiro preso (classe DISPUTE).\n6) Nada libera pedido novo: DISPUTED/CHARGED_BACK nao contam como PAID/SETTLED no aceite do link (public-order-inbox conta so PAID/SETTLED), nao acendem releaseAfterPayment, nao migram para a Bill, e a expiracao nao cria RefundIntent para eles. A tela da conta nao oferece 'Estornar' (ESTADOS_QUE_ESTORTAM = PAID/SETTLED). findTicketCharge (PENDING/PAID) nao foi alterado: um pre-pagamento DISPUTED deixa de ser 'cobranca viva' do ticket — para cartao o aceite recusa; para Pix o aceite segue SEM dinheiro pelo desenho existente (o QR pendente e pagavel). Registrado como leitura conservadora; nao ha caso real de disputa na janela do aceite.\n7) Topico de chargebacks: o controller reconhece 'topic_chargebacks_wh' e 'chargebacks'; data.id e o id do CHARGEBACK; user_id do corpo (tratado como OPCIONAL) so escolhe QUAL credencial consulta (PaymentProviderAccount.externalAccountRef, status ACTIVE) e a cobranca e procurada DENTRO do tenant/filial dessa conta; findChargeback (GET /v1/chargebacks/{id}) le SO 'payments'; 404 -> no-op com 200 (sem reentrega perpetua se o endpoint/nome do topico divergirem); 5xx -> RETRY. Nome do topico e endpoint vieram da documentacao do Mercado Pago como a recordo — nao ha medicao ao vivo; o topico 'payment' e o caminho primario e independe disso.\n8) Campos do provedor tratados como opcionais/ignorados: coverage_applied, coverage_elegible, documentation_required, date_documentation_deadline, amount do chargeback, e os valores de status_detail para in_mediation/charged_back (so o status decide). O runbook manda ler prazo e motivo no painel do provedor.\n9) Alerta: tipo PAYMENT_CHARGE_DISPUTED (alert.constants.ts), CRITICAL, texto em portugues COM acentos (regra 6 do preambulo; as constantes antigas TITULO_DE_PRESO seguem sem acento e nao foram tocadas), metadata.attention = 'DISPUTE' + dispute + ledgerReversed; inspect le a cobranca real escopada; entra no atalho canCloseAsReviewed ao lado de CASH_REGISTER_DIFFERENCE (chargeback e causa permanente). O alerta PAYMENT_CHARGE_STUCK continua sem ramo de inspect (pre-existente, fora do escopo).\n10) Painel: quinta classe DISPUTE em GET /payments/charges e em CHARGE_ATTENTION_KINDS; badge 'Contestacao ou chargeback' com sub-rotulo 'disputa aberta' / 'dinheiro ja saiu' e o status cru no title; i18n pt-BR/en-US; AlertsCenter abre o extrato pelo mesmo fio (apontaParaCobranca). Tipo web PaymentChargeStatus ganha os dois estados. O relatorio gatewayStatement continua somando so SETTLED (cobranca CHARGED_BACK sai do bruto; o liquido bate via PaymentReversal) — possivel refinamento futuro se o dono preferir bruto + estorno.\n11) Rastreio publico (public-order-tracking): DISPUTED/CHARGED_BACK caem no default 'EXPIRED' para o cliente; nenhum campo novo em resposta publica (allow-lists intactas).\n12) Escopo de sistema: o owner 'PaymentChargesService.settleFromChargebackNotice' foi registrado sob 'payment-webhook-lookup' (mesma pergunta do lookup do webhook de pagamento). O gate de escopo de tenant ficou em 354 (sem novas queries sem tenantId).\n13) Observacao operacional: o comando de integracao do preambulo usa --testPathPattern; o jest 30 do repositorio exige --testPathPatterns (plural) — usei o plural."
  }
 },
 {
  "cluster": "e2-tenant-harness-e-retencao",
  "impl": {
   "status": "done",
   "branch": "claude/plano/e2-tenant-harness-e-retencao",
   "headSha": "f833f0bd939c438b2c62e1bcf5dbed68ef4e8266",
   "commits": [
    "56e2a63f fix(retencao): primeira varredura no boot com jitter — um restart nao adia mais a purga",
    "c3967332 feat(observabilidade): /health/fleet expoe o modo do tenant guard por processo",
    "f833f0bd feat(tenant): GO-TOOL-06 — harness seguro de isolamento contra API viva + runbook"
   ],
   "changedFiles": [
    "/home/user/MaWall-wt/e2-tenant-harness-e-retencao/restaurant-os/services/api/src/data-retention/retention.monitor.ts",
    "/home/user/MaWall-wt/e2-tenant-harness-e-retencao/restaurant-os/services/api/src/data-retention/retention.monitor.spec.ts",
    "/home/user/MaWall-wt/e2-tenant-harness-e-retencao/restaurant-os/services/api/src/config/env.schema.ts",
    "/home/user/MaWall-wt/e2-tenant-harness-e-retencao/restaurant-os/services/api/.env.example",
    "/home/user/MaWall-wt/e2-tenant-harness-e-retencao/restaurant-os/docs/lgpd-inventario-dados-pessoais.md",
    "/home/user/MaWall-wt/e2-tenant-harness-e-retencao/restaurant-os/services/api/src/health/health.controller.ts",
    "/home/user/MaWall-wt/e2-tenant-harness-e-retencao/restaurant-os/services/api/src/health/health.controller.spec.ts",
    "/home/user/MaWall-wt/e2-tenant-harness-e-retencao/restaurant-os/scripts/tenant-enforce-harness.mjs",
    "/home/user/MaWall-wt/e2-tenant-harness-e-retencao/restaurant-os/scripts/tests/tenant-enforce-harness.test.mjs",
    "/home/user/MaWall-wt/e2-tenant-harness-e-retencao/restaurant-os/docs/runbooks/tenant-enforce.md",
    "/home/user/MaWall-wt/e2-tenant-harness-e-retencao/restaurant-os/package.json"
   ],
   "validations": [
    {
     "command": "cd services/api && pnpm exec jest --config ./test/jest-unit.json --runInBand src/data-retention/retention.monitor.spec.ts (ANTES da correcao)",
     "ok": false,
     "detail": "4 failed / 14 passed / 18 total — os 4 casos novos de varredura no boot falham no codigo anterior (purge nunca chamado antes do intervalo)"
    },
    {
     "command": "cd services/api && pnpm exec jest --config ./test/jest-unit.json --runInBand src/data-retention/retention.monitor.spec.ts (DEPOIS)",
     "ok": true,
     "detail": "18 passed / 18 total"
    },
    {
     "command": "cd services/api && pnpm exec jest --config ./test/jest-unit.json --runInBand src/health/health.controller.spec.ts -t 'expoe o modo do tenant guard' (ANTES, controller antigo)",
     "ok": false,
     "detail": "1 failed — resposta de /health/fleet sem tenantGuardMode/tenantGuardScopeHash"
    },
    {
     "command": "cd services/api && pnpm exec jest --config ./test/jest-unit.json --runInBand src/health/health.controller.spec.ts (DEPOIS)",
     "ok": true,
     "detail": "33 passed / 33 total"
    },
    {
     "command": "node --test scripts/tests/tenant-enforce-harness.test.mjs",
     "ok": true,
     "detail": "18 passed / 18 total (API dublada: isolada, 3 formas de vazamento, kill-switch, recusas, MFA, controle quebrado, rede, frota canary/enforce, dry-run, token, origem)"
    },
    {
     "command": "pnpm --filter api typecheck",
     "ok": true,
     "detail": "tsc --noEmit sem erros (tsconfig.build.json)"
    },
    {
     "command": "pnpm --filter api lint",
     "ok": true,
     "detail": "status PASS; divida total 1039 (orcamento inalterado); prettier incluso"
    },
    {
     "command": "pnpm exec prettier --write <arquivos tocados>",
     "ok": true,
     "detail": "8 arquivos formatados/inalterados (API, scripts, runbook)"
    },
    {
     "command": "pnpm check:spec-emit",
     "ok": true,
     "detail": "612 specs compilam para JS valido"
    },
    {
     "command": "cd services/api && pnpm exec jest --config ./test/jest-unit.json --runInBand src/data-retention src/health src/observability src/config",
     "ok": true,
     "detail": "34 suites, 500 passed / 500 total"
    },
    {
     "command": "pnpm check:recovery-contract (node --test scripts/tests/*.test.mjs)",
     "ok": true,
     "detail": "530 passed / 530 total (inclui os 18 novos do harness)"
    },
    {
     "command": "node ./scripts/check-deploy-contract.mjs",
     "ok": true,
     "detail": "Railway deploy contract passed"
    },
    {
     "command": "pnpm check:program-truth",
     "ok": true,
     "detail": "docs/program ancorado; rederivacao OK"
    },
    {
     "command": "pnpm check:fixture-credentials",
     "ok": true,
     "detail": "nenhuma URL de banco versionada carrega senha (fixtures do harness usam placeholders MAIUSCULOS e dominios .invalid)"
    },
    {
     "command": "git push -u origin claude/plano/e2-tenant-harness-e-retencao",
     "ok": true,
     "detail": "3 commits enviados; HEAD f833f0bd939c438b2c62e1bcf5dbed68ef4e8266; arvore limpa"
    }
   ],
   "testsFailingBefore": [
    "retention.monitor.spec.ts › a primeira varredura acontece no boot › um restart antes do intervalo NAO adia a purga para sempre",
    "retention.monitor.spec.ts › a primeira varredura acontece no boot › respeita o atraso base: nada antes dele, tudo logo depois",
    "retention.monitor.spec.ts › a primeira varredura acontece no boot › o jitter fica dentro do teto declarado",
    "retention.monitor.spec.ts › a primeira varredura acontece no boot › depois da varredura de boot, a proxima espera o intervalo cheio",
    "health.controller.spec.ts › expoe o modo do tenant guard e o hash do escopo de CADA membro, e nada mais do escopo"
   ],
   "ownerActions": [
    "Retenção (decisão jurídica): ligar RETENTION_SWEEP_ENABLED=true e RETENTION_PURGE_ENABLED=true no serviço api do Railway somente após aprovação jurídica registrada; os defaults continuam false. Opcionalmente ajustar RETENTION_SWEEP_BOOT_DELAY_MS (padrão 30000) e RETENTION_SWEEP_BOOT_JITTER_MS (padrão 60000). A primeira varredura passa a ocorrer no boot; conferir a linha 'Relogio de retencao ativo (primeira varredura em Xms...)' e o evento retention_sweep no log.",
    "Tenants sintéticos (uma vez): provisionar dois tenants via POST /api/platform/tenants (super-admin com step-up), cada um com usuário dono cujo e-mail contenha o token 'harness' (ex.: harness-a@<dominio>, harness-b@<dominio>), sem MFA, com filial ativa. Guardar as credenciais como segredo (Railway/rotina), nunca no repositório.",
    "Configuração do harness: definir TENANT_HARNESS_API_ORIGIN, TENANT_HARNESS_BROWSER_ORIGIN (uma origem listada em CORS_ORIGIN/FRONTEND_URL da API — o login público exige Origin confiável), credenciais A/B e METRICS_TOKEN; rodar `pnpm probe:tenant-enforce --dry-run` e esperar código 0.",
    "Executar a sequência de docs/runbooks/tenant-enforce.md: canário (TENANT_GUARD_CANARY_SCOPES com tenant A action=enforce e tenant B action=observe; `--expect-mode=canary` em T+0/30/60 min e a cada 6 h por 24 h) → promoção `TENANT_GUARD_MODE=enforce` na frota (`--expect-mode=enforce`, mais 24 h). Arquivar as evidências tenant-enforce-<fase>-<UTC>.json junto do receipt do release; código 1 em qualquer fase é abort/rollback.",
    "Fechar a janela de env do inventário Railway (item E0): TENANT_GUARD_MODE=enforce em API, critical, outbound, analytics e Kafka consumer após as 24 h limpas em enforce."
   ],
   "blockers": [],
   "notes": "Leituras conservadoras adotadas: (1) O harness NAO cria tenants — provisionar exige super-admin com step-up e devolve link one-time; dar esse poder a uma sonda seria expor a mais. Ele USA um par sintético provisionado pelo dono e recusa (código 3, zero escrita) e-mail sem o token 'harness', super-admin e credenciais que caem no mesmo tenant. (2) Recurso das sondas é RestaurantTable (tem DELETE real, então a execução não deixa resíduo; categorias não têm DELETE). (3) Códigos fail-closed: 0 só com controle verde, todas as sondas conclusivas e limpeza OK; 1 = dado/efeito cruzou tenant; 2 = inconclusivo (inclui frota fora do modo esperado, checada ANTES de qualquer escrita); 3 = recusado; exceção imprevista = 2. (4) `--expect-mode=canary` codifica o contrato do runbook do canário (API em canary, workers/consumer em log); `enforce` exige a frota inteira. (5) Limite honesto: as sondas HTTP provam o escopo de tenant das rotas reais (findFirst com tenantId) e a ausência de efeito — não disparam queries contraditórias sintéticas dentro do processo; essa prova continua nos specs de integração do guard no mesmo SHA, e o runbook diz isso. (6) Retenção: sem trava de líder global de propósito — `purge()` já toma pg_try_advisory_xact_lock por tenant na própria transação e LeaderLockService aninharia transações (mesma razão documentada em SubscriptionLifecycleMonitor); o jitter espalha réplicas. Flags mantidas em false. (7) Mudança pequena fora do escopo literal, necessária ao harness: /health/fleet passa a expor tenantGuardMode e tenantGuardScopeHash por membro (já gravados no registro; a policy declara só esses dois como publicáveis). (8) O teste novo scripts/tests/tenant-enforce-harness.test.mjs entra automaticamente no gate `check:recovery-contract` do CI (glob). Aviso pré-existente de engine (Node 22.22.2 vs 22.23.1 desejado) não afetou nenhum gate."
  }
 }
]
const byId = Object.fromEntries(CLUSTERS.map((c) => [c.id, c]))
const E1 = DONE.filter((d) => d.cluster.startsWith('e1-'))
const LENSES = [
  { key: 'dinheiro', text: 'INVARIANTES DE DINHEIRO: nunca liberar comida/pedido sem pagamento confirmado; nunca cobrar duas vezes; idempotencia de webhook, replay e reconsulta; valor cobrado == valor pago (e o que acontece quando diverge ou e ilegivel); estorno unico e rastreavel; concorrencia real (duas requisicoes simultaneas, aceite humano x automatico, varredura x webhook); transacoes, locks e ordem de locks; estados terminais que nunca voltam; o que a loja mostra ao cliente em cada estado intermediario' },
  { key: 'seguranca-tenant', text: 'SEGURANCA E ISOLAMENTO: tenantId em toda query e escrita (findFirst/updateMany com tenantId, nunca findUnique por id solto em rota publica); allow-lists de resposta publica (nenhum campo interno, providerChargeId, valores de conciliacao ou detalhe de disputa vazando para a loja); autenticacao e permissao das rotas e jobs novos; validacao de entrada (DTOs, enums, tamanhos); logs e alertas sem PAN, CPF, e-mail, token ou assinatura; webhooks com assinatura verificada antes de qualquer efeito; migrations sem perda de dado e sem lock longo em tabela grande' },
]
const lensPrompt = (c, r, l) => `Leia primeiro o preambulo em ${PRE} so pelas REGRAS (voce NAO altera codigo, nao faz commit, nao faz push: apenas revisa e devolve achados).

Voce e um segundo revisor ADVERSARIAL com uma lente unica: ${l.text}

CLUSTER: ${c.id} — ${c.title}
BRANCH: ${r.branch} (head ${r.headSha}); worktree JA PRONTO em /home/user/MaWall-wt/${c.id} (bootstrap feito: NAO rode pnpm install nem build; testes pontuais so se baratos, ex.: cd restaurant-os/services/api && pnpm exec jest <arquivo.spec.ts>).
O IMPLEMENTADOR AFIRMOU: ${JSON.stringify({ commits: r.commits, changedFiles: r.changedFiles, validations: r.validations, notes: r.notes })}

ESCOPO ORIGINAL:
${c.spec}

Faca: (1) git -C /home/user/MaWall-wt/${c.id} diff origin/main...HEAD e leia INTEIROS os arquivos de codigo que o diff toca (nao so os hunks), mais os chamadores diretos; (2) procure exclusivamente pela sua lente, com cenarios concretos (entrada/estado -> resultado errado), citando arquivo:linha; (3) para cada achado, a correcao proposta; (4) verdict 'changes' somente com bloqueante real demonstrado pela leitura (ou por teste que voce rodou); 'approve' se nada bloqueante; duvidas e melhorias vao em nonBlocking. Nao repita o que o escopo ja aceitou como decisao de produto; ataque o que pode perder ou vazar dinheiro/dado.`

const interPrompt = () => `Leia primeiro o preambulo em ${PRE} so pelas REGRAS (voce NAO altera codigo, nao faz commit nem push: apenas analisa e devolve achados).

O worktree /home/user/MaWall-wt/_integ-dryrun contem origin/main (d81023d1) + merge dos 5 branches abaixo, sem conflito de git. Sua tarefa e achar INTERACOES SEMANTICAS entre clusters que o merge textual nao pega.

CLUSTERS FUNDIDOS: ${JSON.stringify(DONE.map((d) => ({ cluster: d.cluster, branch: d.impl.branch, head: d.impl.headSha, changedFiles: d.impl.changedFiles, notes: d.impl.notes })))}

ESCOPOS: ${JSON.stringify(DONE.map((d) => ({ id: d.cluster, title: byId[d.cluster].title, spec: byId[d.cluster].spec })))}

Arquivos tocados por mais de um cluster: services/api/test/jest-integration.json (cupom x cartao), services/api/prisma/schema.prisma (cupom x chargeback: duas migrations com o MESMO carimbo 20260902120000 e nomes diferentes), services/api/src/payments/payment-charges.service.ts (cartao x chargeback).

Faca: (1) git -C /home/user/MaWall-wt/_integ-dryrun diff origin/main --stat e depois leia INTEIROS os arquivos compartilhados e os modulos vizinhos (inbox de pedido publico, aceite, cancelamento, settleIfPaid, estados de PaymentCharge, reconciliador, health/readiness, harness de tenant); (2) pares a examinar no minimo: cupom/aceite x cartao (aceite exige PAGA; cancelamento travado por cobranca ativa; marcador de reentrega), cartao x chargeback (recusaDeValor, PENDING com settleError, DISPUTED/CHARGED_BACK e a varredura/reconsulta), cupom x chargeback (schema e migrations: ordem de aplicacao, colunas, prisma validate: use /home/user/MaWall-wt/e1-chargeback/restaurant-os/node_modules/.bin/prisma validate --schema /home/user/MaWall-wt/_integ-dryrun/restaurant-os/services/api/prisma/schema.prisma), readiness x tenant-harness (o harness depende de /health ou /ready? o que readiness deixou de acusar), e qualquer outro par que a leitura revelar; (3) verifique tambem jest-integration.json fundido (testes duplicados ou perdidos) e se algum teste de um cluster passa a falhar pela mudanca do outro (raciocine pelo codigo; rode um spec pontual se for barato, usando node_modules de um worktree bootstrapado via cd /home/user/MaWall-wt/<cluster>/restaurant-os/services/api). Retorne blocking (com arquivo, problema, correcao) e nonBlocking; verdict 'changes' se houver bloqueante.`

const GAPS_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['gaps', 'partials', 'ownerOnly', 'summary'],
  properties: {
    gaps: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['etapa', 'item', 'referencia', 'motivo', 'tipo', 'proposta'], properties: { etapa: { type: 'string' }, item: { type: 'string' }, referencia: { type: 'string' }, motivo: { type: 'string' }, tipo: { type: 'string', enum: ['codigo', 'dono', 'ambos'] }, proposta: { type: 'string' } } } },
    partials: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['etapa', 'item', 'cobertoPor', 'falta'], properties: { etapa: { type: 'string' }, item: { type: 'string' }, cobertoPor: { type: 'string' }, falta: { type: 'string' } } } },
    ownerOnly: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
  },
}
const gapsPrompt = () => `Voce e o CRITICO DE COMPLETUDE do Plano Unico do MaWall. Nao altere nada no repositorio.

Leia inteiro o plano canonico: /tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/MaWall_Plano_Unico_20260902.md (etapas E0–E7, tabelas de estado por area, metas, correcoes ao documento GO).

JA COBERTO: (a) PR #163 (E0: arquivo dos 41 markdowns), PR #164 (GO-TOOL-02: projetor deterministico do Program Truth), PR #165 (GO-TOOL-04: gate da loja com pagamento no CI; GO-TOOL-05: roteiro da prova ao vivo + validador do evidence pack), todos em main (git -C /home/user/MaWall log --oneline -8). (b) Os 14 clusters de codigo a seguir (5 implementados, 9 em implementacao): ${JSON.stringify(CLUSTERS.map((c) => ({ id: c.id, etapa: c.etapa, title: c.title, spec: c.spec })))}

Pergunta: o que o plano pede que NENHUM cluster nem PR cobre? Para cada lacuna: etapa, item (texto do plano), referencia (secao/linha), motivo de nao estar coberto, tipo (codigo | dono | ambos) e proposta concreta (spec curto de um cluster novo, ou a acao do dono). Liste tambem cobertura PARCIAL (item coberto so em parte: quem cobre, o que falta). Separe em ownerOnly o que so o dono pode fazer (ex.: prova ao vivo com cartao real, envs no Railway, painel do Mercado Pago, parecer juridico, pentest). Confirme no repositorio (/home/user/MaWall, branch main) antes de declarar lacuna: algo pode ja existir (grep, ls docs/runbooks, scripts/, .github/workflows). Seja exaustivo e preciso; prefira 30 lacunas verificadas a 5 vagas.`

phase('Lentes E1')
const work = []
for (const d of E1) for (const l of LENSES) work.push(() => agent(lensPrompt(byId[d.cluster], d.impl, l), { label: `lente:${l.key}:${d.cluster}`, phase: 'Lentes E1', schema: REVIEW_SCHEMA }).then((r) => ({ kind: 'lente', cluster: d.cluster, lens: l.key, review: r })))
work.push(() => agent(interPrompt(), { label: 'interacoes:5-clusters', phase: 'Interações', schema: REVIEW_SCHEMA }).then((r) => ({ kind: 'interacoes', review: r })))
work.push(() => agent(gapsPrompt(), { label: 'lacunas:plano', phase: 'Lacunas', schema: GAPS_SCHEMA }).then((r) => ({ kind: 'lacunas', gaps: r })))
log(`${work.length} agentes: ${E1.length * LENSES.length} lentes E1, 1 interacoes, 1 lacunas (2 por vez)`)
const out = (await parallel(work)).filter(Boolean)
return {
  lentes: out.filter((o) => o.kind === 'lente').map((o) => ({ cluster: o.cluster, lens: o.lens, verdict: o.review && o.review.verdict, blocking: o.review ? o.review.blocking : [], nonBlocking: o.review ? o.review.nonBlocking : [], summary: o.review && o.review.summary })),
  interacoes: out.find((o) => o.kind === 'interacoes')?.review || null,
  lacunas: out.find((o) => o.kind === 'lacunas')?.gaps || null,
}
