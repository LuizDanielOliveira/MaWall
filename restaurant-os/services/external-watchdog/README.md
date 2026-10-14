# MaWall external watchdog

Cloudflare Worker com uma unica dependencia de runtime (`aws4fetch`, fixada) para
assinar leituras S3 do R2. O Cron roda a cada cinco minutos, mas o codigo aplica as cadencias 5/15/60
minutos em KV. O heartbeat synthetic canonico fica em Durable Object com SQLite;
o estado dos probes e do Alertmanager continua em KV. `POST /heartbeat`,
`POST /alerts` e `GET /metrics` usam o mesmo Bearer secreto; nenhum receiver
aceita texto livre para retransmissao.

O deploy novo e inerte: sem `WATCHDOG_ACTIVATION` ele nao faz fetch, nao le R2 e
nao escreve KV. Configuracao e operacao estao em
`docs/runbooks/observability-watchdog.md`.

Quatro regras que o codigo aqui defende, cada uma paga com um defeito real:

1. **Nada de `redirect: "error"`.** O runtime de Workers recusa essa opcao com
   `TypeError` antes de abrir conexao, e em Node ela e valida — ou seja, a suite
   fica verde enquanto producao fica cega. `REDIRECT_MODE` em `src/alerts.mjs` e
   a unica fonte, e `test/delivery.test.mjs` reprova qualquer reintroducao.
2. **O Cron nao pode morrer calado.** `scheduled()` chama `runScheduledSafely`;
   erro de configuracao vira log, `cron:<ambiente>:last-error` em KV e alerta.
3. **Fonte que nunca existiu nao grita.** O dead-man so cobra quem ja bateu
   ponto ou quem foi declarado em `WATCHDOG_DEADMAN_SOURCES`.
4. **Um verde pertence a um release — e o release chega por servico.** O tag
   SHA-40 da version metadata continua sendo a identidade do deploy, mas a
   expectativa de cada superficie vem de `WATCHDOG_RELEASE_ROSTER` (ver abaixo).
   Superficie servindo algo que nao e a entrada dela falha como
   `RELEASE_IDENTITY_DIVERGED` na primeira observacao e AVISA na segunda
   seguida (um tick de graca para a reetiquetagem, que chega depois de a
   frota convergir — medido em 05/09/2026). Quem o contrato de
   deploy EXCLUI do rollout (`synthetic-monitor` desde 24/08, `db-backup`
   desde 02/09) nao e cobrado por versao: a deriva vira log
   (`WATCHDOG_*_RELEASE_DRIFT`), porque um SEV2 sem acao possivel ensina a
   ignorar o proximo.
5. **Ler backup nao concede apagar backup.** Nao existe binding R2 nativo. O
   adapter S3 aceita apenas token `Object Read Only`, prefixo diario canônico e
   as operacoes `list/get/head`; corpo, XML, redirect e chave sao limitados e
   validados antes do uso. Assinatura, fetch e body compartilham um prazo de 4
   segundos, e paginacao sem pagina terminal nunca produz verde.

O Wrangler fica fixado neste workspace. `pnpm --filter
@restaurant-os/external-watchdog check:config` executa um `deploy --dry-run`
local, sem credenciais nem telemetria; o gate raiz `test:external-watchdog`
executa esse dry-run antes da suíte. Um deploy real deve receber
`--tag <git-sha-completo>`; sem esse tag a ativacao falha fechada.

A ordenação do heartbeat synthetic é
`SERIALIZED_DURABLE_OBJECT_SQLITE_V1`. Cada ambiente usa exatamente um objeto
nomeado `<environment>:synthetic-monitor`: chamadas RPC concorrentes desse fluxo
são serializadas no mesmo objeto e o estado canônico é gravado em SQLite antes
da resposta. Staging e production não bloqueiam uma à outra; probes,
Alertmanager e outros fluxos tampouco passam por esse singleton. A suite de
runtime cobre concorrência, retry idêntico, conflito, regressão, persistência
após eviction, binding e migração SQLite.

O texto que chega ao dono vive so em `src/message.mjs`, em portugues e na ordem
"o que quebrou, desde quando, o que fazer" — o detalhe tecnico fica por ultimo.

Desde a tarefa 138 o alerta da frota (`api-fleet`) diz QUAL peca caiu e como
(`problems[].component`/`kind` de `/health/fleet`, por lista fechada em
`src/fleet-problems.mjs`; nome fora dela vira "uma peca nao identificada" e
nunca e repassado; sem lista legivel, diz que nao sabe qual) — gravidade,
limiar e deduplicacao nao mudaram. So chega ao Discord depois de o Worker ser
republicado, e essa publicacao e manual, do dono e com a credencial dele
(`wrangler deploy --tag <sha>`; passo a passo em
`docs/releases/evidence/watchdog-readonly-release-diagnosis-2026-09-22.md`).

## `WATCHDOG_RELEASE_ROSTER`: a frota publica em pedacos

