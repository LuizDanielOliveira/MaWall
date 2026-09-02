# GO-TOOL-01 — tracker de evidência local — 2026-09-01

## Identidade e decisão

| Campo                                  | Valor                                                                                                                            |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Estado                                 | `IMPLEMENTED / PR_PENDING_FINAL_CI / NO_GO`                                                                                      |
| Escopo implementado                    | workflow protegido, verificador autenticado fail-closed, signer OIDC sign-only, receipt schema 4 e verificador offline           |
| Runtime protegido do gate final        | `VERSIONED / ACTIVATION_NOT_CONFIGURED / NOT_RUN`                                                                                |
| Branch                                 | `codex/go-tool-01-promotion-gate`, rebaseada sobre `main@ea370077...`                                                            |
| Base HEAD do instrumento               | `ea370077af4c2c082c9949ee7c213ee47a466737`; árvore `ace6ff10cc314d1aa5b27a8eb276809189e8a604`                                    |
| Candidate SHA do instrumento           | atribuído pelo commit final desta evidência e depois exigido, sem substituição, nos checks do PR #160                            |
| Release já promovido em production     | `ea370077af4c2c082c9949ee7c213ee47a466737`; sete serviços `SUCCESS`, mesmo SHA, rollback N-1 disponível                          |
| PR                                     | `#160`; ainda aberto no instante deste snapshot; merge permitido somente após CI/security integrais verdes na cabeça final exata |
| Receipt GO                             | `ABSENT`; `promotionEligible=false` permanece obrigatório                                                                        |
| Baseline autoritativa                  | arquivo externo fornecido pelo usuário: `MaWall_Auditoria_GO_2026-09-01.md`                                                      |
| SHA-256 verificado da baseline         | `e5ecbee9c384a0516f3322e059f478ba26df3bf945eb5259efebeca17409c4a3`                                                               |
| Merge do pré-requisito                 | PR #161 mergeado em `ea370077...`; o PR #160 ainda aguarda a catraca final                                                       |
| Deploy do pré-requisito                | concluído; API, três workers, consumer, admin e storefront em `ea370077...`                                                      |
| Pix obrigatório e preservado ligado    | `true`                                                                                                                           |
| Cartão obrigatório e preservado ligado | `true`                                                                                                                           |

`IMPLEMENTED` é o estado do instrumento, não a decisão de lançamento. O
executor ainda não foi ativado com environment, raízes, credenciais e signer
reais, e nenhum receipt assinado foi emitido. O pré-requisito de release passou
CI/security same-SHA e foi promovido; isso não autoriza `promotionEligible:
true` nem reaproveitamento da evidência para a cabeça final do PR #160.

## Inspeção de main e produção anterior às mudanças

Este snapshot foi coletado em modo read-only antes da primeira edição. Ele é
`CONTEXT_ONLY`: está ligado no máximo à base `7bbdf62f`, nunca ao candidate SHA
ainda inexistente e nunca pode ser reutilizado como evidence GO.

| Superfície                            | Observado antes das mudanças                                                                                                               | Classificação               |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------- |
| `origin/main` e API GitHub de `main`  | `7bbdf62fc47e5c38bc43394156aa43cd3db73a98`                                                                                                 | base confirmada             |
| CI same-SHA                           | run `33523702806`, falho; Program Truth e `INT-CURSOR-001` falharam; lanes foram puladas; zero artifacts                                   | `FAILED / NOT_GO_EVIDENCE`  |
| Security same-SHA                     | run `33523702811`; somente Semgrep efetivo, demais lanes puladas; zero artifacts                                                           | `PARTIAL / NOT_GO_EVIDENCE` |
| Checks obrigatórios                   | somente Static e Semgrep; scans/lane integral e proteção esperada não comprovados                                                          | `INSUFFICIENT`              |
| Production menu                       | release `7bbdf62f...`                                                                                                                      | contextual                  |
| Production admin/API/workers/consumer | release `ab500042...`                                                                                                                      | `RELEASE_IDENTITY_DIVERGED` |
| API production                        | versão `ab500042...`; migration head `20260830120000_a_purga_sem_tenant_e_os_indices_que_a_sustentam`; schema `sha256:b56935ab3f563a79...` | contextual, outro SHA       |
| Fleet/config production               | frota viva, mas split de release e drift em `PUBLIC_DELIVERY`/`PUBLIC_ADDRESS_MAP`                                                         | `DIVERGED`                  |
| Staging Railway                       | environment canônico não observado                                                                                                         | `ABSENT`                    |
| Backup/restore/rollback               | execução automática, restore e alvo N-1 não comprovados                                                                                    | `UNPROVEN`                  |
| Synthetic/FIELD/payments-live         | cadeia same-SHA de produção não comprovada                                                                                                 | `UNPROVEN`                  |

