# GO-TOOL-01 — promoção verificável e fail-closed

## Autoridade e decisão atual

Este runbook implementa o contrato do `GO-TOOL-01` da baseline autoritativa
externa `MaWall_Auditoria_GO_2026-09-01.md`, cujo SHA-256 verificado é
`e5ecbee9c384a0516f3322e059f478ba26df3bf945eb5259efebeca17409c4a3`.

O estado deste gate é `ACTIVATION_READY_LOCAL / BLOCKED / NO_GO`. O executor
protegido está versionado, mas não há prova de que environment, credenciais,
raízes públicas, signer externo e producers tenham sido configurados. Também
não existe execução externa válida nem receipt GO. `ACTIVATION_READY_LOCAL`
não é `PASS` e não autoriza merge ou deploy.

Pix e cartão são condições obrigatórias de GO e permanecem ligados. Este gate
não faz merge, deploy, migration, rollback, alteração de variável, escrita no
R2 nem mudança em produção.

O preflight production read-only atual também registra
`reconcileExplicit=false`: `PAYMENT_RECONCILE_ENABLED` está ausente e o default
automático não satisfaz a exigência literal `true`. Isso permanece blocker de
`config`/`payments-live`; este runbook não altera a variável.

## Superfícies entregues

- `.github/workflows/go-promotion.yml`: `workflow_dispatch` serializado e preso
  ao environment `go-promotion`; faz checkouts separados do candidato e do
  verificador, este último preso ao SHA40 de `GO_PROMOTION_VERIFIER_SHA`, e
  executa somente o runner do verificador na etapa que recebe credenciais;
- `scripts/run-go-promotion.mjs`: runner operacional fail-closed que sempre
  materializa decisão sanitizada e só termina com exit zero após receipt válido;
- `scripts/lib/go-promotion-activation.mjs`: reabre os bytes exatos do request
  no R2, carrega raízes públicas em JCS/Base64 ou por referência R2
  content-addressed, prende seus digests à trust policy e compõe leitores
  GitHub/R2/Railway e signer HTTP OIDC;
- `scripts/lib/go-promotion-signer-http.mjs`: adaptador sign-only que troca o
  token de request do GitHub por OIDC e envia somente o payload canônico ao
  signer HTTPS, sem chave privada, redirects ou reflexo de corpo/Authorization;
- `scripts/go-promotion.mjs`: somente verificador offline de receipt; os
  comandos `collect`, `issue` e `sign` são recusados antes de qualquer leitura
  de credencial;
- `scripts/lib/go-promotion-*.mjs`: contratos puros e fail-closed para request,
  fontes, políticas, evidence, aprovações, receipt Ed25519 e cruzamentos;
- `scripts/create-go-workflow-artifact-manifest.mjs`: staging fail-closed que
  deriva claims dos bytes reais e usa o builder canônico exportado pelo próprio
  verificador para gravar `go-artifact-manifest.json` JCS+LF;
- `.github/workflows/ci.yml`: publica dist, oito shards Chromium (quatro por
  tema) e agregado de 370 casos com sidecars run/attempt/SHA, sem servir o
  sidecar no runtime web;
- `.github/workflows/security.yml`: publica o ZAP bruto da action pinada e o
  reempacota em staging explícito, com reports e sidecars canônicos, ZAP
  bloqueante e target production fixo;
- `services/external-watchdog/src/promotion-r2-s3.mjs`: cliente R2 limitado a
  GET content-addressed;
- `docs/releases/go-promotion-*.template.json`: exemplos deliberadamente não
  promovíveis, com placeholders;
- `docs/releases/go-tool-01-evidence-2026-09-01.md`: tracker desta entrega.

O executor é utilizável somente a partir de um SHA do verificador revisado e
fixado fora dos inputs do dispatch. Nenhum processo do checkout candidato
recebe tokens Railway/R2/GitHub ou executa scripts, hooks, actions ou binários
do candidato. A chave privada de receipt nunca entra no runner.

## Comportamento do executor protegido

O único trigger é `workflow_dispatch`; a execução privilegiada só é aceita
quando o dispatch usa o tag imutável do verificador, nunca `main` nem o ref do
candidato. Os inputs são:

- `candidate_sha`: SHA40 lowercase;
- `release_id`: identificador versionado;
- `request_key`:
  `go-promotion/<candidate_sha>/<request_sha256>.manifest.json`;
