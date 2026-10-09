# CI sem GitHub Actions (atestação local do gate): decisão do dono

**09/10/2026.** Decisão do dono, transmitida a esta sessão: **o projeto passa a
funcionar inteiramente sem GitHub Actions.** Desde 28/09/2026 todo run dos
quatro workflows (`ci.yml`, `go-promotion.yml`, `security.yml`,
`watchdog-release-tag.yml`) termina em `startup_failure`, sem job e sem
check-run (causa administrativa da conta, ver `BLK-ACTIONS-DISABLED-001`). Nesse
intervalo, 43 commits chegaram à `main` sem PR (39 em 29/09 e 4 em 07/10:
`7f3fc8c4`, `4fe796a9`, `b700ea66`, `17796c58`) e 16 usaram `[skip ci]`. O
portão real passou a ser `pnpm gate:local -- --required`, rodado à mão, com
recibo solto (ex.:
`auditoria/desktop-mac-20261004-desempenho/continuacao-codex/gate-desktop-beta6-9c172354.meta.json`).

O que esta decisão faz: troca a **fonte de evidência** do gate de merge — do
check-run do GitHub para uma **atestação local versionada** — e torna "nada
chega à `main` sem verificação" exigível (hook de pre-push) e auditável
(auditoria da história da `main`).

O que ela **não** faz: não declara a atestação equivalente ao CI oficial, não
dispensa em silêncio nenhuma das lacunas listadas abaixo, não fecha blocker
sozinha e não muda `promotionEligible`/`NO_GO`. Cada lacuna fica escrita aqui,
com nome.

---

## O que passa a valer

| Antes (CI oficial)                        | Agora (sem Actions)                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| check-run `Static checks and test suites` | `pnpm gate:attest`: `gate:local -- --required` (53 etapas, Postgres + Redis reais) num commit exato     |
| check-run `Portable Semgrep SAST`         | faixas locais da mesma atestação: Semgrep, `pnpm audit` (diff com dependência), TruffleHog do intervalo |
| ruleset exigindo os dois contextos        | `.githooks/pre-push` (cliente) + `pnpm gate:audit-main` (detector) + proteção de branch, se disponível  |
| log e artefatos retidos pelo GitHub       | log integral local + sha256 dele na atestação; atestação versionada no repositório                      |

### A atestação

`pnpm gate:attest` (de `restaurant-os/`, `scripts/gate-attest.mjs`):

1. **Recusa** (saída 2, nada executado, nada gravado) se a árvore não estiver
   limpa — mudança rastreada, em stage **ou** arquivo não ignorado fora do Git
   (`git status --porcelain --untracked-files=all` vazio) —, se Node/pnpm
   divergirem do que o **próprio commit** fixa (`engines.node`,
   `packageManager`: hoje 22.23.3 e 11.26.0), se faltar `TEST_DATABASE_URL` ou
   `REDIS_URL` (só a presença é gravada, nunca o valor) ou se a base do diff
   não resolver.
2. Roda `pnpm install --frozen-lockfile`, depois
   `node ./scripts/gate-local.mjs --required --report-json=<arquivo>` — o gate
   escreve o resultado de **cada etapa** (opt-in novo, `scripts/lib/gate-local-report.mjs`;
   sem a flag o gate não muda) — e as faixas de segurança.
3. Confere no fim que o `HEAD` é o mesmo do início e que nenhum arquivo
   versionado mudou (`trackedAtEnd` vazio, o mesmo campo do recibo de 04/10).
4. Grava a atestação (JSON, `schemaVersion: 1`) com: commit, árvore, sujeito,
   branch, base, toolchain esperada e medida, horário de início/fim,
   instalação, comando e blob do `gate-local.mjs`, hash do catálogo de etapas,
   cada etapa (`OK`/`OK_DIVIDA_CONTIDA`/`FALHA`/`INDETERMINADO`/`NAO_EXECUTADA`),
   plano do diff, cada faixa de segurança e sha256 + tamanho do log integral.
   **PASS** vai para `restaurant-os/docs/releases/evidence/gate/<AAAAMMDDTHHMMSSZ>-<sha>.json`
   (a commitar; `--commit` faz isso commitando só esse arquivo). **FAIL** fica
   só em `restaurant-os/artifacts/gate-attest/<sha>/` (ignorado pelo Git): a
   falha é preservada sem sujar a árvore da próxima tentativa. O log integral
   fica sempre nessa pasta local.

