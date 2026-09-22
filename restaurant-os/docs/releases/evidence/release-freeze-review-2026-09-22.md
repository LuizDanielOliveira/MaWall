# Conferência do candidato 41105334

Candidato observado: `41105334d072e3f3671e5a11da38c18ed55b7c49`, main após a
PR #309. Nenhum merge ou deploy novo foi feito nesta conferência. Preparação
documental e correções do coletor estão em `codex/release-proof-20260922`.
**Decisão formal continua NO_GO; promotionEligible continua false.**

O titular decidiu manter GitHub Actions sem pagamento. Não houve mudança de
cobrança, habilitação de serviço pago, dispensa de segurança ou fabricação de CI
verde. É possível continuar reunindo provas locais e operacionais, mas o contrato
de promoção atual exige fontes oficiais que continuam ausentes.

## O que o roteiro acerta e o que precisa corrigir

| Afirmação                                                 | Conferência                                                                                                                                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Congelar candidato e vincular provas                      | Correto. Uma mudança incorporada depois cria outro SHA; provas históricas precisam manter seu SHA original.                                                                                       |
| Manifesto tem 243 migrations, árvore tem 254              | Confirmado. Os quatro campos de schemaActual estavam antigos; corrigidos nesta branch.                                                                                                            |
| Falta toda a prova de identidade produtiva                | Parcialmente desatualizado: há agora snapshot autenticado com 13 serviços, imagem/SHA, fingerprints, banco e guardas. Ainda não é inventário completo elegível nem receipt assinado.              |
| CI oficial indisponível                                   | Confirmado no SHA escolhido: runs observados com startup_failure. Permanecerá pendente por decisão do titular.                                                                                    |
| Monitor depende do GitHub Actions                         | Não. O cron Railway executa e falha em replay/PUBLIC_STORE_UNAVAILABLE; o trial interno da loja de teste expirou.                                                                                 |
| Restore não foi feito                                     | Incorreto. Um backup produtivo foi restaurado em PostgreSQL local e 433 métricas coincidiram. Era schema 251; aplicação, recuperação de infraestrutura e schema 254 continuam sem prova integral. |
| HTTP 500 no refund é estorno concluído                    | Incorreto. Há proteção e testes locais; não há confirmação externa da devolução.                                                                                                                  |
| Basta alterar promotionEligible para true                 | Incorreto. O manifesto, verificadores e receipt possuem pré-condições; editar um booleano não produz as provas.                                                                                   |
| Pode emitir GO_CONDITIONED pelo fluxo atual               | Incorreto. Não existe esse veredito no contrato implementado, e waivers silenciosos são proibidos.                                                                                                |
| iFood e Sinapse desligados estão fora do escopo comercial | Proposta razoável e flags observadas compatíveis. Não remove automaticamente os requisitos do perfil full-capability nem seus blockers.                                                           |

## Banco e identidades observadas

Fonte: [snapshot autenticado sanitizado](release-freeze-observation-2026-09-22.json).
Credenciais existentes foram usadas em memória; o banco foi consultado em
transação READ ONLY, encerrada com ROLLBACK. Nenhum pedido, pagamento, tenant ou
variável produtiva foi alterado.

| Campo                                             | Resultado                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------------------- |
| Migrations concluídas no banco                    | 254                                                                       |
| Migrations sem finished_at e sem rollback         | 0                                                                         |
| Head no banco e artefatos backend                 | `20260922121000_retention_personal_classes`                               |
| Fingerprint da árvore/artefatos                   | `sha256:140bd065a03af211`                                                 |
| Fingerprint do datamodel versionado               | `sha256:599582923e2e7c0b329afb7ce0727a897d89ef972e876915b7965ea7a2653277` |
| API e quatro workers via health/fleet autenticado | HTTP 200; ok=true; nenhum problema informado                              |
| Tenant guard nos cinco processos                  | `enforce`                                                                 |
| iFood e escritas de integração                    | `false`                                                                   |
| AI_MODE                                           | `read-only`                                                               |

A contagem e o head não substituem comparação dos SQLs aplicados nem inspeção de
drift físico. A [comparação dos checksums](migration-checksum-review-2026-09-22.json)
encontrou 247 coincidências LF e sete coincidências exatas CRLF. Os sete SQLs
atuais, convertidos somente de quebra de linha Unix para Windows, reproduzem
exatamente os hashes registrados no banco. Não há divergência SQL inexplicada
nessa comparação; não foi feita inspeção completa do schema físico nem alteração
da tabela de migrations.

## Roster observado

IDs de serviço/deploy, status e digests completos de imagem estão no JSON.