- `request_sha256`: SHA-256 lowercase dos bytes do request.

O workflow só aceita dispatch a partir de
`GO_PROMOTION_VERIFIER_REF=refs/tags/go-promotion-verifier-<id>` e exige
`github.sha == github.workflow_sha == GO_PROMOTION_VERIFIER_SHA`, além de
`candidate_sha != GO_PROMOTION_VERIFIER_SHA`. O candidate SHA é reaberto
separadamente e precisa continuar sendo a cabeça de `main` pela API; o YAML
privilegiado nunca é carregado desse candidato. O job exige o environment
`go-promotion`, permissões GitHub de leitura e `id-token: write`. O candidato é checkout separado com
`persist-credentials: false`; o verificador também não persiste credenciais,
mantém HEAD preso à repo var SHA40 e recebe o histórico Git apenas para que seu
próprio código reabra o objeto do candidato por `git show`/`git cat-file`. O
workflow prova que esse objeto existe antes de secrets; não faz checkout nem
executa seu conteúdo no verificador. Node `22.23.4`, pnpm `11.26.0`, actions e o
archive da Railway CLI são fixados; dependências do verificador são instaladas
com lockfile e sem lifecycle scripts.

Antes de qualquer leitura externa, o workflow grava
`promotion-decision.json` como `NO_GO`. O runner reabre o request pelo par
`request_key`/`request_sha256`, valida seu SHA-256 bruto e entrega os mesmos
bytes ao gate. As quatro raízes públicas exigem exatamente uma fonte entre
`*_JCS_BASE64` e `*_REF`; referências têm forma
`r2:go-promotion/<candidateSha>/<digest>.manifest.json`. Todo documento usa
UTF-8/JSON estrito, forma canônica e digest preso à trust policy.

A etapa privilegiada chama exclusivamente
`verifier/restaurant-os/scripts/run-go-promotion.mjs`. A verificação do
candidato usa somente `git rev-parse`, `git status` e `git show` com environment
filtrado, reabre os blobs commitados e nunca chama
`scripts/check-program-truth.mjs` do candidato. Antes de pedir o JWT, o adaptador
exige que o audience OIDC seja exatamente a origin HTTPS do endpoint do signer;
assim, trocar a URL para outra origin não produz um bearer reutilizável contra o
signer real. O signer devolve apenas assinatura Ed25519 + identidade/digest;
qualquer resposta HTTP, redirect, timeout, envelope, cross-key, cross-digest ou
assinatura inválida falha fechado.

O artifact `go-promotion-decision-receipt-<runId>-<runAttempt>` é enviado com
`always()`. Em falha, contém ao menos a decisão `NO_GO` sanitizada. Um receipt é
gravado somente depois de verificação criptográfica final e o job só pode ficar
verde nesse caso. A mera presença do artifact não é prova de GO: é obrigatório
verificar run, attempt, SHA, receipt e decisão.

## Por que o candidato não pode coletar nem assinar

Uma secret em environment GitHub não isola a credencial do código executado no
job. Código do candidato pode ler environment do processo pai, arquivos,
processos, substitutos de CLI e rede. Uma allowlist passada ao processo filho
não reduz a capacidade provider-level do token Railway e não protege a chave
mantida pelo processo pai.

Portanto, credenciais existem apenas como secrets do environment protegido e
são lidas pelo SHA fixado do verificador. Não coloque keyring privada, PEM de
assinatura ou chave exportável no GitHub. Não mude a etapa privilegiada para
executar qualquer arquivo sob `candidate/` e não use o SHA do candidato como
input implícito do verificador sem revisão independente.

## Configuração externa obrigatória para ativar

O código permanece `NO_GO` até existirem, juntos, e serem comprovados:

1. **environment protegido** — `go-promotion` com required reviewers
   independentes, sem bypass e custom deployment policy aceitando exatamente o
   tag confiável, nunca `main`, wildcard ou branch candidata. Essa policy
   bloqueia o job antes de liberar secrets;
2. **verificador imutável** — repo vars `GO_PROMOTION_VERIFIER_REF` e
   `GO_PROMOTION_VERIFIER_SHA` apontando para tag/commit revisados, com CI
   integral verde e ruleset que proíba update/delete do tag. O ref e o SHA são
   distintos do candidato e dos inputs controlados pelo dispatch;
