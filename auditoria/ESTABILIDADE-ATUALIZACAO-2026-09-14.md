# Estabilidade, atualização e desempenho do MaWall — 14/09/2026

## Pedido e ponto de partida

Concluir a correção do mapa público e seu merge; investigar os alertas de saúde/versão; auditar o sistema inteiro e implementar melhorias de funcionamento, atualização e desempenho com evidência verificável.

Checkout autorizado: `C:\Users\Luiz\Documents\GitHub\MaWall`. A auditoria começou na branch `codex/estabilidade-atualizacao-20260914`, a partir do candidato de mapa `809b4fc2c80a34925bcd771cce8b6fcec015ba18`, cuja base era `05753ffae8e7dd4b26755f977740eaea2d1ff69c`. O PR #252 foi mergeado na main em `d2a8049804959f47c4b79d3043da7daa216695aa`; essa main já foi incorporada à branch de auditoria pelo merge `03b0a1c8a2ae120950ffa07a28c40897d20cb286`. Os demais worktrees foram preservados.

As **46 etapas locais foram verificadas**, consolidando a execução iniciada em `0a041098d7bf91dbec73519d763332e48576d23e` com reexecuções após corrigir o contrato do Router e o launcher Windows do salão 3D. Não foi uma única invocação inteiramente verde: as tentativas que falharam foram preservadas. Esse retrato é anterior à falha de startup PostgreSQL em `87006ad4`, corrigida pelo alinhamento do driver pg. O CI seguinte, `9b6fc024`, confirmou startup e processos reais, mas encontrou uma incompatibilidade de formato de erro no Inbox. O CI integral após essa nova correção e a publicação ainda precisam ser confirmados; provas de SHAs anteriores não certificam o candidato final.

## Validação local consolidada

As etapas 1–33 passaram na execução do gate obrigatório. O contrato do React Router ainda exigia 7.18.2: após conferir o patch oficial 7.18.3, somente o pin exato, mensagem e comentário do teste foram atualizados, mantendo os controles de exposição e o veto à exceção de advisory. A suíte web foi repetida e passou **2.410/2.410**. Os testes da API passaram **7.260/7.260** e os do cardápio **595/595**.

As etapas 35–46 foram executadas pelos mesmos comandos do gate. A prova WebGL encontrou uma falha anterior à abertura do navegador: `spawnSync("pnpm")` retornava `ENOENT` no Windows. O script passou a reutilizar o launcher existente do projeto, sem alterar as verificações da cena. Duas regressões do launcher passaram; a execução real posterior confirmou WebGL, ausência do laço de sombras, contexto preservado ao trocar tema e resolução adaptativa durante o arrasto. Builds API/web/menu, lint, contratos de design/acessibilidade e scanner de exposição de segredos passaram. Nenhum teto, ratchet ou critério visual foi afrouxado.

Os logs locais ficam em `.tmp/mapa-publico/`: `audit-gate-trust-fixed.log` (etapas 1–33 e falha inicial do contrato), `audit-gate-remainder.log` (35–37 e falha inicial do launcher), `audit-gate-final-eight.log` (34 e 39–46), `audit-studio-console-final.log` (38 corrigida) e `react-router-7.18.3-contract.log`. A leitura consolidada é prova local; banco/processos, matriz geral de navegador e publicação pertencem às próximas verificações.

## Evidência inicial histórica e seus limites

A tabela preserva o retrato do início da auditoria, anterior ao merge/publicação do mapa. As pendências que evoluíram estão atualizadas em “Execução e descobertas confirmadas”; esta tabela não representa o estado final.