O critério de PASS é **uma função só** (`intrinsicProblems`, em
`scripts/lib/gate-attestation.mjs`), usada ao atestar e ao verificar.

### Onde a atestação mora, e por quê

Em `restaurant-os/docs/releases/evidence/gate/`, **versionada**, ao lado das
outras evidências de release. Alternativas descartadas:

- **git notes**: não aparecem no GitHub, exigem refspec próprio para push e
  fetch (perdem-se num clone comum) e são presas ao SHA — o merge commit ou o
  squash criados pela interface do GitHub têm SHA novo e ficariam sem nota;
- **`auditoria/`**: guarda relatórios de campanha; a prova de release mora em
  `docs/releases/evidence/`, que o Program Truth já cita;
- **armazenamento externo (R2)**: exige credencial, e a verificação deixaria de
  ser possível com o clone sozinho.

Versionar dentro da árvore cria um ovo-e-galinha (commitar a atestação muda a
árvore atestada). A ligação ao commit, por isso, é o **sujeito**: sha256 da
listagem `git ls-tree -r -z --full-tree <commit>` **sem** as entradas desse
diretório. O commit que só acrescenta a atestação tem o mesmo sujeito do commit
atestado; o merge commit ou o squash cuja árvore é igual à do candidato também.
É a regra que o repositório já usou no #418 ("merge `8ccb1195`, árvore igual ao
candidato `9c172354` que passou 53/53"), agora calculada por máquina. O
diretório excluído **só pode** conter atestações bem formadas; qualquer outro
arquivo ali reprova a verificação (o que fica fora do sujeito não pode ser
código).

### A verificação

`pnpm gate:verify-attestation <sha>` (`scripts/gate-verify-attestation.mjs`)
aceita o commit somente se a árvore dele trouxer uma atestação que, ao mesmo
tempo: tenha forma estrita (chaves exatas, JSON sem chave duplicada); seja
PASS; tenha o sujeito deste commit; registre a toolchain, o `packageManager` e
o blob do `gate-local.mjs` **deste** commit; mostre todas as etapas verdes,
modo `required`, `HEAD` igual antes/depois, árvore limpa; e cubra as faixas que
o diff `base..commit` exige, recalculado na hora pelo mesmo planner que roteava
o CI, com a varredura de segredo cobrindo o intervalo (base da varredura
ancestral da base do diff). Base padrão: o primeiro pai, se o commit já está na
`origin/main`; senão, o merge-base com ela.

### O protocolo e a guarda

Branch → PR → atestação no `HEAD` da branch atualizada com a `main` → merge sem
mudar a árvore. Passo a passo e configurações do GitHub: `CONTRIBUTING.md`, na
raiz.

- **Preventivo (cliente):** `pnpm hooks:install` aponta `core.hooksPath` para
  `.githooks/`. O `pre-push` bloqueia, para `refs/heads/main`: apagar, push não
  fast-forward, merge invertido (main antiga fora da primeira linha de pais) e
  **todo** novo estado da primeira linha de pais sem atestação válida.
- **Detector (independe de cliente):** `pnpm gate:audit-main` percorre a
  primeira linha de pais da `main` desde a entrada do protocolo e classifica
  cada estado em `ATESTADO`, `ATESTADO_DEPOIS` (chegou sem prova, atestado
  depois — continua listado como violação) ou `SEM_ATESTACAO`. Medido nesta
  sessão sobre os 12 últimos estados da `main` (`--since=origin/main~12`):
  12 `SEM_ATESTACAO`, como esperado para história anterior ao protocolo.

---

## O que a atestação cobre e o que NÃO cobre, frente ao CI oficial

### Cobre (os dois contextos que eram obrigatórios)

- **`Static checks and test suites`** (`ci.yml`, job `quality`): o mesmo
  `gate:local -- --required` (a execução no CI usava `--fail-fast`), a mesma
  instalação congelada, a mesma toolchain fixada; actionlint/shellcheck e
  contrato de deploy já são etapas do gate; Program Truth quando o diff toca
  `docs/program/`.