3. **identidade verificável** — política do signer ligada ao OIDC exato do
   workflow/repositório/ref/environment, audience igual à própria origin HTTPS,
   SHA do verificador, run id e run attempt; o signer deve rejeitar token fora
   dessa identidade e impedir replay da mesma autorização;
4. **signer não exportável** — KMS/HSM/App que só assina os bytes canônicos após
   todos os gates, sem entregar a chave privada ao runner. O caminho operacional
   `collectAndSignPromotion` aceita somente um adaptador `{ sign }`; não aceita
   `privateKey`. O método recebe `algorithm`, `keyId`, `keyVersion`,
   `payloadBase64` e `signedDigest`, deve devolver uma `Promise` com a assinatura
   Ed25519 e a mesma identidade/digest, e não pode expor qualquer outra
   propriedade. Resposta síncrona/thenable, malformada, cross-key ou cross-digest
   é recusada, e a assinatura é verificada imediatamente com a keyring pública;
5. **leitura GitHub** — secret `GO_PROMOTION_GITHUB_READ_TOKEN` com acesso
   read-only mínimo a Actions, checks, contents, deployments, issues,
   environments/rulesets e artifacts, sem escrita;
6. **leitura provider-level** — tokens Railway distintos e read-only para
   production/staging; R2 com GET apenas no prefixo `go-promotion/`, sem
   List/Put/Delete; endpoint e bucket canônicos;
7. **raízes independentes** — trust policy, keyring de evidence, keyring do
   receipt e política de identidades Railway distribuídas por canal autenticado
   fora do artifact e fora do candidato;
8. **conteúdo de artifacts reaberto** — o executor baixa e valida os
   bytes/atestação dos artifacts GitHub e os producers CI/security agora emitem
   manifests semânticos canônicos. Essa implementação local ainda precisa ser
   comprovada por artifacts reais de runs integrais no candidate SHA; nome,
   tamanho e digest isolados continuam referência opaca;
9. **Railway CLI pinada** — versão e SHA-256 reais do archive oficial em
   `GO_PROMOTION_RAILWAY_CLI_VERSION` e `GO_PROMOTION_RAILWAY_CLI_SHA256`;
10. **producers compatíveis** — CI/security têm o contrato de publicação
    run/attempt implementado, mas ainda precisam executar integralmente no SHA
    final; as 22 categorias operacionais precisam publicar seus
    `go-evidence-*` autenticados.

Configuração exata esperada no environment/repositório:

| Classe             | Nome                                                                           | Requisito                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| repo var           | `GO_PROMOTION_VERIFIER_REF`                                                    | tag exato `refs/tags/go-promotion-verifier-<id>`                                                            |
| repo var           | `GO_PROMOTION_VERIFIER_SHA`                                                    | SHA40 imutável resolvido pelo tag e igual a `github.workflow_sha`                                           |
| repo var           | `GO_PROMOTION_SIGNER_URL`                                                      | endpoint HTTPS exato do signer sign-only, sem redirect                                                      |
| repo var           | `GO_PROMOTION_SIGNER_AUDIENCE`                                                 | origin HTTPS exata de `GO_PROMOTION_SIGNER_URL`; o signer deve validar esse `aud`                           |
| repo var           | `GO_PROMOTION_R2_ENDPOINT` / `GO_PROMOTION_R2_BUCKET`                          | endpoint account-scoped e bucket promotion-only                                                             |
| repo var           | `GO_PROMOTION_*_JCS_BASE64` ou `GO_PROMOTION_*_REF`                            | exatamente uma fonte para `TRUST_POLICY`, `RECEIPT_KEYRING`, `EVIDENCE_KEYRING` e `RAILWAY_IDENTITY_POLICY` |
| repo var           | `GO_PROMOTION_RAILWAY_CLI_VERSION` / `GO_PROMOTION_RAILWAY_CLI_SHA256`         | versão fixa e digest do archive Linux musl oficial                                                          |
| environment secret | `GO_PROMOTION_GITHUB_READ_TOKEN`                                               | token read-only mínimo, sem qualquer write                                                                  |
| environment secret | `GO_PROMOTION_R2_ACCESS_KEY_ID` / `GO_PROMOTION_R2_SECRET_ACCESS_KEY`          | credencial GET-only, prefixo `go-promotion/`                                                                |
| environment secret | `GO_PROMOTION_RAILWAY_PRODUCTION_TOKEN` / `GO_PROMOTION_RAILWAY_STAGING_TOKEN` | credenciais distintas, read-only e target-scoped                                                            |

