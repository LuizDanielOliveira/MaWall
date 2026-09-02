# GO-TOOL-01 — evidência de validação local — 2026-09-01

Esta evidência é deliberadamente `LOCAL_ONLY / NOT_GO_EVIDENCE`. Ela registra
o contrato executável do gate, não substitui CI same-SHA, fontes autenticadas,
produção, restore, rollback, payments-live, FIELD ou receipt assinado.

## Identidade

| Campo               | Valor                                                                              |
| ------------------- | ---------------------------------------------------------------------------------- |
| Gate                | `GO-TOOL-01`                                                                       |
| Branch              | `codex/go-tool-01-promotion-gate`                                                  |
| Base HEAD           | `7bbdf62fc47e5c38bc43394156aa43cd3db73a98`                                         |
| Candidate SHA       | `UNASSIGNED` — o commit não pode autorreferenciar seu próprio SHA                  |
| Primeiro SHA remoto | `dc92a07aa165aaa4b932433d2a87eaa68a9d3cf5` — reprovado                             |
| Segundo SHA remoto  | `6347ff20cb6c4ebb89f0d8d87e0534054f4bc19e` — CI verde, security reprovado          |
| Janela UTC          | `2026-09-01T22:54:10.042Z` — `2026-09-01T22:57:21.939Z`                            |
| Remediação UTC      | concluída em `2026-09-01T23:26:32.732Z`                                            |
| Endurecimento UTC   | início `NOT_RECORDED`; validação final concluída em `2026-09-02T02:05:02.0281830Z` |
| Runtime             | Node `v22.23.1`; pnpm `11.9.0`; Windows/PowerShell                                 |
| Decisão             | `BLOCKED / NO_GO`                                                                  |

## Comandos, exits e observações

O prefixo de runtime aplicado a todos os comandos Node/pnpm foi:

```powershell
$env:PATH='C:\Users\Luiz\.mawall-toolchain\node-v22.23.1-win-x64;' + $env:PATH
```

