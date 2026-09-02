# Auditoria total, fechamento e liberação do plano de 9 ondas

> **HISTÓRICO** — baseline declarado: `main@768a9373` (documental) / `main@693f00ba` (checkout), corte de 04/08/2026. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../README.md).

Data de corte: 04/08/2026  
Baseline documental: `main@768a9373`  
Checkout auditado: `main@693f00ba` mais alterações locais não commitadas  
Produção: Railway `zoological-energy/production`, somente leitura

## Veredito executivo

**NÃO. O plano de 9 ondas não está liberado para continuar.**

Nota de liberação: **5,7/10**. Trajetória: `6,0` documental → ganho real com CI/security verdes e T2/T9/T10 fechados localmente → `5,7` depois da varredura adversarial revelar novos riscos de dinheiro, estoque, integração, isolamento, dados e operação. A queda não significa regressão causada nesta sessão; significa que a medição ficou mais completa.

Quatro bloqueios formais bastam para o `NÃO`:

1. o candidato local não foi commitado, enviado nem implantado no mesmo SHA;
2. o deployment atual da API tem `ignoreWatchPatterns: true`, marca de deploy manual;
3. não existe coletor/Alertmanager nem prova de alerta chegando a humano, e `ALERTS_ENGINE_ENABLED=false` em todos os processos auditados;
4. a DLQ continua em **71.347** e `TENANT_GUARD_MODE=log`; não houve drenagem exercitada nem dias de observação em `enforce`.

Além disso, a auditoria encontrou riscos altos ainda sem correção, principalmente: baixa de delivery duplicando recebimento sob concorrência; aceitação pública criando efeitos antes do CAS do ticket; cancelamento concorrente deixando KDS/conta vivos; escalada de permissão pelo papel automático `street_vendor`; estoque negativo apesar do bloqueio configurado; e deleções em cascata alcançando histórico financeiro.

Nenhuma escrita foi feita em produção.

## Evidência de execução

### Produção, somente leitura

| Evidência | Resultado observado |
|---|---|
| Frontend `MaWall` | `SUCCESS`, SHA `768a9373`, sem marca manual |
| API `intelligent-charm` | `SUCCESS`, SHA `768a9373`, **`ignoreWatchPatterns: true`** |
| workers critical/outbound/analytics e consumer | `SUCCESS`, SHA `768a9373` |
| `storefront` | push `768a9373` ficou `SKIPPED: No changes to watched files`; último artefato bem-sucedido é anterior |
| `/api/health` e `/api/health/ready` | HTTP 200; banco conectado |
| `/api/health/version` | SHA `768a9373`; `builtAt=null` |
| headers obrigatórios do frontend | presentes |
| outbox | operacional/ready; idade observada `0` |
| DLQ | **71.347** envelopes; nenhuma mutação executada |
| motor de alertas | `ALERTS_ENGINE_ENABLED=false` na API e nos processos consultados |
| isolamento | `TENANT_GUARD_MODE=log` |
| OpenTelemetry | `OTEL_ENABLED=false`; endpoint ausente |
| scraping | `/api/metrics` existe e responde; logs de 7 dias mostraram apenas chamadas manuais, nenhum coletor contínuo |
| topologia | nenhum Prometheus, Alertmanager ou Grafana listado no projeto |

### CI e segurança remotos

| Gate | Prova |
|---|---|
| CI atual do `origin/main` | run `30855450165`, verde; passo Unit tests executou **273 suítes / 2.511 testes** |
| security atual do `origin/main` | run `30855450148`, verde; Semgrep, SBOM, secret scan e audit de dependências concluídos |
| runtime do workflow | usa Node `22`, não fixa exatamente `22.23.1` |

### Validação local do candidato não publicado

| Gate | Resultado |
|---|---|
| API unit | **274/274 suítes, 2.514/2.514 testes** |
| API integração real Postgres | **32/32 suítes, 200/200 testes**, 167 migrations aplicadas e rollback do schema descartável |
| lint API | verde; budget 1.185 |
| typecheck API | verde |
| build API | verde |
| Prisma validate | verde |
| migrate diff migrations → schema | **zero diferenças**, usando shadow DB local descartável |
| web lib | **481/481** |
| portabilidade do contrato visual | **7/7** |
| `check:web:quality` | **9/9 duas vezes seguidas**, sem alterar o snapshot entre execuções |
| menu | 22 testes locais; não estão no CI raiz |
| runtime local | Node `24.16.0`, diferente do runtime requerido `22.23.1`; limite registrado |

## Trabalho implementado localmente

| Item | Mudança | Prova |
|---|---|---|
| T2 | helper central `bill-financial-floor.ts`; `BillsService` e `OrdersService` não deixam `totalCents < paidCents`; caminho terminal de reversão preservado | antes: cancelamento persistiu `total=0`, `paid=2500`, `PAID` e removeu itens; depois: nova integração recusa e faz rollback, 200/200 |
| T9/T4 | tolerância estrutural estreita apenas para o desvio tipográfico Windows de `mobile:/app/floor`, com teste que aceita o drift conhecido e recusa acima do orçamento | 7/7 focado; gate completo 9/9 duas vezes |
| T10 | schema passa a declarar o índice `Order(tenantId, branchId, origin, createdAt)` e o nome real da FK `ProductChannelPrice_product_fkey` | `prisma validate` verde e migrate diff zero |

Essas alterações estão **não commitadas**. Não houve push ou deploy.

## Estado dos T1–T10

| Item | Estado em 04/08 | Decisão |
|---|---|---|
| T1 · suítes no CI | fechado no remoto | CI verde com contagem visível |
| T2 · segundo furo de dinheiro | fechado localmente | red→green real; publicação pendente |
| T3 · security | fechado no remoto | workflow verde |
| T4 · browser gates | fechado localmente | 9/9; publicação pendente |
| T5 · alerts engine | **aberto** | flag continua `false`; ligar seria mutação produtiva não autorizada |
| T6 · coletor e alerta humano | **aberto** | não existe coletor/Alertmanager nem drill |
| T7 · DLQ drenável | **aberto** | batch existe, mas 71.347 não foram diagnosticados/drenados em exercício autorizado |
| T8 · tenant guard | **aberto** | produção segue `log`, sem janela observada em `enforce` |
| T9 · flakiness visual | fechado localmente | duas passagens consecutivas |
| T10 · schema × migrations | fechado localmente | diff zero; publicação pendente |

## Os oito critérios de `SIM`

| # | Critério | Estado |
|---|---|---|
| 1 | CI e security verdes | **SIM**, no `origin/main@768a9373` |
| 2 | push automático gera BUILDING e deploy sem marca manual | **NÃO**; candidato não enviado e API atual tem `ignoreWatchPatterns: true` |
| 3 | web quality 9/9 duas vezes | **SIM local**, não no SHA remoto |
| 4 | T2 com red→green e censo | **SIM local** |
| 5 | worker derrubado gera alerta humano | **NÃO** |
| 6 | drenagem de DLQ exercitada | **NÃO** |
| 7 | tenant guard em enforce por dias sem violação | **NÃO** |
| 8 | 12 frentes, refutação, registro e roteiro | **SIM nesta auditoria**, com limites explicitados abaixo |

Resultado simultâneo: **4 de 8**, sendo dois apenas locais. Portanto, `NÃO`.