`ACTIONS_ID_TOKEN_REQUEST_URL` e `ACTIONS_ID_TOKEN_REQUEST_TOKEN` são efêmeros
do GitHub runner com `id-token: write`; não são secrets cadastrados. Não existe
variável ou secret de chave privada do receipt.

Até esses itens terem prova externa, mantenha os blockers
`GO_PROMOTION_SIGNER_NOT_BOOTSTRAPPED`,
`GO_PROMOTION_EXTERNAL_READ_SCOPE_UNPROVEN`,
`GO_PROMOTION_PRODUCERS_NOT_BOOTSTRAPPED`.

## Contrato criptográfico e de evidence

Versões atuais:

| Documento                      | Schema |
| ------------------------------ | ------ |
| request                        | 1      |
| trust policy                   | 2      |
| política de identidade Railway | 1      |
| evidence operacional           | 3      |
| keyring de evidence            | 1      |
| receipt GO                     | 4      |
| keyring de receipt             | 1      |
| approval statement             | 1      |

O receipt contém exatamente 26 categorias, nesta ordem:

`github-ci`, `github-security`, `program-truth`, `candidate-manifest`,
`railway-production`, `railway-staging`, `fleet`, `schema`, `config`,
`backups`, `restore`, `smoke`, `rollback`, `tenant-enforce`, `payments-live`,
`jobs`, `dlq`, `zap`, `pentest`, `lgpd`, `browser`, `devices`, `field`,
`alerts`, `training`, `support`.

As 22 categorias a partir de `program-truth`, exceto as duas Railway, vêm de
objetos R2 content-addressed e atestados. O formato fechado é:

```json
{
  "attestation": {
    "algorithm": "Ed25519",
    "keyId": "<PRODUCER_KEY_ID>",
    "keyVersion": 1,
    "signedDigest": "sha256:<DIGEST_CANONICO_SEM_ATTESTATION>",
    "value": "<ASSINATURA_BASE64>"
  },
  "blockerCodes": [],
  "candidateSha": "<SHA40>",
  "capturedAt": "<UTC>",
  "category": "<CATEGORIA>",
  "expiresAt": "<UTC_MAX_24H>",
  "kind": "mawall-go-operational-evidence",
  "payload": {},
  "payloadSha256": "sha256:<DIGEST_CANONICO_DO_PAYLOAD>",
  "producer": {
    "toolId": "<TOOL_ID_VERSIONADO>",
    "toolSha": "<SHA40>",
    "workflowPath": ".github/workflows/<PRODUCER>.yml",
    "workflowRunAttempt": 1,
    "workflowRunId": 123
  },
  "releaseId": "<RELEASE_ID>",
  "repository": "LuizDanielOliveira/MaWall",
  "schemaVersion": 3,
  "status": "PASS",
  "testOnly": false
}
```

O artifact autenticador do producer deve se chamar exatamente
`go-evidence-<category>-<objectSha256Hex>-<runId>-<runAttempt>`. O run é reaberto
pelo endpoint da tentativa; SHA, branch `main`, workflow, run id, attempt,
conclusão, janela, artifact, digest e tamanho precisam coincidir. Fixture,
mock, sandbox, `testOnly: true`, job requerido pulado, `continue-on-error`,
artifact vazio/expirado, outro SHA ou prova fora da janela falham fechado.

CI e security usam os catálogos canônicos do código. Todo nome de artifact
termina em `-<runId>-<runAttempt>`; jobs vêm do endpoint
`/actions/runs/<runId>/attempts/<runAttempt>/jobs`. Evidência de filho deve ser
recente, dentro da janela autenticada da tentativa e ter no máximo 24 horas,
com skew máximo de cinco minutos.

## Bindings obrigatórios

- os bytes UTF-8 estritos do request são reabertos antes de qualquer fonte
  autenticada; SHA-256 bruto, referência R2 content-addressed, `candidateSha` e
  a projeção parseada precisam coincidir, e ref/digest entram no receipt;
