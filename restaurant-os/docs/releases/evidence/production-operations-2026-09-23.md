# Continuação operacional — 23/09/2026 UTC

Base de trabalho: `0fa0374535d722a55a64adacea55c806313c67b4`, checkout
`auditoria-main-20260921/MaWall`, branch `codex/operacao-producao-20260923`.
Este documento separa comprovação produtiva, ensaio local e dependência externa.
GitHub Actions permanece indisponível por decisão do titular. Não há promoção,
waiver implícito, receipt de GO nem alteração de `promotionEligible:false`.

## 1. Capacidade PostgreSQL: expansão recusada pelo titular

A [leitura autenticada](postgres-capacity-readonly-2026-09-23T02-25-27-552Z.json)
confirmou volume de 5.000 MB, uso de 4,72363008 GB (94,47%), PostgreSQL 18.6,
primário, sem restart desde 20/08. `OperationalMetricSnapshot` ocupa
4.013.588.480 bytes, dos quais 3.016.179.712 são índices; WAL ocupa 80 MiB.
Não havia arquivos temporários ou slot de replicação retendo WAL.

Na UI autenticada da Railway, o plano Hobby informa limite de 5 GB e a tela do
volume não oferece expansão. A proposta 5→10 GB exigiria Pro, com mínimo mensal
de US$20 e US$20 de uso incluído. O titular escolheu **manter Hobby por enquanto**.
Nenhuma alteração de plano, volume, TTL, índice, dados ou configuração foi feita.
O risco de capacidade continua aberto. Uma tendência de 24 h não é uma previsão
garantida de esgotamento; não se promete data-limite a partir dela.

A [análise de crescimento](postgres-storage-growth-design-2026-09-23.md)
encontrou 86.400 amostras/dia e 3.585 comparações consecutivas idênticas na última
hora. Reduzir registros repetidos exige marcador durável por filial e teste de
retry parcial; a proposta não foi aplicada sem esse contrato. Não houve limpeza
destrutiva para simular capacidade disponível.

## 2. iFood: homologação reconhecida, operação ainda não liberada

A consulta autenticada ao portal confirmou o aplicativo público
`a448a87e-77de-42b8-8be3-4fd2baad0579`, “MaWall PDV — Homologação”, com status
**Em revisão** e sem merchant autorizado. O relatório fornecido pelo titular
comprova 60/60 em Order/Events via polling, em 22/09; não prova outros módulos,
credencial instalada, SHA ensaiado ou autorização de um restaurante real.

Foi encontrada uma pendência no cadastro empresarial (Perfil → Organização,
passo 1/2). O titular completou os dados diretamente no portal. A página inicial
passou a mostrar **“O seu perfil é Profissional”**, com acesso a homologação e
APIs de produção. Nenhum CPF, telefone, segredo ou credencial foi copiado para
este documento ou para o código.

O diagnóstico do MaWall agora é consultável com autenticação e `settings.view`,
mesmo quando a escrita está bloqueada. Ele distingue ensaio, revisão do app,
autorização da loja e runtime; associa a evidência somente ao clientId declarado
e informa que a identidade da credencial não foi autenticada por esse registro.
Nenhuma flag de escrita foi aberta. Validação: 99 testes API, 48 web, TypeScript
API/web e lint. A aprovação final do parceiro e o merchant piloto seguem sendo
dependências externas, não condições que uma alteração de interface satisfaz.

## 3. Dinheiro real: cartão, Pix existentes e estorno confirmado

A [consulta ao Mercado Pago](payment-provider-readonly-2026-09-23T02-33-06-109Z.json)
verificou cinco pagamentos existentes da filial Design: cartão R$1 e Pix
R$6, R$51, R$12 e R$13. Todos estavam aprovados/acreditados, `live_mode=true`,
identidade/referência/recebedor/BRL/valor correspondentes e `SETTLED` no MaWall.
São pagamentos existentes, não novas compras realizadas por esta inspeção.

O titular confirmou pela UI normal da conta Design o estorno integral do cartão
de R$1. A [verificação posterior](refund-live-confirmation-2026-09-23T02-56-39-717Z.json)
comprovou:

- Mercado Pago HTTP 200, `live_mode=true`, `status=refunded`, R$1 devolvido;
- `RefundIntent=SUCCEEDED`, `outcome=REFUNDED`, uma tentativa, sem erro;
- solicitação às 02:54:39.693 e confirmação às 02:54:47.439 UTC (~7,75 s);
- exatamente um lançamento compensatório de 100 centavos na conta;
- cobrança/captura original preservada; o resultado de devolução está no intent
  e no lançamento compensatório, não inferido do status da captura original.

A consulta de confirmação usou somente GET ao PSP e transação READ ONLY no
banco. Não repetiu o POST de estorno. A prova passou pela UI/API/worker produtivos
da versão M (`d003aede`), antes da publicação das correções desta rodada.
Não certifica 3DS challenge/frictionless, chargeback, replay financeiro produtivo
ou recebimento final do crédito na fatura do emissor.