| Serviço                        | SHA publicado       | Relação com o candidato                                                       |
| ------------------------------ | ------------------- | ----------------------------------------------------------------------------- |
| MaWall / painel                | `41105334`          | Candidato observado em version.json e Railway                                 |
| intelligent-charm / API        | `7be9f5b2`          | Diff 7be9f5b2..41105334 contém somente apps/web                               |
| worker-critical                | `7be9f5b2`          | Mesmo diff; identidade também conferida em health/fleet                       |
| worker-outbound                | `7be9f5b2`          | Mesmo diff; identidade também conferida em health/fleet                       |
| worker-analytics               | `7be9f5b2`          | Mesmo diff; identidade também conferida em health/fleet                       |
| kafka-consumer                 | `7be9f5b2`          | Mesmo diff; identidade também conferida em health/fleet                       |
| storefront / cardápio          | `7be9f5b2`          | Mesmo diff; version.json consultado                                           |
| synthetic-monitor              | `7be9f5b2`          | Código anterior equivalente; execução segue CRASHED                           |
| mawall-backup                  | `4a38744e`          | Sem diff em services/db-backup/src e deploy/railway/db-backup até o candidato |
| db-backup-watchdog             | `4a38744e`          | Sem diff em services/db-backup/src e deploy/railway/db-backup-watchdog        |
| restaurant-os-kafka / Redpanda | `1d88614f`          | Sem diff em deploy/railway/redpanda                                           |
| Postgres                       | Imagem, sem SHA Git | Infraestrutura; digest preservado no snapshot                                 |
| Redis                          | Imagem, sem SHA Git | Infraestrutura; digest preservado no snapshot                                 |

Essa explicação de equivalência de fonte não inventa redeploy, não substitui
proveniência de imagem e não converte serviços antigos em artefatos do SHA novo.
Sucesso de deployment de um cron não comprova execução de backup ou entrega de
alerta humano.

## Divergências formais restantes

O [preflight original](release-freeze-preflight-2026-09-22.json) passou identidade,
toolchain e worktree limpa no checkout main exato. Reprovou
versioned-candidate-manifest: inventário de agosto expirado, hashes dos manifests
de workers antigos e catálogo de variáveis divergente. Não houve PASS de
release:verify. Seu cliente pg_dump também não foi localizado no PATH dessa
execução; isso não apaga a restauração anterior com toolchain explícito.

O coletor ainda prendia a identidade ao nome `zoological-energy`. O projeto real
é `e479532f-934b-48c4-a03b-e4fb52b685e2`, nome de exibição `Mawall Tecnology
Sistems`. Nome de exibição não deve substituir o ID na fronteira de confiança.
A correção recebe testes para rejeitar outro projeto/ambiente, mesmo que o nome
seja igual.

O coletor corrigido produziu inventário oficial às 17:04:20 UTC. O arquivo
[canônico](../rel-00-railway-inventory-2026-08-20.json) mantém o nome histórico
exigido pelo contrato, mas seu capturedAt, repositoryHead e conteúdo são desta
coleta. Os bytes foram vinculados ao manifesto pelo SHA-256
`0815331ebba68237ab3f4fc427fff2d7c173ae053d8cd897048d115f1f4eb512`.

O estado continua AUTHENTICATED_PARTIAL, com 26 findings preservados. Eles incluem
SHAs distintos do candidato, falta de alvo de rollback comprovado para alguns
serviços, volume antigo retido sem owner e monitor CRASHED sem deployment saudável
atual comprovado. Vários achados de metadados derivam dessa mesma ausência do
monitor; não se deve interpretá-los como 26 defeitos independentes. A explicação
de watchPatterns no roster não apaga esses resultados do gate estrito.

O manifesto ganhou o blocker derivado ROLLBACK_TARGETS_NOT_ALL_EXECUTABLE.
Schema, projeção estrutural e binding entre os bytes do inventário e manifesto
passaram na conferência; isso não torna a frota elegível para promoção.

Há também divergência de **escopo**: o perfil beta formal declara
PUBLIC_DELIVERY, PUBLIC_ADDRESS_MAP e COURIER_LINK false; a API produtiva está
true. Registrar a diferença não autoriza desligar recursos produtivos nem ampliar
silenciosamente um perfil já validado.

## Próximas provas e dependências

1. Manter a referência do candidato. Revisar esta preparação antes de incorporá-la;
   qualquer merge futuro exige novo SHA para os gates que validam a árvore.
2. Usar inventário atualizado, preservando findings reais e a distinção entre
   snapshot, prova de operação e elegibilidade de promoção.
3. Reativar Synthetic Sandbox pelo fluxo SuperAdmin/MFA, sem SQL direto; aguardar
   duas execuções naturais completas e comprovar destino humano de alerta. Em
   22/09 16:56 UTC o trial ainda expirava em 20/09 10:22 UTC; a aba pede login.
4. Conferir três backups atuais e executar restauração/upgrade, aplicação isolada,
   smoke, recuperação de infraestrutura e rollback, medindo o serviço inteiro.
5. Reconciliar o refund existente com a mesma intenção/chave; não repetir cobrança
   nem considerar HTTP 500 uma confirmação. Completar a matriz financeira com
   evidência do PSP e contabilidade do MaWall.
6. Reavaliar CI/segurança quando houver execução oficial ou uma mudança formal de
   governança com controles verificáveis. O contrato vigente não contém essa
   exceção; não se emite receipt GO enquanto os requisitos estiverem ausentes.

A [inspeção dos três backups recentes](backup-latest-three-2026-09-22.json)
confirmou manifestos válidos e HEADs coerentes para 20, 21 e 22/09. O mais recente
terminou às 06:15:51 UTC, antes da integração das três migrations novas, e todos
declaram schema 251. A inspeção fez 1 LIST, 3 GETs de manifestos e 6 HEADs;
não baixou dump, não decifrou conteúdo e não substitui três verificações de restore.

O projeto não precisa ser refeito. A prioridade é corrigir registros falsamente
antigos, resolver as falhas operacionais e demonstrar as propriedades restantes,
sem trocar ausência de evidência por um rótulo de aprovação.