- `candidateSha`, repository, release, request nonce e fingerprint são únicos;
- o verificador do checkout exige working tree limpa antes/depois, HEAD e tree
  OID estáveis e lê Program Truth, manifesto e workflows diretamente dos blobs
  do commit candidato; bytes locais alterados nunca são atribuídos ao SHA;
- o verificador confiável prende os bytes integrais dos blobs Git dos workflows
  de CI e segurança aos SHA-256 revisados
  `6916174c6f09758d023814c47cd60ac266f469b0240e714acdc970463f092c60` e
  `e64a1a734d591dd75e13ddcece180b6d856169798caccfc1bdb0cdb5f7e26993`.
  A revisão de 16/11/2026 acrescenta ao env do job `full-quality` do CI só
  `READY_OVERDUE_SCAN_ENABLED: "false"`, ao lado dos outros monitores
  desligados na suíte (pronto pelo tempo); segurança não muda.
  A revisão de 25/10/2026 muda somente os seis pins Node do CI e os cinco
  de segurança, de 22.23.3 para 22.23.4, para incorporar a release de segurança de 21/10.
  Jobs, condições e critérios permanecem iguais ao workflow anterior;
  o histórico dos digests anteriores está em `scripts/lib/go-promotion-git.mjs`.
  Histórico: em 06/09/2026, o pin morto da divida de parser de
  `OperationalDashboard.tsx` saiu do lane Semgrep, e os pins de
  `pnpm/action-setup` v4.3.0 → v6.0.10 e `github/codeql-action` v4.36.0
  (objeto de tag → commit da tag) subiram pelos Dependabot #21/#22/#23;
  nenhum criterio mudou; CI revisado em 09/09/2026 para distribuir um único
  bundle de Chrome verificado aos oito shards Ubuntu 24.04, mantendo os 356
  casos, a igualdade estrita de fingerprints e todos os critérios;
  repinados em 14/09/2026 pelos blobs Git LF de `03b0a1c8`: apenas Node
  22.23.1 → 22.23.2 e pnpm 11.9.0 → 11.26.0 mudaram desde os workflows
  confiáveis anteriores — seis pins Node/três pnpm no CI e cinco Node/dois
  pnpm em segurança, sem alterar jobs, condições ou critérios de aprovação;
  reabre tanto o artifact ZAP bruto da action quanto o artifact semântico e
  exige o mesmo SHA-256 de `report_json.json`, target, candidate SHA e contagens
  antes de aceitar a fonte;
- `main`, workflow, CI, security, producer runs, R2, Railway e receipt usam o
  mesmo SHA40;
- proteção de `main` exige ao menos uma aprovação, exatamente os contextos
  `Static checks and test suites` e `Portable Semgrep SAST` emitidos pelo GitHub
  Actions, force-push desabilitado e deletion desabilitada; deployment policy
  do environment sozinha não basta;
- trust policy prende os cinco atores distintos nos papéis `OWNER`,
  `OPERATIONS`, `SECURITY`, `FINANCE` e `SUPPORT`, além dos digests dos três
  documentos públicos subordinados e da versão da chave de receipt;
- política Railway prende project UUID, environment UUIDs e UUID global mais
  environment-service-instance UUID de cada serviço;
- production e staging usam credenciais distintas e inventories completos dos
  11 serviços: `api`, `db-backup`, `db-backup-watchdog`, `kafka-consumer`,
  `menu`, `redpanda`, `synthetic-monitor`, `web`, `worker`,
  `worker-analytics`, `worker-outbound`, além de PostgreSQL e Redis;
- backup exige três execuções automáticas, distintas, `COMMITTED` e `VERIFIED`;
- restore prende backup id, manifest/ciphertext, início, PG18, migration head,
  fingerprints, RPO e RTO;
- `schemaFingerprint` de schema/restore é o SHA-256 completo e se liga a
  `schemaActual.datamodelFingerprint`; o fingerprint operacional histórico de
  16 hex permanece somente dentro dos bytes do manifesto, presos pelo digest;
- rollback prende owner `OPERATIONS`, frota restaurável e exatamente os dez
  deployments N-1 — todos os serviços acima exceto `redpanda`;