## Registro dos achados sobreviventes

Os candidatos abaixo sobreviveram à releitura contrária. O campo “reproduzir” não implica que o passo foi executado em produção; toda reprodução mutável deve ocorrer em banco/ambiente descartável.

### F1 · Fluxo dine-in

| ID | Título | Gravidade | `arquivo:linha` | Impacto prático | Como reproduzir | Como provar que corrigiu |
|---|---|---|---|---|---|---|
| F1-01 | Cancelar e enviar usam snapshots concorrentes e deixam efeitos vivos | alto | `orders/orders.service.ts:1742-1844` e caminho de envio `:1170-1450` | Um garçom cancela enquanto outro envia; o pedido termina CANCELLED, mas comanda e itens da conta podem continuar ativos. | Barre duas transações depois da leitura inicial; libere send e cancel em ordem inversa; leia Order, KitchenTicket e BillItem. | Integração concorrente deve terminar em um único estado coerente ou recusar um dos comandos; nunca CANCELLED com efeitos vivos. |
| F1-02 | Start/ready atrasados podem regredir item já entregue | médio | `kitchen/kitchen.service.ts:153-197,248-288,379-465` | Um toque atrasado do KDS faz item entregue voltar para preparo/pronto e confunde passe e garçom. | Pause start/ready após carregar o ticket; entregue em outra conexão; libere a transação antiga. | Teste concorrente exige estado monotônico: DELIVERED nunca volta a READY/IN_PREPARATION. |
| F1-03 | Ordem de locks diverge entre entrega e merge de mesa | médio | `kitchen/kitchen.service.ts:491-517,605-611,1043-1050`; `table-sessions/table-sessions.service.ts:1343-1443` | Em pico, entrega e junção de mesas podem entrar em deadlock e devolver erro ao operador. | Execute deliver e merge concorrentes sobre a mesma sessão repetidamente com `deadlock_timeout` baixo. | Teste concorrente confirma ordem global `Bill → Table → Order` e zero `40P01`. |

Contraprovas: pagamentos canônicos, unicidade de sessão, retry de entrega e estoque exactly-once continuaram sólidos; os candidatos correspondentes morreram.

### F2 · Balcão, retirada, delivery e rua

| ID | Título | Gravidade | `arquivo:linha` | Impacto prático | Como reproduzir | Como provar que corrigiu |
|---|---|---|---|---|---|---|
| F2-01 | Aceite público cria pedido/conta/KDS antes de conquistar o ticket | alto | `public-store/public-order-inbox.service.ts:110-238` | Dois operadores aceitam, ou um aceita enquanto outro rejeita; o ticket perde o CAS, mas ficam pedido, conta, estoque e comanda fantasmas. | Dispare accept/accept e accept/reject simultâneos no mesmo ticket; compare ticket com Order/Bill/KDS/StockMovement. | Integração concorrente prova que o CAS/lock vem antes dos efeitos e que o perdedor não grava nada. |
| F2-02 | `ownsStockEffects=false` não impede efeitos do KDS | alto | `integrations/integration-authority.ts:174-183`; `kitchen/kitchen.service.ts:322-327,439-444,596-601` | Um canal declarado dono do estoque ainda pode fazer o Restaurant OS baixar ingrediente, duplicando consumo. | Crie pedido de canal com política externa de estoque; percorra ready/deliver; conte movimentos. | Contrato de integração exige zero movimento local quando a autoridade externa possui o efeito. |
| F2-03 | Baixa de delivery fecha a conta sem disparar estoque `ON_BILL_CLOSED` | alto | `delivery/delivery.service.ts:1193-1315`; `inventory/stock.service.ts:350-620` | Entrega recebida e fechada pode sair sem baixar ingredientes quando a filial consome no fechamento da conta. | Configure `ON_BILL_CLOSED`, conclua delivery e compare receita com StockMovement. | Integração exige um único consumo no fechamento, inclusive em retry. |
| F2-04 | Venda de rua mobile vende, mas não recebe nem fecha | alto | `apps/web/src/components/sell/SellCenter.tsx:32-154`; `apps/web/src/pages/operational-shared.ts:32-74` | O vendedor cria conta PAYMENT_REQUESTED no celular e precisa de outra pessoa/tela para receber e encerrar. | Em viewport 390 px, crie venda em `/app/sell` e tente concluir pagamento sem trocar de perfil/dispositivo. | Browser E2E mobile completa produto → pagamento → recibo → conta fechada. |
| F2-05 | Intenção de pagamento, troco e endereço se perdem na materialização | alto | `public-store/public-order.service.ts:184-298,500-542`; `public-store/public-order-inbox.service.ts:19-38,110-213` | Loja aceita pedido, mas opera sem saber como cobrar/troco completo ou com recorte de endereço diferente do pedido público. | Envie pedido público com dinheiro/troco/endereço; aceite; compare ticket, Order e DeliveryOrder. | Integração de materialização exige igualdade campo a campo. |
| F2-06 | Canais diretos não conseguem enviar modificadores obrigatórios | médio | `orders/dto/create-direct-order.dto.ts:8-56`; `apps/web/src/components/orders/NewOrderIntakeModal.tsx:70-118`; `orders/modifier-selection.ts:90-150` | Produto com ponto/adicional obrigatório não pode ser vendido no balcão/rua; API recusa 400. | Crie produto com grupo obrigatório e tente venda direta pela UI/DTO. | E2E seleciona modificadores, persiste snapshots e fecha a venda. |
| F2-07 | Venda STREET nasce DELIVERED, mas projeção pode ficar IN_PREPARATION | médio | `orders/direct-order.service.ts:284-322,523-561`; `orders/order-state.projection.ts:65-125` | Tela/eventos mostram venda em preparo que já foi entregue, quebrando acompanhamento e relatório. | Crie venda STREET de item de serviço e reconstrua a projeção pelos eventos. | Teste de replay exige estado projetado igual ao CRUD: DELIVERED. |

### F3 · Dinheiro em repouso e em trânsito

