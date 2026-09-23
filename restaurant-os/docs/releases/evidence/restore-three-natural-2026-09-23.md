# Três backups históricos: restauração profunda local

Os backups diários distintos de **20, 21 e 22/09/2026**, previamente conferidos apenas por manifesto e HEAD, foram baixados, descriptografados, restaurados e reconciliados em **três clusters PostgreSQL 18.6 locais separados**. Os três passaram. Nenhum backup novo foi criado, nenhuma conexão foi aberta com o banco de produção e nenhum schema foi atualizado.

A execução ocorreu de **2026-09-23 03:17:39.119 a 03:23:43.115 UTC**, com Node 22.23.2, PostgreSQL/pg_restore 18.6 e age 1.2.1. O checkout do executor era `cea8e2c86277fca9ff3197f3e03a2c7db9732d25`; esse SHA identifica a ferramenta usada, não o conteúdo histórico dos backups. Os manifestos declaram o produtor `4a38744e651579be198919149e213fc952656f70`.

## Resultado por backup

| Snapshot UTC | Backup ID | Migrations | Catálogo do archive | Métricas financeiras reconciliadas | Motor de restore | Preparação local até cleanup |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 20/09 06:19:55.931 | `ed5c0069-8ef8-4ad5-8fdf-20ff87d5368e` | 251 | 1.451 | 433 | 97,56 s | 110,21 s |
| 21/09 06:16:04.234 | `9e2f437e-d02e-44d1-8a60-317a84ee198c` | 251 | 1.451 | 433 | 121,11 s | 135,55 s |
| 22/09 06:15:10.745 | `00d5a3bf-89c5-491d-a796-d95243f8dc6b` | 251 | 1.451 | 439 | 103,77 s | 116,22 s |

Todos mantiveram o migration head original `20260919170000_a_volta_tem_tracado_proprio`. O motor `executeRestore` existente confirmou, para cada objeto:

- hash do manifesto igual ao registrado na seleção anterior, identidade do backup e fingerprint do recipient age;
- tamanho e SHA-256 dos bytes cifrados, descriptografia age, tamanho e SHA-256 do dump claro;
- catálogo `pg_restore --list` igual ao manifesto;
- restore completo em banco vazio, com `--exit-on-error` e `--single-transaction`, seguido de `ANALYZE`;
- migration head, dez contagens sentinela e catálogo/fingerprint financeiros iguais ao próprio manifesto, numa snapshot consistente.

Os 433/439 indicadores refletem os respectivos conteúdos históricos. A comparação é entre cada backup restaurado e o seu manifesto; não é uma comparação desses dados antigos com produção atual nem um hash independente de todas as linhas de todas as tabelas.

## Isolamento e acesso

Foram usados somente três GETs de manifesto, três GETs de ciphertext e três HEADs de ciphertext do R2, restritos aos objetos exatos da [seleção anterior](backup-latest-three-2026-09-22.json). O total de ciphertext baixado foi **599.778.167 bytes**. Não houve PUT, COPY, DELETE remoto, envio de alerta, alteração Railway, `pg_dump` da origem, chamada financeira ou início de aplicação/worker.

As credenciais existentes do watchdog foram obtidas por leitura autenticada da CLI Railway. A resposta completa permaneceu em memória; somente as variáveis necessárias ao R2 e ao backup entraram na configuração local. URLs de banco de origem, identidade age e credenciais de alerta foram excluídas desse repasse. A chave age preexistente foi usada pelo caminho local, sem cópia ou publicação. O campo `credentialsPersisted:false` do sumário refere-se às credenciais produtivas: o `initdb` recebeu uma **senha local aleatória**, escrita temporariamente dentro da pasta privada e apagada logo após a inicialização.