Não houve mutação de produção, restart, rollback, migration, deploy ou merge
durante essa inspeção.

Um segundo snapshot read-only reproduzível foi coletado antes de qualquer
merge/deploy e está no log local, com timestamps UTC, comandos/URLs, projeções
sanitizadas e SHA-256 dos bytes. Ele reconfirmou `main/menu=7bbdf62f...` e
`admin=ab500042...`; permanece `CONTEXT_ONLY`, não evidence GO.

Uma leitura adicional read-only está em
`docs/releases/evidence/go-tool-01-production-preflight-2026-09-02.json`,
SHA-256 `c03546474b1e552c6f2a0f554a1a9889eba6f4c9eb6389eee87257141af58ec3`.
Ela preserva `PUBLIC_PIX_ONLINE=true` e `PUBLIC_CARD_ONLINE=true`, mas registra
release divergence, staging ausente, `reconcileExplicit=false` porque
`PAYMENT_RECONCILE_ENABLED` não está definido literalmente como `true`, cartão
sem settlement nos últimos 30 dias, um Pix pendente há 182 horas e recovery não
ligado ao candidate SHA. O artifact é `BLOCKED / CONTEXT_ONLY`: não houve
mutação e ele não satisfaz `config`, `payments-live`, restore ou same-SHA.

## Promoção controlada do pré-requisito em produção

O PR #161 corrigiu a baseline exata, as fixtures e os advisories sem alterar
migrations. Ele foi mergeado em `ea370077af4c2c082c9949ee7c213ee47a466737`
após CI e workflows de segurança `SUCCESS` na cabeça pré-merge. No SHA exato de
`main`, o CI
[33584342270](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33584342270)
terminou `SUCCESS`, incluindo Full CI, build, 8/8 shards Chromium e agregação de
356 casos; security
[33584344597](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33584344597)
terminou `SUCCESS` para audit, Semgrep, SPDX, a ação ZAP então não bloqueante e
secret scan. A releitura posterior do report ZAP encontrou zero `FAIL` e sete
`WARN`; portanto, o `SUCCESS` histórico prova conclusão do workflow, não “ZAP
verde”. CodeQL ficou `SKIPPED` porque GitHub Code Security não está habilitado.
Ambos permanecem gaps explícitos de `GO-TOOL-07`, nunca convertidos em PASS.

Antes do deploy, a execução extraordinária de backup
`c7d26724-57fc-476d-a552-53d8f1fc7a86` terminou `EXITED` com um único
`backup_started` e um único `backup_committed`. O manifesto do backup
`2a75be7d-1cff-4d51-82fb-42e5c82bfb4c` foi reaberto no R2 e passou schema,
digests financeiros, metadata, freshness e HEAD do ciphertext. Essa foi uma
verificação rasa; o restore profundo PG18/RPO/RTO permanece o drill separado e
versionado. Nenhuma dessas duas provas é apresentada como restore profundo do
backup extraordinário.

Os sete serviços foram promovidos serialmente para `ea370077...`, todos
terminaram `SUCCESS`, não estão parados e têm rollback N-1 exato disponível.
Depois da substituição, os alvos N-1 aparecem honestamente como
`REMOVED/stopped`, mas o control plane autenticado ainda reporta
`canRollback=true` e `canRedeploy=true` para cada um. API, admin e storefront
respondem com o mesmo SHA; a frota tem os cinco papéis, `ok=true`, zero
problems, migration/schema inalterados e lags de scheduler em zero. O output
sanitizado do smoke canônico foi persistido com digest; seu PASS cobre somente
API, admin e menu. Fleet, synthetic e browser permanecem explicitamente não
medidos por aquele runner. O security pós-deploy
[33588135295](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33588135295)
também terminou `SUCCESS` no mesmo SHA para audit, Semgrep, SPDX, a ação ZAP
então não bloqueante e secret scan; o report ZAP tinha zero `FAIL` e sete
`WARN`. CodeQL continuou explicitamente pulado. Nenhum desses dois fatos é
declarado como fechamento do `GO-TOOL-07`.

