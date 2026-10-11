# O que falta para o GO formal W1 (11/10/2026)

**Nada aqui declara GO.** O GO formal existe quando `pnpm release:verify-go
HEAD` responde `GO VERIFICADO`, e isso só acontece depois de as 19 provas de
produção existirem, o candidato passar em tudo e o dono assinar o recibo.
O desenho está em
[`go-local-sem-actions-decisao-do-dono-2026-10-11.md`](../../restaurant-os/docs/releases/go-local-sem-actions-decisao-do-dono-2026-10-11.md);
o escopo, em
[`escopo-go-w1-decisao-do-dono-2026-10-11.md`](../../restaurant-os/docs/releases/escopo-go-w1-decisao-do-dono-2026-10-11.md).

Todos os comandos são de `restaurant-os/`, na máquina do dono, com o roteiro
`node scripts/sessao-local-go.mjs` (que lista as etapas e o estado de cada
uma). `--registrar` grava a prova em `docs/releases/evidence/go-w1/` só se o
validador do escopo aceitar a leitura.

A qualquer momento, para saber o que ainda falta:

```bash
node scripts/sessao-local-go.mjs --etapa=status-go     # = pnpm release:promote -- --status
```

## Estado em 11/10/2026

| | Estado |
| --- | --- |
| Produção | API `d6a68ddf`, 298 migrations, frota coerente (00:22 UTC) |
| Manifesto | `NO_GO`: `PROGRAM_GATES_INCONCLUSIVE`, `RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL`, `ROLLBACK_TARGETS_NOT_ALL_EXECUTABLE` (antes eram 5; os dois constantes saíram) |
| Gates W1 | G-1 PASS; G0, G1, G2 e G5 `INCONCLUSIVE` (nenhuma das 19 provas existe); G3, G4 e G6 não aplicáveis |
| Inventário | `AUTHENTICATED_PARTIAL` de 10/10 21:26, vencido; 2 dos 8 findings já se explicam (redpanda e synthetic-monitor com `DEPLOYMENT_SHA_DIVERGES` por entradas idênticas); os outros 6 pedem ação (synthetic-monitor não reimplantável, db-backup e watchdog com Dockerfile mudado e rollback não provado, volume retido sem dono — este sai com o passo 1b) |
| Chave do dono | nenhuma em `go-local-allowed-signers` |

## A ordem

### 1. Decisões do dono (tomadas em 11/10/2026) e o que cada uma pede

Os achados da primeira versão do escopo já foram decididos pelo dono nesta
sessão
([decisão do escopo](../../restaurant-os/docs/releases/escopo-go-w1-decisao-do-dono-2026-10-11.md)):

1. **Mesa pelo QR e conta do cliente por senha: "Incluir no GO".** Nada a
   desligar: as duas ficam `true` nos cinco serviços e o perfil beta já
   declara isso. As sondas acham a loja sozinhas (só leitura): a primeira loja
   publicada cuja filial tem a capacidade testada. `--loja=<slug>` continua
   valendo para escolher outra.
2. **IA com o Claude: "Só leitura no GO".** `AI_MODE=read-only` nos cinco
   serviços (não `confirm`). Pede, **a partir de hoje**:
   - o Claude ligado na sua conta (Recursos → IA, `AI_LLM_ENABLED`);
   - pelo menos **10 conversas de chat** com o Claude nos 7 dias antes da
     leitura `ia-claude` (passo 9) — sem volume, o canário reprova;
   - conferir o valor de `AI_DAILY_COST_CAP_CENTS` na API (teto por conta e
     por dia);
   - o aviso de 15 dias aos clientes sobre a Anthropic como suboperador
     (cláusula 6 de `docs/lgpd/suboperadores.md`): confirme a data em que
     avisou.
3. **Volume desanexado `postgres-volume-gYAq`: "Cópia e apagar".** Passo 1b.
4. **iFood** (não mudou): nenhum grant de produção ativo durante o W1.

### 1b. Volume: cópia cifrada fora da Railway, depois apagar

Passos exatos, com os pontos de parada, em
[`docs/runbooks/railway-inventory.md`](../../restaurant-os/docs/runbooks/railway-inventory.md)
("Volume desanexado"). Em resumo:

