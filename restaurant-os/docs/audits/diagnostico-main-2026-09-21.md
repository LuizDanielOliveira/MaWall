> Registro do diagnóstico inicial da main, anterior às correções deste candidato. Resultados e pendências desta etapa são históricos. Veja a [conclusão técnica](execucao-2026-09-21.md) para o fechamento e as reexecuções.

# MaWall — revisão independente da main, da auditoria e do roteiro

Data: 21/09/2026. Candidato: `e86a777b92f8f4787f6055214abec9bc78145957`.

## Parecer

Houve avanço substancial na semana. As sondas atuais mostram os serviços centrais saudáveis e as versões publicadas coerentes com as entradas de build de cada serviço. **Porém, o monitor sintético está falhando com HTTP 409 ao enviar pedidos.** Portanto não considero o sistema inteiro saudável: é preciso separar disponibilidade da frota e êxito da jornada monitorada.

A auditoria de 20/09 é útil e reproduzi vários achados. Ela mistura, porém, defeitos de produto, falhas dos mecanismos de validação, ausência de evidência e decisões comerciais. Há também uma afirmação factual incorreta importante: o commit do Program Truth existe no GitHub, mas não é ancestral da main. O roteiro corrige várias dessas confusões e é uma boa base de trabalho, desde que dividido em entregas verificáveis.

Minha prioridade seria investigar a falha atual do monitor sintético, fechar as falhas do gate e do checkout, atualizar a documentação de release e provar as mudanças financeiras/operacionais mais recentes antes de ampliar funcionalidades ou atualizar grandes versões de bibliotecas.

## 1. Baseline e preservação

- Main consultada após fetch: `e86a777b92f8f4787f6055214abec9bc78145957`, de 19/09. É o mesmo SHA da auditoria anexada.
- Desde a referência anterior `a5355b24700a5765ad903b5fbbddc285bd89fac2`: 45 commits; 310 arquivos alterados. Desde `a27edc0f`, referência do último CI verde citada na auditoria: 25 commits.
- Checkout original: `C:/Users/Luiz/Documents/GitHub/MaWall`, branch `codex/comprovacao-operacional-20260915`, HEAD `a24c024d53cc7401176627ea50ab5a4ea47ff97f`.
- Esse checkout tinha 2.296 arquivos rastreados removidos localmente e um arquivo de teste modificado. Nenhum foi restaurado, descartado ou incorporado nesta revisão.
- Worktree anunciada e usada: `C:/Users/Luiz/.codex/worktrees/auditoria-main-20260921/MaWall`, HEAD destacado no SHA exato da main.
- Node `22.23.2`, pnpm `11.26.0`; instalação com lockfile congelado. Os processos principais de validação receberam ambiente reduzido, sem variáveis de produção. Não foi copiado `.env` para a worktree.
- Nenhuma alteração de código da aplicação, commit, merge, deploy, cobrança real ou mudança de configuração produtiva foi realizada nesta revisão.

Os documentos anexados foram tratados como material a verificar, não como autorização independente para executar todos os seus comandos.

## 2. O que avançou

| Frente                   | Mudanças incorporadas na main durante o intervalo                                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Dinheiro e balcão        | Proteção contra cobrança duplicada; cobrança apenas do restante; correções de carteira/projeção do entregador e uso de `settledAt` nas decisões financeiras.                                           |
| Entregas                 | Portal do motoboy por link, confirmação de entrega, código na porta e permissão de liberação excepcional; roteiros encadeados e geometria própria de retorno; preservação de rota já iniciada.         |
| Mapa e endereço          | Geocodificação limitada à cidade; preservação de dados do endereço; continuidade quando o Mapbox não encontra o endereço; foco, filtros, doca, idade da posição e apresentação do ETA.                 |
| Cozinha, pedidos e mesas | Correção do incidente de 403 na cozinha; melhor apresentação dos estados e das contas; ajustes de navegação, scroll e organização.                                                                     |
| Desempenho e interface   | Alterações para evitar reconstrução de camadas e atualizações desnecessárias do mapa; ajustes do salão 3D, CSS, login e animações. A existência dessas alterações não substitui medição de desempenho. |
| Integrações e operação   | Evidência atualizada da homologação iFood; contratos de capability antes da publicação; documentação do problema de execução do Actions.                                                               |

