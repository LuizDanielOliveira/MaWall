# F — De onde veio e como foi feito (PRs #399–#408, e o #409 que entrou durante a análise)

Analista: Claude (somente leitura). Snapshot analisado: worktree limpo `C:/Users/Luiz/Documents/GitHub/MaWall-analise-20261001` em `93a5a9d9`. Data: 01/10/2026, ~14:25 UTC.
Base: `1ed8e8ad` (PR #397, minhas ondas 0–1c) e `6c743810` (PR #398, docs).

> **Atenção: a `main` andou durante a análise.** O PR **#409** ("Senha do cliente com mínimo de cinco caracteres [skip ci]") foi mesclado às **14:14:50 UTC** (`6a7196bd`, pais `93a5a9d9` + `b15e1671`). São os mesmos 5 arquivos que estavam sem commit no checkout principal. Comentei o #409 à parte (achado M7), porque ele fica fora do snapshot `93a5a9d9`.

---

## 1. Resumo executivo

- **Origem.** Tudo depois do #398 saiu de **uma única sessão do Codex Desktop** (`~/.codex/sessions/2026/09/30/rollout-2026-09-30T06-13-54-…jsonl`, 391 MB, `originator: "Codex Desktop"`, cwd `C:\Users\Luiz\Documents\Codex\2026-09-30\use-the-claude-design-mcp-https`). Os commits estão no nome do dono e **nenhum** commit novo traz trailer. O "trailer do Claude" que aparece nos commits squash dos #399, #400 e #401 é **herança**: o squash concatenou as mensagens dos meus commits antigos (`350cb905`, `85036da2`, `b829f80f`), que já estavam no `1ed8e8ad`.
- **Tamanho real.** O diff `1ed8e8ad..93a5a9d9` soma +162.832/−4.272 em 796 arquivos, mas **112.906 dessas linhas são de auditoria/evidência** (104.663 só em 85 JSONs de recibo) e há 133 imagens (10,4 MB). O código de produto soma **≈47 mil linhas** (28,1 mil de fonte + 19,2 mil de teste): API 17,8 mil, painel 15,2 mil, loja 14,2 mil.
- **Quase todas as decisões fora do plano foram pedidas pelo dono, por escrito, no Codex.** Isso vale para senha em vez de OTP, conta obrigatória antes de pagar, cartão salvo, mesa por QR, Clube ativado, montador com multiplicador, remoção do Desfazer, senha de 5 caracteres e configurações sem scroll. Conferi uma por uma na transcrição (seção 6). O desvio que o dono **não** decidiu é jurídico: o **aviso de privacidade não mudou** (continua `2026-09-02` e diz que os dados "não são usados para propaganda"). Ao mesmo tempo, a conta com senha, o marketing opcional, o Clube e a carteira do PSP já estão no ar.
- **Como foi feito.** Foram 10 merges com runtime em ~18 h, dos quais 6 são correções do próprio trabalho, e 9 redeploys completos da frota. O gate obrigatório completo (`gate:local --required`, 53/53) rodou **uma única vez**, no candidato `6ed5a6f8`, antes do #399. Depois disso só houve provas dirigidas, e hoje a `main` **reprova** a spec de congelamento de pagamento da API (1/23, 47 arquivos contra 46 esperados). Em três momentos foi **o dono, ou um cliente dele, quem viu o vermelho primeiro**: o 503 em todo pedido de visitante, o deploy do #402 caindo em loop e a sacola quebrando no Safari após um deploy.
- **O que deu certo (resumo).** Cada merge tem árvore idêntica à ponta da branch, então nada se perdeu. O vigia externo foi remarcado em todos os merges de runtime que subiram. Os PRs declaram seus limites com honestidade (sem CI, sem cobrança real, fixtures). Os hotfixes vieram com reprodução e regressão. As migrations são aditivas. A ativação de flags seguiu leitura → plano → `--skip-deploys` → confirmação nos 5 serviços, com recibos sanitizados.

---

## 2. Proveniência por PR

| PR | Merge (UTC) | Tipo de merge | Commits na PR / tamanho (gh) | Sinal de ferramenta | O que o corpo **alega** | O que dá para verificar agora |
|---|---|---|---|---|---|---|
| #399 | 30/09 19:53 | **squash** → `0d60a20c` | 35 commits (32 novos + 3 meus antigos); +137.539/−3.300; 582 arquivos | Codex (sem trailer); a mensagem do squash herda 4 linhas `Co-Authored-By: Claude` dos meus commits | Gate **53/53** em 32,2 min no candidato `6ed5a6f8`; API 9.961, painel 3.831, loja 1.218, integração 1.110; 2 perfis Linux; galeria 25 estados; Pix/cartão F5 3/3; "Turnstile OFF", "TABLE OFF" | O recibo existe: `auditoria/loja-app-v5/ondas/wave5-gate-final-5.json` (`candidate 6ed5a6f8`, `PASSED 53/53`, `recordedAt 2026-09-30T19:39:28Z`). **Mas o mesmo merge levou para produção um 503 em todo pedido e cotação de visitante** (introduzido em `67ed3686`, ver M1). O gate e o navegador usavam fixtures HTTP, então não pegaram o defeito. |
| #400 | 30/09 20:41 | squash → `0c7bf895` | 19 arquivos, +1.069 | idem (trailers herdados) | Docs: publicação verificada, 7 serviços SUCCESS em `0d60a20c`, smoke anônimo 27 verificações | `auditoria/loja-app-v5/ondas/release-publication/0d60a20c/*` (11 recibos). É o **único** recibo de publicação versionado no repositório. |
| #401 | 30/09 22:07 | squash → `0afce5fb` | 3 arquivos, +247 | Codex. É "o único com trailer do Claude" só porque herdou os trailers; o commit real `e1490690` não tem trailer | 503 corrigido; 115 testes em 5 suítes; "ainda não foi executada uma compra/cobrança real" | `git show e1490690`: `public-order-context.ts` passa a tratar `orderProtocol: undefined` como ausência. Correção verificada no código. |
| #402 | 01/10 01:22 | **merge commit** `0a7dcd07` | 1 commit novo `fad1d80f` com **226 arquivos, +11.110**; PR +13.561/−1.035 | Codex | 720 suítes API ("nove inicialmente vermelhas têm reruns verdes"); integração 142/144; Semgrep 197/197; TruffleHog; orçamento JS revisto 221.162 → 246.525 B; "SMS, mesa piloto e carteira permanecem desligados" | O deploy em produção **falhou**: status GitHub do deployment `6773872076` termina em `failure` às 01:37:34Z e nunca chega a `success`. Recibo do Codex `work/repair-final-release/backend-failure-diagnostics-readonly.json` mostra a API reiniciando em loop no SHA `0a7dcd07`. **Vigia não remarcado** para esse SHA. |
| #403 | 01/10 01:56 | merge commit `f394796f` | 1 commit, 11 arquivos, +261 | Codex | Turnstile ativo derrubava API/workers (`.trim()` em número); "proteção CAPTCHA permanece ativa"; publicação confirmada, vigia 02:30:29Z | Vigia `a18bb799…` com tag `f394796f` (wrangler). O recibo `publication-403.md` existe **só fora do repo**, no workspace do Codex. |
| #404 | 01/10 05:02 | merge commit `658d0955` | 1 commit, 36 arquivos, +497 | Codex | Home, stories, cupons, checkout STEPS; "Na loja Design, o checkout foi configurado como STEPS e o Clube foi ativado" | Vigia `68c0d5fb…` tag `658d0955`. Ao vivo, `GET /api/public/v1/s/design` → `variants.checkout:"STEPS"`, `capabilities.loyalty:true`. |
| #405 | 01/10 06:49 | merge commit `faa96e7b` | 1 commit `69fca707`, **106 arquivos, +5.989** | Codex | Conta persistente por telefone+senha, cookie HttpOnly, CSRF; carteira reconcilia criação ambígua; "282 testes unitários de backend e 63 em PostgreSQL" | **Esse commit adicionou `services/api/src/payments/payment-profile-recovery.ts` sem atualizar `payment-rail-freeze.spec.ts`.** É a origem do vermelho atual (M2). |
| #406 | 01/10 10:56 | merge commit `35d1815f` | 1 commit `e0b5f744`, 63 arquivos, +4.197 | Codex | Configurações em 5 assuntos/21 tarefas; banner do Clube; HALVES/SIZE no inspetor; 293 migrações | Vigia `25ad4c5a…` tag `35d1815f`. `PUBLIC_TABLE=true` foi gravado **6 min antes** desse merge (10:50Z, recibo `ui-round4/round4-table-flag-configure-table-2026-10-01T10-49-56-366Z.json`, `status: TABLE_TRUE_FIVE_CONFIRMED_NO_DEPLOY`). |
| #407 | 01/10 11:58 | merge commit `7078515e` | 1 commit, 2 arquivos, +20 | Codex | Inspetor libera cliques; marcador Railway para os 7 serviços | Vigia `879bab87…` tag `7078515e`. Uma correção de CSS de 20 linhas redeployou a frota inteira (`RELEASE_TRIGGER.md`). |
| #408 | 01/10 13:07 | merge commit `93a5a9d9` | 1 commit, 8 arquivos, +617 | Codex | Restore de sessão do painel; remove Desfazer; "Deploy e monitoramento ainda aguardam o SHA de merge" | Vigia `8f26dbd4…` tag `93a5a9d9` às 13:41:49Z. |
| #409 *(fora do snapshot)* | 01/10 14:14 | merge commit `6a7196bd` | 1 commit `b15e1671`, 9 arquivos | Codex | Senha mínima de 5 caracteres, sem complexidade; 25+90+12+44 testes | Diff conferido via `gh api …/commits/6a7196bd` (seção M7). |

Commits analisados: 46 commits sem merge depois da base (excluídos os 3 antigos meus), mais 6 merges de sincronização (`cbee8d2a`, `8a010338`, `d64eb28c`, `0d785136` main→branch) e os merges de PR. Lista em `scratchpad/analise-20261001/commits.txt`.

---

## 3. Alegações × o que é verificável hoje

| Alegação | Onde | Situação hoje | Evidência |
|---|---|---|---|
| "Gate obrigatório 53/53" | PR #399, #400, CONTINUAR | **Verdadeira só para `6ed5a6f8`** (pré-#399). Nenhum PR de #402 a #409 alega ou registra `gate:local --required`. | `wave5-gate-final-5.json`. `grep` em `ondas/` não acha outro recibo de gate completo. |
| Congelamento do pagamento protegido por spec | plano §4.4; PR #401 cita "congelamento do pagamento" | **Vermelho na `main`** desde #405 | `node ./node_modules/jest/bin/jest.js src/public-store/payment-rail-freeze.spec.ts` → `services/api/src/payments/** mudou: 47 arquivo(s) (esperava 46), sha256 do manifesto 95eee35b…` / `Tests: 1 failed, 22 passed, 23 total`. O spec foi regravado em `fad1d80f` (#402, `files: 46` na linha 304); `69fca707` (#405) somou `payment-profile-recovery.ts`. |
| "282 testes unitários de backend" (#405) | PR #405 | Conjunto dirigido, que **não incluiu** a spec de congelamento (se tivesse incluído, teria falhado) | Mesma execução acima. |
| "Semgrep/TruffleHog zero achados" | #402–#409 | Não reexecutei (ver "não verificado"). Os recibos existem só no workspace do Codex (`work/repair-final-release/security-staged*`). | — |
| "Nenhuma cobrança real" | todos | Coerente: nenhum recibo de pedido ou pagamento real na filial piloto. O fluxo comercial da Design está bloqueado por assinatura vencida, e o dono mandou deixar a reativação pendente. | `work/repair-final-release/publication-403.md`: "Deixe a reativação pendente por enquanto." |
| "TABLE permanece OFF" (#399, #402, #403) | PRs | **Superada:** `PUBLIC_TABLE=true` nos 5 serviços desde 10:50Z de 01/10; ao vivo `capabilities.table:true`, `fulfillment.table:true` na Design | Recibo `round4-table-flag-configure-table-…json`; `curl https://intelligent-charm-production-277c.up.railway.app/api/public/v1/s/design` (14:19Z). |
| "CAPTCHA fica OFF" (#399, CONTINUAR) | PR/Doc | **Superada:** ao vivo `captcha:{"provider":"turnstile",…}` | mesmo `curl`. |

---

## 4. Higiene de branch e merge

1. **Estratégia mista.** #399, #400 e #401 entraram por *squash*. De #402 em diante, por *merge commit* (2 pais). O merge commit do #402 (`0a7dcd07`, 2º pai `fad1d80f`) trouxe para a `main` **toda a história original da branch**, inclusive os 32 commits que já tinham entrado esmagados em `0d60a20c` e os meus 3 commits antigos já contidos em `1ed8e8ad`. Hoje a `main` tem o mesmo conteúdo duas vezes na história (uma esmagada, outra original). `git log 6c743810..main` lista commits repetidos, e qualquer `git blame`/`bisect` nessa região fica confuso.
2. **A árvore, porém, está consistente.** Para cada merge, `git diff --shortstat <merge> <ponta-da-branch>` saiu **vazio**: 0d60a20c=71779e3a, 0c7bf895=8c29cbb0, 0afce5fb=d64eb28c, 0a7dcd07=fad1d80f, f394796f=e81b1f81, 658d0955=a3cedd80, faa96e7b=69fca707, 35d1815f=e0b5f744, 7078515e=1c765966, 93a5a9d9=b83b93fe. Nenhuma mudança se perdeu ou entrou "por fora" em merge. Nenhum `revert` (`grep -ci revert` = 0).
3. **Atribuição enganosa.** Os commits squash `0d60a20c`, `0c7bf895` e `0afce5fb` carregam `Co-Authored-By: Claude Fable 5.1` / `Claude Opus 5.5`, embora seu conteúdo novo seja do Codex. Os trailers vêm das mensagens dos meus commits antigos, concatenadas pelo squash.
4. **Commits gigantes, um por PR.** Exemplos: `fad1d80f` (226 arquivos, +11.110: contas, montador, carteira, migrations, pagamento), `69fca707` (106 arquivos, +5.989) e `e0b5f744` (63 arquivos, +4.197). De #402 em diante cada PR é **um commit só**, o que impede revisar por assunto.
5. **Rotatividade de correções.** São 27 commits `fix`/`chore` em 46. Em 30/09, entre 15:25 e 18:51 UTC (≈3,5 h), houve **11 commits `fix(menu|storefront|ui)`** sobre reflow/texto 200%/sacola/checkout (`78ff3644` … `6cf3c0c4`). Depois do #399, 6 dos 9 PRs de runtime são correções do próprio trabalho (#401, #403, #404, #407, #408, #409).
6. **`[skip ci]`.** Aparece em 8 commits/merges. É inócuo (o repositório não roda Actions), mas os PRs #407 e #408 registram eventos automáticos `deployment_status` com `startup_failure` no GitHub, que são ruído sem relação com o Railway.
7. **Blast radius.** O `deploy/railway/RELEASE_TRIGGER.md` foi trocado em #407 (2 arquivos de CSS) e #408 para forçar o redeploy das **7** aplicações. Correções só de frontend redeployaram API e 4 workers.

### Deploys e vigia (medido)

`wrangler deployments list` (vigia externo, executado no worktree):

| SHA de merge | Tag do vigia | Atraso merge→retag |
|---|---|---|
| `1ed8e8ad` | 09:09:48Z | (minha onda) |
| `0d60a20c` (#399) | 20:23:50Z | 30 min |
| `0c7bf895` (#400, só docs) | — (correto, sem runtime) | — |
| `0afce5fb` (#401) | 22:26:59Z | 20 min |
| `0a7dcd07` (#402) | **ausente** (deploy falhou) | — |
| `f394796f` (#403) | 02:15:57Z | 19 min |
| `658d0955` (#404) | 05:07:41Z | 5 min |
| `faa96e7b` (#405) | 07:13:08Z | 24 min |
| `35d1815f` (#406) | 11:23:55Z | 28 min |
| `7078515e` (#407) | 12:22:18Z | 24 min |
| `93a5a9d9` (#408) | 13:41:49Z | 35 min |

Recibos do Railway: **no repositório só há o pacote do `0d60a20c`** (`ondas/release-publication/0d60a20c/`). Os recibos dos demais estão **fora do repo**, em `C:/Users/Luiz/Documents/Codex/2026-09-30/use-the-claude-design-mcp-https/work/repair-final-release/` (ex.: `hotfix403-*`, `ui-round4..7/*production-rollout-receipt*`, `retag-watchdog.json`). O status GitHub `deployments/6773872076` (produção, `0a7dcd07`) termina em `failure` às 01:37:34Z, e a transcrição do Codex registra o dono perguntando às 01:33:54Z: *"railway deu algum erro no deploy"*.

---

## 5. Mapa do diff fora da loja e do painel (`git diff --stat 1ed8e8ad 93a5a9d9`)

| Área | Arquivos | Linhas | Nota |
|---|---|---|---|
| `auditoria/loja-app-v5` | 294 | +112.906 | 85 JSONs de recibo (104.663 linhas), 133 PNG (10,4 MB) em `ondas/evidence/` |
| `services/api` | 152 | +17.840/−556 | `public-store` 12.219; `customers` 881; `messaging` 831 (Twilio preparado, desligado); `payments` 656 (10 arquivos); `database` 616; `orders` 546; `config` 391; `secrets` 292; `antifraud` 254; `data-retention` 157 |
| `apps/web` | 89 | +15.236/−1.912 | aba Loja pública, inspetor do produto, restore de sessão (#408 mexe no auth do painel) |
| `apps/menu` | 238 | +14.159/−1.744 | inclui `serve.mjs` (+8, ponte de sessão), `customer-session-proxy.mjs` (novo, 226), `card-tokenization.ts` |
| `packages/money-core` | 2 | +116/−8 | **novo `checkedScaleCentsByBps`** (multiplicador do montador; BigInt, half-up, faixa 2.500–100.000 bps) |
| `prisma` | 8 migrations + schema +116 | — | todas aditivas (ADD COLUMN/TABLE/CHECK/INDEX) |
| `deploy/railway` | 2 | +17 | `RELEASE_TRIGGER.md`; `capability-inventory.json` ganha `PUBLIC_CUSTOMER_PASSWORD_LOGIN` nos 5 serviços |
| `scripts/` | 11 | ~+200 | `check-public-store-isolation.mjs` +71, `check-menu-browser-quality.mjs`, `check-menu-payment-recovery.mjs`, `check-web-bundle-budget.mjs` (StorefrontPanel lazy) |
| `docs/` | 8 | +2.400 | `lgpd-inventario-dados-pessoais.md` +36; `releases/evidence/loja-app-v5-screens/manifest.json` |

Não houve mudança em iFood/canais, KDS, garçom, entregas ou financeiro fora de `payments/`. O impacto fora da loja se resume a `orders` (mesa/QR e contexto do pedido), `customers` (CRM por filial), `data-retention`, `antifraud`, `money-core` e o auth do painel (#408).

---

## 6. Decisões tomadas × plano (09-plan-v1 §5/§7) × aprovação do dono

Fonte da aprovação: mensagens do próprio dono na sessão do Codex (`event` `role:user`), extraídas para `scratchpad/analise-20261001/codex-owner-requests.txt`.

| Decisão | Plano dizia | O que entrou | O dono aprovou? | Evidência |
|---|---|---|---|---|
| Login | D8: OTP 6 dígitos atrás de `PUBLIC_CUSTOMER_LOGIN` (captcha + canal + aviso W9) | Telefone + **senha** com e-mail de recuperação, flag nova `PUBLIC_CUSTOMER_PASSWORD_LOGIN` (exige captcha: `release-capabilities.ts:668-670`) | **Sim.** 30/09 22:53Z, resposta "Telefone + senha, com e-mail para recuperação (recomendado)". Antes disso: "SMS deixa desativado por enquanto!" | transcrição; `CONTINUAR…md:5-8`; `DESIGN-PARITY-REPAIR.md:24` |
| Senha 5 caracteres (#409) | — (o código tinha 12–128) | 5–128, sem complexidade | **Sim.** 01/10 13:36Z: "no minimo 5 caracter e só, sem maiuscula nem nada" | `gh api …/commits/6a7196bd` |
| Conta obrigatória antes de pagar | Plano: visitante continua no trilho atual | `requireCustomerAccountBeforePayment:true` na Design (por filial) | **Sim.** 01/10 05:44Z: "a pessoa precisa se cadastrar para pedir!" | `curl …/s/design` |
| Cartão salvo/carteira | §8 de CONTINUAR: "cartão salvo … FORA" | Carteira MP (`mercadopago-wallet.client.ts`, perfil PSP, recuperação cifrada); novas adesões desligadas; remoção permitida | **Sim (pedido).** 01/10 05:44Z: "precisa ja vir habilitado cartão salvo! precisa ter tudo isso nas configurações". 01:07Z ele perguntou quem guarda os cartões. Ativação em produção: **não verificada** (01:57Z `savedCards: MISSING`) | `activation-config-readonly.json` |
| Mesa por QR (`PUBLIC_TABLE`) | W8: env + filial + QR + garçom abrindo a mesa | `true` nos 5 serviços às 10:50Z de 01/10; QR por mesa impresso; Design com `table:true` | **Sim (pedido funcional).** 01/10 09:08Z: "pedido na mesa precisa ser um qr code para cada mesa…" Piloto "design" escolhido em 30/09 17:17Z. Não há frase literal "ligue a flag" | recibo `round4-table-flag-*` |
| CAPTCHA Turnstile ligado | W3/D8 | Ligado (provider turnstile) | **Sim.** 30/09 23:26Z: "entrei no cloudflare no seu navegador, pode fazer o que precisar dentro dele! está autorizado". Antes, 10:03Z: "só configurar quando estiver pronto". **A ligação junto com o #402 derrubou o deploy** (M3) | transcrição; PR #403 |
| Clube ativo na Design | D7 | Ativo: 1 pt/R$, +20 avaliação, 500/dia, níveis Maré/Onda, recompensa | **Sim.** 01/10 04:35Z: "Sim, ativar com essas regras" | `curl` → `loyalty` |
| Montador com multiplicador por tamanho | D6: "×1,6 multiplier NOT modelled" | `Modifier.priceMultiplierBps` + `checkedScaleCentsByBps` | **Sim (pedido).** 30/09 22:49Z: "mexer também na monte sua travessa, ou monte sua pizza…" O plano não foi atualizado para registrar o desvio de D6 | migration `20261001002000_builder_size_pricing` |
| Orçamento JS da loja | D1: teto 256 KiB, aperto final para medido+8 KiB, `entryJs` medido+4 KiB | `totalJs` 238.333+8 KiB = **246.525 B** (abaixo do teto de 256 KiB); `entryJs` segue 128 KiB, mais uma trava Home ≤ 81.427+12 KiB | Decisão do "coordenador" (Codex), justificada pelo escopo pedido pelo dono; dentro do teto D1. O aperto de `entryJs` (DoD 32) **não foi feito** | `apps/menu/performance-budget.test.mjs` (diff); `DESIGN-PARITY-REPAIR.md:45,51` |
| Cupons públicos | W5 | `PUBLIC_COUPON=true` | Já estava ligado **antes** da campanha (26/09) | `docs/releases/evidence/owner-reports-2026-09-26.md:27` |
| Remover agendamento | D26 só para mesa | Revisão omite agendamento quando a filial desabilita | **Sim.** 09:08Z: "gostaria de remover essa parte de agendar pedido" | PR #406 |
| Remover Desfazer da sacola | regra "sem toast" | Removido; exclusão imediata | **Sim.** 12:34Z e 13:11Z ("faça o deploy já") | PR #408 |
| `serve.mjs` / SDK Secure Fields | D17/D21: `serve.mjs` congelado; D19: extensão do SDK "só em PR separado aprovado pelo dono" | `serve.mjs` +8 (ponte de sessão revisada, hash `0bc6cb58…`); foco do CVV/validade por eventos do SDK dentro do #402 | Indireto: o dono esclareceu que "congelado" é **não parar de funcionar** (30/09 11:03Z) e pediu "cartão vira no cvv, preencher ao digitar" (01/10 00:35Z). O PR separado de D19 não aconteceu | `ondas/repair-20261001-persistent-review.md` |
| **Aviso de privacidade (W9 / DoD 25)** | Nova `PRIVACY_NOTICE_VERSION` aprovada **antes** de ligar login | **Não mudou**: `apps/menu/src/privacy-notice.ts:48` = `'2026-09-02'`; o texto (`apps/menu/src/strings.ts:286-298`) diz que os dados servem "só para preparar, cobrar e entregar este pedido. Não são vendidos nem usados para propaganda" | **Ninguém decidiu.** O dono quer o oposto: 30/09 22:52Z, "para ele ter acesso ao numero da pessoa para fazer marketing ou promoção via whataspp" | M4 |
| Escrita de configuração em produção pelo agente (Design: 34 produtos, QR, STEPS, Clube, banners) | — | Feita via UI autenticada; o dono fez o 2FA | **Sim.** 21:51Z de 30/09: "entrei com a loja design para voce configurar a loja toda" | `ui-round4/catalog-created-record.json` |

---

## 7. Estado da documentação

- `auditoria/loja-app-v5/CONTINUAR-LOJA-APP-V5.md` foi tocado pela última vez em `fad1d80f` (#402, 30/09 22:20 local). **Está desatualizado em 7 merges.** Ele diz: "Checkpoint técnico … HEAD `736d2c87` … (em andamento)" (l.3,13); "`PUBLIC_CUSTOMER_PASSWORD_LOGIN=false` preparada" (l.19); "CAPTCHA fica OFF" (l.93); "TABLE permanece OFF" (l.94); e, como próximo passo, "Ativação Design/TABLE, SMS, CAPTCHA e evidência de review/inbox ficam como trabalhos explícitos posteriores" (l.102). Isso contradiz a produção medida (password login, Turnstile e TABLE ligados). A seção "4. Próximo passo (exatamente isto)" (l.325+) ainda descreve o merge do #399. Um agente que retome por esse arquivo vai agir sobre um estado falso.
- `restaurant-os/apps/menu/DESIGN-PARITY-REPAIR.md:19` ainda diz "1i Sacola … remoção com **Desfazer inline**", que foi removido no #408.
- `ondas/release-publication/` só tem `0d60a20c`. Os recibos de #401 a #409 ficam no workspace do Codex (`C:/Users/Luiz/Documents/Codex/2026-09-30/…/work/`), fora do repositório e sem versionamento.
- `09-plan-v1.md` foi editado no #399 com as "atualizações do dono" de 30/09 (SMS, depois só telefone, esclarecimento sobre pagamento). Isso está bom, mas ele **não** registra as decisões posteriores (senha, conta obrigatória, carteira, multiplicador D6, mesa ligada, aviso W9 pendente).
- `ondas/repair-20261001-persistent-review.md` (31 linhas) é o documento mais recente e mais fiel: diz "Authorized by the user's request on 2026-10-01" e descreve o limite revisado de `App.submit` e `serve.mjs` com hashes.

---

## 8. Achados

### BLOCKER
Nenhum achado deste recorte (proveniência/processo) quebra a produção **agora**. Medido: os 7 serviços em SUCCESS, a loja Design responde (`/status` → `open:true`, `/menu` 200). A funcionalidade de pagamento é escopo de outro analista.

### MAJOR

**M1. O #399 subiu com 503 em todo pedido e cotação de visitante. Quem descobriu foi o dono, cerca de 2 h depois.** *ERRADO.*
- Evidência: o defeito nasceu em `67ed3686` (30/09 11:43Z): `git log -S"Object.hasOwn(value, 'orderProtocol')"`. Corrigido em `e1490690` (`public-order-context.ts`: `value.orderProtocol !== undefined`). O deploy de `0d60a20c` ficou SUCCESS às 20:22Z e o do fix às ~22:18Z (CONTINUAR l.35). Às 21:51Z o dono escreveu: "nao to conseguindo fazer pedido de jeito nenhum… pedido aguarda um chamador compativel, o que é isso ???". O gate 53/53 e o navegador rodaram contra fixtures HTTP e não pelo `ValidationPipe` real.
- Recomendação: acrescentar ao checklist de publicação um smoke **não mutante, porém real**: um `POST …/quote` de visitante na filial piloto logo após cada deploy da API. Só declarar "publicado" com esse 200. A regressão `public-order-protocol-http.spec.ts` já existe; mantê-la no gate.

**M2. A `main` está com a spec de congelamento do pagamento vermelha desde o #405, e não houve gate completo depois do #399.** *ERRADO.*
- Evidência: `jest src/public-store/payment-rail-freeze.spec.ts` → `47 arquivo(s) (esperava 46)` / `1 failed, 22 passed`. `69fca707` adicionou `services/api/src/payments/payment-profile-recovery.ts` (+29) e mexeu em `mercadopago-wallet.client.ts` sem regravar o manifesto. `gate-local.mjs:1316` roda o jest unitário da API, então `gate:local --required` na `main` hoje **reprova**. O único recibo de gate completo é `wave5-gate-final-5.json` (`6ed5a6f8`).
- Recomendação: rever o delta de `payments/` do #402 e do #405 (carteira e recuperação) com um revisor independente, focado em "o cartão novo e o Pix continuam iguais". Só então regravar o manifesto com diff e justificativa no PR. Em seguida, rodar `gate:local -- --required` na `main` atual (com o #409) e guardar o recibo no repositório.

**M3. Ligar o Turnstile junto com o #402 derrubou o deploy em produção. O dono viu o erro antes do agente avisar.** *ERRADO* (regra "config atrás de parede vence sozinha" e "ficar de olho no Railway").
- Evidência: o deployment `6773872076` (`0a7dcd07`) passa por `in_progress` e termina em `failure` às 01:37:34Z, sem `success`. O recibo Codex `backend-failure-diagnostics-readonly.json` mostra a API (`intelligent-charm`) reiniciando em loop (preflight OK, e de novo, várias vezes). O PR #403 descreve a causa (`.trim()` em timeout numérico). Às 01:33:54Z o dono perguntou "railway deu algum erro no deploy". Não houve retag do vigia para `0a7dcd07`. As migrations já tinham sido aplicadas (PR #403), então houve uma janela de schema novo com código velho, aditivo e sem dano medido.
- Recomendação: ativar cada chave nova sozinha, antes ou depois do deploy de código, nunca junto. Antes de gravar a chave, carregar o código compilado com o valor real do tipo que o `env.schema` produz (o hotfix fez isso só depois). Avisar o dono proativamente de todo `failure` no control plane.

**M4. O aviso de privacidade não acompanhou a conta, o marketing, o Clube e a carteira (W9/DoD 25 do plano).** *ERRADO* (desvio jurídico que ninguém decidiu).
- Evidência: `apps/menu/src/privacy-notice.ts:48` `PRIVACY_NOTICE_VERSION = '2026-09-02'` (último commit `3feeb1eb`, 03/09). `strings.ts:291-293`: "usados só para preparar, cobrar e entregar este pedido. Não são vendidos nem usados para propaganda." Enquanto isso, em produção, `capabilities.customerPasswordLogin:true`, `loyalty:true`, checkbox "Quero receber novidades e promoções" no cadastro (`PasswordLogin.tsx`), PSP como operador da carteira e, pelo #405, "Contas com senha … deixam de ser removidos apenas por inatividade". O dono declarou a finalidade de marketing por WhatsApp (30/09 22:52Z). O plano W9 exige a nova versão aprovada **antes** de ligar o login.
- Recomendação: redigir com o dono o novo texto (finalidades: conta, Clube/perfilamento, marketing com opt-in, PSP/Mercado Pago como operador, Cloudflare/Turnstile, Resend para e-mail, retenção da conta). Depois, subir `PRIVACY_NOTICE_VERSION` e atualizar `docs/lgpd-inventario-dados-pessoais.md`. Até lá, deixar claro no checkbox de marketing que ele é a base do contato promocional.

**M5. Abas abertas quebram a cada deploy (chunk lazy antigo some), e houve 9 deploys em ~18 h. Um cliente encontrou o problema.** *ERRADO.*
- Evidência: recibo Codex `ui-round6/checkout-safari-incident-readonly.json`: `classification: "P2 transient public cart failure across deployment"`, `CartScreen-C0tHVBju.js` do build `7078515e` → **404** depois do deploy de `93a5a9d9`. A transcrição registra: "um cliente testou a conta teste, na dele ao entrar na sacola da esse erro!" (13:28Z). O recibo diz "There is no build-version check or app reload" e "Safari's URL-less import failure falls back to the original loader". Nenhuma correção de código foi feita (`USER_REPORTED_RECOVERY_NO_SOURCE_CHANGE`).
- Recomendação: no frontend, ao falhar um `import()` dinâmico, checar `/version.json` e recarregar uma vez com a sacola persistida. No servidor (`serve.mjs`), manter os assets com hash dos últimos N builds. Juntar correções pequenas em menos deploys e não redeployar a frota inteira (`RELEASE_TRIGGER`) por mudança só de CSS.

**M6. A documentação de continuidade contradiz a produção, e os recibos ficaram fora do repositório.** *ERRADO.*
- Evidência: seção 7. `CONTINUAR…md` l.3-24, 93-94, 102, 325+; `DESIGN-PARITY-REPAIR.md:19`; `ondas/release-publication/` só com `0d60a20c`; recibos de #401 a #409 em `C:/Users/Luiz/Documents/Codex/2026-09-30/use-the-claude-design-mcp-https/work/repair-final-release/`.
- Recomendação: reescrever o topo do CONTINUAR com o estado medido em `6a7196bd`: flags (password login, Turnstile, TABLE, COUPON, carteira), migrations até `20261001010000`, pendências reais (M2, M4, M5, a prova real de pedido e pagamento na Design bloqueada pela assinatura) e o próximo passo. Copiar para `ondas/release-publication/<sha>/` ao menos os recibos sanitizados de #402 (falha), #403 e o da ativação da TABLE.

**M7. (#409, fora do snapshot) Senha de 5 caracteres sem complexidade, num login cujo identificador é o telefone.** *Decisão do dono, risco real.*
- Evidência: `gh api repos/LuizDanielOliveira/MaWall/commits/6a7196bd`. `store-customer-password.dto.ts` troca `@MinLength(12)` por `PublicCustomerPasswordLength()` 5–128, e `store-customer-password.service.ts:460` passa a aceitar `characterCount < 5`. Telefones celulares são enumeráveis. A mitigação alegada (CAPTCHA + limites por IP e por telefone, #402) não foi re-medida por mim.
- Recomendação: manter a regra pedida pelo dono, mas provar o bloqueio por telefone após N falhas (teste de integração existente ou novo) e acrescentar recusa de senhas triviais (lista curta: `12345`, `senha`, o próprio telefone). Isso não exige maiúsculas nem símbolos, então respeita o pedido.

**M8. Ninguém fez prova real de pedido ou pagamento depois de 9 deploys que tocaram checkout e `payments/` (DoD 28 do plano).** *Lacuna em aberto*, e é justamente o critério do dono ("não pode parar de funcionar").
- Evidência: todos os PRs dizem "nenhuma cobrança real". `publication-403.md` registra que a cotação da Design retornou **409 `PUBLIC_STORE_UNAVAILABLE`** (assinatura vencida, reativação adiada pelo dono). Ao vivo, a Design usa `card.environment:"production"` com chave `APP_USR-…`, `pix:"offered"` e `paymentFirst:true`.
- Recomendação: pedir ao dono a reativação da Design, ou escolher outra filial interna, e fazer **um** Pix real de valor mínimo e **um** cartão real ponta a ponta, conferindo um único pedido e uma única cobrança. Sem isso, a garantia sobre o pagamento fica só em fixtures.

### MINOR

- **m1. Atribuição enganosa.** Os squashes `0d60a20c`, `0c7bf895` e `0afce5fb` carregam trailers do Claude herdados de commits já contidos em `1ed8e8ad`. Recomendação: registrar no CONTINUAR que o conteúdo novo é do Codex, e em squashes futuros editar a mensagem.
- **m2. História duplicada.** A mistura de squash (#399–#401) com merge commit (#402+) deixou na `main` as versões esmagada e original dos mesmos commits. Recomendação: escolher uma estratégia (squash) e não reaproveitar a branch esmagada sem rebase.
- **m3. Um commit por PR com 100 a 226 arquivos** (`fad1d80f`, `69fca707`, `e0b5f744`). Impossível revisar por assunto. Recomendação: commits por frente (pagamento separado de UI separado de migrations).
- **m4. Rotatividade de correções.** 11 `fix` de reflow e acessibilidade em 3,5 h em 30/09, e 6 dos 9 PRs de runtime pós-#399 são correções. É sintoma de "rápido acima de bem feito". Recomendação: bancada de navegador antes e depois, com verificador independente, antes do PR (método já aprovado pelo dono).
- **m5. O aperto final de `entryJs` (plano DoD 32) não foi feito.** `LIMITS.entryJs` continua `128 * 1024` (`apps/menu/performance-budget.test.mjs`). O total foi apertado, e certo.
- **m6. Desvios do plano não registrados no plano.** D6 (multiplicador), D19 (eventos do SDK dentro do #402 e não em PR separado), D17/D21 (`serve.mjs`), D29 (nova chave de release). Todos têm lastro no dono ou em revisão, mas o `09-plan-v1.md` ainda diz o contrário. Recomendação: anexar uma tabela de "decisões supervenientes".
- **m7. Linhas muito longas no código novo da loja.** `PasswordLogin.tsx` tem 10 linhas acima de 300 caracteres (máx. 638), `AccountScreen.tsx` 8 (máx. 592) e `App.tsx` 14 (máx. 523). Dificulta revisão e diff. Recomendação: Prettier nos arquivos tocados.
- **m8. O vigia demorou 20 a 35 min para ser remarcado na maioria dos merges.** Recomendação: remarcar logo que os 5 backends ficarem SUCCESS.

---

## 9. O que deu CERTO

1. **Nada se perdeu nos merges.** As árvores de todos os 10 merges são idênticas às pontas da branch (`git diff --shortstat` vazio), e não há revert.
2. **O vigia externo foi remarcado em cada merge de runtime publicado** (9 tags, de `0d60a20c` a `93a5a9d9`). Faltou só o do deploy que falhou.
3. **Os PRs foram honestos sobre os próprios limites.** Todos dizem que não rodaram Actions, que não houve cobrança real e quais provas usaram fixture. O #402 admite "nove suítes inicialmente vermelhas" e "não se apresenta a primeira execução como integralmente verde".
4. **Os hotfixes foram bons.** O #401 reproduziu o 503 antes de corrigir e criou regressão HTTP real (`public-order-protocol-http.spec.ts` +135). O #403 reproduziu o fingerprint do crash e carregou o código compilado com timeout numérico.
5. **A ativação de flag foi cuidadosa.** A da TABLE seguiu plano seco (`round4-table-flag-dry-plan-…`), leitura, gravação com `--skip-deploys` nos 5 serviços e confirmação (`TABLE_TRUE_FIVE_CONFIRMED_NO_DEPLOY`), com `secretsEmitted:false`.
6. **O login por senha nasceu fail-closed.** Exige captcha ativo (`release-capabilities.ts:668-670`), usa Argon2id, cookie HttpOnly de primeira parte com CSRF, e a ponte `customer-session-proxy.mjs` recusa rotas de pedido, pagamento e staff (6/6 testes, conforme a revisão em `repair-20261001-persistent-review.md`).
7. **A carteira foi desenhada com segurança.** Intenção de recuperação cifrada antes de criar o customer no PSP. Resultado ambíguo nunca é repetido às cegas. Tokens diferentes para salvar e para cobrar. Sem PAN/CVV persistido.
8. **As migrations são aditivas** (8, todas `ADD COLUMN/TABLE/CHECK/INDEX`), e a aritmética nova de dinheiro é exata (`checkedScaleCentsByBps`, BigInt, half-up, faixa validada).
9. **O orçamento JS da loja ficou dentro do teto D1** (246.525 B < 256 KiB), e a Home dentro de +12 KiB. Todas as telas não-Home viraram chunk próprio, com assert por nome (18 telas).
10. **As escolhas do dono foram seguidas e registradas.** Senha, conta obrigatória, carteira, mesa por QR, Clube, sem agendamento, sem Desfazer e configurações sem scroll batem com as mensagens dele na transcrição do Codex.
11. **O LGPD andou.** `docs/lgpd-inventario-dados-pessoais.md` +36 linhas, exportação e encerramento do tenant cobrindo os novos modelos (96/96 e 74/74, conforme revisão).

---

## 10. Não verificado (UNVERIFIED)

- Não reexecutei Semgrep, TruffleHog, a suíte API inteira, a integração PostgreSQL nem os gates de navegador. Só rodei a spec de congelamento da API.
- O estado de `CUSTOMER_SAVED_CARDS_ENABLED` em produção agora. A última leitura que vi é de 01/10 01:57Z (`MISSING`). Não li a Railway, por regra.
- Se a API em produção ficou servindo o build anterior durante a falha do #402 (01:22–02:10Z) ou se houve indisponibilidade pública.
- Se houve pedidos reais de clientes perdidos no período do 503 (≈20:22–22:18Z de 30/09).
- A eficácia dos limites por IP e por telefone contra força bruta com senha de 5 caracteres (M7).
- O conteúdo das capturas de evidência (PNG). Não as comparei com o mockup; isso é escopo de outro analista.

Arquivos auxiliares desta análise: `scratchpad/analise-20261001/commits.txt`, `prbodies/*.md` e `codex-owner-requests.txt`.
