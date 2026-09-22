# Backup produtivo nativo 254 e leitura pela API d003aede

Um backup novo de produção, já contendo **254 migrations**, foi produzido pelo
serviço oficial Railway e restaurado em PostgreSQL 18.6 local descartável. A API
real do candidato `d003aede3342b9c7dfcaf435aa4d9bd96933ad18` iniciou sobre essa
cópia e passou nas seis verificações HTTP. Os **439 indicadores financeiros**
coincidiram com o manifesto; nenhuma migration precisou ser aplicada.

Resultado: `NATIVE_254_BACKUP_RESTORE_AND_ISOLATED_API_READ_SMOKE_VERIFIED`.
Esta é uma execução extraordinária autorizada, não um novo ciclo natural do cron.

## Cadeia de evidência

| Artefato | O que comprova |
| --- | --- |
| [Pedido de redeploy](backup254-official-trigger-2026-09-22.json) | Uma preparação da imagem existente, ainda sem provar execução |
| [Inventário anterior](backup254-observed-2026-09-22T21-58-14.885Z.json) | Antes do start, último diário era o de 06:15, com 251 migrations |
| [Start único](backup254-official-start-2026-09-22.json) | Um `railway restart` da imagem pronta, sem rebuild ou mudança de configuração |
| [Logs e estado final](backup254-official-state-2026-09-22T22-00-43.264Z.json) | `backup_started`, `COMMITTED` e processo finalizado normalmente |
| [Manifesto e HEAD após o start](backup254-after-start-2026-09-22T21-59-57.058Z.json) | Novo backup 254, tamanho e metadados do objeto cifrado |
| [Retenção observada](backup254-retention-observation-2026-09-22.json) | Delta de um novo diário e um diário expirado, com política preservada |
| [Resumo do restore e da API](restore-native254-d003aede-2026-09-22-220129-summary.json) | Alvo isolado, schema, aplicação, tempos e cleanup |
| [Restore profundo](restore-native254-d003aede-2026-09-22-220129-restore.json) | Integridade cifrada/clara, sentinelas e 439 métricas financeiras |
| [API recuperada](restore-native254-d003aede-2026-09-22-220129-app-attempt-1.json) | Primeira tentativa aprovada, seis leituras e ausência de egress |
| [Build da API](restore-api-d003aede-read-smoke-build-2026-09-22.json) | Export de código comprometido, compilação e hashes |
| [Rechecagem do build e dos guards](backup254-safety-and-build-2026-09-22.json) | 836 arquivos JS idênticos ao build registrado; 22 contratos locais aprovados |

## Identidade e execução produtiva

O serviço `mawall-backup` mantém o código
`4a38744e651579be198919149e213fc952656f70`, porque seus arquivos e seu manifesto
não mudaram até o candidato d003aede. SHA do produtor de backup e SHA da API
recuperada são identidades diferentes, registradas separadamente.

- Deployment: `21681c1f-6897-43a5-b4d2-25793e816f21`.
- Backup: `39e76c34-9895-40f0-a355-fc2b9358c375`.
- Início: **22/09/2026 21:58:46.929 UTC**.
- `finishedAt` do manifesto: **21:59:25.434 UTC**.
- Evento `backup_committed`: **22:00:06.653 UTC**; saída `COMMITTED`: **22:00:10.114 UTC**.
- Estado observado às 22:00:43 UTC: `SUCCESS`, `deploymentStopped=true`.
- Schema contido no dump: **254**, head `20260922121000_retention_personal_classes`.
- Ciphertext: **206.392.916 bytes**; dump claro: **206.342.348 bytes**.
- Manifesto SHA-256: `68f54bbe2f2c3470affbe63e23655e63bccf7cae264c667ada8b3eef775e036d`.
- Ciphertext SHA-256: `73e5e692c21a9aa2ebe02f21aa0ea1cc91cad5a11d7ac26b12eb2efcf9d388b6`.
- Dump claro SHA-256: `2abea8b448d7d2c9c2f3e0834f3ffae66f7bc23e07238feb92344c09c1114eea`.