```bash
age-keygen -o ~/.config/mawall/copias.age                        # uma vez; guarde a identidade em 2 lugares
# Railway (production): serviço temporário copia-volume-gyaq, volume anexado em /var/lib/postgresql/data,
# imagem postgres:<versão do PG_VERSION> com PGDATA certo, senha nova pelo railway ssh, TCP Proxy na 5432
export VOLUME_COPIA_DATABASE_URL='postgresql://postgres:<senha>@<proxy>:<porta>/postgres'   # só no terminal
node scripts/sessao-local-go.mjs --etapa=volume-copia --destinatario=age1... \
  --identidade=$HOME/.config/mawall/copias.age --registrar        # dump | gzip | age, conferido; recibo sem segredo
git add docs/releases/evidence/volume-postgres-gyaq-copia-*.json && git commit
node scripts/sessao-local-go.mjs --etapa=volume-desanexado       # "copia conferida"
# painel: apague o serviço copia-volume-gyaq e o volume postgres-volume-gYAq
node scripts/sessao-local-go.mjs --etapa=volume-desanexado --apagado
```

Faça antes da captura do inventário (passo 10), que passa a ser **sem**
`--volume-retido` (a etapa `inventario` recusa a flag com o id deste volume).
Não capture inventário com o serviço temporário de pé.

### 2. Mesclar na `main` o que está pronto

A PR #428 já está na `main` (`2c9b7a6f`). Falta a PR #429
(`permis/great-pasteur-ktpk60`), com a atestação do gate no HEAD da branch
(protocolo de 09/10): a sessão local roda `gate:attest -- --commit` e faz push
da atestação; a sessão da nuvem confere e mescla (squash, árvore igual).

**Isto republica a produção.** `services/api/scripts/` (super-admin) e
`restaurant-os/package.json` (esta branch) estão nos `watchPatterns` da API,
dos quatro workers, do painel e da loja: os sete serviços reconstroem, sem
mudança de código de aplicação nem de schema. Faça numa janela de pouco
movimento. Depois:

```bash
# re-etiquetar o vigia externo com o SHA novo (CONTRIBUTING.md, "Depois do merge")
node scripts/sessao-local-go.mjs --etapa=frota
```

Chame de **M** o SHA que a API passar a servir.

### 3. `PRODUCAO` = M

```bash
node scripts/sessao-local-go.mjs --etapa=producao-identidade   # reprova e mostra o commit servido
```

Troque `PRODUCAO.sha` em `scripts/sessao-local-go.mjs` por M (o schema
continua 298; se mudar, troque também head, contagem e fingerprint) e
commite com a leitura como recibo, como em
`docs/releases/evidence/producao-identidade-ledger-2026-10-10.md`. As provas
gravam `PRODUCAO.sha` e o avaliador exige que ele seja o SHA do inventário.

### 4. A chave do dono

Sem o Actions não há terceiro que ateste quem promoveu o GO. Quem atesta é o
dono: o recibo é assinado pela chave dele, e só as chaves de
`docs/releases/go-local-allowed-signers` valem. No terminal do dono, fora do
chat, porque a senha da chave é só dele:

```bash
ssh-keygen -t ed25519 -C "mawall go" -f ~/.ssh/mawall_go_ed25519
```

Depois a sessão local registra a parte pública (a privada nunca sai da
máquina) e commita o arquivo:

```bash
node scripts/sessao-local-go.mjs --etapa=chave-dono     # luiz@mawall; idempotente
```

### 5. Estornos (fase C: escreve no banco de produção, com sua confirmação)

```bash
node scripts/sessao-local-go.mjs --etapa=estornos-leitura
node scripts/sessao-local-go.mjs --etapa=estornos-conciliar-psp --ator="Luiz"
node scripts/sessao-local-go.mjs --etapa=estornos-declaracao --declaracao=<arquivo.txt> --ator="Luiz"
node scripts/sessao-local-go.mjs --etapa=estornos-leitura --registrar     # prova estornos-disposicao: total 0
```

A declaração segue o modelo de `docs/runbooks/refund-dead-letter-disposition.md`;
o rascunho está em `artifacts/sessao-local/`.

### 6. Leituras que não dependem do calendário

```bash
node scripts/sessao-local-go.mjs --etapa=estornos-pix-real --registrar     # pix-estorno-real
node scripts/sessao-local-go.mjs --etapa=super-admin --registrar           # super-admin-seguro (SEGURO)
node scripts/sessao-local-go.mjs --etapa=liberacoes-previa --csv=<relatorio de liberacoes.csv> --registrar   # conciliacao-d1
```

O CSV é o relatório de liberações do Mercado Pago do período com os Pix e o
cartão reais (`docs/runbooks/conciliacao-d1-mercadopago.md`). Validade: 7 dias
antes da captura do inventário (passo 10); o Pix real não vence.

O eval ao vivo do Claude roda com a sua chave, num checkout cujo código de IA
é idêntico ao de produção (a etapa compara as árvores git de
`services/api/src/core-ai` e `services/api/evals` no HEAD e em `PRODUCAO.sha`;
por isso, depois do passo 3). Custo de centavos; validade 7 dias:

```bash
ANTHROPIC_API_KEY=... node scripts/sessao-local-go.mjs --etapa=ia-claude-eval --registrar   # ia-claude-avaliacao
```

### 7. Ensaio de rollback (janela de 30 min, depois do passo 2)

O alvo é o release anterior ao GO, `00403de6` (mesmo schema 298, mesmo
lockfile, convergência 7/7 versionada). O ensaio também deixa esse deployment
como o "anterior bem-sucedido" da API, que é o que o manifesto aponta.

```bash
node scripts/sessao-local-go.mjs --etapa=rollback-medir --direcao=ida --sha=00403de6645bbcc22200baa092daf44e15596030
#   -> cronômetro ligado: clique Redeploy do deployment 00403de6 na API, nos 4 workers, no kafka-consumer, no painel e na loja
node scripts/sessao-local-go.mjs --etapa=rollback-medir --direcao=volta --sha=<M> --registrar
#   -> clique Redeploy do deployment M nos mesmos sete
```

Precisa acontecer **antes** das leituras ao vivo e da captura do inventário:
a volta cria o deployment atual que elas observam. Validade: 7 dias.

### 8. Calendário: três backups naturais no schema 298

O primeiro backup no 298 foi o de 11/10 06:15 UTC; **o terceiro sai em
13/10 ~06:16 UTC**. A partir de 13/10 06:20 UTC:

```bash
node scripts/sessao-local-go.mjs --etapa=backups-manifestos --registrar    # backups-tres-naturais
node scripts/sessao-local-go.mjs --etapa=backups-check --registrar         # backup-verify (Docker)
# restore de um dos três: docs/runbooks/blk-backup-001-fechamento.md §3 (chave do dono)
node scripts/sessao-local-go.mjs --etapa=backups-restore --relatorio=<mawall-restore-<id>.json> --registrar   # restore-producao
```

Validade: o backup mais novo com no máximo 30 h na captura; o restore, 7 dias.

### 9. Leituras ao vivo (depois da volta do ensaio, no dia da captura)

```bash
node scripts/sessao-local-go.mjs --etapa=producao-identidade --registrar   # identidade-api
node scripts/sessao-local-go.mjs --etapa=producao-migrations --registrar   # ledger-migrations (PROD_DATABASE_URL)
node scripts/sessao-local-go.mjs --etapa=frota --registrar                 # frota (enforce nos cinco)
node scripts/sessao-local-go.mjs --etapa=escopo-producao --registrar       # escopo-producao (METRICS_TOKEN, PROD_DATABASE_URL, railway login)
node scripts/sessao-local-go.mjs --etapa=conta-cliente-senha --registrar   # loja achada no banco; sonda sem captcha = 400 CAPTCHA_FAILED; senhas em Argon2id
node scripts/sessao-local-go.mjs --etapa=mesa-qr --registrar               # loja achada no banco; um QR ativo por mesa; pedido de mesa sem automático, cupom ou cobrança online
node scripts/sessao-local-go.mjs --etapa=ia-claude --registrar             # canário de 7 dias (>= 10 conversas), teto por conta, p95 < 24 s, registro de prompts
node scripts/sessao-local-go.mjs --etapa=smoke --registrar                 # smoke-producao
node scripts/sessao-local-go.mjs --etapa=canario --registrar               # canario-sintetico: 2 ciclos naturais depois da volta (~30 min)
node scripts/sessao-local-go.mjs --etapa=vigia --registrar                 # vigia-pos-release: depois da tolerância de 20 min
```

Commite `docs/releases/evidence/` (provas e as leituras que o canário e o
vigia gravam). Validade: 24 h da captura.

### 10. Inventário e manifesto

Antes da captura: no painel da Railway, **Redeploy do `synthetic-monitor`**
(o deployment atual dele é `canRedeploy=false`, o que deixa
`ROLLBACK_TARGETS_NOT_ALL_EXECUTABLE` e um finding sem explicação).

```bash
node scripts/sessao-local-go.mjs --etapa=inventario           # SEM --volume-retido (passo 1b); SHA esperado = PRODUCAO; religa o manifesto
```

Troque `migrationPolicy.baseSha` do manifesto por M (a fase do manifesto
confere contra o deployment atual da API no inventário) e rode de novo:

```bash
pnpm release:manifest inventory-binding --write
```

Esperado: `blockerCodes: []` e `decision: PENDING_FINAL_GATES`. Se não, a
saída (`releaseScope`) diz linha por linha o que falta. Commite.

### 11. Program Truth

```bash
node scripts/sessao-local-go.mjs --etapa=program-truth        # reprojeta no HEAD; commite
```

