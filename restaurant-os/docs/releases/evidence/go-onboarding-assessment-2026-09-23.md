# Continuação de GO e onboarding iFood — 23/09/2026

**Decisão preservada: `NO_GO`, `promotionEligible=false`, sem waiver.**
A base publicada e alvo de rollback é
`6d720b20a8366733af505ab9eff321d24b9018c9` (PR #318). Esta consolidação descreve
as provas produzidas na continuação `codex/go-ifood-onboarding-20260923`, antes
de sua publicação. Provas com `sourceWorkingTree` identificam a base e os hashes
ensaiados; não atribuem ao commit base alterações feitas depois dele.

GitHub Actions permanece pendente por decisão do titular. Os testes locais,
as leituras de produção e a homologação externa têm escopos distintos e não
substituem CI/segurança oficial ou o receipt de promoção.

## O que avançou com prova

| Frente                 | Resultado desta rodada                                                                                                                                                                                                                                                                                                              | Limite preservado                                                                                                                                                                                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Política de migrations | Os 20 findings restantes de 13 migrations têm compatibilidade comprovada com o fallback exato `6d720b20`. Export completo, 256 migrations, 11 valores de enum, dois `migrate deploy`, 36 testes de banco e 88 unitários passaram. Os 104 testes locais dos gates demonstram 20 bloqueios sem contexto e zero com contexto validado. | Fechamento condicionado a SHA/deployments observados, schema/histórico/lockfile iguais e recibo commitado com hash fixado. Não recupera preferências históricas nem torna backfills reversíveis. Preflight/verify ainda devem executar no candidato final commitado. |
| Recuperação            | Backup existente nativo 256 restaurado; 444 métricas financeiras preservadas antes e depois de iniciar API, três workers e Redis privado. Backlog local sobreviveu ao restart AOF. Captura de 15 filiais e replay após reinício deduplicaram sem novas capturas.                                                                    | Fonte exportada de `6d720b20` com dependências locais, não imagem Railway. Exclui volumes/roteamento/failover cloud, Kafka, segredos e Redis produtivos. Não demonstra RTO/RPO integral.                                                                             |
| Observabilidade        | Watchdog 8/8 saudável, identidade e after-grace comprovados para API/painel `6d720b20` e menu `3cfcb5cb`. O sintético registrou oito ciclos naturais `HEALTHY`, últimos às 08:45:59 e 09:00:33 UTC.                                                                                                                                 | Executável sintético permanece `7be9f5b`. Jornadas de pagamento na entrega não provam cobrança online. Discord `DELIVERED` é recibo técnico; reconhecimento humano continua aberto.                                                                                  |
| Recuperação financeira | Corrigida a reconciliação de disputa já conhecida cujo callback final se perdeu. Após reproduzir três falhas, passaram 28 testes PostgreSQL e 85 unitários, com replay sem nova compensação e avanço justo dos lotes.                                                                                                               | Provedores simulados. Correção ainda depende de publicação. Não descobre disputa cuja notificação inicial nunca chegou; não certifica 3DS, recusa, refund Pix, disputa PSP ou conciliação D+1.                                                                       |
| Recuperação de compra  | Três jornadas Chromium 390×844 passaram: Pix por tentativa, Pix após recarga e cartão após recarga. O mesmo comando/chave conservou um pedido e uma cobrança; token de cartão não foi persistido nem reenviado.                                                                                                                     | Backend/PSP controlados, sem compra real. Não prova Safari, aparelho físico, rádio ou teclado. A confirmação `beforeunload` foi tratada pelo harness, sem retirar a proteção do produto.                                                                             |
| Cadastro iFood         | Fluxo gerenciado permite informar nome/merchant usando credencial da plataforma apenas no backend `production`. Dois cadastros concorrentes sob quota um convergiram para um DRAFT e uma selagem; retry preservou PAUSED e nome anterior. Dez testes PostgreSQL e 23 de autoridade passaram.                                        | Credenciais sintéticas; zero chamada iFood, grant, comando ou sync. Cadastro não autentica propriedade do merchant pelo tenant, não autoriza operação e não prova publicação.                                                                                        |

Fontes: [convergência](migration-convergence-6d720b20-2026-09-23.md),
[recuperação e monitoramento](recovery-observability-2026-09-23.md),
[financeiro](financial-recovery-go-2026-09-23.md),
[checkout](menu-payment-recovery-2026-09-23.md) e
[concorrência do onboarding](ifood-managed-onboarding-pg-2026-09-23.json).

A [interface de integrações](integration-onboarding-ui-2026-09-23.md) também
passou em **38/38 testes de componentes/payload**, typecheck, lint e build
production; a API passou **73/73 testes unitários**, build, typecheck e lint.
A inspeção visual usou 1280×720 escuro e 768×1024 claro/escuro, com API fictícia:
catálogo, cadastro e revisão sem sobreposição observada, preservação dos campos
ao voltar e nenhuma credencial exposta. O atalho **Ver pedidos** do piloto
Orders exige `order.view` e não habilita catálogo/fiscal. O titular relatou
compra normal em iPhone 12/Safari; não relatou teste de perda da conexão ou uma
matriz física completa. O painel administrativo conserva sua política existente
para telas pequenas.

## Estado externo observado

O [roster autenticado às 08:57:47 UTC](railway-inventory-go-onboarding-2026-09-23.json)
confirma API e kafka-consumer `SUCCESS` em `6d720b20`, ambos disponíveis para
redeploy. O manifesto usa esses deployments atuais como alvos. O hash vinculado é
`sha256:8d49d590693f7d33e996e505c59caa6bb6699e8785b9541d6c7b39f4c10279b9`.
O inventário continua `AUTHENTICATED_PARTIAL` com nove findings: identidades
próprias de serviços auxiliares, ausência de rollback disponível do sintético,
proveniência anterior incompleta e volume retido sem proprietário. O inventário
de nomes das flags não comprova seus valores nem elimina a divergência
histórica do perfil beta de delivery/mapa/link do entregador.

O volume PostgreSQL estava em **4.735,21 de 5.000 MB (94,70%)**. Hobby foi
preservado. O checkpoint de captura da base publicada passou no ensaio isolado,
mas isso não recupera espaço ocupado nem prova redução sustentada de crescimento
em produção. Não houve purga, mudança de TTL, expansão ou remoção de índice.

A [leitura financeira de 08:25 UTC](payment-provider-readonly-2026-09-23T08-25-15-565Z.json)
reconfirmou quatro Pix reais existentes (R$ 6, R$ 51, R$ 12 e R$ 13), com
identidade, recebedor, moeda e valores correspondentes. A
[reconfirmação do refund às 08:30](refund-live-confirmation-2026-09-23T08-30-51-736Z.json)
mostrou o cartão de R$ 1,00 integralmente estornado no PSP, uma intenção
`SUCCEEDED/REFUNDED`, uma tentativa e uma compensação. Não foram criadas
transações nessa inspeção. A [fila observada](financial-queue-classification-2026-09-23.json)
mostra reconcile natural executado; nenhum refund estava devido naquele ciclo.
Isso não comprova um novo processamento de refund pelo job.

Permanecem **nove intenções produtivas e uma sandbox de refund em DEAD_LETTER**.
Charge local expirada/sem captura local não basta para presumir ausência de
captura no PSP. Qualquer redrive exige reconciliação individual prévia. A DLQ
geral contém **71.042 envelopes**; a amostra não financeira não equivale a censo
integral nem autoriza exclusão. Os detalhes e limites estão na
[prova financeira](financial-recovery-go-2026-09-23.md).

Na [última leitura externa iFood, às 03:58 UTC](ifood-activation-observation-2026-09-23.json),
o aplicativo estava **IN_REVIEW**, sem merchants autorizados, e a solicitação
33516836 estava em análise. O relatório de homologação 60/60 comprova o escopo
Orders/Events por polling, sem SHA ensaiado. Não demonstra aprovação final,
autorização da loja ou operação real do MaWall. Não foi feita uma nova leitura
do portal após esse horário nesta consolidação; não se infere mudança de status.

O onboarding gerenciado facilita o cadastro, mas mantém a sequência necessária:
credencial de plataforma configurada no backend, app liberado, merchant
autorizado, vínculo de tenant/filial verificado pelo operador e ativação auditada
da conexão. A lista de merchants acessível ao aplicativo não prova que um
tenant específico possui aquela loja. Nenhum grant automático deriva dessa
leitura. Uma conexão criada sem credencial continua exigindo a conclusão
operacional da configuração; repetir o cadastro preserva seu estado.

## Recuperação: medidas e lacunas

O [ensaio final 08:59:56–09:03:07 UTC](recovery-schema256-2026-09-23T08-59-56-380Z-summary.json)
passou com o backup concluído às 06:20:12 pelo produtor `4a38744e`, schema 256,
head `20260923150000_ifood_orders_production_grants`, fingerprint
`sha256:e9bf64aa9e59664a`. O manifesto não atesta quem disparou o backup; o
horário é compatível com o cron. O rótulo inicial de origem foi corrigido com
anotação de revisão, sem alterar os resultados medidos.

Tempos locais: **89,52 s** para restaurar, **189,03 s** da preparação ao fim do
smoke e **191,31 s** incluindo cleanup. A idade da cópia era **2,67 h**.
Esses números não são RTO/RPO de desastre produtivo. O Redis local recuperou
três envelopes após parada limpa; isso não testa perda de energia ou conteúdo
Redis produtivo. Os envelopes financeiros/relay terminaram como `disabled`;
somente a captura operacional exerceu trabalho real na cópia.

As três tentativas anteriores, às 08:42, 08:50 e 08:55, permanecem `FAILED`
para o conjunto, com seus subresultados preservados. O último PASS não apaga
erros do harness. Os três backups históricos de schema 251 têm restores
separados; os três IDs mais recentes incluem uma execução extraordinária e
schemas diferentes. Não há prova de três novos crons consecutivos no schema 256.

## O que ainda impede a promoção

1. Executar os gates oficiais no candidato final commitado e produzir o receipt
   assinado com todas as fontes obrigatórias. Actions/CodeQL/lanes de segurança
   continuam pendentes; nenhuma regra foi dispensada.
2. Publicar as correções desta continuação e observar sua identidade, schema,
   saúde e jornadas. A prova da base `6d720b20` não se transfere automaticamente
   ao próximo SHA. Resolver os findings do roster e o escopo divergente das flags.
3. Reconhecimento humano do alerta, recuperação cloud de imagem/roteamento/
   volumes e chaves, Kafka/Redis produtivos, failover e RTO/RPO integrais.
4. Cerimônia externa financeira restante, reconciliação por intenção dos refunds
   em DEAD_LETTER e tratamento auditado da DLQ; não redrive ou descarte em massa.
5. Dimensionamento PostgreSQL e licenciamento de armazenamento de geocoding,
   conforme os bloqueios já registrados. Não houve alteração de plano ou
   contratação nesta rodada.
6. Se iFood fizer parte do lançamento: liberação externa, autorização do
   merchant, configuração real e fluxo produtivo comprovado no escopo aprovado.
   O cadastro DRAFT e os testes locais não cumprem esses requisitos sozinhos.

Os registros canônicos são [Program Truth source](../../program/program-truth.source.json)
e suas projeções oficiais. Estados legados de capabilities não foram promovidos
automaticamente. Esta síntese é um índice de evidências e limites, não uma
decisão de lançamento.
