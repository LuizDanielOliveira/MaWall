# Recuperação isolada e monitoramento — 23/09/2026

Esta rodada usa o código publicado `6d720b20a8366733af505ab9eff321d24b9018c9`.
Não promove o produto a GO nem substitui CI, failover produtivo ou recibo humano.

## Provas de produção por leitura

O [watchdog observado às 08:26–08:27 UTC](watchdog-recovery-after-grace-2026-09-23T08-26-41-097Z.json)
mostrou **8/8 checks saudáveis**, todas as identidades corretas e todos os checks
de identidade observados depois da carência da publicação. API/painel apontam
para `6d720b20`; o menu conserva `3cfcb5cb` conforme seu roster de artefatos.
Houve 11 leituras KV, zero escritas KV, zero cron ou alerta manual. O recibo
Discord `DELIVERED` de 06:05:15 UTC comprova entrega técnica; reconhecimento
humano permanece pendente.

O [monitor sintético às 09:00 UTC](synthetic-recovery-natural-2026-09-23T09-00-38-631Z.json)
registrou oito jornadas naturais `HEALTHY` nas duas horas anteriores. As duas
últimas terminaram às **08:45:59 e 09:00:33 UTC**. O contrato do monitor só
publica esse resultado após conferir acompanhamento, cancelamento e aceite do
heartbeat. O executável do monitor continua em `7be9f5b` e seu deployment
`7c892f88-394e-481c-846f-e11b0e418fd7` é o `SUCCESS` efetivo; os candidatos
posteriores estão `SKIPPED`. Não são oito pagamentos online nem oito testes
de navegador. O observador não consultou o banco produtivo nem criou pedidos.

A [verificação dos manifestos](recovery-backups-readonly-2026-09-23T09-00-51-857Z.json)
encontrou o backup diário concluído às **06:20:12 UTC**, já com 256 migrations
e head `20260923150000_ifood_orders_production_grants`. Seu produtor de backup
continua em `4a38744e`; isso não é a identidade do código da API. Os três últimos
IDs distintos incluem uma execução extraordinária histórica e backups de
schemas diferentes; essa leitura não foi apresentada como três novos crons.
O horário é compatível com o cron 06:15, mas o manifesto não atesta a origem do
disparo. O rótulo inicial `NATURAL` dos sumários foi corrigido com anotação
explícita de revisão; dados medidos e resultados permaneceram intactos.

## Restauração e execução local

O [artefato exportado](recovery-artifact-6d720b20-2026-09-23T08-31-30-063Z.json)
compilou 840 módulos JavaScript a partir do commit publicado. O hash do arquivo
Git e o digest dos módulos são conferidos antes do ensaio. As dependências
instaladas são reutilizadas; não é uma imagem Railway.

As tentativas de **08:42:20** e **08:50:41 UTC** restauraram e reconciliaram
o backup, verificaram 256 migrations sem aplicar outras e passaram o smoke
HTTP da API. A primeira parou no perfil crítico por pool local de três
conexões incompatível com concorrência quatro. A segunda chegou às três
filas, recuperou seus envelopes após reiniciar o Redis, mas a captura
analítica foi recusada por `lease-held`. Seus recibos continuam `FAILED`
para o conjunto completo, sem apagar os subresultados verificados.

O runner passou a validar os quatro perfis antes de obter o dump e inicia
PostgreSQL com **`timezone=UTC`**. Isso é necessário para comparar corretamente
as colunas Prisma `timestamp` usadas nos prazos e nas leases. Também mantém
`max_logical_replication_workers=0`, autenticação SCRAM, diretório privado e
conexões apenas por loopback.

A tentativa **08:55:04 UTC** já iniciou os quatro perfis e reiniciou o worker
analítico com health/readiness 200. A última asserção esperava equivocadamente
o watermark global (`superseded`); a captura operacional usa checkpoints por
filial. A expectativa foi corrigida para exigir os contadores reais de
deduplicação e igualdade do digest dos checkpoints, sem mudar a aplicação.

O [ensaio final 08:59:56–09:03:07 UTC](recovery-schema256-2026-09-23T08-59-56-380Z-summary.json)
terminou **VERIFIED / exit 0**:

- [Restore](recovery-schema256-2026-09-23T08-59-56-380Z-restore.json): hashes do
  ciphertext/plaintext conferidos, 256 migrations, sentinelas e **444 métricas
  financeiras** iguais ao manifesto. `migrate deploy` não aplicou migrations.