As cinco migrações novas desde a referência anterior tratam do portal do entregador, foto, código de entrega, RBAC da dispensa e geometria de retorno. Não são cinco migrações de pagamento. Mudanças no significado e no uso de `settledAt` também exigem verificar dados anteriores, mesmo quando não acrescentam uma migração.

## 3. Evidência atual de produção — somente leitura

Capturada aproximadamente entre 14h23 e 14h39 de 21/09, horário de Brasília.

| Superfície                     | Resultado                                                                                                                                                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| API liveness/readiness         | HTTP 200; banco conectado; produtor de jobs disponível; canal de alerta configurado.                                                                                                                                     |
| Frota autenticada              | HTTP 200, `ok: true`, `problems: []`; API, worker crítico, outbound, analytics e consumidor Kafka presentes. Heartbeats entre aproximadamente 6 e 15 segundos no instante observado.                                     |
| Versão da frota                | Todos em `304a1a909e7eee708142ae7b2b38c06e764ea212`, mesma migração `20260919170000_a_volta_tem_tracado_proprio`, mesmo fingerprint de schema e `tenantGuardMode: enforce`.                                              |
| Painel                         | Publicado em `e86a777b92f8f4787f6055214abec9bc78145957`.                                                                                                                                                                 |
| Vitrine                        | Publicada em `5f5d18c34c33d2997dd202087b6f375d2b6e661e`.                                                                                                                                                                 |
| Correspondência das versões    | O cálculo do roster a partir dos `watchPatterns` da main produz exatamente essas três versões. A diferença de SHA entre API, painel e vitrine não é, por si, divergência de release.                                     |
| Backup R2                      | Manifesto diário de 21/09, concluído às 06:16:32 UTC, validado; objetos conferidos por HEAD; aproximadamente 199,9 MB criptografados; migração atual presente. PostgreSQL e pg_dump 18.6 no manifesto.                   |
| Cron jobs                      | Na leitura limitada das últimas 24h: backup com conclusão `COMMITTED`; 24 registros `watchdog_healthy` do vigia de backup; último registro encontrado do monitor sintético é falha `SYNTHETIC_HTTP_409` às 17:32:43 UTC. |
| Falha sintética correlacionada | Logs HTTP da API mostram o User-Agent exato `mawall-synthetic-monitor/1` recebendo 409 no POST de pedidos às 17:18 e 17:32 UTC, duas tentativas por ocorrência. Não foram disparados novos pedidos por esta revisão.     |
| Upload de mídia                | As seis variáveis `MEDIA_*` esperadas continuam presentes na API. Presença de configuração não prova que o upload de produto está publicado.                                                                             |

A leitura de `/health/fleet` sem credencial retornou 404, conforme a proteção intencional do controller. Com a credencial operacional existente, mantida apenas em memória, retornou 200. Isso não foi classificado como rota quebrada.

O backup usa uma versão de processo mais antiga, `4a38744e…`, mas declara a migração atual. Não confundir o SHA do processo de backup com o schema contido no arquivo.

**Limites:** a sonda não é uma jornada de venda; não foi restaurado o backup; não foi baixado o dump; não foi comprovada a entrega atual de uma notificação ao Discord; não foi aferido o roster instalado no Worker externo. Nenhuma afirmação de saúde contínua pode ser obtida de uma única captura.

## 4. Reexecução independente local

Logs e JSONs: `C:/Users/Luiz/Documents/GitHub/MaWall/.tmp/auditoria-main-20260921/`.