### 12. Gate, segurança, preflight, verify e navegador (no mesmo sujeito)

```bash
node scripts/sessao-local-go.mjs --etapa=gate --commitar-atestacao   # ~45 min
pnpm security:local -- --todas
node scripts/sessao-local-go.mjs --etapa=preflight                   # preflight + verify (horas, Docker)
pnpm --filter @restaurant-os/menu build                              # com VITE_MAPBOX_PUBLIC_TOKEN
node scripts/check-menu-browser-quality.mjs --include-conditional-delivery --include-conditional-online-payment --include-conditional-public-link --report=artifacts/menu-browser-quality/w1.json
```

Se os três `--include-conditional-*` não puderem rodar juntos, rode um por
vez com relatórios separados; a promoção aceita até três.

### 13. Promover, assinar, versionar, conferir

Tudo dentro de 24 h da captura do passo 10.

```bash
node scripts/sessao-local-go.mjs --etapa=status-go            # zero pendências
node scripts/sessao-local-go.mjs --etapa=promover-go --principal=luiz@mawall --assinar=$HOME/.ssh/mawall_go_ed25519
git add docs/releases/evidence/go && git commit -m "release: GO W1 assinado pelo dono"
node scripts/sessao-local-go.mjs --etapa=gate --commitar-atestacao   # o commit do recibo também passa pelo gate
node scripts/sessao-local-go.mjs --etapa=verificar-go         # GO VERIFICADO
```

PR e merge: o recibo só mexe em `docs/`; nenhum serviço é reconstruído.

## O veredito esperado

`pnpm release:verify-go HEAD`:

```text
[release:verify-go] GO VERIFICADO em <sha>
  escopo W1; producao <M>; promovido em <data> por luiz@mawall (SHA256:...)
  riscos residuais aceitos: CODEQL_SEM_EQUIVALENTE_LOCAL, PROVENIENCIA_SEM_OIDC, ...
```

Data mais cedo possível: **13/10/2026**, se os passos 1 a 7 forem feitos entre
11 e 12/10 e os passos 8 a 13 no dia 13 (a captura do inventário abre uma
janela de 24 h, e o `release:verify` sozinho leva horas). Realista: 14/10.

## O que ainda pode travar, e o que fazer

| Risco | Sintoma | Saída |
| --- | --- | --- |
| `synthetic-monitor` continua `canRedeploy=false` depois do redeploy | `ROLLBACK_TARGETS_NOT_ALL_EXECUTABLE` e finding sem explicação | causa não conhecida (talvez o deployment ativo de um cron); se persistir, é uma decisão nova, com motivo — nenhum relaxamento foi feito aqui |
| `release:verify` nunca rodou nesta linha | uma das 46 fases reprova | corrigir e reatestar; é exatamente o que ela existe para pegar |
| CLS intermitente de `/app/billing` (0,1925, 1 em 12) | matriz de navegador do painel | repetir; investigar a causa |
| merge com mudança de schema ou lockfile antes do GO | `MIGRATION_ROLLBACK_SCHEMA_OR_DEPENDENCIES_CHANGED` | novo ensaio de convergência contra o alvo novo (`drill-migration-convergence-local.mjs`) e reancorar o alvo, como em 10/10 |
| o ensaio de rollback redeploya o SHA errado | convergência recusa (`OBSERVED_TARGET_MISMATCH`) | refazer o ensaio com o deployment `00403de6` |
| prova fora da janela | `observada a mais de N h da captura` | refazer a leitura e recapturar |
| algum finding novo no inventário | `RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL` | só `DEPLOYMENT_SHA_DIVERGES` com entradas idênticas e volume com decisão têm explicação; o resto pede ação na Railway |
| a Railway não deixa anexar o volume desanexado | passo 2 do runbook do volume | parar e registrar; a decisão volta para o dono (apagar sem cópia, ou suporte da Railway) |
| o socket local do Postgres temporário pede senha | passo 5 do runbook do volume | parar: o `pg_hba.conf` do volume não é o do template |
| pouco uso do Claude na janela | `ia-claude`: menos de 10 conversas de chat em 7 dias | usar o chat com o Claude na sua conta e repetir a leitura |
| a sonda da conta por senha responde 404 | `conta-cliente-senha` | a filial da loja não tem a conta do cliente ligada; usar outra `--loja` |
| nenhuma loja serve para a sonda | `nenhuma loja publicada com ... ligado` | ligar a capacidade numa filial publicada, ou informar `--loja` |
| o eval roda num código de IA diferente | `ia-claude-eval` recusa antes de chamar o Claude | rodar no checkout da `main` publicada, com `PRODUCAO.sha` atualizado |
