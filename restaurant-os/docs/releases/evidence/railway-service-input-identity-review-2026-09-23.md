# Railway: identidade por insumos de cada serviço — revisão de 23/09/2026

Candidato analisado: `cea8e2c86277fca9ff3197f3e03a2c7db9732d25`. Cálculo local em `2026-09-23T03:24:45.576Z`.

Esta revisão usa código e histórico Git. Não consulta Railway, não muda configuração, não promove release e não afirma quais artefatos estão ativos agora. Os achados do inventário continuam preservados; a correção transversal proposta abaixo não foi implementada.

## Conclusão

O inventário atual cobra igualdade entre o SHA implantado de todos os serviços e um único expectedDeploymentSha. A Railway publica por watchPatterns: um serviço sem alteração de insumos pode legitimamente continuar em um commit anterior. Desigualdade global identifica números diferentes; sozinha não comprova divergência dos insumos do build.

Isso não dispensa procedência. Código de outra branch, insumos divergentes, manifestos diferentes, identidade desconhecida, variáveis/runtime/schema incompatíveis e rollback indisponível continuam bloqueadores. Equivalência de arquivos versionados também não prova equivalência de dependências externas mutáveis ou de configuração.

## Onde a regra está aplicada

- scripts/collect-railway-inventory.mjs:43–45 exige um SHA global. Linhas 124–136 carregam os manifestos do repositoryHead; a chamada a buildRailwayInventory não fornece prova por serviço.
- scripts/lib/railway-inventory.mjs:470–480 emite DEPLOYMENT_SHA_DIVERGES sempre que currentDeployment.gitSha difere daquele SHA global.
- scripts/lib/release-candidate.mjs:1300–1330 recompõe os mesmos findings e rejeita remoções seletivas. Linhas 2450–2456 exigem novamente igualdade global quando a projeção é AUTHENTICATED_COMPLETE.
- O schema 2 valida chaves exatas em release-candidate.mjs:1037 e :1653. Acrescentar uma exceção solta ao coletor não resolve o contrato e enfraquecer apenas o validador esconderia divergências.
- services/external-watchdog/scripts/release-roster.mjs:116–171 calcula lastCommitTouchingInputs com git log --first-parent e recusa incerteza de clone raso. Atualmente cobre somente API, web e menu; uma solução para o inventário precisa abranger seus 11 serviços.
- scripts/check-deploy-contract.mjs:469–572 verifica paridade dos manifestos web/raiz; as verificações específicas dos demais serviços também protegem a cobertura mínima de watchPatterns. A prova por insumos depende desse contrato.

## Prova local no candidato CEA8