### Desvio observado e resolvido

O rollout serial causou uma janela real de versões misturadas: o watchdog
emitiu `RELEASE_IDENTITY_DIVERGED` e `HTTP_UNAVAILABLE`, enquanto `/ready` e
`/fleet` falharam fechado com HTTP 503 por frota mista e lag transitório do
outbox. A API continuou alcançável. Às `2026-09-02T03:35:11.144Z`, os cinco
papéis de backend estavam somente em `ea370077...`, `/ready` e `/fleet`
voltaram a 200, o registro N-1 expirou por TTL e os lags voltaram a zero. Não foi
necessário rollback. Este desvio foi causado por esta promoção e não é omitido
da evidence.

A observação começou após a convergência dos sete serviços e terminou depois de
`1949 s`, ultrapassando os 30 minutos exigidos. Nesse intervalo, os logs HTTP
dos deployments exatos registraram zero 5xx: 63 requests na API, 58 no admin e
11 no storefront. Após a resolução, o log do watchdog não registrou nova
ocorrência de `RELEASE_IDENTITY_DIVERGED` nem `HTTP_UNAVAILABLE`. O autodeploy,
pausado durante a promoção, foi restaurado nos sete serviços e a releitura
confirmou que isso não disparou novo deployment.

Os registros sanitizados estão em
`docs/releases/evidence/go-tool-01-production-promotion-2026-09-02.json`,
`docs/releases/evidence/go-tool-01-production-final-state-2026-09-02.json` e
`docs/releases/evidence/go-tool-01-production-smoke-2026-09-02.json`. Pix e
cartão permaneceram ligados em todo o procedimento.

## Superfície realmente implementada

### Executor protegido activation-ready

`.github/workflows/go-promotion.yml` é somente `workflow_dispatch`, serializado
e protegido pelo environment `go-promotion`. Ele valida o candidate
SHA/release/key/digest, faz checkouts separados e sem credencial persistida e
prende o verificador às repo vars `GO_PROMOTION_VERIFIER_REF` (tag dedicado) e
`GO_PROMOTION_VERIFIER_SHA` SHA40. O dispatch só é aceito quando
`github.ref` é o tag confiável, `github.sha == github.workflow_sha` é o SHA do
verificador e o candidate SHA é distinto. Somente
`verifier/restaurant-os/scripts/run-go-promotion.mjs` é chamado na etapa com
secrets; nenhum script/binário/hook/action do candidato é executado.

O runner abre os bytes content-addressed do request no R2, exige raízes
públicas canônicas por Base64/JCS ou ref R2, cria leitores GitHub/R2/Railway,
usa signer HTTPS sign-only autenticado por GitHub OIDC e revalida o receipt com
a keyring pública. Chave privada nunca entra no runner. A decisão começa
`NO_GO`; failure codes não refletem body, token ou Authorization. Decision e
receipt são attempt-scoped e enviados com `always()`, mas o step só termina
verde depois de receipt válido. Nenhuma execução remota desse workflow foi
usada como prova nesta entrega.

O verifier continua com working tree no SHA/tag confiável; seu object database
contém o commit candidato somente para leitura pelo código confiável. O runner
exige esse objeto antes de criar leitores externos. O signer recusa solicitar
OIDC se o audience não for exatamente a origin HTTPS do endpoint, fechando a
troca cross-origin/replay do bearer contra o signer real.

### CLI e bibliotecas

O verificador é invocado diretamente por `node scripts/go-promotion.mjs verify`,
sem alterar `restaurant-os/package.json` nem disparar deploys Railway por um
comando estritamente operacional. O CLI aceita apenas
`verify`; `collect`, `issue`, `sign`, ausência de comando ou argumento de fonte
/assinatura falham antes de ler credenciais.

As bibliotecas locais implementam contratos de request, trust policy, política
Railway, 26 categorias, cinco aprovações, atestação/receipt Ed25519, R2
content-addressed, same-SHA, run/attempt, freshness e cruzamentos de
backup/restore/rollback/payments. O gate de receipt recebe somente um adaptador
assíncrono `{ sign }`, rejeita material privado, resposta síncrona/thenable,
envelope malformado, identidade ou digest divergente e verifica a assinatura
imediatamente na keyring pública. O helper local com chave privada é
explicitamente test-only, exige opt-in e não é importado pelo gate. Isso ainda é
prova local, não ativação externa: somente o checkout do verificador fixado pode
receber tokens Railway/R2/GitHub, e nunca recebe chave privada de assinatura.