| ID | Título | Gravidade | `arquivo:linha` | Impacto prático | Como reproduzir | Como provar que corrigiu |
|---|---|---|---|---|---|---|
| F3-01 | Duas baixas de delivery podem registrar o mesmo recebimento duas vezes | alto | `delivery/delivery.service.ts:1193-1315` | Dois celulares baixam a mesma entrega; ambos leem DISPATCHED/saldo aberto e podem criar dois pagamentos antes de marcar DELIVERED. | Sincronize duas chamadas depois da leitura de `delivery` e solte juntas; conte ExternalPaymentRecord e saldo. | Teste concorrente exige um pagamento, um vencedor e replay/409 para o outro, com lock e releitura dentro da transação. |
| F3-02 | Estorno não compensa entrada HELD da carteira | alto | `bills/bills.service.ts:1652-1872`; `cash-registers/cash-wallet.service.ts:134-235` | Pagamento estornado continua aparecendo como dinheiro disponível na carteira e pode ser levado ao caixa. | Registre pagamento sem caixa, gere CashWalletEntry HELD, estorne integralmente e consulte a carteira. | Integração exige saldo líquido zero e entrada compensada/encerrada atomicamente. |
| F3-03 | Corrida wallet-settle × link-payment cria dois destinos divergentes | alto | `cash-registers/cash-wallet.service.ts:245-301`; `cash-registers/cash-registers.service.ts:205-250` | A carteira diz que o dinheiro foi para o caixa B, enquanto o pagamento ficou no caixa A. | Pause ambos após leitura de `cashRegisterId=null`; execute settle e link contra caixas diferentes. | Teste concorrente exige lock do pagamento e correspondência 1:1 entre wallet e ExternalPaymentRecord. |
| F3-04 | Recompute de caixa fechado omite ADJUSTMENT | médio | `cash-registers/cash-registers.service.ts:276-312` | Vincular pagamento depois do fechamento recalcula a diferença sem o ajuste que o caixa realmente recebeu/retirou. | Feche caixa com ADJUSTMENT, vincule pagamento órfão e compare valor original com recompute. | Teste falha antes e exige a mesma fórmula de `calculateFinancialSnapshot`, incluindo ADJUSTMENT. |
| F3-05 | Turno e partes de relatórios somam bruto sem reversões | médio | `shifts/shifts.service.ts:227-252`; `reports/reports.service.ts:1128-1147,318` | Dono vê dinheiro que foi estornado como faturamento/recebimento do turno. | Registre e reverta pagamento; compare turno/relatório com conta e caixa. | Teste de relatório exige soma líquida e PENDING separado. |
| F3-06 | Movimento manual não exige idempotência no servidor | médio | `domain-events/http-idempotency.interceptor.ts:52-68`; `cash-registers/cash-registers.controller.ts:150-157`; `cash-registers/cash-registers.service.ts:547-644` | Timeout seguido de nova tentativa/chave cria duas sangrias ou entradas iguais. | Envie POST sem `Idempotency-Key`, interrompa a resposta depois do commit e repita. | API recusa chave ausente para movimento financeiro; teste de timeout/retry persiste um movimento. |
| F3-07 | Teto horário de troco é check-then-insert | médio | `public-store/public-order.service.ts:433-463` | Pedidos simultâneos passam individualmente e ultrapassam o caixa de troco planejado para a hora. | Coloque soma a um centavo do teto e envie duas compras concorrentes. | Teste DB concorrente exige no máximo um aceite, com lock/counter atômico. |

### F4 · Estoque e custo

| ID | Título | Gravidade | `arquivo:linha` | Impacto prático | Como reproduzir | Como provar que corrigiu |
|---|---|---|---|---|---|---|
| F4-01 | `blockSaleWithoutStock` é precheck e o decremento aceita negativo | alto | `orders/orders.service.ts:64-89,565-614`; `inventory/stock.service.ts:390-447`; `orders/direct-order.service.ts:240-248` | Duas vendas veem saldo suficiente e as duas baixam; restaurante promete comida sem ingrediente apesar da flag de bloqueio. | Estoque para uma unidade, duas vendas concorrentes da mesma receita. | Integração concorrente exige update condicional `saldo >= consumo`, um vencedor e saldo nunca negativo. |
| F4-02 | Consumo usa receita/modificadores mutáveis, sem plano congelado | alto | `inventory/stock.service.ts:350-445`; `orders/orders.service.ts:619-739`; `prisma/schema.prisma:1850-1892,2340-2370` | Cozinha vende com uma receita; antes da baixa alguém troca ingrediente/quantidade e o estoque baixa outra composição. | Envie pedido, altere receita/modificador e depois dispare o timing de consumo. | Pedido persiste plano de consumo imutável; teste altera cadastro e prova baixa do snapshot original. |
| F4-03 | Item SERVICE entregue no envio pode não disparar `ON_ITEM_DELIVERED` | alto | `orders/orders.service.ts:1280-1435`; `inventory/stock.service.ts:350-620` | Item sem estação aparece entregue, mas ingrediente nunca sai do estoque no timing padrão. | Venda item SERVICE com receita e timing ON_ITEM_DELIVERED; envie; conte movimentos. | Integração exige exatamente um consumo mesmo sem KDS. |
| F4-04 | Ticket público congela modificador sem revalidar/materializar consumo | alto | `public-store/public-order.service.ts:184-223`; `public-store/public-order-inbox.service.ts:170-185,350-370` | Preço/nome/receita podem mudar entre pedido e aceite; a conta cobra um snapshot e o estoque opera outro. | Criar ticket, alterar modificador, aceitar e comparar BillItem, OrderItemModifier e StockMovement. | Integração exige snapshot operacional completo ou recusa explícita por versão. |
| F4-05 | Trocar `stockConsumptionTiming` deixa pedidos em voo sem efeito | médio | `prisma/schema.prisma:868`; `settings/settings.service.ts:90-125`; consumidores em `orders`, `kitchen` e `bills` | Pedido criado sob timing A termina sob timing B e pode consumir duas vezes ou nenhuma. | Crie pedido, mude setting entre send/deliver/close e finalize. | Timing fica congelado no pedido/plano; matriz de transição garante exatamente um movimento. |
| F4-06 | Custo de saída pode usar média lida antes do lock | médio | `inventory/stock.service.ts:120-170,390-432,540-595` | Entrada de compra e consumo concorrentes valorizam COGS com custo antigo, distorcendo margem. | Pause entrada/consumo ao redor do lock e compare movimento com média final. | Teste concorrente exige leitura de estoque+custo sob o mesmo lock. |
| F4-07 | Existem três autoridades de custo sem reconciliação | médio | `prisma/schema.prisma:1628,2322,2383`; `inventory/recipes.service.ts:150-195` | Produto, receita e movimentos contam margens diferentes; relatório pode prometer lucro inexistente. | Divergir `Product.costCents`, média do ingrediente e movimento; comparar relatórios. | Contrato define fonte canônica e teste de reconciliação acusa drift. |
| F4-08 | Quantidade decimal × centavos usa `number` e `Math.round` | médio | `inventory/procurement.service.ts:170,202`; `inventory/recipes.service.ts:169-170`; `inventory/ingredients.service.ts:176-177` | Casos como `1.005 × 100` perdem centavo; compras e custo da ficha não fecham. | Testar quantidades decimais de fronteira e comparar Decimal exato. | Property test em Decimal comprova arredondamento monetário único e soma invariável. |
| F4-09 | Flag `lowStockAlertEnabled` não governa toda emissão | baixo | `prisma/schema.prisma:867`; `inventory/stock.service.ts:671-705` | Filial desliga alerta e ainda recebe ruído, degradando confiança na central. | Desligar flag, cruzar mínimo e observar alerta. | Teste de configuração exige zero alerta quando desligado. |
| F4-10 | Ajustes e perdas têm um papel binário, sem alçada | baixo | `inventory/stock.controller.ts:30-49`; `prisma/seed.ts:261-262` | Qualquer pessoa com `inventory.manage` ajusta qualquer valor sem segunda aprovação. | Usuário com papel operacional registra perda/ajuste muito alto. | Política de limite + step-up/dual approval e testes por faixa. |

Contraprova: os seis escritores de `currentStock` previamente corrigidos mantiveram a disciplina de decrement/lock; a suíte real de concorrência passou.

### F5 · Multi-tenant e RBAC