| Verificação                                     | Resultado desta revisão                                                                                                                                                                                                |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prisma e builds                                 | Geração Prisma, pacotes compartilhados, API, painel, vitrine e portal do entregador concluídos.                                                                                                                        |
| API unitária                                    | **7.485 testes / 588 suítes aprovados**.                                                                                                                                                                               |
| Integração PostgreSQL 16.15                     | As 252 migrações foram aplicadas em banco novo. **750 casos: 746 passaram e 4 falharam**, em 3 de 96 suítes, com PostgreSQL no fuso padrão local `America/Sao_Paulo`. Diagnóstico UTC separado abaixo.                 |
| Reprodução das integrações em UTC               | As três suítes que falharam foram reexecutadas em banco novo: **8 casos aprovados**, incluindo os quatro antes falhos. Não foi repetida toda a suíte de 750 em UTC.                                                    |
| Suíte e2e da API                                | **13 testes / 3 suítes aprovados**, em outro banco descartável. Não é a matriz de navegador.                                                                                                                           |
| Painel, após build                              | 2.772 casos: **2.759 passaram, 13 falharam**, nenhum skip.                                                                                                                                                             |
| Vitrine, após build                             | 743 casos: **742 passaram, 1 falhou**, nenhum skip.                                                                                                                                                                    |
| Diagnóstico das 14 falhas de front              | Os 8 arquivos afetados passaram em uma reprodução controlada normalizando CRLF para LF na leitura: **188 casos aprovados**. Isso diagnostica portabilidade dos contratos de texto; não torna verde o comando original. |
| Antes do build                                  | Confirmado 1 skip no painel e 3 na vitrine. Os builds fazem esses quatro casos executarem depois.                                                                                                                      |
| Recuperação, contratos locais                   | **652 passaram**, nenhum skip. Não é restauração de banco produtivo.                                                                                                                                                   |
| Backup / monitor sintético / watchdog unitários | **126 / 16 / 161 aprovados**, respectivamente. O runtime Cloudflare do watchdog não foi reexecutado.                                                                                                                   |
| Isolamento e contratos                          | Passaram os scanners de tenant, scoping, registro de integrações, deploy, operação, acessibilidade estática, design, tokens, i18n, console da plataforma e isolamento da vitrine.                                      |
| Segredos no front                               | Scanner aprovado sobre os bundles recém-gerados.                                                                                                                                                                       |
| Dependências                                    | `pnpm audit --audit-level moderate --json`: zero vulnerabilidades retornadas no momento da consulta. Não significa ausência de todo risco ou que todas as dependências estão na última versão.                         |
| Ajuda                                           | Inventários e 13 contratos de UI aprovados; 30 páginas, nenhuma revisada por domínio; cobertura estrutural de rotas/superfícies/ações em 100%.                                                                         |
| Bundle                                          | **Reprovado: `pt-BR` 70,28 KiB gzip, teto 70,00 KiB**. Os demais resultados estão no log.                                                                                                                              |
| Program Truth                                   | **Reprovado**: âncora não ancestral da main, demonstrada após buscar o commit existente no GitHub.                                                                                                                     |
| Evidência de pagamento real                     | Arquivo padrão `payments-live.json` ausente. A invocação sem parâmetros também recusa SHA/filial/perfil/manifesto ausentes; esse comando não foi uma tentativa de certificar um pagamento.                             |

Não somar as execuções antes/depois do build e a reprodução LF como se fossem cobertura adicional. Não usei o total de testes como prova de que cada um dos 48 módulos foi exercitado operacionalmente.

## 5. Achados próprios que mudam o plano

### A-01 — checkout e servidor discordam quando o teto de troco é zero

Reproduzido executando as funções reais da main, sem banco ou rede: pedido de R$ 45,00, cliente informa R$ 50,00, limite de troco zero. `validateChange` aceita; `resolvePaymentIntent` recusa com HTTP 400. Os controles com limite de R$ 5,00 e R$ 100,00 foram aceitos pelos dois lados.

Causa localizada: `apps/menu/src/state/checkout-rules.ts:60` e `apps/menu/src/App.tsx:1610` só aplicam o limite quando ele é maior que zero; `services/api/src/public-store/payment-intent.ts:245` aplica também o zero.

