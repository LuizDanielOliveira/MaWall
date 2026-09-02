export const meta = {
  name: 'plano-unico-impl-restante',
  description: 'Implementa, revisa e corrige os 9 clusters restantes (E3–E6) do Plano Único do MaWall, cada um em branch própria',
  phases: [
    { title: 'Implementar', detail: 'um agente por cluster, worktree e branch próprios' },
    { title: 'Revisar', detail: 'revisor adversarial roda validações e lê o diff' },
    { title: 'Corrigir', detail: 'aplica os itens bloqueantes e repush' },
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


const DONE_IDS = new Set(['e1-cupom-e-aceite', 'e1-cartao-valor-e-cancelamento', 'e1-chargeback', 'e2-readiness-e-shutdown', 'e2-tenant-harness-e-retencao'])
const NOTA_SINAPSE = `

NOTA DE RETOMADA: o branch claude/plano/e3-sinapse JA EXISTE no origin com um commit wip (7f8e6646) de uma tentativa anterior interrompida: dois arquivos novos (apps/web/src/components/brain/brain-sources.ts e apps/web/src/lib/sinapse-honest-state.test.mjs) e uma alteracao em apps/web/src/components/brain/shift-command-model.ts. O worktree /home/user/MaWall-wt/e3-sinapse ja existe com esse branch. Use-o (nao crie outro), leia o que ha, aproveite ou descarte, traga origin/main por merge (nunca rebase) e siga acrescentando commits.`

const NOTAS_RETOMADA = {
  'e4-loja-cascata-e-escala': `

NOTA DE RETOMADA: o branch claude/plano/e4-loja-cascata-e-escala JA EXISTE no origin com 3 commits de uma tentativa anterior interrompida pelo limite de uso (git log origin/main..HEAD para ve-los). O worktree /home/user/MaWall-wt/e4-loja-cascata-e-escala ja existe com esse branch e bootstrap feito. Use-o (nao crie outro), leia os commits, valide o que ha (typecheck/lint/testes dos pacotes tocados), traga origin/main por merge (nunca rebase) e siga acrescentando commits ate cobrir o escopo inteiro.`,
  'e4-loja-desempenho': `

NOTA DE RETOMADA: o branch claude/plano/e4-loja-desempenho JA EXISTE no origin com um commit wip de uma tentativa anterior interrompida pelo limite de uso (13 arquivos, entre eles public-menu.service.ts, public-store.controller.ts, testes da loja e um head-hints.test.mjs novo). O worktree /home/user/MaWall-wt/e4-loja-desempenho ja existe com esse branch e bootstrap feito. Use-o (nao crie outro), leia o wip, aproveite ou descarte, traga origin/main por merge (nunca rebase) e siga acrescentando commits; nao reescreva o historico.`,
}
const TODO = CLUSTERS.filter((c) => !DONE_IDS.has(c.id)).map((c) => (c.id === 'e3-sinapse' ? { ...c, spec: c.spec + NOTA_SINAPSE } : (NOTAS_RETOMADA[c.id] ? { ...c, spec: c.spec + NOTAS_RETOMADA[c.id] } : c)))
log(`${TODO.length} clusters restantes, 2 agentes por vez; ordem = prioridade do plano`)

const results = await pipeline(
  TODO,
  (c) => agent(implPrompt(c), { label: `impl:${c.id}`, phase: 'Implementar', schema: IMPL_SCHEMA }),
  async (r, c) => {
    if (!r || !r.branch || r.status === 'failed') { log(`${c.id}: implementacao ${r ? r.status : 'sem retorno'} — sem revisao`); return { cluster: c.id, impl: r, review: null, fix: null } }
    const review = await agent(reviewPrompt(c, r), { label: `review:${c.id}`, phase: 'Revisar', schema: REVIEW_SCHEMA })
    return { cluster: c.id, impl: r, review, fix: null }
  },
  async (x, c) => {
    if (!x.review || x.review.verdict === 'approve' || x.review.blocking.length === 0) return x
    log(`${c.id}: ${x.review.blocking.length} bloqueantes — corrigindo`)
    const fix = await agent(fixPrompt(c, x), { label: `fix:${c.id}`, phase: 'Corrigir', schema: IMPL_SCHEMA })
    return { ...x, fix }
  },
)

const summary = results.filter(Boolean).map((x) => ({
  cluster: x.cluster,
  status: x.fix ? x.fix.status : (x.impl ? x.impl.status : 'sem retorno'),
  branch: x.impl ? x.impl.branch : null,
  head: x.fix ? x.fix.headSha : (x.impl ? x.impl.headSha : null),
  review: x.review ? x.review.verdict : null,
  blockingLeft: x.review && x.review.verdict === 'changes' && !x.fix ? x.review.blocking.length : 0,
  ownerActions: [...(x.impl ? x.impl.ownerActions : []), ...(x.fix ? x.fix.ownerActions : [])],
  blockers: [...(x.impl ? x.impl.blockers : []), ...(x.fix ? x.fix.blockers : [])],
  notes: x.impl ? x.impl.notes : '',
}))
return { summary, results }