- [API somente leitura](recovery-schema256-2026-09-23T08-59-56-380Z-api-read.json):
  cardápio com oito itens e preços reconciliados, ETag/304, loja inexistente/404
  e conta protegida/401. A readiness desse subteste é 503 porque jobs estão
  deliberadamente desligados; o banco está saudável.
- [API com Redis + três lanes](recovery-schema256-2026-09-23T08-59-56-380Z-fleet.json):
  API, critical, outbound, analytics e analytics reiniciado, todos com
  readiness/liveness **200**, 11 barreiras negativas de rede por processo e
  nenhuma tentativa de saída externa durante a execução.
- Três envelopes aguardaram com consumidores desligados, sobreviveram ao
  reinício Redis e foram consumidos. `payment.reconcile` e `outbox.relay`
  concluíram como `disabled`, comprovando a barreira, não um ciclo financeiro.
- Captura real de **15/15 filiais**, seguida de **15/15 deduplicadas** no replay
  após reinício do worker: zero recálculos, zero novas capturas, zero falhas,
  mesmo digest de checkpoint e contagens de snapshots/outbox inalteradas.
- As 444 métricas financeiras foram novamente reconciliadas **depois** dos
  smokes, sem diferença. Redis e processos da aplicação foram encerrados;
  diretórios privados do Redis, dump e cluster PostgreSQL foram removidos.

Tempos locais: **89,52 s** do restore; **189,03 s** desde preparação até o fim
do smoke; **191,31 s** incluindo cleanup. A idade do backup no começo da
restauração era **2,67 h**. Esses números não são RTO/RPO de failover produtivo.
Os [testes de guardas](recovery-harness-safety-tests-2026-09-23.json) passaram
18/18, incluindo recusa de alvo remoto, banco não descartável e parâmetros de
URL que poderiam sobrescrever o host.

## Repetição controlada

Executar na raiz `restaurant-os`, com Node 22 e os pré-requisitos locais do
runner: PostgreSQL 18, `age`, a identidade age já existente, Railway autenticado
e WSL Ubuntu. Nenhuma senha ou chave deve ser copiada para o relatório.

1. `node scripts/verify-recovery-backups-readonly.mjs` observa os backups sem
   baixar dumps ou produzir um backup novo.
2. `node scripts/build-recovery-artifact.mjs <SHA-completo>` exporta e compila
   um commit; recusa sobrepor um export existente.
3. `node scripts/prepare-recovery-redis.mjs` extrai pacotes Redis em diretório
   privado no WSL. Não instala pacotes no sistema nem inicia um serviço global.
4. `node scripts/drill-recovery-fleet-local.mjs <recibo-backups.json>
   <recibo-artefato.json> <diretório-privado-Redis>` seleciona somente o backup
   atestado, restaura em PostgreSQL descartável e executa os smokes. Este
   runner está limitado ao schema 256 desta rodada; outro schema exige revisão.
5. `node scripts/observe-recovery-watchdog.mjs <SHA-completo>` e
   `node scripts/observe-recovery-synthetic.mjs` apenas leem os estados naturais.

O smoke da API usa um usuário SQL somente leitura. Os workers usam exclusivamente
a cópia restaurada e uma instância Redis vazia, autenticada, com AOF e
`appendfsync=always`. Schedulers automáticos, pagamentos, webhooks, integrações
e relay externo permanecem desligados. Somente a captura operacional é ligada
para demonstrar trabalho real e checkpoint durável. Os hooks de processo
bloqueiam DNS externo, TCP fora dos destinos locais, TLS, UDP, subprocessos e
worker threads; não equivalem a firewall de sistema operacional.

## Limites que continuam abertos

Não houve troca de tráfego, restauração de volume ou rollback na Railway.
Kafka não foi recuperado; os envelopes Redis são locais, não uma restauração
do Redis produtivo. O reinício Redis é limpo e não simula perda de energia.
Não foram recuperadas as chaves de produção, nem reexecutados pagamentos ou
notificações. Os tempos medem este computador e a cópia do backup; não são
RTO/RPO integrais da frota. O ensaio de rollback de artefato anterior permanece
histórico e separado. Capacidade/contratação não foi alterada nesta frente.