| Frente | Confirmado | Ainda precisa ser demonstrado |
| --- | --- | --- |
| Mapa | Mesmo token público já configurado; Mapbox responde 403 sem Referer e 200 com origem. Correção + oito testes específicos; 591 testes do menu, typecheck e build locais passaram | CI obrigatório, merge, deploy e imagem/pino reais no navegador publicado |
| GitHub Actions | Primeiras execuções não iniciaram por cobrança/limite. A segunda tentativa do PR está executando; Semgrep aprovado | Resultado do gate obrigatório e suíte completa da nova tentativa |
| Produção antes do merge | Sete serviços Railway em 057; sete consultas públicas de versão/saúde passaram em 14/09 | Saúde interna autenticada de filas/replicas; estabilidade após deploy |
| Monitor de versões | Run de atualização de 057 falhou antes de iniciar; último roster completo encontrado era f98. Código já suporta SHA por serviço | Reexecução concluída e recuperação das sondas com estado recente |
| Dependências | Auditoria inicial do pnpm retornou zero advisories reportados | Confrontar versões instaladas, registry, compatibilidade e testes das atualizações |
| Desempenho | Há budgets de bundle e testes de navegador existentes | Medidas atuais por tela, gargalos confirmados e comparação antes/depois |

Uma resposta pública de saúde não certifica a fila interna. Um alerta de identidade com expectativa antiga não prova que o serviço publicado esteja atrasado. Zero advisories reportados não significa auditoria de segurança completa. Relatórios históricos do programa não substituem checks deste candidato.

## Sequência de execução

1. **Estabilizar e concluir a entrega em andamento.** Acompanhar CI do PR #252; executar merge normal; verificar SHA e saúde do storefront. Validar endereço e ajuste do pino em uma aba temporária, sem enviar pedido ou pagamento. Reexecutar o workflow existente do watchdog que ficou bloqueado e acompanhar a próxima atualização automática após o deploy.
2. **Fechar o diagnóstico operacional.** Ler o contrato e o estado recente de `api-fleet`, a origem do erro HTTP e a idade dos heartbeats. Conferir filas, consumidores, outbox, impressão e recuperação de conexão. Para cada alerta, registrar se há falha atual, transição de deploy ou expectativa desatualizada; corrigir a causa encontrada e confirmar recuperação.
3. **Estabelecer a matriz de funcionamento.** Mapear módulos e dependências, relacionar os testes já existentes aos fluxos abaixo e executar somente as verificações que acrescentem evidência ao candidato. Registrar falhas reproduzíveis, origem, correção e teste que detecta a regressão.
4. **Medir e corrigir desempenho.** Registrar peso de carregamento inicial e telas sob demanda, tempo de resposta, volume/frequência de consultas e comportamento de telas operacionais. Priorizar gargalos medidos: renderizações, assinaturas realtime, consultas duplicadas, imagens/vídeos e trabalho de banco/filas. Comparar os mesmos cenários antes e depois, sem elevar budgets para esconder regressões.
5. **Atualizar componentes com compatibilidade demonstrada.** Usar versões publicadas nas fontes oficiais. Aplicar grupos pequenos: correções compatíveis primeiro, ferramentas de build depois, migrações maiores como mudanças explícitas com guia oficial. Verificar engines, peer dependencies, lockfile, bundling e runtime. Não confundir `latest` no registry com uma migração já concluída.
6. **Publicar e verificar o resultado.** Commits por correção, revisão independente, CI do SHA final, PR e merge conforme autorização. Usar o roster por serviço para os deploys segmentados. Confirmar versão, saúde, comportamento real e estado do monitor; registrar limites externos em vez de declarar aprovação não demonstrada.

## Matriz funcional: cobertura existente e limites

Leitura das fontes e dos registros de testes em `0a041098`, sem usar Program Truth histórico como prova atual. **Teste existente não significa resultado aprovado no candidato.** O [gate local obrigatório](../restaurant-os/scripts/gate-local.mjs) executa contratos, unitários, lint com orçamento e builds; sem `--com-banco`, não executa integração PostgreSQL/E2E/Kafka nem restauração real. O [CI completo](../.github/workflows/ci.yml) acrescenta banco descartável, Redis, processos e Kafka. Os 356 casos Chromium dependem de dispatch ou do marcador `mawall-full-ci` no PR e usam sessão/dados simulados com realtime desligado; não comprovam login ou reconexão reais.

Na tabela, API indica `restaurant-os/services/api/src/`, WEB indica `restaurant-os/apps/web/src/lib/` e MENU indica `restaurant-os/apps/menu/src/`. Os exemplos são representativos, não um inventário exaustivo.

