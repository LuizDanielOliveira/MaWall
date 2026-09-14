# REL-00 — verificação local do release candidate

Este runbook cobre a fundação local e **fail-closed** de REL-00. Ele não faz
deploy, não lê contas externas e não transforma um PASS local em autorização de
produção. A promoção, o inventário de deployment IDs, backup/restore, smoke de
staging e o ensaio completo de rollback continuam como gates externos de
REL-01.

## Contrato do candidato

O snapshot versionado
[`docs/releases/rel-00-beta-candidate.json`](../releases/rel-00-beta-candidate.json)
congela sete coisas:

1. a branch autorizada para o candidato;
2. a base da policy de migrations, separada de qualquer alvo de rollback;
3. a identidade do schema Prisma (head, quantidade e fingerprints do corpus e
   do datamodel);
4. o perfil funcional da primeira beta, com as mesmas chaves canônicas do
   backend e capacidades condicionais em estado seguro;
5. a estratégia e a referência de rollback production por serviço;
6. o SHA-256 e o estado do inventário Railway production versionado;
7. a decisão `NO_GO`, seus blockers nominais e o perfil FULL sandbox bloqueado.

O inventário autenticado atual é `AUTHENTICATED_PARTIAL`: preserva somente IDs
e deployments realmente observados e mantém `BUILD_ONLY`, `ABSENT` ou `null`
onde a leitura externa não provou o fato. Um ID fabricado seria pior que um
campo vazio. Esse inventário production não fornece IDs ao ensaio staging;
REL-01 exige um snapshot staging-before separado e completo.

O SHA final do candidato não fica escrito no próprio arquivo versionado. Isso
criaria uma referência impossível: editar o manifesto para inserir o SHA muda o
SHA do commit. A ligação inequívoca acontece no comando, que exige o SHA
completo, compara-o ao `HEAD`, injeta-o nos builds e grava-o no evidence.

## Uso

Na raiz `restaurant-os/`, com Node `22.23.2` e pnpm `11.26.0`:

```powershell
$candidateSha = git rev-parse HEAD
$candidateBranch = git branch --show-current
pnpm.cmd release:verify --candidate-sha=$candidateSha --candidate-branch=$candidateBranch
```

Não use SHA curto. Não use o nome esperado da branch sem antes lê-lo do
checkout. O comando deve receber exatamente o que será julgado.

## Ordem dos gates

1. branch e SHA informados devem coincidir exatamente com o checkout;
2. Node e pnpm devem coincidir exatamente com `package.json`;
3. a worktree deve estar limpa, salvo o arquivo local não versionado
   `restaurant-os/.claude/settings.local.json`;
4. o snapshot deve estar versionado no próprio candidato, ter o perfil beta
   exato, identidade do schema atual e apontar somente para commits reais
   ancestrais;
5. a instalação com lockfile congelado e a geração do Prisma Client devem
   passar no Node/pnpm exatos;
6. `check:program-truth` deve passar;
7. isolamento de tenant, escopo de consultas, registro das integrações,
   recovery, deploy e observabilidade devem passar nos contratos centrais;
8. as flags do snapshot devem corresponder exatamente ao catálogo canônico
   `RELEASE_CAPABILITY_DEFINITIONS` do backend;
9. API deve passar lint, typecheck, build, unitários, integração e E2E em bancos
   descartáveis; a integração canônica inclui MONEY-01;
10. os canários JOB-01 devem provar processos reais com estado descartável;
11. admin deve passar lint/typecheck/testes e storefront deve passar
    typecheck/testes puros e DOM;
12. todas as migrations adicionadas ou alteradas desde
    `migrationPolicy.baseSha` são
    analisadas pelo mesmo parser do rollback drill; drop, delete/truncate,
    alteração incompatível e SQL procedural não demonstravelmente aditivo
    bloqueiam o candidato;