| Ação executada                                                                                                | Exit/result observado                                                                                       | Critério esperado                                                         | Observado                                                                                                |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `node --test scripts/tests/go-promotion-*.test.mjs scripts/tests/strict-zip.test.mjs` antes da revisão P1 ZAP | `0`; `157/157 PASS`; zero fail/cancel/skip/todo                                                             | Todo contrato GO-TOOL-01/ZIP local passa, inclusive negativos fail-closed | Atendido localmente naquele snapshot; substituído pela rodada final `165/165` registrada no adendo       |
| testes focados de producer/manifests/workflows                                                                | `0`; `17/17 PASS`; zero fail/cancel/skip/todo                                                               | Dist, shards, agregado, SPDX e ZAP derivam claims dos bytes reais         | Atendido localmente                                                                                      |
| loop `node --check` sobre os 11 módulos/testes deste bloco                                                    | `0`; `11/11 PASS`                                                                                           | Todos os módulos novos têm sintaxe válida no Node 22                      | Atendido                                                                                                 |
| `ConvertFrom-Json` nos três templates e no preflight                                                          | `0`; `4/4 PASS`                                                                                             | JSON válido                                                               | Atendido                                                                                                 |
| `pnpm exec prettier --check` no escopo alterado                                                               | `0`; `PASS`                                                                                                 | Nenhuma divergência de formato                                            | Atendido                                                                                                 |
| build web candidato + ZIP real reaberto pelo parser/verificador                                               | `0`; build `PASS`; manifesto `VERIFIED`; 255 payloads/256 entradas                                          | Producer real não aceita placeholder, drift ou ZIP opaco                  | Atendido localmente; archive SHA-256 `982a66e5596f4ec55a0a909f74381adcbb3ea28a32955f5607c139c0df061e41`  |
| `node --test scripts/tests/go-promotion-git.test.mjs` após endurecimento                                      | `0`; `8/8 PASS`                                                                                             | Fixture é portátil; checkout sujo/instável falha fechado                  | Atendido localmente                                                                                      |
| `node --test "scripts/tests/go-promotion-*.test.mjs"` após endurecimento                                      | `0`; `99/99 PASS`; zero fail/cancel/skip/todo                                                               | Regressão GO-TOOL-01 ausente                                              | Atendido localmente                                                                                      |
| `pnpm check:recovery-contract` após endurecimento                                                             | `0`; `442/442 PASS`; zero fail/cancel/skip/todo                                                             | Contrato amplo de recovery/release permanece verde                        | Atendido localmente                                                                                      |
| `pnpm gate:local -- --required --fail-fast` após remediação                                                   | `1` por interrupção manual; 26 etapas concluídas; unit API reportou `6592/6592 PASS`, mas Jest não encerrou | Gate obrigatório deve terminar sozinho e executar 39 etapas               | Inconclusivo; interrompido após aviso de handles abertos e mais de 90 s sem progresso, sem declarar PASS |
| `node scripts/go-promotion.mjs verify --test`                                                                 | `1`; `ARGUMENT_UNKNOWN_OR_DUPLICATE`                                                                        | CLI operacional recusa opção desconhecida; não é comando de teste         | Fail-closed esperado; sem efeito no gate                                                                 |
| `node scripts/check-program-truth.mjs`                                                                        | `0`; `PASS` no Node `22.23.1`                                                                               | Baseline documentada precisa ser ancestral do candidato                   | Atendido localmente após reancoragem conservadora em `7bbdf62f`; ainda exige CI same-SHA final           |
| `pnpm --filter @restaurant-os/external-watchdog check`                                                        | `1`; unit `155/155 PASS`; runtime `3/4`, um hook excedeu 10 s                                               | Check integral do pacote verde                                            | Não atendido; timeout em `heartbeat-authority.runtime.test.mjs:17`, fora do adapter novo                 |
| `pnpm --filter @restaurant-os/external-watchdog test:runtime`                                                 | `1`; repetição runtime `2/4`, dois hooks excederam 10 s                                                     | Eliminar hipótese de ocorrência isolada                                   | Não atendido; boundary reproduzido, sem mascarar como PASS                                               |
| `actionlint` oficial `1.7.12` nos quatro workflows atuais                                                     | `0`; `PASS`; asset Windows com checksum validado                                                            | Validação semântica dos workflows                                         | Atendido localmente                                                                                      |

## Rodadas remotas same-SHA e remediação

| Workflow                 | Run / attempt / SHA                                              | Resultado observado                                                                                                                                                                                                                | Evidence boundary                                                     |
| ------------------------ | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `restaurant-os-ci`       | `33569383591` / `1` / `dc92a07aa165aaa4b932433d2a87eaa68a9d3cf5` | `FAILURE`; actionlint remoto passou; fast gate e contrato recovery/release falharam em sete casos de `go-promotion-git.test.mjs` com `missing fixture`; jobs e etapas posteriores foram pulados                                    | zero artifacts; esse SHA não é promovível                             |
| `restaurant-os-security` | `33569383625` / `1` / `dc92a07aa165aaa4b932433d2a87eaa68a9d3cf5` | `FAILURE`; Semgrep local passou; audit encontrou quatro vulnerabilidades `high` (uma ignorada), incluindo `browserslist <=4.28.6` e `mysql2 <3.22.0`; secret scan, SBOM, ZAP, CodeQL e lane separada de dependências foram pulados | zero artifacts; segurança integral não foi executada                  |
| `restaurant-os-ci`       | `33571228463` / `1` / `6347ff20cb6c4ebb89f0d8d87e0534054f4bc19e` | `SUCCESS`; static e full suite passaram no Ubuntu, inclusive recovery/rollback, lint, typecheck, build, unit, integration, E2E e Kafka inbox; Program Truth e jobs Chromium condicionais foram pulados pelo roteamento do PR       | zero artifacts; prova Linux da fixture, não evidence GO nem SHA final |
| `restaurant-os-security` | `33571227727` / `1` / `6347ff20cb6c4ebb89f0d8d87e0534054f4bc19e` | `FAILURE`; Semgrep passou, mas o audit repetiu os quatro `high`; ZAP, secret scan, SBOM, CodeQL e lane separada de dependências foram pulados                                                                                      | zero artifacts; bloqueio same-SHA preservado                          |