- `config` prende captura sanitizada por ref/hash, timestamp, deployment da API,
  fingerprint, OAuth por filial, account/collector/branch, redirect e webhook
  HTTPS canônicos, secrets selados e as flags reais
  `PUBLIC_PIX_ONLINE=true`, `PUBLIC_CARD_ONLINE=true` e
  `PAYMENT_RECONCILE_ENABLED=true`; o timer legado não pode substituí-las;
- `payments-live` prende o mesmo config/deployment/account/collector, Pix e
  cartão em BRL, valores/taxas/settlement/refund esperados e observados,
  matriz fechada de 3DS/recusa/reconcile/replays/5xx/chargeback, provas
  ref+hash de jobs/outbox/DLQ/alerta e ACK;
- `zap` exige dois relatórios distintos: production passivo não autenticado e
  staging autenticado, ambos bloqueantes para admin/API/menu, ligados aos
  inventários Railway e com zero Critical/High;
- `pentest` exige assessor e atestação independentes, relatórios initial/retest,
  escopo fechado de tenant/IDOR, auth/RBAC, pagamentos, webhooks, SSRF,
  WebSocket, secrets/CI e boundary de IA, além de validade cobrindo o receipt;
- qualquer Medium de ZAP ou pentest exige finding ref+hash único, owner GitHub,
  aceite explícito, timestamp, expiração que cubra o receipt e, no ZAP, vínculo
  a um dos dois runs;
- no executor autorizado, qualquer blocker, prova simulada, referência cujo
  conteúdo não tenha sido reaberto e hasheado, expiração, drift ou cruzamento
  inconsistente impede a assinatura. O leitor GitHub reabre e valida o archive
  attempt-scoped que contém o manifest R2; refs/hashes filhos declarados dentro
  do payload continuam responsabilidade do producer e não podem ser tratados
  como prova se seus bytes não estiverem cobertos pelo artifact reaberto.

O receipt Ed25519 só pode ter `promotionEligible: true` com zero blockers, as
26 categorias válidas e cinco aprovações válidas. Sua expiração é o menor valor
entre expiração do request, uma hora após assinatura e expirações das evidence.

O schema 4 é uma quebra fail-closed: receipts schema 3 não são aceitos. Ele
prende `requestRef` e `requestSha256` aos bytes exatos reabertos. Os
campos `captureRef`/`captureSha256` e demais refs/hashes filhos só se tornam
prova quando o executor/produtor autorizado reabrir os bytes correspondentes;
até esse bootstrap, continuam especificação de contrato, não evidence GO.

## Lanes de segurança do `security.yml` — o que cada uma prova (02/09/2026)

O digest fixado acima cobre o arquivo inteiro; mudar qualquer uma destas lanes
exige repinar `TRUSTED_SECURITY_WORKFLOW_SHA256` em
`restaurant-os/scripts/lib/go-promotion-git.mjs` **e** este trecho, no mesmo
commit.

| Lane                                | Gatilho                                         | Bloqueia?                                            | Prova que produz                                                                                                                                                                                      |
| ----------------------------------- | ----------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `semgrep` (`Portable Semgrep SAST`) | todo PR, merge queue, push, ronda diária        | sim (contexto obrigatório)                           | regras locais de `.github/security/semgrep.yml`, com `--network none` e fixtures positiva/negativa                                                                                                    |
| `semgrep-registry`                  | ronda diária, dispatch, PR com `mawall-full-ci` | **não por achado; sim por não ter medido**           | rulesets públicos `p/security-audit`, `p/nodejs`, `p/typescript`, `p/react`, com rede; artifact `semgrep-registry.sarif` + `semgrep-registry-summary.json` (contagens, severidades e o SHA candidato) |
| `codeql`                            | ronda diária, dispatch, PR com `mawall-full-ci` | sim quando executa                                   | **não executa**: repositório privado sem GitHub Advanced Security                                                                                                                                     |
| `dependency-audit`                  | ronda diária, dispatch, PR com `mawall-full-ci` | sim                                                  | `pnpm audit --audit-level=moderate` no grafo travado                                                                                                                                                  |
| `secret-scan`                       | ronda diária, dispatch, PR com `mawall-full-ci` | sim                                                  | TruffleHog no intervalo selecionado                                                                                                                                                                   |
| `sbom`                              | ronda diária, dispatch, PR com `mawall-full-ci` | sim                                                  | SPDX 2.3 ligado ao SHA candidato                                                                                                                                                                      |
| `dast-baseline`                     | dispatch manual                                 | sim para High/Critical **e para Medium sem triagem** | baseline passivo do ZAP contra a origem canônica de produção                                                                                                                                          |