Os producers locais de CI/security agora criam um
`go-artifact-manifest.json` canônico JCS+LF usando o mesmo builder exportado pelo
verificador. Dist web, oito shards Chromium (quatro por tema), agregado de 356
casos, SPDX e ZAP são reempacotados em staging isolado e presos a run/attempt/SHA, claims, bytes,
tamanho e SHA-256 de cada payload. O sidecar não entra no runtime web. Isso
fecha o contrato local de produção de artifacts, mas não substitui uma execução
GitHub integral e bem-sucedida no candidate SHA final.

### Templates

Os três templates contêm placeholders; o request ainda tem `testOnly: true`.
Eles são JSON de referência, não evidence, raiz de confiança ou input
promovível.

## Controles locais do contrato

| Controle             | Contrato local                                                                                                                                                                                                                                                                                                                |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Receipt              | schema 4 fail-closed, Ed25519 via signer assíncrono sign-only sem chave privada no gate, resposta e assinatura imediatamente verificadas na keyring pública, request ref/SHA-256 preso aos bytes reabertos, 26 categorias ordenadas, cinco papéis distintos, zero blockers, validade máxima de uma hora; schema 3 é rejeitado |
| Evidence operacional | schema 3, Ed25519, `workflowRunId` + `workflowRunAttempt`, janela máxima de 24 h e artifact `go-evidence-*` preso ao object digest/run/attempt                                                                                                                                                                                |
| GitHub CI/security   | run manual, `main`, SHA exato, attempt exato, jobs completos e artifacts canônicos, não vazios, não expirados e recentes                                                                                                                                                                                                      |
| Main                 | ref exata e contrato de proteção por PR/checks, sem force-push/delete                                                                                                                                                                                                                                                         |
| Trust roots          | trust policy schema 2 prende evidence keyring, receipt keyring e política Railway por digest                                                                                                                                                                                                                                  |
| Railway              | política fecha project/environment/service/instance UUIDs de production e staging; 11 serviços + PostgreSQL/Redis                                                                                                                                                                                                             |
| Backups/restore      | três backups automáticos distintos; restore prende backup/manifest/ciphertext, PG18, migration, RPO/RTO e o SHA-256 completo ao `datamodelFingerprint` do manifesto                                                                                                                                                           |
| Rollback             | owner `OPERATIONS`, dez deployments N-1 exatos, distintos e diferentes da production corrente                                                                                                                                                                                                                                 |
| Checkout             | working tree limpa antes/depois, HEAD/tree estáveis e leitura de Program Truth/manifesto/workflows diretamente dos blobs do commit candidato                                                                                                                                                                                  |
| Payments             | config MP por filial + flags reais; Pix/cartão em BRL, valores/taxas/settlement/refund, 3DS, reconcile, replays, 5xx, chargeback e provas ref+hash de jobs/outbox/DLQ/alerta/ACK                                                                                                                                              |
| Segurança            | ZAP production passivo + staging autenticado com reports/inventários; pentest independente com reports/escopo; Medium somente com owner, aceite, prazo e ref+hash                                                                                                                                                             |
| Verificação offline  | receipt + quatro arquivos públicos; assinatura/identidade do signer, aprovadores, SHA/release/repository, janelas, claims assinadas e IDs Railway de project/environment/11 serviços; não reabre fontes, atestações, instance IDs ou PostgreSQL/Redis                                                                         |

## Bloqueadores atuais

1. `GO_TOOL_01_PR_FINAL_SHA_UNCERTIFIED`: a cabeça rebaseada ainda mudará ao
   receber esta evidence. CI, security e todos os producers precisam terminar
   verdes no SHA remoto final do PR #160; nenhuma rodada histórica ou do
   pré-requisito `ea370077...` substitui essa catraca.
2. `GO_PROMOTION_SIGNER_NOT_BOOTSTRAPPED`: URL/audience de mesma origin,
   política OIDC exact-SHA/ref/environment/run-attempt, proteção one-shot contra
   replay e KMS/HSM/App externo com chave não exportável ainda não têm
   configuração e prova externa.