| ID | Título | Gravidade | `arquivo:linha` | Impacto prático | Como reproduzir | Como provar que corrigiu |
|---|---|---|---|---|---|---|
| F5-01 | `operationalView=STREET` contorna o teto de privilégios | alto | `users/users.service.ts:58-86,352-405,433-489`; `users/user-authorization.service.ts:91-122`; `users/users.controller.ts:56-66` | Um gerente com `user.manage`, mas sem receber/fechar conta ou ver relatório, liga STREET em si/terceiro e anexa automaticamente essas permissões. A sessão nem é invalidada. | Ator com `user.manage` e subconjunto do papel STREET executa PATCH `operationalView=STREET`; recarregue `/auth/me`. | Teste matricial exige `assertCanAssignRoles`/teto antes do sync, incrementa `authVersion` e desconecta quando permissões efetivas mudam. |
| F5-02 | Guard em `log` registra e entrega violação | alto | `database/tenant-guard.extension.ts:20-35,170-225`; produção `TENANT_GUARD_MODE=log` | Uma query contraditória que alcance dado de outro cliente pode devolver a resposta mesmo depois de detectar o incidente. | Em schema descartável, execute query com tenant B dentro do contexto A em modo log. | Após janela limpa, produção em `enforce`; teste exige exceção e zero dado retornado. |
| F5-03 | Catraca numérica permite substituir uma omissão por outra perigosa | médio | `scripts/check-tenant-query-scoping.mjs:106-115,134-169,196`; `scripts/baselines/tenant-query-scoping.json:3-74` | O gate atual registra **367 queries sem tenantId em 71 arquivos**, não 7. Isso não significa 367 vazamentos: muitas podem estar escopadas por relação/spread. O defeito provado é permitir que uma omissão segura seja trocada por outra insegura no mesmo arquivo sem alterar a contagem. | Num branch de teste, troque um callsite baseline por `findUnique({id})` exposto mantendo o total do arquivo; rode o gate. | Baseline identifica fingerprints/callsites e exceções semânticas; mutation test de substituição deve falhar. |

Contraprovas: o papel STREET é aditivo/idempotente e a remoção tira apenas seu vínculo; e-mail reservado não pode ser atribuído por não-superadmin; o `SuperAdminGuard` recarrega o e-mail atual do banco e mutações de plataforma exigem step-up. A autoridade por `SUPER_ADMIN_EMAILS` ainda depende da governança da caixa postal, mas não sobreviveu como vulnerabilidade de código autônoma.

### F6 · Superfície pública e anônima

| ID | Título | Gravidade | `arquivo:linha` | Impacto prático | Como reproduzir | Como provar que corrigiu |
|---|---|---|---|---|---|---|
| F6-01 | Tickets expirados continuam envenenando a inbox | alto | `public-store/public-order.service.ts:273-298`; `public-store/public-order-inbox.service.ts:57-100,110-140`; `prisma/schema.prisma:753-834` | Cem pedidos vencidos continuam como PENDING_REVIEW e empurram pedidos reais para baixo; aceitar/rejeitar não filtra expiração. | Semear tickets vencidos PENDING_REVIEW e listar/aceitar. | Job/transição EXPIRED + filtro atômico; teste garante que vencido não aparece nem materializa. |
| F6-02 | Endereço textual e pino assinado não são reconciliados | alto | `public-store/delivery-quote.service.ts:114-213`; `public-store/public-order.service.ts:500-542`; `public-store/public-order-inbox.service.ts:144-210` | Cliente assina taxa/rota de um ponto e envia texto de outro; motoboy recebe destino incoerente e a loja assume frete errado. | Cote com pino A, altere texto para endereço B no pedido e aceite. | Servidor vincula hash/endereco normalizado ao token ou regeocodifica; teste rejeita divergência acima do limite. |
| F6-03 | Endpoint anônimo de cotação induz custo pago | alto | `public-store/public-store.controller.ts:143-190`; `public-store/public-geocoding.service.ts:90-180` | Atacante distribui IPs e gera fatura Mapbox sem comprar nada; cache cresce junto. | Disparar cotações únicas sob o limite por IP contra uma loja aberta. | Quota agregada por loja/provider, budget e métrica; teste impede chamada ao provider depois do teto. |
| F6-04 | Tetos horários são check-then-insert | alto | `public-store/public-order.service.ts:406-463,145-305` | Burst simultâneo ultrapassa limite de pedidos e de troco, lotando cozinha/caixa. | Deixar contador em `cap-1` e enviar dois pedidos em barreira. | Contador/lock transacional; teste permite no máximo um. |
| F6-05 | Retry devolve token novo sem persistir a relação | médio | `public-store/public-order.service.ts:305-345`; tracking em `:550-565` | Cliente recebe um token no retry, recarrega e perde rastreamento ou cria nova intenção. | Repetir idempotency key após timeout e testar ambos os tokens. | Replay devolve o mesmo token/artefato persistido; teste de reload acompanha o mesmo pedido. |
| F6-06 | Honeypot não atravessa o DTO e resposta é distinguível | médio | `public-store/dto/create-public-order.dto.ts:1-70`; `public-store/public-store.controller.ts:200-225` | Bot não cai na armadilha que o servidor espera, e pode aprender pela resposta. | Enviar campo honeypot com `forbidNonWhitelisted`; observar 400 antes do detector. | DTO aceita campo oculto somente para descarte uniforme; contrato HTTP compara resposta/tempo. |
| F6-07 | Papel cashier concentra receber, fechar, ajustar e retirar | médio | `prisma/seed.ts:459-472,604` | Uma única credencial comprometida altera desconto/caixa, recebe, fecha e sangra sem separação de função. | Provisionar cashier padrão e enumerar as permissões efetivas. | Papéis separados/alçadas e teste de matriz SoD. |
| F6-08 | Referência externa de estorno é texto arbitrário e reutilizável | médio | `bills/bills.service.ts:1652-1815`; `bills/dto/reverse-payment.dto.ts:1-40` | Operador pode declarar o mesmo comprovante para estornos diferentes sem prova do provider, prejudicando conciliação. | Estornar dois pagamentos capturados usando a mesma `providerReference`. | Constraint por provider/conta/referência e consulta real; teste recusa reutilização. |

### F7 · Integrações e resiliência