### GO-TOOL-07 — SAST suplementar; CodeQL continua obrigatório para GO

**Correção AUD-01 (05/09/2026):** a redação anterior prometia uma equivalência
que o executor não implementa. `go-promotion-gate.mjs` exige o job
`CodeQL JavaScript and TypeScript` bem-sucedido e rejeita qualquer job de
segurança `skipped` com `GITHUB_SECURITY_JOB_SKIPPED`. O Semgrep registry
informativo **não substitui CodeQL** e não fecha GO-TOOL-07 sozinho.

No repositório privado, o caminho implementado exige habilitar legitimamente
GitHub Code Security, confirmar a disponibilidade do CodeQL e só então definir
`GH_CODE_SECURITY_ENABLED=true`. Apenas mudar a variável não concede licença
nem permissões. No candidato final, executar `security.yml` por dispatch manual
para rodar também ZAP; conferir todos os jobs e artefatos, sem `skipped`. Uma
ronda diária verde não satisfaz essa cerimônia porque ZAP é deliberadamente
manual.

Se CodeQL não estiver disponível, a alternativa permanece **pendente**, não
aprovada: definir e revisar a política de equivalência, seu produtor autenticado,
integridade e cobertura, triagem bloqueante dos achados e vínculo ao candidato;
implementar testes positivos/negativos no verificador confiável; revisar e
repinar o verificador antes de produzir novas evidências. Não aceitar um job
informativo como se fosse esse controle e não remover a recusa geral de jobs
pulados para obter verde. Sem um desses caminhos, permanece `NO_GO`.

O registry continua útil como medição suplementar: falha de execução, SARIF
inválido ou referência de regra não resolvida reprova; achado bruto é retido
para triagem, não declarado automaticamente como vulnerabilidade explorável.

**Correção AUD-02 (05/09/2026):** o resumo schema 2 usa a precedência SARIF
`result.level` → `rule.defaultConfiguration.level` → `warning`. Nível omitido
não significa `none`. `none` explícito é preservado; níveis inválidos reprovam.
Esses níveis SARIF não são classificação de risco de produção. O resumo declara
`promotionEvidence: false` e `triageRequired` quando há achados, sem o antigo
`equivalentTo`. Exit 0 do `semgrep scan` também pode conter achados. Ler o
SARIF e o resumo, não inferir ausência de achados pelo exit ou pelo job verde.

Prova local: `node --test scripts/tests/semgrep-registry-summary.test.mjs`.
O resumo de 04/09, no candidato `ca7ebbec`, dizia `none: 9`; os defaults do
SARIF são sete `warning` e dois `error`. Os nove casos precisam de triagem
documentada; a correção do parser não os aceita nem os encerra.

### ZAP — a triagem é parte do portão

`fail_action: false` na action do ZAP não é frouxidão: ela sai com código 2 para
**qualquer** WARN, inclusive a regra informativa "Modern Web Application", então
seu código de saída nunca pôde ser o portão. Quem decide é o repositório, em
dois passos dentro do próprio job:

1. `restaurant-os/scripts/check-zap-triage.mjs` — exige que **todo** alerta
   Medium tenha linha em `.zap/rules.tsv` com decisão, dono, prazo e seção de
   `restaurant-os/docs/security/zap-triage.md`; reprova Critical/High sempre, e
   reprova prazo vencido (inclusive o de uma correção prometida). O relógio é o
   instante da varredura (`created` do relatório), não o da máquina que confere.
2. `create-go-workflow-artifact-manifest.mjs` — reprova Critical/High e prende o
   relatório ao run, ao attempt e ao SHA candidato.

`.zap/rules.tsv` fica no formato de rules file do `zap-baseline.py`, mas **não**
é entregue à action: o `zap_common.py` casa a primeira coluna somente por
`pluginId`, e os quatro Medium de CSP dividem o pluginid `10055` — só o
`alertRef` os distingue. Entregá-la decidiria pelos quatro de uma vez ou por
nenhum. `IGNORE` é proibido na tabela pelo mesmo motivo de fundo: alerta apagado
do relatório não pode ser conferido contra a triagem que o cita. Toda linha tem
prazo — nada fica aceito para sempre.