A causa dos sete casos era a fixture de teste `C:/workspace/restaurant-os`:
ela é absoluta no Windows e relativa no Linux depois de `path.resolve`, fazendo
as leituras procurar chaves diferentes no `Map`. A remediação deriva uma raiz
absoluta nativa com `resolve`, deriva o repositório pai da mesma raiz e
normaliza somente as chaves de comparação. Nenhuma lógica de produção foi
afrouxada. A segunda rodada provou essa correção no runner Ubuntu, mas deixou
de ser SHA final quando a revisão adversarial encontrou contratos de checkout,
pagamento e segurança que precisavam ser endurecidos.

Os blobs de `pnpm-lock.yaml` e `pnpm-workspace.yaml` são idênticos no primeiro
SHA do PR, em `origin/main` e no SHA `ab500042...` que teve audit verde às
`2026-09-01T12:34Z`. O PR alterou somente um script no `package.json`, o que
acionou corretamente o planner de dependências. Os advisories detectados foram
publicados ao longo de `2026-09-01`: são versões vulneráveis preexistentes que
passaram a ser conhecidas pelo feed, não dependências introduzidas por este
instrumento. Isso explica a causalidade, mas não remove o bloqueio.

## Snapshot contextual reproduzível de main e produção pública

Este segundo snapshot read-only corrige a ausência de timestamp/comando/hash
do primeiro registro. Ele foi coletado depois das edições locais, mas antes de
qualquer merge/deploy, entre `2026-09-01T23:42:52.1189378Z` e
`2026-09-01T23:47:16.8715114Z`. Continua `CONTEXT_ONLY / NOT_GO_EVIDENCE`: não
usa Railway autenticado, não prova workers, configuração secreta, banco,
restore, rollback ou dinheiro real.

| Fonte/comando read-only                                                                                | Status e projeção sanitizada                                                                                | SHA-256 dos bytes observados                                       |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `gh api repos/LuizDanielOliveira/MaWall/commits/main` às `23:47:16.8715114Z`                           | HTTP `200`; commit `7bbdf62fc47e5c38bc43394156aa43cd3db73a98`                                               | `8ef593fe877c1b6cc6cf29541557a5200abef472d697d0723e670100cd1e1a60` |
| `GET https://pedir.mawall.com.br/version.json` às `23:42:53.0010318Z`                                  | HTTP `200`; commit `7bbdf62fc47e5c38bc43394156aa43cd3db73a98`; config fingerprint `sha256:f323292ecc93bf89` | `8e2cb1dec7ecb083ec3e258be4e791696b7699d47185eeb475d1fa6e9fcae7a2` |
| `GET https://restaurant-os.up.railway.app/version.json` às `23:42:53.9860360Z`                         | HTTP `200`; commit `ab500042e24a2cb0cd199429537e0d5bc42b26cd`; config fingerprint `sha256:25a144c0a79ec34b` | `2d23f758925ea0b56eacdc81489d6e06941d79c4296204045e8c85f27b122a1a` |
| `GET https://intelligent-charm-production-277c.up.railway.app/api/health/ready` às `23:42:54.6884365Z` | HTTP `200`; `status=ok`; endpoint público não expõe identidade de release                                   | `01c71ca6ab946790cc076e7318781c64b187d9576fa869bb88df087d22421431` |

As duas versões públicas continuam demonstrando split de release entre menu e
admin. Um `200` de readiness da API não comprova SHA, migration, schema nem
efeito financeiro.

## Hashes dos templates