| ID | Título | Gravidade | `arquivo:linha` | Impacto prático | Como reproduzir | Como provar que corrigiu |
|---|---|---|---|---|---|---|
| F7-01 | Credencial PagSeguro global não prova conta recebedora por tenant | crítico condicional | `payments/pagseguro.client.ts:20-90`; `payments/payment-charges.service.ts:50-250`; `config/env.schema.ts` variáveis PagSeguro | Se mais de um cliente usa o mesmo deploy, cobranças podem cair na conta global errada. | Criar dois tenants com cobrança e observar que a seleção de credencial não muda. | Segredo/conexão por tenant+filial, fingerprint persistido na charge e teste de duas contas sandbox. |
| F7-02 | Webhook PagSeguro responde 200 mesmo quando settlement falha | alto | `payments/pagseguro-webhook.controller.ts:20-35`; `payments/payment-charges.service.ts:298-410` | Provider para de reenviar; pagamento pago pode ficar sem baixa e sem retry durável. | Fazer `settleFromWebhook` falhar após receber evento e observar resposta. | Recibo durável antes do ack + worker de retry; fault test reinicia processo e liquida exatamente uma vez. |
| F7-03 | Downgrade de autoridade não cancela comandos já enfileirados | alto | `integrations/integration-authority-policy.service.ts:195-300`; `integrations/provider-command-journal.ts` e runners de comando | Loja retira autoridade do Restaurant OS, mas comando antigo ainda altera parceiro depois da decisão. | Enfileirar comando, mudar policy e liberar worker. | Runner revalida policy/version antes do efeito; teste marca comando cancelado/reconciliação. |
| F7-04 | iFood não envia a chave de idempotência do journal em todas as escritas | alto | `integrations/adapters/ifood.adapter.ts` operações de escrita; `integrations/provider-command-journal.ts` | Timeout depois do efeito seguido de retry pode repetir aceitação/cancelamento/estado; alguns 409 viram rejeição em vez de efeito ambíguo. | Stub aplica efeito e solta timeout; repita a mesma entrada do journal. | Adapter envia a chave suportada e classifica timeout/409 por operação; teste prova um efeito. |
| F7-05 | `requiresReconciliation` é calculado, mas não persistido | alto | `integrations/provider-command-journal.ts`; `provider-command-journal.spec.ts:90-108`; modelo `ProviderCommandJournal` em `schema.prisma:3840-3900` | Efeito desconhecido some como estado transitório; operador não sabe qual pedido conferir antes de repetir. | Forçar timeout ambíguo e recarregar journal do banco. | Coluna/estado durável, fila de reconciliação e teste de restart. |
| F7-06 | Charge não congela ambiente/conta usados na criação | alto | `payments/payment-charges.service.ts:60-250,319-410`; modelo PaymentCharge em `schema.prisma` | Troca de credencial/ambiente faz consulta futura procurar a cobrança na conta errada. | Criar charge, trocar config e executar refresh/webhook. | Persistir fingerprint de conta/ambiente e resolver pelo snapshot; teste de rotação. |
| F7-07 | Circuit breaker não cobre o caminho PagSeguro e polling pode sobrepor | alto | `integrations/adapters/circuit-breaker-http.transport.ts:39-150`; `payments/payments.module.ts`; `payments/payment-charges.service.ts` | Provider fora prende vários polls/timeouts; kill switch de credencial derruba mais que uma capability. | Induzir latência acima do intervalo e contar chamadas concorrentes. | Single-flight, breaker/kill switch por provider+capability e teste de recuperação. |
| F7-08 | iFood pode devolver 202 antes de persistir o recibo | alto | `webhooks/ifood-partner-webhook.controller.ts:41-55`; `webhooks/ifood-partner-webhook.service.ts:132-170` | Se a persistência excede o budget e o processo cai, o parceiro considera entregue e o evento some. | Fazer ingestão ultrapassar o budget, receber 202 e matar o processo. | Ack apenas após recibo durável; teste de crash/restart recupera todos os eventos. |
| F7-09 | Falha de geocode entra em cache negativo por horas/dias | médio | `public-store/public-geocoding.service.ts`; `public-store/brazilian-address.ts:90-126` | Indisponibilidade breve vira CEP/endereco “inválido” por muito tempo, bloqueando delivery mesmo com provider recuperado. | Primeiro request falha, segundo após recovery usa cache negativo. | TTL curto por classe de erro; teste de recuperação não reutiliza falha transitória. |
| F7-10 | HMAC não é literalmente validado antes do parser JSON | médio | `main.ts` configuração de raw body; controllers em `webhooks` | A garantia depende da preservação correta do corpo cru; mudança de middleware pode verificar bytes diferentes. | Alterar whitespace/ordem de JSON e comparar assinatura/corpo verificado em teste de integração. | Contrato de bootstrap falha se parser vier antes e teste assina bytes exatos. |
| F7-11 | AuthorityPolicy comita antes da auditoria obrigatória | alto | `integrations/integration-authority-policy.service.ts:195-300`; `audit/audit.service.ts:21-41` | Falha estreita no AuditLog devolve erro, mas quem controla estoque, cozinha, billing ou fiscal já mudou; retry pode receber 409 e a decisão fica ativa sem trilha. | Fazer `audit.create` falhar depois do commit da policy e reler a linha. | `audit.createWithin(tx)` ou outbox obrigatório na mesma transação; fault test prova rollback ou journal durável. |

Contraprovas: SSRF com pin de IP, framing do HMAC, default fechado da AuthorityPolicy e distinção `REJECTED ≠ FAILED` permaneceram válidos nos caminhos auditados.

### F8 · Frontend

| ID | Título | Gravidade | `arquivo:linha` | Impacto prático | Como reproduzir | Como provar que corrigiu |
|---|---|---|---|---|---|---|
| F8-01 | CTA de `/app/sell` fica sob navegação entre 701–760 px | alto | `apps/web/src/components/sell/SellCenter.tsx`; `apps/web/src/components/layout/AppShell.tsx`; `apps/web/src/lib/viewport-gate.d.ts` | Em tablets estreitos, tocar no botão primário aciona a barra por cima e pode perder a venda. | Viewports 701, 720, 760; `elementFromPoint` no centro do CTA. | Browser matrix inclui `/app/sell` e exige hit target igual ao botão em todas as larguras. |
| F8-02 | Erros HTTP viram telas vazias/saudáveis | alto | `apps/web/src/components/orders`; `components/cash`; `kds/KdsBoard.tsx`; `components/sell/SellCenter.tsx`; storefront loaders | Queda da API aparece como “não há pedidos/caixa/tickets”; operador toma decisão errada. | Interceptar GETs com 500/timeout e observar estados. | E2E exige estado de erro explícito, retry e preserva último dado conhecido. |
| F8-03 | Diálogo de receita e takeover do KDS não fecham o ciclo de foco | alto | `apps/web/src/components/inventory/GuidedRecipeDialog.tsx`; `apps/web/src/kds/KdsBoard.tsx` | Usuário de teclado/leitor perde o foco atrás do modal e não consegue sair/continuar. | Abrir apenas por teclado, tabular, Escape e fechar; inspecionar foco. | Teste Playwright/axe exige trap, nome, Escape e retorno ao invocador. |
| F8-04 | Fila offline do garçom descarta 408/425/429 como permanentes | alto | `apps/web/src/waiter/offline-queue.ts:440-485` | Wi-Fi instável ou rate limit apaga mutação que deveria ser repetida; pedido/pagamento pode não chegar. | Replay retorna 408, 425 ou 429; ler fila depois. | Teste classifica como transitório com backoff/Retry-After e mantém idempotency key. |
| F8-05 | Reconnect não revalida channel reviews | médio | `apps/web/src/realtime/RealtimeProvider.tsx` e invalidation map | Avaliações/respostas ficam antigas depois de perda de socket. | Desconectar, alterar review, reconectar e observar cache. | Teste de reconexão exige refetch de todos os domínios, inclusive reviews. |
| F8-06 | PWA Safari usa touch icon SVG e manifest em inglês | médio | `apps/web/public/manifest.webmanifest`; `apps/web/index.html` | Instalação iOS pode exibir ícone/idioma inadequados e parecer produto quebrado. | Instalar via Safari/iOS ou validar asset/manifest. | PNGs Apple adequados, `lang=pt-BR` e auditoria PWA multi-engine. |
| F8-07 | Gate de contraste pode dar falso verde | médio | `scripts/check-web-browser-quality.mjs` coletor de contraste | Apenas primeiros 300 nós e cores modernas/alpha podem escapar; texto ilegível chega ao release. | Inserir violação depois do nó 300 ou com `color(srgb ... / alpha)` e rodar gate. | Mutation tests devem reprovar todos os formatos/posições suportados. |