| Área | Testes e gates existentes | Limite da prova isolada |
| --- | --- | --- |
| Autenticação e permissões | Tenant/MFA no gate; API `auth/auth.service.refresh-reuse.spec.ts` e `database/tenant-isolation.integration.spec.ts`; WEB `session-query-isolation.test.mjs`. | Sessão real em iOS, múltiplas abas/filiais e revogação entre réplicas exigem sessão autorizada e comunicação real. |
| Pedidos e salão | API `orders/orders.service.spec.ts` e `orders/order-cancel-payment-race.integration.spec.ts`; WEB `orders-origin-queries.behavior.test.mjs`. | Não comprova pedido chegando, impressão saindo e duas telas convergindo durante perda de rede. |
| Cozinha e bar | WEB `kds-exit-presence.behavior.test.mjs`, `kds-coarse-clock.behavior.test.mjs`; API `kitchen/kds-pass-replay-policy.spec.ts`; matriz visual. | Áudio, rede intermitente e cliques concorrentes entre estações precisam de ensaio nos dispositivos. |
| Garçom | WEB `waiter-priorities.test.mjs`, `waiter-offline-retry.test.mjs`; API `bills/waiter-payment-command.integration.spec.ts` atravessa HTTP e banco. | Prioridade determinística não comprova todos os SLAs da casa; offline entre dispositivos e recebimento real exigem jornada operacional. |
| Conta, caixa e pagamentos | Núcleo monetário; API `domain-events/financial-idempotency.integration.spec.ts`, `bills/bill-split-resume.integration.spec.ts` e concorrência de caixa. | Não comprova Pix/cartão liquidado, 3DS real, estorno, extrato D+1, chargeback ou queda da maquininha física. |
| Link público | MENU `state/quote-session.test.ts`, `state/online-payment.test.ts`, `address-map.behavior.test.ts`; API `public-store/public-store.integration.spec.ts`. | Token/origem Mapbox, quota do geocoder, mídia em rede móvel, entrega e pagamento reais dependem do ambiente. |
| Estoque e cardápio | API `inventory/stock-concurrency.integration.spec.ts`, `products/product-gallery.integration.spec.ts`, isolamento de modificadores e vídeo. | Banco de teste não comprova saldo físico, receita cadastrada corretamente ou invalidação entre dispositivos. |
| Delivery e integrações | API `delivery/delivery-settlement-concurrency.integration.spec.ts`, `integrations/integration-provider-command-replay.integration.spec.ts` e contratos dos adapters. | Contrato gravado não homologa app/CNPJ nem comprova polling, webhook, comissão/repasse ou entrega real. |
| Filas, eventos e impressão | API outbox/leases/edge-print; `test:background-jobs:process`, `test:outbox-kafka:process`, resolução de DLQ Redis e Kafka inbox. | Heartbeat é amostra de presença; não certifica backlog, papel impresso ou estabilidade após falha física. |
| Relatórios e IA | API `reports/reports-extrato-do-gateway.spec.ts`, `reports/reports-cash-day-boundary.spec.ts`; `eval:ai:offline` e idempotência de estado. | Fixtures não medem qualidade preditiva/causal ou latência em escala real; IA externa/autônoma continua bloqueada no beta. |
| Banco e recuperação | Integrações de locks/constraints; `services/db-backup/test/restore-guards.test.mjs`, `restore-evidence.test.mjs` e testes PostgreSQL/MinIO separados. | Contrato de restore não equivale a restaurar backup recente real; RPO/RTO e integridade financeira exigem exercício próprio. |
| Build, deploy e monitor | Runtime/pnpm exatos, hashes de CI/security, lint, builds e watchdog; inventário/roster e release identity. | Build e health HTTP não comprovam deploy correto, configuração externa, migração, filas ou recebimento do alerta no Discord. |

### Capacidades e dívidas que limitam a conclusão

O [resolver de capacidades](../restaurant-os/services/api/src/config/release-capabilities.ts) força a desativação em produção de iFood/escritas genéricas (`INT_01_NOT_CERTIFIED`), terminal físico (`BLK_TEF_001_NOT_CERTIFIED`), impersonation (`SUP_01_NOT_CERTIFIED`) e onboarding público autônomo (`SELF_SERVICE_ONBOARDING_NOT_CERTIFIED`). IA `shadow`/`autonomous` e provider externo com IA ativa também ficam bloqueados; o modo permitido é desligado ou `read-only` determinístico. Credencial ou teste unitário não remove essas travas. Terminal integrado depende de venda, cancelamento, queda, retomada e settlement em aparelho real; registro manual é um fluxo distinto.