O titular também confirmou nesta tarefa que o dinheiro saiu de sua conta real.
Esse relato complementa a confirmação do PSP e não é apresentado como leitura
da fatura do cartão do comprador.

### Resultado do estorno na tela da conta

O GET da conta passa a projetar somente status, outcome, data e valor confirmado
do journal. A interface usa esse estado persistido para mostrar confirmação,
inclusive após reload; `NOT_CAPTURED` e `DEAD_LETTER` recebem mensagens distintas.
Não há nova chamada de estorno ao receber a atualização. A captura `SETTLED`
permanece preservada. Validação: 75/75 testes web, 48/48 API, TypeScript API/web,
lint web e do serviço API aprovados. O spec da API conserva os mesmos sete erros
de lint anteriores ao diff, conferidos contra HEAD; zero novo finding.

A [conferência da UI produtiva em cea8e2c8](refund-ui-production-cea8e2c8-2026-09-23.json)
mostrou o estorno confirmado e nenhum botão para repeti-lo. A primeira recarga
carregou o shell PWA anterior; a segunda, após instalação natural da atualização,
carregou o bundle novo. A sessão e o armazenamento foram preservados, sem novo
pedido financeiro.

### Intenções sem captura que caíam na fila de falhas

O [diagnóstico de filas financeiras](payment-operations-readonly-2026-09-23T02-31-25-711Z.json)
encontrou dez intents históricos mortos. A
[consulta direta de um Pix de R$12](refund-provider-readonly-2026-09-23T02-40-58-657Z.json)
confirmou `cancelled/expired`, sem captura ou devolução, e identidade correta.
O worker recusava concluir o intent quando a expiração local já havia ocorrido.

A correção `36abee4b` aceita `EXPIRED` no CAS somente para `NOT_CAPTURED` com
`paidAt=null`, após evidência terminal do PSP. O caminho de dinheiro efetivamente
devolvido não foi ampliado. Os três novos casos usam outra conexão Prisma para
intercalar pagamento/status durante a consulta externa e verificar que a corrida
não apaga pagamento. [PostgreSQL 18 isolado: 11/11](refund-postgres-cas-2026-09-23T02-46-42-280Z.json);
49 testes unitários de estorno/contrato também passaram. Duas tentativas anteriores
do instrumento falharam por cwd/npm_execpath e estão preservadas como falhas.

Não houve fechamento/retry em massa desses intents. Ausência de provider ID não
prova ausência de captura, e conta recebedora alterada exige investigação própria.

### Jobs e acervo histórico

O [diagnóstico das filas](queue-history-and-platform-verdict-2026-09-23.md)
comprova execução natural de reconcile/expire. Os 71.042 envelopes da DLQ são
acervo histórico na amostra, com inventário de UI truncado. Nenhum descarte ou
replay foi realizado. O banner da plataforma passa a distinguir histórico,
inventário incompleto, erro de consulta e fila vazia confirmada.

## 4. Recuperação e política de migrations

O [ensaio de rollback](migration-and-rollback-review-2026-09-23.md) executou
`d003aede → 7be9f5b2 → d003aede`, builds locais sobre uma restauração sintética
schema 254. Passaram 18 GET, 33 controles negativos de rede, preservação de 189
indicadores e cleanup. Total 175,365 s; dump+restore 4,325 s. Não é rollback de
imagem/roteamento Railway, retomada de workers nem RTO/RPO de desastre da frota.
A prova anterior do backup produtivo 254/439 indicadores continua separada.

Também foram [restaurados e reconciliados os três backups diários históricos](restore-three-natural-2026-09-23.md)
de 20, 21 e 22/09: 433, 433 e 439 indicadores financeiros coincidentes, mantendo
as 251 migrations originais. Hashes cifrados/claros, catálogo e sentinelas passaram;
os três clusters e arquivos temporários foram removidos. Os tempos de motor de
97,56/121,11/103,77 s são locais. Essa prova amplia a inspeção anterior por HEAD,
sem representar failover, freshness do último cron ou RTO/RPO integral da frota.

Foram classificados os 28 findings em 17 migrations: 14 enums, nove escritas,
três constraints e duas rotinas/trigger. Backfills que substituem preferências
exigem prova e decisão explícitas; não se alterou SQL aplicado nem se avançou a
base da política para ocultá-los. O gate formal permanece fechado.

## 5. Checkout em viewport móvel

[Matriz operacional](../../reviews/mobile-checkout-operational-validation-2026-09-23.md):
4/4 casos novos passaram (recusa→Pix, resposta perdida/replay, reload e rede
lenta/altura reduzida), além de quatro jornadas existentes, dois PUB-03, 77
testes de produto e 28 do gate. Chave/snapshot preservados, um pedido no servidor
simulado e nenhum cartão repetido no replay. Nenhuma tela precisou alteração.