3. `GO_PROMOTION_EXTERNAL_READ_SCOPE_UNPROVEN`: os tokens Railway distintos, a
   credencial GitHub read-only e o acesso R2 GET-only ainda não foram ativados e
   comprovados para este gate.
4. `GO_PROMOTION_VERIFIER_TRUST_NOT_ACTIVATED`: o isolamento está implementado
   localmente, mas tag `GO_PROMOTION_VERIFIER_REF`,
   `GO_PROMOTION_VERIFIER_SHA`, ruleset anti-update/delete, CI verde desse SHA e
   environment `go-promotion` limitado exclusivamente ao tag (antes da liberação
   de secrets), com required reviewers e sem bypass, ainda não têm prova externa.
5. O leitor reabre o archive GitHub attempt-scoped e valida bytes/digest; refs
   filhos dentro de payloads só são aceitáveis quando seus bytes também forem
   materializados pelo producer no artifact coberto. Nenhuma cadeia real foi
   comprovada.
6. `GO_PROMOTION_PRODUCERS_NOT_BOOTSTRAPPED`: CI/security materializam sidecars
   canônicos no código e um ZIP dist real passou pelo parser/verificador local.
   Ainda faltam os artifacts autenticados dos producers na cabeça final do PR e
   as demais 22 categorias operacionais continuam sem cadeia real.
7. As quatro raízes públicas JCS/Base64 ou content-addressed, a versão/digest da
   Railway CLI e todos os secrets/vars de ativação ainda não têm prova externa.
8. Program Truth conservador passa sua verificação local contra `7bbdf62f...`,
   mas ainda não existe check integral verde na cabeça final do instrumento; o
   PASS local não promove o gate. A projeção automatizada pertence ao
   `GO-TOOL-02` e não foi iniciada nesta entrega.
9. Manifesto canônico continua `NO_GO` e não está ligado ao candidate SHA deste
   gate.
10. Production convergiu para `ea370077...`; a observação de 1949 s terminou
    sem novo 5xx/divergência e o autodeploy foi restaurado nos sete serviços,
    com backup, restore anterior, rollback e smoke limitado documentados.
    Staging, payments-live same-SHA, demais categorias operacionais e cinco
    aprovações continuam ausentes ou não comprovados. O preflight sanitizado
    confirma Pix/cartão ligados, mas também
    `PAYMENT_RECONCILE_ENABLED_NOT_EXPLICIT_TRUE`, cartão sem settlement em 30
    dias e Pix pendente há 182 horas; isso é blocker, não PASS de pagamentos.
11. Não existe `evidenceDigest` aprovado, receipt real ou verificação offline
    possível.

Qualquer um desses itens basta para manter `NO_GO`.

## Program Truth e manifesto

Program Truth foi reancorado conservadoramente à base `7bbdf62f...` no bloco
documental concorrente desta entrega; ele não promove contagem, capability nem
prova histórica e continua `NO_GO`. O check local voltou a passar após o rebase;
a cabeça final do PR ainda exige checks same-SHA. A projeção determinística dos
três documentos é o escopo explícito do `GO-TOOL-02` e não foi implementada nem
iniciada aqui. O manifesto permanece honestamente com
`promotion.decision=NO_GO` e `promotionEligible=false`.

Alteração futura de código, workflow, configuração, migration, Program Truth
ou fingerprint cria novo candidate SHA e reinicia a ordem 1 da baseline.

## Validação local