Pix/cartão online, delivery público, cupom, vale na entrega e mapa admitem opt-in no código, com defaults seguros, dependências e políticas por filial/provider. Isso não comprova habilitação publicada ou certificação comercial. O [manifesto beta](../restaurant-os/docs/releases/rel-00-beta-candidate.json) ainda declara `NO_GO`, inventário `AUTHENTICATED_PARTIAL` e quatro blockers; o [perfil completo de sandbox](../restaurant-os/docs/releases/full-capability-sandbox.json) declara 14 adapters bloqueantes sem `evidenceId`. São documentos versionados do processo de release, não leituras do ambiente, e não substituem as observações operacionais recentes deste relatório.

O gate local admite apenas os sete achados legados exatos de credencial em fixtures e uma coluna monetária fora do drill (`BranchSettings.publicOrderCardMinInstallmentCents`). No Windows, também isola uma prova exata de baseline LF, executada pelo Linux CI. Os seis specs dependentes de banco excluídos dos unitários estão registrados na integração PostgreSQL; não são testes órfãos. Portanto, aprovação local não significa dívida zero, restore completo ou aprovação de todas as integrações externas.

A leitura encontrou rótulos antigos no gate: contagem fixa de 4.654 unitários e mensagem que atribuía lint API ao fluxo manual, embora a etapa atual já o executasse. Esses textos foram corrigidos sem alterar comportamento. O processo iniciado em `0a041098` ainda pode imprimir as mensagens antigas; contagens válidas vêm do resultado do log. Nenhuma nova falha funcional foi reproduzida nessa revisão somente de leitura.

## Critério para considerar uma melhoria concluída

- Problema e cenário de reprodução identificados, com impacto concreto.
- Mudança implementada e revisada no checkout anunciado.
- Teste necessário cobre o comportamento; resultados e SHA registrados.
- Se publicada, versão e resultado confirmados no ambiente alvo.
- Desempenho apresentado com medida antes/depois e contexto da execução; métricas não coletadas ficam explicitamente indisponíveis.

## Execução e descobertas confirmadas

### Alertas de produção

O workflow `watchdog-release-tag` do release `05753ffa` falhou antes de iniciar por cobrança/limite do GitHub. O monitor permaneceu com a expectativa anterior `f98aa7e5`. Após a liberação dos Actions, sua segunda tentativa terminou com sucesso. A leitura independente do Cloudflare confirmou a versão ativa `2675a0d3-2fb1-448a-9c40-c63c8669ccef`, tráfego de 100%, tag `05753ffae8e7dd4b26755f977740eaea2d1ff69c` e roster API/web/menu correspondente.

Em 14/09, às 18:00:48 UTC, a consulta autenticada de `GET /api/health/fleet` respondeu 200, `ok: true`, registro configurado, sem erro de registro e sem problemas. Os cinco componentes esperados estavam presentes, com o mesmo commit 057 e heartbeats inferiores a 22 segundos. O tempo observado de resposta foi 721 ms; essa única amostra não representa benchmark ou percentil de latência.

Às 18:05:50 UTC, a leitura do estado das seis sondas citadas nos alertas confirmou `healthy`, `OK` e zero falhas consecutivas: `api-fleet`, `api-version`, `admin-health`, `admin-version`, `menu-health`, `menu-version`. A última observação registrada era 18:00:14 UTC. O monitor evita regravar estados saudáveis idênticos durante até uma hora; não se deve interpretar essa economia de escrita como ausência de execução. A consulta ao estado não comprova entrega de uma mensagem específica no Discord.

O erro HTTP anterior da frota não foi atribuído a uma biblioteca: não se reproduziu na consulta atual. A divergência de versões tinha causa confirmada no monitor desatualizado, e não exigiu reverter a aplicação.

### Mapa público