| Arquivo                                       | SHA-256 observado                                                  |
| --------------------------------------------- | ------------------------------------------------------------------ |
| `go-promotion-request.template.json`          | `fdc50e9863b28ec051712e31d2ca75611162650ef8e9a5ce295d8c030ad61de8` |
| `go-promotion-trust-policy.template.json`     | `c9ebefc83bb72cf4dd6455d87d9d2eda7f42e6720af22383395cc072beb8a995` |
| `go-promotion-railway-identity.template.json` | `5d461353a944024e03066ecfbd77b89a1a75361dfc952ae3c554eedfb6615178` |

## Incidente, desvio e contenção

- Program Truth reancorado passa localmente em `7bbdf62f`, sem promover
  capability nem prova histórica; continua pendente o CI integral no SHA final.
- O runtime test do watchdog reproduziu timeout de hook em duas execuções. Não
  foi alargado nem ocultado; uma execução posterior no gate obrigatório passou
  `4/4`, portanto a boundary permanece classificada como intermitente, não
  resolvida. O adapter R2 novo está coberto pela suíte GO verde.
- `actionlint` oficial `1.7.12` passou nos quatro workflows atuais; o asset
  Windows teve checksum validado antes da execução.
- O primeiro CI same-SHA falhou por uma fixture dependente de Windows. A falha,
  o run, o attempt, o SHA e os zero artifacts foram preservados. A segunda
  rodada passou no Ubuntu, mas não é o SHA final depois do endurecimento.
- O primeiro workflow de segurança same-SHA falhou no audit do lockfile. A
  segunda rodada repetiu a falha no SHA correto; nenhuma vulnerabilidade foi
  ignorada, suprimida ou reclassificada neste gate.
- O preflight production read-only preserva Pix/cartão ligados, mas registra
  `reconcileExplicit=false`, cartão sem settlement em 30 dias e Pix pendente há
  182 horas. Isso mantém pagamentos `BLOCKED`; nenhuma configuração foi alterada.
- O gate local obrigatório avançou além da fixture e reportou `6592/6592`
  unitários da API, mas Jest não encerrou por handles assíncronos abertos. O
  processo foi interrompido manualmente depois de mais de 90 s sem progresso;
  as etapas restantes não executaram e o gate não foi contado como verde.
- Não houve merge, deploy, migration, restart, rollback nem escrita em produção
  ou R2. Pix e cartão permaneceram ligados.
- Não existe aprovador, evidence externa promovível ou receipt válido.

## Adendo após remediação, rebase e promoção — 2026-09-02

As afirmações acima permanecem como registro histórico da primeira rodada; não
descrevem o estado final. O PR #161 eliminou os advisories e reparou a baseline.
Sua cabeça pré-merge `661fa7ba7097fc38af30f2d02b4526eea9036b14`
passou CI/security integrais e, depois do squash, o SHA de `main`
`ea370077af4c2c082c9949ee7c213ee47a466737` ganhou rodadas próprias também
integrais. Em seguida houve backup extraordinário, deploy autorizado dos sete
serviços, smoke e security pós-deploy. A produção convergiu para o SHA exato de
`main`, mantendo Pix/cartão ligados.

A branch do instrumento foi rebaseada sobre esse `main`; o commit duplicado do
pré-requisito foi descartado por patch já upstream, e a árvore antes/depois do
rebase permaneceu idêntica (`df3d499a89f7b4d027fa35356298df71b8e413ef`).
No Node `22.23.1`, a suíte `go-promotion-*` + `strict-zip` passou novamente
`157/157`, sem skip/failure. `actionlint 1.7.12`, `git diff --check` e
`check-program-truth` também passaram localmente.

Durante o rollout serial, o watchdog corretamente detectou frota mista e o
endpoint fail-closed respondeu 503 até a convergência/TTL. O desvio foi causado
por esta promoção, cessou às `2026-09-02T03:35:11.144Z` com readiness/fleet 200
e lags em zero, e não exigiu rollback. A evidência sanitizada atual está em
`go-tool-01-production-promotion-2026-09-02.json`.