| Verificação                                    | Runtime                       | Resultado                                                                                                                                                                             |
| ---------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `go-promotion-*` + `strict-zip` pré-revisão P1 | Node `22.23.1`, pnpm `11.9.0` | `157/157 PASS`, zero skip/failure; snapshot histórico anterior ao parser ZAP estrito                                                                                                  |
| executor activation-ready focado               | Node `22.23.1`                | `26/26 PASS`; cobre JCS/Base64/ref, digest adversarial, log redaction, signer OIDC, isolamento candidato/verificador e artifact attempt-scoped                                        |
| producers/manifests focado                     | Node `22.23.1`                | `17/17 PASS`; dist, shards, agregado de 356 casos, SPDX, ZAP e contratos de workflows                                                                                                 |
| syntax check dos módulos novos                 | Node `22.23.1`                | `11/11 PASS`                                                                                                                                                                          |
| build web candidato                            | Node `22.23.1`, pnpm `11.9.0` | `PASS`; Vite processou 3098 módulos e gerou PWA usando `APP_GIT_SHA=423151...` e `RELEASE_CANDIDATE=true`                                                                             |
| ZIP dist real + manifesto                      | Node `22.23.1`                | `VERIFIED`; 255 payloads/256 entradas, digest `982a66e5596f4ec55a0a909f74381adcbb3ea28a32955f5607c139c0df061e41`                                                                      |
| JSON dos templates/preflight                   | PowerShell JSON parser        | `4/4 PASS`                                                                                                                                                                            |
| YAML/format/actionlint                         | Prettier/actionlint `1.7.12`  | `PASS`; actionlint oficial, asset Windows com checksum validado, `EXIT 0` nos quatro workflows atuais                                                                                 |
| Program Truth                                  | Node `22.23.1`                | `PASS` local; âncora `7bbdf62f`, frescor, contagens e rederivação OK; ainda exige CI same-SHA final                                                                                   |
| suíte GO após rebase                           | Node `22.23.1`                | `157/157 PASS`, zero skip/failure, na árvore rebaseada sobre `main@ea370077...`                                                                                                       |
| actionlint após rebase                         | actionlint `1.7.12`           | `PASS` nos workflows da cabeça rebaseada                                                                                                                                              |
| watchdog unit                                  | Node `22.23.1`, pnpm `11.9.0` | `155/155 PASS`                                                                                                                                                                        |
| watchdog runtime                               | Vitest/Workers                | duas execuções falharam por timeout; uma posterior passou `4/4`; boundary intermitente, não certificada                                                                               |
| recovery/release após remediação               | Node `22.23.1`, pnpm `11.9.0` | `442/442 PASS`; inclui `99/99` GO e a fixture Git/checkout `8/8`                                                                                                                      |
| recovery/release após P1 final                 | Node `22.23.1`, pnpm `11.9.0` | `511/511 PASS`, zero fail/cancel/skip/todo; inclui raw ZAP, cross-hash, workflows CI/security pinados e data descriptor estrito                                                       |
| gate local obrigatório                         | Node `22.23.1`, pnpm `11.9.0` | `INCONCLUSIVE`: 26 etapas concluídas e `6592/6592` unit API, mas Jest não encerrou; interrupção manual, exit `1`                                                                      |
| primeiro CI remoto same-SHA                    | GitHub                        | run `33569383591`, attempt `1`, SHA `dc92a07...`: `FAILURE`; sete fixtures Linux falharam; zero artifacts                                                                             |
| primeiro security same-SHA                     | GitHub                        | run `33569383625`, attempt `1`, SHA `dc92a07...`: `FAILURE`; audit com quatro `high` (uma ignorada); zero artifacts                                                                   |
| segundo CI remoto same-SHA                     | GitHub                        | run `33571228463`, attempt `1`, SHA `6347ff20...`: `SUCCESS`; static/database/integration verdes, lanes Chromium puladas pelo classificador; zero artifacts                           |
| segundo security same-SHA                      | GitHub                        | run `33571227727`, attempt `1`, SHA `6347ff20...`: `FAILURE`; mesmo audit `high`; ZAP/secret scan/SBOM/CodeQL pulados; zero artifacts                                                 |
| pré-requisito pós-merge                        | GitHub                        | CI `33584342270` e security `33584344597`: `SUCCESS` no SHA `ea370077...`; 8/8 Chromium e agregado 356; ZAP então não bloqueante; CodeQL pulado                                       |
| security pós-deploy                            | GitHub                        | run `33588135295`: `SUCCESS` no SHA produtivo `ea370077...`; ZAP reportou zero `FAIL` e sete `WARN`, mas a ação então não bloqueava; CodeQL pulado                                    |
| primeira cabeça final candidata                | GitHub                        | security `33590430440`, SHA `a56ab55e...`: secret scan `FAILURE`, zero verified e um URI unknown de fixtures negativas; SHA inelegível e remediado sem allowlist                      |
| remediação final local                         | Node `22.23.1`                | primeira suíte `156/157` por `ENOTEMPTY` no cleanup temporário Windows; repetição focada `4/4` e integral `157/157`, sem skip/failure                                                 |
| scan local do histórico                        | TruffleHog `3.95.2`           | `bf28f261...` ainda encontrou o URI no commit anterior e saiu `183`; branch condensada sobre `ea370077...`, sem allowlist; nova cabeça exige scan limpo                               |
| primeiro ZAP bloqueante final                  | GitHub                        | run `33591152462`, SHA `fde34f66...`: audit/Semgrep/SPDX/secret verdes; ZAP falhou com zero `FAIL` e sete `WARN`; producer semântico não executou                                     |
| revisão P1 da cabeça `b6f8742b`                | revisão adversarial           | encontrou autorrecusa de `fail_action:false` e confusão entre severidade e confidence; CI `33591573103` e security `33591573171`/`33591613599` cancelados como obsoletos              |
| remediação P1 ZAP local                        | Node `22.23.1`                | parser estrito compartilhado, workflow security inteiro pinado, raw/semântico cross-hash e cleanup Windows com retry; producer `5/5`, suíte intermediária `163/163`                   |
| reabertura ZAP raw autenticada                 | GitHub + Node `22.23.1`       | primeira tentativa revelou data descriptor real e falhou fechada; após parser estrito, artifact `9831815489` reabriu `sha256:32dced73...`, report `23d530ce...`, C0/H0/M4/L2/I6       |
| revisão e primeiro pin P1 do CI                | revisão adversarial + Node 22 | workflow CI inteiro pinado; primeira rodada focal `9/11` expôs a exceção informativa canônica, repetição `11/11`; suíte intermediária `164/164`, zero skip/failure                    |
| CI verde com artifact cross-SHA                | GitHub                        | run `33593445798`, head `976d0c06...`, 12/12 jobs verdes; artifact `9833103476` reabriu `candidateSha/sourceSha=b78606e1...` do merge sintético; run inelegível, sem merge            |
| primeira remediação de identidade CI/security  | Node `22.23.1` + actionlint   | todos os checkouts/manifestos usam o SHA canônico do evento; base exato materializado; pins então `af40f9ad...`/`b00df8ce...`; GO `165/165`, recovery `512/512`, actionlint verde     |
| revisão runtime do shard                       | revisão independente + GitHub | `2038f365...`: CI `33596278053` cancelado ao detectar fallback interno para `GITHUB_SHA`; security `33596278027`/`33596316692` coerentes nesse SHA, mas históricos após nova correção |
| binding interno final dos shards               | Node `22.23.1` + actionlint   | `BROWSER_QUALITY_SOURCE_SHA` agora recebe o candidato canônico; pin CI `a56c34d6...`; nova CI/security integral same-SHA obrigatória                                                  |
| cabeça final do instrumento                    | GitHub                        | `PENDING`; deve ser criada após esta evidence e não pode reutilizar os runs de `ea370077...`                                                                                          |
| workflow GO remoto                             | GitHub                        | `NOT_RUN`; executor activation-ready, mas environment/vars/secrets/signer não comprovados; decisão permanece `NO_GO`                                                                  |

