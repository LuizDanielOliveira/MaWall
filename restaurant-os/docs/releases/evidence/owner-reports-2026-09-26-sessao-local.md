# 26/09/2026, sessão local: o que foi lido na Railway, o portão no Windows e o bloco D

Registro para o Program Truth. A base é o `main`
`6dfcae9271d515e532e73ec30d98add7d90fc4b2`, o merge da #365. Continua o
[relato do dono de 26/09](./owner-reports-2026-09-26.md) e os registros
[do dia](./publication-and-owner-reports-2026-09-25.md) e
[da noite](./owner-reports-evening-2026-09-25.md) de 25/09.

**Fonte:** sessão local do MaWall em 26/09/2026, na máquina Windows do dono,
com o Railway CLI autenticado, Node 22.23.2 portátil e worktrees LF criados a
partir de `6dfcae92`. Este registro separa duas coisas. **Leitura** é o que a
sessão mediu com comando reproduzível: o inventário sanitizado da Railway, o
smoke de release, a leitura dos manifestos de backup (os três JSONs versionados
ao lado deste arquivo), os logs dos serviços de backup e o portão local. As
leituras de valor de flag (`true`/`false`, `enforce`, `read-only`, `resend`)
foram feitas por script que mascara valores; nenhum segredo foi impresso,
gravado ou transcrito, e os booleanos sobre chaves ("idêntica nos cinco", "32
bytes") foram calculados sem exibir o valor. **Relato** continua sendo o que o
dono contou, e está no [relato de 26/09](./owner-reports-2026-09-26.md).
Leitura vira linha de evidência com SHA no Program Truth e muda o estado
observado; só a leitura que o blocker pede fecha o blocker, e nenhum muda de
estado hoje. O e-mail `admin@demo.com` é valor de flag já registrado por relato
na #365; nenhum e-mail de pagador aparece aqui. Horas em UTC.

## O roteiro, item a item

| Item | Leitura de 26/09 (sessão local)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | O que fecha ou muda                                                                                                                                                                                                                                                                                                                                | O que ainda falta                                                                                                                                                                                                                                                                                                                                                                |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A2   | `SUPER_ADMIN_EMAILS=admin@demo.com` na API (valor de flag lido); `IMPERSONATION_ENABLED=false` nos cinco serviços de backend.                                                                                                                                                                                                                                                                                                                                                                                                                            | O achado 1 do relato passa de relato a leitura. `BLK-SUPPORT-ACCESS-001` ganha a observação; a impersonação continua desligada.                                                                                                                                                                                                                    | Valor trocado por conta real com MFA, lido com data; conta de demonstração ausente ou desativada no banco de produção; nenhum grant antes disso.                                                                                                                                                                                                                                 |
| A3   | API `intelligent-charm` e os quatro workers em `76f89a87` (#362) desde 04:27–04:28, com head `20260926120000_ifood_merchant_probe_waiver` (258 migrations) na `/version` da API; painel em `b08c0c21` (#363); loja em `4e1122d7`. A #368 regrava o `schemaActual` do manifesto beta (256 → 258) pelo mesmo tooling do gate.                                                                                                                                                                                                                              | O roteiro dizia produção em `8010f61a` e #359–#365 sem publicação; ficou desatualizado às 04:27 (auto-deploy por push; #363–#365 SKIPPED nos serviços de backend pelos watchPatterns).                                                                                                                                                             | `pnpm release:preflight` continua `NO_GO`: o manifesto ainda aponta o inventário de 23/09 (stale, mais de 24 h; o de hoje está versionado mas não religado ao `railwayInventoryBinding`), `rollbackTargetSha` `6d720b20` (256) atrás da produção, e o drop-index de 25/09 sem exceção revisada. Convergência de identidade (mesmo SHA em todos os serviços) só se o dono quiser. |
| A4   | Migration da dispensa do Merchant (#360) já publicada na API. Por leitura: `IFOOD_ORDERS_ENABLED=true` e `INTEGRATION_SYNC_ENABLED=true` nos cinco; `IFOOD_ENABLED=false`, `INTEGRATION_WRITES_ENABLED=false`, `WEBHOOKS_ENABLED=false`, `IFOOD_WEBHOOK_ENABLED=false`; `IFOOD_PLATFORM_CLIENT_ID` (UUID, prefixo `a448a87e`) e `IFOOD_PLATFORM_CLIENT_SECRET` só na API; `IFOOD_PRODUCTION_GRANT_KEY` idêntica nos cinco e no formato de 32 bytes (booleanos).                                                                                          | Passos 1 e 3 do roteiro de ativação passam de relato a leitura; `BLK-IFOOD-001` ganha a observação.                                                                                                                                                                                                                                                | Loja autorizada no Portal, Verificar acesso, grant emitido por conta real e pedido real; D3, D4 e D5 sem merge.                                                                                                                                                                                                                                                                  |
| A5   | O inventário lista `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` e `ALERTS_ENGINE_ENABLED` na API (só nomes).                                                                                                                                                                                                                                                                                                                                                                                                                                 | O canal de Web Push está configurado no processo.                                                                                                                                                                                                                                                                                                  | Inscrição de push de um usuário com `alert.manage` e um alerta de teste recebido no aparelho; exige ler o banco.                                                                                                                                                                                                                                                                 |
| A6   | Por leitura: `PUBLIC_DELIVERY`, `PUBLIC_ADDRESS_MAP`, `PUBLIC_CARD_ONLINE` e `PUBLIC_PIX_ONLINE` valem `true` na API e `false` nos quatro workers; `PUBLIC_COUPON`, `PUBLIC_VOUCHER_ON_DELIVERY`, `PUBLIC_PICKUP`, `PUBLIC_STOREFRONT` e `COURIER_LINK` valem `true` nos cinco.                                                                                                                                                                                                                                                                          | O achado 2 do relato passa a leitura: a divergência existe. `BLK-PUBLIC-LINK-001` ganha a observação.                                                                                                                                                                                                                                              | Decisão do dono (alinhar os workers ao manifesto ou o manifesto ao que se quer) e a leitura da frota sem divergência.                                                                                                                                                                                                                                                            |
| B1   | `collect-railway-inventory.mjs` às 05:32: `AUTHENTICATED_PARTIAL`, 11 findings ([JSON](./railway-inventory-76f89a87-2026-09-26.json), só nomes de variáveis). Sem `--retained-volume=fb3de47d…` o coletor recusa com `RAILWAY_INVENTORY_PROJECTION_INVALID`: é o volume desanexado.                                                                                                                                                                                                                                                                      | Substitui o inventário de 23/09 como referência do que está configurado (nomes por serviço, com data). Entra em `evidence[]` do Program Truth.                                                                                                                                                                                                     | Religar ao manifesto beta (`railwayInventoryBinding`) para o preflight; os valores de flag lidos pela sessão não são persistidos, por desenho.                                                                                                                                                                                                                                   |
| B2   | `release-smoke.mjs` às 05:32–05:33, token de observabilidade só em memória: `api PASS` (`76f89a87`, head `20260926120000`), `admin FAIL` (serve `b08c0c21`), `menu FAIL` (serve `4e1122d7`); fleet, synthetic e browser não aferidos por desenho ([JSON](./release-76f89a87-smoke-2026-09-26.json)).                                                                                                                                                                                                                                                     | As duas falhas são de SHA esperado, não de disponibilidade: cada superfície está no último commit que a toca. Entra em `evidence[]`. Achados sobre o runbook: `pnpm release:smoke -- …` com `--` falha no pnpm 11.26 (o `--` é repassado ao script); `--base-url` é a loja e o painel vai em `--admin-url`; sem token o runner recusa `--api-url`. | Um smoke com todas as superfícies no mesmo SHA (ou o runner aceitando watchPatterns); leitura da frota.                                                                                                                                                                                                                                                                          |
| B3   | `verify-recovery-backups-readonly.mjs` às 05:43: `VERIFIED_THREE_MANIFESTS_AND_HEAD_ONLY`; backups de 25/09 06:16, 24/09 06:17 e 23/09 06:20 (IDs `9c823354`, `4a3869bf`, `b753ce24`; produtor `4a38744e`; ~208 MB cifrados cada), o último com 23,45 h; os três no head `20260923150000` (256), anteriores ao #360 ([JSON](./recovery-backups-readonly-2026-09-26T05-43-27-559Z.json)). Logs: `mawall-backup` COMMITTED em 23, 24 e 25/09 por volta de 06:15; `db-backup-watchdog` `watchdog_healthy` às 01:46 de 26/09 (19,49 h; 2.557.555.552 bytes). | Os "três backups atuais naturais" passam de relatados a lidos por manifesto e HEAD (1 LIST, 3 GET e 3 HEAD de manifesto, 3 HEAD de dump, zero escrita, zero restore). Entra em `evidence[]`; `BLK-BACKUP-001` ganha a observação.                                                                                                                  | `pnpm backup:check --latest daily` não rodou: exige credencial R2 somente leitura na sessão (a tentativa com as variáveis do container `mawall-backup` injetadas por `railway run` falhou com `STORAGE_LIST_FAILED`, causa `ENOENT`). Restore de um dos três no schema atual; atestação do cron.                                                                                 |
| B4   | Não rodado. Os JSONs de 23/09 (`mawall-psp-payment-readonly/1`) vieram de um script privado que não está no repositório.                                                                                                                                                                                                                                                                                                                                                                                                                                 | Nada muda.                                                                                                                                                                                                                                                                                                                                         | Ver "Perguntas ao dono".                                                                                                                                                                                                                                                                                                                                                         |
| B5   | Por leitura: `RETENTION_SWEEP_ENABLED=true` e `RETENTION_PURGE_ENABLED=true` nos cinco; `AI_MODE=read-only` nos cinco, sem `AI_PROVIDER`, `OPENAI_API_KEY` ou `ANTHROPIC_API_KEY`; `MAIL_ENABLED=true` e `MAIL_PROVIDER=resend` na API, com `MAIL_PROVIDER_SECRET_REF`, `MAIL_FROM_ADDRESS` e `MAIL_FROM_NAME` presentes (nomes).                                                                                                                                                                                                                        | Retenção e e-mail passam de relatados a lidos como ligados; `BLK-PRIVACY-001` e `BLK-EMAIL-001` ganham a observação. A evidência `EV-20260825-MAIL-001-005` não existe no repositório; o inventário de hoje passa a ser a referência.                                                                                                              | Efeito da varredura/purga (contagens por classe no log e no volume); um envio real `SENT`; SPF/DKIM/DMARC; endereço da sede, revisão jurídica do DPA e do aviso, região no painel, tabletop de incidente.                                                                                                                                                                        |
| B7   | `pnpm gate:local -- --required` na `main` `6dfcae92`: 36,8 min, 51/53 (seção própria abaixo).                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Confirma o #359 (spec do piloto isolado) e o #364 (Chrome achado sem `CHROME_BIN`); as duas vermelhas são do ambiente Windows, não do candidato.                                                                                                                                                                                                   | Etapa 11: contorno no portão ou issue no actionlint; etapa 29: #370.                                                                                                                                                                                                                                                                                                             |
| B8   | Inventário: `postgres-volume` com 3.832 MB de 5.000 (76,6%) num instante; `postgres-volume-gYAq` (`fb3de47d`) `retained: true`, sem serviço, 136 MB de 5.000 (`railway status`: desanexado). `railway volume list` não lista o volume do Postgres.                                                                                                                                                                                                                                                                                                       | Bate com a captura de 77% de 25/09; o achado 3 do relato passa a leitura: o volume existe e não tem dono.                                                                                                                                                                                                                                          | Série de métricas (ritmo), TTL e dimensionamento; apagar o `gYAq` ou justificar por escrito.                                                                                                                                                                                                                                                                                     |
| B9   | Este registro; três linhas novas em `evidence[]` e observações "26/09 (leitura da sessão local)" em dez blockers; projeção reancorada em `6dfcae92`.                                                                                                                                                                                                                                                                                                                                                                                                     | O Program Truth passa a ter a leitura de hoje com SHA.                                                                                                                                                                                                                                                                                             | Merge desta PR; nova reancoragem quando o baseline passar de 25 commits ou 7 dias.                                                                                                                                                                                                                                                                                               |

## Portão B7 na máquina Windows: 51/53 e as duas causas

`pnpm gate:local -- --required` na `main` `6dfcae92`, worktree limpo, Node
22.23.2, sem `CHROME_BIN` (o #364 acha o `chrome.exe` sozinho): 36,8 min.
Unitários da API 8208/8208 (616 suítes); integração com Postgres real 828/828
(105 suítes, incluindo o spec do piloto do iFood que o #359 isolou); conta nova
ponta a ponta 40/40 invariantes; salão 3D no navegador OK. Na noite anterior,
em `f3e488fe`, a mesma máquina fechou 50/53 com a etapa 52 reprovando pelo spec
do piloto contaminado por conexões de outros specs; o #359 corrigiu isso e a
etapa está verde em `6dfcae92`.

**Etapa 11, lint de workflows: é deadlock, não reprovação.** actionlint 1.7.12
(asset `windows_amd64` baixado pelo #364) e shellcheck 0.11.0 (winget) travam
com CPU perto de zero quando o script de um `run:` passa de cerca de 4 KiB.
Reproduzido com workflow sintético fora do repositório: 3.831 bytes passa em
0 s; 7.692 e 12.892 bytes travam. Em `security.yml`, o passo 2 ("Prove local
rules and scan with no runtime network", 6.209 bytes) é o único acima do
limite; `ci.yml`, com 73 passos, passa em 1 s. É o deadlock do pipe anônimo de
4 KiB do Windows entre o actionlint e o shellcheck que ele invoca: a etapa não
falha, fica pendurada (675,5 s até ser encerrada à mão; o portão registra
código `4294967295`). Cabe issue no `rhysd/actionlint` ou contorno no portão;
até lá o lint de workflows continua sendo provado em Linux.

**Etapa 29, app desktop: flake do Windows.** `ENOTEMPTY: directory not empty,
rmdir 'C:\…\Temp\mawall-main-test-…'` no `rmSync` recursivo da pasta
temporária, dentro do `t.after` (no portão caiu o teste 34,
`--mawall-quit=installer`). Em rodadas isoladas caíram dois testes diferentes
pelo mesmo motivo (84/86 e 85/86) e a seguinte fechou 86/86: corrida entre o
`rmSync` e um handle ainda aberto na pasta, não defeito do app. A #370 põe
`maxRetries: 10, retryDelay: 100` nos três `t.after`; depois dela, três rodadas
seguidas 86/86.

## Produção na Railway (leitura, `railway deployment list --json` e inventário, 05:30–05:45)

| Serviço (Railway)                | Commit servido    | Estado  | Criado (UTC)   | Observação                                                                                                                 |
| -------------------------------- | ----------------- | ------- | -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| api `intelligent-charm`          | `76f89a87` (#362) | SUCCESS | 26/09 04:27:59 | `/version`: head `20260926120000`, 258 migrations; o anterior `001b0a2e` (#360, 03:19) está REMOVED                        |
| `restaurant-os-worker`           | `76f89a87`        | SUCCESS | 26/09 04:28:00 |                                                                                                                            |
| `restaurant-os-worker-outbound`  | `76f89a87`        | SUCCESS | 26/09 04:27:59 |                                                                                                                            |
| `restaurant-os-worker-analytics` | `76f89a87`        | SUCCESS | 26/09 04:27:59 |                                                                                                                            |
| `restaurant-os-kafka-consumer`   | `76f89a87`        | SUCCESS | 26/09 04:27:59 |                                                                                                                            |
| painel `MaWall` (web)            | `b08c0c21` (#363) | SUCCESS | 26/09 04:28:02 | o anterior `76f89a87` está REMOVED                                                                                         |
| loja `storefront` (menu)         | `4e1122d7` (#336) | SUCCESS | 24/09 22:31    | os deployments seguintes foram SKIPPED pelos watchPatterns                                                                 |
| `mawall-backup` (db-backup)      | `4a38744e`        | SUCCESS | 22/09 18:41    | cron `15 6 * * *`; `ROLLBACK_DEPLOYMENT_UNPROVEN`                                                                          |
| `db-backup-watchdog`             | `4a38744e`        | SUCCESS | 14/09 20:52    | cron `45 * * * *`; `ROLLBACK_DEPLOYMENT_UNPROVEN`                                                                          |
| `synthetic-monitor`              | `7be9f5b2`        | SUCCESS | 23/09 14:45    | cron `*/15 * * * *`; `canRedeploy=false`; rollback anterior REMOVED                                                        |
| `restaurant-os-kafka` (redpanda) | `1d88614f`        | SUCCESS | 10/08 11:26    |                                                                                                                            |
| Postgres / Redis                 | plataforma        | SUCCESS | 20/08 / 05/09  | `postgres-volume` 3.832 de 5.000 MB; `redis-volume` 106 de 500 MB; `postgres-volume-gYAq` retido sem dono, 136 de 5.000 MB |

Em todos os serviços o último attempt é `6dfcae92` (#365) SKIPPED às
04:28:31–32. Região `sfo`, plano `hobby`, manifests `railway.json` sem drift.
Consequência para o roteiro: `76f89a87` inclui #360, #361 e #362, então a
migration da dispensa do Merchant já está na API publicada; o smoke confirma o
head. As duas divergências de SHA do smoke (painel e loja) são identidade, não
disponibilidade.

## Bloco D: código entregue (branches e PRs em rascunho; nada mesclado)

| Item | Branch / PR                                         | Estado                                                                                                                                                 | O que entrega                                                                                                                                                                                                                                                              |
| ---- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1   | `claude/mp-conciliacao-d1` (`171bf080`, `8cc29c76`) | PR #374 em rascunho; revisão adversarial: 1 obrigatório e 4 recomendados corrigidos no 2º commit, verificação APROVADO com integração em Postgres real | importador do relatório de liberações do Mercado Pago (CSV `;`, lista fechada de 15 colunas: nenhum dado de pagador sobrevive por construção) e conciliação D+1 por dia contra `PaymentCharge`/`RefundIntent`; tela na aba Recebimento; só relata, não escreve na cobrança |
| D2   | #366 `claude/rotulo-provedor-salao`                 | rascunho; revisão adversarial APROVADO                                                                                                                 | rótulo neutro do provedor de IA no bloco do salão (4 strings de catálogo + 1 comentário); badge `IA · modelo` / `AI · model`                                                                                                                                               |
| D3   | `claude/grant-stale-alerta` (`2477b990`)            | PR #373 em rascunho; revisão adversarial APROVADO (2 recomendações registradas como próximos passos)                                                   | grant do iFood com identidade mudada (stale) ou bloqueada vira `CHANNEL_GRANT_EXPIRED` com `metadata.reason` STALE/BLOCKED, identidade extraída para função pura e cacheada por revisão/adapter/secretRef; 11 arquivos, +1681/−54; lint 162/162; integração Postgres 7/7   |
| D4   | `claude/drain-sequencia` (`db407ff4`)               | PR #371 em rascunho; revisão adversarial APROVADO (1 recomendação: `select` explícito no drain)                                                        | coluna `sequence` BIGSERIAL no diário de comandos e desempate no drain (preparo antes do despacho no mesmo milissegundo); migration `20260926150000` reescreve a tabela sob lock, publicar fora do pico; unitários completos 8208/8208                                     |
| D5   | #369 `claude/painel-autoridade-chunk`               | rascunho; APROVADO                                                                                                                                     | painel de autoridade em chunk próprio: caminho do piloto de 29 respostas / 50.955 B para 1 resposta / 2.500 B brotli; central de 40.175 para 38.692 B; linha `integrations` do orçamento 351,24 → 351,66 KiB (lib compartilhada vira chunk)                                |
| D6   | decisão                                             | fechado por decisão; reabrível                                                                                                                         | não há operador em inglês no piloto: título e mensagem dos alertas `CHANNEL_*` do servidor ficam em pt-BR                                                                                                                                                                  |
| D7   | #367 `claude/prettier-arquivos-antigos`             | rascunho; APROVADO                                                                                                                                     | PR 1: só formatação de `docs/ifood-homologacao-runbook.md` e `scripts/check-salon-studio-console.mjs`. A PR 2 (espaço duplo em `iPhone  12` no source, prettier no JSON e reprojeção) foi absorvida por este registro                                                      |
| D8   | não iniciado                                        | depois do piloto                                                                                                                                       | decisão de 26/09: exige o "pode" do dono                                                                                                                                                                                                                                   |
| D9   | #370 `claude/desktop-testes-rm-retries`             | rascunho; APROVADO                                                                                                                                     | `rmSync` com `maxRetries: 10, retryDelay: 100` nos três `t.after` dos testes do desktop (etapa 29 do portão); três rodadas 86/86                                                                                                                                           |
| A3   | #368 `claude/manifesto-migration-head`              | rascunho; APROVADO                                                                                                                                     | `schemaActual` do manifesto beta 256 → 258, head `20260926120000`, fingerprints recalculados pela mesma função do gate; nenhum outro campo muda                                                                                                                            |

A árvore combinada `main` + as sete branches acima (sem D1) mesclou sem
conflito; `pnpm gate:local -- --required` estava em curso nessa árvore ao fechar
este registro. Merge só com o portão completo verde na árvore combinada e o
"pode" do dono.

## Perguntas ao dono

1. **B4, Mercado Pago.** Ainda tem o script privado de 23/09 que gerou os
   JSONs `mawall-psp-payment-readonly/1`? Autoriza escrever
   `scripts/psp-payment-readonly.mjs` versionado e usar em memória
   `DATABASE_URL` e `SECRETS_MASTER_KEY*` do serviço `api` para a leitura READ
   ONLY do Pix `180817615060` e do cartão `180561088968`? O CSV de liberações
   continua sem arquivo; a reautorização da conta original do MP continua
   pendente.
2. **`rollbackTargetSha`.** `6d720b20` (256 migrations) está atrás da API
   publicada (`76f89a87`, 258, mesma identidade de schema do candidato).
   Qual deve ser o novo alvo: o SHA servido hoje ou outro? Mudar exige
   constantes em `scripts/lib/migration-convergence.mjs`, drill em PostgreSQL
   18 e inventário autenticado religado ao manifesto.
3. **D5 (#369).** Aceita o +0,42 KiB / +1 resposta na linha `integrations` do
   orçamento (a `lib/integration-ui` vira chunk compartilhado; as outras 20
   rotas caem 0,04–0,05 KiB cada)? A alternativa duplicaria a constante que o
   contrato do piloto prende.
4. **D3, severidade.** STALE e BLOCKED sobem como CRITICAL no mesmo tipo do
   vencido, com Web Push a `alert.manage` inclusive no silêncio noturno
   (efeito operacional idêntico: polling parado). Confirma, ou prefere STALE
   como WARNING até alguém olhar?
5. **D3, cache.** Erro de identidade fica em cache 5 minutos antes de o motor
   voltar ao cofre (um BLOCKED transitório se resolve sozinho em até 5 min).
   Serve, ou prefere reconsultar a cada tick (uma decriptação por conexão por
   minuto enquanto o cofre estiver quebrado)? Na mesma PR: erros de chave do
   processo (grant key ausente, chave-mestra ausente ou versão desconhecida)
   não abrem alerta por conexão, vão para o log; quer um alerta único de
   plataforma para esse caso?
6. **D2 (#366), badge.** O badge curto do salão ficou `IA · modelo` /
   `AI · model` (minúsculo, par de `IA · regras`), diferente do MODELO/MODEL
   em caixa alta do Cérebro (#358). Uniformizar em caixa alta ou `IA · LLM` é
   troca de 2 strings.
7. **D7, PR 2.** Este registro corrige o espaço duplo de `iPhone  12` no
   source, formata o JSON com o prettier do repositório e reprojeta os três
   markdown; confirma que a PR 2 do D7 não precisa mais ser aberta à parte?
8. **B3, credencial R2.** Autoriza uma credencial R2 somente leitura na sessão
   para `pnpm backup:check --latest daily` (runbook `backup-r2.md`)?

## Método

- Worktrees LF por item a partir de `6dfcae92`; `node_modules` compartilhado
  por junção (só para rodar ferramentas) ou próprio (D1 e D4, que mudam o
  schema); nunca `pnpm install` em worktree com junção. Achado: `pnpm run` e
  `pnpm -C` em worktree com junção disparam o verify-deps do pnpm 11.26,
  religam os symlinks `@restaurant-os/*` do install compartilhado para o
  worktree invocador (inofensivo com `packages/` idênticos) e reprovam com
  `ERR_PNPM_UNSAFE_TASK_RUN_STATE_PATH`; a saída é chamar os binários direto
  com `node` ou exportar `npm_config_verify_deps_before_run=false`.
- Commits com `git -c user.name=Claude -c user.email=noreply@anthropic.com`,
  em português, com rodapé `Co-Authored-By` e `Claude-Session` desta sessão.
- Program Truth: só `program-truth.source.json` é editado à mão; os três
  markdown de `docs/program` são reprojetados com
  `node scripts/project-program-truth.mjs --sha=6dfcae9271d515e532e73ec30d98add7d90fc4b2`
  e conferidos com `check-program-truth.mjs` e `--check`.

## Program Truth: o que muda no source

- `evidence[]` ganha três linhas com SHA `6dfcae92`: o inventário
  `76f89a87`, o smoke `76f89a87` e a leitura dos três manifestos de backup.
- Observação "26/09 (leitura da sessão local)" em `BLK-TENANT-ENFORCE-001`,
  `BLK-EMAIL-001`, `BLK-MAPBOX-001`, `BLK-BACKUP-001`, `BLK-IFOOD-001`,
  `BLK-SUPPORT-ACCESS-001`, `BLK-PUBLIC-LINK-001`, `BLK-PRIVACY-001`,
  `BLK-PIX-001` e `BLK-ACTIONS-DISABLED-001` (0 check-runs no commit
  `6dfcae92`, conforme leitura do revisor do item A3 pela API do GitHub).
- Nenhum `resolution`, `candidateState`, `publicGate` ou `promotionEligible`
  muda: `NO_GO` preservado.

## O que fecharia cada pendência

| Pendência                                    | Leitura que fecha                                                                                                                                                      |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identidade de SHA divergente (painel e loja) | publicar o mesmo SHA em todas as superfícies, ou o runner do smoke aceitando watchPatterns; leitura da frota (`/health/fleet`) no SHA                                  |
| Preflight `NO_GO` por inventário stale       | `pnpm release:railway-inventory` autenticado e `railwayInventoryBinding.sha256` religado ao inventário de hoje                                                         |
| `rollbackTargetSha` atrás da produção        | decisão do dono (pergunta 2), constantes de convergência, drill em PostgreSQL 18 e inventário autenticado                                                              |
| Drop-index de 25/09 sem exceção revisada     | exceção em `release-candidate.mjs` com teste, por decisão do dono                                                                                                      |
| Backups de 23–25/09                          | restore de um deles no schema atual; `backup:check` com credencial R2 somente leitura; atestação do cron                                                               |
| E-mail ligado                                | um envio real com desfecho `SENT`; SPF/DKIM/DMARC, bounce, complaint e suppression testados                                                                            |
| Super-admin de demonstração                  | valor de `SUPER_ADMIN_EMAILS` trocado por conta real com MFA, lido com data; conta de demonstração ausente ou desativada no banco                                      |
| Divergência `PUBLIC_*`                       | workers alinhados ao manifesto (ou manifesto revisado por decisão do dono) e a leitura da frota sem divergência                                                        |
| Volume desanexado `postgres-volume-gYAq`     | volume apagado, ou justificativa escrita                                                                                                                               |
| Capacidade do Postgres (76,6%)               | duas leituras da série de métricas com data e hora; decisão de TTL/dimensionamento do memorando                                                                        |
| Estorno Pix e cartão (B4)                    | GET READ ONLY pelos IDs com script versionado autorizado e `RefundIntent` lida no banco                                                                                |
| Conciliação D+1                              | D1 mesclada, CSV recebido como arquivo com hash e importado; leitura por dia sem divergência                                                                           |
| Grant stale sem alerta (D3)                  | PR aberta e mesclada; alerta STALE observado numa conexão de produção                                                                                                  |
| Ordem do diário (D4)                         | PR aberta e mesclada; migration `20260926150000` publicada fora do pico                                                                                                |
| actionlint no Windows (etapa 11)             | contorno no portão (arquivo temporário em vez do pipe, ou shellcheck fora do actionlint) ou correção no `rhysd/actionlint`; até lá, lint de workflows provado em Linux |
| Push do alerta                               | uma inscrição de Web Push de usuário com `alert.manage` e um alerta de teste recebido no aparelho                                                                      |
| CI oficial                                   | um run de `ci.yml` e um de `security.yml` com jobs e checks concluídos no SHA do candidato                                                                             |