Para cada serviço abaixo, o manifesto foi lido do Git blob do próprio candidato, não de conteúdo não commitado. A lista de caminhos remove apenas a barra inicial e o sufixo /**. Foi executado git log -1 --first-parent --format=%H <candidato> -- <caminhos>, seguido de git diff --name-only <lastInputCommit> <candidato> -- <caminhos>. Todos os 11 diffs foram vazios. Isso calcula uma expectativa; não lê deployment ativo.

| Serviço | Último commit que alterou seus insumos até CEA8 | Manifesto | SHA-256 do Git blob do manifesto |
| --- | --- | --- | --- |
| `api` | `cea8e2c86277fca9ff3197f3e03a2c7db9732d25` | `deploy/railway/api/railway.json` | `ee4845be3ebd3753776a53a703e6d603bdd6557c5f6b02a91d9ef0c13fc5afc3` |
| `db-backup` | `4a38744e651579be198919149e213fc952656f70` | `deploy/railway/db-backup/railway.json` | `5c9b777e8e77dc88183d1dcf69206505135605e4f4b6ef3e758ef506fb815e96` |
| `db-backup-watchdog` | `4a38744e651579be198919149e213fc952656f70` | `deploy/railway/db-backup-watchdog/railway.json` | `989c3629042091d0a3e6c358308af9b9282d4fc9a8aac078e8f8128e46a28ca0` |
| `kafka-consumer` | `cea8e2c86277fca9ff3197f3e03a2c7db9732d25` | `deploy/railway/kafka-consumer/railway.json` | `34f51f06be45faa18077671c15976fbfe459ad911b7da531fbc86e5ef97026dc` |
| `menu` | `3cfcb5cb5cde468dd7f2ebf1946ef68f83094788` | `deploy/railway/menu/railway.json` | `32c2006b2701aa4a559e5aa94b39d626167468d99672eb3ae13f87027ff4be91` |
| `redpanda` | `4e73e054f8757ec34edaacea482c88fb1418e6cc` | `deploy/railway/redpanda/railway.json` | `6f87250e3aceabcac1f5016f30827488fb9310aaacd0bfcc45be53134aa3e968` |
| `synthetic-monitor` | `4592acbdee81241700e6c2f1cd61840a68098004` | `deploy/railway/synthetic-monitor/railway.json` | `3a3a3082abd3941c1cfe5c0f000f95463eceb151b9b5a77c3306f6ffc1bf0d7c` |
| `web` | `cea8e2c86277fca9ff3197f3e03a2c7db9732d25` | `railway.json` | `efb15c11648632aa84c0af1eaa0b8e913e775e8aa8a3a9244168c2ab4f20804e` |
| `worker` | `cea8e2c86277fca9ff3197f3e03a2c7db9732d25` | `deploy/railway/worker/railway.json` | `0dd850047ea6eab9cd47985733cbaf0867427a254f29744658b6aa6413c3a3e1` |
| `worker-analytics` | `cea8e2c86277fca9ff3197f3e03a2c7db9732d25` | `deploy/railway/worker-analytics/railway.json` | `1823d6d12bf0ddf7b41c47589e0a06f05444594871ab55b2b6cb6279a02f0b02` |
| `worker-outbound` | `cea8e2c86277fca9ff3197f3e03a2c7db9732d25` | `deploy/railway/worker-outbound/railway.json` | `b7cd090aad40910ecf1e47262dcc83a3055caf4c94c7a408f0a42bbab8195a7d` |

Os serviços web/API/quatro workers tiveram insumos alterados em CEA8. O menu tem última alteração em 3cfcb5cb. Backup, watchdog de backup, synthetic-monitor e redpanda têm histórico próprio. Um deploy posterior ao último commit de insumos também pode ser válido, desde que pertença à linha autorizada do candidato e seus insumos sejam equivalentes; não se deve exigir igualdade literal com lastInputCommit.

## Comparação histórica preservada

Snapshot: `docs/releases/evidence/railway-inventory-3cfcb5cb-2026-09-22.json`, SHA-256 dos bytes arquivados `15f559ed825d65ee3692fe2f92d5985ff90f56bc556abd444f817c40605e03b1`; capturedAt `2026-09-22T22:34:52.816Z`, expectedDeploymentSha `3cfcb5cb5cde468dd7f2ebf1946ef68f83094788`.

No snapshot histórico F há 10 findings DEPLOYMENT_SHA_DIVERGES. Para todos os 11 serviços, a revisão local comprovou: SHA observado ancestral de F; último commit de insumos incluído no SHA observado; diff vazio nos watchPatterns entre observado e F. Assim, aqueles 10 achados expressam desigualdade global, sem demonstrar drift de insumos. Eles não foram removidos nem reclassificados no JSON.

Os quatro outros achados permanecem independentes: CURRENT_DEPLOYMENT_NOT_REDEPLOYABLE e ROLLBACK_DEPLOYMENT_NOT_REDEPLOYABLE de synthetic-monitor; ROLLBACK_DEPLOYMENT_UNPROVEN de db-backup-watchdog; VOLUME_RETAINED_WITHOUT_OWNER. A presente comparação não resolve nenhum deles.

O responsável renovou o inventário canônico `docs/releases/rel-00-railway-inventory-2026-08-20.json` em 23/09 às 03:37:46.024 UTC, ancorado em CEA8, com SHA-256 `6f305e5746264639313c7dcb55e2c334296e53698fc3d03bd9b2fde294655fed`. Permanecem nove findings: cinco desigualdades globais de SHA (db-backup, db-backup-watchdog, menu, redpanda e synthetic-monitor) e os mesmos quatro problemas independentes. A prova `final-inventory-binding-cea8e2c8-2026-09-23.json` conserva `AUTHENTICATED_PARTIAL`, `NO_GO`, promoção false e waivers vazios, com as validações estruturais/binding sem erros.

Para esses cinco SHAs observados no inventário novo, esta revisão executou localmente os três checks de procedência: último commit de insumos incluído, SHA observado ancestral de CEA8 e diff vazio nos watchPatterns observado..CEA8. Todos passaram. Isso explica a desigualdade de SHA, mas não remove os findings do contrato atual. O flag preexistente que identifica o volume retido foi preservado pelo responsável; ele mantém `VOLUME_RETAINED_WITHOUT_OWNER` explícito e não constitui waiver de propriedade ou recuperação.

## Limite da sonda oficial de publicação

check-published-sha.mjs documenta o modo sem --sha nas linhas 33–42. Nesse modo, crossOriginConsistency considera watchPatterns/ancestralidade para frontends diferentes. Com --sha=CEA8, publishedShaVerdict marca qualquer frontend em outro SHA como drifted (release-identity.mjs:178–183), e releasePromotionBlockers:384–396 conserva esse bloqueio, mesmo quando a consistência por insumos é positiva. Portanto o modo com SHA global não deve ser descrito como aceitando automaticamente o menu anterior.

O comando oficial adequado à coleta por insumos é node scripts/check-published-sha.mjs --strict --timeout=15000, executado com checkout CEA8, origens explícitas e token em memória. Sem --sha, a frota prova concordância interna, mas não vínculo ao candidato: probeFleet:662–677 só compara com candidato quando expectedCommit existe. Para esta publicação, o helper preparado acrescenta verificações separadas: inputsIncluded=true nas duas origens e os cinco membros backend em CEA8. O resultado oficial, comando literal e verificações adicionais ficam registrados separadamente, sem alterar a sonda ou alegar que todos os serviços têm o mesmo SHA.

O helper `.tmp/published-sha-strict-cea8e2c8.cjs` foi executado após autorização do responsável pela publicação. O token não é argumento de processo nem arquivo; o filho recebe ambiente restrito. As duas tentativas e o diagnóstico intermediário estão preservados abaixo. Nenhuma fonte oficial foi alterada para obter o resultado.

## Sonda publicada: falha transitória preservada e convergência observada

Todos os horários são UTC em 23/09/2026. A primeira execução, iniciada às 03:35:50.812 e concluída às 03:35:54.066, retornou exit code 1. Os frontends já estavam `consistent-by-inputs` (painel CEA8, menu 3cfcb5cb), mas `/api/health/fleet` respondeu HTTP 503. O verificador oficial descarta o corpo de respostas não 2xx antes de analisar seus problemas (`scripts/check-published-sha.mjs:594–606`), portanto registrou `unreachable`. Isso não demonstra, por si só, falha de rede.

O snapshot completo já coletado pelo responsável, `final-release-observation-2026-09-23T03-36-52-654Z-cea8e2c86277fca9ff3197f3e03a2c7db9732d25.json`, esclarece o motivo: seis membros presentes, sendo dois `worker-outbound`, um em CEA8 e outro ainda em d003aede. O registro estava legível, havia um único schema e o único problema reportado era `commit-drift`; não havia `jobs-unready`. Esta investigação reutilizou essa coleta e não repetiu as leituras de banco/migrations.

Às 03:38:28.353, um único GET autenticado de diagnóstico retornou HTTP 200, `ok=true`, cinco membros em CEA8, todos com `tenantGuardMode=enforce`, sem problemas e com heartbeats entre 11,477 e 28,609 segundos. O membro outbound antigo havia desaparecido sem intervenção. O manifesto outbound define `overlapSeconds=30` e `drainingSeconds=150` (`deploy/railway/worker-outbound/railway.json:28–29`); o registro usa TTL de 90 segundos e heartbeat a cada 30 segundos (`fleet-registry.ts:53,60`), com exclusão da própria chave no encerramento limpo (`fleet-registry.service.ts:105–114`). A sequência é compatível com sobreposição/drenagem do rollout. Como a primeira coleta não preservou `seenAt` do membro antigo, não se afirma se a remoção final ocorreu pelo encerramento limpo ou pelo TTL. Nenhum membro, chave ou gate foi removido manualmente.

A segunda execução oficial, 03:38:49.031–03:38:52.962, passou com exit code 0. As três verificações adicionais passaram: modo oficial sem SHA global; insumos dos dois frontends incluídos; exatamente cinco membros backend em CEA8. O resultado comprova a identidade publicada nessa janela, não disponibilidade futura nem promoção GO. Ele não elimina os achados independentes do inventário ou os bloqueadores de lançamento.

Artefatos preservados byte a byte em `docs/releases/evidence/`:

| Arquivo | SHA-256 |
| --- | --- |
| `published-sha-strict-cea8e2c8-2026-09-23T03-35-54-064Z-6e669e63.json` | `2c0af67bd9925d689fdb811318f3ddfc9c4aa64f03955ba51b448701f00eb67d` |
| `published-sha-strict-cea8e2c8-2026-09-23T03-35-54-064Z-6e669e63.stdout.log` | `aa72ca4d4ec296a1b9d734115e59433b973c79fa82ab6293ee0a803e6e220a2f` |
| `published-sha-strict-cea8e2c8-2026-09-23T03-35-54-064Z-6e669e63.stderr.log` | `2bf072aa8d34f5fa7ca3528db4a03873d9c36570419d09b13ce2d4f66e7fc7c9` |
| `fleet-readonly-diagnostic-2026-09-23T03-38-28-353Z.json` | `2de05284a6afaddddccbbb18a9c2797c9996c258e6d3289ccc7f38ed6961562a` |
| `published-sha-strict-cea8e2c8-2026-09-23T03-38-52-959Z-e1e0c08d.json` | `93574883cceebb6a99d8dcffc00d41e25b56edcd8fe26da27161950e24a5c339` |
| `published-sha-strict-cea8e2c8-2026-09-23T03-38-52-959Z-e1e0c08d.stdout.log` | `0a58d3d5940a1686c97e0131cbeadef9abccfc53db9dcc0b5a7e2c35ba65ae0d` |
| `published-sha-strict-cea8e2c8-2026-09-23T03-38-52-959Z-e1e0c08d.stderr.log` | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |

O hash `officialProbeSha256` nos recibos refere-se aos bytes executados no checkout Windows; a tabela de código ao final usa os Git blobs. O helper conferiu igualdade do conteúdo após apenas normalizar CRLF/LF antes da execução. A diferença desses hashes não representa alteração de código.

Os sete artefatos acima foram copiados sem transformação; todos têm LF, zero CRLF e zero CR isolado (o stderr da segunda execução é vazio). Regras específicas `text eol=lf` em `.gitattributes` mantêm os bytes no Git/checkout. Os quatro `.log` são ignorados pela regra global existente e precisam ser adicionados explicitamente com `git add -f` pelo responsável pelo commit.

## Correção proposta, ainda não implementada

1. Acrescentar contrato versionado de procedência por serviço (preferencialmente schema 3, mantendo leitura histórica rígida do v2). Preservar o SHA candidato global como âncora, não como exigência de rebuild universal.
2. No coletor, resolver do Git do candidato o caminho/hash do manifesto, watchPatterns normalizados e seu hash, lastInputCommit e SHA implantado obtido da fonte autenticada. Exigir lastInputCommit ancestral do implantado, implantado ancestral do candidato e diff vazio dos insumos implantado..candidato. Incluir a árvore de insumos ou sua impressão canônica para reprodução.
3. Compartilhar um classificador puro entre projeção e validador. O gate de promoção recompõe a prova pelo Git; não basta confiar em booleanos salvos ou aceitar um mapa manual que declare expectedSha=actualSha. Manifesto/padrões ilegíveis, commit desconhecido, limite raso e branch inesperada produzem bloqueio explícito.
4. Generalizar o cálculo por serviço sem unir arbitrariamente watchPatterns de API/workers. Ler manifestos fixados ao candidato, preservando a paridade do manifesto raiz do web. Para artefato retido sem SHA, usar política explícita de imagem/digest/manifesto; não inventar commit.
5. Manter todos os gates de fonte, manifest drift efetivo, current/latest, buildOnly, cron, instâncias/replicas, rollback, redeploy, volumes, configurações e schema. Nada nesta proposta cria waiver ou promoção automática.

Testes mínimos: alteração apenas em docs/menu permite backend anterior provado; alteração em API/pacote/lockfile/Dockerfile/manifesto bloqueia serviço velho; merge first-parent e deploy posterior ao lastInputCommit mas ancestral do candidato passam; deploy futuro/divergente, clone raso e padrões incompletos falham; prova adulterada e remoção seletiva de finding falham; demais findings operacionais permanecem; fixtures v2 históricas não são reinterpretadas.

## Hashes do código revisado

SHA-256 calculado sobre bytes de Git blobs em CEA8 (não sobre conversões de quebra de linha do checkout).

| Fonte | SHA-256 |
| --- | --- |
| `scripts/collect-railway-inventory.mjs` | `ca3de9a54f227bbac89f08e5d89886259cc5e205e60f0538a6ce05dfdc6bfdd5` |
| `scripts/lib/railway-inventory.mjs` | `92ddcae4dae125592873d7a4ec51f3efb6ea615b037585bb61ec1446c882f9ea` |
| `scripts/lib/release-candidate.mjs` | `b5b578f4d335cc1f98a8ed70f7f93cdc3acb4679e7d32a1bfccde8b235a3fa9c` |
| `scripts/lib/release-identity.mjs` | `c52729f27ca65cc597e5d195bddfabdba18c39a4681634eb5cbf165216b1e64c` |
| `scripts/check-published-sha.mjs` | `64cb90c5c0db7d44cc36a3de21df03ab1afdaa01c87cf1a0562d668a21ab7e1c` |
| `services/external-watchdog/scripts/release-roster.mjs` | `fd0bb9d14f96841a4ea6f1756ba59d4a174bff3131203b60c51e670eb72104d6` |

Nenhuma alteração no coletor, contrato, runtime ou produção foi feita por esta revisão.