A Railway constroi por servico. Cada `deploy/railway/<servico>/railway.json`
declara `watchPatterns`, e um push que nao toca esses padroes **nao** reconstroi
aquele servico — de proposito. Logo a frota fica legitimamente em varias versoes
ao mesmo tempo. Medido no ar em 29/08/2026, com o vigia ja etiquetado para o
HEAD do `main`:

| superficie | commit no ar | mudou algo dela? |
| --- | --- | --- |
| API `/health/fleet` | `f00201a1` | sim |
| admin `/version.json` | `2bdd402c` | nao (`git diff 2bdd402c..f00201a1 -- apps/web/` vazio) |
| menu `/version.json` | `61156dc8` | nao (`git diff 61156dc8..f00201a1 -- apps/menu/` vazio) |

Comparando as tres contra um numero so, o vigia mandou **quatro SEV2 em trinta
minutos** sem nada de errado em producao. Esse e o mesmo argumento que ja tinha
tirado o `synthetic-monitor` da cobranca em 24/08 ("a versao dele fica para tras
POR DESENHO e nenhuma janela alcanca isso"); a medicao mostrou que a linha nao e
pertencer ao roster, e sim ter mudado **neste** release.

A var carrega a expectativa por servico, sem dois-pontos porque
`wrangler deploy --var CHAVE:VALOR` corta no primeiro:

```
release=<sha>,restaurant-os-api=<sha>,restaurant-os-web=<sha>,restaurant-os-menu=<sha>
```

- **Quem calcula:** `scripts/release-roster.mjs`, no CI, com `git log -1
  --first-parent -- <watchPatterns>`. `--first-parent` e obrigatorio: sem ele a
  resposta e o commit de dentro do branch, que a Railway nunca constroi.
- **Quem entrega:** `.github/workflows/watchdog-release-tag.yml`, disparado pelo
  `deployment_status` **success** da Railway — o unico evento que significa "a
  frota convergiu". Disparar por `push` travaria a propria frota: a Railway so
  promove com a check suite verde. Dois cuidados de ordem, medidos em
  02/09/2026: o grupo de concorrencia e por SHA publicado e no job (os eventos
  por servico do mesmo release se deduplicam; um evento de outro release, ou um
  que o `if:` descarta, nao cancela o run legitimo), e uma guarda recusa
  etiquetar um commit que e ancestral estrito do HEAD atual de `main` (o
  `success` atrasado do release anterior chegava depois da frota nova e
  etiquetava para tras). `workflow_dispatch` nunca e barrado pela guarda.
- **Quem le:** `readReleaseRoster` em `src/config.mjs`.
- **Amarra obrigatoria:** `release=` tem de bater com o `--tag` deste deploy.
  `keep_vars: true` faz vars sobreviverem, e um roster de ontem absolveria
  justamente o servico que ficou para tras.
- **Qualquer defeito devolve `null`**, e `null` e a comparacao global estrita de
  antes — a mais rigorosa das duas. Roster ilegivel nunca derruba o Worker e
  nunca absolve ninguem.

Isto **nao** afrouxa a deteccao: servico cujas entradas mudaram e que nao subiu
passa a ser cobrado contra o commit que ele deveria servir. E o caso de
08/08/2026, quando API e workers ficaram oito commits atras porque os commits que
os tocavam tiveram CI vermelho, e nada acusou.

O que ele **nao** pega, dito por extenso: mudanca que altera o artefato sem
tocar nenhum `watchPattern` daquele servico (variavel do painel da Railway,
imagem base, dependencia resolvida fora do lockfile). Nesses casos o servico
serve bytes diferentes com o mesmo commit esperado, e o vigia continua cego —
como ja era. `configFingerprint` cobre a parte de configuracao publica dos dois
frontends; o resto continua sem sensor.

Re-sincronizacao manual do commit publicado (inclusive rollback deliberado).
A politica atual usa o gate local e nao executa GitHub Actions. O emissor
valida o SHA e prova o roster pelo historico Git; qualquer erro interrompe o
procedimento. Execute no checkout completo, depois da atestacao de release:

```powershell
cd restaurant-os/services/external-watchdog
$env:RELEASE_SHA = '<sha completo do commit publicado>'
$roster = node ./scripts/emit-release-roster.mjs --roster-stdout
if ($LASTEXITCODE -ne 0) { throw 'Nao foi possivel provar o roster' }
pnpm exec wrangler deploy --tag $env:RELEASE_SHA --var "WATCHDOG_RELEASE_ROSTER:$roster"
if ($LASTEXITCODE -ne 0) { throw 'Deploy do vigia falhou' }
curl.exe -o NUL -w '%{http_code}\n' https://mawall-external-watchdog.tisoudrop.workers.dev/
```

Sem `--roster-stdout`, a saida continua sendo a tabela para revisao humana.
`GITHUB_OUTPUT` permanece compativel com consumidores legados; nenhuma variavel
de Actions e necessaria para o caminho manual.

O `404` do ultimo comando e o unico veredito bom: `503` significa etiqueta
invalida, e um vigia em 503 nao sonda, nao alerta e nao escreve estado.