A observação posterior terminou às `2026-09-02T04:12:53.9316668Z`, depois de
`1949 s`, com zero 5xx nos logs HTTP dos deployments exatos e sem novo alerta
de divergência/indisponibilidade no watchdog. O autodeploy foi restaurado e
reaberto como `enabled=true` nos sete serviços; a releitura confirmou os mesmos
deployment IDs e o mesmo SHA. A captura sanitizada está em
`go-tool-01-production-final-state-2026-09-02.json`. O smoke reabrível separado
mantém fleet, synthetic e browser como não medidos por seu runner.

A primeira cabeça final candidata, `a56ab55eec3e548981cc34fe8d6a6cb8ce0f7e30`,
não foi aceita: o job `Verified and unknown secret scan` do security run
`33590430440` terminou `FAILURE`. O TruffleHog `3.95.2` reportou zero secret
verificado e um URI desconhecido. A causa eram duas fixtures negativas com URL
credential-bearing literal, usadas para comprovar a recusa de endpoints com
`username/password`; o detector agrupou o mesmo par sintético. A correção
constrói essas URLs em memória por `URL.username`/`URL.password`, preservando o
teste adversarial sem deixar um URI credential-bearing literal no Git. O SHA
`a56ab55e...` permanece histórico e inelegível; a remediação exige nova cabeça
e novas rodadas integrais próprias.

Na primeira repetição local após a remediação, a suíte encerrou `156/157` por
`ENOTEMPTY` ao remover o diretório temporário
`%LOCALAPPDATA%\\Temp\\mawall-go-dist-*` no hook de limpeza do Windows; nenhuma
asserção do instrumento falhou. A repetição focada do producer passou `4/4` e,
logo depois, a suíte integral passou `157/157`, sem skip/failure. O resultado
transitório permanece registrado e não é contado como PASS.

O primeiro scan local do histórico `main..bf28f261...`, com TruffleHog `3.95.2`,
terminou `183` e reabriu o mesmo URI desconhecido no commit anterior
`6deebdc6...`: remover o literal apenas na ponta não o removia do histórico do
PR. A branch foi então condensada de forma recuperável sobre
`main@ea370077...`, sem allowlist nem relaxamento do scanner. A nova cabeça só
pode ser publicada se o scan integral desse novo intervalo terminar `0` e sem
finding.

O dispatch integral de segurança `33591152462` em `fde34f66542a...` confirmou
audit, Semgrep, SPDX e secret scan verdes, mas o ZAP terminou `FAILURE`. O
report real contém zero `FAIL` e sete `WARN`: cache-control, comentário
suspeito, conteúdo não armazenável, fallback CSP, timestamp Unix, aplicação web
moderna e COEP. `fail_action:true` tratava todo warning como fatal e interrompia
o job antes do producer que reabre o JSON e cobra zero Critical/High. A
correção não usa `-I`, ignore ou `continue-on-error`: preserva todos os reports
e deixa o producer semântico bloquear Critical/High. Medium continua exigindo
owner, aceite e expiração no receipt; API/menu, staging autenticado e a triagem
real pertencem ao `GO-TOOL-07` e permanecem `NO_GO`.

A revisão adversarial seguinte tornou também inelegível a cabeça
`b6f8742b3f92...`: encontrou dois defeitos P1 antes do merge. Primeiro, o
verificador Git ainda recusava incondicionalmente `fail_action:false`, apesar
do producer semântico canônico; assim, o próprio gate reprovaria o workflow
corrigido. Segundo, o parser procurava a palavra `High` em todo `riskdesc` e
confundia severidade com confiança — por exemplo, `Medium (High)` virava High.
As execuções CI `33591573103`, security automática `33591573171` e security
manual `33591613599` foram canceladas como obsoletas; nenhuma é contada como
PASS.