O redeploy das 18:41 era `buildOnly`: `SUCCESS` sozinho não comprovava um dump.
Foi utilizado o [restart da imagem existente](https://docs.railway.com/cli/restart),
uma única vez, depois de conferir o R2. O cron permanece `15 6 * * *`, com
`restartPolicyType=NEVER`, uma réplica e retenção 7 diários/4 semanais/3 mensais.
A retenção automática removeu da listagem o manifesto diário de 15/09, já
elegível no preflight, e adicionou o novo diário. Não houve DELETE manual. A
comparação de listagens não é uma auditoria de cada chamada de exclusão.

As duas observações iniciais de logs foram preservadas. O coletor inicial não
interpretava eventos que a CLI retornava achatados na raiz junto de
`message=""`; por isso a observação das 21:59:46 não é prova de ausência de
execução. A observação final corrige essa leitura e a confronta com o manifesto.

## Restore e aplicação

O alvo foi um PostgreSQL 18.6 novo, com autenticação SCRAM, porta aleatória em
`127.0.0.1`, nome descartável contendo `drill`, ACL privada e workers de
replicação lógica desabilitados. O motor recusaria host/nome produtivo e banco
não vazio. O restore usou somente um GET do manifesto, um GET do ciphertext e
um HEAD; não abriu conexão com o banco de origem nem publicou alerta.

O dump foi restaurado integralmente com transação única e `exit-on-error`.
Foram conferidos os checksums cifrado/claro, 1.458 entradas do catálogo, todas as
sentinelas e 439 métricas financeiras. `prisma migrate deploy` na cópia confirmou
**254 → 254, zero pendências** e preservou todos os checksums existentes. A
propriedade `upgrade` no JSON é o nome herdado do harness; nesta execução não
houve alteração do schema.

A API executou `bootstrapApi` e `AppModule` do SHA d003aede, exportados por
`git archive`, compilados previamente e rechecados por hash. Reutilizou as
dependências locais; essa compilação não equivale à imagem Railway. Seu usuário
de banco tinha somente SELECT, sem INSERT em `PaymentCharge` ou UPDATE em
`Order`, e `default_transaction_read_only=on`. A aplicação recebeu chaves
aleatórias locais, jobs e integrações desligados, sem `.env` ou segredos
produtivos herdados.

Onze controles bloquearam transportes externos antes de importar a aplicação:
TCP, TLS, DNS, UDP, HTTP, HTTPS, HTTP/2, fetch, subprocessos, worker threads e
bind fora do loopback. O controle positivo confirmou o listener local. Durante
o smoke não houve tentativa de egress. São barreiras no processo Node sobre
código confiável, não firewall de sistema operacional ou container.

| Leitura | Resultado |
| --- | --- |
| Liveness | 200 |
| Readiness com jobs deliberadamente desligados | 503 esperado; banco `up` |
| Cardápio restaurado | 200; 4 categorias e 8 itens, com IDs e preços reconciliados |
| Revalidação ETag | 304 |
| Loja inexistente | 404 |
| Rota protegida sem autenticação | 401 |

## Tempos medidos e limites

- Motor de restore, do início até a reconciliação: **93,17 s**.
- Dentro desse intervalo, `pg_restore` e `ANALYZE`: **81,49 s**.
- Conferência de migrations e reconciliação posterior: **9,07 s**.
- Preparação local até terminar o smoke HTTP: **138,79 s**.
- Preparação local até cleanup concluído: **141,93 s**, de **22:01:29.955 a 22:03:51.886 UTC**.
- Idade do backup no início do restore: **0,04 h** conforme arredondamento do motor.

Os intervalos locais não incluem a compilação prévia, instalação de ferramentas,
tempo de fila/build do Railway ou preparação operacional anterior. A idade de
um backup manual recém-criado não representa o RPO garantido pelo cron diário.
O tempo de recuperação integral da frota produtiva continua sem ensaio próprio.

O PostgreSQL privado foi parado e removido; o dump claro, ciphertext temporário
e diretórios privados foram apagados. A chave age preexistente não foi copiada
nem publicada. Não houve replay de pagamento, notificação ou fila.

Esta evidência fecha o restore de um backup que **já nasceu com schema 254** e a
leitura da aplicação d003aede recuperada. A [prova anterior](restore-schema254-and-api-read-smoke-2026-09-22.md)
continua válida para atualização de backup 251 até 254. A conferência dos
[três backups naturais anteriores](backup-latest-three-2026-09-22.json) continua
limitada a manifestos e HEADs distintos, e todos aqueles backups continham 251.
Não foram produzidas três novas execuções naturais com 254.

Permanecem fora desta prova: recuperação/failover de volumes Railway, retomada de
workers e filas, recuperação de chaves produtivas, operação financeira após
desastre, rollback de artefato e tráfego, dispositivos reais, validação humana
de alertas e atestado independente. O resultado não altera sozinho o NO_GO da
release.