Cada alvo tinha nome descartável com `drill`, porta aleatória em `127.0.0.1`, autenticação SCRAM, ACL privada para o usuário executor e `max_logical_replication_workers=0`. O motor ainda exigiu alvo descartável e banco vazio. O restore usou `--no-owner --no-privileges`: preservou o DDL/dados do dump sem aplicar migrations, mas não ensaiou a restauração das identidades, proprietários e grants produtivos. Os três clusters foram parados e removidos; dumps claros, ciphertexts e manifestos temporários também foram removidos.

O parser de restore exige campos de alerta mesmo em modo drill. O harness forneceu valores inertes locais, removeu os dois alvos de alerta da cópia de configuração e bloqueou `sendAlert` no adapter. Não leu nem reutilizou o destino humano de alertas. Isso foi restrito ao harness local; não alterou o monitor produtivo ou o parser do produto.

O preflight encontrou **44.099.776.512 bytes livres** e exigiu pelo menos 12 GiB antes de cada restauração, executada sequencialmente. A leitura final encontrou 46.076.411.904 bytes livres; a variação também pode incluir atividades concorrentes na estação e não mede o espaço ocupado por cada restore. A [conferência posterior](restore-three-natural-2026-09-23-postchecks.json) confirmou a ausência dos seis diretórios temporários registrados e de listeners nas três portas utilizadas.

## Evidências e reprodução

- [Sumário da execução](restore-three-natural-2026-09-23-031739-summary.json), incluindo hashes do motor e dos três relatórios.
- [Restore 20/09](restore-three-natural-2026-09-23-031739-2026-09-20.json).
- [Restore 21/09](restore-three-natural-2026-09-23-031739-2026-09-21.json).
- [Restore 22/09](restore-three-natural-2026-09-23-031739-2026-09-22.json).
- [Verificação de hashes e cleanup](restore-three-natural-2026-09-23-postchecks.json).
- [Fonte exata do harness executado](restore-three-natural-2026-09-23-runner.mjs.txt), SHA-256 `bbd300d36c13186f582d4e82d70043ac64ed8270350a001b838c5060cf5649ba`.

A fonte foi preservada como texto de evidência, sem credenciais. Para reproduzir em uma estação já autorizada, coloque essa cópia em `restaurant-os/.tmp/restore-three-natural-20260923.mjs`, confira os caminhos das ferramentas/identidade e execute com Node 22. Ela reutiliza `services/db-backup/src/core.mjs`, o adapter nativo e suas guardas; não é uma implementação paralela de restore. Os objetos precisam continuar disponíveis pela política de retenção. O nome de saída é novo por execução e gravações usam `wx` para não sobrescrever prova anterior.

Antes da execução, **37/37 testes existentes** de backup/restore, alvos descartáveis, espaço livre e modo drill passaram; zero skip. O sumário, o fonte preservado e os três relatórios tiveram hashes conferidos novamente. A revisão independente do harness identificou a exigência do parser de alertas antes da execução, corrigida somente no harness.

## Limites desta prova

Esta evidência substitui a limitação anterior de “manifestos e HEAD apenas” **para esses três IDs**. O nome `natural` do artefato identifica o conjunto diário já selecionado; a execução não auditou o agendador nem provou autonomamente que cada backup foi disparado pelo cron. Também não reavaliou qual era o backup mais recente ou sua freshness.

Os campos herdados `rtoSeconds` nos relatórios medem do início do motor local até a reconciliação, com ferramentas já instaladas. `rpoHours` contém somente a idade do backup histórico escolhido naquele momento: **68,96 h, 45,05 h e 21,10 h**. Nenhum desses valores é RTO/RPO garantido da frota Railway.

Não houve smoke da aplicação sobre essas três cópias nem upgrade de 251 para 254. A [prova separada de backup nativo 254 e API d003aede](backup-native254-and-api-d003aede-2026-09-22.md) continua com seu próprio escopo e SHA. Permanecem fora deste ensaio o failover/recuperação de volumes Railway, reativação de workers/filas/integrações, recuperação de chaves, operação financeira após desastre, rollback de artefato/tráfego, permissões produtivas e recuperação integral da frota. O resultado não modifica sozinho a decisão de lançamento.