A primeira correção adicionou um parser único e estrito que exige concordância
entre `riskcode` e a severidade inicial de `riskdesc`, tratando o texto entre
parênteses apenas como confidence. Metadado ausente, desconhecido, numérico ou
divergente falha fechado. A inspeção do código pinado de
`zaproxy/action-baseline` confirmou que falha operacional/scan error (exit 3,
pull ou exceção) continua chamando `setFailed`; `false` somente permite que
exits de findings 1/2 preservem o report para a catraca semântica, que bloqueia
Critical/High reais.

Uma segunda revisão adversarial rejeitou também o primeiro matcher canônico:
ele conferia presença textual e ainda permitiria um step intermediário fabricar
`report_json.json`. A remediação não tenta interpretar fragmentos YAML. O
verificador confiável fixa o SHA-256 dos bytes integrais do blob Git do workflow
de segurança
(`sha256:b00df8cee4ed49f1fced8f0285c4435fa8600c1bf9eb66b11125c805c81f96c2`),
exige o artifact bruto attempt-scoped criado pela action ZAP pinada e reabre
esse ZIP diretamente. O report bruto e o artifact semântico precisam ter o
mesmo SHA-256, target, candidate SHA e contagens; código do candidato não pode
substituir a proveniência do scan.

A revisão final encontrou outro P1 antes do commit: o workflow de CI era lido
do candidato, mas seu digest era apenas informado, não comparado com uma raiz
confiável. Um candidato poderia substituir os jobs por no-ops com os mesmos
nomes e fabricar artifacts formalmente válidos. A remediação fixa também o blob
Git integral de `.github/workflows/ci.yml` em
`sha256:a56c34d604d76e5800ce02e3fb2741b5edae1bc84db87582394258bc1f2b6aac`.
O único `continue-on-error:true` canônico é uma sonda informativa de produção e
só é aceito quando o arquivo inteiro coincide com esse digest; qualquer mutação
do job, action pinada, producer ou mesmo comentário falha com
`CI_WORKFLOW_DIGEST_MISMATCH`. A primeira rodada focal após o pin (`9/11`)
revelou essa exceção canônica; depois de restringi-la aos bytes confiáveis, a
repetição passou `11/11`.

A primeira execução remota aparentemente final mostrou por que status verde
sozinho não basta. O CI `33593445798` reportou `SUCCESS` nos 12 jobs do head
`976d0c06c6b60fed6377c69e672bfb6895f5844a`, incluindo 8/8 shards e o agregado
de 356 casos. Porém a reabertura do artifact final `9833103476` encontrou
`candidateSha/sourceSha=b78606e1409f783a41b56d817fcfe431b349a347`, o merge sintético criado pelo
evento de PR, não o head candidato. O workflow usava `github.sha` e o checkout
default; portanto esses artifacts e o SBOM automático da mesma forma de evento
foram classificados como inelegíveis. O security manual `33593492559` estava
corretamente preso a `976d0c06...`, mas não substitui CI same-SHA. Nenhum merge
foi feito com essa evidência divergente.

A primeira correção define uma única identidade
`pull_request.head.sha || merge_group.head_sha || github.sha`, obriga todos os
11 checkouts dos workflows CI/security a usar esse `ref`, materializa o base SHA
exato do diff sem trocar o HEAD e passa a mesma identidade a build, shards,
agregado, SBOM e ZAP. Remover o `ref`, voltar a `github.sha` direto ou perder a
materialização do base reprova o contrato local; qualquer outra mudança também
invalida os pins integrais acima.