### F9 · Testes e gates

| ID | Título | Gravidade | `arquivo:linha` | Impacto prático | Como reproduzir | Como provar que corrigiu |
|---|---|---|---|---|---|---|
| F9-01 | O SHA certificado não é o candidato local | alto | `.github/workflows/ci.yml`; worktree local; Railway metadata | Verde remoto certifica `768a9373`; correções T2/T9/T10 existem apenas no worktree. | Comparar `git rev-parse`, run SHA e health/version. | Um único SHA limpo deve ficar verde em CI/security e rodar em todos os serviços. |
| F9-02 | Não há cobertura determinística das corridas/falhas sobreviventes | alto | lacunas nas specs de delivery, inbox pública, wallet, KDS, integrações e carga | Bugs de dinheiro/efeito externo passam por 2.514 testes porque os interleavings não são exercitados. | Procurar testes com barreiras/duas conexões para cada achado; não existem. | Cada alto ganha red→green real com barreira/fault injection, não mock sequencial. |
| F9-03 | Browser gate omite `/app/sell` e `GuidedRecipeDialog` | alto | `scripts/check-web-browser-quality.mjs` inventário de rotas/cenários | Gate 9/9 pode ficar verde enquanto fluxos mobile primários seguem impossíveis. | Enumerar cenários e comparar com rotas/componentes. | Contrato de inventário falha quando rota/modal operacional não tem cenário e hit-test. |
| F9-04 | Honeypot é testado no serviço, não pelo HTTP real | médio | specs de `public-store`; DTO `create-public-order.dto.ts` | `forbidNonWhitelisted` invalida a premissa do teste e o controle não existe na borda real. | Enviar request HTTP com honeypot. | E2E real pela pipeline Nest comprova resposta uniforme. |
| F9-05 | Maioria dos testes web é contrato regex sem coverage/mutation | médio | `apps/web/src/lib/*.test.mjs`; configuração de testes web | Refactor semanticamente errado pode preservar texto esperado e manter 481/481 verde. | Mutar comportamento mantendo assinaturas/strings. | Cobertura de comportamento + mutation score e cenários DOM/API. |
| F9-06 | 22 testes do menu não rodam no CI raiz | médio | `.github/workflows/ci.yml`; `apps/menu` scripts | Storefront pode quebrar mesmo com check suite verde. | Inspecionar log e comandos do job. | Job executa menu tests e exibe contagem. |
| F9-07 | Certificação visual é Chromium-only | médio | `scripts/check-web-browser-quality.mjs` | Safari/Firefox podem quebrar layout/PWA/acessibilidade sem sinal. | Rodar smoke nas engines alternativas. | Matriz mínima WebKit+Firefox para rotas críticas. |
| F9-08 | CI não fixa o patch de Node exigido | médio | `.github/workflows/ci.yml` setup Node; `package.json` engines/tooling | Um patch diferente muda lint/build e reprodução local. | Comparar runtime do log com `22.23.1`. | Workflow e Corepack fixam versões exatas e imprimem-nas. |

### F10 · Operação e observabilidade

| ID | Título | Gravidade | `arquivo:linha` | Impacto prático | Como reproduzir | Como provar que corrigiu |
|---|---|---|---|---|---|---|
| F10-01 | Restore produtivo nunca foi provado | crítico operacional | `scripts/backup-restore-drill.mjs`; documentos de continuidade | Migration/erro humano pode apagar todos os clientes; RTO é desconhecido e cópia externa está fora do escopo contratado. | Em ambiente isolado, restaurar backup real sanitizado e validar invariantes. | Drill cronometrado com RPO/RTO, checks financeiros e cópia fora do Railway. |
| F10-02 | Não existe caminho produção → humano | alto | `deploy/observability`; `docs/observabilidade-homologacao.md`; Railway sem collector | Worker/API pode morrer durante horas e ninguém recebe alerta. | Derrubar worker em janela autorizada. | Alerta chega a destino humano, com timestamp e runbook, dentro do SLA. |
| F10-03 | Motor de alertas da aplicação está desligado | médio | `operational-alerts/alerts-engine.service.ts`; flags Railway | Central Operacional não gera os alertas implementados. | Confirmar flag false e criar condição em staging. | Habilitar com controle de ruído e provar alerta real. |
| F10-04 | Proveniência de rollback/release é incompleta | alto | `health/version`; deploy metadata Railway | API tem `builtAt=null`, workers não expõem versão e storefront atual foi SKIPPED; rollback pode escolher artefato errado. | Comparar todos os processos depois do deploy. | Cada serviço expõe SHA/build time/config fingerprint e runbook prova rollback. |
| F10-05 | SLOs são prosa e retenção não cobre a janela | médio | docs de SLO/observabilidade; regras Prometheus | Sem burn-rate e série retida, não há decisão objetiva de incidente. | Tentar calcular 30 dias com retenção de 7. | Recording/burn rules, retenção compatível e teste promtool. |
| F10-06 | Observabilidade pode desaparecer sem meta-monitoramento | médio | `deploy/observability`; `OTEL_ENABLED=false` em produção | O sistema de alerta pode morrer silenciosamente e logs ficam por processo. | Parar coletor/endpoint em staging. | Dead-man switch externo e centralização de logs/telemetria. |
| F10-07 | Contagem de regras/contratos nos docs está desatualizada | baixo | docs citam 18; validação atual tem 22 | Operador segue instrução errada e acha que validou tudo. | Comparar docs com `promtool`. | Gate documental deriva a contagem do artefato. |

### F11 · Performance e escala