O PR #252 foi mergeado às 18:07:10 UTC, no commit `d2a8049804959f47c4b79d3043da7daa216695aa`, após aprovação dos dois checks obrigatórios. A árvore resultante é idêntica à do candidato 809. Sua segunda tentativa de CI terminou com sucesso: API 7.254 testes, PostgreSQL 737, E2E 13, Kafka 6, menu 588 aprovados e três pulados. Os oito testes de mapa passaram. A matriz adicional de 356 casos Chromium ficou pulada nesse candidato; não é apresentada como executada.

A main em `d2a80498` também concluiu com sucesso o [CI 34878857903](https://github.com/LuizDanielOliveira/MaWall/actions/runs/34878857903), incluindo a suíte completa, e o [Security 34878857866](https://github.com/LuizDanielOliveira/MaWall/actions/runs/34878857866). Ambos os runs foram conferidos como `completed/success` no mesmo SHA. Essas aprovações pertencem à main do mapa, anterior ao lote de dependências e às correções adicionais de endereço; não certificam o candidato de auditoria `0a041098`.

Às 18:15:36 UTC, o inventário confirmou somente o menu atualizado para d2a, com os seis demais serviços preservados em 057; sete GETs públicos de versão, saúde e configuração passaram. O navegador real carregou a imagem Mapbox com `strict-origin` e calculou R$ 5,00 para o endereço público da loja (CEP 18070-230, nº 111). Foram verificadas larguras 1280 e 390; nenhum pedido/pagamento foi enviado, e o item temporário foi retirado. O monitor também convergiu automaticamente para o roster correto (menu d2a, API/web 057), confirmado pela versão Cloudflare ativa `16d8ac29-410e-4c01-80d0-3162c989f52c` com 100% do tráfego.

Durante a verificação móvel apareceu um segundo defeito: a regra global `max-inline-size: 100%` limitava a largura da imagem que o ajuste amplia para 130%, deslocando o centro e a escala do pino. A exceção agora se aplica somente à imagem ampliada, mantendo o recorte do mapa e a proteção de overflow dos demais elementos. A prova visual final dessa alteração pertence ao próximo candidato.

### Recusa incorreta de endereço, informada durante a auditoria

O usuário confirmou o mesmo CEP/número e mostrou uma resposta de fora da área sem mapa. A fonte da API revelou um caminho concreto: `PublicGeocodingService.forward` retorna `null` em falha HTTP/rede/timeout de quatro segundos ou ausência de resultado. `DeliveryQuoteService` convertia esse caso em `withinRange: false`, embora nenhuma distância tivesse sido calculada, e ainda emitia token válido por 30 minutos. A tentativa do navegador acima deu certo; não há trace da requisição específica do usuário para atribuir a ela um timeout particular.

A API agora responde `503 DELIVERY_LOCATION_UNAVAILABLE` nesse caso, sem token de recusa geográfica. O reaproveitamento descarta somente negativos legados sem coordenadas; endereços comprovadamente fora do raio continuam bloqueados. A tela oferece tentativa manual com os mesmos campos, sem loop automático. A cotação aguarda CEP e número completos, o blur não duplica o debounce e editar o destino invalida respostas anteriores antes que elas reapareçam. O CEP restaurado é normalizado. Doze testes DOM e 48 testes de API direcionados passaram; revisão independente sem P1/P2 restante. GPS/PIN, quotas e limite de entrega permanecem no contrato existente.

### Atualização do runtime

A conferência dos caminhos de configuração encontrou uma orientação de Pix desatualizada em **Configurações → Loja online → Pagamento pelo site**. O aviso citava PagBank e prometia disponibilidade imediata, mas o registro de provedores das novas cobranças Pix usa Mercado Pago por filial. O texto agora informa o vínculo e as liberações necessárias, apontando para o extrato da conta correta. Chave de tradução e lógica financeira foram preservadas; o contrato de adoção de i18n passou. Isso não constitui prova de liquidação de um pagamento real.

Node 22.23.2 é um [patch oficial de segurança da série LTS utilizada](https://nodejs.org/en/blog/release/v22.23.2). Os pinos ativos de runtime, workflows, imagens e contratos foram atualizados coordenadamente. O ZIP Windows e o digest multiarch da imagem oficial foram verificados; o runtime antigo foi preservado localmente. Os testes direcionados somaram 127 aprovações; contratos de deploy, lint dos workflows e as etapas locais consolidadas também passaram. Ainda é necessária a validação do CI integral e do runtime publicado.

### Compatibilidade de dependências

A auditoria inicial do grafo retornou zero advisories conhecidos e 71 dependências diretas com versões mais recentes. O lote aplicado mantém **41 resoluções diretas alteradas**, com pnpm 11.26.0, Prisma 7.10.0, BullMQ 5.81.5, Vite 8.3.0 e outras atualizações. O registro inicial com 42 alterações incluía pg 8.23.0: instalação, geração Prisma, typechecks API/web e auditoria passaram naquele retrato, mas não detectaram a incompatibilidade posterior de startup. Após manter pg em 8.21.0, a instalação imutável com peers estritos e a auditoria foram repetidas: PASS e zero advisories reportados em 1.567 dependências. A [matriz de versões e decisões](DEPENDENCIAS-2026-09-14.md) preserva o histórico, a reprodução e os limites.

React 19.3 conflita com o peer do Fiber; TypeScript 7 com lint/testes; Vitest 5 com o pool Cloudflare. Essas migrações não foram forçadas. Turbo 2.10.13, Wrangler 4.131.2 e Zod 4.6.5 ainda não cumpriam a janela existente de 24 horas: foram adotadas as últimas versões maduras compatíveis. O pnpm novo tentou acrescentar exceções automaticamente; elas foram removidas e a política ficou explícita e estrita. O tipo de PostgreSQL 8.23.1 causou conflito demonstrado com a resolução do adaptador; foi mantido em 8.20.0, sem casts para mascarar o erro.

No CI de `87006ad4`, a prova de processos do outbox encontrou `Buffer.byteLength` recebendo um objeto em `PrismaService.onModuleInit`. API e adaptador Prisma carregavam pg 8.23.0 e 8.21.0, respectivamente; o `instanceof Pool` do adaptador falhava e reinterpretava o pool como configuração. A reprodução local confirmou também o aviso de custom Promise, sem acessar o banco. O pin direto voltou para **pg 8.21.0**, preservando Prisma 7.10.0 e uma única instância de Pool. O contrato com adaptador real falhou antes e passou depois (1/1); a serialização de startup passou a receber uma string. Não houve override do adaptador, cast, skipLibCheck ou mudança das opções de conexão. A repetição real de startup/processos passou no CI `9b6fc024`, conforme o registro seguinte; a prova deixou de depender apenas do contrato sem banco.

Uma consulta somente de leitura identificou `RAILPACK_NODE_VERSION=22.23.1` na API e nos quatro workers. Essas cinco variáveis precisam acompanhar 22.23.2 no rollout final; web/menu não possuem override. O valor antigo está registrado para reversão e não foi alterado antes da validação do candidato.

### CI com processos reais e compatibilidade do Inbox

O [CI 34888616255](https://github.com/LuizDanielOliveira/MaWall/actions/runs/34888616255), SHA `9b6fc02417ac34369702fddade50d0d146a362a1`, confirmou a recuperação transacional do outbox com Kafka/Redpanda, API e worker separados comunicando por Redis, resolução terminal da DLQ com Redis/PostgreSQL (**9/9**) e quota de cotação compartilhada entre instâncias (**2/2**). Essas etapas passaram com startup real. A integração PostgreSQL terminou em **736 aprovados e um reprovado, de 737**, em 95 suítes. O único erro foi a reciclagem do mesmo eventId em outro tenant: esperava `InboxEnvelopeConflictError`, mas recebia `PrismaClientKnownRequestError`. O workflow completo continuou **reprovado**; E2E, Kafka Inbox e a matriz Chromium de 356 casos foram pulados após essa falha. Artefatos: `pr253-9b6fc024-ci-final-failure.json`, `pr253-9b6fc024-ci-counts.log` e `pr253-9b6fc024-integration-error.log`, em `.tmp/mapa-publico/`.

O adaptador Prisma 7.10 representa essa violação única pelo nome físico em `constraint.index`, enquanto o código reconhecia somente listas de campos. A correção em `inbox.service.ts` aceita exclusivamente `InboxMessage_consumer_eventId_key`, preserva as variantes legadas de `target`/`constraint.fields` e rejeita índices ou metadados contraditórios. Não transforma toda violação única em conflito terminal. O teste unitário reproduziu a regressão antes da correção; depois passaram **59 unitários**, lint dos dois arquivos e revisão independente. A integração específica com Prisma e PostgreSQL reais passou **6/6**, sem alterar seu cenário de isolamento. Evidências: `inbox-prisma710-local-validation.json` e `inbox-prisma710-pg-local.log`.

As três suítes locais amplas concluíram em sequência, entre 20:13:22 e 20:18:29 UTC: **PostgreSQL 737/737 em 95 suítes**, **E2E 13/13 em três suítes** e **Kafka Inbox 6/6 em uma suíte**. Todos os comandos retornaram zero e confirmaram a remoção dos respectivos bancos descartáveis. O registro está em `inbox-prisma710-full-db-results.json`, com logs `inbox-prisma710-full-integration.log`, `inbox-prisma710-full-e2e.log` e `inbox-prisma710-full-kafka-inbox.log`. O script oficial de typecheck API (`tsc --noEmit -p tsconfig.build.json`) também passou; a primeira invocação direta usou `tsconfig.json` inadequadamente e retornou TS6059 ao incluir infraestrutura fora de rootDir. Essa tentativa foi preservada em `inbox-prisma710-api-typecheck.log`; o comando correto está em `inbox-prisma710-api-typecheck-build.log`, sem mudança de fonte/configuração para mascarar o erro.

Essas provas usaram o checkout com a correção do Inbox ainda em edição sobre `9b6fc024`, Node 22.23.2 e PostgreSQL **16.15 Windows**, encoding **UTF8**, locale **C/libc** e timezone **UTC**. A suíte Kafka Inbox local usa PostgreSQL real e não um broker vivo; a prova com Kafka/Redpanda veio da etapa de processos do CI anterior. Os resultados locais não substituem a equivalência de plataforma/collation, o CI Linux do SHA final, a matriz Chromium ainda não executada ou a validação de produção.

### Desempenho: melhorias implementadas

O resumo geral de pedidos já agrupa por status e origem na API. Preservar a interseção dos pedidos ativos nessa mesma resposta permite eliminar as três consultas adicionais por origem. Na cadência configurada de 30 segundos, são seis GETs e doze operações Prisma a menos por minuto por tela aberta, além de evitar repetições por invalidação realtime. Essa conta vem da estrutura de chamadas; não é uma medição de latência em produção. O caminho antigo é preservado durante um rollout com API anterior.

O relógio de agregados da cozinha recalculava snapshots em intervalos de até dez segundos mesmo em abas ocultas. A alteração pausa esse trabalho em abas ocultas com som desabilitado ou mute permanente, sincronizando o horário imediatamente ao retornar. Quando os avisos sonoros estão ativos, a agenda anterior continua para preservar os alertas de prazo, inclusive durante silêncio temporário. Os cronômetros visuais existentes continuam separados. Os testes direcionados passaram: 18 frontend e 26 API; revisão de comportamento incluiu API anterior, rollback, invalidações e áudio em background.

## Configuração e dados

O mapa continua usando o token público `VITE_MAPBOX_PUBLIC_TOKEN`; `MAPBOX_TOKEN` fica no backend. A sincronização do watchdog usa o workflow e os segredos Cloudflare já configurados no GitHub Actions. Nesta etapa não há criação ou ampliação de credenciais de produção; o PostgreSQL local recebeu usuário/senha novos, exclusivos do cluster descartável. Diagnósticos gravam somente campos necessários, sem valores de tokens, dados de clientes ou corpos brutos de respostas privadas.

## Limite das ferramentas de medição

A skill `web-perf` descreve o Chrome DevTools MCP, indisponível nesta sessão. O roteiro específico de trace desse conector não será apresentado como executado. Serão usados o navegador disponível, os budgets e os testes de desempenho existentes no projeto; qualquer lacuna de LCP/INP/CLS real deve permanecer visível no relatório.