13. backup, synthetic, watchdog externo, configuração Prometheus/Alertmanager e
    imagens de produção devem passar;
14. admin e storefront são reconstruídos com `APP_GIT_SHA=<candidateSha>` e
    passam os gates reais de Chromium/Firefox/jornada;
15. os dois `version.json` e as meta tags passam no contrato existente, e o modo
    strict exige SHA não nulo e igual ao candidato;
16. os scans existentes de credenciais de fixture e de segredos nos bundles
    devem passar.

O STOP-SHIP do tenant guard tem promoção em duas fases, fora deste PASS local:
primeiro API-only em `canary`, retendo deployment IDs N-1 de workers/consumer;
depois de 60 min + 24 h e novo receipt JIT, `enforce` no mesmo SHA em toda a
frota. Não inclua workers/consumer no primeiro redeploy. O procedimento, matriz
N/N-1, abort e evidência estão em
[`tenant-guard-canary.md`](./tenant-guard-canary.md).

As suites com banco exigem `TEST_DATABASE_URL` apontando para um PostgreSQL
local autorizado a criar e remover bancos descartáveis. Os canários de jobs
também exigem Redis/Redpanda locais. Docker e navegadores reais são requisitos
do gate: ferramenta ausente ou teste pulado não vira PASS.

`SITE-01` não faz parte deste candidato por decisão do dono e deve ser tratado
em trabalho separado. O verificador não constrói, testa nem publica o site.

O primeiro erro encerra o gate com código diferente de zero. Isso é intencional:
nenhuma etapa posterior pode transformar um preflight inválido em PASS.

## Evidência

Cada execução que recebe um SHA sintaticamente válido grava, por substituição
atômica:

```text
artifacts/release/<candidateSha>/evidence.json
```

O arquivo contém somente branch/SHA, versões de ferramentas, timestamps,
status, fingerprints públicas e resumos curados. Ele não contém stdout,
variáveis de ambiente, `DATABASE_URL`, tokens, conteúdo de cliente nem SQL cru.
Mensagens de erro passam por redação adicional antes de serem persistidas.

`artifacts/release/` é local e ignorado pelo Git. Depois do PASS, registre o hash
do evidence no manifesto operacional externo de REL-01; não versione o evidence
e não o trate como prova de deploy.

## Interpretação

- `PASS` significa que toda a bateria local listada acima passou para aquele
  SHA, inclusive bancos descartáveis, processos, Docker e navegador.
- `NO_GO` significa que o candidato não pode ser promovido; consulte
  `failedPhase` e a fase com `status: "FAIL"`.
- ausência de evidence não é PASS. Em particular, argumento de SHA ausente ou
  malformado termina antes da criação do diretório porque não existe identidade
  confiável para nomeá-lo.
- PASS local não cobre credenciais, estado da nuvem, deployment IDs, backup
  real/frescura R2, restore de produção, browser credentialed de staging ou
  observação após deploy.

## Rollback

`migrationPolicy.baseSha` (`1dcb53badf370fe3274e380974d97daae2b584f4`)
serve apenas à análise de migrations e nunca é alvo global de rollback. Os
alvos production são resolvidos por serviço contra o inventário versionado.
Julgue-os sem editar o snapshot:

```powershell
pnpm.cmd release:rollback-check
```

Esse gate só pode declarar `ROLLBACK_STRUCTURE_VALID`: ele aponta targets
versionados/ancestrais, mas não autentica Railway, não prova frescor e nunca
autoriza promoção. Somente após receipt externo autenticado e fresco o
planejamento operacional pode usar os SHAs publicados:

```powershell
pnpm.cmd rollback:deploy:plan --current=<sha-publicado> --target=<sha-alvo>
```

Se houver migration incompatível na janela, rollback apenas de artefato é proibido. O
planejador direcionará para correção forward, rollback de migration ensaiado ou
restore do backup imediatamente anterior. Nenhuma dessas ações é executada por
`release:verify`.
