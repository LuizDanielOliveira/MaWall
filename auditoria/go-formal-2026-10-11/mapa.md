# Mapa do GO formal (11/10/2026)

Este documento lista **cada condição** do GO formal como ela existia em
`d6a68ddf` (o GO publicado em 11/10), o que ela prova, o que a satisfazia ou a
bloqueava naquele commit, e o que muda com o caminho local assinado pelo dono
desta branch. Ele serve para quem precisa avaliar se o novo caminho enfraquece
alguma coisa: cada linha diz para onde a condição foi.

Fontes lidas: `scripts/lib/release-candidate.mjs`, `scripts/lib/release-runner.mjs`,
`scripts/release-preflight.mjs`, `scripts/release-verify.mjs`,
`scripts/lib/release-rehearsal.mjs`, `.github/workflows/go-promotion.yml`,
`scripts/lib/go-promotion-*.mjs`, `scripts/create-go-workflow-artifact-manifest.mjs`,
`docs/releases/go-promotion-*.template.json`, `docs/releases/rel-00-beta-candidate.json`,
`docs/releases/full-capability-sandbox.json`, `docs/program/*`,
`services/api/src/config/release-capabilities.ts`,
`services/api/src/config/production-deploy-preflight.ts`,
`auditoria/GO-SESSAO-LOCAL-2026-10-10.md` (PR #428).

## 1. Por que o GO formal era impossível

Três motivos, independentes entre si:

1. **Bloqueios constantes.** `derivedPromotionBlockerCodes` começava sempre com
   `PROGRAM_GATES_INCONCLUSIVE` e `PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING`.
   Nenhuma prova os removia: eram literais no código. Com qualquer bloqueio o
   manifesto só aceita `NO_GO`.
2. **Raiz de confiança fora do alcance.** A promoção só existia no
   `go-promotion.yml`: token OIDC emitido dentro de um job, ambiente protegido
   `go-promotion`, verificador fixado por tag, recibo assinado por um signer
   HTTP que aceita só esse token, e 26 categorias de evidência que incluem
   `github-ci`, `github-security` (com CodeQL), pentest, campo, treinamento e
   suporte. O Actions não roda desde 28/09; a decisão de 09/10 já registrava
   que "a promoção GO continua `NO_GO` por construção".
3. **Escopo implícito.** `BLK-RELEASE-SCOPE-001` (resolução declarada, não
   observada) dizia que o escopo W1 não era observável. Sem escopo, toda parede
   contava, inclusive as de capacidades desligadas em produção (TEF, NFC-e,
   iFood, WhatsApp, segundo marketplace, IA autônoma, ajuda).

## 2. Condições do manifesto (`candidateManifestProblems` e binding)

| Condição | O que prova | Em `d6a68ddf` | No caminho local |
| --- | --- | --- | --- |
| `promotion.blockerCodes` igual ao derivado | o manifesto não esconde bloqueio | 5 bloqueios (abaixo) | mesma regra; a derivação passa a usar o escopo quando ele está na árvore |
| sem bloqueio ⇒ `PENDING_FINAL_GATES`, `promotionEligible=false`, `waivers=[]` | o manifesto nunca se declara GO | inalcançável | inalterada; o GO é o recibo assinado, nunca o manifesto |
| `FULL_CAPABILITY_SANDBOX_BLOCKED` | os 14 adaptadores do ensaio integral funcionam em sandbox | 14 adaptadores bloqueados | sai só se cada adaptador bloqueado está `OUT` do escopo ou `PRODUCTION_PROOF` com prova exigida por gate |
| `PROGRAM_GATES_INCONCLUSIVE` | os gates do programa estão fechados | constante | derivado da avaliação de G-1..G6 sobre o escopo com as provas de `evidence/go-w1/` |
| `PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING` | o Program Truth tem atestação | constante (o v4 nunca existiu) | sai quando o source declara `REPO_VERSIONED_OWNER_SIGNED`, apontando para o escopo e para a decisão, os dois na árvore |
| `RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL` | a leitura da Railway não tem achado | 8 findings | sai só se cada finding tiver explicação **mecânica** (ver §4) |
| `ROLLBACK_TARGETS_NOT_ALL_EXECUTABLE` | todo alvo de rollback é reimplantável | `synthetic-monitor` com deployment atual não reimplantável | inalterada |
| `REQUIRED_SERVICE_ABSENT` | os 11 serviços existem | não | inalterada |
| `railwayInventoryBinding` (sha256, estado, nomes obrigatórios) | o manifesto aponta o inventário exato | ok, mas inventário de 10/10 21:26 (>24 h) | inalterada |
| `migrationPolicy.baseSha` = deployment atual SUCCESS da API | a política julga só o que este deploy aplica | base `00403de6`, produção já em `d6a68ddf` | inalterada; precisa de inventário novo |
| convergência com `rollbackTargetSha` | o rollback do schema é seguro | recibo `00403de6` 7/7 | inalterada (alvo continua `00403de6` ou o próximo deploy) |
| `schemaActual` = árvore | o manifesto descreve o schema do candidato | 298, ok | inalterada |
| `betaProfile` = `BETA_PROFILE` | intenção de flags exata | ok | inalterada; o escopo exige que capacidade `IN` esteja `true` no perfil |

## 3. Fases do `release:preflight` e do `release:verify`

O preflight roda 6 fases; o verify, as mesmas e mais 46 (instalação,
contratos, suítes de API com Postgres, E2E, canários de processo, conta nova,
backup, vigia, observabilidade, imagens Docker, builds herméticos, navegadores,
identidade estrita e varreduras de segredo). Nenhuma fase mudou de critério.
Mudou só a fase `versioned-candidate-manifest`, que agora carrega o escopo da
árvore e: reprova se ele existir e for inválido; deriva os quatro bloqueios
de programa dele; e grava o resumo dos gates na evidência (`releaseScope`).

| Fase | Em `d6a68ddf` (10/10) | Observação |
| --- | --- | --- |
| `candidate-identity`, `exact-toolchain`, `clean-worktree` | PASS | — |
| `versioned-candidate-manifest` | FAIL (inventário vencido, base divergente) | precisa de inventário novo |
| `candidate-migration-policy` | não alcançada | 0 migrations em `00403de6..d6a68ddf` |
| `program-truth` | não alcançada | `check-program-truth` reprovava em `d6a68ddf`; corrigido pela PR #428 |
| demais 46 fases do verify | **nunca rodadas** em `d6a68ddf` | "a bateria de horas" (relatório da sessão local, §7.4) |

## 4. Inventário: os 8 findings de 10/10

| Finding | Serviço | Explicação mecânica possível? |
| --- | --- | --- |
| `DEPLOYMENT_SHA_DIVERGES` | `db-backup`, `db-backup-watchdog` | sim, se `git diff <sha deployado> <sha esperado> -- <watchPatterns>` for vazio; depois de `d6a68ddf` os dois foram republicados no SHA novo |
| `DEPLOYMENT_SHA_DIVERGES` | `redpanda`, `synthetic-monitor` | sim, pelo mesmo diff (eles só reconstroem quando as próprias entradas mudam) |
| `ROLLBACK_DEPLOYMENT_UNPROVEN` | `db-backup`, `db-backup-watchdog` | **não**; deve sumir na próxima captura, porque o deploy de 11/10 deu a eles um deployment anterior |
| `CURRENT_DEPLOYMENT_NOT_REDEPLOYABLE` | `synthetic-monitor` | **não**; exige ação operacional (redeploy) e nova captura |
| `VOLUME_RETAINED_WITHOUT_OWNER` | `postgres-volume-gYAq` | decisão do dono de 11/10: **cópia cifrada e apagar** (etapas `volume-copia` e `volume-desanexado`); depois a captura sai sem `--retained-volume` e o finding some |

Até 11/10 o Program Truth dizia "cinco SHAs auxiliares têm inputs declarados
iguais; isso não dispensa o gate". A diferença agora é que a igualdade de
entradas deixou de ser declarada: `deployedInputsMatch` a prova com git
(ancestralidade e diff vazio nos `watchPatterns`). Um finding sem essa prova
continua bloqueando.

## 5. O executor do Actions (`go-promotion.yml`) e o que substitui cada parte

| Parte do Actions | O que prova | Substituto local | Lacuna que fica |
| --- | --- | --- | --- |
| `workflow_dispatch` em tag `go-promotion-verifier-*`, verificador fixado | quem verifica não é o candidato | `release:verify-go` roda no clone; o verificador é código do próprio candidato, conferido por quem lê | sem separação verificador/candidato: risco residual `PROVENIENCIA_SEM_OIDC` |
| ambiente protegido `go-promotion` | aprovação humana fora do repositório | assinatura SSH do dono sobre o recibo canônico | a aprovação é de uma pessoa só (já decidido em 21/08: sem segunda identidade revisora) |
| token OIDC + signer HTTP | o recibo saiu de um runner efêmero do GitHub | `ssh-keygen -Y sign` com chave ed25519 do dono; `allowed_signers` versionado no candidato | não prova runner limpo |
| `github-ci` (jobs do `ci.yml`) | testes no SHA | atestação do gate (`gate:attest`) + `release:verify` inteiro | runner não efêmero |
| `github-security` (Semgrep, CodeQL, auditoria, segredo, SBOM, ZAP) | segurança no SHA | `security:local -- --todas` (Semgrep, segredo, auditoria, Program Truth) | **CodeQL `SEM_EQUIVALENTE_LOCAL`**, SBOM e ZAP sem executor local |
| `railway-production`/`staging` | frota lida por token | inventário autenticado vinculado ao manifesto (≤ 24 h na promoção) | staging não existe no W1 |
| `fleet`, `schema`, `config`, `smoke`, `rollback`, `backups`, `restore`, `tenant-enforce`, `payments-live`, `dlq`, `alerts` | produção real | provas `go-w1` (§6) | — |
| `pentest`, `lgpd`, `devices`, `field`, `training`, `support`, `zap`, `browser` | certificação de lançamento amplo | fora do W1 (gates G3, G4 e G6 não aplicáveis) | riscos residuais declarados no escopo |

## 6. Gates G-1 a G6

O repositório define os gates em dois lugares: o `program-truth.source.json`
(gate corrente G-1 "Program Truth", próximo G0 "Money, Data and Authority", e
o gate de cada P0) e o plano de 07/2026 (`docs/archive/2026-07/plano-mestre-execucao-2026.md`,
G0 baseline, G1 confiança e isolamento, G2 verdade operacional, G3 piloto
pago, G4 decisão estratégica). G5 e G6 só aparecem nos blockers (integrações e
ajuda; certificação). A tabela usa o gate que o Program Truth atribui a cada
P0 — o escopo não pode mover P0 de gate.

| Gate | P0 no Program Truth | No W1 | Provas exigidas |
| --- | --- | --- | --- |
| G-1 | PGM-BOOT, LEDGER, DOC-HIERARCHY, EVIDENCE, GIT-GOV | aplicável | condições da promoção (Program Truth, atestação, assinatura) |
| G0 | PAY-FINANCIAL-FLOOR, MNY-SEED, PAY-DLV-SETTLE, INV-DLV-CLOSE-HOOK, PAY-WALLET, ORD-PUBLIC-CAS, INV-NEGATIVE, RBAC-STREET | aplicável | `estornos-disposicao`, `pix-estorno-real`, `super-admin-seguro`, `conta-cliente-senha`, `mesa-qr` + `release:verify` |
| G1 | TEN-GUARD, OPS-ALERT, OPS-DLQ, OPS-BACKUP, REL-SHA, REL-ROLLBACK, CI-COVERAGE, SEC-MAPBOX | aplicável | `identidade-api`, `ledger-migrations`, `frota`, `smoke-producao`, `canario-sintetico`, `vigia-pos-release`, `backups-tres-naturais`, `backup-verify`, `restore-producao`, `ensaio-rollback`, `estornos-disposicao` |
| G2 | PILOT-JOURNEY (fora do W1) | aplicável | `escopo-producao`, `ledger-migrations`, `conciliacao-d1`, `pix-estorno-real` |
| G3, G4 | — | não aplicável | piloto pago e decisão estratégica |
| G5 | — | aplicável desde 11/10, só pela IA com provedor (Claude somente leitura) | `ia-claude-producao`, `ia-claude-avaliacao`; iFood, marketplace, WhatsApp e ajuda seguem fora |
| G6 | CERT-RELIABILITY, CERT-SECURITY, CERT-QA, CERT-CUSTOMER-OPS | não aplicável | certificação de lançamento amplo |

Em `d6a68ddf` nenhuma das provas existia em forma versionada e revalidável:
as leituras de 10/10 estão em markdown ou em `artifacts/` fora do Git, e várias
(backups no 298, restore, rollback, canário depois do release, disposição dos
estornos, super-admin, D+1, escopo) simplesmente não aconteceram. Com as
decisões do dono de 11/10 (mesa e conta por senha "Incluir no GO"; Claude "Só
leitura no GO") o catálogo passou de 15 para 19 provas: `conta-cliente-senha`
e `mesa-qr` no G0, `ia-claude-producao` e `ia-claude-avaliacao` no G5, além
das suítes do gate que o escopo nomeia para as duas capacidades e para as
paredes da IA.

## 7. Paredes (`docs/program/blockers.md`)

30 paredes, 23 abertas. A classificação W1, com motivo e prova, está em
`restaurant-os/docs/releases/release-scope-w1.json` e na decisão do escopo.
Resumo depois das decisões de 11/10: 14 `IN_SCOPE` (7 abertas:
`BLK-ACTIONS-DISABLED-001`, `BLK-DLQ-AUTH-001`, `BLK-PUBLIC-LINK-001`,
`BLK-PIX-001`, `BLK-CARD-001`, `BLK-PRIVACY-001`, `BLK-AI-CLAUDE-001`) e 16
`OUT_OF_SCOPE` (todas abertas). Classificar não fecha nenhuma.

## 8. Program Truth

| Condição | Em `d6a68ddf` | No caminho local |
| --- | --- | --- |
| âncora, frescor, autoconsistência e rederivação (`check-program-truth`) | reprovava na ponta da `main` (§8.11 do relatório de 10/10) | PR #428 reancorou; esta branch reprojeta |
| atestação do control plane v4 | `UNVERIFIED`/`UNAVAILABLE_NOT_VERSIONED` | autoridade `REPO_VERSIONED_OWNER_SIGNED`: source versionado + escopo + recibo assinado |
| escopo LIVE observável | não (`release_scope_id: null` no evaluator de 29/08) | `release-scope-w1.json`, `state: LIVE`, carregado pelo preflight |