Correção recomendada: adotar a mesma semântica nas duas guardas de front e no formulário; acrescentar limites zero, exato e excedido aos testes. O servidor já impede o pedido irregular; o defeito aqui é o cliente permitir avançar e só descobrir a recusa no envio.

### A-02 — política de troco na retirada ainda merece fechamento

O pedido público usa `publicOrderMaxChangeCents`, sem carregar `allowOverpayment`; o pagamento canônico da conta recusa valor maior que o restante quando `allowOverpayment` está desligado (`bills.service.ts:1886`). Não existe `pickupMaxChangeCents` na main.

O experimento operacional anterior demonstrou esse desencontro. Nesta revisão confirmei a permanência dos caminhos no código, mas **não repeti essa jornada HTTP completa**. Recomendo fechar a política de retirada e entrega explicitamente, com prova de criação, aceite, recebimento e replay no banco. Não habilitar troco para todas as filiais como solução indireta.

### A-03 — o gate local não é portátil no checkout Windows padrão

Os 14 casos falhos com CRLF ficaram verdes na reprodução LF. Atributos Git atuais fixam LF em alguns arquivos, mas não em todas as fontes lidas literalmente. Isso pode fazer o mesmo SHA passar no Linux e falhar no Windows, onde você trabalha.

Correção recomendada: normalizar quebras de linha nos leitores dos contratos ou declarar os atributos apropriados de maneira consistente; manter uma prova de equivalência LF/CRLF. Não simplesmente aceitar as falhas como baseline.

### A-04 — o PR de upload precisa de integração real antes de ser considerado terminado