Uma revisão independente do primeiro run dessa correção encontrou outra fonte
de identidade antes do merge: `check-web-browser-quality.mjs` prioriza
`BROWSER_QUALITY_SOURCE_SHA`, mas, sem ela, usa `GITHUB_SHA`. Em evento de PR,
isso ainda gravaria o merge sintético em `fingerprints.sourceSha`, enquanto o
manifesto externo exigiria o head candidato. O CI `33596278053` em
`2038f365...` foi cancelado como obsoleto e não conta como PASS. Os security
runs `33596278027` e `33596316692` produziram SBOM e ZAP internamente coerentes
nesse SHA, mas passaram a ser históricos assim que esta nova correção criou
outro commit. A remediação exporta explicitamente
`BROWSER_QUALITY_SOURCE_SHA=${{ env.CANDIDATE_SHA }}` no shard e o contrato do
workflow impede sua remoção. CI e security integrais precisam ser repetidos no
novo SHA; nenhum verde anterior é reutilizado.

A mesma auditoria confirmou dois limites fora deste bloco: CodeQL continua
pulado e a associação do upload CodeQL ao SHA pertence ao `GO-TOOL-07`; a ronda
`schedule` de security já tinha um caminho de `BASE_SHA` vazio que precisa de
correção naquele gate. Nenhum dos dois foi usado como PASS ou expandido
silenciosamente para dentro do `GO-TOOL-01`.

A primeira reabertura autenticada do artifact bruto real `9831815489` falhou
fechado com `GITHUB_ARTIFACT_ZIP_INVALID`: o ZIP real do GitHub usa data
descriptor, enquanto os ZIPs sintéticos anteriores não usavam. O parser foi
então ampliado somente para descriptor de 16 bytes com assinatura
`0x08074b50`, CRC32 e tamanhos exatos iguais ao diretório central; descriptor
sem assinatura/divergente, header local populado, ZIP64, criptografia, traversal
e bytes fora do layout continuam recusados. A repetição autenticada pelo client
real passou no archive `sha256:32dced73...`: três arquivos, report
`sha256:23d530ce...`, 12 alertas, Critical 0, High 0, Medium 4, Low 2 e
Informational 6. Essa evidência histórica prova compatibilidade/proveniência,
mas não substitui o security artifact do SHA final.

Um segundo `ENOTEMPTY` de cleanup ocorreu na primeira matriz focada desta
revisão, novamente depois de todas as asserções funcionais passarem. Como a
intermitência já havia se repetido, o hook Windows passou a usar os retries
nativos de `fs.rm` (`maxRetries=5`, `retryDelay=50 ms`). Depois disso, o teste
focado do producer passou `5/5` e a suíte intermediária passou `161/161`. Após
os pins integrais dos workflows de CI e segurança, a prova raw/semântica e o
suporte estrito ao ZIP real, a suíte intermediária passou `164/164`, com zero
fail/cancel/skip/todo, em `2026-09-02`. Sintaxe `13/13`, Program Truth,
`git diff --check`, Prettier e actionlint dos quatro workflows também passaram;
o primeiro actionlint desta rodada apontou apenas um caminho de workflow
inexistente informado no comando local, e a repetição sobre os quatro arquivos
reais terminou exit `0`.

O contrato amplo `pnpm check:recovery-contract` foi repetido depois dessas
mudanças e passou `511/511`, com zero fail/cancel/skip/todo. Após a correção da
identidade de PR, a suíte GO/ZIP passou `165/165` e o contrato amplo passou
`512/512`, ambos com zero fail/cancel/skip/todo. Assim, o suporte
ao ZIP real, os vínculos ZAP e os pins integrais de CI/security também ficaram
cobertos pela bateria recovery/release completa, não apenas pela suíte GO
focada.

Depois do binding explícito de `BROWSER_QUALITY_SOURCE_SHA`, a matriz foi
repetida: GO/ZIP `165/165`, recovery/release `512/512`, sintaxe `32/32`,
Program Truth, Prettier, `git diff --check` e actionlint `1.7.12` nos quatro
workflows passaram. Esses resultados são locais e não substituem a nova CI ou
security no SHA que contém a correção.

Este adendo não transforma o release em GO: CodeQL permaneceu pulado, signer,
trust roots, readers externos, approvals e receipt real continuam ausentes. A
cabeça final do PR #160 deve ganhar CI/security próprios; runs do pré-requisito
não podem ser reaproveitados.