Teste local não substitui CI, produção, restore, rollback, payments-live, FIELD
ou receipt.

## Artefatos documentais

| Artefato                                                                   | Papel                                                    | SHA-256                                                            |
| -------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------ |
| `docs/runbooks/go-promotion.md`                                            | arquitetura segura, contrato e bootstrap externo         | não autorreferenciado                                              |
| `docs/releases/evidence/go-tool-01-local-validation-2026-09-01.md`         | log local não promovível com comandos, exits e critérios | `6c05637c9414fa5c9e1eb78fc2a6432b12117fd2e56aee4d2791e916f48b38ef` |
| `docs/releases/evidence/go-tool-01-production-preflight-2026-09-02.json`   | snapshot production read-only e sanitizado, bloqueado    | `c03546474b1e552c6f2a0f554a1a9889eba6f4c9eb6389eee87257141af58ec3` |
| `docs/releases/evidence/go-tool-01-production-smoke-2026-09-02.json`       | smoke sanitizado; PASS apenas nas superfícies medidas    | `5c67bffdfa6b9e8b0880c125eb7f2babe4629e694c466160f7eeb224a39f595c` |
| `docs/releases/evidence/go-tool-01-production-final-state-2026-09-02.json` | control plane, observação, rollback e autodeploy finais  | `73d21b6025ef9e434ff84d26a6adbdd3aeb1a175c243d9cb14edb1f2a4bad91a` |
| `docs/releases/evidence/go-tool-01-production-promotion-2026-09-02.json`   | resumo operacional fechado; não é receipt GO             | `83900db5fc6e17b93a52a0051e9ba7869b73f7723ba51379defb0a9defc5afbc` |
| `docs/releases/go-promotion-request.template.json`                         | request schema 1 deliberadamente não promovível          | `fdc50e9863b28ec051712e31d2ca75611162650ef8e9a5ce295d8c030ad61de8` |
| `docs/releases/go-promotion-trust-policy.template.json`                    | trust policy schema 2 com placeholders                   | `c9ebefc83bb72cf4dd6455d87d9d2eda7f42e6720af22383395cc072beb8a995` |
| `docs/releases/go-promotion-railway-identity.template.json`                | política Railway schema 1 com todos os UUIDs explícitos  | `5d461353a944024e03066ecfbd77b89a1a75361dfc952ae3c554eedfb6615178` |