| ID | Título | Gravidade | `arquivo:linha` | Impacto prático | Como reproduzir | Como provar que corrigiu |
|---|---|---|---|---|---|---|
| F11-01 | Relatórios aceitam janela arbitrária e materializam filhos em memória | médio | `reports/dto/report-query.dto.ts:1-10`; `reports/reports.service.ts:305-308,353-356,470-490,535-536,631-644,688-702,751-769,798-811,1171-1206,1320-1365,1624-1638` | Um gerente pode pedir anos de histórico; onze seções e filhos são materializados em paralelo, pressionando pool/heap e podendo atrasar pedido/caixa. Nenhum OOM produtivo foi alegado. | Semear 1M OrderItem/StockMovement e solicitar período multianual sob concorrência operacional. | DTO limita janela; agregação/rollup ou export assíncrono; load test prova p95/heap dentro do budget. |
| F11-02 | Alert engine escala serialmente por filial e transação por alerta | médio hoje; alto em escala | `operational-alerts/alerts-engine.service.ts:134-148,221-277,458-504,628-660,705-759,794-822,960-1025,1058-1100`; `config/env.schema.ts:354-360` | Quando ativado em 50 filiais, o ciclo pode ultrapassar seu intervalo e atrasar incidentes. Hoje a flag está desligada e nenhum benchmark representativo foi executado; fencing/lease permanecem robustos. | Semear 50 filiais com centenas de violações e medir queries/transações/duração. | Execução set-based/batch e concorrência limitada; teste 50×N garante lag máximo e nenhum tick silencioso. |
| F11-03 | Relay do outbox publica uma mensagem por vez | médio | `domain-events/outbox.service.ts:97-205,355-418`; `config/env.schema.ts:381-404` | Provider lento faz idade do outbox crescer; integrações e telas ficam atrasadas mesmo sem perda. | Injetar latência/cauda e produzir 2× pico por uma hora. | Soak mantém throughput/oldest age no budget com concorrência limitada e ordem por partição. |
| F11-04 | Não existe certificação executável de 50 filiais/2× pico | médio | `docs/plano-paridade-consolidado.md:1413,1548-1555`; ausência de k6/Artillery/autocannon | Não se sabe qual subsistema quebra primeiro nem quantas filiais o produto sustenta. | Procurar/executar a suíte pedida pelo plano: nenhum artefato é produzido. | Pipeline versionado com mix real, burst, soak, thresholds e relatório retido. |
| F11-05 | Queda do realtime sincroniza uma tempestade de polling HTTP | alto em 50 filiais | `apps/web/src/pages/OperationalDashboard.tsx:379-456`; `components/cash/CashCenter.tsx:104-151`; `components/reservations/ReservationsCenter.tsx:110-128`; `components/orders/OrdersCenter.tsx:259-321`; `realtime/RealtimeProvider.tsx:145-157` | Todos os terminais perdem o socket juntos e usam intervalos fixos sem jitter/backoff. Em 50 filiais × 5 terminais, tables+kitchen+bar sozinhos chegam a uma estimativa de 250 req/s. | Abrir 250 sessões, bloquear realtime simultaneamente e manter HTTP; medir RPS, pool waiting, p95 e erros. | Failover automatizado com jitter/backoff/teto ou snapshot consolidado; sem pico sincronizado e reconexão sem lacuna. |
| F11-06 | DLQ viva cresce sem limite no Redis compartilhado | alto | `background-jobs/background-jobs.service.ts:90-101,2354-2407,2461-2484`; `docs/background-jobs-operacao.md:1299-1307` | O teto de 20 mil vale apenas para o reconciler; falhas finais continuam adicionando envelopes sem expiração/consumer. Uma falha sistêmica pode pressionar o mesmo Redis de filas e realtime. Produção já tem 71.347, embora o consumo de memória não tenha sido medido. | Produzir mais de 20 mil falhas finais com IDs únicos e confirmar crescimento além do teto. | Soak a 2× pico mantém memória/backpressure no budget e preserva evidência forense durável/auditável. |
| F11-07 | ETag do cardápio só é calculado depois de sete consultas | médio | `public-store/public-store-resolver.service.ts:37-103`; `public-store/public-menu.service.ts:81-166,261-277`; `public-store/public-store.controller.ts:109-121`; `apps/menu/src/App.tsx:118-122` | Mesmo um 304 paga duas resoluções e cinco leituras de catálogo; campanha pública disputa o pool com pedidos/caixa. | Capturar ETag, repetir com `If-None-Match` e contar statements via `pg_stat_statements`. | Snapshot/cache versionado invalida alterações de catálogo; segunda leitura não repete as sete queries. |
| F11-08 | Orçamento agregado de conexões não fecha com a topologia | médio | `config/env.schema.ts:113-122`; `database/prisma.service.ts:90-128`; `docs/deploy-railway.md:5-19`; manifests Railway `:28` | Cinco processos podem reservar 50 conexões; overlap de rollout permite 100 antes de réplicas. Sem budget global, todos podem receber `too many connections` juntos. | Iniciar cinco perfis até pool 10 e fazer rollout com `overlapSeconds=30` contra o limite real. | Contrato verifica soma de réplicas×pool×overlap + reserva administrativa e expõe active/idle/waiting. |
| F11-09 | Storefront não participa dos budgets de bundle/LCP | médio | `scripts/check-web-bundle-budget.mjs:5-15`; `scripts/check-web-quality.mjs:27-43`; `.github/workflows/ci.yml:53-57`; `scripts/check-web-browser-quality.mjs:188-195,420-477` | CI pode ficar verde enquanto o menu público ganha bundle/LCP ruins. Artefato atual medido é modesto (JS gzip 79.677 B; CSS gzip 10.494 B), portanto é lacuna, não regressão atual. | Adicionar dependência/atraso apenas em `apps/menu` numa branch descartável e rodar o gate atual. | Gate mobile do storefront, cache frio e rede/CPU limitadas bloqueia LCP >2,5 s, CLS >0,1 e budget gzip. |

Contraprova: o índice quente de Order está na migration e foi reposto no schema local; listagem de pedidos é paginada com default 50/máximo 200. Não foi alegada ausência de paginação nesse caminho.

### F12 · Dados e migrations

| ID | Título | Gravidade | `arquivo:linha` | Impacto prático | Como reproduzir | Como provar que corrigiu |
|---|---|---|---|---|---|---|
| F12-01 | `seed:floor-demo` apaga operação financeira mesmo sem `--reset` e não tem gate de ambiente | alto | `services/api/package.json:11-12`; `prisma/seed-floor-demo.ts:16-19,60-92`; contraste `scripts/reset-operational-data.ts:89-99` | Com `DATABASE_URL` real, o script escolhe a primeira filial e apaga sessões OPEN das mesas 02–10; o teste de `--reset` ocorre depois dessa exclusão, e a cascata pode alcançar pedidos, contas e pagamentos. | Somente em cópia: criar sessão/conta/pagamento numa dessas mesas, apontar URL e rodar o seed comum. | Recusa host/ambiente não local por default, exige tenant+branch e token derivado do DB; teste de produção bloqueada. |
| F12-02 | FKs em cascata alcançam ledger financeiro | alto | `prisma/schema.prisma:1960-1962,1991,2014,2073-2075,2105,2169,2227-2228,2255,2275` | Delete administrativo/acidental de Session/Order/Bill/CashRegister pode apagar trilha financeira inteira; nem todo pai tem reversão/evento que imponha RESTRICT. | Em cópia, deletar raiz sem reversal e observar dependentes. | FKs RESTRICT/tombstone para ledger e teste SQL negativo de deleção. |
| F12-03 | Dois settles da CashWallet deixam wallet e pagamento em caixas diferentes | alto | `prisma/schema.prisma:2205-2237`; migration `20260728035828_cash_wallet/migration.sql:5-46`; `cash-registers/cash-wallet.service.ts:248-315` | Duas transações leem a mesma entrada HELD. A primeira a move ao caixa A; a segunda sobrescreve a wallet para B, mas seu update do pagamento casa zero e ambas auditam sucesso. O schema também não tem FK para `settledCashRegisterId` nem CHECK de lifecycle. | Com duas conexões, barre depois de `findMany` e execute settle da mesma entrada para caixas A/B; leia CashWalletEntry, ExternalPaymentRecord e auditorias. | Claim atômico `WHERE status=HELD`, lock/releitura do caixa na tx, igualdade de row counts, FK composta/CHECKs e teste concorrente. |

Contraprovas: existem **167** migrations atuais e zero `DROP TABLE`; replay do zero passou na suíte de integração e o diff completo migrations→schema terminou sem diferença. O texto mestre estava desatualizado ao citar 168. Upgrade sobre cópia do banco produtivo e rollback cronometrado não foram executados.

## Apêndice · IA/CoreAI, fora das 12 frentes

Esta leitura extra não foi usada para inflar o critério 8. Sobreviveram:

| ID | Título | Gravidade | `arquivo:linha` | Impacto prático | Como reproduzir | Como provar que corrigiu |
|---|---|---|---|---|---|---|
| IA-01 | Chat e resumo criam Anthropic client sem timeout/retry configurado | alto condicional | `core-ai/assistant/assistant-chat.service.ts:444-450,740-855`; `core-ai/daily/daily-summary.service.ts:40-42,222-260`; `core-ai/common/ai-usage-quota.service.ts:9,36`; `commercial/usage-reservations.service.ts:266-271`; `config/env.schema.ts:668-676` | Com provider ativo, até seis chamadas lógicas podem durar mais que a lease de 15 min; custo real fica sem finalizar, cota pode ser ultrapassada e sockets permanecem presos. | Stub Anthropic demora além da lease; deixe a reserva expirar e observe que finalize falha mas a resposta continua. | Cliente único com abort/deadline menor que lease, throttle e finalização não descartável; teste garante consumo contabilizado. |
| IA-02 | Truth guard aceita coincidência lexical como evidência | médio | `core-ai/assistant/truth-guard.ts:152-189,235-258` | Assistente pode anexar número/afirmação falsa a uma evidência que compartilha uma palavra. | Evidência “Mesa 12, 15 min”; afirmação “Mesa 12 perdeu 900 pedidos”. | Claims estruturadas e validação de toda quantidade; teste adversarial recusa. |
| IA-03 | Redação de PII não bloqueia segredos | médio | `core-ai/common/ai-privacy.ts:3-23`; `assistant-chat.service.ts:666-675,727-733,1029-1043` | Chave digitada pelo usuário pode ir ao provider e ao AiDecisionLog. | Enviar string semelhante a token/chave e observar redaction. | Detector DLP bloqueia antes de persistir/enviar; testes de formatos de segredo. |

Contraprovas: sem `ANTHROPIC_API_KEY` o caminho ativo é determinístico; tools do chat são allowlisted/read-only; autopilot é recusado pelo preflight produtivo. Não foi alegado LLM ativo em produção.

## Riscos priorizados por perda

1. **Dinheiro:** F3-01/02/03, F2-01/03 e F12-02. Podem duplicar recebimento, carregar saldo estornado, divergir destino ou apagar trilha.
2. **Dado e isolamento:** F5-01/02/03 e F12-01/02/03. Podem ampliar autoridade, entregar dado detectado como alheio ou tornar perda irreversível.
3. **Estoque e margem:** F4-01/02/03/04. Venda, receita e baixa não compartilham uma decisão imutável/atômica.
4. **Efeito externo:** F7-01/02/04/05/06/08. Cobrança, webhook e comandos ambíguos ainda têm janelas sem journal durável suficiente.
5. **Confiança operacional:** T5–T8 e F10. Hoje a produção pode falhar sem humano, não há restore provado e o deploy da API atual tem marca manual.
6. **Disponibilidade/escala:** F11 e F8. Relatórios/alertas não têm certificação de 50 filiais, e erros de UI podem parecer vazio saudável.

## Roteiro de fechamento

### P0 · Antes de qualquer liberação

1. Corrigir e provar F3-01, F3-02, F3-03, F2-01, F2-03, F5-01 e F4-01 com testes concorrentes/fault injection reais.
2. Tornar ledger financeiro não deletável por cascata e bloquear `seed:floor-demo` fora de ambiente local.
3. Commitar somente o escopo intencional T2/T9/T10, revisar o diff mecânico de Prisma e publicar um SHA limpo.
4. Exigir CI + security + menu + browser no mesmo SHA; confirmar que a API automática entra em BUILDING e sai sem `ignoreWatchPatterns: true`.

### P1 · Porta operacional

5. Escolher destino humano; instalar Prometheus/Alertmanager ou serviço equivalente sempre ligado; corrigir o manifesto de produção e provar dead-man switch.
6. Ligar o alerts engine com controle de ruído em mudança autorizada; derrubar um worker de propósito e registrar entrega do alerta.
7. Diagnosticar a DLQ por amostra/grupo sem mutar; em janela autorizada exercitar batch assíncrono, progresso, pausa, descarte/replay justificado e reconciliação.
8. Coletar `tenant_guard_violations_total` por dias; eliminar violações; mudar para `enforce` e observar novamente.

### P2 · Correção sistêmica

9. Congelar plano de consumo/preço/modificadores no pedido e unificar autoridade de custo.
10. Fechar journal de integração: recibo antes do ack, reconciliação persistida, fingerprint de conta/ambiente e revalidação de autoridade.
11. Completar `/app/sell`, estados de erro honestos, foco modal, retry offline e matriz WebKit/Firefox.
12. Criar certificação de 50 filiais, 2× pico e soak com thresholds de pool, heap, p95, outbox e DLQ.

### P3 · Resiliência contra perda

13. Contratar/implantar cópia externa e executar restore cronometrado com validação financeira. Esse item continua fora do teto técnico: sem ele, nem nota 7 significa proteção contra perda total.

## O que está sólido e não deve ser refeito de passagem

- CI e security do SHA remoto atual realmente executaram e ficaram verdes.
- A nova guarda central T2 cobre o piso financeiro nos dois serviços e tem red→green real.
- Pagamentos canônicos usam lock/idempotência; a guarda de desconto e a reversão terminal foram preservadas.
- Os seis escritores conhecidos de estoque mantêm lock/decrement; a suíte de concorrência real passou.
- `allocateCents`, FKs compostas multi-tenant, SSRF pinning, HMAC framing, AuthorityPolicy default fechada e `REJECTED ≠ FAILED` sobreviveram à contraprova.
- 167 migrations, zero `DROP TABLE`, replay local verde e migrate diff zero.
- Gate de navegador rodou em Chrome real, com temas claro/escuro, 9/9 duas vezes e 171 entradas estruturais/tema.

## O que não foi olhado ou não pôde ser provado

- nenhuma mutação, login operacional, pagamento, discard/redrive ou failover foi executado em produção;
- não houve restore de backup, PITR, rollback de migration ou upgrade sobre cópia sanitizada do banco produtivo;
- não houve chamada real a PagSeguro, iFood, Mapbox, Anthropic, Nuvem Fiscal, WhatsApp ou destinatário de alerta;
- não houve teste real de Safari, Firefox, iOS ou Android físico;
- não houve carga representativa de 50 filiais, burst 2×, soak, chaos de broker/Redis/Postgres ou medição de p95/p99;
- não foi exercitada rotação de segredos, comprometimento de caixa postal superadmin, LGPD/DSAR completo, pentest externo ou auditoria PCI;
- não foram verificados contratos comerciais, suporte humano, treinamento, fiscalidade por UF/município ou capacidade dos parceiros;
- a execução local usou Node 24.16.0; o mesmo candidato ainda precisa repetir os gates em Node 22.23.1/CI;
- a tolerância visual foi validada em screenshots e contrato estrutural no Windows/Chromium, mas ainda precisa passar no CI Linux depois do push.

## Decisão final

**NÃO pode continuar o plano de 9 ondas.**

O próximo checkpoint que pode mudar a resposta exige, no mínimo: altos de dinheiro/dado corrigidos; um SHA único publicado e automaticamente implantado; alerta humano provado; DLQ exercitada; e tenant guard observado em `enforce`. Até lá, qualquer “SIM” confundiria capacidade de demonstrar com capacidade de operar e recuperar.