PR [#256](https://github.com/LuizDanielOliveira/MaWall/pull/256) aberto, HEAD `a24c024d…`, conflitando com a main. No run [34917567696](https://github.com/LuizDanielOliveira/MaWall/actions/runs/34917567696), o job estático terminou com **2 testes falhos e 7.321 aprovados**:

- `route-authority-inventory.spec.ts`: faltavam as duas rotas de upload de produto no inventário de autoridade.
- `http-idempotency-route-inventory.spec.ts`: contagem/hash não incorporavam as duas mutações novas.

As rotas declaravam `product.manage`; portanto essa falha do inventário não demonstra, sozinha, endpoint desprotegido. Exige revisar permissão e idempotência, atualizar o inventário correspondente e testar de novo.

A main atual ainda não contém `/v1/media/product-uploads`. A infraestrutura e a configuração de R2 não tornam os botões de upload disponíveis automaticamente. Próximo passo: integrar apenas o trabalho ainda necessário sobre a main atual, resolver conflitos por semântica, completar os inventários, validar foto/vídeo e só então publicar. Não fazer merge forçado nem reaplicar todo o PR às cegas.

### A-05 — monitor sintético falha atualmente na criação/repetição de pedido

Achado operacional novo em relação aos anexos: log de falha às 17:32:43 UTC e requisições correspondentes do robô às 17:32:42 UTC, além de ocorrência às 17:18. A frota saudável não detecta esse problema de jornada. Prioridade alta, antes de declarar saúde geral.

O adapter transforma qualquer resposta HTTP não bem-sucedida em `SYNTHETIC_HTTP_<status>` e descarta o motivo de negócio da resposta. O CLI imprime apenas o código; a etapa detalhada é enviada no heartbeat. Os registros consultados não distinguem uma incompatibilidade do estado persistido do robô, uma configuração da loja sintética ou uma recusa real do checkout. **Não atribuo causa sem essa prova.**

Próxima ação: consultar a etapa do heartbeat e o estado da execução sintética, obter o código seguro da recusa e reproduzir o cenário isoladamente. Não apagar `pending.json`, trocar chave de idempotência ou afrouxar a segurança da loja para fazer a sonda ficar verde. Acrescentar diagnóstico com etapa e código de negócio em allowlist, sem telefone, payload, tracking token ou segredo.

### A-06 — integração depende do fuso do PostgreSQL

Na primeira execução, o cluster descartável foi criado com `timezone = 'America/Sao_Paulo'`. Falharam dois casos de `channel-bill-subtotal-backfill`, um de `outbox-quarantine` e um de `webhook-delivery.fairness`. O primeiro compara um horário retornado exatamente três horas abaixo do esperado; os outros exercitam expiração/disponibilidade.

Na reprodução focada das três suítes, com o mesmo código e o mesmo PostgreSQL e alterando o fuso do servidor para UTC, **os 8 casos passaram**, inclusive os quatro antes reprovados. O resultado está em `database-utc-results.json` e não substitui silenciosamente o resultado inicial. Recomendo declarar e verificar o requisito UTC no ambiente de teste/implantação e revisar as comparações entre datas do JavaScript e colunas SQL sem fuso. Não extrapolar essas falhas locais para um incidente produtivo sem conhecer o fuso do banco de produção. Ambos os clusters criados para a revisão foram parados, e os bancos das suítes foram descartados pelo runner.

## 6. Revisão dos achados G-01 a G-16

| Item                       | Parecer independente                                                                                                                                                                                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G-01 — CI/bundle           | Bundle reproduzido. Workflows e permissão de Actions aparecem `active/enabled`, mas há runs atuais com `startup_failure`. Melhor descrição: execução indisponível, não ausência de configuração. Não reativei, disparei nem contornei checks.                              |
| G-02 — Program Truth/vigia | Âncora inválida confirmada; **“commit inexistente” refutado**. GitHub retorna o commit e o fetch o recupera; `merge-base --is-ancestor` retorna 1. O gate passa a dizer que pertence a outra linha de trabalho. O estado instalado do vigia não foi validado nesta rodada. |
| G-03 — pagamento live      | Falta de evidence pack confirmada; não classificar automaticamente como bug do processamento financeiro. Pagamento real, estorno e reconciliação continuam exigindo evidência própria.                                                                                     |
| G-04 — iFood               | Registro versionado confirma REJECTED 50/60, cancelamento 0/10. O estado atual do ticket/portal não foi consultado. “Não há correção de código” continua sendo hipótese, não conclusão independente.                                                                       |
| G-05 — mapa                | A lacuna de teste montado de `RoutesDeliveries` continua relevante. Não encontrei montagem direta no conjunto inspecionado. Há testes de funções e contratos de estrutura; isso não equivale a ausência total de testes de delivery.                                       |
| G-06 — texto/performance   | O arquivo chamado performance verifica padrões de código, não mede render, FPS ou INP. A fração 232/311 é de **arquivos**, não de casos executados ou de cobertura de negócio. Não recalculei essa classificação arquivo a arquivo.                                        |
| G-07 — skips               | Confirmado por execução antes/depois do build e pela ordem do gate. A guarda existente de “bundle fresco” protege o scanner de segredos, não todos os testes que dependem de dist. Exigir artefato fresco e ausência de skip no perfil obrigatório.                        |
| G-08 — gates órfãos        | `platform-console` existe no agregador, mas não no `--only` do CI inspecionado; isolamento público é alcançado pelo `release-verify`, não pelo gate local. Ambos passaram quando chamados diretamente aqui.                                                                |
| G-09 — lint                | Ratchet permite dívida conhecida; passar não significa zero warnings. Os totais publicados de 919 e a soma de 917 precisam ser reconciliados. Não reexecutei todo o lint nesta rodada.                                                                                     |
| G-10 — e2e                 | Nome da suíte não comprova jornada de navegador. Manter a distinção entre HTTP/serviços, UI e integração externa.                                                                                                                                                          |
| G-11 — decisão de provedor | Documento histórico precisa de adendo do trilho atual. Não apagar a decisão antiga nem inferir inexistência de relatórios no Mercado Pago a partir de uma limitação do provedor anterior.                                                                                  |
| G-12 — arquivos grandes    | Dívida real de manutenção, mas contar linhas não mede latência. Caracterizar comportamentos antes de dividir o mapa.                                                                                                                                                       |
| G-13 — i18n                | Reproduzidos 1.411 caracteres acentuados hardcoded em 48 TSX, 17 nós e 20 props; gate sem regressão. É dívida de localização, não prova de falha de venda.                                                                                                                 |
| G-14 — tenant queries      | Reproduzidos 2.124 usos analisados, 351 sem tenantId explícito em 70 arquivos, sem novas violações segundo baseline. Não são 351 vazamentos comprovados. Revisar exceções por autoridade e relação de dados.                                                               |
| G-15 — Node                | Esta revisão usa exatamente 22.23.2. O resultado no Node 22.22.2 da auditoria original não substitui esse controle.                                                                                                                                                        |
| G-16 — dependências        | Audit atual sem advisories. Contagem anterior de PRs Dependabot é temporal. Priorizar correções de segurança e compatibilidade, com gates; atualizar todos os majors não é um objetivo operacional por si.                                                                 |

O total de 11.968 testes do documento não é reconciliado apenas pelos quatro números principais, cuja soma é 11.750. Exigir um inventário sem dupla contagem antes de repetir o total como métrica certificada.

O problema do Program Truth mostra por que “clone não raso” não significa “contém todos os commits já criados no GitHub”. Um commit de PR fora da ancestralidade da main pode existir remotamente e estar ausente do fetch da main.

## 7. Funcionalidades F-01 a F-14 e prontidão comercial

| Itens                                  | Tratamento recomendado                                                                                                                                                                                                                                                      |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-01/F-02 — assinatura e auto-cadastro | Adapter manual/sandbox e bloqueio de self-service são limites do modelo automatizado. Não impedem, por definição, um piloto ou venda assistida com contrato, onboarding e cobrança tratados pelo operador. Definir o escopo comercial antes de tornar ambas as frentes P0.  |
| F-03/F-08 — pagamento e D+1            | Fechar evidência real do provedor atual e conciliação; sandbox e contrato local não certificam liquidação. A documentação oficial do MP oferece relatórios financeiros e informa que relatórios de contas de teste podem vir sem dados. Confirmar acesso da conta concreta. |
| F-04 — iFood                           | Preservar limite de disponibilidade até resultado de homologação compatível com o escopo vendido; investigar callback/polling, identidade do app e cenário de cancelamento.                                                                                                 |
| F-05 — terminal                        | Prova física de venda, interrupção, retomada, cancelamento e liquidação continua necessária; fixture não substitui aparelho.                                                                                                                                                |
| F-06 — ajuda                           | Existem 30 páginas; falta revisão de domínio. “0% revisado” não significa “nenhum conteúdo”. Priorizar dinheiro, cancelamento, cozinha e recuperação.                                                                                                                       |
| F-07 — impersonação                    | Manter bloqueio até certificação de escopo/auditoria. Não é requisito automático para atender o primeiro restaurante.                                                                                                                                                       |
| F-09 — IA                              | `AI_MODE` observado em produção é `read-only`; default desligado no código não descreve por si o estado produtivo. Isso também não comprova provedor remoto ativo ou execução autônoma.                                                                                     |
| F-10 — WhatsApp                        | Link manual existente e integração oficial Meta são produtos diferentes. Não anunciar automação oficial sem integração.                                                                                                                                                     |
| F-11 — fiscal                          | Definir provider, jurisdição e regime com responsável antes de incluir no compromisso comercial. Não fabricar implementação a partir de requisito indefinido.                                                                                                               |
| F-12/F-13/F-14 — mapa e navegador      | Testes montados, medição e matriz visual continuam necessários. Docker não é requisito conceitual para usar um navegador; Actions não é o único lugar possível para executar a matriz localmente.                                                                           |

Fontes oficiais consultadas em 21/09: [API de Relatórios do Mercado Pago](https://www.mercadopago.com.br/developers/pt/reference/reports/overview) e [Dinheiro em conta e limitações de contas de teste](https://www.mercadopago.com.br/developers/pt/docs/checkout-api-payments/additional-content/reports/account-money/introduction?scope=prod). A documentação prova a existência do recurso, não a habilitação da conta MaWall.

Não endosso um “GO comercial geral” com essas pendências. Tampouco trataria falta de autosserviço como impedimento absoluto a um piloto assistido. A decisão depende do que será vendido, a quem e com quais integrações prometidas.

## 8. Avaliação do roteiro e ordem que recomendo

O roteiro é mais preciso que a auditoria em pontos importantes: não depende de reativar Actions; separa banco novo de upgrade; exige evidência verdadeira; mantém hipóteses iFood abertas; evita refatoração grande antes de caracterização e distingue comercialização assistida de autosserviço.

Eu ajustaria cinco pontos:

1. Acrescentar a falha atual do monitor sintético, CRLF/Windows, fuso do PostgreSQL e os dois casos de troco ao escopo inicial.
2. Corrigir a causa do Program Truth: âncora fora da main, com verificação pós-squash. Escolher um ancestral estável e regenerar sem promover estados de evidência.
3. Converter “corrigir integralmente tudo” em lotes pequenos, com saída mensurável. Não remover um bloqueio deliberado só para completar a lista.
4. Separar resultado de código, prova operacional e decisão de negócio na matriz. Ausência de comprovante não é um teste de produto falho.
5. Não fixar transação de R$ 0,01, prazo universal de liquidação ou aprovação externa antes de verificar os limites e a conta. Esta revisão não efetuou transação financeira.

| Ordem     | Entrega                                         | Critério de conclusão                                                                                                                                                                                                                                                                          | Relação com o plano da auditoria               |
| --------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 0         | Diagnóstico sintético já registrado             | Preservar a evidência dos 409 do próprio robô. Por solicitação do usuário após a auditoria, a correção e a comprovação no Railway ficam na etapa final 8.                                                                                                                                      | Achado novo A-05                               |
| 1         | Gate local confiável                            | Build antes dos contratos dependentes; artefatos do SHA correto; falta/staleness/skip bloqueiam o perfil obrigatório; normalização LF/CRLF; gates de plataforma e isolamento público alcançáveis.                                                                                              | I-01, I-05, I-06                               |
| 2         | Correções pequenas comprovadas                  | Troco zero consistente; política de retirada fechada; Program Truth ancestral e regenerado; bundle abaixo do teto sem elevar o limite.                                                                                                                                                         | I-02, I-03 + A-01/A-02                         |
| 3         | Dinheiro, atualização de dados e recuperação    | Provar base nova **e** upgrade com dados anteriores; concorrência, replay, estorno, carteira, `settledAt`, código de porta e rollback compatível; restore isolado com comparação funcional e financeira.                                                                                       | I-07 e seções 9/10 do roteiro                  |
| 4         | Terminar upload de produto                      | PR #256 integrado à main atual, inventários corretos, foto/vídeo/galeria com limites, cancelamento, CORS, leitura parcial de vídeo, confirmação e isolamento; prova autenticada da UI antes da publicação.                                                                                     | Pendência anterior e módulo 8                  |
| 5         | Mapa e fluxos reais                             | Montar tela; filtro/seleção/rota/ETA/retorno/código; cobrir estados de erro. Medir 20/100/300 entregas e executar matriz visual/teclado/móvel. Manter a identidade visual.                                                                                                                     | I-08, I-09, I-10, I-17                         |
| 6         | Provas externas pendentes                       | Pagamento/estorno/conciliação MP, homologação iFood, alerta recebido e hardware quando fizer parte do escopo. Registrar evidências com identidade e data.                                                                                                                                      | I-04, I-14, F-05                               |
| 7         | Escopo comercial e manutenção                   | Definir piloto assistido versus assinatura/self-service; revisar ajuda; decidir fiscal/Meta/IA; reduzir lint/i18n/exceções tenant por risco, e atualizar dependências em lotes compatíveis.                                                                                                    | I-11–I-13, I-15–I-16, I-18–I-21                |
| 8 — final | Resolver a falha do Railway / synthetic-monitor | Identificar a causa do HTTP 409, corrigir código/configuração/estado conforme a evidência, validar a correção e comprovar duas execuções agendadas consecutivas saudáveis. Conferir também a relação entre publicação, versões e Actions. Um redeploy bem-sucedido isolado não encerra o item. | Solicitação posterior do usuário e achado A-05 |

I-19 (renomear e2e) melhora a clareza, mas não deve vir antes de fechar o comportamento. I-21 não precisa aguardar indefinidamente o Actions: atualizações podem ser preparadas e validadas localmente, com a publicação sujeita à política de release vigente.

## 9. O que esta revisão não certifica

Não executei os 356 casos Chromium/Firefox nem a jornada completa autenticada de operador nesta rodada. Não medi FPS/INP do mapa, não realizei upgrade de banco povoado, não restaurei backup produtivo, não executei o ciclo externo de pagamento/D+1, não fiz homologação iFood, teste físico de impressora ou de terminal. Não reexecutei promtool/amtool, processo Kafka ou toda a suíte de workers/Redis.

As tabelas de 48 módulos da auditoria continuam úteis como inventário; seus selos “concluído e verificado” devem declarar **qual camada foi verificada**. Suíte unitária abrangente, sonda saudável e função habilitada não equivalem a funcionamento ponta a ponta certificado de todos os módulos.

O checkout de auditoria permanece disponível para reproduzir os resultados. O relatório e os logs registram também as falhas, em vez de apresentar só a última execução favorável.

Nota de reprodução: o primeiro launcher local de PostgreSQL ficou aguardando pipes herdados no Windows, embora o servidor estivesse pronto; foi encerrado e o cluster próprio parado antes da execução válida na porta 55462. Uma primeira invocação do diagnóstico UTC também foi recusada pela ausência de `npm_execpath`; foi corrigida para usar o comando pnpm exigido pelo runner. São ocorrências do harness desta revisão, não falhas atribuídas ao produto. Seus registros foram preservados.

## 10. Etapa final adicionada — Railway e monitor sintético

Solicitação posterior do usuário: incluir ao fim do trabalho a resolução do serviço `synthetic-monitor` que alterna entre `Redeployment successful` e `Deployment crashed` no Railway.

O print mostra `synthetic_monitor_failed` com `SYNTHETIC_HTTP_409`. Os logs da auditoria já correlacionam a falha a POSTs de pedidos feitos pelo próprio monitor. O container inicia; a jornada recebe uma recusa da API e o processo termina com erro. Portanto o sintoma observado ocorre durante a execução. Ainda não há prova de que o Actions seja a causa; ele pode influenciar indiretamente quais versões foram publicadas, hipótese que será conferida separadamente.

Trabalho previsto para a etapa final:

1. Identificar o código de negócio e a etapa da resposta 409, correlacionando heartbeat, requisição e estado persistido do monitor.
2. Comparar a versão executada do monitor, o contrato atual da API, as configurações da loja sintética e a política de publicação Railway/GitHub.
3. Reproduzir a causa em ambiente isolado e aplicar a correção correspondente. Preservar a recuperação idempotente; não apagar `pending.json` ou trocar a chave do pedido apenas para ocultar a falha.
4. Publicar a correção validada no serviço afetado, quando necessária, e conferir os registros da execução.
5. Encerrar somente após duas execuções agendadas consecutivas saudáveis, com criação/replay, acompanhamento e cancelamento confirmados, estado pendente resolvido e heartbeat saudável aceito. Verificar o último resultado do cron, não apenas o status de construção/deploy.

**Estado desta adição:** incluída no plano; a falha ainda não foi corrigida por esta atualização do documento. Não houve redeploy nem alteração produtiva neste passo.