- **`Portable Semgrep SAST`** (`security.yml`, job `semgrep`): Semgrep 1.162.0
  pela mesma imagem fixada por digest, sem rede, com as mesmas regras e as
  mesmas fixtures positiva/negativa (um teste reprova se as cópias divergirem
  do workflow); `pnpm audit --audit-level=moderate` quando o diff toca
  dependência; TruffleHog 3.95.2 pela mesma imagem, intervalo base..commit,
  `--results=verified,unknown --fail-on-scan-errors`.
- **Mais estrito que o CI em dois pontos:** o gate roda em todo estado da
  `main`, inclusive mudança só de documentação (o CI a classificava como
  "intencionalmente verde"); o Semgrep roda em todo commit (o CI só quando o
  diff tinha JS/TS ou regras).

### NÃO cobre — lacunas declaradas, sem waiver

1. **Job `Full static, database and integration suite`** (automático em todo
   PR/push desde 29/08): E2E (`pnpm test:e2e`), prova do broker Redpanda
   (`test:redpanda:deploy`), provas multiprocesso de outbox/Kafka, BullMQ e DLQ
   (`test:outbox-kafka:process`, `test:background-jobs:process`,
   `test:background-jobs:resolution`), cota de cotação no Redis
   (`test:quote-quota:redis`), integração Kafka inbox, bootstrap da Onda 2C,
   SQL de impressão digital financeira do restore, `observability:validate`,
   `lint:check`/`typecheck`/`build` do turbo inteiro, smoke de Firefox,
   portões de qualidade de frontend e os perfis de navegador da loja. Seguem
   executáveis localmente, comando a comando, e `pnpm release:verify` cobre a
   maior parte; **não** fazem parte da atestação de merge.
2. **Matriz Chromium (8 shards, 370 casos)**: já era manual no CI; continua
   manual.
3. **CodeQL**: exige GitHub Code Security; a CLI do CodeQL não é licenciada
   para este repositório privado fora do GitHub. **Sem equivalente local.** A
   atestação grava a faixa como `SEM_EQUIVALENTE_LOCAL`, nunca PASS.
4. **`dependency-review-action`** (serviço do GitHub): substituída em parte
   pelo `pnpm audit` do lockfile inteiro, que não distingue vulnerabilidade
   nova do diff.
5. **Ronda diária (`schedule`)**: auditoria integral, varredura de segredo do
   commit e Semgrep inteiro todo dia, mesmo sem mudança. **Sem automação
   local**; o substituto manual é `pnpm security:local -- --todas`, rodado
   pelo dono numa cadência que ele escolher.
6. **SBOM SPDX, ZAP passivo contra produção e Semgrep do registry**: eram
   manuais/diários; não há executor local versionado para eles.
7. **Propriedades de confiança do CI hospedado:** runner efêmero e limpo;
   identidade de terceiro (um check-run que quem desenvolve não consegue
   forjar); aplicação do lado do servidor (ruleset exigindo o check); logs e
   artefatos retidos pelo GitHub. A atestação é uma **declaração** de quem
   rodou o gate, sem assinatura: ela torna o "rodei o gate" verificável em
   forma e consistente com o commit, mas um JSON pode ser forjado à mão. O
   hook é do cliente (`--no-verify` o pula); a auditoria detecta depois, não
   impede antes.
8. **Promoção GO (`go-promotion.yml`)** — ver a próxima seção.
9. **Re-etiquetagem automática do vigia externo (`watchdog-release-tag.yml`)**
   e **PRs do Dependabot** (version updates rodam na infraestrutura do Actions)
   param. O vigia passa a ser re-etiquetado à mão depois de cada deploy
   (`CONTRIBUTING.md`, "Depois do merge").

---

## Ferramentas que dependiam de artefato ou run do Actions

Inventário feito nesta sessão (busca por `actions/runs`, `runId`, check-runs,
OIDC e `create-go-workflow-artifact-manifest` em `scripts/` e workflows):