São fixtures locais Chromium com artefatos reais, não smartphone físico, IME,
Safari/iOS, rede celular ou nova transação produtiva. Essas provas permanecem
pendentes até haver aparelho acessível e execução supervisionada.

## Observabilidade da publicação anterior

A [observação do watchdog](watchdog-3cfcb5cb-observe-2026-09-23T03-00-48-818Z.json)
confirmou os oito estados saudáveis, seis identidades correspondentes ao roster
e todos os timestamps de identidade posteriores à tolerância. É evidência do
roster `3cfcb5cb` (API/painel `d003aede`, cardápio `3cfcb5cb`), não de uma futura
publicação. Não houve cron/alerta manual ou escrita KV, nem reconhecimento humano
de alerta comprovado.

## Publicação

A [PR #314](https://github.com/LuizDanielOliveira/MaWall/pull/314) incorporou
os sete commits desta rodada às 03:11:20 UTC, SHA
`cea8e2c86277fca9ff3197f3e03a2c7db9732d25`. Às 03:34:27 UTC, API, painel e
quatro workers estavam em `SUCCESS`. O build inicial do worker outbound ficou
preso na obtenção do snapshot Railway; uma repetição somente desse serviço,
verificada no mesmo SHA, concluiu a publicação. Não se alterou plano ou volume.
O cardápio não teve insumos alterados e seu artefato esperado permanece
`3cfcb5cb5cde468dd7f2ebf1946ef68f83094788`.

A [coleta autenticada](final-release-observation-2026-09-23T03-36-52-654Z-cea8e2c86277fca9ff3197f3e03a2c7db9732d25.json)
registrou os 13 serviços, API 200 em CEA8, 254 migrations completas e 254
checksums correspondentes (247 LF e sete CRLF), com `TENANT_GUARD_MODE=enforce`.
Nesse instante o endpoint de frota ainda retornava 503: o registro continha
simultaneamente o outbound antigo D003 e o novo CEA8. O snapshot é preservado
como observação de transição, sem converter sucesso de deploy em prova de saúde.

A [consulta seguinte, às 03:38:28 UTC](fleet-readonly-diagnostic-2026-09-23T03-38-28-353Z.json),
retornou HTTP 200, cinco membros CEA8/enforce e zero problemas, sem intervenção
no registro. A [segunda sonda oficial strict](published-sha-strict-cea8e2c8-2026-09-23T03-38-52-959Z-e1e0c08d.json)
passou: frontends consistentes por insumos e verificação adicional dos cinco
componentes backend no candidato. A [primeira tentativa](published-sha-strict-cea8e2c8-2026-09-23T03-35-54-064Z-6e669e63.json),
reprovada pelo 503 transitório, também foi preservada. A sonda não usou igualdade
global de SHA para forçar rebuild do cardápio sem alteração.

O [inventário canônico](../rel-00-railway-inventory-2026-08-20.json) foi recolhido
para CEA8 e [vinculado ao manifesto](final-inventory-binding-cea8e2c8-2026-09-23.json).
Validações de formato, frescor, vínculo e autoridade passaram. Permanecem nove
findings: cinco desigualdades de SHA global e quatro limitações independentes
(redeploy atual/anterior do sintético, rollback do backup-watchdog e volume
retido sem proprietário operacional). O volume previamente declarado como
retido foi mantido nominalmente, com seu finding; nenhum owner foi inventado.
O [inventário anterior](railway-inventory-3cfcb5cb-2026-09-22.json) foi arquivado
sem alterar seus bytes. Os sete alvos anteriores de API/painel/menu/workers
continuam reportados como redeployable; isso não executa um rollback Railway.

O [watchdog externo recebeu o roster CEA8](watchdog-cea8e2c8-publish-2026-09-23T03-30-35-862Z.json),
com código/configurações preservados. A [primeira observação natural](watchdog-cea8e2c8-observe-2026-09-23T03-37-57-425Z.json)
ainda registrou a transição da frota e estados anteriores do painel, dentro da
tolerância iniciada às 03:35:09 UTC. Não é uma prova pós-tolerância da nova
publicação. Nenhum cron manual, alerta manual ou sobrescrita de estados foi usado.
Na [segunda leitura](watchdog-cea8e2c8-observe-2026-09-23T03-41-47-113Z.json),
o cron natural das 03:40:09 UTC já havia recuperado `api-fleet`; todas as
identidades correspondiam ao roster. Os dois estados antigos do painel ainda
permaneciam registrados e a tolerância só termina às 03:55:09 UTC. Portanto o
estado saudável dos oito checks e sua observação pós-tolerância continuam pendentes.

Os runs oficiais [35813345691](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35813345691),
[35813346476](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35813346476)
e [35813341776](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35813341776)
terminaram em `startup_failure` no merge. Testes locais não substituem esses
resultados. Não se atribui ao novo SHA uma transação ou ensaio anterior.