## Fluxo operacional e preparação das aprovações

O workflow protegido executa apenas a verificação final do request B e eventual
assinatura. Ele não expõe comandos `collect`/`issue` nem cria request A,
comments ou objetos R2. A preparação abaixo continua externa e deve ser feita
por producers/automações autorizados, sem reutilizar evidence velha.

1. Reabrir request A content-addressed, com `approvals: []`, e todas as fontes.
2. Validar main/proteções, CI, security, Railway e os 22 manifests; preservar
   snapshots sanitizados; emitir somente `AWAITING_APPROVALS`, com
   `promotionEligible: false`.
3. Calcular `approvalEvidenceDigest`, a projeção canônica da evidence que
   normaliza apenas os campos temporais da captura Railway definidos pelo
   contrato, e obter cinco comments GitHub distintos e exatos, todos presos a
   esse digest, nonce, SHA, release e janela. Nos statements, o campo ainda se
   chama `evidenceDigest`, mas seu valor é `approvalEvidenceDigest`.
4. Criar request B content-addressed alterando somente as cinco referências de
   aprovação.
5. Reabrir novamente request, main/proteções, todas as fontes e comments.
6. Recalcular o mesmo `approvalEvidenceDigest`; qualquer mudança fora da
   normalização Railway prevista invalida todas as aprovações.
7. Construir o receipt e calcular o `evidenceDigest` final sobre os bytes
   canônicos da evidence exata. Esse digest final é distinto do digest de
   aprovação e fica coberto pela assinatura do receipt.
8. Assinar no KMS/HSM pelo adaptador assíncrono sign-only e verificar
   imediatamente identidade, digest e assinatura com a keyring pública. O único
   helper que aceita chave privada chama-se `signGoPromotionReceiptForTest`,
   exige opt-in `allowTestOnlyPrivateKey: true` e não é importado pelo gate.
9. Preservar receipt, snapshots, ambos os digests e a saída da verificação
   offline.

Alteração de código, workflow, configuração, migration ou fingerprint cria
novo candidato e reinicia a ordem 1 da baseline. Nenhuma coleta ou aprovação
anterior pode ser reaproveitada.

## Verificação offline

Somente após o executor protegido produzir um receipt, use uma cópia autenticada
e independente de cada raiz pública:

```powershell
node scripts/go-promotion.mjs verify --candidate-sha <SHA40> --release-id <RELEASE_ID> --repository LuizDanielOliveira/MaWall --request-ref <R2_REQUEST_REF> --request-sha256 <SHA256_DOS_BYTES_DO_REQUEST> --receipt promotion-receipt.json --keyring receipt-keyring.json --trust-policy trust-policy.json --railway-identity-policy railway-identity-policy.json --evidence-keyring evidence-keyring.json
```

O verificador recompõe os bindings por digest da trust policy, valida
versão/identidade do signer, assinatura do receipt, SHA/release/repository,
referência e SHA-256 bruto do request,
janelas, blockers, categorias, claims estruturais, aprovadores e os UUIDs de
project, environment e dos 11 serviços globais Railway presentes nas duas
evidence Railway. Ele apenas prende os bytes da evidence keyring pelo hash da
trust policy; não usa essa keyring para reabrir ou reverificar as atestações
operacionais, nem verifica instance UUIDs ou PostgreSQL/Redis na etapa offline.
Também não autentica por si só a origem dos cinco arquivos fornecidos na linha
de comando nem reabre as fontes externas originais. Essas raízes precisam vir
de canais independentes autenticados.

Aceite somente exit `0`, `valid: true`, `decision: GO` e
`promotionEligible: true` no SHA exato. Hoje esse receipt não existe; portanto
o resultado autoritativo permanece `NO_GO`.

## Condições de interrupção

Não faça merge ou deploy com release divergente, migration insegura, restore
não comprovado ou rollback indisponível. Não converta artifact de blocker,
teste local, metadata opaca, run de outro attempt/SHA ou snapshot contextual de
produção em PASS. Falha do gate também não autoriza rollback cego nem desligar
Pix ou cartão.
