# Convergência de migrations com o rollback publicado 6d720b20

Estado posterior (10/10/2026): o alvo de rollback revisado passou a ser
`d7063263`, o SHA da produção desde 04/10, com prova própria
([convergência d7063263](migration-convergence-d7063263-2026-10-10.md)), e a
base da política de migrations passou a ser o SHA que a produção já aplicou. O
texto abaixo registra a prova de 23/09 como foi feita.

Os **20 findings históricos em 13 migrations** têm agora uma prova de
compatibilidade com o rollback `6d720b20a8366733af505ab9eff321d24b9018c9`.
O fechamento é condicionado pelo gate ao artefato observado desse SHA em
**API e kafka-consumer**, ao schema e dependências iguais aos publicados e ao
recibo exato desta execução. Sem essas condições, os 20 continuam bloqueados.

O marco histórico `migrationPolicy.baseSha` permanece
`1dcb53badf370fe3274e380974d97daae2b584f4`. Nenhum SQL aplicado foi editado, nenhum
checksum foi substituído e não existe autorização para voltar ao artefato de
agosto ou reaplicar seus backfills. A distinção é operacional: o rollback
escolhido já conhece o schema 256 e os valores presentes; o deploy canônico não
executa novamente migrations já concluídas.

## Prova executada

O [recibo final](migration-convergence-6d720b20-2026-09-23.json) registra sete
grupos aprovados entre **08:40:48 e 08:41:49 UTC de 23/09/2026**, PostgreSQL 18.6
privado, credencial efêmera, loopback e SCRAM. O processo foi parado e o cluster
removido ao terminar. O executor é
[`drill-migration-convergence-local.mjs`](../../../scripts/drill-migration-convergence-local.mjs).

| Finding histórico                                            | Prova no alvo publicado                                                                                                                                                                                                    |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Oito valores de comandos de catálogo, cancelamento e retorno | O Prisma completo gerado do schema publicado gravou e leu cada valor em modelos reais. Replay com journal e testes de cancelamento, logística e disponibilidade passaram.                                                  |
| `DISPUTED` e `CHARGED_BACK`                                  | Os dois estados foram gravados e lidos; os contratos de disputa/chargeback passaram no banco isolado, com transporte de provedor simulado.                                                                                 |
| `PRODUCT_VIDEO`                                              | Valor gravado e lido pelo cliente completo; os contratos de confirmação de mídia passaram.                                                                                                                                 |
| Uma atualização histórica de liberação de ticket             | Um ticket sintético ainda não pago permaneceu retido depois de dois `migrate deploy`; o histórico não foi reaplicado.                                                                                                      |
| Cinco atualizações históricas de preferências de pagamento   | Pix desativado, cartão desativado, pagamento antecipado desativado e limite explicitamente definido permaneceram iguais após os dois redeploys. O contrato de backfill dependente de conta Pix também passou.              |
| Três inserts históricos de capability/permissão              | Entitlement explicitamente desativado permaneceu desativado. A permissão `delivery.code.waive` foi concedida e depois revogada na fixture e não reapareceu após redeploy; contratos de entitlement e autorização passaram. |

As **256 migrations** foram aplicadas a partir de um export Git do SHA exato.
O recibo contém todos os nomes e checksums. Depois de criar os estados acima,
duas invocações reais de `prisma migrate deploy` preservaram tanto as linhas
como o ledger `_prisma_migrations`, inclusive datas de conclusão e passos
aplicados. Foram usados o cliente Prisma completo e as constraints reais, sem
reduzir o schema a uma projeção feita para o teste.

Do export publicado, passaram **36/36 testes de integração em cinco suites**:
replay de comandos, disputa/chargeback, ciclo Pix, confirmação de mídia e
backfill de conta Pix. Passaram também **88/88 testes unitários em sete suites**:
cancelamento do consumidor, logística, disponibilidade, gate POS, entitlements,
dispensa de código da entrega e guard de permissões. Os nomes e hashes das
saídas estão no recibo.

O runner de banco canônico `test/run-db-suite.mjs` criou e descartou o banco de
teste. Como o pnpm 11 recusou `node_modules` vinculado no export privado, um
dispatcher local restrito a `exec prisma` e `exec jest` encaminhou esses dois
comandos para os CLIs já instalados. Não houve instalação ou resolução nova de
dependências; o lockfile publicado foi vinculado por hash. Esta execução é de
**fonte exportada e dependências locais**, não de imagem Railway. O
[build de recuperação separado](recovery-artifact-6d720b20-2026-09-23T08-31-30-063Z.json)
identifica o artefato compilado desse mesmo SHA; sua prova de recuperação tem
escopo próprio.

## Travas no gate oficial

O novo `migrationPolicy.rollbackTargetSha` não autoriza sozinho uma exceção.
`verifyMigrationConvergence` só emite o contexto aceito pelo classificador
depois de verificar:

- SHA fixado e existente, ancestral do candidato e diferente dele;
- ausência de mudanças em schema, migrations ou lockfile entre alvo e candidato;
- deployments observados de API e kafka-consumer nesse SHA, disponíveis para
  redeploy, com estado aceito e data anterior à coleta autenticada;
- recibo commitado com hash fixado, sete provas PASS e encerramento do cluster;
- identidade do schema e lockfile do alvo e do executor no candidato;
- hash do arquivo SQL inteiro de cada exceção, instrução classificada e checksum
  aplicado ao banco da prova.

O preflight e o verificador completo recebem esse contexto da validação do
manifesto. Um JSON declarado pelo chamador ou uma cópia serializada do contexto
não o substituem. Novas migrations, arquivos renomeados, alterações no SQL,
mudança de schema/dependências ou rollback anterior reabrem o bloqueio.

Passaram **104/104 testes locais** de convergência, revisão isolada, manifesto,
preflight, verificador, corpus, rollback e inventário de capacidades. Incluem
os casos negativos acima e comprovam **20 findings sem
contexto / zero com o contexto verificado**. A
[coleta Railway autenticada às 08:57:47 UTC](railway-inventory-go-onboarding-2026-09-23.json)
confirmou o SHA `6d720b20` nos deployments atuais de API e kafka-consumer, ambos
`SUCCESS` e `canRedeploy=true`. O roster versionado e seu hash no manifesto foram
atualizados, com `targetRef=currentDeployment` para os dois serviços. As
validações de formato, projeção e binding passaram. O inventário continua
`AUTHENTICATED_PARTIAL`: divergências de serviços, rollback do monitor e volume
retido são reportados separadamente. O preflight oficial do candidato final
ainda precisa ser executado após o commit; este relatório não declara GO nem
substitui esse gate.

## Limites preservados

- A prova não recupera preferências anteriores aos backfills históricos, nem
  afirma que aqueles SQLs são reversíveis ou seguros para repetição manual.
- Nenhum dado produtivo foi usado neste ensaio e nenhuma escrita externa foi
  efetuada. As respostas dos provedores são doubles de teste, não evidência de
  operação financeira ou iFood em produção.
- As tentativas `attempt-1` a `attempt-7` conservam as falhas do harness durante
  sua preparação; `attempt-8` e o recibo final são PASS. A decisão usa somente
  o recibo final fixado, não converte tentativas malsucedidas em sucesso.
- Esta prova fecha a compatibilidade dessas operações históricas com este
  fallback específico. CI oficial, restore produtivo, monitor e autorização
  comercial continuam tendo gates e evidências independentes.
