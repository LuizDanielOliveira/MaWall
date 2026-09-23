# Recuperação e monitoramento — fechamento da rodada de 23/09/2026

Código publicado observado: **`276921dadf73e1622a8b99a6f162f77fc5bbc6f4`**.
As provas abaixo não cobrem um merge posterior nem constituem promoção GO.
Nenhuma variável, plano, volume, tráfego, alerta ou cron produtivo foi alterado
por esta frente.

## Monitoramento produtivo comprovado

- [Watchdog natural às 19:05 UTC](watchdog-recovery-after-grace-276921da-2026-09-23T19-05-18-926Z.json):
  **8/8 checks saudáveis**, seis identidades corretas. Seus registros entre
  18:15 e 18:40 são posteriores à carência encerrada às 10:15:15 UTC. O painel
  e a API correspondem a `276921da`; menu `3cfcb5cb`, conforme o roster.
  Foram 11 leituras KV, zero escritas e zero disparos manuais.
- [Sintético](synthetic-recovery-natural-2026-09-23T19-05-18-922Z.json): oito
  jornadas naturais `HEALTHY` nas duas horas anteriores; últimas conclusões
  **18:46:20 e 19:01:23 UTC**. Inclui o contrato de acompanhamento, cancelamento
  e heartbeat; não equivale a pagamento online ou prova de navegador.
- [Reconhecimento humano](monitor-human-acknowledgement-2026-09-23.json): Luiz
  respondeu **“Sim, vi e serei o responsável”**. Registro feito às 19:06:12 UTC.
  Isso fecha recebimento humano e responsabilidade pelo canal referido.
  Não estabelece SLA medido, plantão de outra pessoa, nem novo exercício de
  incidente. Nenhuma mensagem foi enviada ao Discord pela sessão.

O [inventário autenticado](railway-inventory-close-five-2026-09-23.json) foi
novamente coletado. Corrigiu-se o validador que exigia `buildOnly=true` para
qualquer cron, rejeitando o mesmo deployment quando em execução. Identidade,
status e data continuam tendo de ser exatos; serviços contínuos e candidatos
distintos continuam protegidos. **123/123 contratos passaram**, incluindo
casos negativos de identidade, status e data adulterados.

Permanecem nove findings no gate. Cinco são SHAs auxiliares diferentes; a
[comparação Git](auxiliary-input-equality-2026-09-23.json) comprovou igualdade
de todas as entradas declaradas em `watchPatterns` e do manifesto implantado
de backup, watchdog de backup, menu, Redpanda e monitor sintético. Essa prova
explica a identidade diferente sem dispensar o gate. Os outros quatro são:
redeploy atual/anterior do sintético indisponível, rollback de backup-watchdog
sem deployment anterior comprovado e volume PostgreSQL retido sem owner.
Não houve rebuild de infraestrutura nem descarte do volume para ocultá-los.

## Restore e rollback atualizados

O [build isolado](recovery-artifact-276921da-2026-09-23T19-11-35-987Z.json)
exportou e compilou o commit publicado, 840 módulos JavaScript, com digest
conferido. Reutiliza dependências locais; não é a imagem Railway original.

O [restore com esse artefato](recovery-schema256-2026-09-23T19-12-28-262Z-summary.json)
passou entre **19:12:28 e 19:17:41 UTC**:

- Backup real `b753ce24-30ee-40da-bc41-1ef37e1f4c01`, schema 256, restaurado
  exclusivamente em PostgreSQL 18 privado por loopback; hashes, sentinelas,
  migrations e **444 métricas financeiras** conferidos antes/depois.
- API e três lanes reais, health/readiness verificados com Redis privado,
  AOF e reinício. Os três envelopes aguardaram sem consumidor e sobreviveram
  ao reinício; as barreiras mantiveram pagamentos e relay externos desligados.
- Captura real de **15/15 filiais**, depois **15/15 deduplicadas** ao repetir
  após reiniciar o worker, sem novo cálculo/captura. Métricas financeiras
  permaneceram iguais. Zero chamadas a provedores externos.
- Tempo local de restore **183,85 s**; preparação até o fim do smoke
  **309,98 s**; com cleanup **313,48 s**. Idade do backup **12,88 h**. São medidas
  locais sob a carga desse computador, não RTO/RPO integral cloud.
- Redis, processos, dump e PostgreSQL privado encerrados e removidos; cleanup
  explicitamente verificado nos recibos.

O [rollback de artefato](artifact-rollback-276921da-2026-09-23.json) também passou:
**`276921da` → `efc3b53f` → `276921da`**, sobre fixture local restaurada,
schema 256, ledger de migrations e **189 métricas financeiras da fixture**
preservados. Executou bootstrap/API em todas as fases e removeu o cluster
privado ao final. Não alternou imagem original, variável ou rota Railway.

## Limites restantes da recuperação

O [exame dos três backups](recovery-backups-readonly-2026-09-23T19-05-19-667Z.json)
confirma manifestos/HEADs válidos de schemas **256, 254 e 251**. Só um tem o
schema atual. Os [logs produtivos](recovery-cloud-source-plan-2026-09-23-v2.json)
confirmam `backup_committed` do schema 256 e do 254 extraordinário. A primeira
captura do parser esperava eventos dentro de `message`; a Railway os fornece
em campos de topo. A captura corrigida usa esses campos; a tentativa inicial
está preservada em `.tmp/recovery-cloud-source-plan-2026-09-23-parser-attempt.json`.

Três backups naturais diários no schema atual só podem ser comprovados a partir
de **25/09**, se as próximas execuções completarem e o schema não mudar. O
horário/manifesto isoladamente não atesta a origem automática do disparo.

O [plano cloud](cloud-recovery-execution-plan-2026-09-23.md) identifica origem,
destino isolado, imagens, backup, segredos, isolamento, sequência, critérios
de parada, medição e limpeza. Ainda faltam execução desse plano, recuperação
real de Redis/Kafka/segredos, rota do ensaio e failover produtivo. Não foi criado
recurso cloud, gasto adicional ou janela de indisponibilidade nesta rodada.
Ainda não há canal de recuperação da imagem Railway original nem isolamento
de egress comprovados no Hobby; esses pré-requisitos precisam ser resolvidos
antes de pedir autorização de gasto ou criar o ambiente proposto.

**Resultado:** saúde pós-publicação, jornadas sintéticas e reconhecimento humano
foram comprovados; restore e rollback locais atuais passaram. Recuperação cloud,
três backups atuais consecutivos e findings de recuperação dos auxiliares
continuam abertos. Não declarar as frentes 2 e 4 integralmente concluídas com
base apenas nestas provas.