| Lugar                                                                                              | Dependência do Actions                                                                               | Destino                                                                                                      |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `.github/workflows/go-promotion.yml:28,40,179`                                                     | executor da promoção GO roda no Actions, com `id-token: write` e o ambiente protegido `go-promotion` | **sem equivalente local** (abaixo)                                                                           |
| `scripts/lib/go-promotion-signer-http.mjs:22`                                                      | o recibo GO é assinado por um signer que autentica o **token OIDC do GitHub Actions**                | idem                                                                                                         |
| `scripts/lib/go-promotion-gate.mjs:37,46`                                                          | exige os jobs nomeados de `ci.yml` e `security.yml` (inclusive CodeQL, SBOM e ZAP)                   | idem                                                                                                         |
| `scripts/lib/go-promotion-github.mjs:289,301,311`                                                  | lê `actions/runs`, jobs e artefatos pela API                                                         | idem                                                                                                         |
| `scripts/lib/go-promotion-request.mjs:39,408` e `docs/releases/go-promotion-request.template.json` | `github.ci`/`github.security` com `runId`, `runAttempt`, jobs e artefatos                            | idem                                                                                                         |
| `scripts/lib/go-promotion-receipt.mjs:16-17`                                                       | categorias assinadas `github-ci` e `github-security`                                                 | idem                                                                                                         |
| `scripts/create-go-workflow-artifact-manifest.mjs` (`ci.yml:876,984,1054`, `security.yml:641,723`) | produtor de manifesto que só roda dentro dos workflows                                               | idem                                                                                                         |
| `.github/workflows/watchdog-release-tag.yml:84-85`                                                 | re-etiqueta o vigia no `deployment_status`                                                           | passo manual pós-deploy                                                                                      |
| `docs/program/blockers.md` (`BLK-ACTIONS-DISABLED-001`, "Evidência que fecha")                     | "um run de `ci.yml` e um de `security.yml` com jobs concluídos"                                      | para o **gate de merge**, a fonte passa a ser a atestação verificada; observação registrada no Program Truth |
| `scripts/release-verify.mjs`                                                                       | nenhuma: verificação local do candidato, não lê Actions                                              | sem mudança                                                                                                  |

**Por que a promoção GO não foi trocada para aceitar a atestação.** A raiz de
confiança da GO é o executor protegido no Actions: ambiente `go-promotion`,
verificador fixado por tag e um recibo assinado por um signer que só aceita o
token OIDC emitido pelo GitHub **dentro** de um job. Sem Actions esse executor
não roda, com ou sem atestação. Trocar as categorias `github-ci`/`github-security`
por uma atestação local exigiria também trocar o signer e o ambiente protegido
por uma declaração local — exatamente o waiver silencioso que esta decisão não
autoriza — e ainda assim a categoria de segurança exige CodeQL, SBOM e ZAP, que
não têm equivalente aqui. Por isso: **nenhuma linha da GO foi alterada; a
promoção GO continua `NO_GO` por construção** enquanto não houver executor
confiável. Uma promoção sem Actions precisa de decisão própria do dono, com um
novo executor e uma nova raiz de assinatura desenhados para isso.

O deploy de produção hoje é a Railway publicando a `main` a cada push. Por isso
a regra que esta decisão torna exigível — nada chega à `main` sem atestação — é
também a regra de quem chega à produção.

---

## O que só o dono pode fazer

Passo a passo exato em `CONTRIBUTING.md`, "Configurações do GitHub (dono)":
desligar o Actions no repositório (para parar o ruído de `startup_failure`),
ligar a proteção da `main` exigindo PR, sem force-push e sem exclusão — se o
plano da conta a aplicar a repositório privado —, desligar o rebase-merge e
rodar `pnpm hooks:install` em cada clone. Sem a proteção do lado do servidor,
a barreira é só o hook do cliente e a auditoria.

## Limites desta sessão

- Nenhuma atestação real foi produzida aqui: a máquina da sessão não tinha
  Postgres/Redis de teste nem daemon Docker. Os scripts foram provados por
  testes com repositórios git descartáveis, hook real e `git push` real para um
  remoto local (`scripts/tests/gate-attestation.test.mjs`,
  `gate-attest.test.mjs`, `gate-prepush-audit.test.mjs`,
  `security-local.test.mjs`).
- O commit que introduz o protocolo também precisa ser atestado pelo dono antes
  do merge; a auditoria começa nele.
- Os workflows continuam no repositório como especificação do CI antigo: o
  autoteste do gate e o contrato de deploy os leem, e os testes das faixas
  locais comparam imagens, fixtures e flags com eles.