## Registro mínimo do gate

| Campo obrigatório           | Registro atual                                                                                                                                                                                                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ID do gate                  | `GO-TOOL-01`                                                                                                                                                                                                                                                          |
| Owner e backup              | `UNASSIGNED`; obrigatório antes da ativação protegida                                                                                                                                                                                                                 |
| SHA/release/deployment IDs  | base rebaseada `ea370077af4c2c082c9949ee7c213ee47a466737`; sete deployment IDs e sete alvos N-1 estão no JSON de promotion; cabeça final do instrumento será o commit desta evidence                                                                                  |
| Início/fim UTC              | implementação iniciada em `2026-09-01`; pré-requisito mergeado `2026-09-02T02:43:53Z`; backup `03:10:41Z`—`03:11:36Z`; deploy `03:13:06Z`—`03:39:46Z`; observação `03:40:24Z`—`04:12:53Z` (1949 s)                                                                    |
| Comando ou ação executada   | validações locais, CI/security same-SHA, backup único, verificação R2, sete deploys Railway por commit exato, smoke autenticado limitado, observação, restauração e releitura de autodeploy; credenciais não foram persistidas                                        |
| Exit/result                 | GO final `165/165`, recovery `512/512`, workflows focados `16/16`, raw ZAP real autenticado, sintaxe `32/32`, actionlint e Program Truth locais verdes; produção convergida em `ea370077...`; CodeQL pulado; decisão `NO_GO`                                          |
| Evidence ref + SHA-256      | promotion `83900db5fc6e17b93a52a0051e9ba7869b73f7723ba51379defb0a9defc5afbc`; control plane `73d21b6025ef9e434ff84d26a6adbdd3aeb1a175c243d9cb14edb1f2a4bad91a`; smoke `5c67bffdfa6b9e8b0880c125eb7f2babe4629e694c466160f7eeb224a39f595c`; operacional, não receipt GO |
| Critério esperado/observado | instrumento: contratos locais completos e final CI/security same-SHA obrigatórios; observado: implementação e produção-base estáveis com autodeploy restaurado, mas cabeça final do PR ainda não certificada e raízes/signer/evidências externas ausentes             |
| Incidente/desvio            | rollout serial causou alertas `RELEASE_IDENTITY_DIVERGED` e `HTTP_UNAVAILABLE`; `/ready`/`fleet` falharam fechado, convergiram a 200 às `03:35:11Z`, zero lag e sem rollback; CodeQL pulado e reconcile não explícito permanecem gaps                                 |
| Rollback/containment        | sete alvos N-1 `REMOVED/stopped`, mas `canRollback=true` e `canRedeploy=true`; nenhum rollback usado; Pix/cartão preservados ligados; autodeploy restaurado e reaberto como `enabled=true` nos sete serviços                                                          |
| Aprovador                   | nenhum comment de aprovação válido                                                                                                                                                                                                                                    |
| Estado                      | `IMPLEMENTATION_READY_FOR_FINAL_CI / NO_GO`                                                                                                                                                                                                                           |

## Próximo aceite permitido

O PR do instrumento pode sair de draft e ser mergeado somente depois de CI e
security integrais verdes no SHA exato final, com os artifacts exigidos e sem
drift de produção/rollback. Esse merge instala a catraca; não emite GO.

A ativação posterior exige fixar tag+SHA revisados do verificador, proteger o
tag contra update/delete, restringir o environment exclusivamente a esse tag,
configurar signer KMS/HSM OIDC, leitores provider-level, executar producers
attempt-scoped reais, reabrir artifacts e distribuir raízes independentes. Só
um receipt Ed25519 válido e verificado offline, depois dos gates posteriores da
baseline, pode estabelecer `promotionEligible: true`.
